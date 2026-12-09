const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { app, clipboard, dialog, safeStorage } = require('electron');

const readme = 'a'.repeat(40);
const folder = 'b'.repeat(40);
const source = 'c'.repeat(40);
const readmeText = '# Team UI\n\nPrivate fixture documentation.';
const sourceText = 'export const mode = "review";\n';
const zipBytes = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...Array(18).fill(0)]);
const sessionPath = () => path.join(app.getPath('userData'), 'github-session.bin');

function create(restore) {
  const opened = [];
  let refreshes = 0;
  let revoked = false;
  let configured = restore;
  const checkedBranch = [];
  const mockRepo = (id, owner, name) => ({
    id, owner: { login: owner }, name, description: name + ' description',
    visibility: 'private', default_branch: 'main', updated_at: '2026-12-10T00:00:00Z',
  });
  const tokens = (access, refresh) => ({
    access_token: access, refresh_token: refresh, expires_in: 3600, refresh_token_expires_in: 7200,
  });
  const mockFetch = async (url, options) => {
    const target = new URL(url);
    if (target.origin === 'https://github.com') {
      assert.equal(options.method, 'POST');
      const body = new URLSearchParams(options.body);
      assert.equal(body.get('client_id'), 'Iv1.vela-smoke');
      if (target.pathname === '/login/device/code') return Response.json({
        device_code: 'fake-device-code', user_code: 'ABCD-EFGH', expires_in: 20, interval: 5,
      });
      if (body.get('grant_type') === 'refresh_token') {
        refreshes++;
        return revoked ? Response.json({ error: 'bad_refresh_token' }) : Response.json(tokens('smoke-new-access', 'smoke-new-refresh'));
      }
      assert.equal(body.get('device_code'), 'fake-device-code');
      return Response.json(tokens('smoke-first-access', 'smoke-first-refresh'));
    }
    if (target.origin === 'https://codeload.github.com') {
      assert.equal(options.headers?.Authorization, undefined);
      return new Response(zipBytes);
    }
    assert.equal(target.origin, 'https://api.github.com');
    const expected = restore ? 'smoke-new-access' : 'smoke-first-access';
    if (revoked || options.headers.Authorization !== 'Bearer ' + expected) return new Response(null, { status: 401 });
    switch (decodeURIComponent(target.pathname)) {
      case '/user': return Response.json({ login: 'samdev' });
      case '/user/installations': return Response.json({ installations: [{ id: 1 }, { id: 2 }, { id: 3 }] });
      case '/user/installations/1/repositories': {
        const page = target.searchParams.get('page');
        return page === '1' ? Response.json({ repositories: [mockRepo(1, 'samdev', 'project-notes')] },
          { headers: { Link: '<https://api.github.com/user/installations/1/repositories?page=2>; rel="next"' } })
          : Response.json({ repositories: [mockRepo(3, 'samdev', 'image-tools')] });
      }
      case '/user/installations/2/repositories': return Response.json({ repositories: [mockRepo(2, 'northwind', 'team-ui')] });
      case '/user/installations/3/repositories': return new Response(null, { status: 403 });
      case '/repos/northwind/team-ui/branches': return Response.json([{ name: 'main' }, { name: 'feature/review' }]);
      case '/repos/northwind/team-ui/git/trees/refs/heads/main':
      case '/repos/northwind/team-ui/git/trees/refs/heads/feature/review':
        checkedBranch.push(decodeURIComponent(target.pathname));
        return Response.json({ tree: [
          { type: 'blob', path: 'README.md', sha: readme, size: readmeText.length },
          { type: 'tree', path: 'src', sha: folder },
        ] });
      case '/repos/northwind/team-ui/git/trees/' + folder:
        return Response.json({ tree: [{ type: 'blob', path: 'app.ts', sha: source, size: sourceText.length }] });
      case '/repos/northwind/team-ui/git/blobs/' + readme:
        assert.equal(options.headers.Accept, 'application/vnd.github.raw+json');
        return new Response(readmeText);
      case '/repos/northwind/team-ui/git/blobs/' + source: return new Response(sourceText);
      case '/repos/northwind/team-ui/zipball/refs/heads/feature/review':
        return new Response(null, { status: 302, headers: { Location: 'https://codeload.github.com/northwind/team-ui/legacy.zip/test' } });
      default: throw new Error('Unexpected GitHub fixture route ' + target.pathname);
    }
  };
  return {
    options: {
      fetch: mockFetch,
      getApp: () => configured ? { clientId: 'Iv1.vela-smoke', slug: 'vela-smoke' } : {},
      openExternal: async url => { opened.push(url); },
    },
    opened, checkedBranch,
    get refreshes() { return refreshes; },
    configure() { configured = true; },
    revoke() { revoked = true; },
  };
}

async function waitFor(contents, expression) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await contents.executeJavaScript(expression)) return;
    await pause(100);
  }
  throw new Error('Timed out waiting for ' + expression);
}

async function capture(contents, file) {
  const output = process.env.VELA_GITHUB_SMOKE_SHOTS;
  if (!output) return;
  await contents.executeJavaScript('document.fonts.ready.then(() => true)');
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(path.join(output, file), (await contents.capturePage()).toPNG());
}

async function run(win, viewManager, fixture, restore, check) {
  const saveDialog = dialog.showSaveDialog;
  const writeText = clipboard.writeText;
  const transfers = [];
  let clipboardText;
  try {
    clipboard.writeText = text => { clipboardText = text; };
    dialog.showSaveDialog = async (_window, options) => {
      const filePath = path.join(app.getPath('userData'), options.defaultPath);
      transfers.push(filePath);
      return { canceled: false, filePath };
    };
    const shell = win.webContents;
    await waitFor(shell, '!!document.querySelector(\'[data-destination="github"]\')');
    await shell.executeJavaScript('document.querySelector(\'[data-destination="github"]\').click()');
    await waitFor(shell, 'document.querySelector(\'[data-destination="github"]\').getAttribute("aria-current") === "page"');
    const wc = viewManager.getView('github').webContents;
    if (!restore) {
      await waitFor(wc, '!!document.querySelector(".github-maintainer")');
      const collapsed = await wc.executeJavaScript('document.querySelector("h1")?.textContent === "Sign in to GitHub" && !document.querySelector(".github-maintainer").open && document.querySelector("[name=clientId]").getClientRects().length === 0');
      check('first-run sign-in keeps the registration form collapsed', collapsed && fixture.opened.length === 0);
      await wc.executeJavaScript('document.querySelector(".github-maintainer summary").click()');
      await waitFor(wc, 'document.querySelector("[name=clientId]").getClientRects().length > 0');
      check('maintainers can still reach the app settings', true);
      fixture.configure();
      await shell.executeJavaScript('(async () => { await window.launcher.showWorkspace("home"); await window.launcher.openService("github"); })()');
      await waitFor(wc, 'document.querySelector(".github-device-code")?.textContent === "ABCD-EFGH"');
      check('first open starts GitHub device sign-in in the browser', fixture.opened[0] === 'https://github.com/login/device');
      await wc.executeJavaScript('document.querySelector(".github-device .primary").click()');
      await waitFor(wc, 'document.querySelector(".toast")?.textContent === "Sign-in code copied"');
      check('the primary sign-in action copies the device code', clipboardText === 'ABCD-EFGH');
    }
    await waitFor(wc, 'document.querySelectorAll(".github-repo-card").length === 3');
    check('authorized personal and shared repos appear automatically across API pages', true);
    check('an unavailable GitHub installation leaves authorized repositories visible',
      await wc.executeJavaScript('document.body.innerText.includes("could not list repos from 1 installation")'));
    if (restore) {
      check('restart restores the encrypted session and renews a rejected token once', fixture.opened.length === 0 && fixture.refreshes === 1);
      fixture.revoke();
      await wc.executeJavaScript('Array.from(document.querySelectorAll("button")).find(button => button.textContent.trim() === "Refresh").click()');
      await waitFor(wc, 'document.querySelector(".github-alert")?.textContent.includes("Sign in to GitHub")');
      await assert.rejects(fs.stat(sessionPath()), { code: 'ENOENT' });
      check('access revocation clears the saved session and returns to sign-in', true);
      return;
    }
    const encrypted = await fs.readFile(sessionPath());
    const decoded = JSON.parse((await safeStorage.decryptStringAsync(encrypted)).result);
    check('Windows secure storage holds the access and refresh tokens', !encrypted.includes('smoke-first-refresh')
      && decoded.refreshToken === 'smoke-first-refresh');
    const searchPadding = await wc.executeJavaScript('getComputedStyle(document.querySelector(".github-search input")).paddingInlineStart');
    check('search input leaves room for its icon', Number.parseFloat(searchPadding) >= 36);
    await capture(wc, 'github-repositories.png');
    await wc.executeJavaScript('document.querySelector(\'[aria-label="Copy link for northwind/team-ui"]\').click()');
    await waitFor(wc, 'document.querySelector(".toast")?.textContent.includes("Repository link copied")');
    check('copy uses the canonical repo URL', clipboardText === 'https://github.com/northwind/team-ui');
    await wc.executeJavaScript('Array.from(document.querySelectorAll(".chip")).find(button => button.textContent === "Shared").click()');
    await waitFor(wc, 'document.querySelectorAll(".github-repo-card").length === 1');
    await wc.executeJavaScript('document.querySelector(\'[aria-label="Open repo northwind/team-ui"]\').click()');
    await waitFor(wc, 'document.querySelector(".github-markdown h1")?.textContent === "Team UI"');
    await wc.executeJavaScript('(async () => { const select = document.querySelector(".github-branch select"); select.value = "feature/review"; select.dispatchEvent(new Event("change", { bubbles: true })); })()');
    await waitFor(wc, 'document.querySelector(".github-markdown h1")?.textContent === "Team UI"');
    await wc.executeJavaScript('Array.from(document.querySelectorAll(".github-tree-item")).find(button => button.textContent === "src").click()');
    await waitFor(wc, 'Array.from(document.querySelectorAll(".github-tree-item")).some(button => button.textContent === "app.ts")');
    await wc.executeJavaScript('Array.from(document.querySelectorAll(".github-tree-item")).find(button => button.textContent === "app.ts").click()');
    await waitFor(wc, 'document.querySelector(".github-preview pre code")?.textContent.includes("export const mode")');
    check('README, branch switching, folders, and source files render in-app', fixture.checkedBranch.some(branch => branch.endsWith('feature/review')));
    await wc.executeJavaScript('Array.from(document.querySelectorAll("button")).find(button => button.textContent.trim() === "Download file").click()');
    await waitFor(wc, 'document.querySelector(".toast")?.textContent.includes("Saved app.ts")');
    await wc.executeJavaScript('Array.from(document.querySelectorAll("button")).find(button => button.textContent.trim() === "Download ZIP").click()');
    await waitFor(wc, 'document.querySelector(".toast")?.textContent.includes("Saved team-ui-feature_review.zip")');
    check('file and branch ZIP save through Windows with the expected bytes',
      await fs.readFile(transfers[0], 'utf8') === sourceText && (await fs.readFile(transfers[1])).equals(zipBytes));
    await shell.executeJavaScript('(async () => { const cfg = await window.launcher.getConfig(); await window.launcher.saveConfig({ ...cfg, theme: "light" }); })()');
    await waitFor(wc, 'document.documentElement.dataset.theme === "light"');
    const fill = await wc.executeJavaScript('getComputedStyle(document.querySelector(".github-heading .primary")).backgroundColor');
    await capture(wc, 'github-file-reader.png');
    await shell.executeJavaScript('(async () => { const cfg = await window.launcher.getConfig(); await window.launcher.saveConfig({ ...cfg, theme: "dark" }); })()');
    await waitFor(wc, 'document.documentElement.dataset.theme === "dark"');
    check('the workspace follows Vela appearance and emerald button tokens', fill === 'rgb(16, 185, 129)');
  } finally {
    dialog.showSaveDialog = saveDialog;
    clipboard.writeText = writeText;
    await Promise.all(transfers.map(file => fs.rm(file, { force: true })));
  }
}

module.exports = { create, run, sessionPath };

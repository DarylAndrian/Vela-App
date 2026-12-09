const { app, clipboard, dialog, ipcMain, safeStorage, shell } = require('electron');
const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const config = require('../config');
const { githubApp: bundledApp } = require('../../../package.json');
const { GitHubSession, GitHubError, DEVICE_PAGE } = require('./session');
const { GitHubRepositories, repositoryUrl, safeFilename } = require('./repository');

function defaultApp() {
  return {
    clientId: process.env.VELA_GITHUB_CLIENT_ID || bundledApp?.clientId || '',
    slug: process.env.VELA_GITHUB_APP_SLUG || bundledApp?.slug || '',
  };
}

function readApp() {
  const provided = defaultApp();
  const saved = config.load().githubApp;
  return {
    clientId: provided.clientId || saved?.clientId || '',
    slug: provided.slug || saved?.slug || '',
  };
}

function sessionStore() {
  const target = path.join(app.getPath('userData'), 'github-session.bin');
  async function write(tokens) {
    const temporary = target + '.' + randomUUID() + '.tmp';
    try {
      if (!(await safeStorage.isAsyncEncryptionAvailable())
        || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
        throw new Error('Secure storage unavailable');
      }
      const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(tokens));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(temporary, encrypted, { flag: 'wx' });
      await fs.rename(temporary, target);
    } catch {
      throw new GitHubError('Vela could not save the GitHub session in secure storage. Please try again.');
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {});
    }
  }
  return {
    write,
    async read() {
      try {
        const decoded = await safeStorage.decryptStringAsync(await fs.readFile(target));
        const tokens = JSON.parse(decoded.result);
        if (decoded.shouldReEncrypt) await write(tokens);
        return tokens;
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw new GitHubError('Vela could not read the saved GitHub session. Sign out to reset it and sign in again.');
      }
    },
    clear: () => fs.rm(target, { force: true }),
  };
}

async function saveDownload(window, defaultPath, request) {
  const choice = await dialog.showSaveDialog(window, { title: 'Save GitHub download', defaultPath });
  if (choice.canceled || !choice.filePath) return null;
  const temporary = path.join(path.dirname(choice.filePath), '.vela-github-' + randomUUID() + '.tmp');
  try {
    const response = await request();
    const body = response.body ? Readable.fromWeb(response.body) : Readable.from([]);
    await pipeline(body, createWriteStream(temporary, { flags: 'wx' }));
    await fs.rename(temporary, choice.filePath);
    return path.basename(choice.filePath);
  } catch (error) {
    if (error instanceof GitHubError) throw error;
    throw new GitHubError('Vela could not save the download. Check your connection and the destination, then try again.');
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

function register({ getWindow, getContents, workspaceUrl, fetch = globalThis.fetch,
  getApp = readApp, openExternal = url => shell.openExternal(url) }) {
  const auth = new GitHubSession({ fetch, store: sessionStore(), getApp, openDevicePage: openExternal });
  const repos = new GitHubRepositories({ fetch, auth });

  const handlers = {
    status: () => auth.status(),
    config: () => ({ ...getApp(), editable: !defaultApp().clientId }),
    start: () => auth.start(),
    poll: () => auth.poll(),
    cancel: () => auth.cancel(),
    disconnect: () => auth.disconnect(),
    'setup-page': () => openExternal('https://github.com/settings/apps/new'),
    'device-page': () => openExternal(DEVICE_PAGE),
    'save-config': async (clientId, slug) => {
      if (defaultApp().clientId) throw new GitHubError('This installation has a GitHub App configured by Vela.');
      if (typeof clientId !== 'string' || !/^[a-z0-9.]{8,100}$/i.test(clientId)
        || typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug)) {
        throw new GitHubError('Enter the GitHub App’s Client ID and its slug from the App URL.');
      }
      if (getApp().clientId !== clientId) await auth.disconnect();
      config.save({ ...config.load(), githubApp: { clientId, slug } });
      return auth.start();
    },
    'manage-access': () => {
      const { slug } = getApp();
      return openExternal(/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug)
        ? 'https://github.com/apps/' + slug + '/installations/new'
        : 'https://github.com/settings/installations');
    },
    repositories: () => repos.list(),
    branches: repo => repos.branches(repo),
    tree: (repo, branch, sha) => repos.tree(repo, branch, sha),
    preview: (repo, entry) => repos.preview(repo, entry),
    'copy-code': code => {
      if (typeof code !== 'string' || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(code)) throw new GitHubError('Invalid sign-in code.');
      clipboard.writeText(code);
    },
    'copy-link': repo => clipboard.writeText(repositoryUrl(repo)),
    'download-file': (repo, entry) => saveDownload(getWindow(), safeFilename(entry?.name), () => repos.file(repo, entry)),
    'download-zip': (repo, branch) => saveDownload(getWindow(), safeFilename(repo?.name + '-' + branch) + '.zip', () => repos.zip(repo, branch)),
  };

  for (const [name, run] of Object.entries(handlers)) {
    ipcMain.handle('github:' + name, async (event, ...args) => {
      if (event.sender !== getContents() || event.senderFrame?.url?.split('#')[0] !== workspaceUrl
        || event.senderFrame !== event.sender.mainFrame) {
        return { ok: false, error: 'GitHub viewer access is unavailable.' };
      }
      try {
        return { ok: true, data: await run(...args) };
      } catch (error) {
        return error instanceof GitHubError ? { ok: false, code: error.code, error: error.message }
          : { ok: false, error: 'Vela could not complete this GitHub action. Please try again.' };
      }
    });
  }
}

module.exports = { register };

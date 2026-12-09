const { GitHubError } = require('./session');

const API = 'https://api.github.com';
const RAW = 'application/vnd.github.raw+json';
const PREVIEW_LIMIT = 256 * 1024;
const BLOB_LIMIT = 100 * 1024 * 1024;
const TRANSFER_TIMEOUT = 5 * 60_000;

function repoParts(repo) {
  if (typeof repo?.owner !== 'string' || typeof repo?.name !== 'string'
    || !/^[\w-]{1,100}$/.test(repo.owner) || !/^[\w.-]{1,100}$/.test(repo.name)
    || /^\.\.?$/.test(repo.name)) throw new GitHubError('Invalid repository.');
  return [repo.owner, repo.name];
}

function repositoryUrl(repo) {
  return 'https://github.com/' + repoParts(repo).join('/');
}

function branchPart(branch) {
  if (typeof branch !== 'string' || !branch || branch.length > 1024
    || branch.includes('..') || branch.split('/').some(part => !part || part === '.')) {
    throw new GitHubError('Invalid Git branch.');
  }
  return encodeURIComponent('refs/heads/' + branch);
}

function objectId(sha) {
  if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/i.test(sha)) throw new GitHubError('Invalid Git object.');
  return sha;
}

function safeFilename(name) {
  const cleaned = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 180);
  if (!cleaned) return 'download';
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(cleaned) ? '_' + cleaned : cleaned;
}

async function assertResponse(response) {
  if (response.ok) return response;
  await response.body?.cancel().catch(() => {});
  if (response.status === 429 || response.headers.has('retry-after') || response.headers.get('x-ratelimit-remaining') === '0') {
    throw new GitHubError('GitHub is rate limiting requests. Please try again shortly.');
  }
  if (response.status === 403 || response.status === 404) {
    throw new GitHubError('GitHub could not open this item. Check that it still exists and Vela has access.', 'ACCESS_DENIED');
  }
  throw new GitHubError('GitHub could not complete the request. Please try again.');
}

async function previewText(response) {
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > PREVIEW_LIMIT) return { kind: 'large' };
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const data = Buffer.concat(chunks, length);
  try {
    const encoding = data[0] === 0xff && data[1] === 0xfe ? 'utf-16le'
      : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : 'utf-8';
    const text = new TextDecoder(encoding, { fatal: true }).decode(data);
    if (/[\x00-\x08\x0e-\x1f]/.test(text)) return { kind: 'binary' };
    return { kind: 'text', text };
  } catch {
    return { kind: 'binary' };
  }
}

class GitHubRepositories {
  constructor({ fetch, auth }) {
    this.fetch = fetch;
    this.auth = auth;
  }

  async request(path, { accept = 'application/vnd.github+json', timeout = 15_000, redirect = 'error' } = {}) {
    return this.auth.authorized(async token => {
      try {
        return await this.fetch(API + path, {
          redirect, credentials: 'omit',
          headers: {
            Accept: accept, Authorization: 'Bearer ' + token,
            'X-GitHub-Api-Version': '2026-03-10', 'User-Agent': 'Vela',
          },
          signal: AbortSignal.timeout(timeout),
        });
      } catch {
        throw new GitHubError('Could not reach GitHub. Check your connection and try again.');
      }
    });
  }

  async pages(path, key) {
    const items = [];
    const separator = path.includes('?') ? '&' : '?';
    for (let page = 1; ; page++) {
      const response = await assertResponse(await this.request(path + separator + 'per_page=100&page=' + page));
      const data = await response.json();
      items.push(...(key ? data[key] : data));
      // Use the Link header only to detect another page. Send credentials only to the original route.
      if (!/(?:^|,)\s*<[^>]+>;\s*rel="next"/i.test(response.headers.get('link') || '')) return items;
    }
  }

  async list() {
    const [user, installations] = await Promise.all([
      this.request('/user').then(assertResponse).then(response => response.json()),
      this.pages('/user/installations', 'installations'),
    ]);
    const unique = new Map();
    let unavailable = 0;
    for (const installation of installations) {
      if (!Number.isSafeInteger(installation.id) || installation.suspended_at) continue;
      let repositories;
      try {
        repositories = await this.pages('/user/installations/' + installation.id + '/repositories', 'repositories');
      } catch (error) {
        if (error.code !== 'ACCESS_DENIED') throw error;
        unavailable++;
        continue;
      }
      for (const repo of repositories) {
        unique.set(repo.id, {
          id: repo.id, owner: repo.owner.login, name: repo.name,
          description: repo.description, visibility: repo.visibility || (repo.private ? 'private' : 'public'),
          shared: repo.owner.login.toLowerCase() !== user.login.toLowerCase(),
          defaultBranch: repo.default_branch, updatedAt: repo.pushed_at || repo.updated_at,
        });
      }
    }
    const repos = [...unique.values()].sort((a, b) =>
      (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.name.localeCompare(b.name));
    return { login: user.login, repos, unavailable };
  }

  branches(repo) {
    return this.pages('/repos/' + repoParts(repo).join('/') + '/branches').then(branches => branches.map(branch => branch.name));
  }

  async tree(repo, branch, parentSha) {
    const ref = parentSha ? objectId(parentSha) : branchPart(branch);
    const response = await this.request('/repos/' + repoParts(repo).join('/') + '/git/trees/' + ref);
    if (response.status === 409 && !parentSha) {
      await response.body?.cancel().catch(() => {});
      return { entries: [], truncated: false };
    }
    const data = await (await assertResponse(response)).json();
    const entries = data.tree.map(item => ({
      name: item.path, sha: item.sha, size: item.size,
      kind: item.type === 'tree' ? 'directory' : item.type === 'commit' ? 'submodule' : item.mode === '120000' ? 'symlink' : 'file',
    }));
    entries.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || a.name.localeCompare(b.name));
    return { entries, truncated: data.truncated === true };
  }

  async preview(repo, entry) {
    if (entry.size > PREVIEW_LIMIT) return { kind: 'large' };
    const response = await this.file(repo, entry, 15_000);
    return response.body ? previewText(response) : { kind: 'text', text: '' };
  }

  async file(repo, entry, timeout = TRANSFER_TIMEOUT) {
    if (entry?.size > BLOB_LIMIT) {
      throw new GitHubError('GitHub’s individual file API is limited to 100 MB. Try downloading the branch ZIP.');
    }
    const path = '/repos/' + repoParts(repo).join('/') + '/git/blobs/' + objectId(entry?.sha);
    return assertResponse(await this.request(path, { accept: RAW, timeout }));
  }

  async zip(repo, branch) {
    const path = '/repos/' + repoParts(repo).join('/') + '/zipball/' + branchPart(branch);
    const archive = await this.request(path, { redirect: 'manual' });
    if (archive.status !== 302) return assertResponse(archive);
    await archive.body?.cancel().catch(() => {});
    const target = new URL(archive.headers.get('location') || '', API);
    if (target.origin !== 'https://codeload.github.com' || target.username || target.password) {
      throw new GitHubError('GitHub returned an unexpected download address.');
    }
    let response;
    try {
      // The archive URL grants temporary access. Never send the GitHub token to it.
      response = await this.fetch(target.href, {
        credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(TRANSFER_TIMEOUT),
      });
    } catch {
      throw new GitHubError('Could not download the ZIP from GitHub. Please try again.');
    }
    return assertResponse(response);
  }
}

module.exports = { GitHubRepositories, repositoryUrl, safeFilename };

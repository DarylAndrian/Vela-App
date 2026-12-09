const DEVICE_PAGE = 'https://github.com/login/device';
const TOKEN_PAGE = 'https://github.com/login/oauth/access_token';

class GitHubError extends Error {
  constructor(message, code = 'REQUEST_FAILED') {
    super(message);
    this.code = code;
  }
}

function disconnected() {
  return new GitHubError('Sign in to GitHub to continue.', 'SIGNED_OUT');
}

class GitHubSession {
  constructor({ fetch, store, getApp, openDevicePage, now = Date.now }) {
    this.fetch = fetch;
    this.store = store;
    this.getApp = getApp;
    this.openDevicePage = openDevicePage;
    this.now = now;
    this.queue = Promise.resolve();
    this.session = undefined;
    this.attempt = null;
  }

  // Serialize updates so concurrent requests cannot reuse a rotating refresh token.
  serialize(action) {
    const result = this.queue.then(action);
    this.queue = result.catch(() => {});
    return result;
  }

  async readSession() {
    const { clientId } = this.getApp();
    if (this.session === undefined) this.session = await this.store.read();
    return this.session?.clientId === clientId ? this.session : null;
  }

  async post(url, fields) {
    let response;
    try {
      response = await this.fetch(url, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new GitHubError('Could not reach GitHub. Check your connection and try again.');
    }
    if (response.status === 429) throw new GitHubError('GitHub is rate limiting sign-in. Please try again shortly.');
    try {
      if (response.ok || response.status === 400 || response.status === 401) return await response.json();
    } catch {
      // A proxy or service outage can return a response that is not JSON.
    }
    throw new GitHubError('GitHub sign-in is temporarily unavailable. Please try again.');
  }

  pendingStatus() {
    const { userCode, expiresAt, nextPoll } = this.attempt;
    return { state: 'pending', userCode, expiresAt, pollAfter: Math.max(250, nextPoll - this.now()) };
  }

  status() {
    return this.serialize(async () => {
      const { clientId } = this.getApp();
      if (!clientId) return { state: 'unconfigured' };
      if (await this.readSession()) {
        try {
          await this.accessToken();
          return { state: 'connected' };
        } catch (error) {
          if (error.code !== 'SIGNED_OUT') throw error;
        }
      }
      if (this.attempt?.expiresAt > this.now()) return this.pendingStatus();
      this.attempt = null;
      return { state: 'disconnected' };
    });
  }

  start() {
    return this.serialize(async () => {
      const { clientId } = this.getApp();
      if (!clientId) return { state: 'unconfigured' };
      if (await this.readSession()) return { state: 'connected' };
      if (this.attempt?.expiresAt > this.now()) return this.pendingStatus();
      this.attempt = null;
      const result = await this.post('https://github.com/login/device/code', {
        client_id: clientId,
        scope: 'offline_access',
      });
      if (typeof result.device_code !== 'string' || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(result.user_code)
        || !Number.isFinite(result.expires_in) || result.expires_in <= 0) {
        throw new GitHubError('Could not start GitHub sign-in. Check the GitHub App Client ID and enable Device Flow.');
      }
      const interval = Math.max(5, Number(result.interval) || 5) * 1000;
      this.attempt = {
        clientId, deviceCode: result.device_code, userCode: result.user_code,
        interval, nextPoll: this.now() + interval, expiresAt: this.now() + result.expires_in * 1000,
      };
      try {
        await this.openDevicePage(DEVICE_PAGE);
      } catch {
        // The workspace still shows the code and an Open GitHub button.
      }
      return this.pendingStatus();
    });
  }

  poll() {
    return this.serialize(async () => {
      const attempt = this.attempt;
      if (!attempt) return { state: await this.readSession() ? 'connected' : 'disconnected' };
      if (this.now() >= attempt.expiresAt) {
        this.attempt = null;
        throw new GitHubError('The GitHub sign-in code expired. Start sign-in again.', 'SIGN_IN_ENDED');
      }
      if (this.now() < attempt.nextPoll) return this.pendingStatus();
      attempt.nextPoll = this.now() + attempt.interval;
      const result = await this.post(TOKEN_PAGE, {
        client_id: attempt.clientId,
        device_code: attempt.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      });
      if (result.error === 'slow_down') {
        attempt.interval = Math.max(attempt.interval + 5000, (Number(result.interval) || 0) * 1000);
      }
      attempt.nextPoll = this.now() + attempt.interval;
      if (result.error === 'authorization_pending' || result.error === 'slow_down') return this.pendingStatus();
      this.attempt = null;
      if (result.error) {
        const message = result.error === 'access_denied' ? 'GitHub sign-in was declined.'
          : 'The GitHub sign-in could not be completed. Start sign-in again.';
        throw new GitHubError(message, 'SIGN_IN_ENDED');
      }
      await this.saveTokens(attempt.clientId, result);
      return { state: 'connected' };
    });
  }

  async saveTokens(clientId, result) {
    if (typeof result.access_token !== 'string' || !result.access_token
      || typeof result.refresh_token !== 'string' || !result.refresh_token
      || !Number.isFinite(result.expires_in) || result.expires_in <= 0
      || !Number.isFinite(result.refresh_token_expires_in) || result.refresh_token_expires_in <= 0) {
      throw new GitHubError('GitHub did not return an expiring session. Check the GitHub App configuration.', 'SIGN_IN_ENDED');
    }
    const now = this.now();
    const session = {
      clientId, accessToken: result.access_token, refreshToken: result.refresh_token,
      expiresAt: now + result.expires_in * 1000,
      refreshExpiresAt: now + result.refresh_token_expires_in * 1000,
    };
    // Keep the rotated token in memory even if Windows storage fails temporarily.
    this.session = session;
    this.needsSave = true;
    await this.store.write(session);
    this.needsSave = false;
    return session.accessToken;
  }

  async clear() {
    await this.store.clear();
    this.session = null;
    this.attempt = null;
    this.needsSave = false;
  }

  disconnect() {
    return this.serialize(() => this.clear());
  }

  cancel() {
    return this.serialize(() => { this.attempt = null; });
  }

  async accessToken(rejectedToken) {
    const session = await this.readSession();
    if (!session) throw disconnected();
    if (this.needsSave) {
      await this.store.write(session);
      this.needsSave = false;
    }
    if (session.accessToken !== rejectedToken && session.expiresAt > this.now() + 60_000) return session.accessToken;
    if (session.refreshExpiresAt <= this.now()) {
      await this.clear();
      throw disconnected();
    }
    const result = await this.post(TOKEN_PAGE, {
      client_id: session.clientId,
      grant_type: 'refresh_token',
      refresh_token: session.refreshToken,
    });
    if (['bad_refresh_token', 'invalid_grant', 'expired_token', 'token_expired', 'incorrect_client_credentials'].includes(result.error)) {
      await this.clear();
      throw disconnected();
    }
    if (result.error) throw new GitHubError('GitHub could not renew your session. Please try again.');
    return this.saveTokens(session.clientId, result);
  }

  async authorized(request) {
    const token = await this.serialize(() => this.accessToken());
    const response = await request(token);
    if (response.status !== 401) return response;
    await response.body?.cancel().catch(() => {});
    const renewed = await this.serialize(() => this.accessToken(token));
    const retry = await request(renewed);
    if (retry.status !== 401) return retry;
    await retry.body?.cancel().catch(() => {});
    await this.serialize(async () => {
      if ((await this.readSession())?.accessToken === renewed) await this.clear();
    });
    throw disconnected();
  }
}

module.exports = { GitHubSession, GitHubError, DEVICE_PAGE };

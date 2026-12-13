const { ipcMain, dialog, shell, clipboard, ClipboardItem, nativeImage, app } = require('electron');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const config = require('../config');
const { SafeTokenStore } = require('./tokenStore');
const { VelaConnector, AuthExpiredError, VelaApiError } = require('./connector');
const { ChartCodesApi } = require('./chartCodes');

let connector = null;
let chartsApi = null;
let notify = () => {};
let onAccountChanged = () => {};

function getConnector() {
  if (!connector) {
    connector = new VelaConnector({
      baseUrl: config.load().velaBaseUrl,
      store: new SafeTokenStore(),
      onAuthExpired: () => {
        notify('vela:auth-expired');
        onAccountChanged(false);
      },
    });
    chartsApi = new ChartCodesApi(connector);
  }
  return connector;
}

function syncBaseUrl() {
  if (connector) connector.setBaseUrl(config.load().velaBaseUrl);
}

async function status() {
  const c = getConnector();
  const baseUrl = c.baseUrl;
  const token = await c.store.get();
  if (!token) return { connected: false, identity: null, daysRemaining: null, baseUrl };
  try {
    const identity = await c.restore();
    return { connected: true, identity, daysRemaining: await c.daysRemaining(), baseUrl };
  } catch (err) {
    return { connected: false, identity: null, daysRemaining: null, baseUrl, error: err.message };
  }
}

function registerIpc({ notify: notifyFn, getWindow, accountChanged }) {
  notify = notifyFn;
  onAccountChanged = accountChanged;

  ipcMain.handle('vela:status', () => status());

  ipcMain.handle('vela:connect', async (_e, token) => {
    try {
      const identity = await getConnector().connect(token);
      onAccountChanged(true, identity);
      return { connected: true, identity, daysRemaining: await connector.daysRemaining(), baseUrl: connector.baseUrl };
    } catch (err) {
      return { connected: false, identity: null, daysRemaining: null, baseUrl: getConnector().baseUrl, error: err.message };
    }
  });

  ipcMain.handle('vela:disconnect', async () => {
    await getConnector().disconnect();
    onAccountChanged(false, null, 'disconnect');
  });

  ipcMain.handle('vela:open-site', () => shell.openExternal(config.load().velaBaseUrl));

  ipcMain.handle('app:open-external', (_e, url) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  const wrap = (fn) => async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: err.message, authExpired: err instanceof AuthExpiredError, status: err instanceof VelaApiError ? err.status : undefined };
    }
  };

  ipcMain.handle('charts:list', wrap(() => chartsApiAfter().list()));
  ipcMain.handle('charts:get', wrap((id) => chartsApiAfter().get(id)));
  ipcMain.handle('charts:create', wrap((title, mmd_code) => chartsApiAfter().create(title, mmd_code)));
  ipcMain.handle('charts:update', wrap((id, changes) => chartsApiAfter().update(id, changes)));
  ipcMain.handle('charts:delete', wrap((id) => chartsApiAfter().delete(id)));
  ipcMain.handle('charts:share', wrap((id, image) => chartsApiAfter().share(id, image)));
  ipcMain.handle('products:list', wrap(() => chartsApiAfter().listProducts()));

  ipcMain.handle('files:save', async (_e, { defaultName, filters, dataBase64, sourcePath }) => {
    const result = await dialog.showSaveDialog(getWindow(), { defaultPath: defaultName, filters });
    if (result.canceled || !result.filePath) return null;
    const temp = path.join(path.dirname(result.filePath), `.vela-${randomUUID()}.tmp`);
    try {
      await fs.promises.writeFile(temp, Buffer.from(dataBase64, 'base64'), { flag: 'wx' });
      if (sourcePath) await protectSourcePdf(sourcePath, result.filePath);
      await fs.promises.rename(temp, result.filePath);
    } finally {
      await fs.promises.rm(temp, { force: true }).catch(() => {});
    }
    return result.filePath;
  });

  ipcMain.handle('files:reveal', async (_e, target) => {
    if (typeof target !== 'string' || !path.isAbsolute(target)) return { ok: false };
    const info = await fs.promises.stat(target).catch(() => null);
    if (!info) return { ok: false };
    if (info.isDirectory()) return { ok: (await shell.openPath(target)) === '' };
    shell.showItemInFolder(target);
    return { ok: true };
  });

  ipcMain.handle('files:open-images', async () => {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: 'Select images',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }],
    });
    if (result.canceled) return [];
    return result.filePaths.map((p) => ({
      name: require('path').basename(p),
      dataBase64: fs.readFileSync(p).toString('base64'),
    }));
  });

  // Electron 45 removed clipboard.writeImage; images go through ClipboardItem.
  ipcMain.handle('clipboard:write-image', (_e, pngBase64) => {
    const image = nativeImage.createFromBuffer(Buffer.from(pngBase64, 'base64'));
    if (image.isEmpty()) throw new Error('The image could not be read.');
    const png = image.toPNG();
    return clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
  });

  ipcMain.handle('clipboard:write-text', (_e, text) => clipboard.writeText(text));
}

async function protectSourcePdf(sourcePath, destination) {
  const normalize = (file) => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
  if (normalize(sourcePath) === normalize(destination)) {
    throw new Error('Choose a different file name or folder to protect the original PDF.');
  }
  const target = await fs.promises.stat(destination, { bigint: true }).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!target) return;
  const source = await fs.promises.stat(sourcePath, { bigint: true }).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (source && source.dev === target.dev && source.ino === target.ino) {
    throw new Error('Choose a different file name or folder to protect the original PDF.');
  }
}

function chartsApiAfter() {
  getConnector();
  return chartsApi;
}

module.exports = { registerIpc, syncBaseUrl, status };

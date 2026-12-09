const { WebContentsView, dialog, ipcMain, shell } = require('electron');
const path = require('path');

let win;
let send;
let workspace;
let activeId;
let onDiscard;
let boardFullscreen = false;
let fullscreenToggleAt = 0;
let fullscreenRequest = 0;
const views = new Map();

ipcMain.on('sign-pdf:dirty', (event, dirty) => {
  const entry = views.get('sign-pdf');
  if (entry?.view.webContents === event.sender) entry.dirty = dirty === true;
});

ipcMain.on('whiteboard:dirty', (event, dirty) => {
  const entry = views.get('whiteboard');
  if (entry?.view.webContents === event.sender) entry.dirty = dirty === true;
});

ipcMain.on('whiteboard:toggle-fullscreen', (event) => {
  const entry = views.get('whiteboard');
  if (entry?.view.webContents === event.sender) toggleBoardFullscreen();
});

function isPlainF11(input) {
  return input.type === 'keyDown' && input.key === 'F11' && !input.alt && !input.control && !input.meta && !input.shift;
}

function notifyBoardFullscreen(on) {
  const contents = views.get('whiteboard')?.view.webContents;
  if (contents && !contents.isDestroyed()) contents.send('whiteboard:fullscreen', on);
}

// Fullscreen is applied after the current input event. Calling it directly from
// before-input-event can deadlock the window's message loop on Windows.
function applyFullScreen(on) {
  const request = ++fullscreenRequest;
  setImmediate(() => {
    if (request !== fullscreenRequest || !win || win.isDestroyed() || win.isFullScreen() === on) return;
    win.setFullScreen(on);
  });
}

function toggleBoardFullscreen() {
  if (activeId !== 'whiteboard' || !win || win.isDestroyed()) return;
  const on = !win.isFullScreen();
  const now = Date.now();
  // Two handlers can see one F11. Ignore only that duplicate, not a following press that leaves fullscreen.
  if (on === boardFullscreen && now - fullscreenToggleAt < 300) return;
  fullscreenToggleAt = now;
  boardFullscreen = on;
  layout();
  notifyBoardFullscreen(on);
  applyFullScreen(on);
}

function syncBoardFullscreen() {
  const on = activeId === 'whiteboard' && !!win && !win.isDestroyed() && win.isFullScreen();
  boardFullscreen = on;
  layout();
  notifyBoardFullscreen(on);
}

function attach(browserWindow, sender, discarded = () => {}) {
  win = browserWindow;
  send = sender;
  onDiscard = discarded;
  workspace = null;
  win.webContents.on('before-input-event', focusWorkspace);
  win.on('enter-full-screen', syncBoardFullscreen);
  win.on('leave-full-screen', syncBoardFullscreen);
  win.on('close', (event) => {
    const dirtyPdf = views.get('sign-pdf')?.dirty;
    const dirtyBoard = views.get('whiteboard')?.dirty;
    const message = dirtyPdf && dirtyBoard ? 'Discard unsaved changes in Sign PDF and Whiteboard?'
      : dirtyBoard ? 'Discard unsaved changes to this Whiteboard?' : 'Discard unsaved changes to this PDF?';
    if ((dirtyPdf || dirtyBoard) && dialog.showMessageBoxSync(win, {
      type: 'warning',
      message,
      buttons: ['Keep editing', 'Discard changes'],
      defaultId: 0,
      cancelId: 0,
    }) !== 1) {
      event.preventDefault();
      return;
    }
    for (const id of views.keys()) discard(id);
  });
}

function layout() {
  const view = getView();
  if (!view || !win || win.isDestroyed()) return;
  const size = win.getContentBounds();
  const { x, y } = boardFullscreen && activeId === 'whiteboard' ? { x: 0, y: 0 } : (workspace || { x: 64, y: 52 });
  view.setBounds({ x, y, width: Math.max(0, size.width - x), height: Math.max(0, size.height - y) });
}

function setWorkspace(bounds) {
  if (!Number.isInteger(bounds?.x) || !Number.isInteger(bounds?.y) || bounds.x < 0 || bounds.y < 0) return;
  workspace = bounds;
  layout();
}

function focusWorkspace(event, input) {
  if (isPlainF11(input) && activeId === 'whiteboard') {
    event.preventDefault();
    if (!input.isAutoRepeat) toggleBoardFullscreen();
    return;
  }
  if (input.type !== 'keyDown' || input.key !== 'F6' || !getView()) return;
  event.preventDefault();
  getView().webContents.focus();
}

function discard(id) {
  const entry = views.get(id);
  if (!entry) return;
  views.delete(id);
  if (activeId === id) activeId = null;
  win.contentView.removeChildView(entry.view);
  if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close();
  onDiscard(id);
}

function deactivate() {
  const previous = activeId;
  getView()?.setVisible(false);
  activeId = null;
  if (boardFullscreen) {
    boardFullscreen = false;
    notifyBoardFullscreen(false);
    if (win && !win.isDestroyed()) applyFullScreen(false);
  }
  if (previous === 'connect' || previous === 'vault') discard(previous);
}

function openLocal(id, url, testSession) {
  const reactivated = id !== activeId;
  if (reactivated) deactivate();
  activeId = id;
  let entry = views.get(id);
  send('service:state', { type: 'opened', id, loading: !entry?.ready });

  if (!entry) {
    const isVault = id === 'vault';
    const preload = isVault || id === 'github' ? id + '.js' : 'preload.js';
    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        ...(isVault ? { partition: 'vela-vault', backgroundThrottling: false } : {}),
        ...(testSession ? { session: testSession } : {}),
        preload: path.join(__dirname, '..', 'preload', preload),
      },
    });
    entry = { view, ready: false };
    views.set(id, entry);
    view.setVisible(false);
    win.contentView.addChildView(view);
    const wc = view.webContents;
    wc.on('will-navigate', (event, target) => {
      if ((event.url || target)?.split('#')[0] !== url.split('#')[0]) event.preventDefault();
    });
    wc.setWindowOpenHandler(({ url: target }) => {
      if (!isVault && id !== 'github' && /^https?:\/\//i.test(target)) void shell.openExternal(target);
      return { action: 'deny' };
    });
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || activeId !== id) return;
      if (id === 'whiteboard' && isPlainF11(input)) {
        event.preventDefault();
        if (!input.isAutoRepeat) toggleBoardFullscreen();
        return;
      }
      if (input.key !== 'F6') return;
      event.preventDefault();
      win.webContents.focus();
      send('service:state', { type: 'focus-navigation' });
    });
    wc.once('did-finish-load', () => {
      entry.ready = true;
      if (activeId !== id) return;
      view.setVisible(true);
      send('service:state', { type: 'loaded', id });
    });
    const fail = (message) => {
      if (views.get(id) !== entry) return;
      const visible = activeId === id;
      discard(id);
      if (visible) send('service:state', { type: 'failed', id, message });
    };
    wc.on('did-fail-load', (_event, code, description, _url, mainFrame) => {
      if (code !== -3 && mainFrame) fail(`Couldn't open this workspace (${description}).`);
    });
    wc.on('render-process-gone', () => fail('This workspace closed unexpectedly.'));
    void wc.loadURL(url).catch((error) => fail(error.message));
  }

  layout();
  entry.view.setVisible(entry.ready);
  if (reactivated && id === 'github' && entry.ready) entry.view.webContents.send('github:active');
}

function showShell(destination = 'home') {
  deactivate();
  send('service:state', { type: 'shell', destination });
}

function getView(id = activeId) {
  return views.get(id)?.view || null;
}

function notifyViews(channel, payload) {
  for (const { view } of views.values()) {
    const contents = view.webContents;
    if (contents && !contents.isDestroyed()) contents.send(channel, payload);
  }
}

function getViewId() {
  return activeId;
}

module.exports = { attach, layout, setWorkspace, openLocal, showShell, discard, getView, getViewId, notifyViews };

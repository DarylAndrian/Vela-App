const { contextBridge, ipcRenderer } = require('electron');

const invoke = (method, ...args) => ipcRenderer.invoke('github:' + method, ...args);

contextBridge.exposeInMainWorld('github', {
  status: () => invoke('status'),
  config: () => invoke('config'),
  start: () => invoke('start'),
  poll: () => invoke('poll'),
  cancel: () => invoke('cancel'),
  disconnect: () => invoke('disconnect'),
  openSetup: () => invoke('setup-page'),
  openDevice: () => invoke('device-page'),
  saveConfig: (clientId, slug) => invoke('save-config', clientId, slug),
  manageAccess: () => invoke('manage-access'),
  repositories: () => invoke('repositories'),
  branches: repo => invoke('branches', repo),
  tree: (repo, branch, sha) => invoke('tree', repo, branch, sha),
  preview: (repo, entry) => invoke('preview', repo, entry),
  copyCode: code => invoke('copy-code', code),
  copyLink: repo => invoke('copy-link', repo),
  downloadFile: (repo, entry) => invoke('download-file', repo, entry),
  downloadZip: (repo, branch) => invoke('download-zip', repo, branch),
  onActive: callback => {
    const listener = () => callback();
    ipcRenderer.on('github:active', listener);
    return () => ipcRenderer.removeListener('github:active', listener);
  },
});

contextBridge.exposeInMainWorld('launcher', {
  getConfig: async () => ({ theme: (await ipcRenderer.invoke('config:get')).theme }),
  onEvent: callback => {
    ipcRenderer.on('service:state', (_event, value) => {
      if (value?.type === 'theme:changed') callback({ type: 'theme:changed', theme: value.theme });
    });
  },
});

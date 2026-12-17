const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  dashboard: () => ipcRenderer.invoke('dashboard'),
  profile: (key, action) => ipcRenderer.invoke('profile', {key, action}),
  pubgSettings: action => ipcRenderer.invoke('pubg-settings', action),
  detect: () => ipcRenderer.invoke('detect'),
  autoOptimize: () => ipcRenderer.invoke('auto-optimize'),
  donateOpen: () => ipcRenderer.invoke('donate-open'),
  cpuInstall: mode => ipcRenderer.invoke('cpu-install', { mode }),
  cpuUninstall: () => ipcRenderer.invoke('cpu-uninstall'),
  nvidia: (action) => ipcRenderer.invoke('nvidia', { action }),
  systemOpt: (items) => ipcRenderer.invoke('system-opt', { items }),
  powerPlan: () => ipcRenderer.invoke('power-plan'),
  systemRestore: () => ipcRenderer.invoke('system-restore'),
  restoreAll: () => ipcRenderer.invoke('restore-all'),
  openFolder: (target) => ipcRenderer.invoke('open-folder', { target }),
  qrCopy: (which) => ipcRenderer.invoke('qr-copy', which),
  qrOpen: (which) => ipcRenderer.invoke('qr-open', which),
  copyText: (text) => ipcRenderer.invoke('copy-text', { text }),
  winMin: () => ipcRenderer.invoke('win-min'),
  winClose: () => ipcRenderer.invoke('win-close'),
  version: () => ipcRenderer.invoke('app-version'),
  restartAdmin: () => ipcRenderer.invoke('restart-admin'),

  // 更新相关
  updateCheck: () => ipcRenderer.invoke('update-check'),
  updateDownload: (latest) => ipcRenderer.invoke('update-download', latest),
  updateApply: (file) => ipcRenderer.invoke('update-apply', { file }),
  updateOpenPage: (page) => ipcRenderer.invoke('update-open-page', { page }),
  onUpdateAvailable: (cb) => { ipcRenderer.on('update-available', (_e, d) => cb(d)); },
  onUpdateProgress: (cb) => { ipcRenderer.on('update-progress', (_e, d) => cb(d)); }
});

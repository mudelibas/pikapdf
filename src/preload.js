'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const subscribe = (channel) => (cb) => {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('api', {
  addPaths: (paths) => ipcRenderer.invoke('files:add', paths),
  pickFiles: () => ipcRenderer.invoke('files:pick'),
  /** Real filesystem path of a dropped File (File.path is gone in sandboxed renderers). */
  getPathForFile: (file) => {
    try { return webUtils.getPathForFile(file) || ''; } catch { return ''; }
  },
  listJobs: () => ipcRenderer.invoke('jobs:list'),
  onJobUpdate: subscribe('job:update'),
  onJobRemoved: subscribe('job:removed'),
  removeJob: (id) => ipcRenderer.invoke('job:remove', id),
  clearJobs: () => ipcRenderer.invoke('jobs:clear'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (partial) => ipcRenderer.invoke('settings:set', partial),
  pickSaveFolder: () => ipcRenderer.invoke('settings:pick-folder'),
  saveAll: () => ipcRenderer.invoke('save:all'),
  saveOneAs: (id) => ipcRenderer.invoke('save:one-as', id),
  reveal: (id) => ipcRenderer.invoke('job:reveal', id),
  copyErrorDetail: (id) => ipcRenderer.invoke('job:copy-error', id),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  openSource: () => ipcRenderer.invoke('app:open-source'),
  onMenuCommand: subscribe('menu:command'),
});

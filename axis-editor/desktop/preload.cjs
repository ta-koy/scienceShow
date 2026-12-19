const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('avatar', {
  acceptDrop: (file) => ipcRenderer.invoke('avatar:inspect', webUtils.getPathForFile(file)),
  choose: (kind) => ipcRenderer.invoke('avatar:choose', kind),
  run: (request) => ipcRenderer.invoke('avatar:run', request),
  continue: (measurement) => ipcRenderer.invoke('avatar:continue', measurement),
  stop: () => ipcRenderer.invoke('avatar:stop'),
  selectStage: (stage) => ipcRenderer.invoke('avatar:select-stage', stage),
  browser: (name) => ipcRenderer.invoke('avatar:browser', name),
  reveal: () => ipcRenderer.invoke('avatar:reveal'),
  onUpdate: (callback) => {
    ipcRenderer.on('avatar:update', (_event, value) => callback(value));
  },
});

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  readFile: (filePath) => ipcRenderer.invoke('file:read', filePath),
  writeFile: (filePath, content) => ipcRenderer.invoke('file:write', filePath, content),
  getDir: (filePath) => ipcRenderer.invoke('file:getDir', filePath),
  onFileOpen: (callback) => ipcRenderer.on('file:open', (event, filePath) => callback(filePath)),
  onSave: (callback) => ipcRenderer.on('file:save', (event) => callback()),
});

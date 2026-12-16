const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('grafcetDesktop', {
  chooseDirectory: () => ipcRenderer.invoke('gm:choose-directory'),
  listGrafcetFiles: (dir) => ipcRenderer.invoke('gm:list-grafcet-files', dir),
  readTextFile: (p) => ipcRenderer.invoke('gm:read-text-file', p),
  writeTextFile: (p, content) => ipcRenderer.invoke('gm:write-text-file', p, content),
  deleteFile: (p) => ipcRenderer.invoke('gm:delete-file', p),
  onOpenFile: (cb) => ipcRenderer.on('gm:open-file', (_e, p) => cb(p)),
  openNewWindow: (payload) => ipcRenderer.invoke('gm:new-window', payload),
  closeWindow: () => ipcRenderer.invoke('gm:close-window'),
  closeOtherWindows: () => ipcRenderer.invoke('gm:close-other-windows'),
  windowCount: () => ipcRenderer.invoke('gm:window-count'),
  onWindowCount: (cb) => ipcRenderer.on('gm:window-count', (_e, n) => cb(n)),
  chooseSavePath: (defaultPath) => ipcRenderer.invoke('gm:choose-save-path', defaultPath),
  writeBinaryFile: (p, bytes) => ipcRenderer.invoke('gm:write-binary-file', p, bytes),
  statFile: (p) => ipcRenderer.invoke('gm:stat-file', p),
  moveFile: (src, dst) => ipcRenderer.invoke('gm:move-file', src, dst),
});

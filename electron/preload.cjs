const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', { relay: () => ipcRenderer.invoke('relay'), fullscreen: v => ipcRenderer.invoke('fullscreen', v), quit: () => ipcRenderer.invoke('quit') });

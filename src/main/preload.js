'use strict';
// The only bridge between the sandboxed UI and the main process: one RPC function.
// Allowed channel names are enforced in the main process (ipc.js).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pos', {
  call: (name, payload) => ipcRenderer.invoke('rpc', String(name), payload === undefined ? null : payload),
});

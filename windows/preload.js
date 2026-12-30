'use strict';
const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('Host', {
  build: ipcRenderer.sendSync('build'),
  http: (host, path, body, auth) => ipcRenderer.invoke('http', host, path, body, auth),
  mdns: on => ipcRenderer.invoke('mdns', on),
  bleSearch: () => ipcRenderer.invoke('ble-search'),
  blePick: id => ipcRenderer.invoke('ble-pick', id),
  fetchRelease: p => ipcRenderer.invoke('fetch-release', p),
  openRelease: p => ipcRenderer.invoke('open-release', p),
  awake: on => ipcRenderer.invoke('awake', on),
  onDevices: f => ipcRenderer.on('ble-devices', (e, l) => f(l)),
  onWifi: f => ipcRenderer.on('found-wifi', (e, ip, name) => f(ip, name))
});

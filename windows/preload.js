'use strict';
/*
  PRELOAD.JS
  The door between the page and main.js.

  For safety, the page cannot touch the PC: it has no access to files, programs or the network.
  This file gives the page a short list of functions, under the name "Host". Each one sends a message to
  main.js, which does the work and answers. Anything that is not on this list is impossible for the page.
*/
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('Host', {
  // The page asks for something. "invoke" sends the request and waits for the answer.
  appBuild: ipcRenderer.sendSync('app-build'),
  askController: function (address, path, body, proof) { return ipcRenderer.invoke('ask-controller', address, path, body, proof); },
  searchNetwork: function (on) { return ipcRenderer.invoke('search-network', on); },
  searchBluetooth: function () { return ipcRenderer.invoke('search-bluetooth'); },
  chooseBluetooth: function (id) { return ipcRenderer.invoke('choose-bluetooth', id); },
  download: function (path) { return ipcRenderer.invoke('download', path); },
  openRelease: function (path) { return ipcRenderer.invoke('open-release', path); },
  keepAwake: function (on) { return ipcRenderer.invoke('keep-awake', on); },

  // main.js has news. The page gives us a function to call when that happens.
  whenBluetoothFound: function (callback) {
    ipcRenderer.on('bluetooth-found', function (event, devices) { callback(devices); });
  },
  whenNetworkFound: function (callback) {
    ipcRenderer.on('network-found', function (event, address, name) { callback(address, name); });
  }
});

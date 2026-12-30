'use strict';
/*
  CONNECT.JS
  Screen 1: finds controllers and connects to one.
*/

// The controller we are connected to, or trying to reach.
// kind is 'ble' for Bluetooth or 'wifi'. id is its Bluetooth or IP address.
let connection = { kind: '', id: '', name: '' };

let foundControllers = [];
let reconnectAutomatically = false;       // connect to the last controller without asking
let searchTimer = 0;


// ---------- Searching ----------

function startSearch() {
  foundControllers = [];
  showFoundControllers();
  showControlScreen(false);
  setVisible('searching', true);
  setText('search-message', 'Looking for controllers');
  setVisible('search-again', false);
  device.startScan();

  // Searching uses a lot of battery, so stop after 20 seconds
  clearTimeout(searchTimer);
  searchTimer = setTimeout(stopSearch, 20000);
}

function stopSearch() {
  device.stopScan();
  setVisible('searching', false);
  setVisible('search-again', true);
  reconnectAutomatically = false;
}

// The app around us calls this for every controller it notices, often several times for the same one
function controllerFound(kind, id, name, signal) {
  name = name || 'Fiber banner';

  const last = recall('lastConnection');
  if (reconnectAutomatically && last && last.name === name && last.kind === kind) {
    connectTo(kind, id, name);
    return;
  }

  const known = foundControllers.some(function (found) { return found.kind === kind && found.id === id; });
  if (known) return;
  foundControllers.push({ kind: kind, id: id, name: name, signal: signal });
  showFoundControllers();
}

function describeSignal(signal) {         // in dBm: closer to 0 is stronger
  if (signal > -65) return 'strong';
  if (signal > -85) return 'fair';
  return 'weak';
}

function showFoundControllers() {
  const list = byId('controller-list');
  list.textContent = '';
  for (const found of foundControllers) {
    let details = 'Bluetooth, ' + describeSignal(found.signal) + ' signal';
    if (found.kind === 'wifi') details = 'Wi-Fi, ' + found.id;
    const row = makeListRow(found.name, details, function () {
      connectTo(found.kind, found.id, found.name);
    });
    list.append(row);
  }
  setVisible('controller-list', foundControllers.length > 0);
  setVisible('nothing-found', foundControllers.length === 0);
}

function bluetoothProblem(message) {
  setText('bluetooth-error', message);
}


// ---------- Connecting ----------

function connectTo(kind, id, name) {
  clearTimeout(searchTimer);
  reconnectAutomatically = false;
  cameFromMemory = false;
  connection = { kind: kind, id: id, name: name };
  showControlScreen(false);
  setText('connect-error', '');
  setText('search-message', 'Connecting to ' + name);
  setVisible('searching', true);
  setVisible('search-again', false);
  setVisible('controller-list', false);
  setVisible('nothing-found', false);
  device.connect(kind, id);
}

// The app around us calls this when something about the connection changes
function linkChanged(state, message) {
  if (state === 'hello') startLogin();         // connected, but not logged in yet
  if (state === 'denied') loginRefused();
  if (state === 'up') connectionReady();
  if (state === 'down') connectionLost(message);
}

function connectionReady() {
  loginAccepted();
  connected = true;
  cameFromMemory = false;
  remember('lastConnection', connection);
  setText('connect-error', '');
  setVisible('wifi-list', false);
  showControlScreen(true);
  updateScreen();
  loadMap();
  checkUpdateResult();
}

function connectionLost(message) {
  const wasConnected = connected;
  const triedLastWifi = (!wasConnected && connection.kind === 'wifi' && cameFromMemory);
  cleanUpAfterConnection();
  setText('connect-error', message);
  // Try to get back by ourselves if the connection dropped, or if the controller got a new address
  reconnectAutomatically = wasConnected || triedLastWifi;
  startSearch();
}

function cleanUpAfterConnection() {
  connected = false;
  clearMessages();
  closeCamera();
  stopFixing();
  stopDrawingArea();
  closeColorTest();
  closeWifiSheet();
  closeLoginSheet();
}

function disconnect() {
  cleanUpAfterConnection();
  device.disconnect();
  reconnectAutomatically = false;
  setText('connect-error', '');
  startSearch();
}


// ---------- The app comes and goes ----------

let cameFromMemory = false;               // true while we try the last Wi-Fi address without searching

function appOpened() {
  if (connected) return;
  const last = recall('lastConnection');
  if (last && last.kind === 'wifi') {     // we know its address, so try that right away
    connectTo(last.kind, last.id, last.name);
    cameFromMemory = true;
  } else {
    startSearch();
    reconnectAutomatically = (last !== null);
  }
}

function appClosed() {
  cleanUpAfterConnection();
  clearTimeout(searchTimer);
}

// Android's back button closes the topmost thing. Returns false if there is nothing left to close.
function backPressed() {
  if (isVisible('login-sheet')) { disconnect(); return true; }
  if (isVisible('wifi-sheet')) { closeWifiSheet(); return true; }
  if (isVisible('color-test-sheet')) { closeColorTest(); return true; }
  if (isVisible('camera-screen')) { closeCamera(); return true; }
  if (isVisible('fix-tools')) { stopFixing(); return true; }
  if (isVisible('area-tools')) { stopDrawingArea(); return true; }
  if (isVisible('control-screen') && !isVisible('lights-tab')) { openTab('lights-tab'); return true; }
  return false;
}


// ---------- Switching between screens and tabs ----------

function showControlScreen(visible) {
  const changes = (isVisible('control-screen') !== visible);
  if (changes) window.scrollTo(0, 0);
  setVisible('control-screen', visible);
  setVisible('find-screen', !visible);
}

const tabButtons = document.querySelectorAll('.tabs button');

function openTab(id) {
  for (const button of tabButtons) {
    const isThisOne = (button.dataset.tab === id);
    button.setAttribute('aria-selected', isThisOne);
    setVisible(button.dataset.tab, isThisOne);
  }
  window.scrollTo(0, 0);
  if (id === 'picture-tab') {
    updatePictureTab();
  } else {
    stopFixing();
    stopDrawingArea();
  }
}

for (const button of tabButtons) {
  button.onclick = function () { openTab(button.dataset.tab); };
}

function updateHeader() {
  setText('controller-name', controller.name);
  let type = 'Bluetooth';
  if (connection.kind === 'wifi') type = 'Wi-Fi, ' + connection.id;
  setText('connection-type', type);
}


// ---------- Buttons ----------

byId('disconnect').onclick = disconnect;

byId('search-again').onclick = function () {
  setText('connect-error', '');
  startSearch();
};

byId('address-form').onsubmit = function (event) {
  event.preventDefault();
  let address = byId('address').value.trim();
  address = address.replace('http://', '').replace(/\/.*$/, '');     // only keep what is between // and /
  if (address !== '') connectTo('wifi', address, address);
};

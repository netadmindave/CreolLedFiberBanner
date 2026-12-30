'use strict';
/*
  WIFI.JS
  Helps the controller join a Wi-Fi network. This only works over Bluetooth, so that nobody on
  the network can send the banner somewhere else.
*/

// settings.wst has one of these numbers. The same list is in WifiNetwork.h.
const WIFI_NOT_SET_UP = 0;
const WIFI_CONNECTING = 1;
const WIFI_CONNECTED = 2;
const WIFI_WRONG_PASSWORD = 3;
const WIFI_NOT_FOUND = 4;

// Only the ESP32-C5 can use the newer 5 GHz networks
function canUse5GHz() {
  return controller.chip === 'ESP32-C5';
}


// ---------- Showing how it is going ----------

function describeWifi() {
  const state = Number(settings.wst);
  const network = decodeName(settings.ssid);
  if (state === WIFI_CONNECTING) return 'Connecting to ' + network + '…';
  if (state === WIFI_CONNECTED) return 'Connected to ' + network + ' at ' + settings.ip + '.';
  if (state === WIFI_WRONG_PASSWORD) return "Couldn't join " + network + '. The password is probably wrong.';
  if (state === WIFI_NOT_FOUND) {
    if (canUse5GHz()) return "Can't find " + network + '. Check that it is in range.';
    return "Can't find " + network + '. Check that it is in range and 2.4 GHz.';
  }
  return 'Not set up. Choose a network to control the lights over Wi-Fi.';
}

function updateWifi() {
  const state = Number(settings.wst);
  const viaWifi = (connection.kind === 'wifi');
  const searching = (settings.scn === '1');

  let text = describeWifi();
  if (viaWifi) text += ' To change networks, connect over Bluetooth.';
  setText('wifi-status', text);
  byId('wifi-status').className = (state >= WIFI_WRONG_PASSWORD) ? 'warning' : '';
  setText('wifi-bands', canUse5GHz() ? 'The ESP32-C5 can use 2.4 GHz and 5 GHz networks.' : 'This chip only supports 2.4 GHz networks.');

  setVisible('wifi-tools', !viaWifi);
  setVisible('wifi-forget', state !== WIFI_NOT_SET_UP);
  setVisible('wifi-switch', !viaWifi && state === WIFI_CONNECTED);

  byId('wifi-search').disabled = searching;
  if (searching) setText('wifi-search', 'Searching…');
  else if (state === WIFI_NOT_SET_UP) setText('wifi-search', 'Choose a network');
  else setText('wifi-search', 'Change network');
}


// ---------- Searching for networks ----------

function searchForNetworks() {
  changeSetting('scan', 1);

  // If nothing has happened after 20 seconds, the news got lost somewhere. Stop waiting for it.
  setTimeout(function () {
    if (connected && settings.scn === '1') {
      settings.scn = '0';
      showNetworks('');
      updateScreen();
    }
  }, 20000);
}

function describeNetwork(signal, needsPassword) {
  let text = 'Weak';
  if (signal > -75) text = 'Fair';
  if (signal > -60) text = 'Strong';
  if (!needsPassword) text += ', open network';
  return text;
}

// The list looks like "Home,-50,1|Guest,-70,0": name, signal, and 1 if it needs a password
function showNetworks(text) {
  const list = byId('wifi-list');
  list.textContent = '';
  const entries = text.split('|').filter(function (entry) { return entry !== ''; });
  for (const entry of entries) {
    const [code, signal, lock] = entry.split(',');
    const name = decodeName(code);
    const needsPassword = (lock === '1');
    list.append(makeListRow(name, describeNetwork(Number(signal), needsPassword), function () {
      openWifiSheet(name, needsPassword);
    }));
  }

  let hint = 'Type the name yourself';
  if (entries.length === 0) hint = 'No networks found. Type the name yourself';
  list.append(makeListRow('Other network', hint, function () { openWifiSheet('', true); }));
  setVisible('wifi-list', true);
}


// ---------- The sheet that asks for the Wi-Fi password ----------

// An empty name means that you type it yourself
function openWifiSheet(name, needsPassword) {
  setText('wifi-sheet-title', name ? 'Join ' + name : 'Join another network');
  byId('wifi-name').value = name;
  byId('wifi-password').value = '';
  setVisible('wifi-name', name === '');
  setVisible('wifi-password', needsPassword);
  setVisible('wifi-sheet', true);
  if (name === '') byId('wifi-name').focus();
  else byId('wifi-password').focus();
}

function closeWifiSheet() {
  setVisible('wifi-sheet', false);
  byId('wifi-password').value = '';
}

// Sends the network to the controller. The password is encrypted on the way.
async function sendWifi(name, password) {
  const encrypted = encryptSecret(connectionKey, password);
  const ok = await sendAndWait('command', 'ssid=' + encodeName(name) + ';pass=' + encrypted);
  if (!ok) showToast("The network wasn't changed. Try again.");
}

byId('wifi-form').onsubmit = function (event) {
  event.preventDefault();
  const name = byId('wifi-name').value;
  const password = byId('wifi-password').value;
  if (name === '') {
    showToast('Enter the network name.');
    return;
  }
  if (password !== '' && password.length < 8) {
    showToast('Wi-Fi passwords have at least 8 characters.');
    return;
  }
  closeWifiSheet();
  setVisible('wifi-list', false);
  sendWifi(name, password);
};

byId('wifi-cancel').onclick = closeWifiSheet;
byId('wifi-search').onclick = searchForNetworks;
byId('wifi-forget').onclick = function () { sendWifi('', ''); };     // an empty name means "forget it"

byId('wifi-switch').onclick = function () {
  const address = settings.ip;
  const name = controller.name;
  cleanUpAfterConnection();
  device.disconnect();
  connectTo('wifi', address, name);
};

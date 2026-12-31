'use strict';
/*
  DESKTOP.JS
  Windows only. Offers the page the same functions as the Android app does (see device.js),
  under the name "Native". So the rest of the page does not notice on which device it runs.

    DesktopBluetooth   a connection over Bluetooth, using the browser's own Bluetooth functions
    DesktopWifi        a connection over Wi-Fi, with help from main.js
    window.Native      the functions for the page

  Both kinds of connection have the same methods: open, login, read, write and close.
  They are the Windows versions of BluetoothLink.java and WifiLink.java, which explain more.
*/

let currentLink = null;                              // the connection in use, or null

// Closes this connection and tells the page why. Does nothing if we already closed it ourselves.
function linkFailed(link, message) {
  if (link !== currentLink) return;
  closeCurrentLink();
  linkChanged('down', message);
}

function closeCurrentLink() {
  if (currentLink !== null) currentLink.close();
  currentLink = null;
}

// Gives up on something that takes too long
function withTimeLimit(promise, milliseconds) {
  const alarm = new Promise(function (finished, failed) {
    setTimeout(function () { failed(new Error('took too long')); }, milliseconds);
  });
  return Promise.race([promise, alarm]);             // whichever is first
}

// Runs tasks one after another: each one waits until the previous one is done.
// Both Bluetooth and the ESP32's web server can only do one thing at a time.
class TaskQueue {
  constructor() {
    this.lastTask = Promise.resolve();
  }
  add(task) {
    const result = this.lastTask.then(task);
    this.lastTask = result.catch(function () {});    // if a task fails, the next one still gets its turn
    return result;
  }
}


// ------------------------------------------------------------------------------------------
// Bluetooth
// ------------------------------------------------------------------------------------------

// The addresses of the service and its mailboxes. They must be the same as in Bluetooth.h.
function bluetoothAddress(number) {
  return '7a1e000' + number + '-5c3b-4f0e-9a52-6e656f706978';
}
const BLUETOOTH_SERVICE = bluetoothAddress(1);
const MAILBOXES = {
  set: bluetoothAddress(2),                          // we write commands here
  state: bluetoothAddress(3),
  info: bluetoothAddress(4),
  nets: bluetoothAddress(5),
  data: bluetoothAddress(6),                         // we write pieces of files here
  page: bluetoothAddress(7)                          // one page of a file
};

class DesktopBluetooth {
  constructor(bluetoothDevice) {
    this.kind = 'ble';
    this.device = bluetoothDevice;
    this.mailboxes = {};
    this.queue = new TaskQueue();
    this.ready = false;                              // logged in
    this.isReading = false;
    this.checkTimer = 0;
  }

  async open() {
    const link = this;
    this.device.ongattserverdisconnected = function () {
      if (link.ready) linkFailed(link, 'The Bluetooth connection dropped.');
    };
    try {
      const service = await this.findService();
      for (const name in MAILBOXES) {
        this.mailboxes[name] = await service.getCharacteristic(MAILBOXES[name]);
      }

      // The ESP32 "rings a bell" when a setting changes. The browser also calls this when we read by ourselves,
      // so ignore it during a read. Otherwise reading would cause reading would cause reading...
      this.mailboxes.state.oncharacteristicvaluechanged = function () {
        if (link.ready && !link.isReading) link.refreshState();
      };
      await this.mailboxes.state.startNotifications();

      const info = await this.read('info');          // before the login: only a name and a challenge
      if (link !== currentLink) return;              // you canceled it meanwhile
      textArrived('info', info);
      linkChanged('hello', '');
    } catch (error) {
      linkFailed(this, "Couldn't connect over Bluetooth. Move closer and try again.");
    }
  }

  // The first try often fails, so try three times
  async findService() {
    for (let tries = 1; ; tries++) {
      try {
        const server = await withTimeLimit(this.device.gatt.connect(), 15000);
        return await server.getPrimaryService(BLUETOOTH_SERVICE);
      } catch (error) {
        if (tries === 3 || this !== currentLink) throw error;
        await sleep(700);
      }
    }
  }

  async login(key) {
    try {
      const proof = bytesToHex(hmac(hexToBytes(key), 'login'));
      await this.write('set', 'auth=' + proof);
      const info = await this.read('info');
      if (this !== currentLink) return;
      if (!info.includes('max=')) {                 // we still do not get to see what it can do
        linkChanged('denied', '');
        return;
      }
      const state = await this.read('state');
      if (this !== currentLink) return;
      this.ready = true;
      textArrived('info', info);
      textArrived('state', state);
      linkChanged('up', '');
      // We could miss the bell during a read, so also look every 3 seconds
      const link = this;
      this.checkTimer = setInterval(function () { link.refreshState(); }, 3000);
    } catch (error) {
      linkFailed(this, "Couldn't log in to the controller.");
    }
  }

  async refreshState() {
    if (this.isRefreshing) return;                   // one is already on its way
    this.isRefreshing = true;
    try {
      const state = await this.read('state');
      if (this === currentLink) textArrived('state', state);
    } catch (error) {
      // If the connection is gone, we will hear about that separately
    }
    this.isRefreshing = false;
  }

  read(name) {
    const link = this;
    return this.queue.add(async function () {
      link.isReading = true;
      try {
        const value = await withTimeLimit(link.mailboxes[name].readValue(), 9000);
        return new TextDecoder().decode(value);
      } finally {
        link.isReading = false;                      // also when it failed
      }
    });
  }

  // For 'data', the text is base64. It takes up less room if we turn it back into bytes.
  write(name, text) {
    const link = this;
    const bytes = (name === 'data') ? base64ToBytes(text) : textToBytes(text);
    return this.queue.add(function () {
      return withTimeLimit(link.mailboxes[name].writeValueWithResponse(bytes), 9000);
    });
  }

  close() {
    this.ready = false;
    clearInterval(this.checkTimer);
    this.device.ongattserverdisconnected = null;
    if (this.mailboxes.state) this.mailboxes.state.oncharacteristicvaluechanged = null;
    this.device.gatt.disconnect();
  }
}


// ------------------------------------------------------------------------------------------
// Wi-Fi
// ------------------------------------------------------------------------------------------

const WIFI_CHECK_TIME = 1500;                        // milliseconds between two looks at the settings

class DesktopWifi {
  constructor(address) {
    this.kind = 'wifi';
    this.address = address;
    this.queue = new TaskQueue();
    this.key = null;                                 // the password mixed with the challenge
    this.challenge = '';
    this.counter = 0;                                // every request has a higher number than the one before
    this.checkTimer = 0;
    this.failedChecks = 0;
  }

  async open() {
    try {
      const info = await this.read('info');
      if (this !== currentLink) return;
      if (!info.startsWith('v=')) throw new Error('not a controller');
      this.challenge = readFields(info).nonce;
      textArrived('info', info);
      linkChanged('hello', '');
    } catch (error) {
      this.nobodyThere();
    }
  }

  async login(key) {
    this.key = hexToBytes(key);
    try {
      const info = await this.read('info');
      const state = await this.read('state');
      if (this !== currentLink) return;
      textArrived('info', info);
      textArrived('state', state);
      linkChanged('up', '');
      this.planNextCheck();
    } catch (error) {
      if (this !== currentLink) return;
      if (error.message.includes('code 401')) {      // the web server's way to say "you may not see this"
        this.key = null;
        linkChanged('denied', '');
      } else {
        this.nobodyThere();
      }
    }
  }

  nobodyThere() {
    linkFailed(this, 'No controller answered at ' + this.address + '. Check that this PC is on the same network.');
  }

  read(name) {
    return this.request('/' + name, null);
  }

  write(name, text) {
    return this.request('/' + name, text);
  }

  request(path, body) {
    const link = this;
    return this.queue.add(function () {
      return Host.askController(link.address, path, body, link.makeProof(path, body));
    });
  }

  // Shows that this request comes from someone who knows the password. The counter makes sure
  // that nobody can record a request and send it again later.
  makeProof(path, body) {
    if (this.key === null) return null;
    this.counter++;
    const message = this.counter + '\n' + path + '\n' + (body || '');
    return this.challenge + '.' + this.counter + '.' + bytesToHex(hmac(this.key, message));
  }

  // Over Wi-Fi, the controller cannot ring a bell. So we look at the settings again and again.
  planNextCheck() {
    const link = this;
    this.checkTimer = setTimeout(function () { link.checkState(); }, WIFI_CHECK_TIME);
  }

  async checkState() {
    try {
      const state = await this.read('state');
      this.failedChecks = 0;
      if (this === currentLink) textArrived('state', state);
    } catch (error) {
      this.failedChecks++;
    }
    if (this !== currentLink) return;
    if (this.failedChecks >= 3) linkFailed(this, 'The Wi-Fi connection dropped.');
    else this.planNextCheck();
  }

  close() {
    clearTimeout(this.checkTimer);
  }
}


// ------------------------------------------------------------------------------------------
// Searching with Bluetooth
//
// requestDevice() searches until a device is chosen. Meanwhile, main.js sends us the list of devices
// (whenBluetoothFound), and we choose one with Host.chooseBluetooth(id). An empty id cancels the search.
// ------------------------------------------------------------------------------------------

let bluetoothIsSearching = false;
let searchAgainAfterwards = false;
let wantedBluetoothId = null;                        // you tapped this one, so take it when we see it
let wantedTimer = 0;

// main.js runs this function, in a way that the browser accepts as a click
async function searchWithBluetooth() {
  if (bluetoothIsSearching) return;
  const available = navigator.bluetooth && await navigator.bluetooth.getAvailability();
  if (!available) {
    bluetoothProblem('Bluetooth is off, or this PC has none. Turn it on in Windows settings, or connect over Wi-Fi.');
    if (wantedBluetoothId !== null) {
      forgetWantedDevice();
      linkChanged('down', 'Bluetooth is not available.');
    }
    return;
  }

  bluetoothProblem('');
  bluetoothIsSearching = true;
  let chosen = null;
  try {
    chosen = await navigator.bluetooth.requestDevice({ filters: [{ services: [BLUETOOTH_SERVICE] }] });
  } catch (error) {
    // the search was canceled
  }
  bluetoothIsSearching = false;

  if (searchAgainAfterwards) {
    searchAgainAfterwards = false;
    Host.searchBluetooth();
  } else if (chosen !== null && wantedBluetoothId !== null) {
    forgetWantedDevice();
    useLink(new DesktopBluetooth(chosen));
  }
}

function cancelBluetoothSearch() {
  if (bluetoothIsSearching) Host.chooseBluetooth('');
}

function connectWithBluetooth(id) {
  wantedBluetoothId = id;
  wantedTimer = setTimeout(function () {
    forgetWantedDevice();
    cancelBluetoothSearch();
    linkChanged('down', "Couldn't find it over Bluetooth. Move closer and try again.");
  }, 20000);
  if (bluetoothIsSearching) Host.chooseBluetooth(id);
  else Host.searchBluetooth();                       // it is chosen as soon as we see it again
}

function forgetWantedDevice() {
  wantedBluetoothId = null;
  clearTimeout(wantedTimer);
}

Host.whenBluetoothFound(function (devices) {
  for (const found of devices) {
    if (wantedBluetoothId === null) controllerFound('ble', found.id, found.name, -60);         // we do not get the real signal
    else if (found.id === wantedBluetoothId) Host.chooseBluetooth(found.id);
  }
});

Host.whenNetworkFound(function (address, name) {
  controllerFound('wifi', address, name, 0);
});


// ------------------------------------------------------------------------------------------
// The functions for the page
// ------------------------------------------------------------------------------------------

function useLink(link) {
  closeCurrentLink();
  currentLink = link;
  link.open();
}

// Sends something and tells the page if it arrived
async function sendThroughLink(name, text) {
  const link = currentLink;
  if (link === null) {
    messageSent(false);
    return;
  }
  let ok = true;
  try {
    await link.write(name, text);
  } catch (error) {
    ok = false;
  }
  if (link === currentLink) messageSent(ok);
}

async function readThroughLink(name) {
  const link = currentLink;
  if (link === null) return;
  try {
    const text = await link.read(name);
    if (link === currentLink) textArrived(name, text);
  } catch (error) {
    // the page asks again if it needs it
  }
}

window.Native = {
  platform: 'windows',
  appBuild: function () { return Host.appBuild; },

  startScan: function () {
    Host.searchNetwork(true);
    if (bluetoothIsSearching) {                      // start over, so that we hear about every device again
      searchAgainAfterwards = true;
      cancelBluetoothSearch();
    } else {
      Host.searchBluetooth();
    }
  },
  stopScan: function () {
    Host.searchNetwork(false);
    if (wantedBluetoothId === null) cancelBluetoothSearch();
  },

  connect: function (kind, id) {
    Host.searchNetwork(false);
    closeCurrentLink();
    forgetWantedDevice();
    if (kind === 'wifi') {
      cancelBluetoothSearch();
      useLink(new DesktopWifi(id));
    } else {
      connectWithBluetooth(id);
    }
  },
  login: function (key) { if (currentLink !== null) currentLink.login(key); },
  disconnect: closeCurrentLink,

  send: function (command) { sendThroughLink('set', command); },
  sendData: function (base64) { sendThroughLink('data', base64); },
  readNets: function () { if (currentLink !== null && currentLink.kind === 'ble') readThroughLink('nets'); },
  readPage: function () { readThroughLink('page'); },

  // The browser asks where to save it
  saveFile: function (name, text) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    link.download = name;
    link.click();
  },

  keepAwake: function (on) { Host.keepAwake(on); },
  openRelease: function (path) { Host.openRelease(path); },
  fetch: async function (number, path) {
    const base64 = await Host.download(path);
    downloadFinished(number, base64);
  }
};

document.documentElement.style.colorScheme = 'dark'; // dark scroll bars
window.addEventListener('load', function () { appOpened(); });

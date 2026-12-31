'use strict';
/*
  MAIN.JS
  The Windows app. It uses Electron, which is a web browser that you can build your own program with.

  THE IDEA
    The window shows the same page as the Android app. This file opens the window, and does the
    few things that a web page may not do by itself:
      1. send requests to the ESP32
      2. find the ESP32 on the network
      3. choose a Bluetooth device
      4. download new versions

  THE OTHER FILES
    preload.js   the door between the page and this file
    desktop.js   runs inside the page, and offers it the same functions as the Android app does
*/
const { app, BrowserWindow, ipcMain, Menu, net, powerSaveBlocker, protocol, session, shell } = require('electron');
const dgram = require('dgram');                      // for network messages without a connection (UDP)
const dnsPacket = require('dns-packet');             // for reading and writing the messages of part 3
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const PAGE_FOLDER = path.join(__dirname, 'ui');
const PAGE_ORIGIN = 'app://banner';                  // the made-up address of our page
const RELEASES = process.env.BANNER_TEST || 'https://github.com/netadmindave/CreolLedFiberBanner/releases/';
const LARGEST_DOWNLOAD = 8 * 1024 * 1024;            // 8 MB

let mainWindow = null;


// ------------------------------------------------------------------------------------------
// 1. The window
// ------------------------------------------------------------------------------------------

// This must happen before the app is ready: our made-up address counts as a secure page.
// Otherwise the page would not get the camera or Bluetooth.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }
]);

// If the app is already open, show that window instead of opening a second one
const isFirstCopy = app.requestSingleInstanceLock();
if (!isFirstCopy) app.quit();
app.on('second-instance', function () {
  if (mainWindow === null) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on('window-all-closed', function () { app.quit(); });

app.whenReady().then(function () {
  Menu.setApplicationMenu(null);                     // no File, Edit, View... at the top
  protocol.handle('app', loadPageFile);
  session.defaultSession.setPermissionRequestHandler(function (contents, permission, answer, details) {
    answer(isAllowed(permission, details.requestingUrl || '', details));
  });
  session.defaultSession.setPermissionCheckHandler(function (contents, permission, origin, details) {
    return isAllowed(permission, origin, details);
  });
  openWindow();
});

function openWindow() {
  mainWindow = new BrowserWindow({
    width: 560,
    height: 900,
    minWidth: 380,
    minHeight: 500,
    backgroundColor: '#15171b',
    title: app.getName(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,                        // these three keep the page away from the PC
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false                    // keep working at full speed behind other windows
    }
  });
  mainWindow.on('closed', function () { mainWindow = null; });

  // The page may not open other windows or go to another address
  const contents = mainWindow.webContents;
  contents.setWindowOpenHandler(function () { return { action: 'deny' }; });
  contents.on('will-navigate', function (event) { event.preventDefault(); });
  contents.on('select-bluetooth-device', bluetoothDevicesFound);
  mainWindow.loadURL(PAGE_ORIGIN + '/index.html');
}

// The page asks for one of its files
async function loadPageFile(request) {
  const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
  const fileName = path.basename(new URL(request.url).pathname);     // only the name, so it cannot leave the folder
  const type = types[path.extname(fileName)];
  try {
    if (type === undefined) throw new Error('unknown type');
    const content = await fs.promises.readFile(path.join(PAGE_FOLDER, fileName));
    return new Response(content, { headers: { 'content-type': type + '; charset=utf-8' } });
  } catch (error) {
    return new Response('', { status: 404 });        // 404 means "not found"
  }
}

// The page may use the camera (but never the microphone) and Bluetooth, and nothing else
function isAllowed(permission, origin, details) {
  if (!origin.startsWith(PAGE_ORIGIN)) return false;
  if (permission === 'bluetooth') return true;
  if (permission === 'media') {
    const wanted = details.mediaTypes || [details.mediaType];
    return !wanted.includes('audio');
  }
  return false;
}


// ---------- Talking to the page ----------

// Tells the page something. preload.js receives it.
function tellPage(name, ...values) {
  if (mainWindow !== null) mainWindow.webContents.send(name, ...values);
}

// Offers a function to the page. We check that the request really comes from our own page.
function offer(name, action) {
  ipcMain.handle(name, function (event, ...values) {
    const isOurPage = event.senderFrame && event.senderFrame.url.startsWith(PAGE_ORIGIN + '/');
    if (!isOurPage) throw new Error('This page may not do that.');
    return action(...values);
  });
}

// The version of this app. The build script writes it into build.txt.
ipcMain.on('app-build', function (event) {
  let build = 0;
  try {
    build = Number(fs.readFileSync(path.join(__dirname, 'build.txt'), 'utf8')) || 0;
  } catch (error) {
    // There is no such file if you start the app without building it
  }
  event.returnValue = build;
});

// Keeps the screen on while mapping
let screenKeeper = null;
offer('keep-awake', function (on) {
  if (on && screenKeeper === null) {
    screenKeeper = powerSaveBlocker.start('prevent-display-sleep');
  }
  if (!on && screenKeeper !== null) {
    powerSaveBlocker.stop(screenKeeper);
    screenKeeper = null;
  }
});


// ------------------------------------------------------------------------------------------
// 2. Sending requests to the ESP32
// ------------------------------------------------------------------------------------------

const CONTROLLER_PATHS = ['/info', '/state', '/page', '/set', '/data'];

// body is the text to send, or null if we only want to read. proof shows that we know the password.
offer('ask-controller', function (address, askedPath, body, proof) {
  const addressLooksRight = /^[A-Za-z0-9.-]{1,80}(:[0-9]{1,5})?$/.test(address);
  if (!addressLooksRight || !CONTROLLER_PATHS.includes(askedPath)) throw new Error('bad request');

  const [hostname, port] = address.split(':');
  const headers = {};
  if (body !== null) {
    headers['Content-Type'] = 'text/plain';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  if (proof !== null && /^[0-9a-f.]{1,140}$/.test(proof)) headers['X-Auth'] = proof;

  const options = {
    hostname: hostname,
    port: port || 80,
    path: askedPath,
    method: (body === null) ? 'GET' : 'POST',
    headers: headers,
    agent: false                                     // a new connection every time
  };

  // A Promise is an answer that will come later: "finished" delivers it, "failed" reports an error
  return new Promise(function (finished, failed) {
    const request = http.request(options, function (response) {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', function (piece) {
        text += piece;
        if (text.length > 8192) request.destroy(new Error('answer too long'));
      });
      response.on('end', function () {
        if (response.statusCode === 200) finished(text);
        else failed(new Error('code ' + response.statusCode));
      });
    });
    request.setTimeout(4000, function () { request.destroy(new Error('no answer')); });
    request.on('error', failed);
    if (body !== null) request.write(body);
    request.end();
  });
});


// ------------------------------------------------------------------------------------------
// 3. Finding the ESP32 on the network
//
// We ask everyone on the network at once: "who offers _fiberbanner?" The ESP32 answers with its name.
// This is called mDNS. The question goes to a special address that every device listens to.
// ------------------------------------------------------------------------------------------

const MDNS_ADDRESS = '224.0.0.251';
const MDNS_PORT = 5353;
const OUR_SERVICE = '_fiberbanner._tcp.local';

let networkSockets = [];                             // a "socket" is an open line to the network
let askTimer = 0;

offer('search-network', function (on) {
  stopNetworkSearch();
  if (on) startNetworkSearch();
});

function stopNetworkSearch() {
  clearInterval(askTimer);
  for (const socket of networkSockets) socket.close();
  networkSockets = [];
}

function startNetworkSearch() {
  // A PC can be on several networks at once, for example Wi-Fi and a cable. Ask on all of them.
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses) {
      const isThisPc = address.internal && !process.env.BANNER_TEST;
      if (address.family === 'IPv4' && !isThisPc) openNetworkSocket(address.address);
    }
  }
  askNetwork();
  askTimer = setInterval(askNetwork, 2000);          // a question can get lost, so repeat it
}

function openNetworkSocket(ownAddress) {
  const socket = dgram.createSocket('udp4');
  socket.on('error', function () {});                // a network without internet, for example. Not a problem.
  socket.on('message', function (message, sender) { readNetworkAnswer(message, sender.address); });
  // Port 0 means "any free port". The answers come straight back to it, so Windows Firewall has nothing to ask.
  socket.bind(0, ownAddress, function () {
    try {
      socket.setMulticastInterface(ownAddress);
    } catch (error) {
      // this network does not support it
    }
  });
  networkSockets.push(socket);
}

function askNetwork() {
  const question = dnsPacket.encode({ type: 'query', id: 0, questions: [{ type: 'PTR', name: OUR_SERVICE }] });
  for (const socket of networkSockets) {
    socket.send(question, MDNS_PORT, MDNS_ADDRESS, function () {});  // errors do not matter, we ask again soon
  }
}

function readNetworkAnswer(message, address) {
  let answers;
  try {
    answers = dnsPacket.decode(message).answers;
  } catch (error) {
    return;                                          // not a message that we understand
  }
  for (const answer of answers) {
    const isOurs = (answer.type === 'PTR' && answer.name.toLowerCase() === OUR_SERVICE);
    if (!isOurs) continue;
    const name = String(answer.data).split('.')[0];  // "FiberBanner-A1B2._fiberbanner._tcp.local"
    tellPage('network-found', address, name);
  }
}


// ------------------------------------------------------------------------------------------
// 4. Choosing a Bluetooth device
//
// The page does the Bluetooth itself (see desktop.js). But a browser only lets a page use a device that the user
// has chosen from a list. Normally the browser shows that list. Here, we pass it on to our own page.
// ------------------------------------------------------------------------------------------

let answerBluetoothChoice = null;                    // call this with the id of the chosen device

// Electron calls this again and again while it finds devices
function bluetoothDevicesFound(event, devices, answer) {
  event.preventDefault();                            // do not simply take the first one
  answerBluetoothChoice = answer;
  const list = devices.map(function (device) { return { id: device.deviceId, name: device.deviceName }; });
  tellPage('bluetooth-found', list);
}

// A page may only start a search after a click. "true" at the end tells the browser to treat this as one.
offer('search-bluetooth', function () {
  mainWindow.webContents.executeJavaScript('searchWithBluetooth()', true).catch(function () {});
});

// An empty id means: none of them, stop searching
offer('choose-bluetooth', function (id) {
  if (answerBluetoothChoice === null) return;
  const answer = answerBluetoothChoice;
  answerBluetoothChoice = null;
  answer(id);
});


// ------------------------------------------------------------------------------------------
// 5. New versions, from this project's page on GitHub and nowhere else
// ------------------------------------------------------------------------------------------

// Only plain file names. ".." could be used to leave our own page, so that is not allowed.
function isAllowedPath(wantedPath) {
  return /^[A-Za-z0-9_-][A-Za-z0-9._/-]*$/.test(wantedPath) && !wantedPath.includes('..');
}

// Returns the file as base64, which is a way to write any file as plain text. Empty means that it failed.
offer('download', async function (wantedPath) {
  if (!isAllowedPath(wantedPath)) return '';
  try {
    const response = await net.fetch(RELEASES + wantedPath, { cache: 'no-store', credentials: 'omit' });
    if (!response.ok) return '';
    const file = Buffer.from(await response.arrayBuffer());
    if (file.length > LARGEST_DOWNLOAD) return '';
    return file.toString('base64');
  } catch (error) {
    return '';                                       // no internet, for example
  }
});

// Opens a download in the normal web browser
offer('open-release', function (wantedPath) {
  if (isAllowedPath(wantedPath)) shell.openExternal(RELEASES + wantedPath);
});

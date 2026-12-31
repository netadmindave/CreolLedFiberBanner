'use strict';
/*
  MESSAGES.JS
  Sends things to the controller, and handles what comes back.

  The controller speaks in short texts, such as "play=2;bri=200" (play sequence 2, at brightness 200).
  The names are short because Bluetooth is slow:

    on   lights on (1) or off (0)     cnt  number of pixels         now  estimated current in mA
    bri  brightness                   pin  output pin               dim  1 = dimmed to protect the supply
    play number of the sequence       ord  color order              fps  frames per second
    sup  rating of the supply, mA     crr, crg, crb  color correction for red, green, blue
    cal  measured currents            dpw  1 = still the default password
    wst  Wi-Fi state (see wifi.js)    scn  1 = searching for networks
    ssid Wi-Fi network                ip   address                  upr  result of the last upload
    pid, mid, sid   the numbers of the photo, the map and the show (see storage.js)
*/

let connected = false;                    // are we connected and logged in?
let settings = {};                        // the latest value of everything above, as texts
let controller = { name: '', chip: '', maxPixels: 300, pins: [], language: 0 };      // what it can do


// ---------- News from the controller ----------

// The app around us calls this when a text has arrived
function textArrived(what, text) {
  if (what === 'info') readInfo(readFields(text));
  if (what === 'state') readStatus(readFields(text));
  if (what === 'nets') showNetworks(text);
  if (what === 'page') pageArrived(text);
}

function readInfo(fields) {
  if (fields.lock === '1') {              // not logged in yet: we only get a name and a challenge
    greeting = fields;
    connection.name = fields.name;
    return;
  }

  controller = {
    name: fields.name,
    chip: fields.chip,
    language: Number(fields.v),           // which messages it understands
    version: fields.ver,
    build: Number(fields.fw),
    canUpdate: fields.ota === '1',
    flashMegabytes: Number(fields.flash),
    storageBytes: Number(fields.room),
    maxPixels: Number(fields.max),
    pins: fields.pins.split(',')
  };
  buildLightsTab();
  buildSetupTab();
}

const lastChanged = {};                   // when you last changed each setting on this screen

function readStatus(fields) {
  const wasSearching = (settings.scn === '1');
  for (const name in fields) {
    // While you drag a slider, old news about it may still be on its way to us.
    // Ignore that, otherwise the slider would jump back under your finger.
    const isWaiting = (name in waitingChanges);
    const justChanged = (Date.now() - (lastChanged[name] || 0) < 1200);
    if (!isWaiting && !justChanged) settings[name] = fields[name];
  }
  if (wasSearching && settings.scn === '0') device.readNets();       // the search for networks has finished
  updateScreen();
  if (!needsUpdate()) loadChangedFiles();
}

function updateScreen() {
  if (settings.cnt === undefined) return;                            // nothing has arrived yet
  if (map.pixelCount !== Number(settings.cnt) && !cameraIsOpen() && !editorIsOpen()) {
    fitMapToStrip();                      // someone changed the number of pixels
    layoutChanged();
  }
  updateHeader();
  if (!needsUpdate()) {
    updateLightsTab();
    updatePhotoTab();
    updatePowerSetup();
    updateCorrection();
  }
  updateSetupTab();
  updateWifi();
}


// ---------- Changing a setting ----------
// A slider can change 100 times per second, but Bluetooth is slower than that. So we send one message at a
// time. Changes that happen meanwhile are collected, and only the newest value of each is sent.

let waitingChanges = {};
let messageUnderway = false;
let answerTimer = 0;

function changeSetting(name, value) {
  settings[name] = String(value);         // show it right away
  lastChanged[name] = Date.now();
  sendCommand(name, value);
  updateScreen();
}

// For things that are not a setting, such as test lights
function sendCommand(name, value) {
  waitingChanges[name] = value;
  sendWaitingChanges();
}

const LONGEST_COMMAND = 460;              // letters. A Bluetooth message cannot be much longer.

function sendWaitingChanges() {
  if (messageUnderway || !connected) return;
  let command = '';
  for (const name in waitingChanges) {
    const part = name + '=' + waitingChanges[name];
    if (command !== '' && command.length + part.length > LONGEST_COMMAND) break;               // the rest goes in the next message
    command += (command === '' ? '' : ';') + part;
    delete waitingChanges[name];
  }
  if (command === '') return;
  startMessage();
  device.send(command);
}

function startMessage() {
  messageUnderway = true;
  clearTimeout(answerTimer);
  answerTimer = setTimeout(function () { messageSent(false); }, 9000);         // no answer counts as "failed"
}


// ---------- Sending something and waiting for the answer ----------

let tellSender = null;                    // the function to call when the answer comes

// kind is 'command' or 'data'. Returns true if the controller received it.
async function sendAndWait(kind, content) {
  while (messageUnderway && connected) await sleep(4);
  if (!connected) return false;
  return new Promise(function (finished) {
    tellSender = finished;
    startMessage();
    if (kind === 'data') device.sendData(content);
    else device.send(content);
  });
}

// The app around us calls this when a message has arrived at the controller (true) or not (false)
function messageSent(ok) {
  clearTimeout(answerTimer);
  messageUnderway = false;
  if (tellSender) {
    const tell = tellSender;
    tellSender = null;
    tell(ok);
  } else if (!ok) {
    showToast("That change didn't reach the controller. Try again.");
  }
  sendWaitingChanges();
}

// Forget everything that was still to be sent, because the connection is gone
function clearMessages() {
  messageUnderway = false;
  waitingChanges = {};
  if (tellSender) {
    const tell = tellSender;
    tellSender = null;
    tell(false);
  }
}


// ---------- Sending a large file ----------
// The other side of Uploads.h: announce it, send it in pieces, and ask if it all arrived.

// "announcement" is the start command. onProgress is called with a number from 0 to 1.
// Returns 'ok', 'er' (error) or 'cf' (conflict, see storage.js).
async function uploadFile(announcement, id, bytes, onProgress) {
  let ok = await sendAndWait('command', announcement);

  let pieceSize = 480;                                               // what fits in a Bluetooth message
  if (connection.kind === 'wifi') pieceSize = 3840;                  // Wi-Fi can carry more

  for (let position = 0; ok && position < bytes.length; position += pieceSize) {
    if (resultHasArrived(id)) break;      // it was refused already
    // Each piece starts with its position in the file, as a 4-byte number
    const data = bytes.subarray(position, position + pieceSize);
    const positionBytes = new Uint8Array(4);
    new DataView(positionBytes.buffer).setUint32(0, position, true);
    const piece = bytesToBase64(joinBytes(positionBytes, data));

    ok = await sendAndWait('data', piece);
    if (!ok) ok = await sendAndWait('data', piece);                  // one more try. The ESP32 ignores repeats.
    if (onProgress) onProgress(Math.min(1, (position + pieceSize) / bytes.length));
  }
  if (!ok) return 'er';

  await sendAndWait('command', 'fin=' + id);
  return waitForResult(id);
}

// The controller reports "1234ok", "1234er" (error) or "1234cf" (conflict) for the task with number 1234.
// Returns the last two letters.
async function waitForResult(id) {
  for (let i = 0; i < 100 && connected; i++) {                       // up to 10 seconds
    if (resultHasArrived(id)) return settings.upr.slice(-2);
    await sleep(100);
  }
  return 'er';
}

function resultHasArrived(id) {
  return settings.upr !== undefined && settings.upr.slice(0, -2) === String(id);
}

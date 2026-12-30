'use strict';
/*
  MESSAGES.JS
  Sends things to the controller, and handles what comes back.

  The controller speaks in short texts, such as "pat=4;spd=60" (pattern 4, speed 60).
  The names are short because Bluetooth is slow:

    on  lights on (1) or off (0)      c1  color 1             cnt  number of pixels
    bri brightness                    c2  color 2             pin  output pin
    pat pattern                       rev reversed            ord  color order
    spd speed                         siz size                ma   current limit
    wst Wi-Fi state (see wifi.js)     scn 1 = searching for networks
    ssid Wi-Fi network                ip  address             pf   frames in the stored picture
    mid number of the stored map      upr result of the last upload
*/

let connected = false;                    // are we connected and logged in?
let settings = {};                        // the latest value of everything above, as texts
let controller = { name: '', chip: '', maxPixels: 300, pins: [], patterns: [] };      // what it can do


// ---------- News from the controller ----------

// The app around us calls this when a text has arrived
function textArrived(what, text) {
  if (what === 'info') readInfo(readFields(text));
  if (what === 'state') readStatus(readFields(text));
  if (what === 'nets') showNetworks(text);
  if (what === 'map') mapPageArrived(text);
}

function readInfo(fields) {
  if (fields.lock === '1') {              // not logged in yet: we only get a name and a challenge
    greeting = fields;
    connection.name = fields.name;
    return;
  }

  const patterns = [];
  for (const entry of (fields.pats || '').split(',')) {              // for example "Comet:cszr"
    const [name, controls] = entry.split(':');
    patterns.push({ name: name, controls: controls || '' });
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
    pins: fields.pins.split(','),
    patterns: patterns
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
  shareMap();
}

function updateScreen() {
  if (settings.pat === undefined) return;                            // nothing has arrived yet
  updateHeader();
  updateLightsTab();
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
  waitingChanges[name] = value;
  sendWaitingChanges();
  updateScreen();
}

function sendWaitingChanges() {
  if (messageUnderway || !connected) return;
  const parts = [];
  for (const name in waitingChanges) parts.push(name + '=' + waitingChanges[name]);
  if (parts.length === 0) return;
  waitingChanges = {};
  startMessage();
  device.send(parts.join(';'));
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
async function uploadFile(announcement, id, bytes, onProgress) {
  let ok = await sendAndWait('command', announcement);

  let pieceSize = 480;                                               // what fits in a Bluetooth message
  if (connection.kind === 'wifi') pieceSize = 3840;                  // Wi-Fi can carry more

  for (let position = 0; ok && position < bytes.length; position += pieceSize) {
    // Each piece starts with its position in the file, as a 4-byte number
    const data = bytes.subarray(position, position + pieceSize);
    const positionBytes = new Uint8Array(4);
    new DataView(positionBytes.buffer).setUint32(0, position, true);
    const piece = bytesToBase64(joinBytes(positionBytes, data));

    ok = await sendAndWait('data', piece);
    if (!ok) ok = await sendAndWait('data', piece);                  // one more try. The ESP32 ignores repeats.
    if (onProgress) onProgress(Math.min(1, (position + pieceSize) / bytes.length));
  }
  if (!ok) return false;

  await sendAndWait('command', 'fin=' + id);
  return waitForResult(id);
}

// The controller reports "1234ok" or "1234er" for the task with number 1234
async function waitForResult(id) {
  for (let i = 0; i < 100 && connected; i++) {                       // up to 10 seconds
    if (settings.upr === id + 'ok') return true;
    if (settings.upr === id + 'er') return false;
    await sleep(100);
  }
  return false;
}

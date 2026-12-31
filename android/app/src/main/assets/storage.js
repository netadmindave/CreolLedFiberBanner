'use strict';
/*
  STORAGE.JS
  Three files live on the ESP32, so that every phone and PC sees the same banner:

      photo   the background picture (a JPEG, written as base64 text)
      map     where each light is (see map.js)
      show    the areas and sequences (see show.js)

  Each version of a file has a number. The controller always tells us its numbers. If one is different from ours,
  there is a newer version, and we load it. We keep a copy on this device, so we do not have to load the photo
  again every time.

  This file is the other side of Storage.h.
*/

// "changed" is what to do when there is a new version
const FILES = {
  photo: { numberName: 'pid', number: 0, text: '', changed: function (text) { photoArrived(text); } },
  map:   { numberName: 'mid', number: 0, text: '', changed: function (text) { mapArrived(text); } },
  show:  { numberName: 'sid', number: 0, text: '', changed: function (text) { showArrived(text); } }
};

let transferRunning = false;              // only one file can travel at a time


// ---------- The copy on this device ----------

function copyName(name) {
  return 'file:' + name + ':' + controller.name;
}

function useCopies() {
  for (const name in FILES) {
    const copy = recall(copyName(name)) || { number: 0, text: '' };
    setFile(name, copy.number, copy.text);
  }
}

// We have a new version, so use it
function setFile(name, number, text) {
  FILES[name].number = number;
  FILES[name].text = text;
  FILES[name].changed(text);
}

function rememberFile(name) {
  remember(copyName(name), { number: FILES[name].number, text: FILES[name].text });
}


// ---------- Loading what others have changed ----------

let nextLoadTime = 0;

// Called whenever there is news from the controller. Usually there is nothing to do.
async function loadChangedFiles() {
  if (transferRunning || updatingFirmware || !connected || Date.now() < nextLoadTime) return;
  if (cameraIsOpen() || editorIsOpen() || isEditingSequence()) return;         // do not change things under your hands

  for (const name of ['map', 'show', 'photo']) {                     // the photo is the largest, so it comes last
    const theirNumber = Number(settings[FILES[name].numberName]);
    if (theirNumber === FILES[name].number) continue;
    transferRunning = true;
    const ok = await loadFile(name, theirNumber);
    transferRunning = false;
    if (!ok) nextLoadTime = Date.now() + 5000;                       // wait a little before trying again
    if (!ok || !connected) return;
  }
  moveOldData();                          // see old-data.js
}

async function loadFile(name, number) {
  let text = '';
  if (number !== 0) {
    if (name === 'photo') setText('photo-status', 'Loading the photo…');
    text = await loadPages(name);
    setText('photo-status', '');
    if (text === null) return false;
  }
  setFile(name, number, text);
  rememberFile(name);
  return true;
}

// Loads a file page by page. Returns null if that did not work.
async function loadPages(name) {
  const pageSize = (connection.kind === 'wifi') ? 3840 : 480;        // Bluetooth messages are smaller
  let text = '';
  for (let page = 0; page < 999; page++) {
    const content = await loadPage(name, page, pageSize);
    if (content === null) return null;
    text += content;
    if (content.length < pageSize) return text;                      // a page that is not full is the last one
  }
  return null;
}

// The answer looks like "map,3:abcdef", so we can see if it is the page we asked for
async function loadPage(name, page, pageSize) {
  const start = name + ',' + page + ':';
  for (let attempt = 0; attempt < 6; attempt++) {
    const asked = await sendAndWait('command', 'get=' + [name, page, pageSize].join(','));
    if (!asked) return null;
    await sleep(25 + 40 * attempt);       // give the ESP32 a moment to load it
    const answer = await readPage();
    if (answer.startsWith(start)) return answer.slice(start.length);
  }
  return null;
}

let pageWaiter = null;

function readPage() {
  return new Promise(function (finished) {
    pageWaiter = finished;
    device.readPage();
    setTimeout(function () { finished(''); }, 2500);                 // no answer. Has no effect if there was one.
  });
}

function pageArrived(text) {
  if (pageWaiter) pageWaiter(text);
  pageWaiter = null;
}


// ---------- Saving our own changes ----------

/*
  Sends a new version to the controller. Returns true if it was saved.

  We also send the number of the version that we started from. If the controller has another one by now, someone
  changed the same thing on another device. Then we ask you which version to keep.
*/
async function saveFile(name, text) {
  const file = FILES[name];
  while (transferRunning) await sleep(50);
  transferRunning = true;
  let startedFrom = file.number;
  let answer = 'try';

  while (answer === 'try') {
    const newNumber = 2 + randomNumber(2000000);
    const result = await sendNewVersion(name, text, newNumber, startedFrom);
    if (result === 'ok') {
      file.number = newNumber;
      file.text = text;
      settings[file.numberName] = String(newNumber);
      lastChanged[file.numberName] = Date.now();
      rememberFile(name);
      break;
    }
    if (!connected) {
      answer = 'lost';
    } else if (result === 'cf') {
      answer = await ask('Changed on another device',
        'Someone else changed this while you were editing. Which version do you want to keep?',
        [{ text: 'Use theirs', value: 'theirs' }, { text: 'Keep mine', value: 'try', main: true }]);
      startedFrom = Number(settings[file.numberName]);
    } else {
      answer = await ask('Not saved', "The change didn't reach the controller.",
        [{ text: 'Discard it', value: 'theirs' }, { text: 'Try again', value: 'try', main: true }]);
    }
  }

  transferRunning = false;
  if (answer === 'try') return true;
  if (answer === 'theirs') {
    if (Number(settings[file.numberName]) === file.number) setFile(name, file.number, file.text);        // back to what it was
    else file.number = -1;                // loadChangedFiles will notice that this is different
    return true;                          // the editor may close
  }
  showToast('The connection was lost, so your last change is not saved.');
  return false;
}

// Returns 'ok', 'cf' (conflict) or 'er' (error)
async function sendNewVersion(name, text, newNumber, startedFrom) {
  const bytes = (name === 'photo') ? base64ToBytes(text) : textToBytes(text);
  const announcement = 'up=' + [name, newNumber, bytes.length, startedFrom].join(',');
  return uploadFile(announcement, newNumber, bytes, function (progress) {
    if (name === 'photo') setText('photo-status', 'Saving the photo, ' + Math.floor(progress * 100) + '%');
    if (name === 'photo' && progress === 1) setText('photo-status', '');
  });
}

// Removes a file from the controller
async function removeFile(name) {
  while (transferRunning) await sleep(50);
  transferRunning = true;
  const file = FILES[name];
  const ok = await sendAndWait('command', 'del=' + name + ',' + settings[file.numberName]);
  if (ok) {
    settings[file.numberName] = '0';
    lastChanged[file.numberName] = Date.now();
    setFile(name, 0, '');
    rememberFile(name);
  }
  transferRunning = false;
  return ok;
}

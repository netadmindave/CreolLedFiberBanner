'use strict';
/*
  HELPERS.JS
  Small tools that all the other files use.
*/

// ---------- The page ----------

// Finds the part of the page with this id
function byId(id) {
  return document.getElementById(id);
}

function setText(id, text) {
  byId(id).textContent = text;
}

// Shows or hides a part of the page
function setVisible(id, visible) {
  byId(id).hidden = !visible;
}

function isVisible(id) {
  return !byId(id).hidden;
}

// Switches and tiles look "on" when these are set to true (see style.css)
function setChecked(id, checked) {
  byId(id).setAttribute('aria-checked', checked);
}

function setPressed(button, pressed) {
  button.setAttribute('aria-pressed', pressed);
}

// Moves a slider to a value, unless a finger is on it right now
let sliderBeingDragged = '';
function updateSlider(id, value) {
  if (sliderBeingDragged !== id) byId(id).value = value;
}

function whileSliding(id, action) {
  byId(id).oninput = function () {                                   // "input" happens at every small movement
    sliderBeingDragged = id;
    action();
  };
  byId(id).onchange = function () { sliderBeingDragged = ''; };      // "change" happens when you let go
}

// Shows a short message at the bottom for 3.5 seconds
let toastTimer = 0;
function showToast(text) {
  setText('toast', text);
  setVisible('toast', true);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { setVisible('toast', false); }, 3500);
}

// Makes a row for a list, with a big first line and a small second line
function makeListRow(title, subtitle, whenTapped) {
  const button = document.createElement('button');
  const small = document.createElement('small');
  button.textContent = title;
  small.textContent = subtitle;
  button.append(small);
  button.onclick = whenTapped;
  return button;
}

// Makes a tile with a colored strip (the <i>) above its name
function makeTile(name, whenTapped) {
  const button = document.createElement('button');
  button.append(document.createElement('i'), name);
  button.onclick = whenTapped;
  return button;
}

// ---------- Numbers and time ----------

function clamp(value, smallest, largest) {
  return Math.max(smallest, Math.min(largest, value));
}

function randomNumber(largest) {
  return 1 + Math.floor(Math.random() * largest);
}

// The middle value after sorting. Unlike the average, a few extreme values hardly affect it.
function median(numbers) {
  const sorted = numbers.slice().sort(function (a, b) { return a - b; });
  return sorted[Math.floor(sorted.length / 2)];
}

/*
  "async" and "await"
  Some things take time: a download, or an answer from the ESP32. JavaScript does not stop and wait,
  because then the whole screen would freeze. Inside a function marked "async" we can write "await",
  which means: go do other things, and come back to this line when it is finished.
*/
function sleep(milliseconds) {
  return new Promise(function (finished) { setTimeout(finished, milliseconds); });
}

// ---------- Texts ----------

// Takes "a=1;b=2" apart and returns {a: '1', b: '2'}
function readFields(text) {
  const fields = {};
  for (const part of text.split(';')) {
    const equals = part.indexOf('=');
    if (equals > 0) fields[part.slice(0, equals)] = part.slice(equals + 1);
  }
  return fields;
}

// Names can contain any character, even ; and =. They travel in code, where a space is %20.
function encodeName(text) {
  return encodeURIComponent(text).replace(/[!'()*~]/g, function (character) {
    return '%' + character.charCodeAt(0).toString(16);
  });
}

function decodeName(text) {
  try {
    return decodeURIComponent(text || '');
  } catch (error) {
    return text || '';                    // not valid code, so show it as it is
  }
}

// ---------- Bytes and text ----------

// Text to bytes (one or more numbers from 0 to 255 per character)
function textToBytes(text) {
  return new TextEncoder().encode(text);
}

// Bytes to base64, which writes any bytes with ordinary letters, digits, + and /
function bytesToBase64(bytes) {
  let characters = '';
  for (const byte of bytes) characters += String.fromCharCode(byte);
  return btoa(characters);
}

function base64ToBytes(text) {
  const characters = atob(text);
  const bytes = new Uint8Array(characters.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = characters.charCodeAt(i);
  return bytes;
}

// Bytes to hexadecimal, two characters per byte
function bytesToHex(bytes) {
  let text = '';
  for (const byte of bytes) text += byte.toString(16).padStart(2, '0');
  return text;
}

function hexToBytes(text) {
  const bytes = new Uint8Array(text.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

// ---------- Remembering things on this phone or PC ----------

// localStorage is a small notebook that belongs to this app
function remember(name, value) {
  try {
    localStorage.setItem(name, JSON.stringify(value));
    return true;
  } catch (error) {
    return false;                         // for example, when the storage is full
  }
}

function recall(name) {
  try {
    return JSON.parse(localStorage.getItem(name));       // null if we never stored it
  } catch (error) {
    return null;
  }
}

function forget(name) {
  localStorage.removeItem(name);
}

// ---------- Colors ----------

// 'FF6A00' to [255, 106, 0]
function hexToRgb(hex) {
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16)
  ];
}

function rgbToHex(red, green, blue) {
  return bytesToHex([red, green, blue]).toUpperCase();
}

// The colors on the round buttons
const SWATCH_COLORS = [
  'FF0000', 'FF6A00', 'FFC904', '00FF00', '00FFC8', '0050FF', '8C00FF', 'FF0078',
  'FFFFFF', 'FFB46B', 'FF9080', 'B4FF50', '80E0FF', 'A0A0FF', 'FF80E0', '000000'
];

function fillSwatches(id, whenChosen) {
  byId(id).textContent = '';
  for (const color of SWATCH_COLORS) {
    const button = document.createElement('button');
    button.style.background = '#' + color;
    button.setAttribute('aria-label', 'Color #' + color);
    button.onclick = function () { whenChosen(color); };
    byId(id).append(button);
  }
}

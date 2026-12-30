'use strict';
/*
  MAP-STORE.JS
  Keeps the pixel map, and shares it with other phones and PCs through the ESP32.

  WHAT IS A MAP?
    For every pixel, it says where its light appears on the banner:

      x, y       the position. 0 is the left or top edge, 1 is one banner WIDTH further.
      radius     how far the fibers are spread out, measured in the same way
      tightness  from 0 to 1. 1 means that all of the light was in one group.

    A pixel that was not found is stored as null, which means "nothing".
*/

// pixelCount: how many pixels   points: the list described above   shape: height of the banner / width
// photo: the cropped photo   number: a random number for this map   unsent: true = the ESP32 lacks it
let map = null;


// ---------- Keeping it on this phone or PC ----------

function mapName() {
  return 'map:' + controller.name;
}

function saveMap() {
  if (!remember(mapName(), map)) showToast("The map couldn't be saved on this device.");
}

function loadMap() {
  map = recall(mapName());
  if (map && !map.points) map = null;     // made by an older version of the app
  layoutChanged();
  loadAreas();
  updatePictureTab();
}

// Call this after making or correcting a map
function mapWasChanged() {
  map.number = randomNumber(2000000);     // a new number tells the others that theirs is old
  map.unsent = true;
  saveMap();
  shareMap();
}


// Forgets the photo, the map and the areas, here and on the ESP32
async function clearMap() {
  if (controller.language < 6) {
    showToast('Update the controller first (Setup tab). This version cannot forget a map yet.');
    return;
  }
  if (sharingMap || sendingPicture) {
    showToast('Wait for the current transfer to finish.');
    return;
  }
  map = null;
  forget(mapName());
  areas = [];
  selectedArea = -1;
  saveAreas();
  layoutChanged();
  updatePictureTab();
  settings.mid = '0';                     // so that we do not fetch the old map again
  lastChanged.mid = Date.now();
  await sendAndWait('command', 'mapclear=1');
  showToast('Cleared. What the banner is showing now keeps playing.');
}

let clearTapTime = 0;
byId('clear-map').onclick = function () {
  // Ask for a second tap within 4 seconds, because this cannot be undone
  if (Date.now() - clearTapTime > 4000) {
    clearTapTime = Date.now();
    showToast('Tap again to clear the photo, the map and the areas.');
    return;
  }
  clearTapTime = 0;
  clearMap();
};


// ---------- Packing it into a short text ----------
// Bluetooth is slow, so we use as few bytes as possible: 4 for the whole map and 8 for each pixel.
// A position between 0 and 1 is stored as a whole number between 0 and 65535, the most that fits in 2 bytes.

const POSITION_SCALE = 65535;
const SHAPE_SCALE = 10000;
const TALLEST_SHAPE = 6.5;                // more than this does not fit

// In a tall picture, y can be larger than 1, so it needs a smaller scale to fit
function heightScale(shape) {
  return (shape > 3.2) ? 10000 : 20000;
}

function packMap() {
  const bytes = new Uint8Array(4 + map.pixelCount * 8);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, map.pixelCount);
  view.setUint16(2, Math.round(map.shape * SHAPE_SCALE));
  for (let i = 0; i < map.pixelCount; i++) {
    const point = map.points[i];
    if (point === null) continue;         // leaves 8 zeros
    const start = 4 + i * 8;
    view.setUint16(start,     Math.round(clamp(point.x * POSITION_SCALE, 0, 65535)));
    view.setUint16(start + 2, Math.round(clamp(point.y * heightScale(map.shape), 0, 65535)));
    view.setUint16(start + 4, Math.round(clamp(point.radius * POSITION_SCALE, 0, 65535)));
    view.setUint8(start + 6, Math.round(point.tightness * 255));
    view.setUint8(start + 7, 1);          // 1 = this pixel was found
  }
  return bytesToBase64(bytes);
}

function unpackMap(text) {
  const bytes = base64ToBytes(text);
  const view = new DataView(bytes.buffer);
  const pixelCount = view.getUint16(0);
  if (pixelCount < 1 || bytes.length !== 4 + pixelCount * 8) throw new Error('This is not a complete map');

  const shape = view.getUint16(2) / SHAPE_SCALE;
  const points = [];
  for (let i = 0; i < pixelCount; i++) {
    const start = 4 + i * 8;
    const found = (view.getUint8(start + 7) === 1);
    if (!found) {
      points.push(null);
      continue;
    }
    points.push({
      x: view.getUint16(start) / POSITION_SCALE,
      y: view.getUint16(start + 2) / heightScale(shape),
      radius: view.getUint16(start + 4) / POSITION_SCALE,
      tightness: view.getUint8(start + 6) / 255
    });
  }
  return { pixelCount: pixelCount, points: points, shape: shape };
}


// ---------- Sharing it through the ESP32 ----------

let sharingMap = false;
let nextShareTime = 0;

// Called whenever there is news from the controller. Usually there is nothing to do.
async function shareMap() {
  const busy = sharingMap || sendingPicture || updatingFirmware || cameraIsOpen() || editorIsOpen();
  if (busy || !connected || Date.now() < nextShareTime) return;

  const ourNumber = map ? map.number : 0;                            // 0 = no map
  const theirNumber = Number(settings.mid);
  const weHaveNews = (map !== null && map.unsent);
  const theyHaveAnother = (theirNumber !== 0 && theirNumber !== ourNumber);
  if (!weHaveNews && !theyHaveAnother) return;

  sharingMap = true;
  nextShareTime = Date.now() + 15000;                                // if it fails, wait before trying again
  try {
    if (weHaveNews) await sendMap();
    else await fetchMap(theirNumber);
  } catch (error) {
    console.warn('Sharing the map failed', error);
  }
  sharingMap = false;
}

async function sendMap() {
  const number = map.number;
  const bytes = textToBytes(packMap());
  const ok = await uploadFile('mup=' + number + ',' + bytes.length, number, bytes);
  const stillTheSame = (map !== null && map.number === number);      // you may have made a new one meanwhile
  if (ok && stillTheSame) {
    map.unsent = false;
    settings.mid = String(number);
    saveMap();
    nextShareTime = 0;
  }
}

const MAP_PAGE_SIZE = 480;                // the same as in PixelMap.h

async function fetchMap(number) {
  let text = '';
  for (let page = 0; page < 40; page++) {
    const content = await fetchMapPage(page);
    if (content === null) return;         // it did not work, so try again later
    text += content;
    if (content.length < MAP_PAGE_SIZE) break;                       // a page that is not full is the last one
  }
  const ourPhoto = (map !== null && Math.abs(map.shape - unpackMap(text).shape) < 0.01) ? map.photo : '';
  map = unpackMap(text);
  map.photo = ourPhoto;                   // someone corrected the map elsewhere, but the photo still fits
  map.number = number;
  saveMap();
  layoutChanged();
  updatePictureTab();
  nextShareTime = 0;
}

// The answer looks like "3:abcdef", so we can see if it is the page we asked for
async function fetchMapPage(page) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const asked = await sendAndWait('command', 'mpg=' + page);
    if (!asked) return null;
    await sleep(30 + 40 * attempt);       // give the ESP32 a moment to load it
    const answer = await readMapPage();
    if (answer.startsWith(page + ':')) return answer.slice(answer.indexOf(':') + 1);
  }
  return null;
}

let mapPageWaiter = null;

function readMapPage() {
  return new Promise(function (finished) {
    mapPageWaiter = finished;
    device.readMap();
    setTimeout(function () { finished(''); }, 2500);                 // no answer. Has no effect if there was one.
  });
}

function mapPageArrived(text) {
  if (mapPageWaiter) mapPageWaiter(text);
  mapPageWaiter = null;
}

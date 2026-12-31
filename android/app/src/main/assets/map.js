'use strict';
/*
  MAP.JS
  The map says where each light appears on the banner.

  FOR EVERY LIGHT
      x, y       the position. 0 is the left or top edge, 1 is one banner WIDTH further.
      radius     how far the fibers are spread out, measured in the same way
      tightness  from 0 to 1. 1 means that all of the light was in one group.
      off        true if you marked this LED as "not used"

  A light that has no place yet is null, which means "nothing".
*/

// pixelCount: how many lights   points: the list described above   shape: height of the banner / width
let map = { pixelCount: 0, points: [], shape: 0.5 };

function emptyMap(shape) {
  const count = Number(settings.cnt) || 1;
  return { pixelCount: count, points: new Array(count).fill(null), shape: shape };
}

// A new version came from the controller (or from the copy on this device)
function mapArrived(text) {
  map = (text === '') ? emptyMap(photoShape()) : unpackMap(text);
  fitMapToStrip();
  layoutChanged();
}

// If the number of pixels was changed, add or remove lights at the end
function fitMapToStrip() {
  const count = Number(settings.cnt) || map.pixelCount;
  while (map.points.length < count) map.points.push(null);
  map.points.length = count;
  map.pixelCount = count;
}

function hasPlacedLights() {
  return map.points.some(function (point) { return point !== null && !point.off; });
}

// The numbers of all lights that still need a place
function listMissing(points) {
  const missing = [];
  for (let i = 0; i < points.length; i++) {
    if (points[i] === null) missing.push(i);
  }
  return missing;
}

function saveMap() {
  layoutChanged();
  return saveFile('map', packMap());
}


// ---------- Packing it into a short text ----------
// Bluetooth is slow, so we use as few bytes as possible: 4 for the whole map and 8 for each light.
// A position between 0 and 1 is stored as a whole number between 0 and 65535, the most that fits in 2 bytes.
// Layout.h in the firmware reads the same format.

const POSITION_SCALE = 65535;
const SHAPE_SCALE = 10000;
const TALLEST_SHAPE = 6.5;                // more than this does not fit

const NOT_PLACED = 0;
const PLACED = 1;
const NOT_USED = 2;

// In a tall picture, y can be larger than 1, so it needs a smaller scale to fit
function heightScale(shape) {
  return (shape > 3.2) ? 10000 : 20000;
}

function toTwoBytes(value) {
  return Math.round(clamp(value, 0, 65535));
}

function packMap() {
  const bytes = new Uint8Array(4 + map.pixelCount * 8);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, map.pixelCount);
  view.setUint16(2, toTwoBytes(map.shape * SHAPE_SCALE));
  for (let i = 0; i < map.pixelCount; i++) {
    const point = map.points[i];
    if (point === null) continue;         // leaves 8 zeros, and 0 means "not placed"
    const start = 4 + i * 8;
    view.setUint16(start,     toTwoBytes(point.x * POSITION_SCALE));
    view.setUint16(start + 2, toTwoBytes(point.y * heightScale(map.shape)));
    view.setUint16(start + 4, toTwoBytes(point.radius * POSITION_SCALE));
    view.setUint8(start + 6, Math.round(point.tightness * 255));
    view.setUint8(start + 7, point.off ? NOT_USED : PLACED);
  }
  return bytesToBase64(bytes);
}

function unpackMap(text) {
  const bytes = base64ToBytes(text);
  const view = new DataView(bytes.buffer);
  const pixelCount = view.getUint16(0);
  if (pixelCount < 1 || bytes.length !== 4 + pixelCount * 8) return emptyMap(photoShape());    // not a complete map

  const shape = view.getUint16(2) / SHAPE_SCALE;
  const points = [];
  for (let i = 0; i < pixelCount; i++) {
    const start = 4 + i * 8;
    const state = view.getUint8(start + 7);
    if (state === NOT_PLACED) {
      points.push(null);
      continue;
    }
    points.push({
      x: view.getUint16(start) / POSITION_SCALE,
      y: view.getUint16(start + 2) / heightScale(shape),
      radius: view.getUint16(start + 4) / POSITION_SCALE,
      tightness: view.getUint8(start + 6) / 255,
      off: state === NOT_USED
    });
  }
  return { pixelCount: pixelCount, points: points, shape: shape };
}

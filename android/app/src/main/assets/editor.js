'use strict';
/*
  EDITOR.JS
  The full-screen photo of your banner, on which you place lights (map-fix.js) or draw areas (areas.js).

  The photo is always as large as possible while still fitting between the top of the screen and the buttons.
  So there is never a need to scroll.
*/

let editorMode = '';                      // '' = closed, 'lights' or 'area'
let photoPlace = { left: 0, top: 0, width: 1 };                      // where the photo is on the canvas, in canvas points
const fingers = new Map();                // all fingers that are on the photo now, and where
let isPinching = false;                   // two fingers were down. Lasts until you lift all of them.
let pinchStart = 1;                       // how far apart they were at first

function editorIsOpen() {
  return editorMode !== '';
}

function openEditor(mode) {
  editorMode = mode;
  fingers.clear();
  isPinching = false;
  setVisible('editor-screen', true);
  setVisible('light-tools', mode === 'lights');
  setVisible('area-tools', mode === 'area');
  device.keepAwake(true);
  requestAnimationFrame(updateEditor);    // "call this function when the screen is ready for a new image"
}

function closeEditor() {
  editorMode = '';
  setVisible('editor-screen', false);
  device.keepAwake(false);
  updatePictureTab();
}


// ---------- Drawing ----------

function updateEditor() {
  if (!editorIsOpen()) return;
  drawEditor();
  requestAnimationFrame(updateEditor);
}

function drawEditor() {
  // Phones have 2 or 3 real screen dots for each "pixel" of the page. Use all of them, so it looks sharp.
  const canvas = byId('editor-canvas');
  const sharpness = window.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * sharpness);
  const height = Math.round(canvas.clientHeight * sharpness);
  if (width === 0 || height === 0) return;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  // The largest size at which the whole photo fits, with a small margin, in the middle
  const margin = 12 * sharpness;
  const photoWidth = Math.min(width - 2 * margin, (height - 2 * margin) / map.shape);
  photoPlace = {
    left: (width - photoWidth) / 2,
    top: (height - photoWidth * map.shape) / 2,
    width: photoWidth
  };

  const pen = canvas.getContext('2d');
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, width, height);
  pen.save();
  pen.translate(photoPlace.left, photoPlace.top);                    // from here on, (0, 0) is the corner of the photo
  pen.fillStyle = '#1f2228';
  pen.fillRect(0, 0, photoWidth, photoWidth * map.shape);
  drawBannerPhoto(pen, photoWidth, photoWidth * map.shape, 0.85);
  if (editorMode === 'lights') drawLights(pen, photoWidth, sharpness);
  if (editorMode === 'area') drawAreas(pen, photoWidth);
  pen.restore();
  if (editorMode === 'lights' && fingers.size === 1 && movingLight) drawMagnifier(pen, canvas, sharpness);
}

// Your finger covers the spot that you are aiming at. So show it, 3 times larger, in a corner.
function drawMagnifier(pen, canvas, sharpness) {
  const light = map.points[currentLight];
  const x = photoPlace.left + light.x * photoPlace.width;
  const y = photoPlace.top + light.y * photoPlace.width;
  const radius = 62 * sharpness;
  const edge = 10 * sharpness;

  // Use the top left corner, unless your finger is there
  const fingerIsLeft = (x < canvas.width / 2);
  const centerX = fingerIsLeft ? canvas.width - radius - edge : radius + edge;
  const centerY = radius + edge;

  const zoom = 3;
  const part = radius / zoom;             // how much of the photo fits in it
  pen.save();
  pen.beginPath();
  pen.arc(centerX, centerY, radius, 0, 2 * Math.PI);
  pen.clip();                             // from here on, only draw inside this circle
  pen.fillStyle = '#000';
  pen.fillRect(centerX - radius, centerY - radius, 2 * radius, 2 * radius);
  pen.drawImage(canvas, x - part, y - part, 2 * part, 2 * part, centerX - radius, centerY - radius, 2 * radius, 2 * radius);
  pen.restore();
  drawCircle(pen, centerX, centerY, radius, 2 * sharpness, '#fff');
  drawCircle(pen, centerX, centerY, 3 * sharpness, 2 * sharpness, '#fff');
}


// ---------- Touching ----------

// Where on the banner is this finger? Measured in banner widths, like in the map.
function placeOnBanner(event) {
  const box = byId('editor-canvas').getBoundingClientRect();
  const sharpness = byId('editor-canvas').width / box.width;
  return {
    x: ((event.clientX - box.left) * sharpness - photoPlace.left) / photoPlace.width,
    y: ((event.clientY - box.top) * sharpness - photoPlace.top) / photoPlace.width
  };
}

// Converts a distance on the screen to banner widths. A finger needs the same room, however small the photo is.
function screenToBanner(distance) {
  const sharpness = window.devicePixelRatio || 1;
  return distance * sharpness / photoPlace.width;
}

function distanceBetweenFingers() {
  const [first, second] = [...fingers.values()];
  return Math.max(0.001, Math.hypot(first.x - second.x, first.y - second.y));
}

byId('editor-canvas').onpointerdown = function (event) {
  byId('editor-canvas').setPointerCapture(event.pointerId);          // keep following it, even over the buttons
  const place = placeOnBanner(event);
  fingers.set(event.pointerId, place);

  if (editorMode === 'area') {
    if (fingers.size === 1) areaTouchStart(place.x, place.y);
    return;
  }
  if (fingers.size === 1) {
    lightTouchStart(place.x, place.y);
  } else if (fingers.size === 2) {
    // The first finger was not meant to move anything after all
    lightTouchCancel();
    isPinching = true;
    pinchStart = distanceBetweenFingers();
    lightPinchStart();
  }
};

byId('editor-canvas').onpointermove = function (event) {
  if (!fingers.has(event.pointerId)) return;
  const place = placeOnBanner(event);
  fingers.set(event.pointerId, place);
  if (editorMode === 'area') areaTouchMove(place.x, place.y);
  else if (!isPinching) lightTouchMove(place.x, place.y);
  else if (fingers.size === 2) lightPinchMove(distanceBetweenFingers() / pinchStart);
};

byId('editor-canvas').onpointerup = function (event) {
  if (!fingers.delete(event.pointerId)) return;
  if (editorMode === 'area') areaTouchEnd();
  else if (!isPinching) lightTouchEnd();
  if (fingers.size === 0) isPinching = false;
};

byId('editor-canvas').onpointercancel = function (event) {
  fingers.delete(event.pointerId);
  if (editorMode === 'lights') lightTouchCancel();
  if (fingers.size === 0) isPinching = false;
};

// On a PC, the mouse wheel changes the size
byId('editor-canvas').onwheel = function (event) {
  event.preventDefault();
  if (editorMode === 'lights') changeSizeBy(event.deltaY < 0 ? 1.08 : 1 / 1.08);
};


// ------------------------------------------------------------------------------------------
// Rotating
// Turns the photo a quarter to the right, together with the lights and the areas on it.
// ------------------------------------------------------------------------------------------

// Positions are measured in banner widths. After a quarter turn, the old height is the new width,
// so everything also has to be divided by the shape.
function turnPlace(place, shape) {
  const oldX = place.x;
  const oldY = place.y;
  place.x = (shape - oldY) / shape;       // what was at the bottom is now on the left
  place.y = oldX / shape;                 // what was on the left is now at the top
}

function turnPhoto(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalHeight;
  canvas.height = image.naturalWidth;
  const pen = canvas.getContext('2d');
  pen.translate(canvas.width, 0);
  pen.rotate(Math.PI / 2);                // 90 degrees
  pen.drawImage(image, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.85);
}

async function turnBanner() {
  const shape = map.shape;
  for (const point of map.points) {
    if (point === null) continue;
    turnPlace(point, shape);
    point.radius = point.radius / shape;
  }
  for (const area of areas) {
    for (const place of area.outline) turnPlace(place, shape);
  }
  sizeForNewLights = sizeForNewLights / shape;
  map.shape = 1 / shape;

  if (map.photo) {
    const image = new Image();
    image.src = map.photo;
    await image.decode();                 // wait until it is loaded
    map.photo = turnPhoto(image);
    bannerPhoto = null;                   // drawBannerPhoto loads the new one
  }
}

let isRotating = false;

async function rotateBanner() {
  if (isRotating || sharingMap || sendingPicture) {
    showToast('Wait for the current transfer to finish.');
    return;
  }
  isRotating = true;
  const wouldBeTooTall = (1 / map.shape > TALLEST_SHAPE);
  await turnBanner();
  if (wouldBeTooTall) await turnBanner(); // a very wide banner turns upside down instead
  isRotating = false;

  layoutChanged();
  saveAreas();
  if (editorMode === 'lights') {
    lightsWereChanged = true;             // saved when you tap Done
    showLightSize();
  } else {
    mapWasChanged();
  }
}

byId('rotate-banner').onclick = rotateBanner;
byId('editor-rotate').onclick = rotateBanner;

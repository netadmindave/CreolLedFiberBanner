'use strict';
/*
  PHOTO.JS
  Tab 2: the background photo of your banner, and where the lights are on it.

  The photo is only a picture to look at. It can be a real photo or the artwork. We make it small enough to fit on the
  ESP32, so that every phone and PC shows the same one.
*/

let photoImage = null;                    // the photo, ready to be drawn. null = there is none.

const LARGEST_PHOTO_SIDE = 1280;          // points
const LARGEST_PHOTO_AREA = 260000;        // points in total. A wide, flat banner may be sharper than a square one.
const LARGEST_PHOTO_BYTES = 45000;

// Height divided by width
function photoShape() {
  if (photoImage === null) return 0.25;        // without a photo, a wide banner
  return photoImage.naturalHeight / photoImage.naturalWidth;
}

// A new version came from the controller (or from the copy on this device)
function photoArrived(text) {
  photoImage = null;
  if (text === '') {
    updatePhotoTab();
    return;
  }
  const image = new Image();
  image.onload = function () {
    photoImage = image;
    if (!map.points.some(function (point) { return point !== null; })) map.shape = photoShape();
    layoutChanged();
    updatePhotoTab();
  };
  image.src = 'data:image/jpeg;base64,' + text;
}

function updatePhotoTab() {
  const hasPhoto = (photoImage !== null);
  const placed = map.points.filter(function (point) { return point !== null && !point.off; }).length;
  const unused = map.points.filter(function (point) { return point !== null && point.off; }).length;

  setText('choose-photo-label', hasPhoto ? 'Change photo' : 'Choose a photo');
  setVisible('photo-stage', hasPhoto || placed > 0);
  setVisible('rotate-photo', hasPhoto || placed > 0);
  setVisible('photo-help', !hasPhoto);
  setVisible('align-lights', hasPhoto && placed > 0);
  setVisible('clear-photo', hasPhoto);
  setVisible('clear-lights', placed + unused > 0);

  let text = placed + ' of ' + map.pixelCount + ' lights have a place.';
  if (unused > 0) text += ' ' + unused + ' not used.';
  setText('lights-status', text);
}


// ---------- Choosing a photo ----------

byId('photo-file').onchange = function () {
  const file = byId('photo-file').files[0];
  byId('photo-file').value = '';          // so that you can choose the same file again
  if (!file) return;
  const image = new Image();
  image.onload = function () {
    URL.revokeObjectURL(image.src);
    openCrop(image);                      // see crop.js
  };
  image.onerror = function () { showToast("That file isn't a picture this device can open."); };
  image.src = URL.createObjectURL(file);
};

// crop.js calls this with the cropped and straightened photo, on a canvas
async function useNewPhoto(canvas) {
  const oldShape = map.shape;
  const text = makePhotoFile(canvas);
  photoArrived(text);
  map.shape = canvas.height / canvas.width;
  // The lights keep their place compared to the edges. Only y has to change, because it is measured in widths.
  for (const point of map.points) {
    if (point !== null) point.y = point.y / oldShape * map.shape;
  }
  if (!await saveFile('photo', text)) return;
  if (hasPlacedLights()) {
    await saveMap();
    openAlign(JSON.parse(JSON.stringify(map.points)));
    showToast('Drag the colored markers to where you see those lights.');
  }
  updatePhotoTab();
}

// Turns a canvas into a JPEG file that is small enough. The result is text (base64).
function makePhotoFile(canvas) {
  for (let quality = 0.85; ; quality -= 0.1) {
    const text = canvas.toDataURL('image/jpeg', quality).split(',')[1];
    const bytes = text.length * 3 / 4;
    if (bytes <= LARGEST_PHOTO_BYTES || quality < 0.3) return text;
  }
}

// How large should the photo become?
function choosePhotoSize(shape) {
  let width = Math.min(LARGEST_PHOTO_SIDE, LARGEST_PHOTO_SIDE / shape);
  width = Math.min(width, Math.sqrt(LARGEST_PHOTO_AREA / shape));
  return { width: Math.round(width), height: Math.max(8, Math.round(width * shape)) };
}


// ---------- Rotating: a quarter turn to the right, together with the lights ----------

// Positions are measured in banner widths. After a quarter turn, the old height is the new width,
// so everything also has to be divided by the shape.
function turnLights() {
  const shape = map.shape;
  for (const point of map.points) {
    if (point === null || (point.off && point.x === 0 && point.y === 0)) continue;
    const oldX = point.x;
    point.x = (shape - point.y) / shape;  // what was at the bottom is now on the left
    point.y = oldX / shape;               // what was on the left is now at the top
    point.radius = point.radius / shape;
  }
  map.shape = 1 / shape;
}

function turnPicture(picture, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = height;
  canvas.height = width;
  const pen = canvas.getContext('2d');
  pen.translate(canvas.width, 0);
  pen.rotate(Math.PI / 2);                // 90 degrees
  pen.drawImage(picture, 0, 0);
  return canvas;
}

async function rotatePhoto() {
  byId('rotate-photo').disabled = true;
  const turnTwice = (1 / map.shape > TALLEST_SHAPE);                 // too tall to store, so turn it upside down instead
  let canvas = null;
  for (let i = 0; i < (turnTwice ? 2 : 1); i++) {
    turnLights();
    if (canvas !== null) canvas = turnPicture(canvas, canvas.width, canvas.height);
    else if (photoImage !== null) canvas = turnPicture(photoImage, photoImage.naturalWidth, photoImage.naturalHeight);
  }
  layoutChanged();
  if (canvas !== null) {
    const text = makePhotoFile(canvas);
    photoArrived(text);
    await saveFile('photo', text);
  }
  if (map.points.some(function (point) { return point !== null; })) await saveMap();
  byId('rotate-photo').disabled = false;
}


// ---------- Clearing ----------

async function clearPhoto() {
  const answer = await ask('Remove the photo?', 'The lights keep their places.',
    [{ text: 'Keep it', value: 'no' }, { text: 'Remove', value: 'yes', main: true }]);
  if (answer === 'yes') await removeFile('photo');
}

async function clearLights() {
  const answer = await ask('Clear all light positions?', 'You will have to find or place the lights again. Your areas and sequences stay.',
    [{ text: 'Keep them', value: 'no' }, { text: 'Clear', value: 'yes', main: true }]);
  if (answer === 'yes') await removeFile('map');
  updatePhotoTab();
}

byId('rotate-photo').onclick = rotatePhoto;
byId('clear-photo').onclick = clearPhoto;
byId('clear-lights').onclick = clearLights;

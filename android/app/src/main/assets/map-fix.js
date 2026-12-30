'use strict';
/*
  MAP-FIX.JS
  Placing and correcting the lights by hand, in the full-screen editor (see editor.js).

  One pixel is lit on the banner. You show the app where you see its light:
    - tap the photo to put the light there. If it had no place yet, the next pixel lights up by itself.
    - drag a circle to move it
    - pinch with two fingers, or use the slider, to match the size of the lit area
*/

let currentLight = 0;                     // the pixel that is lit, and that you are working on
let lightsWereChanged = false;
let keepLightTimer = 0;
let sizeForNewLights = 0.03;              // new lights get the size that you chose last

function isFixing() {
  return editorMode === 'lights';
}


// ---------- Starting and stopping ----------

function startFixing() {
  const missing = listMissing(map.points);
  lightsWereChanged = false;
  const placed = map.points.filter(function (point) { return point !== null; });
  sizeForNewLights = 0.03;
  if (placed.length > 0) sizeForNewLights = median(placed.map(function (point) { return point.radius; }));

  openEditor('lights');
  changeSetting('lvl', 255);
  chooseLight(missing.length > 0 ? missing[0] : 0);                  // begin with one that needs a place

  // Keep the pixel lit (the ESP32 stops after 15 seconds of silence)
  clearInterval(keepLightTimer);
  keepLightTimer = setInterval(function () { changeSetting('one', currentLight); }, 5000);
}

function stopFixing() {
  if (!isFixing()) return;
  clearInterval(keepLightTimer);
  closeEditor();
  if (connected) changeSetting('one', MAPPING_OFF);
  if (lightsWereChanged) {
    layoutChanged();
    mapWasChanged();
  }
}

function chooseLight(number) {
  currentLight = (number + map.pixelCount) % map.pixelCount;         // after the last one comes the first
  changeSetting('one', currentLight);
  showLightMessage();
  showLightSize();
}

function showLightMessage() {
  setText('light-title', 'Light ' + (currentLight + 1) + ' of ' + map.pixelCount);
  const missingCount = listMissing(map.points).length;
  if (map.points[currentLight] === null) {
    setText('light-help', 'Tap the photo where you see it lit.');
  } else if (missingCount > 0) {
    setText('light-help', missingCount + ' still need a place.');
  } else {
    setText('light-help', 'Drag to move. Pinch to resize.');
  }
}

function chooseNextMissing() {
  const missing = listMissing(map.points);
  if (missing.length === 0) {
    showLightMessage();
    showToast('Every light has a place. Check them, then tap Done.');
    return;
  }
  const later = missing.filter(function (light) { return light > currentLight; });
  chooseLight(later.length > 0 ? later[0] : missing[0]);
}


// ---------- Size ----------
// The slider goes from 0 to 100. Each step makes the circle the same PERCENTAGE larger,
// so small circles can be adjusted just as precisely as large ones.

const SMALLEST_LIGHT = 0.004;             // in banner widths
const LARGEST_LIGHT = 0.5;

function sizeToSlider(size) {
  return 100 * Math.log(size / SMALLEST_LIGHT) / Math.log(LARGEST_LIGHT / SMALLEST_LIGHT);
}

function sliderToSize(position) {
  return SMALLEST_LIGHT * Math.pow(LARGEST_LIGHT / SMALLEST_LIGHT, position / 100);
}

function currentSize() {
  const light = map.points[currentLight];
  return (light === null) ? sizeForNewLights : light.radius;
}

function setSize(size) {
  size = clamp(size, SMALLEST_LIGHT, LARGEST_LIGHT);
  sizeForNewLights = size;
  const light = map.points[currentLight];
  if (light !== null) {
    light.radius = size;
    lightsWereChanged = true;
  }
  showLightSize();
}

function changeSizeBy(factor) {
  setSize(currentSize() * factor);
}

function showLightSize() {
  byId('light-size').value = sizeToSlider(currentSize());
}

function useSizeForAll() {
  const size = currentSize();
  for (const light of map.points) {
    if (light !== null) light.radius = size;
  }
  sizeForNewLights = size;
  lightsWereChanged = true;
  showToast('All lights have this size now.');
}


// ---------- Drawing ----------

let bannerPhoto = null;                   // the photo as an image that can be drawn

// "visible" goes from 0 (nothing) to 1 (the full photo).
// The photo stays on the device that took it. A map that came from the ESP32 has none.
function drawBannerPhoto(pen, width, height, visible) {
  if (!map.photo) return;
  if (bannerPhoto === null || bannerPhoto.src !== map.photo) {
    bannerPhoto = new Image();
    bannerPhoto.src = map.photo;
  }
  if (!bannerPhoto.complete) return;      // it takes a moment to load
  pen.globalAlpha = visible;
  pen.drawImage(bannerPhoto, 0, 0, width, height);
  pen.globalAlpha = 1;
}

// width is the width of the photo on the canvas
function drawLights(pen, width, sharpness) {
  for (let i = 0; i < map.pixelCount; i++) {
    if (i !== currentLight) drawLight(pen, i, width, sharpness);
  }
  drawLight(pen, currentLight, width, sharpness);                    // last, so that it is on top
}

function drawLight(pen, number, width, sharpness) {
  const light = map.points[number];
  if (light === null) return;
  const x = light.x * width;
  const y = light.y * width;
  const radius = Math.max(4 * sharpness, light.radius * width);
  const isCurrent = (number === currentLight);

  if (isCurrent) {
    pen.fillStyle = 'rgba(255, 255, 255, 0.25)';
    pen.beginPath();
    pen.arc(x, y, radius, 0, 2 * Math.PI);
    pen.fill();
  }
  // A dark line around the colored one, so that you can see it on any photo
  const lineWidth = (isCurrent ? 3 : 2) * sharpness;
  drawCircle(pen, x, y, radius, lineWidth + 2 * sharpness, 'rgba(0, 0, 0, 0.6)');
  drawCircle(pen, x, y, radius, lineWidth, isCurrent ? '#fff' : pointColor(light));

  // Its number, if there is room for it
  if (radius < 9 * sharpness) return;
  pen.font = 'bold ' + 12 * sharpness + 'px sans-serif';
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.lineWidth = 3 * sharpness;
  pen.strokeStyle = '#000';
  pen.strokeText(number + 1, x, y);
  pen.fillStyle = '#fff';
  pen.fillText(number + 1, x, y);
}


// ---------- Touching ----------
// editor.js calls these. x and y are places on the banner, as in the map.

let movingLight = false;                  // is a circle following your finger?
let touchStart = { x: 0, y: 0 };
let lightBefore = null;                   // the current light before you touched it, to undo or to move it from there
let wasMissing = false;                   // did it have no place yet?

function lightTouchStart(x, y) {
  touchStart = { x: x, y: y };
  movingLight = false;
  wasMissing = (map.points[currentLight] === null);
  if (!wasMissing) {
    const touched = findTouchedLight(x, y);
    if (touched >= 0 && touched !== currentLight) chooseLight(touched);
    movingLight = (touched >= 0);
    lightBefore = { ...map.points[currentLight] };                   // { ... } makes a copy
    return;
  }
  // It has no place yet, so put it here right away. It follows your finger until you lift it.
  lightBefore = null;
  putLightAt(x, y);
  movingLight = true;
}

// Returns the light under your finger, or -1. The current one wins if several are close.
function findTouchedLight(x, y) {
  function isTouched(light) {
    if (light === null) return false;
    const reach = Math.max(light.radius, screenToBanner(24));        // at least the size of a fingertip
    return Math.hypot(light.x - x, light.y - y) < reach;
  }
  if (isTouched(map.points[currentLight])) return currentLight;

  let closest = -1;
  let closestDistance = Infinity;
  for (let i = 0; i < map.pixelCount; i++) {
    if (!isTouched(map.points[i])) continue;
    const distance = Math.hypot(map.points[i].x - x, map.points[i].y - y);
    if (distance < closestDistance) {
      closest = i;
      closestDistance = distance;
    }
  }
  return closest;
}

function putLightAt(x, y) {
  map.points[currentLight] = {
    x: clamp(x, 0, 1),
    y: clamp(y, 0, map.shape),
    radius: currentSize(),
    tightness: 1                          // you placed it, so we are sure
  };
  lightsWereChanged = true;
}

function fingerHasMoved(x, y) {
  return Math.hypot(x - touchStart.x, y - touchStart.y) > screenToBanner(6);   // a tap is never perfectly still
}

function lightTouchMove(x, y) {
  if (!movingLight) return;
  if (wasMissing) {
    putLightAt(x, y);
  } else if (fingerHasMoved(x, y) || map.points[currentLight].x !== lightBefore.x) {
    // Move by the same amount as your finger, so the circle does not jump under it
    putLightAt(lightBefore.x + x - touchStart.x, lightBefore.y + y - touchStart.y);
  }
}

function lightTouchEnd() {
  const wasMoving = movingLight;
  movingLight = false;
  if (wasMissing) chooseNextMissing();                               // on to the next one
  else if (!wasMoving) putLightAt(touchStart.x, touchStart.y);       // you tapped an empty spot: put it there
  showLightMessage();
}

function lightTouchCancel() {
  if (movingLight) map.points[currentLight] = lightBefore;
  movingLight = false;
}

let sizeBeforePinch = 0;

function lightPinchStart() {
  sizeBeforePinch = currentSize();
}

function lightPinchMove(factor) {
  setSize(sizeBeforePinch * factor);
}


// ---------- Buttons ----------

byId('fix-positions').onclick = startFixing;
byId('light-done').onclick = stopFixing;
byId('light-previous').onclick = function () { chooseLight(currentLight - 1); };
byId('light-next').onclick = function () { chooseLight(currentLight + 1); };
byId('light-smaller').onclick = function () { changeSizeBy(1 / 1.12); };
byId('light-larger').onclick = function () { changeSizeBy(1.12); };
byId('light-size').oninput = function () { setSize(sliderToSize(Number(byId('light-size').value))); };
byId('light-size-all').onclick = useSizeForAll;

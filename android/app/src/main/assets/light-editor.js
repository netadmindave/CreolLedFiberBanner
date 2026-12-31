'use strict';
/*
  LIGHT-EDITOR.JS
  Placing and correcting the lights by hand, in the full-screen editor (see editor.js).

  One LED is lit on the banner. You show the app where you see its light:
    - tap the photo to put the light there. If it had no place yet, the next LED lights up by itself.
    - drag a circle to move it
    - use the slider to match the size of the lit area
    - tap "Not used" for an LED that is not part of the banner. It stays dark in every sequence.
*/

let currentLight = 0;                     // the LED that is lit, and that you are working on
let lightUndo = null;
let sizeForNewLights = 0.02;              // new lights get the size that you chose last


// ---------- Starting and stopping ----------

function openLightEditor() {
  fitMapToStrip();
  lightUndo = new UndoList('light-undo');
  const placed = map.points.filter(function (point) { return point !== null && !point.off; });
  sizeForNewLights = 0.02;
  if (placed.length > 0) sizeForNewLights = median(placed.map(function (point) { return point.radius; }));

  openEditor(LIGHT_TOOL, 'light-tools');
  const missing = listMissing(map.points);
  chooseLight(missing.length > 0 ? missing[0] : 0);                  // begin with one that needs a place
}

function finishLightEditor() {
  const changed = (packMap() !== FILES.map.text);
  leaveLightEditor();
  if (changed) saveMap();
}

function leaveLightEditor() {
  if (editorTool !== LIGHT_TOOL) return;
  stopTestLights();
  closeEditor();
}

function chooseLight(number) {
  currentLight = (number + map.pixelCount) % map.pixelCount;         // after the last one comes the first
  showTestLights(onlyThese([currentLight], WHITE), 255);
  updateLightTools();
}

function updateLightTools() {
  const light = map.points[currentLight];
  const missingCount = listMissing(map.points).length;
  setText('light-title', 'Light ' + (currentLight + 1) + ' of ' + map.pixelCount);

  let help = 'Drag to move. Use two fingers to zoom.';
  if (missingCount > 0) help = missingCount + ' still need a place.';
  if (light !== null && light.off) help = 'Not used. It stays dark in every sequence.';
  if (light === null) help = 'Tap the photo where you see it lit.';
  setText('light-help', help);
  setText('light-not-used', light !== null && light.off ? 'Use it' : 'Not used');
  byId('light-size').value = sizeToSlider(currentSize());
}

// Goes on to the next light that has no place yet
function chooseNextMissing() {
  const missing = listMissing(map.points);
  if (missing.length === 0) {
    updateLightTools();
    showToast('Every light has a place. Check them, then tap Done.');
    return;
  }
  const later = missing.filter(function (light) { return light > currentLight; });
  chooseLight(later.length > 0 ? later[0] : missing[0]);
}


// ---------- Size ----------
// The slider goes from 0 to 100. Each step makes the circle the same PERCENTAGE larger,
// so small circles can be adjusted just as precisely as large ones.

const SMALLEST_LIGHT = 0.002;             // in banner widths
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
  sizeForNewLights = clamp(size, SMALLEST_LIGHT, LARGEST_LIGHT);
  if (map.points[currentLight] !== null) map.points[currentLight].radius = sizeForNewLights;
  updateLightTools();
}

function changeSizeBy(factor) {
  lightUndo.keep(map.points);
  setSize(currentSize() * factor);
}

function useSizeForAll() {
  lightUndo.keep(map.points);
  sizeForNewLights = currentSize();
  for (const light of map.points) {
    if (light !== null) light.radius = sizeForNewLights;
  }
  showToast('All lights have this size now.');
}


// ---------- Not used ----------

function switchNotUsed() {
  lightUndo.keep(map.points);
  const light = map.points[currentLight];
  if (light === null) {                   // it never had a place, so put it in the corner
    map.points[currentLight] = { x: 0, y: 0, radius: sizeForNewLights, tightness: 1, off: true };
    chooseNextMissing();
    return;
  }
  if (light.off && light.x === 0 && light.y === 0) map.points[currentLight] = null;            // it needs a real place now
  else light.off = !light.off;
  updateLightTools();
}


// ---------- Touching ----------

let movingLight = false;                  // is a circle following your finger?
let touchStart = { x: 0, y: 0 };
let lightBefore = null;                   // the light before you touched it, to undo or to move it from there
let wasMissing = false;                   // did it have no place yet?

function putLightAt(x, y) {
  map.points[currentLight] = {
    x: clamp(x, 0, 1),
    y: clamp(y, 0, map.shape),
    radius: currentSize(),
    tightness: 1,                         // you placed it, so we are sure
    off: false
  };
}

const LIGHT_TOOL = {
  touchStart: function (x, y) {
    touchStart = { x: x, y: y };
    movingLight = false;
    wasMissing = (map.points[currentLight] === null);
    lightUndo.keep(map.points);
    if (wasMissing) {                     // put it here right away. It follows your finger until you lift it.
      lightBefore = null;
      putLightAt(x, y);
      movingLight = true;
      return;
    }
    const touched = findLightAt(x, y);
    if (touched >= 0 && touched !== currentLight) chooseLight(touched);
    movingLight = (touched >= 0);
    lightBefore = { ...map.points[currentLight] };                   // { ... } makes a copy
  },

  touchMove: function (x, y) {
    if (!movingLight) return;
    if (wasMissing) {
      putLightAt(x, y);
      return;
    }
    // A tap is never perfectly still, so ignore the first few points of movement
    const distance = Math.hypot(x - touchStart.x, y - touchStart.y);
    const alreadyMoved = (map.points[currentLight].x !== lightBefore.x);
    if (distance < screenToBanner(6) && !alreadyMoved) return;
    // Move by the same amount as your finger, so the circle does not jump under it
    putLightAt(lightBefore.x + x - touchStart.x, lightBefore.y + y - touchStart.y);
  },

  touchEnd: function () {
    const wasMoving = movingLight;
    movingLight = false;
    if (wasMissing) {
      chooseNextMissing();
      return;
    }
    if (!wasMoving) putLightAt(touchStart.x, touchStart.y);          // you tapped an empty spot: put it there
    updateLightTools();
  },

  touchCancel: function () {
    if (movingLight) map.points[currentLight] = lightBefore;
    movingLight = false;
  },

  draw: function (pen, scale, dot) {
    for (let i = 0; i < map.pixelCount; i++) {
      if (i !== currentLight) drawEditableLight(pen, i, scale, dot);
    }
    drawEditableLight(pen, currentLight, scale, dot);                // last, so that it is on top
    if (movingLight) drawMagnifier(map.points[currentLight]);
  }
};

const GOOD_COLOR = '#4dff9a';             // green: the light was in one clear group
const UNSURE_COLOR = '#ffc233';           // yellow: it was spread out, so better check this one

function drawEditableLight(pen, number, scale, dot) {
  const light = map.points[number];
  if (light === null) return;
  const isCurrent = (number === currentLight);
  if (light.off) {
    if (isCurrent) drawCircle(pen, light.x * scale, light.y * scale, 11 * dot, 2 * dot, '#fff');
    drawCross(pen, light, scale, dot, '#aaa');
    return;
  }
  if (isCurrent) {
    fillCircle(pen, light.x * scale, light.y * scale, Math.max(4 * dot, light.radius * scale), 'rgba(255, 255, 255, 0.25)');
    drawRing(pen, light, scale, dot, '#fff', true);
  } else {
    drawRing(pen, light, scale, dot, light.tightness > 0.6 ? GOOD_COLOR : UNSURE_COLOR, false);
  }

  if (light.radius * scale < 9 * dot) return;                        // no room for its number
  pen.font = 'bold ' + 12 * dot + 'px sans-serif';
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.lineWidth = 3 * dot;
  pen.strokeStyle = '#000';
  pen.strokeText(number + 1, light.x * scale, light.y * scale);
  pen.fillStyle = '#fff';
  pen.fillText(number + 1, light.x * scale, light.y * scale);
}


// ---------- Buttons ----------

byId('edit-lights').onclick = openLightEditor;
byId('light-done').onclick = finishLightEditor;
byId('light-previous').onclick = function () { chooseLight(currentLight - 1); };
byId('light-next').onclick = function () { chooseLight(currentLight + 1); };
byId('light-smaller').onclick = function () { changeSizeBy(1 / 1.12); };
byId('light-larger').onclick = function () { changeSizeBy(1.12); };
byId('light-size').onpointerdown = function () { lightUndo.keep(map.points); };
byId('light-size').oninput = function () { setSize(sliderToSize(Number(byId('light-size').value))); };
byId('light-size-all').onclick = useSizeForAll;
byId('light-not-used').onclick = switchNotUsed;
byId('light-undo').onclick = function () {
  const points = lightUndo.goBack();
  if (points !== null) map.points = points;
  updateLightTools();
};

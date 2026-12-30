'use strict';
/*
  MAP-FIX.JS
  Lets you correct the map by hand, or make it from the start. One pixel is lit on the banner,
  and you put its circle where you see the light. The size of the circle is the area that it lights up.
*/

let fixingPixel = -1;                     // the pixel you are working on, or -1 when not fixing
let mapWasFixed = false;                  // did you change anything?
let fixTimer = 0;

function isFixing() {
  return fixingPixel >= 0;
}


// ---------- Starting and stopping ----------

function startFixing() {
  const missing = listMissing(map.points);
  let first = 0;
  if (missing.length > 0) first = missing[0];                        // begin with a pixel that needs help

  mapWasFixed = false;
  setVisible('picture-tools', false);
  setVisible('fix-tools', true);
  changeSetting('lvl', 255);
  choosePixelToFix(first);

  // Keep the pixel lit (the ESP32 stops after 15 seconds of silence)
  clearInterval(fixTimer);
  fixTimer = setInterval(function () { changeSetting('one', fixingPixel); }, 5000);
}

function stopFixing() {
  if (!isFixing()) return;
  fixingPixel = -1;
  clearInterval(fixTimer);
  setVisible('picture-tools', true);
  setVisible('fix-tools', false);
  if (connected) changeSetting('one', MAPPING_OFF);
  if (mapWasFixed) {
    layoutChanged();
    mapWasChanged();
  }
  updatePictureTab();
}

function choosePixelToFix(number) {
  fixingPixel = (number + map.pixelCount) % map.pixelCount;          // after the last pixel comes the first
  changeSetting('one', fixingPixel);

  let text = 'Pixel ' + (fixingPixel + 1) + ' of ' + map.pixelCount + ' is lit. ';
  if (map.points[fixingPixel] === null) text += "It wasn't found. Tap where it shows up.";
  else text += 'Drag its circle to move it, or tap another circle.';
  const missingCount = listMissing(map.points).length;
  if (missingCount > 0) text += ' ' + missingCount + ' missing.';
  setText('fix-message', text);
  setVisible('fix-next-missing', missingCount > 0);
  showCircleSize();
}

// The slider goes from 1 to 100, which means a radius of 0.2% to 20% of the banner's width
function showCircleSize() {
  const point = map.points[fixingPixel];
  byId('fix-size').disabled = (point === null);
  if (point !== null) byId('fix-size').value = point.radius * 500;
}

function changeCircleSize() {
  map.points[fixingPixel].radius = byId('fix-size').value / 500;
  mapWasFixed = true;
}

function chooseNextMissing() {
  const missing = listMissing(map.points);
  const later = missing.filter(function (pixel) { return pixel > fixingPixel; });
  if (later.length > 0) choosePixelToFix(later[0]);
  else choosePixelToFix(missing[0]);                                 // start over from the beginning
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

function drawFixScreen(canvas) {
  const width = 640;
  const height = Math.round(width * map.shape);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, width, height);

  drawBannerPhoto(pen, width, height, 0.7);

  for (let i = 0; i < map.pixelCount; i++) {
    const point = map.points[i];
    if (point === null) continue;
    const radius = Math.max(5, point.radius * width);
    if (i === fixingPixel) drawCircle(pen, point.x * width, point.y * width, radius, 5, '#fff');
    else drawCircle(pen, point.x * width, point.y * width, radius, 2, pointColor(point));
  }
}


// ---------- Touching ----------
// picture.js calls these. x and y are positions in the picture, as in the map.

let movingCircle = false;                 // is your finger holding a circle?
let circleHasMoved = false;
let touchStart = { x: 0, y: 0 };

// A new circle starts with the size of the previous pixel's, because neighbors are often similar
function lastCircleSize() {
  const previous = map.points[fixingPixel - 1];
  if (previous) return previous.radius;
  return 0.03;
}

function fixTouchStart(x, y) {
  movingCircle = false;
  circleHasMoved = false;
  touchStart = { x: x, y: y };

  // This pixel has no place yet, so this is it
  if (map.points[fixingPixel] === null) {
    map.points[fixingPixel] = { x: x, y: y, radius: lastCircleSize(), tightness: 1 };
    mapWasFixed = true;
    movingCircle = true;                                             // you can still slide it to the right spot
    choosePixelToFix(fixingPixel);
    return;
  }

  // Did you touch the current circle? It gets a bigger target than the others, which makes it easier to hit.
  const current = map.points[fixingPixel];
  if (Math.hypot(current.x - x, current.y - y) < 0.06) {
    movingCircle = true;
    return;
  }

  // Otherwise, choose the circle closest to your finger
  let closest = -1;
  let closestDistance = 0.05;                                        // farther away than this does not count
  for (let i = 0; i < map.pixelCount; i++) {
    const point = map.points[i];
    if (point === null) continue;
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance < closestDistance) {
      closest = i;
      closestDistance = distance;
    }
  }
  if (closest >= 0) choosePixelToFix(closest);
}

function fixTouchMove(x, y) {
  if (!movingCircle) return;
  const distance = Math.hypot(x - touchStart.x, y - touchStart.y);
  if (distance < 0.008 && !circleHasMoved) return;                   // a tap is never perfectly still, so ignore that
  circleHasMoved = true;
  const point = map.points[fixingPixel];
  point.x = clamp(x, 0, 1);
  point.y = clamp(y, 0, map.shape);
  point.tightness = 1;                                               // you placed it, so we are sure
  mapWasFixed = true;
}

byId('fix-positions').onclick = startFixing;
byId('fix-done').onclick = stopFixing;
byId('fix-previous').onclick = function () { choosePixelToFix(fixingPixel - 1); };
byId('fix-next').onclick = function () { choosePixelToFix(fixingPixel + 1); };
byId('fix-next-missing').onclick = chooseNextMissing;
byId('fix-size').oninput = changeCircleSize;

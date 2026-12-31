'use strict';
/*
  PREVIEW.JS
  Shows on your screen what the banner is doing: the photo, with the lights glowing on top.

  It calculates everything in the same way as the ESP32 (see Show.h). They do not run exactly in step, but
  they look the same.
*/

let playerParts = [];                     // the parts that we are showing, with their times
let playerKey = '';                       // to notice when they have changed
let lightParts = null;                    // for each light: { part, place }, or null = calculate it again


// ---------- What are we showing? ----------

// The lights, the areas or the photo have changed, so calculate the places again
function layoutChanged() {
  lightParts = null;
}

function usePartsForPreview(parts) {
  const key = JSON.stringify(parts);
  if (key === playerKey) return;
  const before = playerParts;
  playerKey = key;
  playerParts = parts.map(function (part, i) {
    const continues = (before[i] !== undefined && before[i].effect === part.effect);           // do not start over
    return { ...part, rgb: part.colors.map(hexToRgb), time: continues ? before[i].time : 0 };
  });
  lightParts = null;
}

// Where to show a light. Returns null if we do not know.
function placeToShow(i) {
  if (map.points[i] !== null) return map.points[i];
  const nothingPlaced = map.points.every(function (point) { return point === null; });
  if (!nothingPlaced) return null;
  // Without a map, the ESP32 pretends that all lights are in one straight line, so we do the same
  return { x: 0.05 + 0.9 * i / Math.max(1, map.pixelCount - 1), y: map.shape / 2, radius: 0, off: false };
}

// The lights that belong to a part, and how far along the effect each of them is.
// This is placePixelsOfPart() from Show.h.
function placeLights(part, lights) {
  if (lights.length === 0) return;
  const middle = { x: 0.5, y: map.shape / 2 };                       // for lights without a place
  const places = lights.map(function (i) { return placeToShow(i) || middle; });
  const allX = places.map(function (place) { return place.x; });
  const allY = places.map(function (place) { return place.y; });
  const left = Math.min(...allX);
  const right = Math.max(...allX);
  const top = Math.min(...allY);
  const bottom = Math.max(...allY);
  const longest = Math.max(right - left, bottom - top, 0.001);

  let direction = DIRECTIONS.find(function (choice) { return choice.name === part.direction; });
  if (!direction) direction = (bottom - top > right - left) ? DIRECTIONS[2] : DIRECTIONS[0];   // down or right

  const distances = places.map(function (place) { return place.x * direction.x + place.y * direction.y; });
  const first = Math.min(...distances);
  const last = Math.max(...distances);
  const length = Math.max(last - first, longest * 0.3);
  const start = (first + last) / 2 - length / 2;

  for (let n = 0; n < lights.length; n++) {
    const x = (places[n].x - (left + right) / 2) / longest * 2;
    const y = (places[n].y - (top + bottom) / 2) / longest * 2;
    const distance = Math.hypot(x, y);
    let place = (distances[n] - start) / length;
    if (part.effect === 'swirl') place = Math.atan2(y, x) / (2 * Math.PI) + distance * 0.5;
    if (part.effect === 'ripple') place = distance;
    lightParts[lights[n]] = { part: part, place: place };
  }
}

function prepareLights() {
  if (lightParts !== null) return;
  lightParts = new Array(map.pixelCount).fill(null);
  const areaOf = listAreaOfLights();
  for (const part of playerParts) {
    const lights = [];
    for (let i = 0; i < map.pixelCount; i++) {
      const isOff = (map.points[i] !== null && map.points[i].off);
      if (!isOff && partForArea(playerParts, areaOf[i]) === part) lights.push(i);
    }
    placeLights(part, lights);
  }
}

// The color of a light right now, as [red, green, blue]
function lightColor(i) {
  if (lightParts[i] === null) return NO_LIGHT;
  const { part, place } = lightParts[i];
  return dimColor(findEffect(part.effect).draw(part, place, i), part.brightness / 100);
}


// ---------- Drawing ----------

const PREVIEW_WIDTH = 960;                // canvas points. The browser scales it to the size of the screen.

function drawPhoto(pen, width, height, visible) {
  if (photoImage === null) return;
  pen.globalAlpha = visible;              // 0 = invisible, 1 = fully visible
  pen.drawImage(photoImage, 0, 0, width, height);
  pen.globalAlpha = 1;
}

function drawCircle(pen, x, y, radius, lineWidth, color) {
  pen.lineWidth = lineWidth;
  pen.strokeStyle = color;
  pen.beginPath();
  pen.arc(x, y, radius, 0, 2 * Math.PI);
  pen.stroke();
}

function fillCircle(pen, x, y, radius, color) {
  pen.fillStyle = color;
  pen.beginPath();
  pen.arc(x, y, radius, 0, 2 * Math.PI);
  pen.fill();
}

// Makes a canvas as large as the banner, and paints the photo on it
function startDrawing(canvas, photoVisible) {
  let width = PREVIEW_WIDTH;
  if (map.shape > 1) width = PREVIEW_WIDTH / map.shape;              // for a tall banner, limit the height instead
  const height = Math.round(width * map.shape);
  if (canvas.width !== Math.round(width) || canvas.height !== height) {
    canvas.width = Math.round(width);
    canvas.height = height;
  }
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  drawPhoto(pen, canvas.width, canvas.height, photoVisible);
  return pen;
}

// Lights tab: the lights in their colors
function drawLightsPreview() {
  const canvas = byId('lights-preview');
  prepareLights();
  const pen = startDrawing(canvas, 0.3);
  const smallest = Math.max(canvas.width, canvas.height) / 160;
  for (let i = 0; i < map.pixelCount; i++) {
    const point = placeToShow(i);
    if (point === null || point.off) continue;
    const [red, green, blue] = (settings.on === '1') ? lightColor(i) : NO_LIGHT;
    const x = point.x * canvas.width;
    const y = point.y * canvas.width;
    const radius = Math.max(smallest, point.radius * canvas.width);
    fillCircle(pen, x, y, radius, `rgb(${red}, ${green}, ${blue})`);
    drawCircle(pen, x, y, radius, 1, 'rgba(255, 255, 255, 0.25)');   // so you also see lights that are dark now
  }
  if (isEditingSequence()) outlineSelectedLights(pen, canvas.width, smallest);
}

// Photo tab: the photo, with a small ring for each light
function drawPhotoPreview() {
  const canvas = byId('photo-preview');
  const pen = startDrawing(canvas, 1);
  const smallest = Math.max(canvas.width, canvas.height) / 160;
  for (const point of map.points) {
    if (point === null) continue;
    const radius = Math.max(smallest, point.radius * canvas.width);
    drawCircle(pen, point.x * canvas.width, point.y * canvas.width, radius, 5, 'rgba(0, 0, 0, 0.6)');
    drawCircle(pen, point.x * canvas.width, point.y * canvas.width, radius, 2.5, point.off ? '#888' : '#4dff9a');
  }
}


// ---------- The film ----------
// The browser calls updatePreview about 60 times per second, but only as long as we keep asking for it

let lastPreviewTime = 0;

function updatePreview(now) {
  requestAnimationFrame(updatePreview);   // "call this function again when the screen is ready for a new image"
  const seconds = Math.min(0.1, (now - lastPreviewTime) / 1000);
  lastPreviewTime = now;
  if (!connected || !isVisible('control-screen') || cameraIsOpen() || editorIsOpen()) return;

  if (isVisible('photo-tab')) drawPhotoPreview();
  if (isVisible('lights-tab')) {
    usePartsForPreview(isEditingSequence() ? editedSequence.parts : playingSequence().parts);
    // The same speeds as in advanceTime() in Effects.h
    for (const part of playerParts) part.time += seconds * 0.05 * Math.exp(part.speed / 100 * 4.382);
    drawLightsPreview();
  }
}
requestAnimationFrame(updatePreview);

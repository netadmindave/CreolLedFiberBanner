'use strict';
/*
  EDITOR.JS
  The full-screen photo of your banner. Three tools use it:

      light-editor.js   placing and moving lights
      area-editor.js    choosing which lights are in an area
      align.js          making the lights fit the photo

  This file takes care of what they have in common: drawing the photo, zooming, and following your fingers.
  A tool is an object with these functions:

      draw(pen, scale, dot)    draw something on the photo. scale = the width of the photo, dot = one screen point
      touchStart(x, y)         a finger went down. x and y are places on the banner, as in the map.
      touchMove(x, y)
      touchEnd()               the finger went up again
      touchCancel()            it was not meant for the tool after all, because a second finger came to zoom
*/

let editorTool = null;                    // the tool in use, or null if the editor is closed
let zoom = 1;                             // 1 = the whole photo fits on the screen
let viewCenter = { x: 0.5, y: 0 };        // which place on the banner is in the middle of the screen
let photoPlace = { left: 0, top: 0, width: 1 };                      // where the photo is on the canvas, in canvas points

const fingers = new Map();                // all fingers that are on the photo now, and where on the canvas
let isZooming = false;                    // two fingers were down. Lasts until you lift all of them.

function editorIsOpen() {
  return editorTool !== null;
}

// barId is the row of buttons that belongs to the tool
function openEditor(tool, barId) {
  editorTool = tool;
  fingers.clear();
  isZooming = false;
  zoom = 1;
  viewCenter = { x: 0.5, y: map.shape / 2 };
  setVisible('editor-screen', true);
  for (const id of ['light-tools', 'area-tools', 'align-tools']) setVisible(id, id === barId);
  device.keepAwake(true);
  requestAnimationFrame(updateEditor);
}

function closeEditor() {
  editorTool = null;
  setVisible('editor-screen', false);
  device.keepAwake(false);
  layoutChanged();
  updateScreen();
}


// ---------- Drawing ----------

// Phones have 2 or 3 real screen dots for each "pixel" of the page. We use all of them, so it looks sharp.
function sharpness() {
  return window.devicePixelRatio || 1;
}

function updateEditor() {
  if (!editorIsOpen()) return;
  drawEditor();
  requestAnimationFrame(updateEditor);
}

function drawEditor() {
  const canvas = byId('editor-canvas');
  const width = Math.round(canvas.clientWidth * sharpness());
  const height = Math.round(canvas.clientHeight * sharpness());
  if (width === 0 || height === 0) return;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  // The largest size at which the whole photo fits, with a small margin. Then zoom in.
  const margin = 12 * sharpness();
  const fittingWidth = Math.min(width - 2 * margin, (height - 2 * margin) / map.shape);
  const photoWidth = fittingWidth * zoom;
  photoPlace = {
    left: width / 2 - viewCenter.x * photoWidth,
    top: height / 2 - viewCenter.y * photoWidth,
    width: photoWidth
  };

  const pen = canvas.getContext('2d');
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, width, height);
  pen.save();
  pen.translate(photoPlace.left, photoPlace.top);                    // from here on, (0, 0) is the corner of the photo
  pen.fillStyle = '#1f2228';
  pen.fillRect(0, 0, photoWidth, photoWidth * map.shape);
  drawPhoto(pen, photoWidth, photoWidth * map.shape, 0.8);
  editorTool.draw(pen, photoWidth, sharpness());
  pen.restore();
}

// Your finger covers the spot that you are aiming at. So a tool can show it, 3 times larger, in a corner.
function drawMagnifier(place) {
  const canvas = byId('editor-canvas');
  const pen = canvas.getContext('2d');
  const x = photoPlace.left + place.x * photoPlace.width;
  const y = photoPlace.top + place.y * photoPlace.width;
  const radius = 62 * sharpness();
  const edge = 10 * sharpness();
  const fingerIsLeft = (x < canvas.width / 2);
  const centerX = fingerIsLeft ? canvas.width - radius - edge : radius + edge;
  const centerY = radius + edge;
  const part = radius / 3;                // how much of the canvas fits in it

  pen.save();
  pen.setTransform(1, 0, 0, 1, 0, 0);     // forget that (0, 0) is the corner of the photo
  pen.beginPath();
  pen.arc(centerX, centerY, radius, 0, 2 * Math.PI);
  pen.clip();                             // from here on, only draw inside this circle
  pen.fillStyle = '#000';
  pen.fillRect(centerX - radius, centerY - radius, 2 * radius, 2 * radius);
  pen.drawImage(canvas, x - part, y - part, 2 * part, 2 * part, centerX - radius, centerY - radius, 2 * radius, 2 * radius);
  drawCircle(pen, centerX, centerY, radius - 1, 3 * sharpness(), '#fff');
  drawCircle(pen, centerX, centerY, 3 * sharpness(), 2 * sharpness(), '#fff');
  pen.restore();
}

// Draws a ring for a light, with a dark edge so that you can see it on any photo
function drawRing(pen, light, scale, dot, color, isThick) {
  const radius = Math.max(4 * dot, light.radius * scale);
  const lineWidth = (isThick ? 3 : 2) * dot;
  drawCircle(pen, light.x * scale, light.y * scale, radius, lineWidth + 2 * dot, 'rgba(0, 0, 0, 0.6)');
  drawCircle(pen, light.x * scale, light.y * scale, radius, lineWidth, color);
}

// A small gray X for a light that is not used
function drawCross(pen, light, scale, dot, color) {
  const x = light.x * scale;
  const y = light.y * scale;
  const arm = 5 * dot;
  pen.strokeStyle = color;
  pen.lineWidth = 2 * dot;
  pen.beginPath();
  pen.moveTo(x - arm, y - arm);
  pen.lineTo(x + arm, y + arm);
  pen.moveTo(x - arm, y + arm);
  pen.lineTo(x + arm, y - arm);
  pen.stroke();
}


// ---------- Touching ----------

function placeOnCanvas(event) {
  const box = byId('editor-canvas').getBoundingClientRect();
  return { x: (event.clientX - box.left) * sharpness(), y: (event.clientY - box.top) * sharpness() };
}

// From the canvas to the banner. Positions are measured in banner widths, like in the map.
function toBanner(place) {
  return { x: (place.x - photoPlace.left) / photoPlace.width, y: (place.y - photoPlace.top) / photoPlace.width };
}

// Converts a distance on the screen to banner widths. A finger needs the same room, however far you zoom in.
function screenToBanner(distance) {
  return distance * sharpness() / photoPlace.width;
}

// Returns the number of the light under your finger, or -1
function findLightAt(x, y) {
  let closest = -1;
  let closestDistance = Infinity;
  for (let i = 0; i < map.pixelCount; i++) {
    const light = map.points[i];
    if (light === null) continue;
    const distance = Math.hypot(light.x - x, light.y - y);
    const reach = Math.max(light.radius, screenToBanner(22));        // at least the size of a fingertip
    if (distance < reach && distance < closestDistance) {
      closest = i;
      closestDistance = distance;
    }
  }
  return closest;
}

// Zooms while the place under your fingers stays where it is
function zoomAt(place, factor) {
  const before = toBanner(place);
  const newZoom = clamp(zoom * factor, 1, 12);
  photoPlace.width *= newZoom / zoom;
  zoom = newZoom;
  viewCenter.x = before.x - (place.x - byId('editor-canvas').width / 2) / photoPlace.width;
  viewCenter.y = before.y - (place.y - byId('editor-canvas').height / 2) / photoPlace.width;
  keepPhotoInView();
}

function keepPhotoInView() {
  if (zoom === 1) viewCenter = { x: 0.5, y: map.shape / 2 };
  viewCenter.x = clamp(viewCenter.x, 0, 1);
  viewCenter.y = clamp(viewCenter.y, 0, map.shape);
}

// The middle between two fingers, and how far apart they are
function measureFingers() {
  const [first, second] = [...fingers.values()];
  return {
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
    distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y))
  };
}

byId('editor-canvas').onpointerdown = function (event) {
  byId('editor-canvas').setPointerCapture(event.pointerId);          // keep following it, even over the buttons
  fingers.set(event.pointerId, placeOnCanvas(event));
  if (fingers.size === 1) {
    const place = toBanner(placeOnCanvas(event));
    editorTool.touchStart(place.x, place.y);
  } else if (!isZooming) {
    isZooming = true;
    editorTool.touchCancel();
  }
};

byId('editor-canvas').onpointermove = function (event) {
  if (!fingers.has(event.pointerId)) return;
  if (!isZooming) {
    fingers.set(event.pointerId, placeOnCanvas(event));
    const place = toBanner(placeOnCanvas(event));
    editorTool.touchMove(place.x, place.y);
    return;
  }
  if (fingers.size !== 2) return;
  const before = measureFingers();
  fingers.set(event.pointerId, placeOnCanvas(event));
  const after = measureFingers();
  // Two things at once: the photo moves along with your fingers, and spreading them zooms in
  viewCenter.x -= (after.x - before.x) / photoPlace.width;
  viewCenter.y -= (after.y - before.y) / photoPlace.width;
  photoPlace.left += after.x - before.x;
  photoPlace.top += after.y - before.y;
  zoomAt(after, after.distance / before.distance);
};

byId('editor-canvas').onpointerup = function (event) {
  if (!fingers.delete(event.pointerId)) return;
  if (!isZooming) editorTool.touchEnd();
  if (fingers.size === 0) isZooming = false;
};

byId('editor-canvas').onpointercancel = function (event) {
  fingers.delete(event.pointerId);
  if (editorTool) editorTool.touchCancel();
  if (fingers.size === 0) isZooming = false;
};

// On a PC, the mouse wheel zooms
byId('editor-canvas').onwheel = function (event) {
  event.preventDefault();
  zoomAt(placeOnCanvas(event), event.deltaY < 0 ? 1.15 : 1 / 1.15);
};


// ------------------------------------------------------------------------------------------
// Undo
// Before every change, we keep a copy of how things were. Undo goes back to the last copy.
// ------------------------------------------------------------------------------------------

class UndoList {
  constructor(buttonId) {
    this.copies = [];
    this.buttonId = buttonId;
    this.updateButton();
  }
  // Turning something into text and back is an easy way to make a complete copy of it
  keep(thing) {
    const copy = JSON.stringify(thing);
    if (this.copies[this.copies.length - 1] === copy) return;        // nothing has changed since the last one
    this.copies.push(copy);
    if (this.copies.length > 100) this.copies.shift();               // forget the oldest
    this.updateButton();
  }
  // Returns the last copy, or null if there is none
  goBack() {
    const copy = this.copies.pop();
    this.updateButton();
    return (copy === undefined) ? null : JSON.parse(copy);
  }
  updateButton() {
    byId(this.buttonId).disabled = (this.copies.length === 0);
  }
}

'use strict';
/*
  MAP-CROP.JS
  Crops the photo of the banner to the area that the lights should fill.

  You drag four corners. They do not have to form a perfect rectangle: if the camera looks at the banner from
  an angle, the banner appears slanted in the photo. We calculate how to pull it straight.
*/

let cropPhoto = null;                     // the whole photo, or null if it was skipped

// The corners, as parts of the photo: 0 is the left or top edge, 1 is the right or bottom edge.
// The order is: top left, top right, bottom right, bottom left.
let cropCorners = [];
let draggedCorner = -1;                   // which one you are dragging, or -1
let cropDragStart = null;                 // where your finger and the corner were at first


// ---------- Showing it ----------

function showCrop(photo) {
  // If the camera has not changed, begin with the corners from last time
  const sameSize = (cropPhoto !== null && cropPhoto.width === photo.width && cropPhoto.height === photo.height);
  if (!sameSize) {
    cropCorners = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }];
  }
  cropPhoto = photo;
  setVisible('crop-canvas', true);
  drawCrop();
}

function hideCrop() {
  setVisible('crop-canvas', false);
  draggedCorner = -1;
}

function forgetCrop() {
  cropPhoto = null;
}

function drawCrop() {
  const canvas = byId('crop-canvas');
  canvas.width = cropPhoto.width;
  canvas.height = cropPhoto.height;
  const pen = canvas.getContext('2d');
  pen.drawImage(cropPhoto, 0, 0);

  // Darken everything outside of the corners: a shape made of the whole photo with a hole in it
  pen.fillStyle = 'rgba(0, 0, 0, 0.55)';
  pen.beginPath();
  pen.rect(0, 0, canvas.width, canvas.height);
  pen.moveTo(cropCorners[0].x * canvas.width, cropCorners[0].y * canvas.height);
  for (const corner of cropCorners) pen.lineTo(corner.x * canvas.width, corner.y * canvas.height);
  pen.closePath();
  pen.fill('evenodd');                    // "evenodd" is what makes the hole

  // A round handle on each corner
  for (const corner of cropCorners) {
    drawCircle(pen, corner.x * canvas.width, corner.y * canvas.height, canvas.width / 40, canvas.width / 160, '#fff');
  }
}


// ---------- Dragging the corners ----------

// The photo is shown as large as possible without cutting anything off, so there can be
// empty space next to it. This finds the position within the photo itself.
function positionInPhoto(event) {
  const box = byId('crop-canvas').getBoundingClientRect();
  const scale = Math.min(box.width / cropPhoto.width, box.height / cropPhoto.height);
  const left = box.left + (box.width - cropPhoto.width * scale) / 2;
  const top = box.top + (box.height - cropPhoto.height * scale) / 2;
  return {
    x: clamp((event.clientX - left) / (cropPhoto.width * scale), 0, 1),
    y: clamp((event.clientY - top) / (cropPhoto.height * scale), 0, 1)
  };
}

byId('crop-canvas').onpointerdown = function (event) {
  byId('crop-canvas').setPointerCapture(event.pointerId);
  const position = positionInPhoto(event);

  // Take the closest corner, wherever you touch. That way your finger does not have to cover it.
  let closestDistance = 10;
  for (let i = 0; i < 4; i++) {
    const distance = Math.hypot(cropCorners[i].x - position.x, cropCorners[i].y - position.y);
    if (distance < closestDistance) {
      closestDistance = distance;
      draggedCorner = i;
    }
  }
  cropDragStart = { finger: position, corner: cropCorners[draggedCorner] };
};

byId('crop-canvas').onpointermove = function (event) {
  if (draggedCorner < 0) return;
  const position = positionInPhoto(event);
  const corner = {                        // the corner moves by the same amount as your finger
    x: clamp(cropDragStart.corner.x + position.x - cropDragStart.finger.x, 0, 1),
    y: clamp(cropDragStart.corner.y + position.y - cropDragStart.finger.y, 0, 1)
  };
  const before = cropCorners[draggedCorner];
  cropCorners[draggedCorner] = corner;
  if (!cornersAreUsable()) cropCorners[draggedCorner] = before;      // the shape must not fold over
  drawCrop();
};

function cropDragEnded() {
  draggedCorner = -1;
}
byId('crop-canvas').onpointerup = cropDragEnded;
byId('crop-canvas').onpointercancel = cropDragEnded;

// Walking around the shape, we must always turn right. If we ever turn left, the shape is dented or folded.
function cornersAreUsable() {
  for (let i = 0; i < 4; i++) {
    const a = cropCorners[i];
    const b = cropCorners[(i + 1) % 4];
    const c = cropCorners[(i + 2) % 4];
    const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);        // positive = right
    if (turn < 0.002) return false;
  }
  return true;
}


// ------------------------------------------------------------------------------------------
// Pulling the picture straight
//
// A photo taken from an angle shows a rectangle as a slanted shape. This is called PERSPECTIVE: things that
// are farther away look smaller. The formula for it is a fraction. For a place (u, v) on the banner, where
// both go from 0 to 1, the place in the photo is:
//
//     x = (a*u + b*v + c) / (g*u + h*v + 1)
//     y = (d*u + e*v + f) / (g*u + h*v + 1)
//
// The 8 numbers a to h follow from the four corners. If the camera looks straight at the banner, g and h
// are 0 and the bottom of the fraction disappears.
// ------------------------------------------------------------------------------------------

function calculatePerspective(corners) {
  const [topLeft, topRight, bottomRight, bottomLeft] = corners;

  // How far is this shape from a parallelogram? If it is one, both of these are 0.
  const sumX = topLeft.x - topRight.x + bottomRight.x - bottomLeft.x;
  const sumY = topLeft.y - topRight.y + bottomRight.y - bottomLeft.y;

  const rightX = topRight.x - bottomRight.x;
  const rightY = topRight.y - bottomRight.y;
  const bottomX = bottomLeft.x - bottomRight.x;
  const bottomY = bottomLeft.y - bottomRight.y;
  const divisor = rightX * bottomY - bottomX * rightY;
  const g = (sumX * bottomY - bottomX * sumY) / divisor;
  const h = (rightX * sumY - sumX * rightY) / divisor;

  return {
    a: topRight.x - topLeft.x + g * topRight.x,
    b: bottomLeft.x - topLeft.x + h * bottomLeft.x,
    c: topLeft.x,
    d: topRight.y - topLeft.y + g * topRight.y,
    e: bottomLeft.y - topLeft.y + h * bottomLeft.y,
    f: topLeft.y,
    g: g,
    h: h
  };
}

// From the banner to the photo
function bannerToPhoto(p, u, v) {
  const bottom = p.g * u + p.h * v + 1;
  return {
    x: (p.a * u + p.b * v + p.c) / bottom,
    y: (p.d * u + p.e * v + p.f) / bottom
  };
}

// From the photo to the banner: the same formula, solved for u and v.
// Multiplying by the bottom of the fraction gives two ordinary equations with two unknowns:
//     (a - g*x) * u + (b - h*x) * v = x - c
//     (d - g*y) * u + (e - h*y) * v = y - f
function photoToBanner(p, x, y) {
  const a1 = p.a - p.g * x;
  const b1 = p.b - p.h * x;
  const c1 = x - p.c;
  const a2 = p.d - p.g * y;
  const b2 = p.e - p.h * y;
  const c2 = y - p.f;
  const divisor = a1 * b2 - a2 * b1;
  return {
    u: (c1 * b2 - c2 * b1) / divisor,
    v: (a1 * c2 - a2 * c1) / divisor
  };
}

// A map cannot store an extremely tall banner, so lay it on its side. For that, start counting the
// corners one further: the bottom left corner becomes the top left one, and so on.
function turnTallCrop() {
  if (croppedShape() <= TALLEST_SHAPE) return;
  const [topLeft, topRight, bottomRight, bottomLeft] = cropCorners;
  cropCorners = [bottomLeft, topLeft, topRight, bottomRight];
}

// Height divided by width of the banner, estimated from the lengths of the four sides
function croppedShape() {
  function length(first, second) {
    const width = (first.x - second.x) * cropPhoto.width;
    const height = (first.y - second.y) * cropPhoto.height;
    return Math.hypot(width, height);
  }
  const [topLeft, topRight, bottomRight, bottomLeft] = cropCorners;
  const width = length(topLeft, topRight) + length(bottomLeft, bottomRight);
  const height = length(topLeft, bottomLeft) + length(topRight, bottomRight);
  return height / width;
}

// Makes the straightened photo. Returns null if the photo was skipped.
function finishCrop() {
  if (cropPhoto === null) return null;
  const shape = croppedShape();
  const perspective = calculatePerspective(cropCorners);
  const source = cropPhoto.getContext('2d').getImageData(0, 0, cropPhoto.width, cropPhoto.height);

  // At most 640 points wide and 960 high, which is plenty for the screen
  const width = Math.round(Math.min(640, 960 / shape));
  const height = Math.max(8, Math.round(width * shape));       // (8 is only for extremely flat shapes)
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext('2d');
  const result = pen.createImageData(width, height);

  // For every point of the new photo, look up which point of the old one belongs there
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const place = bannerToPhoto(perspective, (column + 0.5) / width, (row + 0.5) / height);
      const sourceX = clamp(Math.floor(place.x * source.width), 0, source.width - 1);
      const sourceY = clamp(Math.floor(place.y * source.height), 0, source.height - 1);
      const from = (sourceY * source.width + sourceX) * 4;
      const to = (row * width + column) * 4;
      for (let i = 0; i < 4; i++) result.data[to + i] = source.data[from + i];       // red, green, blue, transparency
    }
  }
  pen.putImageData(result, 0, 0);
  return { shape: shape, photo: canvas.toDataURL('image/jpeg', 0.75) };
}

// Moves a light from the camera picture to the banner. "height" is the height of the camera picture, divided by
// its width. Returns null if the light is clearly outside of the cropped area.
function cameraToBanner(point, height) {
  const perspective = calculatePerspective(cropCorners);
  const shape = croppedShape();

  // In the map, positions are measured in widths, but the corners are parts of the height
  const center = photoToBanner(perspective, point.x, point.y / height);
  const outside = (center.u < -0.05 || center.u > 1.05 || center.v < -0.05 || center.v > 1.05);
  if (outside) return null;

  // For the size, see where the left and right edge of the light end up
  const left = photoToBanner(perspective, point.x - point.radius, point.y / height);
  const right = photoToBanner(perspective, point.x + point.radius, point.y / height);
  return {
    x: clamp(center.u, 0, 1),
    y: clamp(center.v, 0, 1) * shape,
    radius: Math.hypot(right.u - left.u, (right.v - left.v) * shape) / 2,
    tightness: point.tightness
  };
}

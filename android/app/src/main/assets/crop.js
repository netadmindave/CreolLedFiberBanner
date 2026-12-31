'use strict';
/*
  CROP.JS
  Crops the photo to the area of the banner.

  You drag four corners. They do not have to form a perfect rectangle: if the photo was taken from
  an angle, the banner appears slanted. We calculate how to pull it straight (see perspective.js).
*/

let cropPhoto = null;                     // the whole photo

// The corners, as parts of the photo: 0 is the left or top edge, 1 is the right or bottom edge.
// The order is: top left, top right, bottom right, bottom left.
let cropCorners = [];
let draggedCorner = -1;                   // which one you are dragging, or -1
let cropDragStart = null;                 // where your finger and the corner were at first
const CROP_MARGIN = 0.06;                 // empty space around the photo, so that you can grab corners at the edge

function openCrop(image) {
  cropPhoto = image;
  cropCorners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];               // everything
  draggedCorner = -1;
  setVisible('crop-screen', true);
  drawCrop();
}

function closeCrop() {
  cropPhoto = null;
  setVisible('crop-screen', false);
}

function drawCrop() {
  // A photo can be larger than a canvas may be, so make it at most 1600 points wide or high
  const scale = Math.min(1, 1600 / Math.max(cropPhoto.naturalWidth, cropPhoto.naturalHeight));
  const width = cropPhoto.naturalWidth * scale;
  const height = cropPhoto.naturalHeight * scale;
  const margin = CROP_MARGIN * Math.max(width, height);
  const canvas = byId('crop-canvas');
  canvas.width = width + 2 * margin;
  canvas.height = height + 2 * margin;
  const pen = canvas.getContext('2d');
  pen.translate(margin, margin);
  pen.drawImage(cropPhoto, 0, 0, width, height);

  // Darken everything outside of the corners: a shape made of the whole photo with a hole in it
  pen.fillStyle = 'rgba(0, 0, 0, 0.6)';
  pen.beginPath();
  pen.rect(0, 0, width, height);
  pen.moveTo(cropCorners[0].x * width, cropCorners[0].y * height);
  for (const corner of cropCorners) pen.lineTo(corner.x * width, corner.y * height);
  pen.closePath();
  pen.fill('evenodd');                    // "evenodd" is what makes the hole

  const size = Math.max(canvas.width, canvas.height);
  pen.strokeStyle = '#fff';
  pen.lineWidth = size / 400;
  pen.stroke();
  for (const corner of cropCorners) {     // a round handle on each corner
    drawCircle(pen, corner.x * width, corner.y * height, size / 45, size / 140, '#ffc904');
  }
}


// ---------- Dragging the corners ----------

// The canvas is shown as large as possible without cutting anything off, so there can be
// empty space next to it. This finds the position within the photo itself.
function positionInPhoto(event) {
  const canvas = byId('crop-canvas');
  const box = canvas.getBoundingClientRect();
  const scale = Math.min(box.width / canvas.width, box.height / canvas.height);
  const left = box.left + (box.width - canvas.width * scale) / 2;
  const top = box.top + (box.height - canvas.height * scale) / 2;
  const photoScale = Math.min(1, 1600 / Math.max(cropPhoto.naturalWidth, cropPhoto.naturalHeight));
  const width = cropPhoto.naturalWidth * photoScale;
  const height = cropPhoto.naturalHeight * photoScale;
  const margin = CROP_MARGIN * Math.max(width, height);
  return {
    x: ((event.clientX - left) / scale - margin) / width,
    y: ((event.clientY - top) / scale - margin) / height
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
  if (!makesGoodShape(cropCorners)) cropCorners[draggedCorner] = before;      // the shape must not fold over
  drawCrop();
};

function cropDragEnded() {
  draggedCorner = -1;
}
byId('crop-canvas').onpointerup = cropDragEnded;
byId('crop-canvas').onpointercancel = cropDragEnded;


// ---------- Pulling it straight ----------

// Height divided by width of the banner, estimated from the lengths of the four sides
function croppedShape() {
  function length(first, second) {
    const width = (first.x - second.x) * cropPhoto.naturalWidth;
    const height = (first.y - second.y) * cropPhoto.naturalHeight;
    return Math.hypot(width, height);
  }
  const [topLeft, topRight, bottomRight, bottomLeft] = cropCorners;
  const width = length(topLeft, topRight) + length(bottomLeft, bottomRight);
  const height = length(topLeft, bottomLeft) + length(topRight, bottomRight);
  return height / width;
}

function finishCrop() {
  // A map cannot store an extremely tall banner, so lay it on its side. For that, start counting the
  // corners one further: the bottom left corner becomes the top left one, and so on.
  if (croppedShape() > TALLEST_SHAPE) {
    const [topLeft, topRight, bottomRight, bottomLeft] = cropCorners;
    cropCorners = [bottomLeft, topLeft, topRight, bottomRight];
  }

  // Get at the points of the photo. More than 2000 in a row would only cost memory.
  const scale = Math.min(1, 2000 / Math.max(cropPhoto.naturalWidth, cropPhoto.naturalHeight));
  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = Math.round(cropPhoto.naturalWidth * scale);
  sourceCanvas.height = Math.round(cropPhoto.naturalHeight * scale);
  const sourcePen = sourceCanvas.getContext('2d');
  sourcePen.fillStyle = '#000';           // behind transparent parts of a PNG
  sourcePen.fillRect(0, 0, sourceCanvas.width, sourceCanvas.height);
  sourcePen.drawImage(cropPhoto, 0, 0, sourceCanvas.width, sourceCanvas.height);
  const source = sourcePen.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);

  const perspective = calculatePerspective(cropCorners);
  const size = choosePhotoSize(croppedShape());
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const pen = canvas.getContext('2d');
  const result = pen.createImageData(size.width, size.height);

  // For every point of the new photo, look up which part of the old one belongs there. We take the average
  // of 4 spots within the point, which makes the edges smoother.
  for (let row = 0; row < size.height; row++) {
    for (let column = 0; column < size.width; column++) {
      const to = (row * size.width + column) * 4;
      for (const [right, down] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const place = squareToPhoto(perspective, (column + right) / size.width, (row + down) / size.height);
        const sourceX = clamp(Math.floor(place.x * source.width), 0, source.width - 1);
        const sourceY = clamp(Math.floor(place.y * source.height), 0, source.height - 1);
        const from = (sourceY * source.width + sourceX) * 4;
        for (let i = 0; i < 4; i++) result.data[to + i] += source.data[from + i] / 4;          // red, green, blue, transparency
      }
    }
  }
  pen.putImageData(result, 0, 0);
  closeCrop();
  useNewPhoto(canvas);
}

byId('crop-cancel').onclick = closeCrop;
byId('crop-done').onclick = finishCrop;

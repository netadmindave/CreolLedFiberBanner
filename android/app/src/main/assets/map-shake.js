'use strict';
/*
  MAP-SHAKE.JS
  Lets you hold the phone in your hand while the app looks for the lights.

  THE PROBLEM
    To find a light, we compare two pictures: one with the light off and one with it on. If your hand moved a little
    in between, everything in the picture seems to change.

  THE IDEA
    Lay one picture on top of the other and slide it around until they match best. That tells us how far
    the camera moved. This only works if there is something to see, so leave some light on in the room.
*/

const SHRINK = 8;                         // first we search in a picture that is 8 times smaller, which is much faster
const NO_SHIFT = { x: 0, y: 0 };

// Makes a smaller picture: every point is the average of a block of 8 x 8 points
function shrinkPicture(picture) {
  const width = Math.floor(picture.width / SHRINK);
  const height = Math.floor(picture.height / SHRINK);
  const values = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let row = 0; row < SHRINK; row++) {
        const start = (y * SHRINK + row) * picture.width + x * SHRINK;
        for (let i = 0; i < SHRINK; i++) sum += picture.brightness[start + i];
      }
      values[y * width + x] = sum / (SHRINK * SHRINK);
    }
  }
  return { width: width, height: height, values: values };
}

// The average brightness, and how much the points typically differ from it (the contrast)
function measureContrast(values) {
  let sum = 0;
  for (const value of values) sum += value;
  const average = sum / values.length;
  let differences = 0;
  for (const value of values) differences += Math.abs(value - average);
  return { average: average, contrast: differences / values.length };
}

// How badly do two pictures match if we slide one of them by shiftX, shiftY? 0 is a perfect match.
// Only looks at every "step"th point, to save time.
function mismatch(first, second, shiftX, shiftY, step) {
  let total = 0;
  let count = 0;
  const top = Math.max(0, -shiftY);
  const bottom = Math.min(second.height, second.height - shiftY);
  const left = Math.max(0, -shiftX);
  const right = Math.min(second.width, second.width - shiftX);
  for (let y = top; y < bottom; y += step) {
    for (let x = left; x < right; x += step) {
      const a = first.values[(y + shiftY) * first.width + x + shiftX];
      const b = second.values[y * second.width + x];
      // Subtract the average and divide by the contrast. Then it does not matter if one picture is brighter.
      const difference = (a - first.average) / first.contrast - (b - second.average) / second.contrast;
      total += Math.min(1, Math.abs(difference));                    // at most 1, so a lit pixel does not count too much
      count++;
    }
  }
  return total / count;
}

// Tries all shifts around a starting point and returns the best one
function findBestShift(first, second, start, reach, step) {
  let best = { x: start.x, y: start.y, mismatch: Infinity };
  for (let y = start.y - reach; y <= start.y + reach; y++) {
    for (let x = start.x - reach; x <= start.x + reach; x++) {
      const result = mismatch(first, second, x, y, step);
      if (result < best.mismatch) best = { x: x, y: y, mismatch: result };
    }
  }
  return best;
}

// How far has the camera moved between these pictures?
// What is at (x, y) in the reference is at (x + shift.x, y + shift.y) in the picture.
function findShift(picture, reference) {
  // Step 1: roughly, in the small pictures
  const smallPicture = shrinkPicture(picture);
  const smallReference = shrinkPicture(reference);
  Object.assign(smallPicture, measureContrast(smallPicture.values));
  Object.assign(smallReference, measureContrast(smallReference.values));
  const tooDark = (smallPicture.contrast < 4 || smallReference.contrast < 4);
  if (tooDark) return NO_SHIFT;           // there is nothing to compare, so we have to trust that it did not move
  const rough = findBestShift(smallPicture, smallReference, NO_SHIFT, 8, 1);

  // Step 2: exactly, in the large pictures
  const large = { width: picture.width, height: picture.height, values: picture.brightness,
                  average: smallPicture.average, contrast: smallPicture.contrast };
  const largeReference = { width: reference.width, height: reference.height, values: reference.brightness,
                           average: smallReference.average, contrast: smallReference.contrast };
  const start = { x: rough.x * SHRINK, y: rough.y * SHRINK };
  const best = findBestShift(large, largeReference, start, 6, 9);

  // Only believe it if it is clearly better than not moving at all
  const withoutShift = mismatch(large, largeReference, 0, 0, 9);
  if (best.mismatch > withoutShift * 0.9) return NO_SHIFT;
  return { x: best.x, y: best.y };
}

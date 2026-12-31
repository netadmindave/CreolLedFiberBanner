'use strict';
/*
  FIND-LIGHTS.JS
  Finds all lights with the camera, many at once.

  THE IDEA: every LED spells its number in colors
    With one picture and three colors we can tell three lights apart. With two pictures in a row we can tell
    3 x 3 = 9 apart: red-red, red-green, red-blue, green-red... With 6 pictures, 729.

    We write the number of each LED in the "base 3" system, which only has the digits 0, 1 and 2. Red means 0,
    green 1 and blue 2. In the first picture every LED shows its first digit, in the second one its second digit,
    and so on. One extra picture shows a CHECK DIGIT: the sum of the others. If it is wrong, we misread a color.

  THE STEPS
    1. Take a WHITE picture with all lights on. It shows us every spot where there is light.
    2. Take the color pictures. For every spot, read the colors, and we know which LED it belongs to.
    3. Some lights may be missing, for example because two overlap. Look at those one at a time.
       Four lights that we did find stay on as ANCHORS, so we know how the camera has moved.

  YOUR HAND MOVES
    All lights are on in every picture, only their colors change. So we can lay the pictures on top of each other
    by looking at the lights themselves (see followLights).
*/

// An error with a message that is meant for you, rather than a mistake in the program
class CameraProblem extends Error {}

// problem is a message if a try just failed
function showCameraReady(problem) {
  clearMarks();
  setVisible('camera-progress', false);
  setVisible('camera-start', true);
  setText('camera-message', problem || 'All lights are on. Fit the whole banner in the picture, hold the phone steady, and tap Find lights.');
  showTestLights(onlyThese(usedLights(), WHITE), 255);
}

// The numbers of all LEDs, except for those that you marked as "not used"
function usedLights() {
  const lights = [];
  for (let i = 0; i < Number(settings.cnt); i++) {
    const point = map.points[i];
    if (!point || !point.off) lights.push(i);
  }
  return lights;
}

// Searching takes a while, and you can cancel it at any moment. We check for that all the time.
function checkNotCancelled(session) {
  if (session !== cameraSession || !connected) throw new CameraProblem('');
}


// ------------------------------------------------------------------------------------------
// Taking a picture of the lights
// ------------------------------------------------------------------------------------------

// Shows these colors, and waits until that is visible in the camera picture
async function showAndWait(colors, milliseconds, session) {
  let ok = false;
  for (let attempt = 0; attempt < 3 && !ok; attempt++) {
    checkNotCancelled(session);
    ok = await sendAndWait('command', 'dots=' + packTestLights(colors));
  }
  checkNotCancelled(session);
  if (!ok) throw new CameraProblem('The controller stopped answering. Move closer and try again.');
  await sleep(milliseconds);
  await nextVideoFrame();
  checkNotCancelled(session);
}

// For each point, the brightest of itself and its 8 neighbors.
// Even after correcting for movement, the edges of things can be off by one point. If we subtract
// this instead of the picture itself, such edges disappear.
function spreadBrightness(source, width) {
  const sideways = new Uint8Array(source.length);                    // first left and right...
  for (let i = 1; i < source.length - 1; i++) sideways[i] = Math.max(source[i - 1], source[i], source[i + 1]);
  const result = new Uint8Array(source.length);                      // ...then above and below
  for (let i = width; i < source.length - width; i++) {
    result[i] = Math.max(sideways[i - width], sideways[i], sideways[i + width]);
  }
  return result;
}

// Camera pictures are noisy, so replace each point by the average of itself and its 8 neighbors.
// That smooths out random specks but keeps real spots of light.
function smooth(source, width) {
  const sideways = new Uint16Array(source.length);
  for (let i = 1; i < source.length - 1; i++) sideways[i] = source[i - 1] + source[i] + source[i + 1];
  const result = new Uint8Array(source.length);
  for (let i = width; i < source.length - width; i++) {
    result[i] = (sideways[i - width] + sideways[i] + sideways[i + width]) / 9;
  }
  return result;
}

// Subtracts a picture without lights. What remains is the light of the LEDs.
function subtractDark(picture, dark) {
  if (picture.height !== dark.height) throw new CameraProblem('The camera turned. Hold it the same way all the time.');
  const { width, height } = picture;
  const shift = findShift(picture, dark);                            // did your hand move? (see shake.js)
  const result = { width: width, height: height, light: new Uint8Array(width * height), peak: 0 };

  for (const color of ['red', 'green', 'blue']) {
    const background = spreadBrightness(dark[color], width);
    const gain = new Uint8Array(width * height);
    const top = Math.max(1, shift.y);
    const bottom = Math.min(height - 1, height + shift.y);
    const left = Math.max(1, shift.x);
    const right = Math.min(width - 1, width + shift.x);
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const i = y * width + x;
        const before = background[i - shift.y * width - shift.x];
        if (picture[color][i] > before) gain[i] = picture[color][i] - before;
      }
    }
    result[color] = smooth(gain, width);
  }
  for (let i = 0; i < result.light.length; i++) {                    // the strongest of the three colors
    const light = Math.max(result.red[i], result.green[i], result.blue[i]);
    result.light[i] = light;
    if (light > result.peak) result.peak = light;
  }
  return result;
}

// Takes a picture of the lights in these colors, with the room subtracted
async function photographLights(colors, waitTime, session) {
  await showAndWait([], waitTime, session);                          // [] = all dark
  const dark = takePicture();
  await showAndWait(colors, waitTime, session);
  return subtractDark(takePicture(), dark);
}


// ------------------------------------------------------------------------------------------
// Finding the middle of a light
// ------------------------------------------------------------------------------------------

function totalLight(points) {
  let total = 0;
  for (const point of points) total += point.light;
  return total;
}

// Goes through the sorted points until half of all the light has been counted, and returns that point.
// This is a median: a few stray fibers far away hardly change it.
function pointAtHalfTheLight(sortedPoints, total) {
  let counted = 0;
  for (const point of sortedPoints) {
    counted += point.light;
    if (counted >= total / 2) return point;
  }
}

// points is a list of { x, y, light }. Returns the center, the radius, and which part of the light was close to it.
function findCenter(points) {
  const total = totalLight(points);

  // First guess: half of the light is to the left and half to the right, half above and half below
  points.sort(function (a, b) { return a.x - b.x; });
  let centerX = pointAtHalfTheLight(points, total).x;
  points.sort(function (a, b) { return a.y - b.y; });
  let centerY = pointAtHalfTheLight(points, total).y;

  // Improve the guess a few times: leave out everything far from the center,
  // and then calculate the center again from what is left
  let radius = 0;
  let lightInside = 0;
  for (let round = 0; round < 4; round++) {
    for (const point of points) point.distance = Math.hypot(point.x - centerX, point.y - centerY);
    points.sort(function (a, b) { return a.distance - b.distance; });
    const limit = Math.max(6, pointAtHalfTheLight(points, total).distance * 2.5);

    // The center is the average position, where brighter points count more
    let sumX = 0;
    let sumY = 0;
    let sumSquares = 0;
    lightInside = 0;
    for (const point of points) {
      if (point.distance > limit) break;                             // sorted, so all the rest are farther away
      sumX += point.x * point.light;
      sumY += point.y * point.light;
      sumSquares += point.distance * point.distance * point.light;
      lightInside += point.light;
    }
    centerX = sumX / lightInside;
    centerY = sumY / lightInside;
    radius = Math.sqrt(sumSquares / lightInside);
  }
  return { x: centerX, y: centerY, radius: radius, tightness: lightInside / total, light: total, off: false };
}


// ------------------------------------------------------------------------------------------
// Following the lights from one picture to the next
// ------------------------------------------------------------------------------------------

// Finds up to 500 spots that are brighter than everything around them
function findPeaks(lights, threshold) {
  const { width, height, light } = lights;
  const peaks = [];
  const reach = 4;
  for (let y = reach; y < height - reach; y++) {
    for (let x = reach; x < width - reach; x++) {
      const i = y * width + x;
      if (light[i] < threshold) continue;
      let isHighest = true;
      for (let down = -reach; down <= reach && isHighest; down++) {
        for (let right = -reach; right <= reach; right++) {
          const other = light[i + down * width + right];
          const comesFirst = (down < 0 || (down === 0 && right < 0));          // if two are equal, take the first one
          if (other > light[i] || (comesFirst && other === light[i])) {
            isHighest = false;
            break;
          }
        }
      }
      if (isHighest) peaks.push({ x: x, y: y, light: light[i] });
    }
  }
  peaks.sort(function (a, b) { return b.light - a.light; });
  return peaks.slice(0, 500);
}

// Roughly, how far has everything moved? Each pair of peaks votes for the distance between them.
// The right distance gets a vote from every light, and all wrong ones only get a few.
function guessMovement(from, to) {
  const furthest = 90;                    // points of the picture
  const boxSize = 6;                      // votes within the same box of 6 x 6 points count together
  const boxes = Math.ceil(2 * furthest / boxSize) + 2;
  const votes = new Float32Array(boxes * boxes);
  for (const a of from) {
    for (const b of to) {
      const x = b.x - a.x + furthest;
      const y = b.y - a.y + furthest;
      if (x < 0 || y < 0 || x > 2 * furthest || y > 2 * furthest) continue;
      votes[Math.floor(y / boxSize + 0.5) * boxes + Math.floor(x / boxSize + 0.5)]++;
    }
  }
  let best = { x: 0, y: 0, votes: -1 };
  for (let row = 1; row < boxes - 1; row++) {
    for (let column = 1; column < boxes - 1; column++) {
      const x = column * boxSize - furthest;
      const y = row * boxSize - furthest;
      // Add half of the neighbors' votes, and prefer a small movement if it is a close call
      const i = row * boxes + column;
      const around = votes[i - 1] + votes[i + 1] + votes[i - boxes] + votes[i + boxes];
      const score = (votes[i] + around / 2) * (1 - Math.hypot(x, y) / furthest * 0.3);
      if (score > best.votes) best = { x: x, y: y, votes: score };
    }
  }
  return best;
}

// Returns a function that converts a place in the first picture to the same place in the second one
function followLights(from, to) {
  const guess = guessMovement(from, to);
  let transform = function (place) { return { x: place.x + guess.x, y: place.y + guess.y }; };

  // Now pair up each peak with the closest one in the other picture, and see how to move, turn and zoom to make
  // the pairs fit. Repeat that with the better fit, and only accept closer and closer pairs.
  for (const reach of [16, 14, 12, 10, 8, 6, 5]) {
    const pairsFrom = [];
    const pairsTo = [];
    for (const peak of from) {
      const expected = transform(peak);
      let closest = null;
      let closestDistance = reach;
      for (const other of to) {
        const distance = Math.hypot(other.x - expected.x, other.y - expected.y);
        if (distance < closestDistance) {
          closest = other;
          closestDistance = distance;
        }
      }
      if (closest !== null) {
        pairsFrom.push(peak);
        pairsTo.push(closest);
      }
    }
    if (pairsFrom.length < 1) break;
    transform = fitSimilarity(pairsFrom, pairsTo);                   // see perspective.js
  }
  return transform;
}


// ------------------------------------------------------------------------------------------
// Numbers as colors
// ------------------------------------------------------------------------------------------

const DIGIT_COLORS = [RED, GREEN, BLUE];

function digitsNeeded(count) {
  let digits = 1;
  while (Math.pow(3, digits) < count) digits++;
  return digits;
}

// For example, 5 with 3 digits is [0, 1, 2], because 5 = 0 x 9 + 1 x 3 + 2. The check digit comes last.
function writeInColors(number, digits) {
  const result = [];
  let sum = 0;
  for (let i = digits - 1; i >= 0; i--) {
    const digit = Math.floor(number / Math.pow(3, i)) % 3;
    result.push(digit);
    sum += digit;
  }
  result.push(sum % 3);
  return result;
}

// Returns the number, or -1 if the check digit is wrong
function readFromColors(result) {
  const digits = result.slice(0, -1);
  let number = 0;
  let sum = 0;
  for (const digit of digits) {
    number = number * 3 + digit;
    sum += digit;
  }
  return (sum % 3 === result[digits.length]) ? number : -1;
}

// Which color does this spot have? Returns the digit, or -1 if it is not clear.
// We compare with the white picture, because cameras do not see all three colors equally well.
function readDigit(lights, white, i, whiteI) {
  const strengths = [
    lights.red[i] / Math.max(4, white.red[whiteI]),
    lights.green[i] / Math.max(4, white.green[whiteI]),
    lights.blue[i] / Math.max(4, white.blue[whiteI])
  ];
  const strongest = strengths.indexOf(Math.max(...strengths));
  const second = Math.max(...strengths.filter(function (value, digit) { return digit !== strongest; }));
  const isClear = (strengths[strongest] > 0.15 && strengths[strongest] > second * 1.3);
  return isClear ? strongest : -1;
}


// ------------------------------------------------------------------------------------------
// The search
// ------------------------------------------------------------------------------------------

function showProgress(part, text) {
  byId('camera-progress').value = part;
  if (text) setText('camera-message', text);
}

// Lets the camera adjust, and measures how it sees the lights.
// Returns how long to wait after each change, and how bright something must be to be a light.
async function prepareSearch(lights, session) {
  showProgress(0.02, 'Adjusting the camera. Hold steady.');
  const allWhite = onlyThese(lights, WHITE);
  await sendAndWait('command', 'lvl=255');
  await showAndWait(allWhite, 1200, session);
  await lockCamera();
  await sleep(300);

  // Compare several dark pictures. Any difference is noise or movement, so real light must be stronger than that.
  await showAndWait([], 900, session);
  const dark = takePicture();
  let noise = 0;
  for (let i = 0; i < 3; i++) {
    await sleep(120);
    await nextVideoFrame();
    noise = Math.max(noise, subtractDark(takePicture(), dark).peak);
  }
  const faintest = Math.max(14, noise * 1.7);

  // How long does it take until a change shows up in the camera picture?
  const start = performance.now();
  await showAndWait(allWhite, 0, session);
  while (subtractDark(takePicture(), dark).peak < faintest) {
    if (performance.now() - start > 3000) {
      throw new CameraProblem("The camera can't see the lights change. Move closer or dim the room and try again.");
    }
    await nextVideoFrame();
    checkNotCancelled(session);
  }
  const waitTime = clamp(performance.now() - start + 60, 120, 700);
  return { waitTime: waitTime, faintest: faintest };
}

// Which part of the light has a clear color? 1 = all of it.
function measureClearness(lights, faintest) {
  const threshold = Math.max(faintest, lights.peak * 0.3);
  let bright = 0;
  let clear = 0;
  for (let i = 0; i < lights.light.length; i++) {
    if (lights.light[i] < threshold) continue;
    bright++;
    const strengths = [lights.red[i], lights.green[i], lights.blue[i]].sort(function (a, b) { return b - a; });
    if (strengths[1] < strengths[0] * 0.55) clear++;                 // the second color is much weaker than the first
  }
  return (bright === 0) ? 0 : clear / bright;
}

// To a camera, lights that are too bright look white, whatever color they have. So dim them until the colors
// are clear, and keep the brightness that worked best.
async function findGoodBrightness(colors, search, session) {
  let bestBrightness = 255;
  let bestClearness = -1;
  for (const brightness of [255, 160, 100, 60, 35, 20, 10]) {
    await sendAndWait('command', 'lvl=' + brightness);
    const lights = await photographLights(colors, search.waitTime, session);
    if (lights.peak < search.faintest * 2) break;                    // now they are becoming too dark
    const clearness = measureClearness(lights, search.faintest);
    if (clearness > bestClearness + 0.03) {
      bestBrightness = brightness;
      bestClearness = clearness;
    }
    if (clearness > 0.9) break;
  }
  await sendAndWait('command', 'lvl=' + bestBrightness);
}

// Steps 1 and 2: the white picture and the color pictures.
// Returns a list with a place for each LED, in points of the white picture, or null if it was not found.
async function findWithColors(lights, search, session) {
  const digits = digitsNeeded(lights.length);
  const codes = lights.map(function (light, n) { return writeInColors(n, digits); });
  function colorsForPicture(p) {
    const colors = onlyThese([], OFF);
    for (let n = 0; n < lights.length; n++) colors[lights[n]] = DIGIT_COLORS[codes[n][p]];
    return colors;
  }
  await findGoodBrightness(colorsForPicture(digits - 1), search, session);

  const pictureCount = digits + 1;
  showProgress(0.15, 'Taking ' + (pictureCount + 1) + ' pictures. Hold steady.');
  const white = await photographLights(onlyThese(lights, WHITE), search.waitTime, session);
  const whitePeaks = findPeaks(white, search.faintest);
  if (whitePeaks.length === 0) throw new CameraProblem('No lights were found. Move closer or dim the room and try again.');

  const pictures = [];
  for (let p = 0; p < pictureCount; p++) {
    const picture = await photographLights(colorsForPicture(p), search.waitTime, session);
    pictures.push({ lights: picture, transform: followLights(whitePeaks, findPeaks(picture, search.faintest)) });
    showProgress(0.15 + 0.45 * (p + 1) / pictureCount);
  }

  // Read the colors of every bright point, and collect the points for each LED
  const typicalPeak = median(whitePeaks.map(function (peak) { return peak.light; }));
  const threshold = Math.max(search.faintest, typicalPeak * 0.25);
  const spots = lights.map(function () { return []; });
  for (let y = 0; y < white.height; y++) {
    for (let x = 0; x < white.width; x++) {
      const whiteI = y * white.width + x;
      if (white.light[whiteI] < threshold) continue;
      const code = [];
      for (const picture of pictures) {
        const place = picture.transform({ x: x, y: y });
        const pictureX = Math.round(place.x);
        const pictureY = Math.round(place.y);
        const isInside = (pictureX >= 0 && pictureX < white.width && pictureY >= 0 && pictureY < white.height);
        code.push(isInside ? readDigit(picture.lights, white, pictureY * white.width + pictureX, whiteI) : -1);
      }
      if (code.includes(-1)) continue;
      const number = readFromColors(code);
      if (number >= 0 && number < lights.length) spots[number].push({ x: x, y: y, light: white.light[whiteI] });
    }
  }

  const found = spots.map(function (points) { return points.length >= 3 ? findCenter(points) : null; });
  removeWeakLights(found);
  return { found: found, size: white };
}

// A few misread points can look like an LED, but have much less light than the real ones
function removeWeakLights(found) {
  const amounts = found.filter(function (light) { return light !== null; }).map(function (light) { return light.light; });
  if (amounts.length === 0) return;
  const typical = median(amounts);
  for (let n = 0; n < found.length; n++) {
    if (found[n] !== null && found[n].light < typical * 0.15) found[n] = null;
  }
}

// Step 3: the missing ones, one at a time. The anchors are blue, and the LED that we look for is red.
async function findOneByOne(lights, found, search, session) {
  const missing = listMissing(found);
  const anchorNumbers = chooseAnchors(found, 1);                     // see align.js
  if (missing.length === 0 || missing.length > 60 || anchorNumbers.length < 2) return;
  let transform = function (place) { return place; };

  for (let m = 0; m < missing.length; m++) {
    showProgress(0.6 + 0.4 * m / missing.length, 'Looking again for light ' + (lights[missing[m]] + 1) + '. Hold steady.');
    const colors = onlyThese(anchorNumbers.map(function (n) { return lights[n]; }), BLUE);
    colors[lights[missing[m]]] = RED;
    const picture = await photographLights(colors, search.waitTime, session);
    transform = followAnchors(anchorNumbers.map(function (n) { return found[n]; }), picture, transform, search.faintest);
    const light = findRedLight(picture, search.faintest);
    if (light !== null) found[missing[m]] = moveBack(light, transform);
  }
  removeWeakLights(found);
}

// Where are the blue anchors now? We expect them close to where they were in the picture before.
function followAnchors(anchorPlaces, picture, transformBefore, faintest) {
  const from = [];
  const to = [];
  for (const anchor of anchorPlaces) {
    const expected = transformBefore(anchor);
    const reach = anchor.radius * 3 + 40;
    const points = [];
    for (let y = Math.max(0, Math.floor(expected.y - reach)); y < Math.min(picture.height, expected.y + reach); y++) {
      for (let x = Math.max(0, Math.floor(expected.x - reach)); x < Math.min(picture.width, expected.x + reach); x++) {
        const i = y * picture.width + x;
        if (picture.blue[i] > faintest && picture.blue[i] > picture.red[i]) points.push({ x: x, y: y, light: picture.blue[i] });
      }
    }
    if (points.length < 3) continue;
    from.push(anchor);
    to.push(findCenter(points));
  }
  return (from.length >= 2) ? fitSimilarity(from, to) : transformBefore;
}

function findRedLight(picture, faintest) {
  const points = [];
  for (let i = 0; i < picture.light.length; i++) {
    const red = picture.red[i] - picture.blue[i];
    if (red > faintest) points.push({ x: i % picture.width, y: Math.floor(i / picture.width), light: red });
  }
  return (points.length >= 3) ? findCenter(points) : null;
}

// From this picture back to the white one. We search for the place that the transform would bring here.
function moveBack(light, transform) {
  let place = { x: light.x, y: light.y };
  for (let round = 0; round < 6; round++) {                          // each round comes closer
    const now = transform(place);
    place = { x: place.x + light.x - now.x, y: place.y + light.y - now.y };
  }
  return { ...light, x: place.x, y: place.y };
}


// ------------------------------------------------------------------------------------------
// From start to finish
// ------------------------------------------------------------------------------------------

async function findLights() {
  const session = cameraSession;
  const lights = usedLights();
  clearInterval(testLightsTimer);
  setVisible('camera-start', false);
  setVisible('camera-choice', false);
  setVisible('camera-progress', true);

  let result;
  try {
    const search = await prepareSearch(lights, session);
    result = await findWithColors(lights, search, session);
    markLights(result.found, result.size.width, result.size.height);
    await findOneByOne(lights, result.found, search, session);
    if (result.found.every(function (light) { return light === null; })) {
      throw new CameraProblem('No lights were found. Move closer or dim the room and try again.');
    }
  } catch (error) {
    if (session !== cameraSession) return;                           // you cancelled it, so there is nothing to say
    let message = 'Something went wrong. Try again.';
    if (error instanceof CameraProblem) message = error.message;
    else console.error(error);
    if (cameraStream !== null) await unlockCamera(cameraStream.getVideoTracks()[0]);
    if (session === cameraSession) showCameraReady(message);
    return;
  }
  closeCamera();
  useFoundLights(lights, result.found);
}

// Puts what we found on the photo. The size is a first guess, and then you drag the anchors to the right places.
function useFoundLights(lights, found) {
  const pointsBefore = JSON.parse(JSON.stringify(map.points));
  const places = found.filter(function (light) { return light !== null; });
  const left = Math.min(...places.map(function (light) { return light.x; }));
  const right = Math.max(...places.map(function (light) { return light.x; }));
  const top = Math.min(...places.map(function (light) { return light.y; }));
  const bottom = Math.max(...places.map(function (light) { return light.y; }));
  const width = Math.max(right - left, 1);
  const height = Math.max(bottom - top, 1);

  if (photoImage === null) {              // without a photo, the lights decide how large the banner is
    const longest = Math.max(width, height);
    map.shape = clamp((height + 0.1 * longest) / (width + 0.1 * longest), 0.05, TALLEST_SHAPE);
  }
  // As large as possible, but with 5% of empty space around it
  const scale = 0.9 * Math.min(1 / width, map.shape / height);
  for (let n = 0; n < lights.length; n++) {
    map.points[lights[n]] = (found[n] === null) ? null : {
      ...found[n],
      x: 0.5 + (found[n].x - (left + right) / 2) * scale,
      y: map.shape / 2 + (found[n].y - (top + bottom) / 2) * scale,
      radius: found[n].radius * scale
    };
  }
  layoutChanged();

  showToast('Found ' + places.length + ' of ' + lights.length + ' lights.');
  if (photoImage !== null) {
    openAlign(pointsBefore);
  } else {
    saveMap();
    openLightEditor();
  }
}

byId('open-camera').onclick = function () {
  fitMapToStrip();
  openCamera();
};
byId('camera-start').onclick = findLights;

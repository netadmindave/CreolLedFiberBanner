'use strict';
/*
  MAP-CAMERA.JS
  Makes the map: lights one pixel at a time and finds its light in the camera picture.

  WHAT YOU SEE
    Step 1. Take a photo of the banner with the LEDs off.
    Step 2. Crop it: drag four corners to the area where the lights are (see map-crop.js).
    Step 3. The app finds the lights, or you place them by hand (see map-fix.js).
    You can hold the phone in your hand. The app corrects for small movements (see map-shake.js).

  HOW THE APP FINDS A LIGHT
    1. Lock the camera's automatic settings, so that all pictures can be compared.
    2. For each pixel: take a DARK picture with all pixels off. Then light only that one, take a picture,
       and subtract the dark picture.
       What remains is the light of that pixel. Find the middle of it.
*/

const video = byId('camera-video');
let cameraStream = null;                  // the live picture, or null when the camera is off
let cameraSession = 0;                    // goes up each time the camera opens or closes (see checkNotCancelled)
let chosenCamera = '';
let lockedCameraSettings = [];
let keepLitTimer = 0;

function cameraIsOpen() {
  return cameraStream !== null;
}


// ------------------------------------------------------------------------------------------
// Opening and closing the camera
// ------------------------------------------------------------------------------------------

async function openCamera() {
  stopFixing();
  cameraSession++;
  const session = cameraSession;
  setVisible('camera-screen', true);
  showCameraButtons([]);
  setVisible('camera-progress', false);
  setVisible('camera-choice', false);
  clearMarks();
  hideCrop();
  setText('camera-message', 'Starting the camera…');

  // "environment" is the camera on the back of a phone
  const wanted = { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: 'environment' } };
  if (chosenCamera !== '') wanted.deviceId = { exact: chosenCamera };

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: wanted });
  } catch (error) {
    if (session !== cameraSession) return;
    closeCamera();
    if (error.name === 'NotAllowedError') showToast("Allow the camera for this app in this device's settings to map your lights.");
    else showToast("The camera couldn't be started.");
    return;
  }
  if (session !== cameraSession) {        // you tapped Cancel while it was starting
    stream.getTracks()[0].stop();
    return;
  }

  cameraStream = stream;
  video.srcObject = stream;
  await video.play().catch(function () {});
  device.keepAwake(true);

  changeSetting('lvl', 255);
  listCameras();
  showPhotoStep();
}

// The ESP32 goes back to its normal pattern after 15 seconds of silence, so repeat the request every 5 seconds
function keepLightsAt(what) {
  clearInterval(keepLitTimer);
  changeSetting('one', what);
  keepLitTimer = setInterval(function () { changeSetting('one', what); }, 5000);
}

// Shows only the buttons in this list
function showCameraButtons(ids) {
  for (const button of byId('camera-buttons').children) {
    button.hidden = !ids.includes(button.id);
  }
}


// ---------- Step 1: a photo of the banner ----------

function showPhotoStep() {
  hideCrop();
  keepLightsAt(ALL_DARK);
  setText('camera-message', 'Step 1 of 3: the photo. The LEDs are off. Fit the whole banner in the picture.');
  showCameraButtons(['camera-cancel', 'camera-skip', 'camera-photo']);
}

let photoPicture = null;                  // the photo in the format of takePicture(), to compare others with

function takeBannerPhoto() {
  photoPicture = takePicture();
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  showCropStep(canvas);
}


// ---------- Step 2: cropping ----------

function showCropStep(photo) {
  showCrop(photo);
  setText('camera-message', 'Step 2 of 3: the crop. Drag the four corners to the area that the lights should fill.');
  showCameraButtons(['camera-retake', 'camera-crop-done']);
  setVisible('camera-choice', false);
}


// ---------- Step 3: the lights ----------

// problem is a message if a try just failed. Otherwise leave it out.
function showLightsStep(problem) {
  hideCrop();
  clearMarks();
  setVisible('camera-progress', false);
  keepLightsAt(ALL_LIT);
  setText('camera-message', problem || 'Step 3 of 3: the lights. Point the camera at the banner as in your photo and hold it steady. Or place the lights by hand, which needs no camera.');
  if (cropPhoto !== null) showCameraButtons(['camera-cancel', 'camera-by-hand', 'camera-start']);
  else showCameraButtons(['camera-cancel', 'camera-start']);         // without a photo, there is nothing to place them on
  setVisible('camera-choice', false);
}

function skipPhoto() {
  forgetCrop();
  photoPicture = null;
  showLightsStep();
}

// Makes a map without any positions. In the editor, you tap where each pixel's light appears.
function placeByHand() {
  const banner = finishCrop();
  const pixelCount = Number(settings.cnt);
  map = {
    pixelCount: pixelCount,
    points: new Array(pixelCount).fill(null),
    shape: banner ? banner.shape : video.videoHeight / video.videoWidth,
    photo: banner ? banner.photo : ''
  };
  closeCamera();
  layoutChanged();
  updatePictureTab();
  startFixing();
}

function closeCamera() {
  cameraSession++;                        // this also stops a mapping that is still running
  clearInterval(keepLitTimer);
  hideCrop();
  setVisible('camera-screen', false);
  device.keepAwake(false);
  if (cameraStream === null) return;

  const track = cameraStream.getVideoTracks()[0];
  cameraStream = null;
  video.srcObject = null;
  unlockCamera(track).then(function () { track.stop(); });
  if (connected) changeSetting('one', MAPPING_OFF);
}

// PCs often have several cameras. Offer a choice if there is more than one.
async function listCameras() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  if (cameraStream === null) return;
  const inUse = cameraStream.getVideoTracks()[0].getSettings().deviceId;
  const choice = byId('camera-choice');
  choice.textContent = '';
  for (const found of devices) {
    if (found.kind !== 'videoinput' || found.deviceId === '') continue;
    const label = found.label || 'Camera ' + (choice.length + 1);
    choice.add(new Option(label, found.deviceId));
  }
  choice.value = inUse;
  setVisible('camera-choice', choice.length > 1);
}

byId('camera-choice').onchange = function () {
  chosenCamera = byId('camera-choice').value;
  closeCamera();
  openCamera();
};


// ------------------------------------------------------------------------------------------
// Locking the camera
// Cameras constantly adjust themselves. When most of the scene is dark, they make the picture brighter,
// and then our pictures could no longer be compared. Not every device allows us to stop that.
// ------------------------------------------------------------------------------------------

async function lockCamera() {
  const track = cameraStream.getVideoTracks()[0];
  if (!track.getCapabilities) return;
  const possible = track.getCapabilities();
  const current = track.getSettings();

  // For each automatic feature: its name, and the values to hold on to
  const features = [
    { mode: 'exposureMode', values: ['exposureTime', 'iso'] },
    { mode: 'focusMode', values: ['focusDistance'] },
    { mode: 'whiteBalanceMode', values: ['colorTemperature'] }
  ];
  for (const feature of features) {
    const canLock = possible[feature.mode] && possible[feature.mode].includes('manual');
    if (!canLock) continue;
    const request = {};
    request[feature.mode] = 'manual';
    for (const name of feature.values) {
      if (current[name]) request[name] = current[name];
    }
    try {
      await track.applyConstraints({ advanced: [request] });
      lockedCameraSettings.push(feature.mode);
    } catch (error) {
      // This one cannot be locked after all. Mapping usually works anyway.
    }
  }
}

// Some webcams remember a locked setting, even for other programs. So switch back to automatic.
async function unlockCamera(track) {
  const modes = lockedCameraSettings;
  lockedCameraSettings = [];
  for (const mode of modes) {
    const request = {};
    request[mode] = 'continuous';
    const change = track.applyConstraints({ advanced: [request] }).catch(function () {});
    await Promise.race([change, sleep(500)]);                        // wait, but no longer than half a second
  }
}


// ------------------------------------------------------------------------------------------
// Taking pictures
// ------------------------------------------------------------------------------------------

const pictureCanvas = document.createElement('canvas');              // a sheet to draw on that is never shown
const picturePen = pictureCanvas.getContext('2d', { willReadFrequently: true });

// Waits until the camera delivers its next picture
function nextVideoFrame() {
  return new Promise(function (finished) {
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(finished);
    setTimeout(finished, 250);                                       // in case the camera is stuck
  });
}

// Returns the brightness (0 to 255) of every point, about 640 points wide.
// The points are in one long list: first the top row from left to right, then the next row, and so on.
function takePicture() {
  const width = Math.min(640, video.videoWidth);
  const height = Math.round(width * video.videoHeight / video.videoWidth);
  if (pictureCanvas.width !== width || pictureCanvas.height !== height) {
    pictureCanvas.width = width;
    pictureCanvas.height = height;
  }
  picturePen.drawImage(video, 0, 0, width, height);

  // The data has 4 numbers per point: red, green, blue and transparency
  const data = picturePen.getImageData(0, 0, width, height).data;
  const brightness = new Uint8Array(width * height);
  for (let i = 0; i < brightness.length; i++) {
    const red = data[i * 4];
    const green = data[i * 4 + 1];
    const blue = data[i * 4 + 2];
    brightness[i] = (red + 2 * green + blue) / 4;                    // green matters most for how bright it looks
  }
  return { width: width, height: height, brightness: brightness };
}

// For each point, the brightest of itself and its 8 neighbors.
// Even after correcting for movement, the edges of things can be off by one point. If we subtract
// this instead of the picture itself, such edges disappear.
function spreadBrightness(picture) {
  const width = picture.width;
  const height = picture.height;
  const source = picture.brightness;
  const sideways = new Uint8Array(source.length);                    // first left and right...
  for (let i = 1; i < source.length - 1; i++) sideways[i] = Math.max(source[i - 1], source[i], source[i + 1]);
  const result = new Uint8Array(source.length);                      // ...then above and below
  for (let i = width; i < source.length - width; i++) {
    result[i] = Math.max(sideways[i - width], sideways[i], sideways[i + width]);
  }
  return result;
}

// Shows what became brighter since the dark picture. Camera pictures are noisy, especially in the dark, so
// each point is averaged with its 8 neighbors. That smooths out random specks but keeps real spots of light.
function subtractPictures(picture, darkPicture) {
  const width = picture.width;
  const height = picture.height;

  if (height !== darkPicture.height) throw new MappingProblem('The camera turned. Hold it the same way all the time.');

  const shift = findShift(picture, darkPicture);                     // did your hand move?
  if (!darkPicture.spread) darkPicture.spread = spreadBrightness(darkPicture);   // only calculate this once
  const gain = new Int16Array(width * height);
  for (let y = Math.max(1, -shift.y); y < Math.min(height - 1, height - shift.y); y++) {
    for (let x = Math.max(1, -shift.x); x < Math.min(width - 1, width - shift.x); x++) {
      const i = y * width + x;
      const now = picture.brightness[i + shift.y * width + shift.x];
      gain[i] = Math.max(0, now - darkPicture.spread[i]);
    }
  }

  const smooth = new Int16Array(width * height);
  let peak = 0;                                                      // the brightest point
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const above = gain[i - width - 1] + gain[i - width] + gain[i - width + 1];
      const same  = gain[i - 1]         + gain[i]         + gain[i + 1];
      const below = gain[i + width - 1] + gain[i + width] + gain[i + width + 1];
      smooth[i] = (above + same + below) / 9;
      if (smooth[i] > peak) peak = smooth[i];
    }
  }
  return { width: width, height: height, light: smooth, peak: peak, shift: shift };
}


// ------------------------------------------------------------------------------------------
// Finding the middle of the light
// ------------------------------------------------------------------------------------------

// Makes a list of all points that are bright enough
function findBrightPoints(difference, threshold) {
  const points = [];
  for (let y = 0; y < difference.height; y++) {
    for (let x = 0; x < difference.width; x++) {
      const light = difference.light[y * difference.width + x];
      if (light > threshold) points.push({ x: x, y: y, light: light, distance: 0 });
    }
  }
  return points;
}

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

// Returns where the light is, or null if there is none
function locateLight(difference, faintest) {
  if (difference.peak < faintest) return null;
  const threshold = Math.max(faintest * 0.7, difference.peak * 0.35);          // ignores the soft glow around it
  const points = findBrightPoints(difference, threshold);
  if (points.length === 0) return null;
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
    const typicalDistance = pointAtHalfTheLight(points, total).distance;
    const limit = Math.max(6, typicalDistance * 2.5);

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

  // + 0.5 because the middle of the first point is half a point from the edge
  return {
    x: (centerX + 0.5) / difference.width,
    y: (centerY + 0.5) / difference.width,
    radius: radius / difference.width,
    tightness: lightInside / total,
    peak: difference.peak
  };
}


// ------------------------------------------------------------------------------------------
// Mapping all pixels
// ------------------------------------------------------------------------------------------

// The same numbers as in Patterns.h
const MAPPING_OFF = -3;
const ALL_LIT = -2;
const ALL_DARK = -1;

// An error with a message that is meant for you, rather than a mistake in the program
class MappingProblem extends Error {}

// Mapping takes a while, and you can cancel it at any moment. We check for that all the time.
function checkNotCancelled(session) {
  if (session !== cameraSession || !connected) throw new MappingProblem('');
}

// Lights one pixel, or ALL_LIT or ALL_DARK, and waits until that is visible in the camera picture
async function lightAndWait(pixel, milliseconds, session) {
  let ok = false;
  for (let attempt = 0; attempt < 3 && !ok; attempt++) {
    checkNotCancelled(session);
    ok = await sendAndWait('command', 'one=' + pixel);
  }
  checkNotCancelled(session);
  if (!ok) throw new MappingProblem('The controller stopped answering. Move closer and try again.');
  await sleep(milliseconds);
  await nextVideoFrame();
  checkNotCancelled(session);
}

// Measures how long it takes until a change of the lights shows up in the camera picture
async function measureDelay(darkPicture, faintest, session) {
  const start = performance.now();
  await lightAndWait(ALL_LIT, 0, session);
  while (performance.now() - start < 3000) {
    const difference = subtractPictures(takePicture(), darkPicture);
    if (difference.peak >= faintest) return performance.now() - start;
    await nextVideoFrame();
    checkNotCancelled(session);
  }
  throw new MappingProblem("The camera can't see the lights change. Move closer or dim the room and try again, or place them by hand.");
}

// A light that is too bright turns into a big white blob. This dims the pixels until that no longer happens.
async function findGoodBrightness(pixelCount, darkPicture, faintest, waitTime, session) {
  let brightness = 255;
  const samples = [Math.floor(pixelCount / 2), Math.floor(pixelCount / 4)];
  for (const pixel of samples) {
    while (brightness >= 40) {
      await lightAndWait(pixel, waitTime, session);
      const picture = takePicture();
      const difference = subtractPictures(picture, darkPicture);
      if (difference.peak < faintest) break;                         // this pixel cannot be seen at all

      // Which part of the spot is as bright as the camera can show?
      let bright = 0;
      let tooBright = 0;
      for (let i = 0; i < difference.light.length; i++) {
        if (difference.light[i] <= Math.max(faintest, difference.peak * 0.35)) continue;
        bright++;
        if (picture.brightness[i + difference.shift.y * picture.width + difference.shift.x] > 250) tooBright++;
      }
      if (tooBright < bright * 0.3) break;                           // good enough
      brightness = Math.round(brightness * 0.7);
      await sendAndWait('command', 'lvl=' + brightness);
    }
  }
}

// How far has the camera moved since you took the photo of the banner?
function shiftSincePhoto(picture) {
  if (photoPicture === null || photoPicture.height !== picture.height) return NO_SHIFT;
  return findShift(picture, photoPicture);
}

// Looks for each pixel in the list "pixels", and writes what it finds into "points"
async function findPixels(pixels, points, faintest, waitTime, session) {
  // Your hand moves and the light in the room can change, so take fresh dark pictures all the time.
  // With many pixels that would take too long, so then we do it less often.
  const darkEvery = (points.length <= 150) ? 1 : 8;
  let darkPicture = null;
  let photoShift = NO_SHIFT;
  for (let i = 0; i < pixels.length; i++) {
    if (i % darkEvery === 0) {
      await lightAndWait(ALL_DARK, waitTime, session);
      darkPicture = takePicture();
      photoShift = shiftSincePhoto(darkPicture);
    }

    const pixel = pixels[i];
    await lightAndWait(pixel, waitTime, session);
    const picture = takePicture();
    const point = locateLight(subtractPictures(picture, darkPicture), faintest);
    if (point !== null) {
      point.x -= photoShift.x / picture.width;                       // where it would be in the photo
      point.y -= photoShift.y / picture.width;
      points[pixel] = point;
      markPoint(point, picture.width, picture.height);
    }
    byId('camera-progress').value = (i + 1) / pixels.length;
    setText('camera-message', 'Looking for light ' + (pixel + 1) + ' of ' + points.length + '. Hold steady.');
  }
}

// A flicker somewhere in the room can look like a pixel, but is usually much fainter than the real ones
function removeFaintPoints(points) {
  const found = points.filter(function (point) { return point !== null; });
  if (found.length === 0) return;
  const typicalPeak = median(found.map(function (point) { return point.peak; }));
  for (let i = 0; i < points.length; i++) {
    if (points[i] !== null && points[i].peak < typicalPeak * 0.35) points[i] = null;
  }
}

// Returns the numbers of all pixels that have not been found
function listMissing(points) {
  const missing = [];
  for (let i = 0; i < points.length; i++) {
    if (points[i] === null) missing.push(i);
  }
  return missing;
}

// Moves the points from the camera picture to the cropped banner. A light outside of the crop does not count.
function movePointsToBanner(points, height) {
  for (let i = 0; i < points.length; i++) {
    if (points[i] !== null) points[i] = cameraToBanner(points[i], height);
  }
}

// Without a photo there is no crop. Then we use the smallest rectangle around all lights.
function cropAroundPoints(points) {
  const found = points.filter(function (point) { return point !== null; });
  const allX = found.map(function (point) { return point.x; });
  const allY = found.map(function (point) { return point.y; });
  const margin = 0.03;
  const left = Math.min(...allX) - margin;
  const top = Math.min(...allY) - margin;
  const width = Math.max(...allX) + margin - left;
  const height = Math.max(...allY) + margin - top;
  for (const point of found) {
    point.x = (point.x - left) / width;
    point.y = (point.y - top) / width;
    point.radius = point.radius / width;
  }
  return height / width;                  // the shape
}

async function mapAllPixels(session) {
  const pixelCount = Number(settings.cnt);

  // Everything on: let the camera adjust, and then lock it
  setText('camera-message', 'Adjusting the camera. Hold steady.');
  await lightAndWait(ALL_LIT, 1200, session);
  await lockCamera();
  await sleep(300);

  // Compare several dark pictures. Any difference is noise or movement, so real light must be stronger than that.
  await lightAndWait(ALL_DARK, 900, session);
  const darkPicture = takePicture();
  let noise = 0;
  for (let i = 0; i < 4; i++) {
    await sleep(120);
    await nextVideoFrame();
    noise = Math.max(noise, subtractPictures(takePicture(), darkPicture).peak);
  }
  const faintest = Math.max(12, noise * 1.7);

  const delay = await measureDelay(darkPicture, faintest, session);
  const waitTime = Math.min(700, delay + 70);
  await findGoodBrightness(pixelCount, darkPicture, faintest, waitTime, session);

  // Now the real work
  const points = new Array(pixelCount).fill(null);
  await findPixels([...points.keys()], points, faintest, waitTime, session);   // keys() gives 0, 1, 2, 3...
  removeFaintPoints(points);

  // Look again for the missing ones, more slowly and at full brightness
  const missing = listMissing(points);
  if (missing.length > 0 && missing.length < pixelCount) {
    await sendAndWait('command', 'lvl=255');
    await findPixels(missing, points, faintest, Math.min(1000, waitTime * 1.6), session);
    removeFaintPoints(points);
  }

  // The points are positions in the camera picture. We want positions on the banner.
  const banner = finishCrop();
  if (banner !== null) movePointsToBanner(points, darkPicture.height / darkPicture.width);

  const foundCount = pixelCount - listMissing(points).length;
  if (foundCount === 0 || (banner === null && foundCount < 2)) {
    throw new MappingProblem('No lights were found in the area. Move closer or dim the room and try again, or place them by hand.');
  }
  if (banner === null) {
    return { pixelCount: pixelCount, points: points, shape: cropAroundPoints(points), photo: '' };
  }
  return { pixelCount: pixelCount, points: points, shape: banner.shape, photo: banner.photo };
}

async function startMapping() {
  const session = cameraSession;
  clearInterval(keepLitTimer);
  showCameraButtons(['camera-cancel']);
  setVisible('camera-progress', true);
  byId('camera-progress').value = 0;

  try {
    map = await mapAllPixels(session);
  } catch (error) {
    if (session !== cameraSession) return;                           // you cancelled it, so there is nothing to say
    // Stay here, so that you can try again without a new photo
    let message = 'Something went wrong. Try again, or place the lights by hand.';
    if (error instanceof MappingProblem) message = error.message;
    else console.error(error);
    if (cameraStream !== null) await unlockCamera(cameraStream.getVideoTracks()[0]);
    if (session !== cameraSession) return;
    changeSetting('lvl', 255);
    showLightsStep(message);
    return;
  }

  closeCamera();
  layoutChanged();
  mapWasChanged();
  updatePictureTab();
  const missingCount = listMissing(map.points).length;
  startFixing();                          // show the result, so that you can check and correct it
  if (missingCount === 0) showToast('Found all ' + map.pixelCount + ' lights. Check them, then tap Done.');
  else showToast('Found ' + (map.pixelCount - missingCount) + ' of ' + map.pixelCount + ' lights. Tap where you see the others.');
}


// ------------------------------------------------------------------------------------------
// Circles on top of the camera picture
// ------------------------------------------------------------------------------------------

const GOOD_COLOR = '#4dff9a';             // green: the light was in one clear group
const UNSURE_COLOR = '#ffc233';           // yellow: it was spread out, so better check this one

function pointColor(point) {
  if (point.tightness > 0.6) return GOOD_COLOR;
  return UNSURE_COLOR;
}

function clearMarks() {
  const canvas = byId('camera-marks');
  canvas.width = canvas.width;            // setting the size wipes a canvas clean
}

function markPoint(point, width, height) {
  const canvas = byId('camera-marks');
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const pen = canvas.getContext('2d');
  drawCircle(pen, point.x * width, point.y * width, Math.max(4, point.radius * width), 2, pointColor(point));
}

function drawCircle(pen, x, y, radius, lineWidth, color) {
  pen.lineWidth = lineWidth;
  pen.strokeStyle = color;
  pen.beginPath();
  pen.arc(x, y, radius, 0, 2 * Math.PI);
  pen.stroke();
}

byId('open-camera').onclick = openCamera;
byId('map-again').onclick = openCamera;
byId('camera-cancel').onclick = closeCamera;
byId('camera-photo').onclick = takeBannerPhoto;
byId('camera-skip').onclick = skipPhoto;
byId('camera-retake').onclick = showPhotoStep;
byId('camera-crop-done').onclick = function () {
  turnTallCrop();
  showLightsStep();
};
byId('camera-by-hand').onclick = placeByHand;
byId('camera-start').onclick = startMapping;

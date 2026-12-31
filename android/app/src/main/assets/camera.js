'use strict';
/*
  CAMERA.JS
  Opens the camera, and takes pictures that a program can work with. find-lights.js uses them to find the lights.
*/

const video = byId('camera-video');
let cameraStream = null;                  // the live picture, or null when the camera is off
let cameraSession = 0;                    // goes up each time the camera opens or closes, so we notice if you cancel
let chosenCamera = '';
let lockedCameraSettings = [];

function cameraIsOpen() {
  return cameraStream !== null;
}


// ---------- Opening and closing ----------

async function openCamera() {
  cameraSession++;
  const session = cameraSession;
  setVisible('camera-screen', true);
  setVisible('camera-start', false);
  setVisible('camera-progress', false);
  setVisible('camera-choice', false);
  clearMarks();
  setText('camera-message', 'Starting the camera…');

  // "environment" is the camera on the back of a phone
  const wanted = { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: { ideal: 'environment' } };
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
  listCameras();
  showCameraReady('');                    // see find-lights.js
}

function closeCamera() {
  cameraSession++;                        // this also stops a search that is still running
  setVisible('camera-screen', false);
  if (cameraStream === null) return;
  device.keepAwake(false);
  stopTestLights();

  const track = cameraStream.getVideoTracks()[0];
  cameraStream = null;
  video.srcObject = null;
  unlockCamera(track).then(function () { track.stop(); });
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
const LARGEST_PICTURE_SIDE = 1280;

// Waits until the camera delivers its next picture
function nextVideoFrame() {
  return new Promise(function (finished) {
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(finished);
    setTimeout(finished, 250);                                       // in case the camera is stuck
  });
}

// Returns how much red, green and blue there is at every point (0 to 255), and the brightness.
// The points are in one long list: first the top row from left to right, then the next row, and so on.
function takePicture() {
  const scale = Math.min(1, LARGEST_PICTURE_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const width = Math.round(video.videoWidth * scale);
  const height = Math.round(video.videoHeight * scale);
  if (pictureCanvas.width !== width || pictureCanvas.height !== height) {
    pictureCanvas.width = width;
    pictureCanvas.height = height;
  }
  picturePen.drawImage(video, 0, 0, width, height);

  // The data has 4 numbers per point: red, green, blue and transparency
  const data = picturePen.getImageData(0, 0, width, height).data;
  const count = width * height;
  const picture = {
    width: width, height: height,
    red: new Uint8Array(count), green: new Uint8Array(count), blue: new Uint8Array(count), brightness: new Uint8Array(count)
  };
  for (let i = 0; i < count; i++) {
    picture.red[i] = data[i * 4];
    picture.green[i] = data[i * 4 + 1];
    picture.blue[i] = data[i * 4 + 2];
    picture.brightness[i] = (data[i * 4] + 2 * data[i * 4 + 1] + data[i * 4 + 2]) / 4;         // green looks the brightest
  }
  return picture;
}


// ---------- Marks on top of the camera picture ----------

function clearMarks() {
  const canvas = byId('camera-marks');
  canvas.width = canvas.width;            // setting the size wipes a canvas clean
}

function markLights(points, width, height) {
  const canvas = byId('camera-marks');
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext('2d');
  for (const point of points) {
    if (point !== null) drawCircle(pen, point.x, point.y, Math.max(8, point.radius), 3, '#4dff9a');
  }
}

byId('camera-cancel').onclick = closeCamera;

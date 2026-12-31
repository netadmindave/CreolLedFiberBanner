'use strict';
/*
  UPDATES.JS
  Installs new versions from https://github.com/netadmindave/CreolLedFiberBanner

  Every release on GitHub has a small file called update.json. It says which version it is, and it
  lists the files. We compare its number with the version of the controller and of this app.

  The firmware file is signed, and the ESP32 checks the signature itself (see FirmwareUpdate.h). So even if
  someone gave us a fake file, it would not be installed.
*/

let latestRelease = null;                 // what update.json says
let updatingFirmware = false;
let expectedBuild = 0;                    // the version we just installed, so we can check if it started

const APP_BUILD = device.appBuild();


// ---------- Downloading ----------

const downloadWaiters = {};
let lastDownloadNumber = 0;

// Returns the file as base64 text, or an empty text if it did not work
function download(path) {
  lastDownloadNumber++;
  const number = lastDownloadNumber;
  return new Promise(function (finished) {
    downloadWaiters[number] = finished;
    device.fetch(number, path);
  });
}

// The app around us calls this when a download is done
function downloadFinished(number, base64) {
  downloadWaiters[number](base64);
  delete downloadWaiters[number];
}


// ---------- Showing versions and buttons ----------

function describeBuild(build) {
  if (build === 0) return 'a version compiled by hand';
  return 'build ' + build;
}

function controllerCanBeUpdated() {
  if (latestRelease === null || !controller.canUpdate) return false;
  const hasFile = (latestRelease.firmware[controller.chip] !== undefined);
  return hasFile && controller.build < latestRelease.build;
}

function appCanBeUpdated() {
  if (latestRelease === null || APP_BUILD === 0) return false;
  return APP_BUILD < latestRelease.build;
}

function showVersions() {
  setVisible('update-needed', needsUpdate());
  setVisible('strip-settings', !needsUpdate());
  setVisible('backup-box', !needsUpdate());
  setText('version-info',
    'This app is ' + describeBuild(APP_BUILD) + '. ' +
    'The controller has version ' + controller.version + ', ' + describeBuild(controller.build) +
    ', with ' + controller.flashMegabytes + ' MB of flash memory.');
  setVisible('update-controller', controllerCanBeUpdated() && !updatingFirmware);
  setVisible('update-app', appCanBeUpdated() && !updatingFirmware);
  setVisible('update-check', !updatingFirmware);
}

function showUpdateMessage(text) {
  setText('update-message', text);
}


// ---------- Checking ----------

async function checkForUpdates() {
  byId('update-check').disabled = true;
  showUpdateMessage('Checking…');
  const file = await download('latest/download/update.json');
  byId('update-check').disabled = false;

  if (file === '') {
    latestRelease = null;
    showUpdateMessage("Couldn't get the latest release. Check the internet connection and try again.");
    showVersions();
    return;
  }
  latestRelease = JSON.parse(atob(file));
  showVersions();
  showUpdateMessage(describeFindings());
}

function describeFindings() {
  if (!controller.canUpdate) {
    return 'Install the sketch once over USB, together with partitions.csv. After that, updates can come from here.';
  }
  if (latestRelease.firmware[controller.chip] === undefined) {
    return 'There is no ready-made firmware for the ' + controller.chip + '. Update it with Arduino IDE.';
  }
  if (!controllerCanBeUpdated() && !appCanBeUpdated()) return 'Everything is up to date.';

  let text = 'Build ' + latestRelease.build + ' is available.';
  if (controllerCanBeUpdated()) {
    if (connection.kind === 'wifi') text += ' The lights go dark for a minute or two.';
    else text += ' Over Bluetooth this can take several minutes. Wi-Fi is faster.';
  }
  return text;
}


// ---------- Installing new firmware ----------

async function updateController() {
  if (updatingFirmware || transferRunning) {
    showToast('Wait for the current transfer to finish.');
    return;
  }
  updatingFirmware = true;
  device.keepAwake(true);
  showVersions();

  await downloadAndInstall();

  updatingFirmware = false;
  device.keepAwake(false);
  setVisible('update-progress', false);
  showVersions();
}

async function downloadAndInstall() {
  const file = latestRelease.firmware[controller.chip];
  const build = latestRelease.build;

  showUpdateMessage('Downloading build ' + build + '…');
  const bytes = base64ToBytes(await download('download/build-' + build + '/' + file.file));
  if (bytes.length !== file.size) {
    showUpdateMessage("The download didn't finish. Try again.");
    return;
  }

  setVisible('update-progress', true);
  byId('update-progress').value = 0;
  const id = randomNumber(30000);
  const announcement = 'fwup=' + [id, bytes.length, file.sig].join(',');
  const result = await uploadFile(announcement, id, bytes, function (progress) {
    byId('update-progress').value = progress;
    showUpdateMessage('Updating the controller, ' + Math.floor(progress * 100) + '%. Keep it powered and stay close.');
  });

  if (result === 'ok') {
    expectedBuild = build;
    showUpdateMessage('Installed. The controller is restarting…');
  } else {
    showUpdateMessage('The update was not installed, so the controller keeps its current version. Try again.');
  }
}

// connect.js calls this each time we get connected. After an update, we want to know if it worked.
function checkUpdateResult() {
  if (expectedBuild !== 0) {
    let text = 'The controller is now on build ' + expectedBuild + '.';
    if (controller.build !== expectedBuild) {
      text = 'The controller went back to ' + describeBuild(controller.build) + ', because the update did not start properly.';
    }
    showUpdateMessage(text);
    showToast(text);
    expectedBuild = 0;
  }
  showVersions();
}


// ---------- Buttons ----------

byId('update-check').onclick = checkForUpdates;
byId('update-controller').onclick = updateController;
byId('update-app').onclick = function () {
  let file = latestRelease.android;
  if (device.platform === 'windows') file = latestRelease.windows;
  device.openRelease('download/build-' + latestRelease.build + '/' + file);
};

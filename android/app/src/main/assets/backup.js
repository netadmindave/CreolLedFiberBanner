'use strict';
/*
  BACKUP.JS
  Saves everything in one file: the photo, the map, your areas and sequences, and the settings.
  You can use it if an ESP32 breaks, or to make a second banner that is just the same.
*/

const BACKUP_SETTINGS = ['cnt', 'pin', 'ord', 'bri', 'sup', 'cal', 'crr', 'crg', 'crb'];

function saveBackup() {
  const backup = { type: 'CREOL LED Fiber Banner backup', version: 1, name: controller.name, settings: {} };
  for (const name of BACKUP_SETTINGS) backup.settings[name] = settings[name];
  for (const name in FILES) backup[name] = FILES[name].text;
  const day = new Date().toISOString().slice(0, 10);                 // for example 2026-12-31
  device.saveFile('FiberBanner-backup-' + day + '.json', JSON.stringify(backup));
}

async function restoreBackup(text) {
  let backup = null;
  try {
    backup = JSON.parse(text);
  } catch (error) {
    // not even JSON, so it cannot be one of ours
  }
  if (backup === null || backup.type !== 'CREOL LED Fiber Banner backup') {
    showToast("That file isn't a backup of a fiber banner.");
    return;
  }
  const answer = await ask('Restore this backup?', 'It replaces the photo, map, areas, sequences and settings on ' + controller.name + '.',
    [{ text: 'Cancel', value: 'no' }, { text: 'Restore', value: 'yes', main: true }]);
  if (answer !== 'yes') return;

  for (const name of BACKUP_SETTINGS) {
    if (backup.settings[name] !== undefined) changeSetting(name, backup.settings[name]);
  }
  for (const name of ['map', 'show', 'photo']) {
    FILES[name].number = Number(settings[FILES[name].numberName]);   // we know that we replace the current version
    if (!backup[name]) {
      await removeFile(name);
      continue;
    }
    FILES[name].changed(backup[name]);
    if (!await saveFile(name, backup[name])) return;
  }
  updateScreen();
  showToast('The backup is restored.');
}

byId('backup-save').onclick = saveBackup;
byId('backup-file').onchange = async function () {
  const file = byId('backup-file').files[0];
  byId('backup-file').value = '';
  if (file) restoreBackup(await file.text());
};

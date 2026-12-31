'use strict';
/*
  LIGHTS.JS
  Tab 1: what the banner shows. Choose a sequence, or go on to change one (see sequence-editor.js).
*/

function buildLightsTab() {
  if (isEditingSequence()) return;
  setVisible('sequence-list-box', true);
  setVisible('sequence-editor', false);
}

function updateLightsTab() {
  if (settings.on === undefined) return;                             // nothing has arrived yet
  setChecked('lights-switch', settings.on === '1');
  updateSlider('brightness', settings.bri);
  setText('brightness-value', Math.round(settings.bri / 255 * 100) + '%');
  setVisible('password-reminder', settings.dpw === '1');
  updatePowerLine();                      // see power.js
  if (isEditingSequence()) return;
  updateSequenceList();
  updateAreaButtons();
}

// The lists are only made again if something in them has changed. Otherwise a button could
// disappear under your finger, because news from the controller arrives all the time.
let listKey = '';

function updateSequenceList() {
  const key = JSON.stringify([show, settings.play]);
  if (key === listKey) return;
  listKey = key;

  const list = byId('sequence-list');
  list.textContent = '';
  for (const sequence of show.sequences) {
    const row = document.createElement('div');
    row.className = 'sequence-row';
    const isPlaying = (sequence === playingSequence());

    const play = document.createElement('button');
    play.className = 'grow';
    play.textContent = sequence.name;
    setPressed(play, isPlaying);
    const strip = document.createElement('i');
    const part = sequence.parts[sequence.parts.length - 1] || newPart([BACKGROUND]);
    strip.style.background = effectPicture(findEffect(part.effect), part.colors);
    play.prepend(strip);
    play.onclick = function () { playSequence(sequence.id); };

    const edit = document.createElement('button');
    edit.className = 'button small';
    edit.textContent = 'Edit';
    edit.setAttribute('aria-label', 'Edit ' + sequence.name);
    edit.onclick = function () { openSequenceEditor(sequence.id); };
    row.append(play, edit);
    list.append(row);
  }
  areaButtonsKey = '';                    // the areas may have changed too
}

function playSequence(id) {
  changeSetting('on', 1);
  changeSetting('play', id);
}

let areaButtonsKey = '';

function updateAreaButtons() {
  const key = JSON.stringify(show.areas);
  if (key === areaButtonsKey) return;
  areaButtonsKey = key;
  const box = byId('area-buttons');
  box.textContent = '';
  for (const area of show.areas) {
    const button = document.createElement('button');
    button.textContent = area.name + ' (' + area.pixels.length + ')';
    button.onclick = function () { openAreaEditor(area.id); };
    box.append(button);
  }
}


// ---------- What happens when you touch the controls ----------

whileSliding('brightness', function () { changeSetting('bri', byId('brightness').value); });

byId('lights-switch').onclick = function () { changeSetting('on', settings.on === '1' ? 0 : 1); };
byId('new-sequence').onclick = function () { openSequenceEditor(0); };
byId('password-reminder-go').onclick = function () {
  openTab('setup-tab');
  byId('new-password').scrollIntoView({ block: 'center' });
};

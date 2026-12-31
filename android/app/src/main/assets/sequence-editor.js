'use strict';
/*
  SEQUENCE-EDITOR.JS
  Changing a sequence: what each area does.

  Every change goes to the banner right away, as a DRAFT, so you can see it on the real thing. The saved sequence
  stays as it was until you tap Save. If you tap Cancel, or if the connection breaks, the old one comes back.
*/

let editedSequence = null;                // a copy of the sequence, or null if we are not editing
let editedAreaId = BACKGROUND;            // the area whose controls are on the screen
let chosenColorNumber = 0;                // which of its colors the color picker changes
let sequenceUndo = null;

function isEditingSequence() {
  return editedSequence !== null;
}


// ---------- Starting and stopping ----------

// id is the number of a sequence, or 0 for a new one
function openSequenceEditor(id) {
  if (id === 0) {
    editedSequence = { id: freeId(show.sequences), name: freeName(show.sequences, 'Sequence'), parts: [newPart([BACKGROUND])] };
  } else {
    editedSequence = JSON.parse(JSON.stringify(findSequence(id)));
    if (!partForArea(editedSequence.parts, BACKGROUND)) editedSequence.parts.push(newPart([BACKGROUND]));
  }
  editedAreaId = show.areas.length > 0 ? show.areas[0].id : BACKGROUND;
  chosenColorNumber = 0;
  sequenceUndo = new UndoList('sequence-undo');
  byId('sequence-name').value = editedSequence.name;
  setVisible('sequence-delete', id !== 0 && show.sequences.length > 1);
  setVisible('sequence-copy', id !== 0);
  setVisible('sequence-list-box', false);
  setVisible('sequence-editor', true);
  window.scrollTo(0, 0);
  changeSetting('on', 1);
  showDraft(editedSequence.parts);
  updateSequenceEditor();
}

function leaveSequenceEditor() {
  if (!isEditingSequence()) return;
  editedSequence = null;
  stopDraft();
  setVisible('sequence-list-box', true);
  setVisible('sequence-editor', false);
  listKey = '';
  window.scrollTo(0, 0);
  updateLightsTab();
}

async function saveSequence() {
  editedSequence.name = byId('sequence-name').value.trim() || editedSequence.name;
  const position = show.sequences.findIndex(function (sequence) { return sequence.id === editedSequence.id; });
  if (position >= 0) show.sequences[position] = editedSequence;
  else show.sequences.push(editedSequence);

  const id = editedSequence.id;
  byId('sequence-save').disabled = true;
  const saved = await saveShow();
  byId('sequence-save').disabled = false;
  if (!saved || !isEditingSequence()) return;
  changeSetting('play', id);              // first choose it, so that the banner does not jump back to the old one
  leaveSequenceEditor();
}

function copySequence() {
  editedSequence.id = freeId(show.sequences);
  editedSequence.name = freeName(show.sequences, byId('sequence-name').value.trim() || editedSequence.name);
  byId('sequence-name').value = editedSequence.name;
  setVisible('sequence-delete', false);
  setVisible('sequence-copy', false);
  showToast('This is a copy now. Change it and tap Save.');
}

async function deleteSequence() {
  const answer = await ask('Delete "' + editedSequence.name + '"?', '',
    [{ text: 'Keep it', value: 'no' }, { text: 'Delete', value: 'yes', main: true }]);
  if (answer !== 'yes') return;
  const id = editedSequence.id;
  show.sequences = show.sequences.filter(function (sequence) { return sequence.id !== id; });
  leaveSequenceEditor();
  saveShow();
}


// ---------- The draft on the banner ----------

let draftSent = [];                       // the parts as we sent them
let draftTimer = 0;

function showDraft(parts) {
  clearInterval(draftTimer);
  draftTimer = setInterval(function () { sendCommand('draft', parts.length); }, 5000);         // or the ESP32 thinks we are gone
  const texts = parts.map(writePart);
  sendCommand('draft', parts.length);
  for (let i = 0; i < texts.length; i++) {
    if (texts[i] !== draftSent[i]) sendCommand('p' + i, texts[i]);   // only send what has changed
  }
  draftSent = texts;
}

function stopDraft() {
  clearInterval(draftTimer);
  draftSent = [];
  if (connected) sendCommand('draft', 0);
}


// ---------- Changing something ----------

function editedPart() {
  return partForArea(editedSequence.parts, editedAreaId);
}

function rememberForUndo() {
  sequenceUndo.keep(editedSequence.parts);
}

// Call this after every change
function sequenceChanged() {
  showDraft(editedSequence.parts);
  updateSequenceEditor();
}

function chooseEffect(effect) {
  rememberForUndo();
  const part = editedPart();
  part.effect = effect.name;
  // Start with colors that suit the effect
  if (effect.uses === 'set' && part.set === 'own' && part.colors.length < 2) useColorSet(COLOR_SETS[0]);
  if (effect.uses === 'one' || effect.uses === 'two') {
    if (effect.name === 'beam' || effect.name === 'bounce') part.colors = ['FFFFFF', '505050'];
    else part.colors = [part.set === 'own' ? part.colors[0] : 'FFFFFF'];
    part.set = 'own';
  }
  chosenColorNumber = 0;
  sequenceChanged();
}

function useColorSet(set) {
  const part = editedPart();
  part.set = set.name;
  if (set.name !== 'own') part.colors = set.colors.slice();          // "your own" starts with the colors that you had
  chosenColorNumber = 0;
}

function changeColor(color) {
  const part = editedPart();
  part.colors[chosenColorNumber] = color;
  part.set = 'own';                       // it is no longer one of the ready-made sets
  sequenceChanged();
}

// Gives this area its own look, as a copy of the background's
function giveOwnLook() {
  rememberForUndo();
  const copy = JSON.parse(JSON.stringify(partForArea(editedSequence.parts, BACKGROUND)));
  copy.areas = [editedAreaId];
  editedSequence.parts.unshift(copy);
  sequenceChanged();
}

function lookLikeBackground() {
  rememberForUndo();
  editedSequence.parts = removeAreaFromParts(editedSequence.parts, editedAreaId);
  sequenceChanged();
}

// Several areas can share one look. A sweep then crosses all of them as one piece.
async function chooseSharedAreas() {
  const part = editedPart();
  const choices = [BACKGROUND].concat(show.areas.map(function (area) { return area.id; })).map(function (id) {
    return { text: areaName(id), value: id, checked: part.areas.includes(id), fixed: id === editedAreaId };
  });
  const chosen = await askForSeveral('Which areas share this look?', 'A sweep crosses them as one piece.', choices);
  if (chosen === null) return;
  rememberForUndo();
  for (const id of chosen) {
    if (!part.areas.includes(id)) removeFromOtherParts(part, id);
  }
  part.areas = chosen;
  editedSequence.parts = editedSequence.parts.filter(function (each) { return each.areas.length > 0; });
  if (!partForArea(editedSequence.parts, BACKGROUND)) editedSequence.parts.push({ ...newPart([BACKGROUND]), effect: 'dark' });
  sequenceChanged();
}

function removeFromOtherParts(part, areaId) {
  for (const other of editedSequence.parts) {
    if (other !== part) other.areas = other.areas.filter(function (id) { return id !== areaId; });
  }
}


// ---------- Showing the controls ----------

function buildSequenceEditor() {
  for (const effect of EFFECTS) {
    byId('effect-tiles').append(makeTile(effect.label, function () { chooseEffect(effect); }));
  }
  for (const set of COLOR_SETS) {
    byId('color-sets').append(makeTile(set.label, function () {
      rememberForUndo();
      useColorSet(set);
      sequenceChanged();
    }));
  }
  for (const direction of DIRECTIONS) {
    const button = document.createElement('button');
    button.textContent = direction.arrow;
    button.setAttribute('aria-label', 'Sweep ' + direction.name);
    button.onclick = function () {
      rememberForUndo();
      const part = editedPart();
      part.direction = (part.direction === direction.name) ? 'auto' : direction.name;          // tap again for automatic
      sequenceChanged();
    };
    byId('direction-buttons').append(button);
  }
}

function updateSequenceEditor() {
  if (editedAreaId !== BACKGROUND && !findArea(editedAreaId)) editedAreaId = BACKGROUND;
  updateEditedAreaButtons();

  // Does this area have a look of its own?
  const part = editedPart();
  const isOwn = part.areas.includes(editedAreaId);
  setVisible('like-background', !isOwn);
  setVisible('look-tools', isOwn);
  setVisible('look-remove', isOwn && editedAreaId !== BACKGROUND);
  setVisible('look-share', show.areas.length > 0);
  if (!isOwn) return;

  const effect = findEffect(part.effect);
  const effectTiles = byId('effect-tiles').children;
  for (let i = 0; i < EFFECTS.length; i++) {
    setPressed(effectTiles[i], EFFECTS[i] === effect);
    effectTiles[i].firstChild.style.background = effectPicture(EFFECTS[i], part.colors);
  }

  setVisible('color-set-box', effect.uses === 'set');
  const setTiles = byId('color-sets').children;
  for (let i = 0; i < COLOR_SETS.length; i++) {
    setPressed(setTiles[i], COLOR_SETS[i].name === part.set);
    const colors = (COLOR_SETS[i].name === 'own' && part.set === 'own') ? part.colors : COLOR_SETS[i].colors;
    setTiles[i].firstChild.style.background = colorStripes(colors);
  }

  updateColorTools(part, effect);

  setVisible('size-box', effect.size !== undefined);
  setText('size-label', effect.size || '');
  setVisible('speed-box', effect.name !== 'solid' && effect.name !== 'dark');
  setVisible('direction-box', effect.sweeps === true);
  setVisible('part-brightness-box', effect.name !== 'dark');
  updateSlider('part-speed', part.speed);
  updateSlider('part-size', part.size);
  updateSlider('part-brightness', part.brightness);
  setText('part-speed-value', part.speed);
  setText('part-size-value', part.size);
  setText('part-brightness-value', part.brightness + '%');
  const arrows = byId('direction-buttons').children;
  for (let i = 0; i < DIRECTIONS.length; i++) setPressed(arrows[i], DIRECTIONS[i].name === part.direction);
}

// Equal blocks of all colors next to each other
function colorStripes(colors) {
  const width = 100 / colors.length;
  const stops = colors.map(function (color, i) { return `#${color} ${i * width}% ${(i + 1) * width}%`; });
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

function updateEditedAreaButtons() {
  const box = byId('edited-area-buttons');
  box.textContent = '';
  const ids = show.areas.map(function (area) { return area.id; }).concat(BACKGROUND);
  for (const id of ids) {
    const button = document.createElement('button');
    button.textContent = areaName(id);
    setPressed(button, id === editedAreaId);
    button.onclick = function () { chooseEditedArea(id); };
    box.append(button);
  }
  const others = editedPart().areas.filter(function (id) { return id !== editedAreaId; });
  const isOwn = editedPart().areas.includes(editedAreaId);
  setText('look-shared-with', isOwn && others.length > 0 ? 'Shares its look with ' + others.map(areaName).join(', ') + '.' : '');
}

function chooseEditedArea(id) {
  editedAreaId = id;
  chosenColorNumber = 0;
  updateSequenceEditor();
}

// The buttons for the separate colors, and the color picker
function updateColorTools(part, effect) {
  setVisible('color-tools', effect.uses !== 'none');
  let count = part.colors.length;
  if (effect.uses === 'one') count = 1;
  if (effect.uses === 'two') count = 2;
  while (part.colors.length < count) part.colors.push('505050');
  chosenColorNumber = Math.min(chosenColorNumber, count - 1);

  const box = byId('part-colors');
  box.textContent = '';
  for (let i = 0; i < count; i++) {
    const button = document.createElement('button');
    const dot = document.createElement('i');
    dot.style.background = '#' + part.colors[i];
    let label = String(i + 1);
    if (effect.uses === 'one') label = 'Color';
    if (effect.uses === 'two') label = ['Beam', 'Rest'][i];
    button.append(dot, label);
    setPressed(button, i === chosenColorNumber);
    button.onclick = function () {
      chosenColorNumber = i;
      updateSequenceEditor();
    };
    box.append(button);
  }
  const canChangeCount = (effect.uses === 'set');
  setVisible('color-count', canChangeCount);
  byId('color-add').disabled = (count >= 8);
  byId('color-remove').disabled = (count <= 1);
  showColorInPicker(part.colors[chosenColorNumber]);
}

// Rings around the lights of the area that you are changing
function outlineSelectedLights(pen, scale, smallest) {
  if (show.areas.length === 0) return;
  const areaOf = listAreaOfLights();
  const ids = editedPart().areas.includes(editedAreaId) ? editedPart().areas : [editedAreaId];
  for (let i = 0; i < map.pixelCount; i++) {
    const point = map.points[i];
    if (point === null || point.off || !ids.includes(areaOf[i])) continue;
    drawCircle(pen, point.x * scale, point.y * scale, Math.max(smallest, point.radius * scale) + 3, 2, '#fff');
  }
}


// ---------- Buttons and sliders ----------

buildSequenceEditor();
startColorPicker(changeColor);

for (const name of ['speed', 'size', 'brightness']) {
  const id = 'part-' + name;
  whileSliding(id, function () {
    editedPart()[name] = Number(byId(id).value);
    sequenceChanged();
  });
}
// Keep one copy for undo each time you START to move a slider or tap a color
for (const id of ['part-speed', 'part-size', 'part-brightness', 'hue', 'saturation', 'value', 'swatches']) {
  byId(id).addEventListener('pointerdown', rememberForUndo);
}

byId('color-add').onclick = function () {
  rememberForUndo();
  const part = editedPart();
  part.colors.push(part.colors[chosenColorNumber]);
  chosenColorNumber = part.colors.length - 1;
  part.set = 'own';
  sequenceChanged();
};
byId('color-remove').onclick = function () {
  rememberForUndo();
  const part = editedPart();
  part.colors.splice(chosenColorNumber, 1);                          // takes one item out of the list
  part.set = 'own';
  sequenceChanged();
};
byId('own-look').onclick = giveOwnLook;
byId('look-remove').onclick = lookLikeBackground;
byId('look-share').onclick = chooseSharedAreas;
byId('sequence-save').onclick = saveSequence;
byId('sequence-cancel').onclick = leaveSequenceEditor;
byId('sequence-copy').onclick = copySequence;
byId('sequence-delete').onclick = deleteSequence;
byId('sequence-undo').onclick = function () {
  const parts = sequenceUndo.goBack();
  if (parts !== null) editedSequence.parts = parts;
  sequenceChanged();
};

// Tap a light in the preview to choose its area
byId('lights-preview').onclick = function (event) {
  if (!isEditingSequence()) return;
  const box = byId('lights-preview').getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width;
  const y = (event.clientY - box.top) / box.width;
  let closest = -1;
  let closestDistance = 0.1;
  for (let i = 0; i < map.pixelCount; i++) {
    if (map.points[i] === null || map.points[i].off) continue;
    const distance = Math.hypot(map.points[i].x - x, map.points[i].y - y);
    if (distance < closestDistance) {
      closest = i;
      closestDistance = distance;
    }
  }
  if (closest >= 0) chooseEditedArea(listAreaOfLights()[closest]);
};

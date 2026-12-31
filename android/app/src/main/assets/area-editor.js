'use strict';
/*
  AREA-EDITOR.JS
  Choosing which lights belong to an area, in the full-screen editor (see editor.js).

    - tap a light to add it or to take it out
    - draw around a group to add all of them at once
    - only the selected lights are lit on the banner, so you can check it on the real thing

  A light can only be in one area. Adding it here takes it out of the other one.
*/

let editedArea = null;                    // a copy of the area. Nothing changes until you tap Save.
let areaUndo = null;
let lasso = [];                           // the line that you are drawing around a group

// id is the number of an area, or 0 for a new one
function openAreaEditor(id) {
  if (!map.points.some(function (point) { return point !== null; })) {
    showToast('First show the app where your lights are, on the Photo tab.');
    return;
  }
  if (id === 0 && show.areas.length >= MAX_AREAS) {
    showToast('You can have up to ' + MAX_AREAS + ' areas.');
    return;
  }
  if (id === 0) editedArea = { id: freeId(show.areas), name: freeName(show.areas, 'Area'), pixels: [] };
  else editedArea = JSON.parse(JSON.stringify(findArea(id)));
  lasso = [];
  areaUndo = new UndoList('area-undo');
  byId('area-name').value = editedArea.name;
  setVisible('area-delete', id !== 0);
  openEditor(AREA_TOOL, 'area-tools');
  selectionChanged();
}

function leaveAreaEditor() {
  if (editorTool !== AREA_TOOL) return;
  stopTestLights();
  closeEditor();
}

function selectionChanged() {
  const count = editedArea.pixels.length;
  setText('area-help', count === 0 ? 'Tap lights, or draw around a group.' : count + (count === 1 ? ' light' : ' lights') + ' selected');
  showTestLights(onlyThese(editedArea.pixels, WHITE), 200);
}

function saveArea() {
  editedArea.name = byId('area-name').value.trim() || editedArea.name;
  // Take the lights out of all other areas
  for (const area of show.areas) {
    area.pixels = area.pixels.filter(function (light) { return !editedArea.pixels.includes(light); });
  }
  const position = show.areas.findIndex(function (area) { return area.id === editedArea.id; });
  if (position >= 0) show.areas[position] = editedArea;
  else show.areas.push(editedArea);
  leaveAreaEditor();
  saveShow();
}

async function deleteArea() {
  const answer = await ask('Delete "' + editedArea.name + '"?', 'Its lights go back to the background, in every sequence.',
    [{ text: 'Keep it', value: 'no' }, { text: 'Delete', value: 'yes', main: true }]);
  if (answer !== 'yes') return;
  const id = editedArea.id;
  show.areas = show.areas.filter(function (area) { return area.id !== id; });
  for (const sequence of show.sequences) sequence.parts = removeAreaFromParts(sequence.parts, id);
  leaveAreaEditor();
  saveShow();
}

// Takes an area out of the parts. A part without any areas is not needed anymore.
function removeAreaFromParts(parts, areaId) {
  for (const part of parts) {
    part.areas = part.areas.filter(function (id) { return id !== areaId; });
  }
  return parts.filter(function (part) { return part.areas.length > 0; });
}


// ---------- Which lights are inside a line? ----------

// Imagine walking from the point to the right, all the way out, and count how often you cross
// the line. An odd number means that you started inside, an even number means outside.
function isInside(outline, x, y) {
  let inside = false;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];                     // the next corner. After the last comes the first.
    const lineCrossesOurHeight = (a.y > y) !== (b.y > y);
    if (!lineCrossesOurHeight) continue;
    const crossingX = a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x);
    if (crossingX > x) inside = !inside;
  }
  return inside;
}

function isSelectable(light) {
  return map.points[light] !== null && !map.points[light].off;
}

function toggleLight(light) {
  if (!isSelectable(light)) return;
  if (editedArea.pixels.includes(light)) {
    editedArea.pixels = editedArea.pixels.filter(function (other) { return other !== light; });
  } else {
    editedArea.pixels.push(light);
  }
}

function addLightsInside(outline) {
  for (let i = 0; i < map.pixelCount; i++) {
    if (!isSelectable(i) || editedArea.pixels.includes(i)) continue;
    if (isInside(outline, map.points[i].x, map.points[i].y)) editedArea.pixels.push(i);
  }
}

const AREA_TOOL = {
  touchStart: function (x, y) {
    lasso = [{ x: x, y: y }];
  },

  touchMove: function (x, y) {
    if (lasso.length === 0) return;
    // Only keep a point if it is a little away from the last one, or we would collect thousands
    const last = lasso[lasso.length - 1];
    if (Math.hypot(x - last.x, y - last.y) > screenToBanner(7)) lasso.push({ x: x, y: y });
  },

  touchEnd: function () {
    if (lasso.length === 0) return;
    areaUndo.keep(editedArea.pixels);
    if (lasso.length < 5) {               // that was a tap, not a line
      const touched = findLightAt(lasso[0].x, lasso[0].y);
      if (touched >= 0) toggleLight(touched);
    } else {
      addLightsInside(lasso);
    }
    lasso = [];
    selectionChanged();
  },

  touchCancel: function () {
    lasso = [];
  },

  draw: function (pen, scale, dot) {
    const selected = new Set(editedArea.pixels);                     // looking something up in a Set is fast
    const areaOf = listAreaOfLights();
    for (let i = 0; i < map.pixelCount; i++) {
      const light = map.points[i];
      if (light === null || light.off) continue;
      if (selected.has(i)) {
        fillCircle(pen, light.x * scale, light.y * scale, Math.max(6 * dot, light.radius * scale), 'rgba(255, 201, 4, 0.75)');
        drawRing(pen, light, scale, dot, '#fff', true);
      } else {
        const isElsewhere = (areaOf[i] !== BACKGROUND && areaOf[i] !== editedArea.id);
        drawRing(pen, light, scale, dot, isElsewhere ? '#5aa9ff' : '#c8ccd4', false);
      }
    }
    if (lasso.length < 2) return;
    pen.strokeStyle = '#ffc904';
    pen.lineWidth = 3 * dot;
    pen.beginPath();
    for (const place of lasso) pen.lineTo(place.x * scale, place.y * scale);
    pen.stroke();
  }
};

byId('new-area').onclick = function () { openAreaEditor(0); };
byId('area-save').onclick = saveArea;
byId('area-cancel').onclick = leaveAreaEditor;
byId('area-delete').onclick = deleteArea;
byId('area-undo').onclick = function () {
  const pixels = areaUndo.goBack();
  if (pixels !== null) editedArea.pixels = pixels;
  selectionChanged();
};

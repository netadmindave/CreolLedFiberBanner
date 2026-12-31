'use strict';
/*
  OLD-DATA.JS
  Version 1 of this app kept the photo and the areas on the phone, instead of on the ESP32.
  This moves them over, once. After everyone has updated, this file could be deleted.
*/

const OLD_EFFECTS = {
  'Steady color': 'solid', 'Dark': 'dark', 'Breathe': 'breathe', 'Color fade': 'fade', 'Twinkle': 'twinkle',
  'Flicker': 'flicker', 'Rainbow sweep': 'flow', 'Color sweep': 'beam', 'Back and forth': 'bounce', 'Wipe': 'wipe',
  'Swirl': 'swirl', 'Ripple': 'ripple', 'Plasma': 'flow', 'Pulse': 'breathe', 'Radar': 'swirl'
};
const RAINBOW_EFFECTS = ['Rainbow sweep', 'Swirl'];

function convertOldStyle(style, areaIds) {
  const part = newPart(areaIds);
  part.effect = OLD_EFFECTS[style.effect] || 'flow';
  if (!RAINBOW_EFFECTS.includes(style.effect)) {
    part.set = 'own';
    part.colors = style.colors.slice(0, findEffect(part.effect).uses === 'one' ? 1 : 2);
  }
  part.speed = Math.round(clamp(47 + Math.log(style.speed) / 0.0438, 1, 100));                 // the same speed on the new scale
  part.direction = (style.direction || 'auto').replace(' ', '');
  return part;
}

let movingOldData = false;

// storage.js calls this when we have the newest version of all files
async function moveOldData() {
  const oldMap = recall('map:' + controller.name);
  const oldAreas = recall('areas:' + controller.name);
  if (movingOldData || (oldMap === null && oldAreas === null)) return;
  movingOldData = true;

  if (oldMap !== null && oldMap.photo && FILES.photo.number === 0) {
    const text = oldMap.photo.split(',')[1];
    photoArrived(text);
    await saveFile('photo', text);
  }
  // The ESP32 may not have the map yet, if it was made without a connection
  if (oldMap !== null && oldMap.points && FILES.map.number === 0) {
    map = { pixelCount: oldMap.pixelCount, points: oldMap.points, shape: oldMap.shape };
    fitMapToStrip();
    await saveMap();
  }
  const showIsNew = (FILES.show.number === 1);                       // 1 = the ready-made sequences, nobody has changed them
  if (oldAreas !== null && oldAreas.areas.length > 0 && showIsNew) {
    const parts = [];
    oldAreas.areas.forEach(function (oldArea, i) {
      const area = { id: i + 1, name: oldArea.name, pixels: [] };
      for (let light = 0; light < map.pixelCount; light++) {
        const point = map.points[light];
        if (point !== null && isInside(oldArea.outline, point.x, point.y)) area.pixels.push(light);
      }
      for (const other of show.areas) {                              // where areas overlapped, the newest one won
        other.pixels = other.pixels.filter(function (light) { return !area.pixels.includes(light); });
      }
      show.areas.push(area);
      parts.push(convertOldStyle(oldArea.style, [area.id]));
    });
    parts.push(convertOldStyle(oldAreas.mainStyle, [BACKGROUND]));
    const id = freeId(show.sequences);
    show.sequences.push({ id: id, name: 'My first sequence', parts: parts });
    if (await saveShow()) changeSetting('play', id);
  }
  if (connected) {
    forget('map:' + controller.name);
    forget('areas:' + controller.name);
  }
  movingOldData = false;
  updateScreen();
}

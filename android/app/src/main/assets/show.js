'use strict';
/*
  SHOW.JS
  Your areas and sequences.

    AREA       a group of lights with a name, such as "Letters"
    SEQUENCE   says for every area which effect it shows
    PART       one or more areas of a sequence that show one effect together

  On the ESP32 they are stored as lines of text. Show.h explains the format, with examples.
*/

const BACKGROUND = 0;                     // the number of the "area" for all lights that are in no other area
const MAX_AREAS = 32;

// areas: a list of { id, name, pixels }, where pixels is a list of light numbers
// sequences: a list of { id, name, parts }
let show = { areas: [], sequences: [] };


// ---------- Color sets ----------

const COLOR_SETS = [
  { name: 'rainbow', label: 'Rainbow', colors: ['FF0000', 'FFFF00', '00FF00', '00FFFF', '0000FF', 'FF00FF'] },
  { name: 'ucf', label: 'UCF gold + white', colors: ['FFC904', 'FFFFFF'] },
  { name: 'ucfblack', label: 'UCF black + gold', colors: ['FFC904', '000000'] },
  { name: 'christmas', label: 'Christmas', colors: ['FF0000', '00FF00', 'FFFFFF'] },
  { name: 'halloween', label: 'Halloween', colors: ['FF5000', '8000FF', '30FF00'] },
  { name: 'july4', label: 'Fourth of July', colors: ['FF0000', 'FFFFFF', '0000FF'] },
  { name: 'valentine', label: "Valentine's Day", colors: ['FF0030', 'FF60A0', 'FFFFFF'] },
  { name: 'stpatrick', label: "St. Patrick's Day", colors: ['00FF00', '008000', 'FFFFFF'] },
  { name: 'easter', label: 'Easter', colors: ['FF90C0', 'FFF080', '90FFB0', 'A0A0FF'] },
  { name: 'thanksgiving', label: 'Thanksgiving', colors: ['FF4000', 'FFA000', '902000'] },
  { name: 'own', label: 'Your own', colors: ['FF6A00', '0050FF'] }
];

function newPart(areaIds) {
  return {
    areas: areaIds, effect: 'flow', set: 'rainbow', colors: COLOR_SETS[0].colors.slice(),
    speed: 30, size: 50, brightness: 100, direction: 'auto'
  };
}


// ---------- From text to lists ----------

function showArrived(text) {
  show = readShow(text);
  layoutChanged();
  updateLightsTab();
}

function readShow(text) {
  const result = { areas: [], sequences: [] };
  for (const line of text.split('\n')) {
    const items = line.split(',');
    if (items[0] === 'a') {
      result.areas.push({ id: Number(items[1]), name: decodeName(items[2]), pixels: readRanges(items[3]) });
    }
    if (items[0] === 's') {
      result.sequences.push({ id: Number(items[1]), name: decodeName(items[2]), parts: [] });
    }
    if (items[0] === 'p' && result.sequences.length > 0) {
      const sequence = result.sequences[result.sequences.length - 1];
      sequence.parts.push(readPart(items.slice(1)));
    }
  }
  return result;
}

function readPart(items) {
  return {
    areas: items[0].split('+').map(Number),
    effect: items[1], set: items[2], colors: items[3].split('+'),
    speed: Number(items[4]), size: Number(items[5]), brightness: Number(items[6]), direction: items[7]
  };
}

// '0-3+7' becomes [0, 1, 2, 3, 7]
function readRanges(text) {
  const numbers = [];
  for (const range of (text || '').split('+')) {
    if (range === '') continue;
    const [first, last] = range.split('-').map(Number);
    for (let i = first; i <= (last === undefined ? first : last); i++) numbers.push(i);
  }
  return numbers;
}


// ---------- From lists to text ----------

function writePart(part) {
  return [part.areas.join('+'), part.effect, part.set, part.colors.join('+'),
          part.speed, part.size, part.brightness, part.direction].join(',');
}

// [0, 1, 2, 3, 7] becomes '0-3+7'
function writeRanges(numbers) {
  const sorted = numbers.slice().sort(function (a, b) { return a - b; });
  const ranges = [];
  for (let i = 0; i < sorted.length; i++) {
    const first = sorted[i];
    while (sorted[i + 1] === sorted[i] + 1) i++;                     // walk to the end of this row of numbers
    ranges.push(first === sorted[i] ? first : first + '-' + sorted[i]);
  }
  return ranges.join('+');
}

function writeShow() {
  const lines = [];
  for (const area of show.areas) {
    lines.push(['a', area.id, encodeName(area.name), writeRanges(area.pixels)].join(','));
  }
  for (const sequence of show.sequences) {
    lines.push(['s', sequence.id, encodeName(sequence.name)].join(','));
    for (const part of sequence.parts) lines.push('p,' + writePart(part));
  }
  return lines.join('\n') + '\n';
}

function saveShow() {
  layoutChanged();
  return saveFile('show', writeShow());
}


// ---------- Finding things ----------

function findArea(id) {
  return show.areas.find(function (area) { return area.id === id; });
}

function areaName(id) {
  if (id !== BACKGROUND) return findArea(id).name;
  return (show.areas.length === 0) ? 'Whole banner' : 'Background';
}

function findSequence(id) {
  return show.sequences.find(function (sequence) { return sequence.id === id; });
}

function playingSequence() {
  return findSequence(Number(settings.play)) || show.sequences[0] || { id: 0, name: '', parts: [] };
}

// The part that takes care of this area. An area without its own part looks like the background.
function partForArea(parts, areaId) {
  const own = parts.find(function (part) { return part.areas.includes(areaId); });
  if (own || areaId === BACKGROUND) return own;
  return partForArea(parts, BACKGROUND);
}

// The smallest number that is not taken yet, for a new area or sequence
function freeId(list) {
  let id = 1;
  while (list.some(function (item) { return item.id === id; })) id++;
  return id;
}

// 'New sequence', or 'New sequence 2' if there already is one
function freeName(list, name) {
  let candidate = name;
  for (let i = 2; list.some(function (item) { return item.name === candidate; }); i++) candidate = name + ' ' + i;
  return candidate;
}

// For every light: the id of the area it is in
function listAreaOfLights() {
  const areaOf = new Array(map.pixelCount).fill(BACKGROUND);
  for (const area of show.areas) {
    for (const light of area.pixels) {
      if (light < areaOf.length) areaOf[light] = area.id;
    }
  }
  return areaOf;
}

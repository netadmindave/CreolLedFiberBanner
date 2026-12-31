'use strict';
/*
  EFFECTS.JS
  The effects, for the preview on your screen.

  The banner itself does not use this file: the ESP32 has the same functions in Effects.h, written in C++.
  If you change or add one here, do the same there. Effects.h also explains how they work.

  WHAT EACH EFFECT GETS
      part     what you chose: colors, speed, size...
      place    how far along the sweep this light is: 0 where the sweep begins, 1 where it ends
      i        the light's number, only used for random choices
*/

// ---------- Tools ----------

function fraction(value) {
  return value - Math.floor(value);       // only the part after the decimal point
}

function mixColors(first, second, amount) {
  amount = clamp(amount, 0, 1);
  return [
    first[0] + (second[0] - first[0]) * amount,
    first[1] + (second[1] - first[1]) * amount,
    first[2] + (second[2] - first[2]) * amount
  ];
}

const NO_LIGHT = [0, 0, 0];

function dimColor(color, brightness) {
  return mixColors(NO_LIGHT, color, brightness);
}

// Turns a number into another one that looks random. Math.imul multiplies like the ESP32 does, with 32 bits.
// ">>> 0" makes sure that the result is not negative.
function scramble(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

function cycle(part, rate) {
  return fraction(part.time * rate);
}

function turns(part, rate) {
  return Math.floor(part.time * rate);
}

function hill(position) {
  return 0.5 - 0.5 * Math.cos(position * 2 * Math.PI);
}

function pickColor(part, number) {
  return part.rgb[number % part.rgb.length];
}

function blendColors(part, position) {
  const p = fraction(position) * part.rgb.length;
  const number = Math.floor(p);
  return mixColors(pickColor(part, number), pickColor(part, number + 1), p - number);
}

function repeats(part) {
  return Math.pow(2, (50 - part.size) / 25);
}

function beamReach(part) {
  return 0.05 + part.size / 100 * 0.6;
}

function beamColor(part, place, middle) {
  const light = clamp(1 - Math.abs(place - middle) / beamReach(part), 0, 1);
  return mixColors(pickColor(part, 1), pickColor(part, 0), light);
}


// ---------- The effects ----------

function solidEffect(part) {
  return part.rgb[0];
}

function breatheEffect(part) {
  return dimColor(pickColor(part, turns(part, 0.5)), 0.04 + 0.96 * hill(cycle(part, 0.5)));
}

function fadeEffect(part) {
  return blendColors(part, cycle(part, 0.5 / part.rgb.length));
}

function flowEffect(part, place) {
  return blendColors(part, place * repeats(part) - cycle(part, 0.5));
}

function stripesEffect(part, place) {
  const position = fraction(place * repeats(part) - cycle(part, 0.5));
  return pickColor(part, Math.floor(position * part.rgb.length));
}

function beamEffect(part, place) {
  const reach = beamReach(part);
  return beamColor(part, place, -reach + cycle(part, 0.5) * (1 + 2 * reach));
}

function bounceEffect(part, place) {
  return beamColor(part, place, hill(cycle(part, 0.5)));
}

function wipeEffect(part, place) {
  const softEdge = 0.15;
  const turn = turns(part, 0.5);
  const progress = cycle(part, 0.5) * (1 + softEdge);
  return mixColors(pickColor(part, turn + part.rgb.length - 1), pickColor(part, turn), (progress - place) / softEdge);
}

function twinkleEffect(part, place, i) {
  const ownTime = cycle(part, 0.6) + (scramble(i + 1) & 0xFFFF) / 65536;
  const turn = turns(part, 0.6) + Math.floor(ownTime);
  const dice = scramble(Math.imul(turn, 7919) + Math.imul(i, 104729) + 17);
  if ((dice & 255) >= 12 + part.size * 2) return NO_LIGHT;
  return dimColor(pickColor(part, (dice >>> 8) & 255), hill(fraction(ownTime)));
}

function randomEffect(part, place, i) {
  const ownTime = cycle(part, 0.5) + (scramble(i + 1) & 0xFFFF) / 65536;
  const turn = turns(part, 0.5) + Math.floor(ownTime);
  const now = scramble(Math.imul(turn, 7919) + Math.imul(i, 104729)) >>> 8;
  const next = scramble(Math.imul(turn + 1, 7919) + Math.imul(i, 104729)) >>> 8;
  return mixColors(pickColor(part, now), pickColor(part, next), fraction(ownTime));
}

function flickerEffect(part, place, i) {
  const dice = scramble(i + 1);
  const start = (dice & 0xFFFF) / 65536;
  const uneven = (hill(cycle(part, 1.0) + start) + hill(cycle(part, 1.7) + start * 3) + hill(cycle(part, 2.9) + start * 7)) / 3;
  return dimColor(pickColor(part, dice >>> 16), 0.25 + 0.75 * uneven);
}

function swirlEffect(part, place) {
  return blendColors(part, place - cycle(part, 0.5));
}

function rippleEffect(part, place) {
  return blendColors(part, place * 1.5 * repeats(part) - cycle(part, 0.5));
}


// ---------- The list ----------
// name    the same as in EFFECT_NAMES in Effects.h
// label   what you see in the app
// uses    'none', 'one' color, 'two' colors, or a whole color 'set'
// size    what the size slider means. Without it, there is no slider.
// sweeps  true if you can choose the direction
// picture a CSS gradient for the tile. SET is replaced by all colors, C1 and C2 by the first two.

const EFFECTS = [
  { name: 'solid', label: 'Solid color', draw: solidEffect, uses: 'one', picture: 'C1' },
  { name: 'breathe', label: 'Breathe', draw: breatheEffect, uses: 'set', picture: 'radial-gradient(circle, C1, #000)' },
  { name: 'flow', label: 'Flow', draw: flowEffect, uses: 'set', size: 'Color length', sweeps: true, picture: 'linear-gradient(90deg, SET)' },
  { name: 'wipe', label: 'Color wipe', draw: wipeEffect, uses: 'set', sweeps: true, picture: 'linear-gradient(90deg, C1 45%, C2 60%)' },
  { name: 'beam', label: 'Beam', draw: beamEffect, uses: 'two', size: 'Beam width', sweeps: true, picture: 'linear-gradient(90deg, C2 25%, C1 50%, C2 75%)' },
  { name: 'bounce', label: 'Back and forth', draw: bounceEffect, uses: 'two', size: 'Beam width', sweeps: true, picture: 'linear-gradient(90deg, C1, C2 50%)' },
  { name: 'random', label: 'Random', draw: randomEffect, uses: 'set', picture: 'DOTS' },
  { name: 'twinkle', label: 'Twinkle', draw: twinkleEffect, uses: 'set', size: 'Amount', picture: 'DOTS' },
  { name: 'fade', label: 'Color fade', draw: fadeEffect, uses: 'set', picture: 'linear-gradient(90deg, SET)' },
  { name: 'stripes', label: 'Stripes', draw: stripesEffect, uses: 'set', size: 'Stripe width', sweeps: true, picture: 'repeating-linear-gradient(90deg, C1 0 12px, C2 12px 24px)' },
  { name: 'swirl', label: 'Swirl', draw: swirlEffect, uses: 'set', picture: 'conic-gradient(SET, C1)' },
  { name: 'ripple', label: 'Ripple', draw: rippleEffect, uses: 'set', size: 'Ring width', picture: 'repeating-radial-gradient(circle, C1 0 4px, C2 9px 13px, C1 18px)' },
  { name: 'flicker', label: 'Flicker', draw: flickerEffect, uses: 'set', picture: 'linear-gradient(90deg, #000, C1 30%, #000 45%, C1 70%, #000)' },
  { name: 'dark', label: 'Dark', draw: function () { return NO_LIGHT; }, uses: 'none', picture: '#000' }
];

function findEffect(name) {
  return EFFECTS.find(function (effect) { return effect.name === name; }) || EFFECTS[0];
}

// The CSS for an effect's tile, in the colors of this part
function effectPicture(effect, colors) {
  const css = colors.map(function (color) { return '#' + color; });
  if (effect.picture === 'DOTS') return dots(css.slice(0, 4));
  return effect.picture
    .replaceAll('SET', css.length > 1 ? css.join(', ') : css[0] + ', ' + css[0])
    .replaceAll('C1', css[0])
    .replaceAll('C2', css[1] || '#000');
}

// Glowing dots on black, evenly spread
function dots(colors) {
  while (colors.length < 3) colors = colors.concat(colors);
  const layers = [];
  for (let i = 0; i < colors.length; i++) {
    const position = (i + 0.5) / colors.length * 100;
    layers.push(`radial-gradient(circle at ${position}% 50%, ${colors[i]} 3px, transparent 5px)`);
  }
  layers.push('#000');
  return layers.join(', ');
}


// ---------- Directions, the same as in Show.h ----------

const DIRECTIONS = [
  { name: 'right', arrow: '\u2192', x: 1, y: 0 },
  { name: 'left', arrow: '\u2190', x: -1, y: 0 },
  { name: 'down', arrow: '\u2193', x: 0, y: 1 },
  { name: 'up', arrow: '\u2191', x: 0, y: -1 },
  { name: 'downright', arrow: '\u2198', x: 0.707, y: 0.707 },
  { name: 'upright', arrow: '\u2197', x: 0.707, y: -0.707 },
  { name: 'downleft', arrow: '\u2199', x: -0.707, y: 0.707 },
  { name: 'upleft', arrow: '\u2196', x: -0.707, y: -0.707 }
];

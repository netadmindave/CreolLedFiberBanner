'use strict';
/*
  EFFECTS.JS
  Moving effects for the Picture tab. A great place to experiment!

  THE IDEA
    An effect is a function. You give it a place and a time, and it returns the color for that place.
    The rest of the program asks it for every pixel, for every moment.

      x, y     the place. The center is 0, 0. The left edge is x = -1 and the right edge is x = 1.
               If the effect runs in an area, these are the center and edges of that area.
      time     goes from 0 to 1, and then the effect starts over
      color1   the colors you chose, each as a list of [red, green, blue] from 0 to 255
      color2
      number   the pixel's number, for effects where every pixel does its own thing

  FOR A SMOOTH LOOP
    The end (time = 1) must look exactly like the beginning (time = 0). Things that repeat, such as
    waves and circles, do that by themselves if they go around a WHOLE number of times.

  TO ADD YOUR OWN
    Write a function like the ones below and add it to the list EFFECTS at the end of this file.
*/

const FULL_CIRCLE = 2 * Math.PI;          // angles are measured in radians, where a full circle is 2 pi


// ---------- Tools ----------

// Goes smoothly up and down between 0 and 1. It repeats when "turns" increases by 1.
function wave(turns) {
  return 0.5 + 0.5 * Math.sin(turns * FULL_CIRCLE);
}

// Only the part after the decimal point, so 2.7 becomes 0.7. This also works for negative numbers.
function fraction(value) {
  return value - Math.floor(value);
}

// Mixes two colors: amount 0 gives the first, 1 gives the second
function mixColors(first, second, amount) {
  return [
    first[0] + (second[0] - first[0]) * amount,
    first[1] + (second[1] - first[1]) * amount,
    first[2] + (second[2] - first[2]) * amount
  ];
}

// A color from the rainbow: 0 is red, 1/3 is green, 2/3 is blue, and 1 is red again
function rainbow(position) {
  const h = fraction(position) * 6;
  const red = clamp(Math.abs(h - 3) - 1, 0, 1);
  const green = clamp(2 - Math.abs(h - 2), 0, 1);
  const blue = clamp(2 - Math.abs(h - 4), 0, 1);
  return [red * 255, green * 255, blue * 255];
}


// Turns a number into another one between 0 and 1 that looks random.
// The same number always gives the same result, so a pixel keeps its "random" choice.
function randomFor(number) {
  return fraction(Math.sin(number * 12.9898 + 78.233) * 43758.5453);
}


// ---------- Effects that do not move ----------

// Always color 1. Use this for parts of the banner that should never change.
function steady(x, y, time, color1) {
  return color1;
}

function dark() {
  return [0, 0, 0];
}


// ---------- Effects that move ----------

// Gets slowly brighter and dimmer
function breathe(x, y, time, color1) {
  return mixColors([0, 0, 0], color1, 0.08 + 0.92 * wave(time));
}

// Changes from color 1 to color 2 and back, everywhere at the same time
function colorFade(x, y, time, color1, color2) {
  return mixColors(color1, color2, wave(time));
}

// Every pixel sparkles at its own moment, like stars. About half of them use color 2.
function twinkle(x, y, time, color1, color2, number) {
  const ownTime = fraction(time * 2 + randomFor(number));            // twice per loop, each with a different start
  const glow = Math.pow(wave(ownTime), 6);                           // the high power makes the flash short
  const color = (randomFor(number + 1000) < 0.5) ? color1 : color2;
  return mixColors([0, 0, 0], color, glow);
}

// An uneven flicker, like candles. Adding waves that go around 5, 8 and 13 times never looks regular.
function flicker(x, y, time, color1, color2, number) {
  const start = randomFor(number);
  const uneven = (wave(time * 5 + start) + wave(time * 8 + start * 3) + wave(time * 13 + start * 7)) / 3;
  return mixColors(color2, color1, 0.25 + 0.75 * uneven);
}

// Diagonal rainbow stripes that glide across the banner
function rainbowSweep(x, y, time) {
  return rainbow((x + y * 0.6) * 0.5 - time);
}

// A rainbow that turns around the center like a pinwheel
function swirl(x, y, time) {
  const direction = Math.atan2(y, x) / FULL_CIRCLE;                  // which way from the center, as a part of a circle
  const distance = Math.hypot(x, y);                                 // how far from the center
  return rainbow(direction + distance * 0.5 - time);
}

// Rings that spread out, like when a stone falls into a pond
function ripple(x, y, time, color1, color2) {
  const distance = Math.hypot(x, y);
  return mixColors(color1, color2, wave(distance * 1.5 - time * 3));
}

// Three waves in different directions, added together. This makes soft, cloudy shapes.
function plasma(x, y, time, color1, color2) {
  const wave1 = wave(x * 0.9 + time);
  const wave2 = wave(y * 0.8 - time * 2);
  const wave3 = wave(x * 0.5 + y * 0.7 + time);
  return mixColors(color1, color2, (wave1 + wave2 + wave3) / 3);
}

// A glow in the center that grows and shrinks, like a heartbeat
function pulse(x, y, time, color1, color2) {
  const distance = Math.hypot(x, y);
  const size = 1.6 * wave(time - 0.25) + 0.2;
  const glow = clamp(size - distance, 0, 1);
  return mixColors(color2, color1, glow);
}

// A beam that turns around the center and leaves a fading trail
function radar(x, y, time, color1, color2) {
  const direction = Math.atan2(y, x) / FULL_CIRCLE;
  const behindBeam = fraction(direction - time);                     // close to 1 = right behind the beam
  return mixColors(color2, color1, behindBeam * behindBeam * behindBeam);
}


// ---------- The list ----------
// colors: how many of your colors it uses (0, 1 or 2)
// moves: false for the effects that always look the same
// picture: a CSS gradient for the tile. COLOR1 and COLOR2 are replaced by your colors.

const EFFECTS = [
  { name: 'Steady color', draw: steady, colors: 1, moves: false,
    picture: 'COLOR1' },
  { name: 'Dark', draw: dark, colors: 0, moves: false,
    picture: '#000' },
  { name: 'Breathe', draw: breathe, colors: 1, moves: true,
    picture: 'radial-gradient(circle, COLOR1, #000)' },
  { name: 'Color fade', draw: colorFade, colors: 2, moves: true,
    picture: 'linear-gradient(90deg, COLOR1, COLOR2)' },
  { name: 'Twinkle', draw: twinkle, colors: 2, moves: true,
    picture: 'radial-gradient(circle at 20% 50%, COLOR1 3px, transparent 5px), radial-gradient(circle at 55% 50%, COLOR2 3px, transparent 5px), radial-gradient(circle at 85% 50%, COLOR1 3px, transparent 5px), #000' },
  { name: 'Flicker', draw: flicker, colors: 2, moves: true,
    picture: 'linear-gradient(90deg, COLOR2, COLOR1 30%, COLOR2 45%, COLOR1 70%, COLOR2)' },
  { name: 'Rainbow sweep', draw: rainbowSweep, colors: 0, moves: true,
    picture: 'linear-gradient(120deg, red, #ff0, lime, cyan, blue, #f0f)' },
  { name: 'Swirl', draw: swirl, colors: 0, moves: true,
    picture: 'conic-gradient(red, #ff0, lime, cyan, blue, #f0f, red)' },
  { name: 'Ripple', draw: ripple, colors: 2, moves: true,
    picture: 'repeating-radial-gradient(circle, COLOR1 0 4px, COLOR2 9px 13px, COLOR1 18px)' },
  { name: 'Plasma', draw: plasma, colors: 2, moves: true,
    picture: 'linear-gradient(100deg, COLOR1, COLOR2, COLOR1)' },
  { name: 'Pulse', draw: pulse, colors: 2, moves: true,
    picture: 'radial-gradient(circle, COLOR1, COLOR2)' },
  { name: 'Radar', draw: radar, colors: 2, moves: true,
    picture: 'conic-gradient(COLOR2, COLOR1 90%, COLOR2)' }
];

function findEffect(name) {
  return EFFECTS.find(function (effect) { return effect.name === name; }) || EFFECTS[0];
}

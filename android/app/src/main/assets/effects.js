'use strict';
/*
  EFFECTS.JS
  Moving effects for the Picture tab. A great place to experiment!

  THE IDEA
    An effect is a function. You give it a place and a time, and it returns the color for that place.
    The rest of the program asks it for every pixel, for every moment.
    An effect never knows the pixel's number. Only the place on the photo counts, so it does not matter
    in which order the strip runs behind the banner.

      x, y     the place. The center is 0, 0. The longest side goes from -1 to 1.
               If the effect runs in an area, this is the center and size of that area.
      time     goes from 0 to 1, and then the effect starts over
      color1   the colors you chose, each as a list of [red, green, blue] from 0 to 255
      color2
      across   how far along the sweep this place is: 0 where the sweep begins, 1 where it ends.
               The direction is up to the user (see the arrows in the Picture tab).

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


// Gives a number between 0 and 1 that looks random. The same place always gets the same
// number, so it keeps its "random" choice. Use another "choice" to get a different one.
function randomFor(x, y, choice) {
  return fraction(Math.sin(x * 127.1 + y * 311.7 + choice * 74.7) * 43758.5453);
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

// Every place sparkles at its own moment, like stars. About half of them use color 2.
function twinkle(x, y, time, color1, color2) {
  const ownTime = fraction(time * 2 + randomFor(x, y, 1));           // twice per loop, each with a different start
  const glow = Math.pow(wave(ownTime), 6);                           // the high power makes the flash short
  const color = (randomFor(x, y, 2) < 0.5) ? color1 : color2;
  return mixColors([0, 0, 0], color, glow);
}

// An uneven flicker, like candles. Adding waves that go around 5, 8 and 13 times never looks regular.
function flicker(x, y, time, color1, color2) {
  const start = randomFor(x, y, 1);
  const uneven = (wave(time * 5 + start) + wave(time * 8 + start * 3) + wave(time * 13 + start * 7)) / 3;
  return mixColors(color2, color1, 0.25 + 0.75 * uneven);
}


// ---------- Sweeps: they move across the banner in one direction ----------

// One whole rainbow, gliding across
function rainbowSweep(x, y, time, color1, color2, across) {
  return rainbow(across * 0.85 - time);   // a bit less than a whole one, so the two ends have different colors
}

// How bright is a soft bar of light here, if the middle of the bar is at "middle"?
const BAR_SIZE = 0.3;                     // how far its light reaches, as a part of the banner
function bar(across, middle) {
  const distance = Math.abs(across - middle);
  return clamp(1 - distance / BAR_SIZE, 0, 1);
}

// A bar of color 1 travels across color 2. It begins and ends just outside of the banner.
function colorSweep(x, y, time, color1, color2, across) {
  const middle = -BAR_SIZE + time * (1 + 2 * BAR_SIZE);
  return mixColors(color2, color1, bar(across, middle));
}

// The same bar, but it goes back and forth
function backAndForth(x, y, time, color1, color2, across) {
  return mixColors(color2, color1, bar(across, wave(time - 0.25)));
}

// Color 1 fills the banner from one side to the other, and then color 2 does
function wipe(x, y, time, color1, color2, across) {
  const softEdge = 0.15;
  const firstHalf = (time < 0.5);
  const progress = fraction(time * 2) * (1 + softEdge);              // where the edge is now
  const filled = clamp((progress - across) / softEdge, 0, 1);        // 1 = the edge has passed this place
  if (firstHalf) return mixColors(color2, color1, filled);
  return mixColors(color1, color2, filled);
}


// ---------- Effects around the center ----------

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
// sweeps: true if you can choose the direction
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
  { name: 'Rainbow sweep', draw: rainbowSweep, colors: 0, moves: true, sweeps: true,
    picture: 'linear-gradient(90deg, red, #ff0, lime, cyan, blue, #f0f)' },
  { name: 'Color sweep', draw: colorSweep, colors: 2, moves: true, sweeps: true,
    picture: 'linear-gradient(90deg, COLOR2 35%, COLOR1 60%, COLOR2 85%)' },
  { name: 'Back and forth', draw: backAndForth, colors: 2, moves: true, sweeps: true,
    picture: 'linear-gradient(90deg, COLOR2, COLOR1, COLOR2)' },
  { name: 'Wipe', draw: wipe, colors: 2, moves: true, sweeps: true,
    picture: 'linear-gradient(90deg, COLOR1 45%, COLOR2 60%)' },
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


// ------------------------------------------------------------------------------------------
// The direction of a sweep
// ------------------------------------------------------------------------------------------

// Each direction is an arrow: how far it goes to the right (x) and down (y)
const DIRECTIONS = [
  { name: 'right', arrow: '\u2192', x: 1, y: 0 },
  { name: 'left', arrow: '\u2190', x: -1, y: 0 },
  { name: 'down', arrow: '\u2193', x: 0, y: 1 },
  { name: 'up', arrow: '\u2191', x: 0, y: -1 },
  { name: 'down right', arrow: '\u2198', x: 0.707, y: 0.707 },       // 0.707 is the square root of 1/2, which makes
  { name: 'up right', arrow: '\u2197', x: 0.707, y: -0.707 },        // these arrows just as long as the others
  { name: 'down left', arrow: '\u2199', x: -0.707, y: 0.707 },
  { name: 'up left', arrow: '\u2196', x: -0.707, y: -0.707 }
];

// How far along an arrow is this place? (In mathematics, this is called the dot product.)
function distanceAlong(place, direction) {
  return place.x * direction.x + place.y * direction.y;
}

// Prepares a sweep over these places: finds where it has to begin, and how far it has to go to pass all of them.
function planSweep(places, direction) {
  function reach(someDirection) {
    const distances = places.map(function (place) { return distanceAlong(place, someDirection); });
    return { first: Math.min(...distances), last: Math.max(...distances) };
  }
  const ends = reach(direction);
  const width = reach(DIRECTIONS[0]);
  const height = reach(DIRECTIONS[2]);
  const longest = Math.max(width.last - width.first, height.last - height.first);

  // Lights that are almost in line should light up together. Without a minimum length, sweeping
  // sideways over an upright strip would turn tiny errors in the map into a random order.
  const length = Math.max(ends.last - ends.first, longest * 0.3, 0.001);
  const middle = (ends.first + ends.last) / 2;
  return { direction: direction, start: middle - length / 2, length: length };
}

// 0 at the start of the sweep, 1 at the end
function placeInSweep(place, sweep) {
  return (distanceAlong(place, sweep.direction) - sweep.start) / sweep.length;
}

// The direction you chose. If you did not choose one yet, follow the longest side.
function findDirection(style, places) {
  const chosen = DIRECTIONS.find(function (direction) { return direction.name === style.direction; });
  if (chosen) return chosen;
  const allX = places.map(function (place) { return place.x; });
  const allY = places.map(function (place) { return place.y; });
  const isTall = (Math.max(...allY) - Math.min(...allY) > Math.max(...allX) - Math.min(...allX));
  return isTall ? DIRECTIONS[2] : DIRECTIONS[0];
}

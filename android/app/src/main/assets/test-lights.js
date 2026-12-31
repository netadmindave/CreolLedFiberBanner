'use strict';
/*
  TEST-LIGHTS.JS
  Lights any pixels you want for a short while, for example to find them or to show which ones you selected.
  Meanwhile, the sequence is paused. TestLights.h in the firmware is the other side of this file.

  A list says for each pixel which color it gets. A color is a number from 0 to 7:
  4 for red, 2 for green, 1 for blue, or a sum of those. So 6 is yellow, and 7 is white.
*/

const OFF = 0;
const BLUE = 1;
const GREEN = 2;
const RED = 4;
const WHITE = 7;

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Two pixels fit in one letter: the first one counts 8 times as much as the second
function packTestLights(colors) {
  let text = '';
  for (let i = 0; i < colors.length; i += 2) {
    text += LETTERS[colors[i] * 8 + (colors[i + 1] || 0)];
  }
  return text.replace(/A+$/, '');         // 'A' is two dark pixels. At the end we can leave those out.
}

// A list for all pixels, in which only some are lit
function onlyThese(pixels, color) {
  const colors = new Array(Number(settings.cnt)).fill(OFF);
  for (const pixel of pixels) colors[pixel] = color;
  return colors;
}

let testLightsTimer = 0;

// The ESP32 goes back to the sequence after 15 seconds of silence, so we repeat the request every 5 seconds.
// level is the brightness, from 1 to 255.
function showTestLights(colors, level) {
  clearInterval(testLightsTimer);
  const request = packTestLights(colors);
  sendCommand('lvl', level);
  sendCommand('dots', request);
  testLightsTimer = setInterval(function () { sendCommand('dots', request); }, 5000);
}

function stopTestLights() {
  clearInterval(testLightsTimer);
  if (connected) sendCommand('dots', '-');
}

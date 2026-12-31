'use strict';
/*
  COLOR-PICKER.JS
  The round color buttons and the three sliders for choosing one color.

  The sliders describe a color by its
    HUE         its place on the rainbow, 0 to 359 degrees
    SATURATION  0 = white, 100 = the pure color
    VALUE       how bright it is, 0 = black, 100 = full
  That is easier for people than red, green and blue.
*/

function rgbToHue(red, green, blue) {
  const largest = Math.max(red, green, blue);
  const range = largest - Math.min(red, green, blue);
  if (range === 0) return 0;                                         // gray has no hue

  // The rainbow has 6 sections. Which one we are in depends on which color is strongest.
  let section;
  if (largest === red) section = (green - blue) / range;
  else if (largest === green) section = (blue - red) / range + 2;
  else section = (red - green) / range + 4;
  if (section < 0) section += 6;
  return Math.round(section * 60) % 360;
}

function rgbToSaturation(red, green, blue) {
  const largest = Math.max(red, green, blue);
  if (largest === 0) return 0;
  return Math.round((largest - Math.min(red, green, blue)) / largest * 100);
}

function makeColor(hue, saturation, value) {
  function channel(offset) {
    const place = (offset + hue / 60) % 6;
    const reduction = clamp(Math.min(place, 4 - place), 0, 1);
    return Math.round(255 * value / 100 * (1 - saturation / 100 * reduction));
  }
  return rgbToHex(channel(5), channel(3), channel(1));
}

let colorChosen = null;                   // the function to call when you choose a color

function startColorPicker(whenChosen) {
  colorChosen = whenChosen;
}

// Moves the sliders to this color
function showColorInPicker(hex) {
  const [red, green, blue] = hexToRgb(hex);
  const saturation = rgbToSaturation(red, green, blue);
  if (saturation > 0) updateSlider('hue', rgbToHue(red, green, blue));         // white has no hue, so leave it
  if (Math.max(red, green, blue) > 0) updateSlider('saturation', saturation);
  updateSlider('value', Math.round(Math.max(red, green, blue) / 2.55));

  const pureColor = '#' + makeColor(Number(byId('hue').value), 100, 100);
  byId('saturation').style.setProperty('--track', `linear-gradient(90deg, #fff, ${pureColor})`);
  byId('value').style.setProperty('--track', `linear-gradient(90deg, #000, ${pureColor})`);
}

function colorSliderMoved(id) {
  if (id === 'hue' && byId('saturation').value === '0') byId('saturation').value = 100;        // on white, the hue would do nothing
  if (id !== 'value' && byId('value').value === '0') byId('value').value = 100;
  colorChosen(makeColor(Number(byId('hue').value), Number(byId('saturation').value), Number(byId('value').value)));
}

for (const id of ['hue', 'saturation', 'value']) {
  whileSliding(id, function () { colorSliderMoved(id); });
}
fillSwatches('swatches', function (color) { colorChosen(color); });

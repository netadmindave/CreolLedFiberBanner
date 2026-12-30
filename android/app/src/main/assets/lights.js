'use strict';
/*
  LIGHTS.JS
  Tab 1: choosing a pattern, and changing its speed, size and colors.
*/

let chosenColor = 'c1';                   // which color the color controls change: 'c1' or 'c2'


// ---------- Little pictures of each pattern ----------
// These use CSS gradients, which describe a change of color from left to right (90deg).

function patternPicture(name) {
  const color1 = '#' + settings.c1;
  const color2 = '#' + settings.c2;
  const pictures = {
    'Solid':      color1,
    'Gradient':   `linear-gradient(90deg, ${color1}, ${color2})`,
    'Breathe':    `radial-gradient(circle, ${color1}, #000)`,
    'Blink':      `linear-gradient(90deg, ${color1} 50%, ${color2} 50%)`,
    'Rainbow':    'linear-gradient(90deg, red, #ff0, lime, cyan, blue, #f0f, red)',
    'Wipe':       `linear-gradient(90deg, ${color1} 68%, ${color2} 68%)`,
    'Chase':      `repeating-linear-gradient(90deg, ${color1} 0 7px, #000 7px 20px)`,
    'Scanner':    `linear-gradient(90deg, #000 28%, ${color1} 50%, #000 72%)`,
    'Comet':      `linear-gradient(90deg, #000 10%, ${color1} 80%, #000 80%)`,
    'Waves':      `linear-gradient(90deg, ${color1}, ${color2}, ${color1}, ${color2})`,
    'Stripes':    `repeating-linear-gradient(90deg, ${color1} 0 12px, ${color2} 12px 24px)`,
    'Twinkle':    dots([color1, color2, color1]),
    'Confetti':   dots(['#f36', '#3f6', '#fc3', '#38f']),
    'Fire':       'linear-gradient(90deg, #fff3b0, #fc0 25%, #f40 60%, #200)',
    'Strip test': 'linear-gradient(90deg, #0f0 14%, #444 14% 86%, red 86%)',
    'My picture': 'conic-gradient(#f36, #fc3, #3f6, #38f, #f36)'
  };
  return pictures[name] || color1;        // a pattern we do not know yet is shown in color 1
}

// Glowing dots on black, evenly spread
function dots(colors) {
  const layers = [];
  for (let i = 0; i < colors.length; i++) {
    const position = (i + 0.5) / colors.length * 100;
    layers.push(`radial-gradient(circle at ${position}% 50%, ${colors[i]} 3px, transparent 5px)`);
  }
  layers.push('#000');
  return layers.join(', ');
}


// ---------- Building the tab, once per connection ----------

function buildLightsTab() {
  const tiles = byId('pattern-tiles');
  tiles.textContent = '';
  for (let i = 0; i < controller.patterns.length; i++) {
    const name = controller.patterns[i].name;
    tiles.append(makeTile(name, function () { choosePattern(i); }));
  }
  fillSwatches('swatches', function (color) { changeSetting(chosenColor, color); });
}

function choosePattern(number) {
  const isPicture = (controller.patterns[number].name === 'My picture');
  const nothingStored = (Number(settings.pf) === 0);
  if (isPicture && nothingStored) openTab('picture-tab');            // go and make one first
  else changeSetting('pat', number);
}

function currentPattern() {
  return controller.patterns[Number(settings.pat)] || { name: '', controls: '' };
}


// ---------- Showing the current settings ----------

function updateLightsTab() {
  setChecked('lights-switch', settings.on === '1');
  setChecked('reverse-switch', settings.rev === '1');
  updateAccentColor();

  updateSlider('brightness', settings.bri);
  updateSlider('speed', settings.spd);
  updateSlider('size', settings.siz);
  setText('brightness-value', Math.round(settings.bri / 255 * 100) + '%');
  setText('speed-value', settings.spd);
  setText('size-value', settings.siz);

  // Highlight the current pattern's tile and refresh the little pictures
  const tiles = byId('pattern-tiles').children;
  for (let i = 0; i < tiles.length; i++) {
    setPressed(tiles[i], i === Number(settings.pat));
    tiles[i].firstChild.style.background = patternPicture(controller.patterns[i].name);
  }

  // Only show the controls that this pattern uses. The letters come from Patterns.h.
  const pattern = currentPattern();
  setVisible('speed-box', pattern.controls.includes('s'));
  setVisible('size-box', pattern.controls.includes('z'));
  setVisible('reverse-box', pattern.controls.includes('r'));
  setVisible('color-box', pattern.controls.includes('c'));
  setText('size-label', sizeName(pattern.name));
  updateColorControls(pattern.controls.includes('d'));
}

// "Size" means something different for some patterns
function sizeName(patternName) {
  if (patternName === 'Rainbow') return 'Rainbow length';
  if (patternName === 'Twinkle') return 'Amount';
  if (patternName === 'Confetti') return 'Amount';
  if (patternName === 'Fire') return 'Flame height';
  if (patternName === 'Comet') return 'Tail length';
  return 'Size';
}

// Buttons and switches take on color 1. If it is very dark, we lighten it, or it would be invisible.
function updateAccentColor() {
  let [red, green, blue] = hexToRgb(settings.c1);
  // The eye is most sensitive to green and least to blue, so they count differently
  while (0.3 * red + 0.59 * green + 0.11 * blue < 90) {
    red += (255 - red) * 0.15;
    green += (255 - green) * 0.15;
    blue += (255 - blue) * 0.15;
  }
  document.documentElement.style.setProperty('--accent', `rgb(${red}, ${green}, ${blue})`);
}

// Moves a slider to a value, unless a finger is on it right now
let sliderBeingDragged = '';
function updateSlider(id, value) {
  if (sliderBeingDragged !== id) byId(id).value = value;
}


// ---------- Colors ----------
// The sliders describe a color by its HUE (its place on the rainbow, 0 to 359 degrees) and its
// SATURATION (0 = white, 100 = pure color). That is easier for people than red, green and blue.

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
  const smallest = Math.min(red, green, blue);
  if (largest === 0) return 0;
  return Math.round((largest - smallest) / largest * 100);
}

function hueToHex(hue, saturation) {
  function channel(offset) {
    const place = (offset + hue / 60) % 6;
    const reduction = clamp(Math.min(place, 4 - place), 0, 1);
    return Math.round(255 * (1 - saturation / 100 * reduction));
  }
  return rgbToHex(channel(5), channel(3), channel(1));
}

function updateColorControls(usesTwoColors) {
  if (!usesTwoColors) chosenColor = 'c1';
  setVisible('color-choice', usesTwoColors);
  for (const button of byId('color-choice').children) {
    const name = button.dataset.color;
    setPressed(button, name === chosenColor);
    button.firstChild.style.background = '#' + settings[name];
  }

  const [red, green, blue] = hexToRgb(settings[chosenColor]);
  const saturation = rgbToSaturation(red, green, blue);
  if (saturation > 0) updateSlider('hue', rgbToHue(red, green, blue));         // white has no hue, so leave it
  updateSlider('saturation', saturation);

  const pureColor = '#' + hueToHex(Number(byId('hue').value), 100);
  byId('saturation').style.setProperty('--track', `linear-gradient(90deg, #fff, ${pureColor})`);
}

function colorSliderMoved(id) {
  const hue = Number(byId('hue').value);
  let saturation = Number(byId('saturation').value);
  if (id === 'hue' && saturation === 0) saturation = 100;            // on white, changing the hue would do nothing
  changeSetting(chosenColor, hueToHex(hue, saturation));
}


// ---------- What happens when you touch the controls ----------

function whileSliding(id, action) {
  byId(id).oninput = function () {                                   // "input" happens at every small movement
    sliderBeingDragged = id;
    action();
  };
  byId(id).onchange = function () { sliderBeingDragged = ''; };      // "change" happens when you let go
}

for (const id of ['brightness', 'speed', 'size']) {
  whileSliding(id, function () { changeSetting(byId(id).dataset.setting, byId(id).value); });
}
for (const id of ['hue', 'saturation']) {
  whileSliding(id, function () { colorSliderMoved(id); });
}

function flipSetting(name) {
  if (settings[name] === '1') changeSetting(name, 0);
  else changeSetting(name, 1);
}
byId('lights-switch').onclick = function () { flipSetting('on'); };
byId('reverse-switch').onclick = function () { flipSetting('rev'); };

for (const button of byId('color-choice').children) {
  button.onclick = function () {
    chosenColor = button.dataset.color;
    updateScreen();
  };
}

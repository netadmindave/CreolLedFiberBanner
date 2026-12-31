'use strict';
/*
  POWER.JS
  The rating of your power supply, and measuring what the lights really draw.

  The ESP32 does the calculation (see Power.h). It adds up the current of every color of every pixel, and dims the
  lights if that would be more than 80% of what your supply can deliver.
*/

const SUPPLY_RATINGS = [500, 1000, 2000, 3000, 5000, 10000, 15000, 20000, 30000, 40000, 60000];                // in mA

function describeAmps(milliamps) {
  const amps = milliamps / 1000;
  if (amps >= 10) return amps.toFixed(1).replace('.0', '') + ' A';
  return Number(amps.toFixed(2)) + ' A';  // Number() removes zeros at the end
}

// On the Lights tab
function updatePowerLine() {
  if (settings.now === undefined) return;
  const allowed = Number(settings.sup) * 0.8;
  let text = 'Using about ' + describeAmps(Number(settings.now)) + ' of ' + describeAmps(allowed) + '.';
  if (settings.dim === '1') text += ' Dimmed to protect the power supply.';
  setText('power-line', text);
}


// ---------- The rating ----------

function buildPowerSetup() {
  const choice = byId('supply-rating');
  choice.textContent = '';
  for (const rating of SUPPLY_RATINGS) choice.add(new Option(describeAmps(rating), rating));
  choice.add(new Option('Custom', 'custom'));
}

let choosingCustom = false;               // you chose "Custom" but have not typed a number yet

function updatePowerSetup() {
  if (settings.sup === undefined) return;
  const rating = Number(settings.sup);
  const isCustom = choosingCustom || !SUPPLY_RATINGS.includes(rating);
  if (document.activeElement !== byId('supply-rating')) byId('supply-rating').value = isCustom ? 'custom' : String(rating);
  setVisible('supply-custom-box', isCustom);
  if (document.activeElement !== byId('supply-custom')) byId('supply-custom').value = rating / 1000;
  setText('supply-note', 'The banner is limited to ' + describeAmps(rating * 0.8) + ' (80% of the rating). This includes the ESP32.');
  setText('speed-note', 'The ESP32 draws ' + settings.fps + ' frames per second. 30 or more looks smooth.');
}

byId('supply-rating').onchange = function () {
  const value = byId('supply-rating').value;
  byId('supply-rating').blur();
  choosingCustom = (value === 'custom');
  if (!choosingCustom) changeSetting('sup', value);
  updatePowerSetup();
  if (choosingCustom) byId('supply-custom').focus();
};

byId('supply-custom').onchange = function () {
  const amps = readNumber('supply-custom');
  if (!(amps >= 0.1 && amps <= 200)) {
    showToast('Enter the rating in amps, for example 12.5');
    return;
  }
  choosingCustom = false;
  changeSetting('sup', Math.round(amps * 1000));
};

// Reads what you typed. A comma also works as the decimal point. Gives NaN ("not a number") if it is empty.
function readNumber(id) {
  const text = byId(id).value.trim().replace(',', '.');
  return (text === '') ? NaN : Number(text);
}


// ------------------------------------------------------------------------------------------
// Measuring
// You put a meter in the 5 V wire of the pixels, and we light a few of them in one color after the other. You type in
// what the meter shows. From that we can calculate the current of one pixel, and then of any number of them.
// ------------------------------------------------------------------------------------------

const MEASUREMENTS = [
  { id: 'measure-off', color: OFF }, { id: 'measure-red', color: RED }, { id: 'measure-green', color: GREEN },
  { id: 'measure-blue', color: BLUE }, { id: 'measure-white', color: WHITE }
];

function openMeasuring() {
  const count = Number(settings.cnt);
  byId('measure-count').value = Math.min(5, count);
  byId('measure-total').value = count;
  for (const measurement of MEASUREMENTS) byId(measurement.id).value = '';
  const [esp] = settings.cal.split(',');
  byId('measure-esp').value = esp;
  setText('measure-message', '');
  setVisible('measure-sheet', true);
}

function closeMeasuring() {
  if (!isVisible('measure-sheet')) return;
  setVisible('measure-sheet', false);
  stopTestLights();
}

// Tapping a box lights the pixels in that color, at full brightness
function lightForMeasurement(measurement) {
  const count = clamp(readNumber('measure-count') || 1, 1, Number(settings.cnt));
  const pixels = [...new Array(count).keys()];                       // 0, 1, 2...
  showTestLights(onlyThese(pixels, measurement.color), 255);
  setTimeout(function () {
    if (!isVisible('measure-sheet')) return;
    if (settings.dim === '1') setText('measure-message', 'The power limit is dimming the pixels, so the readings would be too low. Light fewer pixels, or set a higher rating first.');
    else setText('measure-message', '');
  }, 1500);
}

function saveMeasurements() {
  const count = readNumber('measure-count');
  const total = readNumber('measure-total');
  const esp = readNumber('measure-esp');
  const [off, red, green, blue, white] = MEASUREMENTS.map(function (measurement) { return readNumber(measurement.id); });
  if (!(count >= 1) || !(total >= count)) {
    setText('measure-message', 'Check the numbers of pixels. The strip has at least as many as you light.');
    return;
  }
  if ([esp, off, red, green, blue].some(Number.isNaN)) {
    setText('measure-message', 'Fill in the ESP32, all off, red, green and blue. White is only an extra check.');
    return;
  }
  if (red <= off || green <= off || blue <= off) {
    setText('measure-message', 'Red, green and blue should each be higher than "all off".');
    return;
  }

  // White should be about the same as red, green and blue together
  const expectedWhite = red + green + blue - 2 * off;
  if (white > 0 && Math.abs(white - expectedWhite) > expectedWhite * 0.2 && !whiteWasIgnored) {
    setText('measure-message', 'White is ' + white + ' mA, but red, green and blue add up to ' + Math.round(expectedWhite) +
      ' mA. Check the readings, or tap Save again to use them anyway.');
    whiteWasIgnored = true;
    return;
  }

  // For one pixel, in hundredths of a mA
  const idle = Math.round(off / total * 100);
  const colors = [red, green, blue].map(function (reading) { return Math.round((reading - off) / count * 100); });
  changeSetting('cal', [Math.round(esp), idle].concat(colors).join(','));
  closeMeasuring();
  showToast('Saved. The power estimate uses your measurements now.');
}

let whiteWasIgnored = false;

for (const measurement of MEASUREMENTS) {
  byId(measurement.id).onfocus = function () { lightForMeasurement(measurement); };
}
byId('measure-start').onclick = function () {
  whiteWasIgnored = false;
  openMeasuring();
};
byId('measure-cancel').onclick = closeMeasuring;
byId('measure-save').onclick = saveMeasurements;


// ------------------------------------------------------------------------------------------
// Color correction
// If white looks bluish through your fibers, use less blue. This changes all sequences at once.
// ------------------------------------------------------------------------------------------

const CORRECTIONS = [
  { id: 'correct-red', setting: 'crr' }, { id: 'correct-green', setting: 'crg' }, { id: 'correct-blue', setting: 'crb' }
];

let correctionColor = '';                 // the color that we are showing on all lights, or empty

function updateCorrection() {
  for (const correction of CORRECTIONS) {
    updateSlider(correction.id, settings[correction.setting]);
    setText(correction.id + '-value', settings[correction.setting] + '%');
  }
  for (const button of byId('correction-colors').children) setPressed(button, button.dataset.color === correctionColor);
}

for (const correction of CORRECTIONS) {
  whileSliding(correction.id, function () { changeSetting(correction.setting, byId(correction.id).value); });
}

function showCorrectionColor(color) {
  if (color === correctionColor) color = '';                         // tapping it again switches it off
  if (color === '' && correctionColor === '') return;
  correctionColor = color;
  if (color === '') stopDraft();
  else showDraft([{ ...newPart([BACKGROUND]), effect: 'solid', set: 'own', colors: [color] }]);
  updateCorrection();
}

for (const button of byId('correction-colors').children) {
  button.onclick = function () { showCorrectionColor(button.dataset.color); };
}

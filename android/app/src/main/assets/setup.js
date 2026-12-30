'use strict';
/*
  SETUP.JS
  Tab 3: telling the controller about your LED strip.
*/

// The same list, in the same order, as COLOR_ORDERS in Settings.h
const COLOR_ORDERS = ['GRB', 'RGB', 'BRG', 'RBG', 'GBR', 'BGR',
                      'GRBW', 'RGBW', 'BRGW', 'RBGW', 'GBRW', 'BGRW'];

const CURRENT_LIMITS = [250, 500, 1000, 1500, 2000, 3000, 5000, 10000, 20000, 0];     // in mA, 0 = no limit


// ---------- Building the tab, once per connection ----------

function describeCurrent(milliamps) {
  if (milliamps === 0) return 'No limit';
  if (milliamps >= 1000) return milliamps / 1000 + ' A';
  return milliamps + ' mA';
}

function buildSetupTab() {
  const pins = byId('pins');
  pins.textContent = '';
  for (const pin of controller.pins) {
    const button = document.createElement('button');
    button.textContent = pin;
    button.onclick = function () { changeSetting('pin', pin); };
    pins.append(button);
  }

  const orders = byId('color-order');
  orders.textContent = '';
  for (let i = 0; i < COLOR_ORDERS.length; i++) {
    orders.add(new Option(COLOR_ORDERS[i], i));
  }

  const limits = byId('current-limit');
  limits.textContent = '';
  for (const limit of CURRENT_LIMITS) {
    limits.add(new Option(describeCurrent(limit), limit));
  }

  let note = 'Pins on this ' + controller.chip + " that are safe to use. Move the strip's data wire to match.";
  if (controller.chip === 'ESP32-C5') note += " 27 is the RGB LED on Espressif's own board, which is handy for a first test.";
  setText('pin-note', note);
}


// ---------- Showing the current settings ----------

function updateSetupTab() {
  const isTyping = (document.activeElement === byId('count'));
  if (!isTyping) byId('count').value = settings.cnt;

  for (const button of byId('pins').children) {
    setPressed(button, button.textContent === settings.pin);
  }
  byId('color-order').value = settings.ord;

  // If the limit is not one of our choices, add it, so that the box is not empty
  const limits = byId('current-limit');
  limits.value = settings.ma;
  if (limits.value !== settings.ma) {
    limits.add(new Option(describeCurrent(Number(settings.ma)), settings.ma));
    limits.value = settings.ma;
  }

  const testing = (currentPattern().name === 'Strip test');
  setText('strip-test', testing ? 'Stop strip test' : 'Show strip test');
}


// ---------- Number of pixels ----------

function changeCount(newCount) {
  newCount = Math.round(newCount);
  if (!(newCount >= 1)) newCount = Number(settings.cnt);             // not a valid number, so keep the old one
  if (newCount > controller.maxPixels) {
    newCount = controller.maxPixels;
    showToast('This controller supports up to ' + newCount + ' pixels.');
  }
  changeSetting('cnt', newCount);
  byId('count').value = newCount;
}

byId('count-minus').onclick = function () { changeCount(Number(settings.cnt) - 1); };
byId('count-plus').onclick = function () { changeCount(Number(settings.cnt) + 1); };
byId('count').onchange = function () { changeCount(Number(byId('count').value)); };
byId('count').onkeydown = function (event) {
  if (event.key === 'Enter') byId('count').blur();                   // leaving the box triggers "onchange"
};


// ---------- The other controls ----------

let patternBeforeTest = 0;

byId('strip-test').onclick = function () {
  if (currentPattern().name === 'Strip test') {
    changeSetting('pat', patternBeforeTest);
    return;
  }
  patternBeforeTest = Number(settings.pat);
  const test = controller.patterns.findIndex(function (pattern) { return pattern.name === 'Strip test'; });
  changeSetting('on', 1);
  changeSetting('pat', test);
};

byId('color-order').onchange = function () { changeSetting('ord', byId('color-order').value); };
byId('current-limit').onchange = function () { changeSetting('ma', byId('current-limit').value); };

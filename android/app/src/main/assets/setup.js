'use strict';
/*
  SETUP.JS
  Tab 3: telling the controller about your LED strip.
*/

// The same list, in the same order, as COLOR_ORDERS in Settings.h
const COLOR_ORDERS = ['GRB', 'RGB', 'BRG', 'RBG', 'GBR', 'BGR',
                      'GRBW', 'RGBW', 'BRGW', 'RBGW', 'GBRW', 'BGRW'];


// ---------- Building the tab, once per connection ----------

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

  buildPowerSetup();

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

  setText('strip-test', stripTestIsOn ? 'Stop strip test' : 'Show strip test');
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
  fitMapToStrip();
  layoutChanged();
  if (stripTestIsOn) showStripTest();
}

byId('count-minus').onclick = function () { changeCount(Number(settings.cnt) - 1); };
byId('count-plus').onclick = function () { changeCount(Number(settings.cnt) + 1); };
byId('count').onchange = function () { changeCount(Number(byId('count').value)); };
byId('count').onkeydown = function (event) {
  if (event.key === 'Enter') byId('count').blur();                   // leaving the box triggers "onchange"
};


// ---------- The other controls ----------

let stripTestIsOn = false;

// The first pixel is green, the last is red, every 10th is blue, and the others are white
function showStripTest() {
  const count = Number(settings.cnt);
  const colors = new Array(count).fill(WHITE);
  for (let i = 9; i < count; i += 10) colors[i] = BLUE;
  colors[count - 1] = RED;
  colors[0] = GREEN;
  showTestLights(colors, 90);
}

function switchStripTest(on) {
  stripTestIsOn = on;
  if (on) showStripTest();
  else stopTestLights();
  updateSetupTab();
}

byId('strip-test').onclick = function () { switchStripTest(!stripTestIsOn); };

byId('color-order').onchange = function () { changeSetting('ord', byId('color-order').value); };

'use strict';
/*
  COLOR-TEST.JS
  Finds out in which order your strip expects red, green and blue.

  HOW IT WORKS
    Every pixel gets 3 numbers in a row, one for each color, but strips disagree on which is which.
    So the ESP32 lights only the FIRST number of the first pixel, and we ask you what color you see.
    Then the second number. The third must be the color that is left.
    A last question finds out if the strip also has a white LED, which needs a 4th number.
*/

let colorsSeen = '';                      // your answers so far, for example 'GR'
let colorTestTimer = 0;

const COLOR_BUTTONS = [
  { name: 'Red', letter: 'R', color: '#ff3b30' },
  { name: 'Green', letter: 'G', color: '#34c759' },
  { name: 'Blue', letter: 'B', color: '#3f8cff' }
];

// Lights one number (0 to 3) of the first pixel. The ESP32 stops by itself after
// 15 seconds of silence, so we repeat the request every 5 seconds.
function lightNumber(number) {
  clearInterval(colorTestTimer);
  changeSetting('raw', number);
  colorTestTimer = setInterval(function () { changeSetting('raw', number); }, 5000);
}

function startColorTest() {
  if (controller.language < 6) {
    showToast('Update the controller first. This version cannot do the test yet.');
    return;
  }
  colorsSeen = '';
  setVisible('color-test-sheet', true);
  askForColor();
}

function askForColor() {
  const questionNumber = colorsSeen.length + 1;
  setText('color-test-title', 'What color is the first pixel?');
  setText('color-test-text', 'Question ' + questionNumber + ' of 3. Look at the pixel closest to the ESP32. The others are dark.');
  lightNumber(colorsSeen.length);

  const answers = byId('color-test-answers');
  answers.textContent = '';
  for (const choice of COLOR_BUTTONS) {
    if (colorsSeen.includes(choice.letter)) continue;                // that color is already taken
    const button = makeAnswer(choice.name, function () { colorAnswered(choice.letter); });
    button.style.background = choice.color;
    button.style.color = '#111';
    answers.append(button);
  }
}

function makeAnswer(text, whenTapped) {
  const button = document.createElement('button');
  button.className = 'button grow';
  button.textContent = text;
  button.onclick = whenTapped;
  return button;
}

function colorAnswered(letter) {
  colorsSeen += letter;
  if (colorsSeen.length < 2) {
    askForColor();
    return;
  }
  // After two answers, only one color is left for the third place
  for (const choice of COLOR_BUTTONS) {
    if (!colorsSeen.includes(choice.letter)) colorsSeen += choice.letter;
  }
  askForWhite();
}

function askForWhite() {
  setText('color-test-title', 'Is the first pixel white now?');
  setText('color-test-text', 'Question 3 of 3. On most strips it is dark now, and the second pixel is lit instead.');
  lightNumber(3);

  const answers = byId('color-test-answers');
  answers.textContent = '';
  answers.append(makeAnswer("No, it's dark", function () { finishColorTest(false); }));
  answers.append(makeAnswer("Yes, it's white", function () { finishColorTest(true); }));
}

function finishColorTest(hasWhite) {
  let order = colorsSeen;
  if (hasWhite) order += 'W';
  closeColorTest();
  changeSetting('ord', COLOR_ORDERS.indexOf(order));
  showToast('Your strip uses ' + order + '. The colors should be right now.');
}

function closeColorTest() {
  if (!isVisible('color-test-sheet')) return;
  clearInterval(colorTestTimer);
  setVisible('color-test-sheet', false);
  if (connected) changeSetting('raw', -1);                           // back to the normal pattern
}

byId('color-test-start').onclick = startColorTest;
byId('color-test-cancel').onclick = closeColorTest;

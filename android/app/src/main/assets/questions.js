'use strict';
/*
  QUESTIONS.JS
  Asks you something in a sheet that slides up from the bottom, and waits for the answer.
*/

let answerQuestion = null;                // the function to call with the answer, or null if there is no question

/*
  buttons is a list of { text, value, main }. Returns the value of the button that you tapped.
  For example:   const answer = await ask('Delete it?', '', [{ text: 'No', value: 'no' }, ...]);
*/
function ask(title, text, buttons) {
  showQuestion(title, text);
  const box = byId('question-buttons');
  for (const choice of buttons) {
    const button = document.createElement('button');
    button.className = choice.main ? 'button main grow' : 'button grow';
    button.textContent = choice.text;
    button.onclick = function () { closeQuestion(choice.value); };
    box.append(button);
  }
  return new Promise(function (finished) { answerQuestion = finished; });
}

/*
  choices is a list of { text, value, checked, fixed }. You can tick several of them.
  Returns a list with the values of all ticked ones, or null if you tapped Cancel.
*/
function askForSeveral(title, text, choices) {
  showQuestion(title, text);
  const list = byId('question-choices');
  const boxes = [];
  for (const choice of choices) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = choice.checked;
    box.disabled = (choice.fixed === true);
    label.append(box, choice.text);
    list.append(label);
    boxes.push(box);
  }
  const cancel = makeAnswer('Cancel', function () { closeQuestion(null); });
  const done = makeAnswer('Done', function () {
    const chosen = choices.filter(function (choice, i) { return boxes[i].checked; });
    closeQuestion(chosen.map(function (choice) { return choice.value; }));
  });
  done.classList.add('main');
  byId('question-buttons').append(cancel, done);
  return new Promise(function (finished) { answerQuestion = finished; });
}

function makeAnswer(text, whenTapped) {
  const button = document.createElement('button');
  button.className = 'button grow';
  button.textContent = text;
  button.onclick = whenTapped;
  return button;
}

function showQuestion(title, text) {
  if (answerQuestion !== null) closeQuestion(null);                  // only one question at a time
  setText('question-title', title);
  setText('question-text', text);
  byId('question-choices').textContent = '';
  byId('question-buttons').textContent = '';
  setVisible('question-sheet', true);
}

function closeQuestion(answer) {
  setVisible('question-sheet', false);
  const finish = answerQuestion;
  answerQuestion = null;
  if (finish) finish(answer);
}

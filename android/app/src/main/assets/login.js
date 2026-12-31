'use strict';
/*
  LOGIN.JS
  Asks for the password, and lets you change it.

  The controller greets us with a random "challenge". We mix it with the password (see crypto.js).
  The result is the key for this connection, and only someone who knows the password can calculate it.
*/

let greeting = {};                        // the controller's hello: its name and the challenge
let connectionKey = null;                 // the key for this connection
let passwordBeingTried = '';

function savedPasswordName() {
  return 'password:' + greeting.name;     // each controller can have its own password
}

// The controller said hello, so it is our turn
function startLogin() {
  if (!greeting.nonce) {                  // "nonce" is the technical word for a challenge that is used once
    device.disconnect();
    linkChanged('down', 'This controller has an older sketch. Install the new one over USB first.');
    return;
  }
  const saved = recall(savedPasswordName());
  if (saved) logIn(saved);
  else askForPassword('');
}

function logIn(password) {
  passwordBeingTried = password;
  connectionKey = hmac(password, greeting.nonce);
  setText('search-message', 'Logging in to ' + connection.name);
  device.login(bytesToHex(connectionKey));
}

function loginAccepted() {
  remember(savedPasswordName(), passwordBeingTried);
  closeLoginSheet();
}

function loginRefused() {
  forget(savedPasswordName());
  askForPassword('That password was not accepted. After several wrong tries, wait 20 seconds.');
}


// ---------- The sheet that asks for it ----------

function askForPassword(errorMessage) {
  setText('login-title', 'Password for ' + connection.name);
  setText('login-error', errorMessage);
  byId('login-password').value = '';
  setVisible('login-sheet', true);
  byId('login-password').focus();
}

function closeLoginSheet() {
  setVisible('login-sheet', false);
  byId('login-password').value = '';
}

byId('login-form').onsubmit = function (event) {
  event.preventDefault();                 // normally a form loads a new page, which we do not want
  const password = byId('login-password').value;
  if (password === '') return;
  closeLoginSheet();
  logIn(password);
};

byId('login-cancel').onclick = function () {
  closeLoginSheet();
  disconnect();
};


// ---------- Changing it (Setup tab) ----------

byId('password-change-form').onsubmit = async function (event) {
  event.preventDefault();
  const newPassword = byId('new-password').value;
  const length = textToBytes(newPassword).length;
  if (length < 4 || length > 32) {
    showToast('Use 4 to 32 characters.');
    return;
  }

  const id = randomNumber(30000);
  const encrypted = encryptSecret(connectionKey, newPassword);
  const arrived = await sendAndWait('command', 'npw=' + id + ',' + encrypted);
  const changed = arrived && await waitForResult(id) === 'ok';
  if (!changed) {
    showToast("The password wasn't changed. Try again.");
    return;
  }
  remember(savedPasswordName(), newPassword);
  byId('new-password').value = '';
  byId('new-password').blur();            // closes the keyboard
  showToast('Password changed. Other phones and PCs will ask for it.');
};

'use strict';
/*
  DEVICE.JS
  The bridge between this page and the phone or PC it runs on.

  A web page cannot use Bluetooth or talk to an ESP32 by itself. The app around it can:
    - on Android, that is the Java code (MainActivity.java, BluetoothLink.java, WifiLink.java)
    - on Windows, that is desktop.js and main.js

  Both offer the same list of functions under the name "Native". So the rest of the program does not
  need to know which one it is running on.
*/

// What this page can ask for. If you open index.html in a normal browser there is no app around it, and then
// these do nothing. That way, you can at least look at the page.
const PRETEND_DEVICE = {
  platform: 'none',
  appBuild: function () { return 0; },    // the version of the app
  startScan: function () {},              // look for controllers
  stopScan: function () {},
  connect: function (kind, id) {},        // kind is 'ble' (Bluetooth) or 'wifi'
  login: function (key) {},
  disconnect: function () {},
  send: function (command) {},            // for example 'play=2;bri=200'
  sendData: function (base64) {},         // a piece of a file
  readNets: function () {},               // ask for the Wi-Fi networks that were found
  readPage: function () {},               // ask for a page of a file (see storage.js)
  keepAwake: function (on) {},            // keep the screen on
  fetch: function (number, path) {},      // download a file from GitHub
  openRelease: function (path) {},        // open a download in the web browser
  saveFile: function (name, text) {}      // save a file on this device. You choose where.
};
const device = window.Native || PRETEND_DEVICE;

/*
  What the app around us tells this page, by calling these functions:

    appOpened()                               connect.js     the app came to the front
    appClosed()                               connect.js     the app went to the background
    backPressed()                             connect.js     Android's back button
    bluetoothProblem(message)                 connect.js
    controllerFound(kind, id, name, signal)   connect.js
    linkChanged(state, message)               connect.js     connected, disconnected...
    textArrived(what, text)                   messages.js    news from the controller
    messageSent(ok)                           messages.js    the last message arrived, or not
    downloadFinished(number, base64)          updates.js
*/

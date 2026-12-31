/*
  CREOL LED FIBER BANNER
  https://github.com/netadmindave/CreolLedFiberBanner

  WHAT THIS PROGRAM DOES
    An ESP32 (a small computer with Bluetooth and Wi-Fi) controls a strip of NeoPixels.
    A NeoPixel is a red, a green and a blue LED in one package, with a tiny chip that listens for its color.
    Each NeoPixel shines into a bundle of optical fibers, and the fibers carry the light to a sign.
    A phone or PC app tells the ESP32 what to show.

  HOW THE CODE IS ORGANIZED
    Each file below is one chapter. They are listed in reading order, and each uses only
    things that were explained in the files above it.

      Settings.h        The numbers you can change, and what the ESP32 remembers
      Colors.h          What a color is, and what you can do with colors
      Storage.h         The files that every phone and PC shares: photo, map and show
      Layout.h          Where each pixel's light appears on the banner
      Effects.h         The moving effects. START HERE, it is the most fun.
      Show.h            Your areas and sequences, and playing them
      TestLights.h      Lighting any pixels for a moment, for example to find them with a camera
      Power.h           Estimating the current, and staying below what the power supply can give
      LedOutput.h       Turning colors into electrical pulses for the LED strip
      FirmwareUpdate.h  Replacing this program without a USB cable
      Uploads.h         Receiving large files from the app in small pieces
      Password.h        Making sure only people with the password are in control
      WifiNetwork.h     Joining a Wi-Fi network
      Status.h          Telling the app what is going on
      Commands.h        Doing what the app asks
      Bluetooth.h       Talking to the app over Bluetooth
      WebControl.h      Talking to the app over Wi-Fi

    This file comes last. It ties everything together in setup() and loop().

  FIRST INSTALL, WITH ARDUINO IDE (later updates can come from the app)
    1. Keep all the files of this folder together.
    2. Boards Manager: install "esp32 by Espressif Systems", version 3.x
    3. Tools > Board: pick your board, for example "ESP32C5 Dev Module"
    4. Tools > Partition Scheme: "Huge APP (3MB No OTA/1MB SPIFFS)"
       (This only raises a size limit. The real memory layout is in partitions.csv.)
    5. Upload. No extra libraries are needed.

  WIRING
    Strip DIN -> GPIO 4 of the ESP32, through a level shifter (such as a 74AHCT125) and a 330 ohm resistor
    Strip GND -> ESP32 GND and the power supply's minus (they must all be connected)
    Strip 5V  -> the power supply's plus. Do not run long strips from the ESP32's USB power.
*/

#include "Settings.h"
#include "Colors.h"
#include "Storage.h"
#include "Layout.h"
#include "Effects.h"
#include "Show.h"
#include "TestLights.h"
#include "Power.h"
#include "LedOutput.h"
#include "FirmwareUpdate.h"
#include "Uploads.h"
#include "Password.h"
#include "WifiNetwork.h"
#include "Status.h"
#include "Commands.h"
#include "Bluetooth.h"
#include "WebControl.h"

// Checking a digital signature needs more working memory than loop() normally gets (8 KB)
SET_LOOP_TASK_STACK_SIZE(16 * 1024);


// ------------------------------------------------------------------------------------------
// setup() runs once, right after power-on
// ------------------------------------------------------------------------------------------

void setup() {
  Serial.begin(115200);      // messages for the Serial Monitor in Arduino IDE

  chooseDeviceName();
  prepareStatus();
  prepareCommands();
  prepareGammaTable();

  // Load everything that was saved before the power went off
  loadSettings();
  loadPassword();
  loadWifiLogin();
  startStorage();
  prepareShow();             // the first sequences, on a brand-new controller
  loadLayout();
  loadAreas();
  playChosenSequence();
  fadeLeft = 0;              // nothing was playing before, so do not fade
  describeController();      // needs the storage, so it comes after startStorage()

  pinMode(BOOT_BUTTON, INPUT_PULLUP);

  startLedOutput(settings.pin);
  startBluetooth();
  startWifi();

  Serial.printf("%s is ready on an %s\n", deviceName, CHIP_NAME);
}


// ------------------------------------------------------------------------------------------
// loop() runs again and again, hundreds of times per second
// ------------------------------------------------------------------------------------------

void loop() {
  handleWaitingCommands();   // do what the app asked for
  drawNextFrame();           // move the animation along
  checkWifi();               // connect, reconnect, or finish a search for networks
  checkBluetooth();          // let the next app connect after one leaves
  checkBootButton();         // short press = next sequence, 8 seconds = default password
  checkDraft();              // stop showing a draft if the app is gone
  measureSpeed();            // count the frames per second
  checkFirmwareUpdate();     // restart after an update, or give up on a stalled one
  sendStatusIfChanged();     // keep the app's screen up to date
  saveSettingsIfChanged();   // remember changes for the next power-on
  delay(1);                  // give the radio code a moment to run
}


// ------------------------------------------------------------------------------------------
// Drawing: decide what to show, then send it to the strip
// ------------------------------------------------------------------------------------------

void drawNextFrame() {
  static uint32_t lastFrameTime = 0;     // "static" means the value is kept between calls

  // While new firmware is arriving, the strip stays dark so the ESP32 can focus on that
  if (firmwareUpdateRunning || restartTime != 0) return;

  // Draw a frame every 16 thousandths of a second, which is about 60 per second
  uint32_t now = millis();
  if (now - lastFrameTime < 16) return;

  // How long since the last frame? Animations use this to move at a steady speed.
  float seconds = (now - lastFrameTime) / 1000.0;
  lastFrameTime = now;
  if (seconds > 0.1) seconds = 0.1;      // after a long pause, do not jump ahead

  framesDrawn++;

  // There are three things we could be showing
  if (isTestingColors()) {
    sendColorTest();
  } else if (isShowingTestLights()) {
    drawTestLights();
    sendFrameToStrip(true, testBrightness, false);
  } else {
    drawShow(seconds);
    sendFrameToStrip(settings.lightsOn, settings.brightness, true);
  }
}

/*
  COMMANDS.H
  Does what the app asks for.

  A command is a text such as "pat=4;spd=60". This means: show pattern 4, at speed 60.

  WHY THERE IS A WAITING LINE
    Commands arrive at any moment, even while a frame is being drawn. Changing the settings halfway
    through a frame could mix up the picture. So Bluetooth and Wi-Fi only put commands in a
    waiting line (a "queue"), and loop() handles them between two frames.
*/
#pragma once
#include "Settings.h"
#include "Patterns.h"
#include "LedOutput.h"
#include "Uploads.h"
#include "Password.h"
#include "WifiNetwork.h"
#include "Status.h"

// These two are written in Bluetooth.h
void lockBluetooth();
void showMapPageOverBluetooth();


// ------------------------------------------------------------------------------------------
// The waiting line
// ------------------------------------------------------------------------------------------

enum Sender { BLUETOOTH, WIFI };

struct Command {
  Sender   sender;
  bool     isFilePiece;                  // true = part of an upload, false = a text like "pat=4"
  uint8_t  key[32];                      // the sender's key, needed to decrypt passwords
  uint16_t length;
  char     content[508];
};

QueueHandle_t waitingLine;
SemaphoreHandle_t waitingLineLock;

void prepareCommands() {
  waitingLine = xQueueCreate(6, sizeof(Command));       // room for 6 commands
  waitingLineLock = xSemaphoreCreateMutex();
}

// Returns false if the command is too long, or if the line stays full for 1.5 seconds
bool addToWaitingLine(Sender sender, bool isFilePiece, const uint8_t *key, const void *content, size_t length) {
  static Command command;                // "static", because it is too big for this task's working memory
  if (length >= sizeof(command.content)) return false;

  xSemaphoreTake(waitingLineLock, portMAX_DELAY);       // one at a time, because we share the variable above
  command.sender = sender;
  command.isFilePiece = isFilePiece;
  memcpy(command.key, key, 32);
  command.length = length;
  memcpy(command.content, content, length);
  command.content[length] = 0;
  bool added = xQueueSend(waitingLine, &command, pdMS_TO_TICKS(1500)) == pdTRUE;
  xSemaphoreGive(waitingLineLock);
  return added;
}


// ------------------------------------------------------------------------------------------
// Changing the password
// ------------------------------------------------------------------------------------------

// Everyone except the app with this key has to log in again
void logOutEveryoneExcept(const uint8_t key[32]) {
  lockShared();
  for (Session &session : wifiSessions) {
    bool same = (memcmp(session.key, key, 32) == 0);
    if (!same) session.active = false;
  }
  bool bluetoothIsSame = (memcmp(bluetoothSession.key, key, 32) == 0);
  unlockShared();
  if (!bluetoothIsSame) lockBluetooth();
}

// details = "id,encrypted password"
void changePassword(const String &details, const uint8_t key[32]) {
  int id = itemFromList(details, 0).toInt();
  String newPassword;
  bool readable = decryptSecret(key, itemFromList(details, 1), newPassword);
  bool goodLength = (newPassword.length() >= 4 && newPassword.length() <= 32);
  if (!readable || !goodLength) {
    reportResult(id, false);
    return;
  }

  notebook.putString("pw", newPassword);
  lockShared();
  password = newPassword;
  unlockShared();
  logOutEveryoneExcept(key);
  reportResult(id, true);
}

// If someone forgets the password, holding the BOOT button for 8 seconds brings back the default.
// Whoever can press that button has the board in their hands, so they could reprogram it anyway.
void checkBootButton() {
  static uint32_t pressedSince = 0;
  static bool alreadyReset = false;

  bool pressed = (digitalRead(BOOT_BUTTON) == LOW);     // the button connects the pin to ground (LOW)
  if (!pressed) {
    pressedSince = 0;
    alreadyReset = false;
    return;
  }
  if (pressedSince == 0) pressedSince = millis();
  if (alreadyReset || millis() - pressedSince < 8000) return;
  alreadyReset = true;                                  // do it only once per press

  notebook.remove("pw");
  lockShared();
  password = DEFAULT_PASSWORD;
  wrongTries = 0;
  unlockShared();
  const uint8_t nobody[32] = {};
  logOutEveryoneExcept(nobody);

  turnStripOff();                                       // the lights blink off to show that it worked
  delay(800);
  Serial.println("The password is back to the default");
}


// ------------------------------------------------------------------------------------------
// Doing one thing: "name=value"
// ------------------------------------------------------------------------------------------

// Reads a whole number and makes sure it is within the allowed range
int numberBetween(const String &text, int smallest, int largest) {
  return constrain(text.toInt(), smallest, largest);
}

// Reads a color such as "FF6A00"
uint32_t colorFromText(const String &text) {
  return strtoul(text.c_str(), NULL, 16) & 0xFFFFFF;
}

// The settings that people change on the Lights and Setup screens.
// Returns true if the name was one of them.
bool changeSetting(const String &name, const String &value) {
  if      (name == "on")  settings.lightsOn = numberBetween(value, 0, 1);
  else if (name == "bri") settings.brightness = numberBetween(value, 1, 255);
  else if (name == "pat") settings.pattern = numberBetween(value, 0, PATTERN_COUNT - 1);
  else if (name == "spd") settings.speed = numberBetween(value, 1, 100);
  else if (name == "siz") settings.size = numberBetween(value, 1, 100);
  else if (name == "rev") settings.reversed = numberBetween(value, 0, 1);
  else if (name == "ord") settings.colorOrder = numberBetween(value, 0, COLOR_ORDER_COUNT - 1);
  else if (name == "cnt") settings.pixelCount = numberBetween(value, 1, MAX_PIXELS);
  else if (name == "ma")  settings.maxMilliamps = numberBetween(value, 0, 60000);
  else if (name == "c1")  settings.color1 = colorFromText(value);
  else if (name == "c2")  settings.color2 = colorFromText(value);
  else if (name == "pin") {
    if (isSafePin(value.toInt())) settings.pin = value.toInt();
  }
  else return false;
  return true;
}

// Everything else the app can ask for
void doAction(const String &name, const String &value) {
  // Mapping with the camera
  if      (name == "one") lightForMapping(numberBetween(value, MAPPING_OFF, MAX_PIXELS - 1));
  else if (name == "lvl") mappingBrightness = numberBetween(value, 1, 255);
  else if (name == "mpg") {
    lockShared();
    loadMapPage(numberBetween(value, 0, 99));
    unlockShared();
    showMapPageOverBluetooth();
  }

  else if (name == "mapclear") clearMap();

  // The color order test (see LedOutput.h)
  else if (name == "raw") lightForColorTest(numberBetween(value, COLOR_TEST_OFF, 3));

  // Uploads (see Uploads.h)
  else if (name == "up")   startPictureUpload(value);
  else if (name == "mup")  startMapUpload(value);
  else if (name == "fwup") {
    startFirmwareUpload(value);
    turnStripOff();
  }
  else if (name == "fin")  finishUpload(value.toInt());
}

// Wi-Fi settings are accepted over Bluetooth only. Someone on the network should not be able to
// move the banner to a different network.
struct WifiRequest {
  bool wanted = false;
  String name;
  String password;
};

void readWifiRequest(const String &name, const String &value, const uint8_t key[32], WifiRequest &request) {
  if (name == "ssid") {                                 // SSID is the official word for a network's name
    request.name = decodeText(value);
    request.wanted = true;
  }
  if (name == "pass") {
    bool readable = decryptSecret(key, value, request.password);
    if (!readable) request.wanted = false;
  }
  if (name == "scan") startNetworkSearch();
}


// ------------------------------------------------------------------------------------------
// Doing a whole command
// ------------------------------------------------------------------------------------------

// Some changes need extra work, so we compare the settings before and after
void reactToChanges(const Settings &before) {
  bool pinChanged = (settings.pin != before.pin);
  bool stripShorter = (settings.pixelCount < before.pixelCount);
  bool typeChanged = (bytesPerPixel(settings.colorOrder) != bytesPerPixel(before.colorOrder));

  if (pinChanged || stripShorter || typeChanged) {
    // Turn off the strip as it WAS, then continue with the new settings
    Settings after = settings;
    settings = before;
    turnStripOff();
    settings = after;
  }
  if (pinChanged) startLedOutput(settings.pin);

  if (settings.pattern != before.pattern) {
    restartPattern();
    restartPicture();
  }

  bool anythingChanged = (memcmp(&settings, &before, sizeof(settings)) != 0);
  if (anythingChanged) rememberToSaveSettings();
}

void doCommand(const Command &command) {
  if (command.isFilePiece) {
    receivePiece((const uint8_t *)command.content, command.length);
    return;
  }

  Settings before = settings;
  WifiRequest wifiRequest;

  // Cut "pat=4;spd=60" into "pat=4" and "spd=60", and handle them one after the other
  String text = command.content;
  int start = 0;
  while (start < (int)text.length()) {
    int end = text.indexOf(';', start);
    if (end < 0) end = text.length();
    String part = text.substring(start, end);
    start = end + 1;

    int equals = part.indexOf('=');
    if (equals < 1) continue;                           // not a "name=value", so skip it
    String name = part.substring(0, equals);
    String value = part.substring(equals + 1);

    if (changeSetting(name, value)) continue;
    if (name == "npw") changePassword(value, command.key);
    else if (command.sender == BLUETOOTH) readWifiRequest(name, value, command.key, wifiRequest);
    doAction(name, value);
  }

  reactToChanges(before);
  if (wifiRequest.wanted) changeWifi(wifiRequest.name, wifiRequest.password);
}

// loop() calls this all the time
void handleWaitingCommands() {
  static Command command;
  while (xQueueReceive(waitingLine, &command, 0) == pdTRUE) {
    doCommand(command);
  }
}

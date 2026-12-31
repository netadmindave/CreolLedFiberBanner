/*
  COMMANDS.H
  Does what the app asks for.

  A command is a text such as "play=2;bri=200". This means: play sequence 2, at brightness 200.

  WHY THERE IS A WAITING LINE
    Commands arrive at any moment, even while a frame is being drawn. Changing the settings halfway
    through a frame could mix up the picture. So Bluetooth and Wi-Fi only put commands in a
    waiting line (a "queue"), and loop() handles them between two frames.
*/
#pragma once
#include "Settings.h"
#include "LedOutput.h"
#include "Show.h"
#include "TestLights.h"
#include "Uploads.h"
#include "Password.h"
#include "WifiNetwork.h"
#include "Status.h"

// These two are written in Bluetooth.h
void lockBluetooth();
void showPageOverBluetooth();


// ------------------------------------------------------------------------------------------
// The waiting line
// ------------------------------------------------------------------------------------------

enum Sender { BLUETOOTH, WIFI };

struct Command {
  Sender   sender;
  bool     isFilePiece;                  // true = part of an upload, false = a text like "play=2"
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
  uint32_t id = itemFromList(details, ',', 0).toInt();
  String newPassword;
  bool readable = decryptSecret(key, itemFromList(details, ',', 1), newPassword);
  bool goodLength = (newPassword.length() >= 4 && newPassword.length() <= 32);
  if (!readable || !goodLength) {
    reportResult(id, "er");
    return;
  }

  notebook.putString("pw", newPassword);
  lockShared();
  password = newPassword;
  unlockShared();
  logOutEveryoneExcept(key);
  reportResult(id, "ok");
}

// If someone forgets the password, holding the BOOT button for 8 seconds brings back the default.
// Whoever can press that button has the board in their hands, so they could reprogram it anyway.
void resetPassword() {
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

void playNextSequence() {
  settings.playing = findNextSequence(settings.playing);
  settings.lightsOn = 1;
  rememberToSaveSettings();
  playChosenSequence();
}

// A short press plays the next sequence. A very long one resets the password.
void checkBootButton() {
  static uint32_t pressedSince = 0;                     // 0 = not pressed
  static bool alreadyReset = false;

  bool pressed = (digitalRead(BOOT_BUTTON) == LOW);     // the button connects the pin to ground (LOW)
  uint32_t howLong = millis() - pressedSince;

  if (pressed && pressedSince == 0) {                   // it was pressed just now
    pressedSince = millis();
    alreadyReset = false;
  } else if (pressed && !alreadyReset && howLong > 8000) {
    alreadyReset = true;                                // do it only once per press
    resetPassword();
  } else if (!pressed && pressedSince != 0) {           // it was let go just now
    // The contacts of a button bounce for a few thousandths of a second, so ignore anything that short
    if (howLong > 40 && howLong < 1500) playNextSequence();
    pressedSince = 0;
  }
}


// ------------------------------------------------------------------------------------------
// Doing one thing: "name=value"
// ------------------------------------------------------------------------------------------

// The settings on the Lights and Setup screens. Returns true if the name was one of them.
bool changeSetting(const String &name, const String &value) {
  if      (name == "on")  settings.lightsOn = numberBetween(value, 0, 1);
  else if (name == "bri") settings.brightness = numberBetween(value, 1, 255);
  else if (name == "ord") settings.colorOrder = numberBetween(value, 0, COLOR_ORDER_COUNT - 1);
  else if (name == "cnt") settings.pixelCount = numberBetween(value, 1, MAX_PIXELS);
  else if (name == "sup") settings.supplyMilliamps = numberBetween(value, 100, 200000);
  else if (name == "crr") settings.correctRed = numberBetween(value, 10, 100);
  else if (name == "crg") settings.correctGreen = numberBetween(value, 10, 100);
  else if (name == "crb") settings.correctBlue = numberBetween(value, 10, 100);
  else if (name == "pin") {
    if (isSafePin(value.toInt())) settings.pin = value.toInt();
  }
  else if (name == "cal") {                             // your measurements, in the order of the settings
    settings.espMilliamps = numberBetween(itemFromList(value, ',', 0), 0, 2000);
    settings.idleCurrent  = numberBetween(itemFromList(value, ',', 1), 0, 1000);
    settings.redCurrent   = numberBetween(itemFromList(value, ',', 2), 10, 10000);
    settings.greenCurrent = numberBetween(itemFromList(value, ',', 3), 10, 10000);
    settings.blueCurrent  = numberBetween(itemFromList(value, ',', 4), 10, 10000);
  }
  else return false;
  return true;
}

// Removes a file, but only if it is still the version that the app knows. value = "name,number"
void removeFile(const String &value) {
  StoredFile *file = findStoredFile(itemFromList(value, ',', 0));
  if (file == NULL || file->number != (uint32_t)itemFromList(value, ',', 1).toInt()) return;
  removeStoredFile(*file);
  prepareShow();                                        // there is always a show
  useStoredFile(*file);
}

// Loads one page of a file for the app. value = "name,page number,page size"
void answerPageRequest(const String &value) {
  StoredFile *file = findStoredFile(itemFromList(value, ',', 0));
  if (file == NULL) return;
  int page = numberBetween(itemFromList(value, ',', 1), 0, 999);
  int size = numberBetween(itemFromList(value, ',', 2), 4, LARGEST_PAGE);
  lockShared();
  loadPage(*file, page, size);
  unlockShared();
  showPageOverBluetooth();
}

// Everything else the app can ask for
void doAction(const String &name, const String &value) {
  // Sequences (see Show.h)
  if (name == "play") {
    settings.playing = numberBetween(value, 1, 9999);
    settings.lightsOn = 1;
    draftIsPlaying = false;
    playChosenSequence();
  }
  else if (name == "draft") setDraftSize(numberBetween(value, 0, MAX_PARTS));
  else if (name[0] == 'p' && isdigit(name[1])) setDraftPart(name.substring(1).toInt(), value);           // p0, p1, p2...

  // Test lights (see TestLights.h) and the color order test (see LedOutput.h)
  else if (name == "dots") setTestLights(value);
  else if (name == "lvl")  testBrightness = numberBetween(value, 1, 255);
  else if (name == "raw")  lightForColorTest(numberBetween(value, COLOR_TEST_OFF, 3));

  // Files (see Storage.h and Uploads.h)
  else if (name == "get") answerPageRequest(value);
  else if (name == "del") removeFile(value);
  else if (name == "up")  startFileUpload(value);
  else if (name == "fwup") {
    startFirmwareUpload(value);
    turnStripOff();
  }
  else if (name == "fin") finishUpload(value.toInt());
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

  if (settings.pixelCount != before.pixelCount) {
    loadLayout();
    prepareSequence(current);
    fadeLeft = 0;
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

  // Cut "play=2;bri=200" into "play=2" and "bri=200", and handle them one after the other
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

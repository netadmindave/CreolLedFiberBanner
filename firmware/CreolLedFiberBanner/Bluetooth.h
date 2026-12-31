/*
  BLUETOOTH.H
  Talks to the app over Bluetooth Low Energy (BLE).

  HOW BLE WORKS
    Think of a bulletin board with labeled boxes. The ESP32 puts up the board, called a SERVICE.
    Each box is a CHARACTERISTIC. Some boxes are for reading, some for writing.
    Every box has a long number called a UUID, so that apps can find the right one.

      Box      The app can...    What is in it
      COMMAND  write             a command, such as "play=2;bri=200"
      DATA     write             a piece of a file (see Uploads.h)
      STATUS   read, listen      all current settings
      INFO     read              what this controller can do
      NETWORKS read              the Wi-Fi networks that were found
      PAGE     read              one page of a file (see Storage.h)

    "Listen" means that we can ring a bell when the contents change.
*/
#pragma once
#include "Settings.h"
#include "Password.h"
#include "Status.h"
#include "Commands.h"
#include <BLEDevice.h>
#include <BLEServer.h>

// The UUIDs only differ in one digit. The apps must use exactly the same ones.
#define SERVICE_UUID   "7a1e0001-5c3b-4f0e-9a52-6e656f706978"
#define COMMAND_UUID   "7a1e0002-5c3b-4f0e-9a52-6e656f706978"
#define STATUS_UUID    "7a1e0003-5c3b-4f0e-9a52-6e656f706978"
#define INFO_UUID      "7a1e0004-5c3b-4f0e-9a52-6e656f706978"
#define NETWORKS_UUID  "7a1e0005-5c3b-4f0e-9a52-6e656f706978"
#define DATA_UUID      "7a1e0006-5c3b-4f0e-9a52-6e656f706978"
#define PAGE_UUID      "7a1e0007-5c3b-4f0e-9a52-6e656f706978"

BLEServer *bluetoothServer = NULL;
BLECharacteristic *statusBox = NULL;
BLECharacteristic *infoBox = NULL;
BLECharacteristic *networksBox = NULL;
BLECharacteristic *pageBox = NULL;

volatile bool appIsConnected = false;
volatile bool shouldAdvertise = false;   // "advertise" = tell nearby devices that we are here
uint32_t connectedSince = 0;
uint32_t disconnectedSince = 0;

void putInBox(BLECharacteristic *box, const char *text) {
  box->setValue((uint8_t *)text, strlen(text));
}


// ------------------------------------------------------------------------------------------
// Locked and unlocked
// ------------------------------------------------------------------------------------------

// Empties all boxes except for a greeting with a new challenge. Nothing private is left to read.
void lockBluetooth() {
  if (pageBox == NULL) return;            // Bluetooth has not been started yet
  lockShared();
  startSession(bluetoothSession);
  writeHello(bluetoothSession);
  putInBox(infoBox, helloText);
  putInBox(statusBox, "locked=1");
  putInBox(networksBox, "");
  putInBox(pageBox, "");
  unlockShared();
}

// The app sent its proof. If it is right, fill the boxes.
void tryToUnlock(const char *proof) {
  lockShared();
  const char *message = "login";
  if (proofIsRight(bluetoothSession, (const uint8_t *)message, strlen(message), proof)) {
    putInBox(infoBox, infoText);
    putInBox(statusBox, statusText);
  }
  unlockShared();
}


// ------------------------------------------------------------------------------------------
// Things that happen at any moment
// The Bluetooth software calls these functions by itself. They are named "callbacks":
// we leave our number, and it calls us back when there is news.
// ------------------------------------------------------------------------------------------

class ConnectionCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *server) override {
    lockBluetooth();                     // every new connection starts out locked
    connectedSince = millis();
    appIsConnected = true;
  }
  void onDisconnect(BLEServer *server) override {
    appIsConnected = false;
    lockBluetooth();
    disconnectedSince = millis();
    shouldAdvertise = true;
  }
};

class CommandCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *box) override {
    // Copy the text out of the box and end it with a zero, as C requires
    char text[508];
    size_t length = box->getLength();
    if (length >= sizeof(text)) return;
    memcpy(text, box->getData(), length);
    text[length] = 0;

    bool isLogin = (strncmp(text, "auth=", 5) == 0);
    if (isLogin) {
      tryToUnlock(text + 5);             // + 5 skips the word "auth="
    } else if (bluetoothSession.loggedIn) {
      addToWaitingLine(BLUETOOTH, false, bluetoothSession.key, text, length);
    }
  }
};

class DataCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *box) override {
    if (!bluetoothSession.loggedIn) return;
    addToWaitingLine(BLUETOOTH, true, bluetoothSession.key, box->getData(), box->getLength());
  }
};


// ------------------------------------------------------------------------------------------
// Starting
// ------------------------------------------------------------------------------------------

void startBluetooth() {
  BLEDevice::init(deviceName);
  BLEDevice::setMTU(517);                // allow the largest messages that BLE knows
  bluetoothServer = BLEDevice::createServer();
  bluetoothServer->setCallbacks(new ConnectionCallbacks());

  // Put up the bulletin board. 24 is the number of "slots", a little more than the boxes need.
  BLEService *service = bluetoothServer->createService(BLEUUID(SERVICE_UUID), 24);
  const uint32_t READ = BLECharacteristic::PROPERTY_READ;
  const uint32_t WRITE = BLECharacteristic::PROPERTY_WRITE;
  const uint32_t LISTEN = BLECharacteristic::PROPERTY_NOTIFY;

  BLECharacteristic *commandBox = service->createCharacteristic(COMMAND_UUID, WRITE);
  commandBox->setCallbacks(new CommandCallbacks());
  BLECharacteristic *dataBox = service->createCharacteristic(DATA_UUID, WRITE);
  dataBox->setCallbacks(new DataCallbacks());

  statusBox = service->createCharacteristic(STATUS_UUID, READ | LISTEN);
  infoBox = service->createCharacteristic(INFO_UUID, READ);
  networksBox = service->createCharacteristic(NETWORKS_UUID, READ);
  pageBox = service->createCharacteristic(PAGE_UUID, READ);

  lockBluetooth();
  service->start();

  BLEAdvertising *advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE_UUID);       // lets the app recognize us among other devices
  advertising->setScanResponse(true);              // our name goes in a second message
  BLEDevice::startAdvertising();
}


// ------------------------------------------------------------------------------------------
// Things that loop() does all the time
// ------------------------------------------------------------------------------------------

void showPageOverBluetooth() {
  lockShared();
  if (bluetoothSession.loggedIn) putInBox(pageBox, pageText);
  unlockShared();
}

void sendStatusIfChanged() {
  // Looking about 7 times per second is often enough
  static uint32_t lastLook = 0;
  if (millis() - lastLook < 150) return;
  lastLook = millis();

  String newStatus = describeStatus();
  lockShared();
  bool changed = (newStatus != statusText);
  bool tellApp = false;
  if (changed) {
    strlcpy(statusText, newStatus.c_str(), sizeof(statusText));        // Wi-Fi apps read it from here
    if (bluetoothSession.loggedIn) {
      putInBox(networksBox, networkList);
      putInBox(statusBox, statusText);
      tellApp = appIsConnected;
    }
  }
  unlockShared();
  if (tellApp) statusBox->notify();                // ring the bell, and the app comes to read the box
}

void checkBluetooth() {
  // When an app disconnects, wait a moment and then let the next one find us
  if (shouldAdvertise && millis() - disconnectedSince > 300) {
    shouldAdvertise = false;
    BLEDevice::startAdvertising();
  }

  // Only one app can be connected at a time. If someone connects but does not log in
  // within 90 seconds, hang up, so that others get a chance.
  bool tooLong = millis() - connectedSince > 90000;
  if (appIsConnected && !bluetoothSession.loggedIn && tooLong) {
    connectedSince = millis();
    bluetoothServer->disconnect(bluetoothServer->getConnId());
  }
}

/*
  STATUS.H
  Prepares the texts that tell the app what is going on.

  Everything we send looks like this:   name=value;name=value;name=value
  It is easy to read for people and easy to take apart for a program.

    HELLO    what a stranger may see: a name and a challenge (see Password.h)
    INFO     what this controller can do. Does not change while it is running.
    STATUS   all current settings. Changes often.
*/
#pragma once
#include "Settings.h"
#include "Power.h"
#include "Uploads.h"
#include "Password.h"
#include "WifiNetwork.h"

char helloText[120] = "";
char infoText[512] = "";
char statusText[460] = "";


// ------------------------------------------------------------------------------------------
// Taking turns
// The ESP32 does several things at the same time: loop() draws the animation while other "tasks" answer
// Bluetooth and Wi-Fi. If one task reads a text while another is changing it, the reader gets
// a mix of old and new. A LOCK prevents that. It works like the key to a bathroom: whoever has the key
// goes in, and everyone else waits until it is returned.
// ------------------------------------------------------------------------------------------

SemaphoreHandle_t sharedLock;

void lockShared()   { xSemaphoreTake(sharedLock, portMAX_DELAY); }     // wait for the key and take it
void unlockShared() { xSemaphoreGive(sharedLock); }                    // give it back

void prepareStatus() {
  sharedLock = xSemaphoreCreateMutex();
}


// ------------------------------------------------------------------------------------------
// The three texts
// ------------------------------------------------------------------------------------------

// The number after "v=" is the version of the language that the app and the ESP32 speak
void writeHello(const Session &session) {
  snprintf(helloText, sizeof(helloText), "v=7;lock=1;chip=%s;name=%s;nonce=%s",
           CHIP_NAME, deviceName, session.challenge);
}

void describeController() {
  String info = "v=7";
  info += ";chip=" + String(CHIP_NAME);
  info += ";ver=" + String(FIRMWARE_VERSION);
  info += ";fw=" + String(FW_BUILD);
  info += ";ota=" + String(canUpdateWirelessly() ? 1 : 0);             // ota = "over the air" updates
  info += ";flash=" + String(ESP.getFlashChipSize() / 1048576);        // in megabytes
  info += ";room=" + String(storageReady ? LittleFS.totalBytes() : 0); // bytes of storage
  info += ";name=" + String(deviceName);
  info += ";max=" + String(MAX_PIXELS);

  info += ";pins=";
  int pinCount = sizeof(SAFE_PINS);
  for (int i = 0; i < pinCount; i++) {
    if (i > 0) info += ",";
    info += String(SAFE_PINS[i]);
  }

  strlcpy(infoText, info.c_str(), sizeof(infoText));
}

// How many frames do we draw per second? Counted over 4 seconds.
int framesDrawn = 0;                                                   // drawNextFrame() adds to this
int framesPerSecond = 0;

void measureSpeed() {
  static uint32_t lastTime = 0;
  uint32_t passed = millis() - lastTime;
  if (passed < 4000) return;
  lastTime = millis();
  framesPerSecond = (framesDrawn * 1000 + passed / 2) / passed;
  framesDrawn = 0;
}

// Rounded, because every tiny change would be sent to the app. Above 1 A, 100 mA is precise enough.
int roundedMilliamps() {
  int step = (averageMilliamps < 1000) ? 10 : 100;
  return (int)(averageMilliamps / step + 0.5f) * step;
}

String describeStatus() {
  WifiState wifi = currentWifiState();
  String address = "";
  if (wifi == WIFI_CONNECTED) address = WiFi.localIP().toString();

  String status;
  status.reserve(sizeof(statusText));                                  // ask for all the memory at once
  status += "on=" + String(settings.lightsOn);
  status += ";bri=" + String(settings.brightness);
  status += ";play=" + String(settings.playing);
  status += ";pin=" + String(settings.pin);
  status += ";ord=" + String(settings.colorOrder);
  status += ";cnt=" + String(settings.pixelCount);
  status += ";crr=" + String(settings.correctRed);
  status += ";crg=" + String(settings.correctGreen);
  status += ";crb=" + String(settings.correctBlue);
  status += ";sup=" + String(settings.supplyMilliamps);
  status += ";cal=" + String(settings.espMilliamps) + "," + String(settings.idleCurrent) + ","
            + String(settings.redCurrent) + "," + String(settings.greenCurrent) + "," + String(settings.blueCurrent);
  status += ";now=" + String(roundedMilliamps());                      // the estimated current
  status += ";dim=" + String(dimmedForPower ? 1 : 0);                  // 1 = dimmed to protect the power supply
  status += ";fps=" + String(framesPerSecond);
  status += ";dpw=" + String(password == DEFAULT_PASSWORD ? 1 : 0);    // 1 = still the default password
  status += ";wst=" + String((int)wifi);                               // Wi-Fi state
  status += ";scn=" + String(searchingForNetworks ? 1 : 0);
  status += ";ssid=" + encodeText(wifiName);
  status += ";ip=" + address;
  for (const StoredFile &file : storedFiles) {                         // which version of each file we have
    status += ";" + String(file.numberKey) + "=" + String(file.number);
  }
  status += ";upr=" + String(uploadResult);                            // result of the last upload
  return status;
}

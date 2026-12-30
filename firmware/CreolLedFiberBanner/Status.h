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
#include "Patterns.h"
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
  snprintf(helloText, sizeof(helloText), "v=6;lock=1;chip=%s;name=%s;nonce=%s",
           CHIP_NAME, deviceName, session.challenge);
}

void describeController() {
  String info = "v=6";
  info += ";chip=" + String(CHIP_NAME);
  info += ";ver=" + String(FIRMWARE_VERSION);
  info += ";fw=" + String(FW_BUILD);
  info += ";ota=" + String(canUpdateWirelessly() ? 1 : 0);             // ota = "over the air" updates
  info += ";flash=" + String(ESP.getFlashChipSize() / 1048576);        // in megabytes
  info += ";room=" + String(storageReady ? LittleFS.totalBytes() : 0); // bytes of storage for pictures
  info += ";name=" + String(deviceName);
  info += ";max=" + String(MAX_PIXELS);

  info += ";pins=";
  int pinCount = sizeof(SAFE_PINS);
  for (int i = 0; i < pinCount; i++) {
    if (i > 0) info += ",";
    info += String(SAFE_PINS[i]);
  }

  info += ";pats=";
  for (int i = 0; i < PATTERN_COUNT; i++) {
    if (i > 0) info += ",";
    info += PATTERN_LIST[i];
  }
  strlcpy(infoText, info.c_str(), sizeof(infoText));
}

// Turns 0xFF6A00 into the text "FF6A00"
String colorToText(uint32_t color) {
  char text[8];
  snprintf(text, sizeof(text), "%06lX", (unsigned long)color);
  return text;
}

String describeStatus() {
  WifiState wifi = currentWifiState();
  String address = "";
  if (wifi == WIFI_CONNECTED) address = WiFi.localIP().toString();

  String status;
  status.reserve(sizeof(statusText));                                  // ask for all the memory at once
  status += "on=" + String(settings.lightsOn);
  status += ";bri=" + String(settings.brightness);
  status += ";pat=" + String(settings.pattern);
  status += ";spd=" + String(settings.speed);
  status += ";siz=" + String(settings.size);
  status += ";rev=" + String(settings.reversed);
  status += ";pin=" + String(settings.pin);
  status += ";ord=" + String(settings.colorOrder);
  status += ";cnt=" + String(settings.pixelCount);
  status += ";ma=" + String(settings.maxMilliamps);
  status += ";c1=" + colorToText(settings.color1);
  status += ";c2=" + colorToText(settings.color2);
  status += ";wst=" + String((int)wifi);                               // Wi-Fi state
  status += ";scn=" + String(searchingForNetworks ? 1 : 0);
  status += ";ssid=" + encodeText(wifiName);
  status += ";ip=" + address;
  status += ";pf=" + String(picture.frameCount);                       // 0 = no picture stored
  status += ";mid=" + String(mapNumber);                               // which map is stored
  status += ";upr=" + String(uploadResult);                            // result of the last upload
  return status;
}

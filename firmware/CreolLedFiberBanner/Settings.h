/*
  SETTINGS.H
  The numbers you can change, and the settings the ESP32 remembers when the power is off.
*/
#pragma once                 // "only read this file once, even if it is included twice"

#include <Arduino.h>
#include <Preferences.h>
#include <esp_mac.h>


// ------------------------------------------------------------------------------------------
// Numbers you may want to change
// These are only the starting values. Once the app changes one, the new value is remembered.
// ------------------------------------------------------------------------------------------

#define DEFAULT_PIN        4        // the ESP32 pin that the strip's data wire is connected to
#define DEFAULT_COUNT      30       // how many pixels are on the strip
#define DEFAULT_SUPPLY     500      // the rating of the 5 V power supply, in mA. A USB port gives 500.
#define DEFAULT_PASSWORD   "creol"  // change this in the app, not here
#define MAX_PIXELS         1000     // the longest strip we reserve memory for

// The version. GitHub fills in the build number. 0 means "compiled by hand in Arduino IDE".
#define FIRMWARE_VERSION   "2.0"
#ifndef FW_BUILD
#define FW_BUILD           0
#endif


// ------------------------------------------------------------------------------------------
// Differences between ESP32 models
// SAFE_PINS leaves out pins that are already busy with memory, USB or starting up.
// PULSE_MEMORY is how many pulses the LED hardware can hold at once (see LedOutput.h).
// ------------------------------------------------------------------------------------------

#if ESP_ARDUINO_VERSION_MAJOR < 3
  #error "Update the 'esp32 by Espressif Systems' boards package to version 3.x in Boards Manager."
#endif

#if CONFIG_IDF_TARGET_ESP32C5
  #define CHIP_NAME    "ESP32-C5"
  #define BOOT_BUTTON  28
  #define PULSE_MEMORY 96
  const uint8_t SAFE_PINS[] = {0, 1, 4, 5, 6, 8, 9, 10, 23, 24, 27};   // 27 is the LED on Espressif's own board
#elif CONFIG_IDF_TARGET_ESP32C6
  #define CHIP_NAME    "ESP32-C6"
  #define BOOT_BUTTON  9
  #define PULSE_MEMORY 96
  const uint8_t SAFE_PINS[] = {0, 1, 2, 3, 6, 7, 8, 10, 11, 18, 19, 20, 21, 22, 23};
#elif CONFIG_IDF_TARGET_ESP32C3
  #define CHIP_NAME    "ESP32-C3"
  #define BOOT_BUTTON  9
  #define PULSE_MEMORY 96
  const uint8_t SAFE_PINS[] = {0, 1, 3, 4, 5, 6, 7, 8, 10};
#elif CONFIG_IDF_TARGET_ESP32S3
  #define CHIP_NAME    "ESP32-S3"
  #define BOOT_BUTTON  0
  #define PULSE_MEMORY 192
  const uint8_t SAFE_PINS[] = {1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21,
                               38, 39, 40, 41, 42, 47, 48};
#else
  #error "Pick an ESP32-C5, C6, C3 or S3 board."
#endif

bool isSafePin(int pin) {
  for (uint8_t safePin : SAFE_PINS) {
    if (safePin == pin) return true;
  }
  return false;
}


// ------------------------------------------------------------------------------------------
// The settings
// A "struct" groups values that belong together, like the blanks on a form.
// Do not reorder these: the ESP32 saves them as one block, in exactly this order.
// ------------------------------------------------------------------------------------------

// Manufacturers disagree on which color comes first on the data wire. GRB is the most common.
// Types with a W have an extra white LED and need 4 numbers per pixel instead of 3.
// The app has the same list, so add new ones only at the end, in both places.
const char *COLOR_ORDERS[] = {"GRB", "RGB", "BRG", "RBG", "GBR", "BGR",
                              "GRBW", "RGBW", "BRGW", "RBGW", "GBRW", "BGRW"};
const int COLOR_ORDER_COUNT = 12;
const int FIRST_ORDER_WITH_WHITE = 6;

#define SETTINGS_FORMAT 2    // raise this number if the struct below ever changes

struct Settings {
  uint8_t  format;           // which version of this form was saved
  uint8_t  lightsOn;         // 1 = on, 0 = off
  uint8_t  brightness;       // 1 to 255
  uint8_t  pin;              // the ESP32 pin that sends data to the strip
  uint8_t  colorOrder;       // its position in the list COLOR_ORDERS
  uint8_t  correctRed;       // color correction: how much of each color to use, 10 to 100 percent
  uint8_t  correctGreen;
  uint8_t  correctBlue;
  uint16_t pixelCount;       // how many pixels are on the strip
  uint16_t playing;          // the number of the sequence that is playing (see Show.h)
  uint32_t supplyMilliamps;  // the rating of the power supply

  // The current that everything draws (see Power.h)
  uint16_t espMilliamps;     // the ESP32 itself, in mA
  uint16_t idleCurrent;      // one dark pixel, in hundredths of a mA
  uint16_t redCurrent;       // the red LED of one pixel at full brightness, also in hundredths of a mA
  uint16_t greenCurrent;
  uint16_t blueCurrent;
};

Settings settings = {
  SETTINGS_FORMAT,
  1,                         // lights on
  128,                       // half brightness
  DEFAULT_PIN,
  0,                         // color order GRB
  100, 100, 100,             // no color correction
  DEFAULT_COUNT,
  1,                         // sequence 1
  DEFAULT_SUPPLY,
  120,                       // typical values, until you measure your own
  100,                       // 1 mA
  2000, 2000, 2000           // 20 mA
};


// ------------------------------------------------------------------------------------------
// Saving and loading
// "Preferences" is a small notebook in the ESP32's flash memory. It survives power loss.
// ------------------------------------------------------------------------------------------

Preferences notebook;
bool settingsNeedSaving = false;
uint32_t settingsChangedTime = 0;

// Version 1.0 of this program saved a different form. We take over what still makes sense.
struct OldSettings {
  uint8_t  format, lightsOn, brightness, pattern, speed, size, reversed, pin, colorOrder;
  uint16_t pixelCount, maxMilliamps;
  uint32_t color1, color2;
};

void loadOldSettings() {
  OldSettings old;
  if (notebook.getBytesLength("cfg") != sizeof(old)) return;
  notebook.getBytes("cfg", &old, sizeof(old));
  if (old.pixelCount < 1 || old.pixelCount > MAX_PIXELS) return;
  if (old.colorOrder >= COLOR_ORDER_COUNT || !isSafePin(old.pin)) return;
  settings.lightsOn = old.lightsOn;
  settings.brightness = old.brightness;
  settings.pin = old.pin;
  settings.colorOrder = old.colorOrder;
  settings.pixelCount = old.pixelCount;
  // The old limit was for the pixels alone. The new one includes the ESP32, and we use 80% of the rating.
  if (old.maxMilliamps > 0) settings.supplyMilliamps = (old.maxMilliamps + settings.espMilliamps) * 10 / 8;
}

void loadSettings() {
  notebook.begin("neopixel", false);     // the project's first name, kept so that old settings still load

  Settings saved;
  bool sizeMatches = notebook.getBytesLength("cfg2") == sizeof(saved);
  if (!sizeMatches) {                    // nothing saved by this version yet
    loadOldSettings();
    return;
  }
  notebook.getBytes("cfg2", &saved, sizeof(saved));

  // Only trust what we read if every value makes sense
  if (saved.format != SETTINGS_FORMAT) return;
  if (saved.pixelCount < 1 || saved.pixelCount > MAX_PIXELS) return;
  if (saved.colorOrder >= COLOR_ORDER_COUNT) return;
  if (!isSafePin(saved.pin)) return;
  settings = saved;
}

// Call this after changing a setting
void rememberToSaveSettings() {
  settingsNeedSaving = true;
  settingsChangedTime = millis();        // millis() = thousandths of a second since power-on
}

void saveSettingsIfChanged() {
  // Flash memory wears out after many writes. While someone drags a slider, the settings change
  // many times per second, so we wait until nothing has changed for 2 seconds.
  if (!settingsNeedSaving) return;
  if (millis() - settingsChangedTime < 2000) return;
  settingsNeedSaving = false;
  notebook.putBytes("cfg2", &settings, sizeof(settings));
}


// ------------------------------------------------------------------------------------------
// The name of this controller
// Every ESP32 has a unique number built in, called its MAC address. We use the last part of it,
// so two banners in the same room get different names, such as FiberBanner-A1B2.
// ------------------------------------------------------------------------------------------

char deviceName[20];         // shown in the app
char networkName[20];        // the same in lowercase, for the Wi-Fi network

void chooseDeviceName() {
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_BT);
  snprintf(deviceName, sizeof(deviceName), "FiberBanner-%02X%02X", mac[4], mac[5]);
  snprintf(networkName, sizeof(networkName), "fiberbanner-%02x%02x", mac[4], mac[5]);
}

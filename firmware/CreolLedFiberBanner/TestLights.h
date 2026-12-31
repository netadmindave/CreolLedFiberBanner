/*
  TESTLIGHTS.H
  Lets the app light any pixels it wants, for a short while.

  The app uses this for many things: finding the pixels with the camera, showing which pixels are in an area,
  measuring the current, and checking the length of the strip.

  THE CODE
    Each pixel can be one of 8 colors: red, green and blue can each be on or off. That needs 3 bits, so
    two pixels fit in one letter with 6 bits. We use the 64 letters of base64: A-Z, a-z, 0-9, + and /
    This way, a message for 350 pixels is only 175 letters long.
*/
#pragma once
#include "Settings.h"
#include "Colors.h"

bool testLightsOn = false;
int testBrightness = 255;
uint32_t testLastRequest = 0;
uint8_t testColors[MAX_PIXELS];          // 0 to 7: 4 = red, 2 = green, 1 = blue, and sums of those

// Which number (0 to 63) does this letter stand for?
int letterToNumber(char letter) {
  if (letter >= 'A' && letter <= 'Z') return letter - 'A';
  if (letter >= 'a' && letter <= 'z') return letter - 'a' + 26;
  if (letter >= '0' && letter <= '9') return letter - '0' + 52;
  if (letter == '+') return 62;
  return 63;
}

// "-" switches the test lights off. Pixels after the end of the text stay dark.
void setTestLights(const String &text) {
  testLastRequest = millis();
  testLightsOn = !(text == "-");
  memset(testColors, 0, sizeof(testColors));
  if (!testLightsOn) return;
  for (int i = 0; i < MAX_PIXELS && i / 2 < (int)text.length(); i++) {
    int number = letterToNumber(text[i / 2]);
    if (i % 2 == 0) testColors[i] = number / 8;          // the first 3 bits
    else testColors[i] = number % 8;                     // the last 3 bits
  }
}

bool isShowingTestLights() {
  // If the app has been silent for 15 seconds it is probably gone, so go back to the show
  if (millis() - testLastRequest > 15000) testLightsOn = false;
  return testLightsOn;
}

void drawTestLights() {
  for (int i = 0; i < settings.pixelCount; i++) {
    frame[i].red   = (testColors[i] & 4) ? 255 : 0;      // is the bit for red switched on?
    frame[i].green = (testColors[i] & 2) ? 255 : 0;
    frame[i].blue  = (testColors[i] & 1) ? 255 : 0;
  }
}

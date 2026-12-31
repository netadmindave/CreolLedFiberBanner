/*
  POWER.H
  Estimates how much current the banner uses, and dims the lights if that would be too much
  for the power supply.

  THE CALCULATION
    total = the ESP32  +  every pixel's chip (even when dark)  +  the light

    A color at full brightness draws a fixed current, and at half the power it draws half of that. So we only have
    to add up all colors of all pixels. You can measure the real values with a meter (see power.js in the app).
    Until then we use typical ones.
*/
#pragma once
#include "Settings.h"

// The sum of all brightness values that are sent to the strip, for each color (see LedOutput.h)
struct LightTotals {
  uint32_t red;
  uint32_t green;
  uint32_t blue;
  uint32_t white;
};

float averageMilliamps = 0;              // what the app shows
bool dimmedForPower = false;

// All results are in mA. The settings are in hundredths of a mA, for one pixel at full brightness.
float lightMilliamps(const LightTotals &totals) {
  float hundredths = totals.red / 255.0f * settings.redCurrent
                   + totals.green / 255.0f * settings.greenCurrent
                   + (totals.blue + totals.white) / 255.0f * settings.blueCurrent;
  return hundredths / 100;
}

float darkMilliamps() {
  return settings.espMilliamps + settings.pixelCount * settings.idleCurrent / 100.0f;
}

// Returns by how much to dim: 1 = not at all, 0.5 = to half of the power
float calculateDimming(const LightTotals &totals) {
  // Use at most 80% of what the supply can do. A supply that always runs at its limit gets hot.
  float allowed = settings.supplyMilliamps * 0.8f - darkMilliamps();
  allowed = max(allowed, 10.0f);         // always leave a little light, so you can see that it works
  float needed = lightMilliamps(totals) * 1.1f;          // 10% extra, because no two pixels are the same
  float dimming = 1;
  if (needed > allowed) dimming = allowed / needed;
  dimmedForPower = (dimming < 1);

  // Average over about a second, so that the number in the app does not jump around
  float now = darkMilliamps() + lightMilliamps(totals) * dimming;
  averageMilliamps += (now - averageMilliamps) * 0.02f;
  return dimming;
}

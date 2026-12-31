/*
  COLORS.H
  What a color is, and a few things you can do with colors.

  THE MAIN IDEA OF THIS WHOLE PROGRAM
    "frame" is a list with one color for each pixel. It is like one picture in a movie.
    About 60 times per second we fill in the whole list again, slightly differently each time,
    and your eye sees smooth motion.
*/
#pragma once
#include "Settings.h"
#include <math.h>

// A color is three numbers from 0 (off) to 255 (full)
struct Color {
  uint8_t red;
  uint8_t green;
  uint8_t blue;
};

const Color BLACK = {0, 0, 0};

Color frame[MAX_PIXELS];     // the picture we are drawing

// Turns a text such as "FF6A00" into a color: two digits each for red, green and blue
Color colorFromText(const String &text) {
  uint32_t rgb = strtoul(text.c_str(), NULL, 16);        // 16 = hexadecimal, where digits go from 0 to F
  Color color;
  color.red   = (rgb >> 16) & 255;                       // ">> 16" moves the number 16 bits to the right,
  color.green = (rgb >> 8) & 255;                        // just as dropping digits from 123456 can leave 12
  color.blue  = rgb & 255;
  return color;
}

// Keeps a number between 0 and 1
float limit01(float value) {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

// Only the part after the decimal point: 2.7 becomes 0.7. For negative numbers, -0.3 becomes 0.7.
float fraction(float value) {
  return value - floorf(value);
}

// Makes a color darker. brightness goes from 0 (black) to 1 (no change).
Color dim(Color color, float brightness) {
  brightness = limit01(brightness);
  Color result;
  result.red   = color.red * brightness + 0.5f;          // + 0.5 rounds to the nearest whole number
  result.green = color.green * brightness + 0.5f;
  result.blue  = color.blue * brightness + 0.5f;
  return result;
}

// Blends two colors. amount 0 gives all of a, 1 gives all of b, and 0.5 is halfway.
Color mix(Color a, Color b, float amount) {
  amount = limit01(amount);
  Color result;
  result.red   = a.red   + (b.red   - a.red)   * amount + 0.5f;
  result.green = a.green + (b.green - a.green) * amount + 0.5f;
  result.blue  = a.blue  + (b.blue  - a.blue)  * amount + 0.5f;
  return result;
}

// Scrambles a number into another one that looks random. The same input always gives the same
// output, so a pixel can "remember" its random choice without us having to store it.
uint32_t scramble(uint32_t x) {
  x = x ^ (x >> 16);
  x = x * 0x7feb352d;
  x = x ^ (x >> 15);
  x = x * 0x846ca68b;
  x = x ^ (x >> 16);
  return x;
}

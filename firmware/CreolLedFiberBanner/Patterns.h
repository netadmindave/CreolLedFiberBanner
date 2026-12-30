/*
  PATTERNS.H
  The built-in animations.

  THE MAIN IDEA
    "frame" is a list with one color for each pixel. It is like one picture in a movie.
    About 60 times per second we fill in the whole list again, slightly differently each time,
    and your eye sees smooth motion.

  TO ADD YOUR OWN PATTERN
    1. Write a function that sets every pixel, like drawSolid() below.
    2. Add its name to the END of PATTERN_LIST.
    3. Add it to drawPattern() at the bottom of this file.
    The app finds the new pattern by itself.
*/
#pragma once
#include "Settings.h"
#include <math.h>


// ------------------------------------------------------------------------------------------
// The list of patterns
// The letters after the colon tell the app which controls to show:
//   c = color 1    d = color 2    s = speed    z = size    r = reverse
// ------------------------------------------------------------------------------------------

const char *PATTERN_LIST[] = {
  "Solid:c",          // 0
  "Gradient:cdsr",    // 1
  "Breathe:cs",       // 2
  "Blink:cds",        // 3
  "Rainbow:szr",      // 4
  "Wipe:cdsr",        // 5
  "Chase:cdszr",      // 6
  "Scanner:csz",      // 7
  "Comet:cszr",       // 8
  "Waves:cdszr",      // 9
  "Stripes:cdszr",    // 10
  "Twinkle:cdsz",     // 11
  "Confetti:sz",      // 12
  "Fire:szr",         // 13
  "Strip test:",      // 14
  "My picture:s"      // 15, made in the app (see Pictures.h)
};
const int PATTERN_COUNT = sizeof(PATTERN_LIST) / sizeof(PATTERN_LIST[0]);
#define PATTERN_PICTURE 15


// ------------------------------------------------------------------------------------------
// Colors
// ------------------------------------------------------------------------------------------

// A color is three numbers from 0 (off) to 255 (full)
struct Color {
  uint8_t red;
  uint8_t green;
  uint8_t blue;
};

Color frame[MAX_PIXELS];     // the picture we are drawing

const Color BLACK = {0, 0, 0};

// Turns 0xRRGGBB into its three parts. ">> 16" moves the number 16 bits to the right,
// which leaves only the red part, just as dropping digits from 123456 can leave 12.
Color toColor(uint32_t rgb) {
  Color color;
  color.red   = (rgb >> 16) & 255;
  color.green = (rgb >> 8) & 255;
  color.blue  = rgb & 255;
  return color;
}

// Keeps a number between 0 and 1
float limit01(float value) {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

// Sets one pixel. brightness goes from 0 (dark) to 1 (the full color).
void setPixel(int i, Color color, float brightness) {
  brightness = limit01(brightness);
  frame[i].red   = color.red * brightness;
  frame[i].green = color.green * brightness;
  frame[i].blue  = color.blue * brightness;
}

// Blends two colors. amount 0 gives all of a, 1 gives all of b, and 0.5 is halfway.
Color mix(Color a, Color b, float amount) {
  amount = limit01(amount);
  Color result;
  result.red   = a.red   + (b.red   - a.red)   * amount + 0.5;     // + 0.5 rounds to the nearest number
  result.green = a.green + (b.green - a.green) * amount + 0.5;
  result.blue  = a.blue  + (b.blue  - a.blue)  * amount + 0.5;
  return result;
}

// Picks a color from the rainbow. 0 is red, 1/3 is green, 2/3 is blue, and 1 is red again.
Color rainbowColor(float position) {
  position = position - floorf(position);          // keep only the part after the decimal point
  float h = position * 6;                          // the rainbow has 6 equal sections
  Color color;
  color.red   = limit01(fabsf(h - 3) - 1) * 255;
  color.green = limit01(2 - fabsf(h - 2)) * 255;
  color.blue  = limit01(2 - fabsf(h - 4)) * 255;
  return color;
}


// ------------------------------------------------------------------------------------------
// Time
// "animationTime" grows steadily, faster when the speed setting is higher.
// Every pattern works out its picture from this one number. Because we ADD to it rather than
// calculate it from the clock, changing the speed never makes the animation jump.
// ------------------------------------------------------------------------------------------

double animationTime = 0;

void advanceAnimationTime(float seconds) {
  // Speed 1 gives about 0.05 cycles per second and speed 100 gives 4. An exponential curve makes
  // each step of the slider feel equally big.
  double cyclesPerSecond = 0.05 * exp(settings.speed / 100.0 * 4.382);
  animationTime += seconds * cyclesPerSecond;
}

// Goes from 0 up to 1, then starts again at 0, like the second hand of a clock.
// A smaller rate gives a slower cycle.
float cycle(double rate) {
  double t = animationTime * rate;
  return t - floor(t);
}

// The size setting, as a number from 0.01 to 1
float sizeSetting() {
  return settings.size / 100.0;
}


// ------------------------------------------------------------------------------------------
// The patterns
// In all of them, "i" is the pixel's number. The first pixel is 0.
// ------------------------------------------------------------------------------------------

// Every pixel gets the same color. The simplest possible pattern.
void drawSolid() {
  Color color1 = toColor(settings.color1);
  for (int i = 0; i < settings.pixelCount; i++) {
    setPixel(i, color1, 1);
  }
}

// Fades from color 1 to color 2 and back along the strip, and slides along
void drawGradient() {
  Color color1 = toColor(settings.color1);
  Color color2 = toColor(settings.color2);
  float shift = cycle(0.25);
  for (int i = 0; i < settings.pixelCount; i++) {
    float position = (float)i / settings.pixelCount * 0.5 - shift + 1;
    position = position - floorf(position);        // 0 to 1
    float amount = position * 2;                   // 0 to 2
    if (amount > 1) amount = 2 - amount;           // up to 1, then back down to 0
    setPixel(i, mix(color1, color2, amount), 1);
  }
}

// The whole strip gets slowly brighter and dimmer
void drawBreathe() {
  Color color1 = toColor(settings.color1);
  float angle = cycle(0.5) * 2 * PI;               // once around a circle
  float wave = 0.5 - 0.5 * cosf(angle);            // a smooth curve from 0 to 1 and back
  float brightness = 0.04 + 0.96 * wave;           // never completely dark
  for (int i = 0; i < settings.pixelCount; i++) {
    setPixel(i, color1, brightness);
  }
}

// Switches between the two colors. Kept slow (at most 2 cycles per second) because
// fast flashing can trigger seizures in some people.
void drawBlink() {
  Color color = toColor(settings.color1);
  if (cycle(0.5) >= 0.5) color = toColor(settings.color2);
  for (int i = 0; i < settings.pixelCount; i++) {
    setPixel(i, color, 1);
  }
}

// A moving rainbow. Size sets how many pixels one full rainbow covers.
void drawRainbow() {
  float pixelsPerRainbow = 6 + sizeSetting() * sizeSetting() * 294;
  float shift = cycle(0.5);
  for (int i = 0; i < settings.pixelCount; i++) {
    setPixel(i, rainbowColor(i / pixelsPerRainbow - shift + 1), 1);
  }
}

// Color 1 fills the strip from the start, then color 2 fills over it
void drawWipe() {
  Color newColor = toColor(settings.color1);
  Color oldColor = toColor(settings.color2);
  float progress = cycle(0.25) * 2;                // first half: 0 to 1, second half: 1 to 2
  if (progress >= 1) {                             // second half, so swap the colors
    progress = progress - 1;
    newColor = toColor(settings.color2);
    oldColor = toColor(settings.color1);
  }
  float edge = progress * settings.pixelCount;     // how far the new color has come
  for (int i = 0; i < settings.pixelCount; i++) {
    setPixel(i, mix(oldColor, newColor, edge - i), 1);
  }
}

// Short dashes of color 1 move over a dim background of color 2
void drawChase() {
  Color color1 = toColor(settings.color1);
  Color background = mix(BLACK, toColor(settings.color2), 0.25);
  int dashLength = 1 + (int)(sizeSetting() * 9);
  int spacing = dashLength * 3;                    // one dash, then a gap twice as long
  float shift = fmod(animationTime * 6, spacing);  // fmod is the remainder after division
  for (int i = 0; i < settings.pixelCount; i++) {
    float x = fmodf(i - shift + spacing, spacing); // where this pixel is within its dash and gap
    float amount;
    if (x < 1) amount = x;                         // the soft front edge of the dash
    else if (x <= dashLength) amount = 1;          // inside the dash
    else amount = dashLength + 1 - x;              // the soft back edge, then the gap
    setPixel(i, mix(background, color1, amount), 1);
  }
}

// A glowing dot bounces from one end to the other. Size sets how wide the glow is.
void drawScanner() {
  Color color1 = toColor(settings.color1);
  int lastPixel = settings.pixelCount - 1;
  float progress = cycle(0.5) * 2;                 // 0 to 1 on the way out, 1 to 2 on the way back
  if (progress > 1) progress = 2 - progress;
  float dotPosition = progress * lastPixel;
  float glowWidth = 1 + sizeSetting() * settings.pixelCount * 0.25;
  for (int i = 0; i < settings.pixelCount; i++) {
    float distance = fabsf(i - dotPosition);
    float glow = limit01(1 - distance / glowWidth);
    setPixel(i, color1, glow * glow);              // squaring makes the glow fade out more naturally
  }
}

// A bright head with a fading tail. Size sets the length of the tail.
void drawComet() {
  Color color1 = toColor(settings.color1);
  float tailLength = 2 + sizeSetting() * settings.pixelCount * 0.6;
  // The head travels past the end, so the tail can leave the strip before the next comet starts
  float headPosition = cycle(0.5) * (settings.pixelCount + tailLength);
  for (int i = 0; i < settings.pixelCount; i++) {
    float distanceBehind = headPosition - i;
    float glow;
    if (distanceBehind < 0) glow = limit01(1 + distanceBehind);     // just ahead of the head
    else glow = limit01(1 - distanceBehind / tailLength);           // in the tail
    setPixel(i, color1, glow * glow);
  }
}

// Two waves of different lengths move in opposite directions. Where they add up, color 2 wins.
void drawWaves() {
  Color color1 = toColor(settings.color1);
  Color color2 = toColor(settings.color2);
  float waveLength = 6 + sizeSetting() * 60;
  float angle1 = cycle(0.5) * 2 * PI;
  float angle2 = cycle(0.3) * 2 * PI;
  for (int i = 0; i < settings.pixelCount; i++) {
    float wave1 = sinf(i / waveLength * 2 * PI - angle1);
    float wave2 = sinf(i / (waveLength * 1.7) * 2 * PI + angle2);
    float amount = 0.5 + (wave1 + wave2) * 0.25;   // the sum goes from -2 to 2, so this goes from 0 to 1
    setPixel(i, mix(color1, color2, amount), 1);
  }
}

// Moving stripes, like a candy cane. Size sets their width.
void drawStripes() {
  Color color1 = toColor(settings.color1);
  Color color2 = toColor(settings.color2);
  int width = 1 + (int)(sizeSetting() * 29);
  float shift = fmod(animationTime * 6, 2.0 * width);
  for (int i = 0; i < settings.pixelCount; i++) {
    float x = fmodf(i - shift + 2 * width, 2 * width);
    if (x < width) setPixel(i, color1, 1);
    else setPixel(i, color2, 1);
  }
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

// Pixels light up and fade at random. Size sets how many are lit at once.
// Used for both Twinkle (your two colors) and Confetti (random colors).
void drawTwinkle(bool randomColors) {
  for (int i = 0; i < settings.pixelCount; i++) {
    // Each pixel runs on its own clock, so they do not all blink together
    double pixelTime = animationTime * 0.6 + (scramble(i + 1) & 0xFFFF) / 65536.0;
    uint32_t turn = (uint32_t)pixelTime;           // counts this pixel's turns: 0, 1, 2...
    float progress = pixelTime - floor(pixelTime); // 0 to 1 within the current turn

    // Roll the dice once per turn
    uint32_t dice = scramble(turn * 7919 + i * 104729 + 17);
    int chanceRoll = dice & 255;                   // decides if the pixel lights up
    int colorRoll = (dice >> 8) & 255;             // decides its color

    float glow = 0;
    if (chanceRoll < 12 + sizeSetting() * 200) glow = sinf(progress * PI);     // up and down again

    Color color;
    if (randomColors) color = rainbowColor(colorRoll / 256.0);
    else if (colorRoll % 2 == 1) color = toColor(settings.color1);
    else color = toColor(settings.color2);
    setPixel(i, color, glow * glow);
  }
}

// Fire: we keep a temperature for every pixel and imitate what real flames do.
// Size sets how high the flames reach.
uint8_t heat[MAX_PIXELS];                          // 0 = cold, 255 = hottest
double fireStepsDue = 0;

void burnOneStep() {
  int count = settings.pixelCount;

  // 1. Everything cools down a little, by a random amount
  int cooling = 2 + (int)((1.05f - sizeSetting()) * 900 / (count + 5));
  for (int i = 0; i < count; i++) {
    int loss = random(0, cooling + 1);
    if (heat[i] > loss) heat[i] = heat[i] - loss;
    else heat[i] = 0;
  }

  // 2. Heat rises: each pixel takes on the average heat of the pixels below it
  for (int i = count - 1; i >= 2; i--) {
    heat[i] = (heat[i - 1] + heat[i - 2] + heat[i - 2]) / 3;
  }

  // 3. About half the time, a new spark appears near the bottom
  if (random(255) < 130) {
    int sparkArea = min(count, 7);
    int i = random(0, sparkArea);
    int hotter = heat[i] + random(160, 255);
    heat[i] = min(hotter, 255);
  }
}

// Hotter pixels go from black through red and yellow to white
Color heatColor(uint8_t temperature) {
  int t = temperature * 3;                         // 0 to 765, which is three ranges of 255
  if (t <= 255) return {(uint8_t)t, 0, 0};                             // black to red
  if (t <= 510) return {255, (uint8_t)(t - 255), 0};                   // red to yellow
  return {255, 255, (uint8_t)((t - 510) / 2)};                         // yellow toward white
}

void drawFire(float seconds) {
  // The fire moves in steps, 15 to 75 per second depending on the speed setting
  fireStepsDue += seconds * (15 + settings.speed * 0.6);
  int steps = (int)fireStepsDue;
  fireStepsDue -= steps;                           // keep the leftover fraction for next time
  if (steps > 4) steps = 4;
  for (int step = 0; step < steps; step++) burnOneStep();

  for (int i = 0; i < settings.pixelCount; i++) frame[i] = heatColor(heat[i]);
}

// Helps you set up a strip: the first pixel is green, the last is red, every 10th is blue,
// and the others are dim white
void drawStripTest() {
  const Color DIM_WHITE = {48, 48, 48};
  const Color GREEN = {0, 255, 0};
  const Color RED = {255, 0, 0};
  const Color BLUE = {0, 0, 255};
  int lastPixel = settings.pixelCount - 1;

  for (int i = 0; i < settings.pixelCount; i++) {
    bool isTenth = (i % 10 == 9);                  // % is the remainder: 9, 19, 29... leave 9
    if (isTenth) frame[i] = BLUE;
    else frame[i] = DIM_WHITE;
  }
  frame[lastPixel] = RED;
  frame[0] = GREEN;
}


// ------------------------------------------------------------------------------------------
// Choosing which pattern to draw
// ------------------------------------------------------------------------------------------

void drawPattern(float seconds) {
  advanceAnimationTime(seconds);
  switch (settings.pattern) {
    case 0:  drawSolid();        break;
    case 1:  drawGradient();     break;
    case 2:  drawBreathe();      break;
    case 3:  drawBlink();        break;
    case 4:  drawRainbow();      break;
    case 5:  drawWipe();         break;
    case 6:  drawChase();        break;
    case 7:  drawScanner();      break;
    case 8:  drawComet();        break;
    case 9:  drawWaves();        break;
    case 10: drawStripes();      break;
    case 11: drawTwinkle(false); break;
    case 12: drawTwinkle(true);  break;
    case 13: drawFire(seconds);  break;
    default: drawStripTest();    break;
  }
}

// Called when a different pattern is chosen, so that it begins at its beginning
void restartPattern() {
  animationTime = 0;
  memset(heat, 0, sizeof(heat));                   // the fire starts cold
}


// ------------------------------------------------------------------------------------------
// Mapping
// To find out where each pixel's fibers end, the app lights one pixel at a time and looks for
// it with the camera. These functions do the lighting.
// ------------------------------------------------------------------------------------------

#define MAPPING_OFF      -3    // not mapping, show the normal pattern
#define MAPPING_ALL_LIT  -2
#define MAPPING_ALL_DARK -1    // 0 or more means "light only this pixel"

int mappingPixel = MAPPING_OFF;
int mappingBrightness = 255;
uint32_t mappingLastRequest = 0;

void lightForMapping(int pixel) {
  mappingPixel = pixel;
  mappingLastRequest = millis();
}

bool isMapping() {
  // If the app has been silent for 15 seconds it is probably gone, so go back to the pattern
  bool silent = millis() - mappingLastRequest > 15000;
  if (silent) mappingPixel = MAPPING_OFF;
  return mappingPixel != MAPPING_OFF;
}

void drawMappingLight() {
  const Color WHITE = {255, 255, 255};
  for (int i = 0; i < settings.pixelCount; i++) {
    bool lit = (mappingPixel == MAPPING_ALL_LIT || mappingPixel == i);
    if (lit) frame[i] = WHITE;
    else frame[i] = BLACK;
  }
}

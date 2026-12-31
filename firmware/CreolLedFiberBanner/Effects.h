/*
  EFFECTS.H
  The moving effects. START HERE, it is the most fun.

  THE IDEA
    An effect is a function that answers one question: "What color is this pixel right now?"
    We ask it for every pixel, about 60 times per second. It gets:

      part     what you chose in the app: the colors, the speed, the size...
      place    where the pixel is along the effect. For a sweep, 0 is where the sweep begins and 1 is where
               it ends. Swirl and Ripple use the angle and the distance from the center instead.
      i        the pixel's number. Only used to give each pixel its own random choices.

  TO ADD YOUR OWN
    1. Write a function like the ones below.
    2. Add its name to the END of EFFECT_NAMES, and the function to effectColor().
    3. Do the same in effects.js in the app, so that it shows up there. It has the same functions in JavaScript.
*/
#pragma once
#include "Colors.h"
#include "Layout.h"

const char *EFFECT_NAMES[] = {"dark", "solid", "breathe", "fade", "flow", "stripes", "beam", "bounce",
                              "wipe", "twinkle", "random", "flicker", "swirl", "ripple"};
const int EFFECT_COUNT = sizeof(EFFECT_NAMES) / sizeof(EFFECT_NAMES[0]);
#define EFFECT_SWIRL  12
#define EFFECT_RIPPLE 13

#define MAX_COLORS 8

// One part of a sequence: one or more areas of the banner that show the same effect together
struct Part {
  uint64_t areas;            // which areas. Each area is one bit: bit 0 is the background, bit 1 is area 1...
  uint8_t  effect;           // its position in EFFECT_NAMES
  uint8_t  colorCount;
  Color    colors[MAX_COLORS];
  uint8_t  speed;            // 1 to 100
  uint8_t  size;             // 1 to 100 (what it means depends on the effect)
  uint8_t  brightness;       // 0 to 100
  uint8_t  direction;        // its position in DIRECTIONS (see Show.h)
  double   time;             // how far the effect has come, in cycles
};


// ------------------------------------------------------------------------------------------
// Time
// "part.time" grows steadily, faster when the speed is higher. Because we ADD to it rather than
// calculate it from the clock, changing the speed never makes the effect jump.
// ------------------------------------------------------------------------------------------

void advanceTime(Part &part, float seconds) {
  // Speed 1 gives about 0.05 cycles per second and speed 100 gives 4. An exponential curve makes
  // each step of the slider feel equally big.
  part.time += seconds * 0.05 * exp(part.speed / 100.0 * 4.382);
}

// Goes from 0 up to 1 and then starts again, like the second hand of a clock. A smaller rate is slower.
float cycle(const Part &part, float rate) {
  double t = part.time * rate;
  return t - floor(t);
}

// Counts how many times cycle() has started again: 0, 1, 2...
uint32_t turns(const Part &part, float rate) {
  return (uint32_t)(part.time * rate);
}

// Goes smoothly from 0 to 1 and back while "position" goes from 0 to 1
float hill(float position) {
  return 0.5f - 0.5f * cosf(position * 2 * (float)PI);
}


// ------------------------------------------------------------------------------------------
// Choosing from the colors of a part
// ------------------------------------------------------------------------------------------

// The colors in turn. After the last one comes the first again.
Color pickColor(const Part &part, uint32_t number) {
  return part.colors[number % part.colorCount];
}

// Blends from one color into the next. position 0 to 1 goes through all of them once.
Color blendColors(const Part &part, float position) {
  float p = fraction(position) * part.colorCount;        // for example 2.3 = 30% of the way from color 2 to 3
  int number = (int)p;
  return mix(pickColor(part, number), pickColor(part, number + 1), p - number);
}

// How often the colors repeat across the area. Size 1 = about 4 times, 50 = once, 100 = only a quarter.
float repeats(const Part &part) {
  return powf(2, (50 - part.size) / 25.0f);
}


// ------------------------------------------------------------------------------------------
// The effects
// ------------------------------------------------------------------------------------------

Color solidEffect(const Part &part) {
  return part.colors[0];
}

// Gets slowly brighter and dimmer. Every breath takes the next color.
Color breatheEffect(const Part &part) {
  Color color = pickColor(part, turns(part, 0.5));
  return dim(color, 0.04f + 0.96f * hill(cycle(part, 0.5)));         // never completely dark
}

// Everything slowly changes from one color to the next
Color fadeEffect(const Part &part) {
  return blendColors(part, cycle(part, 0.5f / part.colorCount));
}

// The colors blend into each other and glide across. With rainbow colors, this is a moving rainbow.
Color flowEffect(const Part &part, float place) {
  return blendColors(part, place * repeats(part) - cycle(part, 0.5));
}

// The same with sharp edges
Color stripesEffect(const Part &part, float place) {
  float position = fraction(place * repeats(part) - cycle(part, 0.5));
  return pickColor(part, (uint32_t)(position * part.colorCount));
}

// How bright is a soft beam of light here, if the middle of the beam is at "middle"?
float beamLight(const Part &part, float place, float middle) {
  float reach = 0.05f + part.size / 100.0f * 0.6f;       // how far its light reaches
  return limit01(1 - fabsf(place - middle) / reach);
}

// A beam of color 1 travels across color 2. It begins and ends just outside of the area.
Color beamEffect(const Part &part, float place) {
  float reach = 0.05f + part.size / 100.0f * 0.6f;
  float middle = -reach + cycle(part, 0.5) * (1 + 2 * reach);
  return mix(pickColor(part, 1), pickColor(part, 0), beamLight(part, place, middle));
}

// The same beam, but it goes back and forth
Color bounceEffect(const Part &part, float place) {
  float middle = hill(cycle(part, 0.5));
  return mix(pickColor(part, 1), pickColor(part, 0), beamLight(part, place, middle));
}

// Each color in turn fills the area from one side to the other
Color wipeEffect(const Part &part, float place) {
  const float softEdge = 0.15;
  uint32_t turn = turns(part, 0.5);
  float progress = cycle(part, 0.5) * (1 + softEdge);                // where the edge is now
  float filled = limit01((progress - place) / softEdge);             // 1 = the edge has passed this place
  Color newColor = pickColor(part, turn);
  Color oldColor = pickColor(part, turn + part.colorCount - 1);      // the color before this one
  return mix(oldColor, newColor, filled);
}

// Lights sparkle at random moments. Size sets how many are lit at once.
Color twinkleEffect(const Part &part, int i) {
  // Each pixel runs on its own clock, so they do not all blink together
  float ownTime = cycle(part, 0.6) + (scramble(i + 1) & 0xFFFF) / 65536.0f;
  uint32_t turn = turns(part, 0.6) + (uint32_t)ownTime;
  float progress = fraction(ownTime);

  uint32_t dice = scramble(turn * 7919 + i * 104729 + 17);           // roll the dice once per turn
  int chanceRoll = dice & 255;                                       // decides if the pixel lights up
  int colorRoll = (dice >> 8) & 255;                                 // decides its color
  if (chanceRoll >= 12 + part.size * 2) return BLACK;
  return dim(pickColor(part, colorRoll), hill(progress));
}

// Every light fades from one random color to the next
Color randomEffect(const Part &part, int i) {
  float ownTime = cycle(part, 0.5) + (scramble(i + 1) & 0xFFFF) / 65536.0f;
  uint32_t turn = turns(part, 0.5) + (uint32_t)ownTime;
  Color now = pickColor(part, scramble(turn * 7919 + i * 104729) >> 8);
  Color next = pickColor(part, scramble((turn + 1) * 7919 + i * 104729) >> 8);
  return mix(now, next, fraction(ownTime));
}

// An uneven flicker, like candles. Adding waves of very different lengths never looks regular.
Color flickerEffect(const Part &part, int i) {
  uint32_t dice = scramble(i + 1);
  float start = (dice & 0xFFFF) / 65536.0f;
  float uneven = (hill(cycle(part, 1.0) + start) + hill(cycle(part, 1.7) + start * 3)
                  + hill(cycle(part, 2.9) + start * 7)) / 3;
  return dim(pickColor(part, dice >> 16), 0.25f + 0.75f * uneven);
}

// The colors turn around the center like a pinwheel. Here, place is the angle.
Color swirlEffect(const Part &part, float place) {
  return blendColors(part, place - cycle(part, 0.5));
}

// Rings spread out, like when a stone falls into a pond. Here, place is the distance from the center.
Color rippleEffect(const Part &part, float place) {
  return blendColors(part, place * 1.5f * repeats(part) - cycle(part, 0.5));
}

Color effectColor(const Part &part, float place, int i) {
  if (part.colorCount == 0) return BLACK;
  Color color = BLACK;
  switch (part.effect) {                                 // the numbers are the positions in EFFECT_NAMES
    case 1:  color = solidEffect(part);          break;
    case 2:  color = breatheEffect(part);        break;
    case 3:  color = fadeEffect(part);           break;
    case 4:  color = flowEffect(part, place);    break;
    case 5:  color = stripesEffect(part, place); break;
    case 6:  color = beamEffect(part, place);    break;
    case 7:  color = bounceEffect(part, place);  break;
    case 8:  color = wipeEffect(part, place);    break;
    case 9:  color = twinkleEffect(part, i);     break;
    case 10: color = randomEffect(part, i);      break;
    case 11: color = flickerEffect(part, i);     break;
    case 12: color = swirlEffect(part, place);   break;
    case 13: color = rippleEffect(part, place);  break;
  }
  if (part.brightness < 100) color = dim(color, part.brightness / 100.0f);
  return color;
}

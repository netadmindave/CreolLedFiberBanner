/*
  SHOW.H
  Your areas and sequences: which pixels belong together, and what they do.

    AREA       a group of pixels with a name, such as "Letters"
    SEQUENCE   says for every area which effect it shows. You choose one in the app, and it plays.
    PART       one line of a sequence: one or more areas that show one effect together

  THE SHOW FILE is text with one item per line. The first letter says what the line is about:

      a,1,Letters,0-20+25+30-41                 area 1 has pixels 0 to 20, 25, and 30 to 41
      s,1,White%20with%20a%20beam               sequence 1 begins here (%20 is a space)
      p,1,beam,own,FFFFFF+505050,35,40,100,right
      p,0,flow,rainbow,FF0000+FFFF00+00FF00,30,50,100,auto

  A part has: areas, effect, color set, colors, speed, size, brightness, direction.
  Area 0 is the background: every pixel that is not in any area. An area that a sequence does
  not mention looks like the background.
*/
#pragma once
#include "Settings.h"
#include "Colors.h"
#include "Storage.h"
#include "Layout.h"
#include "Effects.h"

#define MAX_AREAS 32
#define MAX_PARTS (MAX_AREAS + 1)        // one more for the background
#define NO_PART   255

// Your first sequences, until you make your own
const char *FIRST_SHOW =
  "s,1,Rainbow\n"
  "p,0,flow,rainbow,FF0000+FFFF00+00FF00+00FFFF+0000FF+FF00FF,30,50,100,auto\n"
  "s,2,White%20with%20a%20beam\n"
  "p,0,beam,own,FFFFFF+505050,35,40,100,auto\n"
  "s,3,UCF\n"
  "p,0,wipe,ucf,FFC904+FFFFFF,25,50,100,auto\n"
  "s,4,Christmas\n"
  "p,0,random,christmas,FF0000+00FF00+FFFFFF,30,50,100,auto\n";

// Each direction is an arrow: how far it goes to the right (x) and down (y).
// 0.707 is the square root of 1/2, which makes the diagonal arrows just as long as the others.
struct Direction {
  const char *name;
  float x;
  float y;
};
const Direction DIRECTIONS[] = {
  {"auto", 0, 0},                        // follows the longest side
  {"right", 1, 0},  {"left", -1, 0},  {"down", 0, 1},  {"up", 0, -1},
  {"downright", 0.707, 0.707},  {"upright", 0.707, -0.707},
  {"downleft", -0.707, 0.707},  {"upleft", -0.707, -0.707}
};
const int DIRECTION_COUNT = 9;

struct Sequence {
  int partCount;
  Part parts[MAX_PARTS];
  uint8_t partOf[MAX_PIXELS];            // which part each pixel belongs to
  float place[MAX_PIXELS];               // where each pixel is along its part's effect
};

Sequence current;                        // what is showing now
Sequence previous;                       // what was showing before, while we fade from one to the other
uint8_t areaOf[MAX_PIXELS];              // which area each pixel belongs to


// ------------------------------------------------------------------------------------------
// Taking texts apart
// ------------------------------------------------------------------------------------------

// Gets one item from a list. itemFromList("7,20,300", ',', 1) gives "20".
String itemFromList(const String &list, char separator, int position) {
  int start = 0;
  for (int i = 0; i < position; i++) {
    int end = list.indexOf(separator, start);
    if (end < 0) return "";                              // the list is shorter than that
    start = end + 1;
  }
  int end = list.indexOf(separator, start);
  if (end < 0) end = list.length();
  return list.substring(start, end);
}

// Reads a whole number and makes sure it is within the allowed range
int numberBetween(const String &text, int smallest, int largest) {
  return constrain(text.toInt(), smallest, largest);
}

// Reads a part, such as "0,flow,rainbow,FF0000+00FF00,30,50,100,auto". Its time stays as it was.
void readPart(const String &text, Part &part) {
  part.areas = 0;
  String areaList = itemFromList(text, ',', 0);
  for (int i = 0; i < MAX_PARTS; i++) {
    String area = itemFromList(areaList, '+', i);
    if (area == "") break;
    part.areas |= 1ULL << numberBetween(area, 0, MAX_AREAS);         // switches on the bit for this area
  }

  part.effect = 0;
  String effect = itemFromList(text, ',', 1);
  for (int i = 0; i < EFFECT_COUNT; i++) {
    if (effect == EFFECT_NAMES[i]) part.effect = i;
  }

  // Item 2 is the name of the color set. Only the app uses that.
  part.colorCount = 0;
  String colorList = itemFromList(text, ',', 3);
  for (int i = 0; i < MAX_COLORS; i++) {
    String color = itemFromList(colorList, '+', i);
    if (color == "") break;
    part.colors[i] = colorFromText(color);
    part.colorCount++;
  }

  part.speed = numberBetween(itemFromList(text, ',', 4), 1, 100);
  part.size = numberBetween(itemFromList(text, ',', 5), 1, 100);
  part.brightness = numberBetween(itemFromList(text, ',', 6), 0, 100);

  part.direction = 0;
  String direction = itemFromList(text, ',', 7);
  for (int i = 0; i < DIRECTION_COUNT; i++) {
    if (direction == DIRECTIONS[i].name) part.direction = i;
  }
}


// ------------------------------------------------------------------------------------------
// Areas
// ------------------------------------------------------------------------------------------

// Reads a line such as "a,1,Letters,0-20+25"
void readArea(const String &line) {
  int area = numberBetween(itemFromList(line, ',', 1), 1, MAX_AREAS);
  String ranges = itemFromList(line, ',', 3);
  int start = 0;
  while (start < (int)ranges.length()) {
    int end = ranges.indexOf('+', start);
    if (end < 0) end = ranges.length();
    String range = ranges.substring(start, end);         // "0-20", or just "25"
    start = end + 1;

    int dash = range.indexOf('-');
    int first = range.toInt();
    int last = (dash < 0) ? first : range.substring(dash + 1).toInt();
    for (int i = max(first, 0); i <= last && i < MAX_PIXELS; i++) areaOf[i] = area;
  }
}

void loadAreas() {
  memset(areaOf, 0, sizeof(areaOf));     // everything belongs to the background, unless we read otherwise
  if (!storageReady || showFile.number == 0) return;
  File file = LittleFS.open(showFile.path, "r");
  while (file && file.available()) {
    String line = file.readStringUntil('\n');
    if (line.length() > 0 && line[0] == 'a') readArea(line);
  }
}

// Makes sure that there is a show file, even on a brand-new controller
void prepareShow() {
  if (!storageReady || showFile.number != 0) return;
  File file = LittleFS.open(showFile.path, "w");
  file.write((const uint8_t *)FIRST_SHOW, strlen(FIRST_SHOW));
  file.close();
  setFileNumber(showFile, 1);            // 1 tells the app that these are not your own yet
}


// ------------------------------------------------------------------------------------------
// Where is each pixel along its effect?
// This is the same for the whole time that a sequence plays, so we only calculate it once.
// ------------------------------------------------------------------------------------------

// How far along an arrow is this pixel? (In mathematics, this is called the dot product.)
float distanceAlong(int i, const Direction &direction) {
  return pixelX[i] * direction.x + pixelY[i] * direction.y;
}

void placePixelsOfPart(Sequence &sequence, int partNumber) {
  const Part &part = sequence.parts[partNumber];

  // The smallest rectangle around all pixels of this part
  float left = 1e9, right = -1e9, top = 1e9, bottom = -1e9;          // 1e9 = 1 with 9 zeros
  for (int i = 0; i < settings.pixelCount; i++) {
    if (sequence.partOf[i] != partNumber) continue;
    left = min(left, pixelX[i]);
    right = max(right, pixelX[i]);
    top = min(top, pixelY[i]);
    bottom = max(bottom, pixelY[i]);
  }
  float longest = max(max(right - left, bottom - top), 0.001f);

  Direction direction = DIRECTIONS[part.direction];
  if (part.direction == 0) direction = DIRECTIONS[bottom - top > right - left ? 3 : 1];        // down or right

  // Where does the sweep begin and end?
  float first = 1e9, last = -1e9;
  for (int i = 0; i < settings.pixelCount; i++) {
    if (sequence.partOf[i] != partNumber) continue;
    first = min(first, distanceAlong(i, direction));
    last = max(last, distanceAlong(i, direction));
  }
  // Lights that are almost in line should light up together. Without a minimum length, sweeping
  // sideways over an upright strip would turn tiny errors in the map into a random order.
  float length = max(last - first, longest * 0.3f);
  float start = (first + last) / 2 - length / 2;

  for (int i = 0; i < settings.pixelCount; i++) {
    if (sequence.partOf[i] != partNumber) continue;
    float x = (pixelX[i] - (left + right) / 2) / longest * 2;        // from the center, -1 to 1
    float y = (pixelY[i] - (top + bottom) / 2) / longest * 2;
    float distance = sqrtf(x * x + y * y);
    if (part.effect == EFFECT_SWIRL) sequence.place[i] = atan2f(y, x) / (2 * (float)PI) + distance * 0.5f;
    else if (part.effect == EFFECT_RIPPLE) sequence.place[i] = distance;
    else sequence.place[i] = (distanceAlong(i, direction) - start) / length;
  }
}

// Call this after changing the parts of a sequence
void prepareSequence(Sequence &sequence) {
  // Which part takes care of each area?
  uint8_t partOfArea[MAX_AREAS + 1];
  for (int area = 0; area <= MAX_AREAS; area++) {
    partOfArea[area] = (area == 0) ? NO_PART : partOfArea[0];        // like the background, unless we find a part
    for (int p = 0; p < sequence.partCount; p++) {
      bool hasThisArea = (sequence.parts[p].areas >> area) & 1;      // looks at one bit
      if (hasThisArea) partOfArea[area] = p;
    }
  }
  for (int i = 0; i < MAX_PIXELS; i++) {
    sequence.partOf[i] = partOfArea[areaOf[i]];
    if (pixelState[i] == NOT_USED) sequence.partOf[i] = NO_PART;     // you switched this pixel off
  }
  for (int p = 0; p < sequence.partCount; p++) placePixelsOfPart(sequence, p);
}


// ------------------------------------------------------------------------------------------
// Choosing what to play
// ------------------------------------------------------------------------------------------

#define FADE_TIME 1.0                    // seconds to fade from one sequence to the next
float fadeLeft = 0;                      // how many seconds of the fade are left

void startFade() {
  previous = current;
  fadeLeft = FADE_TIME;
}

// Reads a sequence from the show file. Returns false if it is not there.
bool readSequence(int id, Sequence &sequence) {
  sequence.partCount = 0;
  if (!storageReady || showFile.number == 0) return false;
  bool found = false;
  bool reading = false;                  // are we inside the right sequence?
  File file = LittleFS.open(showFile.path, "r");
  while (file && file.available()) {
    String line = file.readStringUntil('\n');
    if (line.length() == 0) continue;
    if (line[0] == 's') {
      reading = (itemFromList(line, ',', 1).toInt() == id);
      if (reading) found = true;
    }
    if (line[0] == 'p' && reading && sequence.partCount < MAX_PARTS) {
      Part &part = sequence.parts[sequence.partCount];
      readPart(line.substring(2), part); // + 2 skips "p,"
      sequence.partCount++;
    }
  }
  return found;
}

// Returns the sequence after this one. After the last one, or if this one is gone, comes the first.
int findNextSequence(int id) {
  int first = 0;
  bool takeThis = false;
  File file;
  if (storageReady && showFile.number != 0) file = LittleFS.open(showFile.path, "r");
  while (file && file.available()) {
    String line = file.readStringUntil('\n');
    if (line.length() == 0 || line[0] != 's') continue;
    int found = itemFromList(line, ',', 1).toInt();
    if (first == 0) first = found;
    if (takeThis) return found;
    if (found == id) takeThis = true;
  }
  return first;
}

// Starts the sequence that is chosen in the settings
void playChosenSequence() {
  startFade();
  if (!readSequence(settings.playing, current)) {
    settings.playing = findNextSequence(0);              // it was deleted, so take the first one
    readSequence(settings.playing, current);
  }
  // If the same thing was already playing, let it continue where it was
  for (int p = 0; p < current.partCount; p++) {
    bool same = (p < previous.partCount && current.parts[p].effect == previous.parts[p].effect);
    current.parts[p].time = same ? previous.parts[p].time : 0;
  }
  prepareSequence(current);
}


// ------------------------------------------------------------------------------------------
// Drafts
// While you edit a sequence, the app sends every change right away, so you see it on the banner.
// Nothing is saved until you tap Save. Then the app sends a whole new show file.
// ------------------------------------------------------------------------------------------

bool draftIsPlaying = false;
uint32_t draftLastRequest = 0;

// Says how many parts the draft has. 0 ends it, and the chosen sequence comes back.
void setDraftSize(int partCount) {
  draftLastRequest = millis();
  if (partCount == 0) {
    if (!draftIsPlaying) return;
    draftIsPlaying = false;
    playChosenSequence();
    return;
  }
  if (!draftIsPlaying) startFade();
  draftIsPlaying = true;
  if (partCount == current.partCount) return;
  for (int p = current.partCount; p < partCount; p++) current.parts[p] = {};                   // {} = empty
  current.partCount = partCount;
  prepareSequence(current);
}

void setDraftPart(int number, const String &text) {
  draftLastRequest = millis();
  if (!draftIsPlaying || number < 0 || number >= current.partCount) return;
  readPart(text, current.parts[number]);
  prepareSequence(current);
}

// If the app has been silent for 15 seconds it is probably gone, so forget the draft
void checkDraft() {
  if (draftIsPlaying && millis() - draftLastRequest > 15000) setDraftSize(0);
}


// ------------------------------------------------------------------------------------------
// Drawing
// ------------------------------------------------------------------------------------------

Color sequenceColor(const Sequence &sequence, int i) {
  int p = sequence.partOf[i];
  if (p == NO_PART) return BLACK;
  return effectColor(sequence.parts[p], sequence.place[i], i);
}

void drawShow(float seconds) {
  for (int p = 0; p < current.partCount; p++) advanceTime(current.parts[p], seconds);
  bool fading = (fadeLeft > 0);
  if (fading) {
    for (int p = 0; p < previous.partCount; p++) advanceTime(previous.parts[p], seconds);
    fadeLeft -= seconds;
  }

  for (int i = 0; i < settings.pixelCount; i++) {
    frame[i] = sequenceColor(current, i);
    if (fading) frame[i] = mix(frame[i], sequenceColor(previous, i), fadeLeft / FADE_TIME);
  }
}

/*
  LAYOUT.H
  Knows where each pixel's light appears on the banner.

  The app makes this map. For every pixel it has a position:
      x   0 is the left edge of the banner, 1 is the right edge
      y   0 is the top. It is measured in the same unit as x, so on a wide banner it stays below 1.

  The effects use these positions instead of the pixel's number. That is why it does not matter in which order
  the strip runs behind the banner.
*/
#pragma once
#include "Settings.h"
#include "Storage.h"

enum PixelState { NOT_PLACED, PLACED, NOT_USED };        // these are the numbers 0, 1 and 2

float pixelX[MAX_PIXELS];
float pixelY[MAX_PIXELS];
uint8_t pixelState[MAX_PIXELS];

// Without a map, we pretend that all pixels lie in one straight line
void useStraightLine() {
  for (int i = 0; i < MAX_PIXELS; i++) {
    pixelX[i] = (float)i / max(1, settings.pixelCount - 1);
    pixelY[i] = 0;
    pixelState[i] = PLACED;
  }
}

// The map packs each number into two bytes. This puts them back together.
int twoBytes(const uint8_t *bytes) {
  return bytes[0] * 256 + bytes[1];
}

/*
  THE MAP FILE is text (base64). Decoded, it has 4 bytes for the whole banner and then 8 for each pixel:

      banner:  number of pixels (2 bytes), shape = height / width x 10000 (2 bytes)
      pixel:   x (2), y (2), radius (2), tightness (1), state (1)
*/
void loadLayout() {
  useStraightLine();
  if (!storageReady || mapFile.number == 0) return;

  // Read the whole file into memory. "new" borrows memory, and "delete" gives it back.
  File file = LittleFS.open(mapFile.path, "r");
  if (!file) return;
  int textLength = file.size();
  uint8_t *text = new uint8_t[textLength];
  textLength = file.read(text, textLength);
  file.close();

  size_t length = 0;
  uint8_t *map = new uint8_t[textLength];                // the decoded map is always shorter than the text
  int error = mbedtls_base64_decode(map, textLength, &length, text, textLength);
  delete[] text;

  if (error == 0 && length >= 4) {
    int count = min(twoBytes(map), MAX_PIXELS);
    float shape = twoBytes(map + 2) / 10000.0f;
    float yScale = (shape > 3.2f) ? 10000 : 20000;       // the app uses a smaller scale for a very tall banner
    for (int i = 0; i < MAX_PIXELS; i++) {
      // Pixels that have no place yet still light up. We pretend that they are in the middle.
      pixelX[i] = 0.5;
      pixelY[i] = shape / 2;
      pixelState[i] = NOT_PLACED;
      const uint8_t *entry = map + 4 + i * 8;
      bool isInFile = (i < count && 4 + (i + 1) * 8 <= (int)length);
      if (!isInFile) continue;
      pixelState[i] = entry[7];
      if (pixelState[i] == NOT_PLACED) continue;
      pixelX[i] = twoBytes(entry) / 65535.0f;
      pixelY[i] = twoBytes(entry + 2) / yScale;
    }
  }
  delete[] map;
}

/*
  PIXELMAP.H
  Keeps the map that says where each pixel's fibers end up in the sign.

  The app makes the map with a camera. The ESP32 never uses the map itself. It only stores it, so that
  every phone and PC that connects can get the same one. To us it is just some text.

  A map can be longer than one Bluetooth message, so the app asks for it one page at a time.
*/
#pragma once
#include "Settings.h"
#include "Pictures.h"

#define MAP_FILE       "/map.txt"
#define MAP_TEMP_FILE  "/map.tmp"        // a new map is collected here until it is complete
#define MAP_PAGE_SIZE  480

uint32_t mapNumber = 0;                  // each new map gets a different random number. 0 = no map.
char mapPage[MAP_PAGE_SIZE + 8] = "";    // the page that was asked for last

void loadMapNumber() {
  if (storageReady && LittleFS.exists(MAP_FILE)) mapNumber = notebook.getUInt("mid", 0);
}

// Loads one page. The text starts with the page number, like "2:abcdef",
// so the app can tell which page it got. An empty page means the end was reached.
void loadMapPage(int pageNumber) {
  int prefixLength = snprintf(mapPage, 8, "%d:", pageNumber);
  size_t length = 0;
  if (storageReady && mapNumber != 0 && LittleFS.exists(MAP_FILE)) {
    File file = LittleFS.open(MAP_FILE, "r");
    if (file.seek(pageNumber * MAP_PAGE_SIZE)) {
      length = file.read((uint8_t *)mapPage + prefixLength, MAP_PAGE_SIZE);
    }
    file.close();
  }
  mapPage[prefixLength + length] = 0;    // text in C always ends with a zero
}

// The app asked us to forget the map
void clearMap() {
  if (storageReady) LittleFS.remove(MAP_FILE);
  mapNumber = 0;
  notebook.putUInt("mid", 0);
}

// The new map has arrived completely, so it replaces the old one
bool keepNewMap(uint32_t newNumber) {
  LittleFS.remove(MAP_FILE);
  if (!LittleFS.rename(MAP_TEMP_FILE, MAP_FILE)) return false;
  mapNumber = newNumber;
  notebook.putUInt("mid", mapNumber);
  return true;
}

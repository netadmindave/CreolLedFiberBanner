/*
  STORAGE.H
  Keeps three files for the apps, so that every phone and PC that connects sees the same thing.

      photo   the picture of the banner that you see in the app. The ESP32 itself never looks at it.
      map     where each pixel's light appears on the banner (see Layout.h)
      show    your areas and sequences (see Show.h)

  Each file has a NUMBER. Whenever a file changes, it gets a new random number. An app remembers the
  number of the version it has, so it can see right away if it needs to load a newer one.
*/
#pragma once
#include "Settings.h"
#include <LittleFS.h>
#include <mbedtls/base64.h>

struct StoredFile {
  const char *name;          // what the apps call it
  const char *path;          // where it is in the flash memory
  const char *numberKey;     // under which name we remember its number
  uint32_t largestSize;      // in bytes
  uint32_t number;           // 0 = there is no such file
};

StoredFile storedFiles[] = {
  {"photo", "/photo.jpg", "pid", 90000, 0},
  {"map",   "/map.txt",   "mid", 16000, 0},
  {"show",  "/show.txt",  "sid", 24000, 0}
};
StoredFile &photoFile = storedFiles[0];
StoredFile &mapFile = storedFiles[1];
StoredFile &showFile = storedFiles[2];

#define TEMP_FILE "/new.tmp"             // a new file is collected here until it is complete

bool storageReady = false;


// ------------------------------------------------------------------------------------------
// Starting
// LittleFS lets us use part of the flash memory like a tiny USB stick, with files on it.
// ------------------------------------------------------------------------------------------

void startStorage() {
  storageReady = LittleFS.begin(true);   // "true" = format it if needed. The first time takes a few seconds.
  if (!storageReady) {
    Serial.println("No storage. Is partitions.csv next to the sketch?");
    return;
  }
  if (LittleFS.exists("/loop.bin")) LittleFS.remove("/loop.bin");      // a movie from an older version
  for (StoredFile &file : storedFiles) {
    if (LittleFS.exists(file.path)) file.number = notebook.getUInt(file.numberKey, 0);
  }
}

// Returns NULL if there is no file with this name
StoredFile *findStoredFile(const String &name) {
  for (StoredFile &file : storedFiles) {
    if (name == file.name) return &file;
  }
  return NULL;
}


// ------------------------------------------------------------------------------------------
// Replacing and removing
// ------------------------------------------------------------------------------------------

void setFileNumber(StoredFile &file, uint32_t number) {
  file.number = number;
  notebook.putUInt(file.numberKey, number);
}

// Opens a new, empty file. Gives back an empty File if there is not enough room.
File createTempFile(const StoredFile &file, uint32_t size) {
  File nothing;
  if (!storageReady || size < 1 || size > file.largestSize) return nothing;
  LittleFS.remove(TEMP_FILE);
  uint32_t bytesFree = LittleFS.totalBytes() - LittleFS.usedBytes();
  if (size + 16384 > bytesFree) return nothing;          // 16384 = some spare room for the file system
  return LittleFS.open(TEMP_FILE, "w");                  // "w" = write
}

// The new file is complete, so it takes the place of the old one
bool keepTempFile(StoredFile &file, uint32_t newNumber) {
  LittleFS.remove(file.path);
  if (!LittleFS.rename(TEMP_FILE, file.path)) return false;
  setFileNumber(file, newNumber);
  return true;
}

void removeStoredFile(StoredFile &file) {
  if (storageReady) LittleFS.remove(file.path);
  setFileNumber(file, 0);
}


// ------------------------------------------------------------------------------------------
// Pages
// A file can be longer than one message, so the app asks for it one page at a time. The answer begins with
// the name and page number, such as "map,2:abcdef", so the app can tell which page it got.
// The photo is not text, so we write its bytes in base64: 4 letters for every 3 bytes.
// ------------------------------------------------------------------------------------------

#define LARGEST_PAGE 3840

char pageText[LARGEST_PAGE + 32] = "";   // the page that was asked for last

// pageSize is the number of letters on a full page, and must be a multiple of 4
void loadPage(const StoredFile &file, int pageNumber, int pageSize) {
  static uint8_t bytes[LARGEST_PAGE];
  bool isPhoto = (&file == &photoFile);
  int bytesPerPage = isPhoto ? pageSize / 4 * 3 : pageSize;

  size_t length = 0;
  if (storageReady && file.number != 0) {
    File source = LittleFS.open(file.path, "r");         // "r" = read
    if (source && source.seek(pageNumber * bytesPerPage)) length = source.read(bytes, bytesPerPage);
    if (source) source.close();
  }

  int start = snprintf(pageText, sizeof(pageText), "%s,%d:", file.name, pageNumber);
  if (isPhoto) {
    size_t written = 0;
    mbedtls_base64_encode((uint8_t *)pageText + start, sizeof(pageText) - start, &written, bytes, length);
    length = written;
  } else {
    memcpy(pageText + start, bytes, length);
  }
  pageText[start + length] = 0;          // text in C always ends with a zero
}

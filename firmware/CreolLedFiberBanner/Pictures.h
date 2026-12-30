/*
  PICTURES.H
  Plays animations that were made in the app: photos, GIFs, scrolling text and effects.

  THE IDEA
    The app does the hard work. It knows where every pixel sits in the sign, so it can work out
    what color each pixel needs. It sends us a finished movie: a list of frames, where
    each frame has 3 bytes (red, green, blue) for every pixel.
    We store the movie in flash memory, so it still plays after the power has been off.

  THE FILE "/loop.bin"
    First 12 bytes that describe the movie (PictureHeader below), then all the frames in a row.
*/
#pragma once
#include "Settings.h"
#include "Patterns.h"
#include <LittleFS.h>


// ------------------------------------------------------------------------------------------
// Storage
// LittleFS lets us use part of the flash memory like a tiny USB stick, with files on it.
// ------------------------------------------------------------------------------------------

bool storageReady = false;

void startStorage() {
  storageReady = LittleFS.begin(true);   // "true" = format it if needed. The first time takes a few seconds.
  if (!storageReady) Serial.println("No storage for pictures. Is partitions.csv next to the sketch?");
}


// ------------------------------------------------------------------------------------------
// Opening the movie
// ------------------------------------------------------------------------------------------

#define PICTURE_FILE "/loop.bin"

struct PictureHeader {
  char     label[4];                     // always "NPX1", so we can recognize our own files
  uint16_t frameCount;
  uint16_t pixelCount;
  uint16_t framesPerSecond;
  uint16_t unused;
};

File pictureFile;
PictureHeader picture = {};              // frameCount 0 means there is no picture
bool pictureIsBeingReplaced = false;     // true while a new one is arriving

// The movie blends smoothly from one frame to the next, so we keep two frames in memory
uint8_t currentFrame[MAX_PIXELS * 3];
uint8_t nextFrame[MAX_PIXELS * 3];
int loadedFrame = -1;                    // which frame is in currentFrame (-1 = none yet)
double moviePosition = 0;                // for example, 7.5 is halfway between frames 7 and 8

void restartPicture() {
  loadedFrame = -1;
  moviePosition = 0;
}

void closePicture() {
  if (pictureFile) pictureFile.close();
  picture.frameCount = 0;
  restartPicture();
}

// Checks that the file is really one of ours and is complete
bool headerLooksRight(const PictureHeader &header, uint32_t fileSize) {
  if (memcmp(header.label, "NPX1", 4) != 0) return false;             // memcmp gives 0 when they are equal
  if (header.frameCount == 0 || header.framesPerSecond == 0) return false;
  if (header.pixelCount == 0 || header.pixelCount > MAX_PIXELS) return false;
  uint32_t expectedSize = sizeof(PictureHeader) + (uint32_t)header.frameCount * header.pixelCount * 3;
  return fileSize == expectedSize;
}

void openPicture() {
  closePicture();
  if (!storageReady || !LittleFS.exists(PICTURE_FILE)) return;

  pictureFile = LittleFS.open(PICTURE_FILE, "r");                     // "r" = read
  PictureHeader header = {};
  pictureFile.read((uint8_t *)&header, sizeof(header));
  if (headerLooksRight(header, pictureFile.size())) picture = header;
  else pictureFile.close();
}


// ------------------------------------------------------------------------------------------
// Playing the movie
// ------------------------------------------------------------------------------------------

// Reads one frame from the file into memory
void readFrame(int number, uint8_t *destination) {
  uint32_t frameSize = picture.pixelCount * 3;
  uint32_t start = sizeof(PictureHeader) + number * frameSize;
  pictureFile.seek(start);
  size_t got = pictureFile.read(destination, frameSize);
  if (got != frameSize) memset(destination, 0, frameSize);            // could not read it, so show black
}

// Makes sure the frame we need, and the one after it, are in memory
void loadFramesAt(int number) {
  if (number == loadedFrame) return;                                  // already there

  int following = (number + 1) % picture.frameCount;                  // after the last frame comes frame 0
  bool movedOneStep = (loadedFrame >= 0 && number == (loadedFrame + 1) % picture.frameCount);
  if (movedOneStep) memcpy(currentFrame, nextFrame, sizeof(currentFrame));     // copying is faster than reading
  else readFrame(number, currentFrame);
  readFrame(following, nextFrame);
  loadedFrame = number;
}

void drawPicture(float seconds) {
  if (picture.frameCount == 0 || pictureIsBeingReplaced) {
    for (int i = 0; i < settings.pixelCount; i++) frame[i] = BLACK;
    return;
  }

  // Move along. Speed 50 plays as designed, every 25 more doubles the speed, every 25 less halves it.
  double speedFactor = pow(2, (settings.speed - 50) / 25.0);
  moviePosition += seconds * picture.framesPerSecond * speedFactor;
  moviePosition = fmod(moviePosition, picture.frameCount);            // back to the start after the end

  int number = (int)moviePosition;
  loadFramesAt(number);

  // How far we are toward the next frame, from 0 to 1
  float amount = moviePosition - number;
  for (int i = 0; i < settings.pixelCount; i++) {
    if (i >= picture.pixelCount) {                                    // the strip is longer than the movie
      frame[i] = BLACK;
      continue;
    }
    Color now  = {currentFrame[i * 3], currentFrame[i * 3 + 1], currentFrame[i * 3 + 2]};
    Color next = {nextFrame[i * 3],    nextFrame[i * 3 + 1],    nextFrame[i * 3 + 2]};
    frame[i] = mix(now, next, amount);
  }
}


// ------------------------------------------------------------------------------------------
// Saving a new movie (Uploads.h calls these)
// ------------------------------------------------------------------------------------------

// Makes room and writes the header. Gives back the open file, or an empty one if it cannot be done.
File createPictureFile(int frameCount, int pixelCount, int framesPerSecond) {
  File nothing;
  if (!storageReady) return nothing;
  if (frameCount < 1 || frameCount > 2000) return nothing;
  if (pixelCount < 1 || pixelCount > MAX_PIXELS) return nothing;
  if (framesPerSecond < 1 || framesPerSecond > 60) return nothing;

  // Remove the old movie first, because there may not be room for both
  closePicture();
  LittleFS.remove(PICTURE_FILE);
  uint32_t bytesNeeded = (uint32_t)frameCount * pixelCount * 3;
  uint32_t bytesFree = LittleFS.totalBytes() - LittleFS.usedBytes();
  if (bytesNeeded + 16384 > bytesFree) return nothing;                // 16384 = some spare room for the file system

  PictureHeader header = {{'N', 'P', 'X', '1'}, (uint16_t)frameCount, (uint16_t)pixelCount, (uint16_t)framesPerSecond, 0};
  File file = LittleFS.open(PICTURE_FILE, "w");                       // "w" = write
  file.write((uint8_t *)&header, sizeof(header));
  return file;
}

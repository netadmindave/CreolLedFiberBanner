/*
  UPLOADS.H
  Receives large files from the app: a picture, a map or new firmware.

  HOW IT WORKS
    Bluetooth can only carry about 500 bytes at a time, so a file comes in three steps:

      1. START   The app says what is coming and how big it is.
      2. PIECES  Each piece begins with its position in the file, then the bytes.
                 The position lets us notice missing pieces and ignore repeated ones.
      3. FINISH  We check that everything arrived and tell the app "ok" or "er" (error).
*/
#pragma once
#include "Settings.h"
#include "Pictures.h"
#include "PixelMap.h"
#include "FirmwareUpdate.h"

// The kinds of upload. An "enum" gives names to the numbers 0, 1, 2, 3.
enum UploadKind { NO_UPLOAD, PICTURE_UPLOAD, MAP_UPLOAD, FIRMWARE_UPLOAD };

UploadKind uploadKind = NO_UPLOAD;       // what is arriving now
uint32_t uploadExpected = 0;             // how many bytes should arrive
uint32_t uploadReceived = 0;             // how many have arrived
bool uploadFailed = false;
File uploadFile;                         // where a picture or map is written

char uploadResult[16] = "";              // for example "1234ok" or "1234er". The app watches for this.

void reportResult(int id, bool worked) {
  const char *word = worked ? "ok" : "er";         // short for: if worked, "ok", otherwise "er"
  snprintf(uploadResult, sizeof(uploadResult), "%d%s", id, word);
}

// Gets one item from a list with commas. itemFromList("7,20,300", 1) gives "20".
String itemFromList(const String &list, int position) {
  int start = 0;
  for (int i = 0; i < position; i++) {
    int comma = list.indexOf(',', start);
    if (comma < 0) return "";                      // the list is shorter than that
    start = comma + 1;
  }
  int end = list.indexOf(',', start);
  if (end < 0) end = list.length();
  return list.substring(start, end);
}


// ------------------------------------------------------------------------------------------
// Step 1: start
// ------------------------------------------------------------------------------------------

// Forgets any upload that was still going on
void prepareUpload(UploadKind kind) {
  cancelFirmwareUpdate();
  if (uploadFile) uploadFile.close();
  uploadKind = kind;
  uploadExpected = 0;
  uploadReceived = 0;
  uploadFailed = true;                             // assume the worst until the start has worked
  pictureIsBeingReplaced = false;
}

void uploadStarted(uint32_t size) {
  uploadExpected = size;
  uploadFailed = false;
}

// details = "id,number of frames,number of pixels,frames per second"
void startPictureUpload(const String &details) {
  prepareUpload(PICTURE_UPLOAD);
  int frames = itemFromList(details, 1).toInt();
  int pixels = itemFromList(details, 2).toInt();
  int framesPerSecond = itemFromList(details, 3).toInt();

  uploadFile = createPictureFile(frames, pixels, framesPerSecond);
  if (!uploadFile) return;
  pictureIsBeingReplaced = true;
  uploadStarted((uint32_t)frames * pixels * 3);
}

// details = "id,size in bytes"
void startMapUpload(const String &details) {
  prepareUpload(MAP_UPLOAD);
  int size = itemFromList(details, 1).toInt();
  if (!storageReady || size < 1 || size > 16000) return;

  uploadFile = LittleFS.open(MAP_TEMP_FILE, "w");
  if (!uploadFile) return;
  uploadStarted(size);
}

// details = "id,size in bytes,signature"
void startFirmwareUpload(const String &details) {
  prepareUpload(FIRMWARE_UPLOAD);
  int size = itemFromList(details, 1).toInt();
  String signatureText = itemFromList(details, 2);
  if (startFirmwareUpdate(size, signatureText)) uploadStarted(size);
}


// ------------------------------------------------------------------------------------------
// Step 2: pieces
// ------------------------------------------------------------------------------------------

bool storePiece(const uint8_t *data, size_t length) {
  if (uploadKind == FIRMWARE_UPLOAD) return writeFirmwarePiece(data, length);
  return uploadFile.write(data, length) == length;
}

void receivePiece(const uint8_t *message, size_t messageLength) {
  if (uploadFailed || uploadExpected == 0) return;
  if (messageLength <= 4) return;

  // The first 4 bytes are the position in the file, the rest is the data
  uint32_t position;
  memcpy(&position, message, 4);
  const uint8_t *data = message + 4;
  size_t length = messageLength - 4;

  // If the app did not hear our answer, it sends the same piece again. We already have it.
  if (position + length <= uploadReceived) return;

  bool isNextPiece = (position == uploadReceived);
  bool fits = (uploadReceived + length <= uploadExpected);
  if (!isNextPiece || !fits || !storePiece(data, length)) {
    uploadFailed = true;
    return;
  }
  uploadReceived += length;
}


// ------------------------------------------------------------------------------------------
// Step 3: finish
// ------------------------------------------------------------------------------------------

void finishUpload(int id) {
  bool complete = (!uploadFailed && uploadExpected > 0 && uploadReceived == uploadExpected);
  UploadKind kind = uploadKind;
  if (uploadFile) uploadFile.close();

  // Nothing more may be added to this upload
  uploadKind = NO_UPLOAD;
  uploadExpected = 0;
  uploadFailed = true;
  pictureIsBeingReplaced = false;

  bool worked = false;
  if (kind == FIRMWARE_UPLOAD) {
    worked = finishFirmwareUpdate(complete);
  } else if (kind == MAP_UPLOAD) {
    worked = complete && keepNewMap(id);
  } else if (kind == PICTURE_UPLOAD) {
    if (!complete && storageReady) LittleFS.remove(PICTURE_FILE);      // half a movie is of no use
    openPicture();
    worked = complete && picture.frameCount > 0;
    if (worked) {                                                      // show it right away
      settings.pattern = PATTERN_PICTURE;
      settings.lightsOn = 1;
    }
  }
  reportResult(id, worked);
}

/*
  UPLOADS.H
  Receives large files from the app: the photo, the map, the show or new firmware.

  HOW IT WORKS
    Bluetooth can only carry about 500 bytes at a time, so a file comes in three steps:

      1. START   The app says what is coming and how big it is.
      2. PIECES  Each piece begins with its position in the file, then the bytes.
                 The position lets us notice missing pieces and ignore repeated ones.
      3. FINISH  We check that everything arrived and tell the app how it went:
                 "ok", "er" (error), or "cf" (conflict).

  WHAT IS A CONFLICT?
    Two people can change the same thing at the same time. So the app also says which version it started from. If we
    have a different one by now, someone else was faster, and we refuse. The app then asks what to do.
*/
#pragma once
#include "Settings.h"
#include "Storage.h"
#include "Show.h"
#include "FirmwareUpdate.h"

// The kinds of upload. An "enum" gives names to the numbers 0, 1, 2.
enum UploadKind { NO_UPLOAD, FILE_UPLOAD, FIRMWARE_UPLOAD };

UploadKind uploadKind = NO_UPLOAD;       // what is arriving now
StoredFile *uploadTarget = NULL;         // which file it will replace
uint32_t uploadExpected = 0;             // how many bytes should arrive
uint32_t uploadReceived = 0;             // how many have arrived
bool uploadFailed = false;
File uploadFile;                         // where a file is written while it arrives

char uploadResult[16] = "";              // for example "1234ok". The app watches for this.

void reportResult(uint32_t id, const char *result) {
  snprintf(uploadResult, sizeof(uploadResult), "%lu%s", (unsigned long)id, result);
}


// ------------------------------------------------------------------------------------------
// Step 1: start
// ------------------------------------------------------------------------------------------

// Forgets any upload that was still going on
void prepareUpload(UploadKind kind) {
  cancelFirmwareUpdate();
  if (uploadFile) uploadFile.close();
  uploadKind = kind;
  uploadTarget = NULL;
  uploadExpected = 0;
  uploadReceived = 0;
  uploadFailed = true;                             // assume the worst until the start has worked
}

void uploadStarted(uint32_t size) {
  uploadExpected = size;
  uploadFailed = false;
}

// details = "name,new number,size in bytes,the number that the app started from"
void startFileUpload(const String &details) {
  prepareUpload(FILE_UPLOAD);
  uint32_t newNumber = itemFromList(details, ',', 1).toInt();
  uint32_t size = itemFromList(details, ',', 2).toInt();
  uint32_t startedFrom = itemFromList(details, ',', 3).toInt();
  uploadTarget = findStoredFile(itemFromList(details, ',', 0));
  if (uploadTarget == NULL) return;
  if (uploadTarget->number != startedFrom) {
    reportResult(newNumber, "cf");
    uploadKind = NO_UPLOAD;
    return;
  }
  uploadFile = createTempFile(*uploadTarget, size);
  if (uploadFile) uploadStarted(size);
}

// details = "id,size in bytes,signature"
void startFirmwareUpload(const String &details) {
  prepareUpload(FIRMWARE_UPLOAD);
  int size = itemFromList(details, ',', 1).toInt();
  String signatureText = itemFromList(details, ',', 2);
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

// Something about the files has changed, so read them again
void useStoredFile(const StoredFile &file) {
  if (&file == &photoFile) return;                 // the photo is only for the apps
  if (&file == &mapFile) loadLayout();
  if (&file == &showFile) loadAreas();
  if (draftIsPlaying) prepareSequence(current);
  else playChosenSequence();
}

void finishUpload(uint32_t id) {
  if (uploadKind == NO_UPLOAD) return;             // there was a conflict, and we already said so
  bool complete = (!uploadFailed && uploadExpected > 0 && uploadReceived == uploadExpected);
  UploadKind kind = uploadKind;
  if (uploadFile) uploadFile.close();

  // Nothing more may be added to this upload
  uploadKind = NO_UPLOAD;
  uploadExpected = 0;
  uploadFailed = true;

  bool worked = false;
  if (kind == FIRMWARE_UPLOAD) {
    worked = finishFirmwareUpdate(complete);
  } else if (complete && keepTempFile(*uploadTarget, id)) {
    worked = true;
    useStoredFile(*uploadTarget);
  }
  reportResult(id, worked ? "ok" : "er");          // short for: if worked, "ok", otherwise "er"
}

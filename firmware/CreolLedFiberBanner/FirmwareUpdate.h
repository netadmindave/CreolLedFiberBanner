/*
  FIRMWAREUPDATE.H
  Replaces this program with a newer one, without a USB cable.

  HOW IT WORKS
    The flash memory has room for two copies of the program, A and B. While A is running, we write the
    new version into B. When B is complete, we tell the ESP32 to start from B next time and restart.

  WHAT IF THE NEW VERSION IS BROKEN?
    The ESP32 waits for us to say "this version works", which we do after 15 seconds.
    If the new version crashes before that, the ESP32 goes back to the old copy by itself.

  HOW DO WE KNOW THE UPDATE IS REALLY OURS?
    Anyone could send us a file. So every release is SIGNED, which works like a wax seal:
      - The project owner has a private key, a secret that can make seals.
      - The public key below can check a seal, but it cannot make one. That is why it is safe to show it.
      - The seal belongs to one exact file. If even one bit of the file changes, the seal no longer fits.
*/
#pragma once
#include "Settings.h"
#include <Update.h>
#include <esp_ota_ops.h>
#include <mbedtls/base64.h>
#include <mbedtls/pk.h>
#include <mbedtls/sha256.h>

const char PUBLIC_KEY[] =
  "-----BEGIN PUBLIC KEY-----\n"
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAENTB7HYV/Q3ZxIoy2fzGKs/9h3bo7\n"
  "DugZmzjqDw00EfLsbgKvi/J5ZmunNvWhr7TdHuOE/4fBCG/w7gmD+xMVfg==\n"
  "-----END PUBLIC KEY-----\n";

bool firmwareUpdateRunning = false;
uint32_t lastFirmwarePieceTime = 0;
uint32_t restartTime = 0;                // when to restart (0 = not planned)

// The seal that came with the update
uint8_t signature[80];
size_t signatureLength = 0;

// SHA-256 turns a file of any size into a 32-byte "fingerprint". Different files get different
// fingerprints. We build it up piece by piece while the file arrives.
mbedtls_sha256_context fingerprint;


// Can this ESP32 update itself? Only if its flash was laid out with two program slots.
bool canUpdateWirelessly() {
  return esp_ota_get_next_update_partition(NULL) != NULL;
}

bool startFirmwareUpdate(int fileSize, const String &signatureText) {
  // The signature arrives as text (base64), so turn it back into bytes
  int error = mbedtls_base64_decode(signature, sizeof(signature), &signatureLength,
                                    (const uint8_t *)signatureText.c_str(), signatureText.length());
  if (error != 0) return false;

  // Find the program slot that is not in use, and check that the new version fits
  const esp_partition_t *freeSlot = esp_ota_get_next_update_partition(NULL);
  if (freeSlot == NULL) return false;
  if (fileSize < 1 || (uint32_t)fileSize > freeSlot->size) return false;
  if (!Update.begin(fileSize, U_FLASH)) return false;

  mbedtls_sha256_init(&fingerprint);
  mbedtls_sha256_starts(&fingerprint, 0);
  firmwareUpdateRunning = true;
  lastFirmwarePieceTime = millis();
  return true;
}

bool writeFirmwarePiece(const uint8_t *data, size_t length) {
  lastFirmwarePieceTime = millis();
  mbedtls_sha256_update(&fingerprint, data, length);
  return Update.write((uint8_t *)data, length) == length;
}

void cancelFirmwareUpdate() {
  if (!firmwareUpdateRunning) return;
  firmwareUpdateRunning = false;
  Update.abort();
  mbedtls_sha256_free(&fingerprint);
}

// Does the seal fit the file we received?
bool signatureIsValid() {
  uint8_t finishedFingerprint[32];
  mbedtls_sha256_finish(&fingerprint, finishedFingerprint);

  mbedtls_pk_context key;
  mbedtls_pk_init(&key);
  bool valid = false;
  int keyError = mbedtls_pk_parse_public_key(&key, (const uint8_t *)PUBLIC_KEY, sizeof(PUBLIC_KEY));
  if (keyError == 0) {
    int checkError = mbedtls_pk_verify(&key, MBEDTLS_MD_SHA256, finishedFingerprint, 32, signature, signatureLength);
    valid = (checkError == 0);
  }
  mbedtls_pk_free(&key);
  return valid;
}

bool finishFirmwareUpdate(bool fileIsComplete) {
  if (!firmwareUpdateRunning) return false;

  // The signature must be checked BEFORE Update.end(), because that makes the new version the active one
  if (!fileIsComplete || !signatureIsValid() || !Update.end()) {
    cancelFirmwareUpdate();
    return false;
  }
  firmwareUpdateRunning = false;
  mbedtls_sha256_free(&fingerprint);
  restartTime = millis() + 3500;         // gives the app time to hear that it worked
  return true;
}

// loop() calls this all the time
void checkFirmwareUpdate() {
  uint32_t now = millis();

  // The app went away in the middle of an update
  if (firmwareUpdateRunning && now - lastFirmwarePieceTime > 30000) cancelFirmwareUpdate();

  // An update was installed, and it is time to start using it
  if (restartTime != 0 && now > restartTime) ESP.restart();

  // This version has been running fine for 15 seconds, so tell the ESP32 to keep it
  static bool confirmed = false;
  if (!confirmed && now > 15000) {
    confirmed = true;
    esp_ota_mark_app_valid_cancel_rollback();
  }
}

// The ESP32 software calls this function while starting up. "true" means: do not assume that a new
// version works, we will confirm it ourselves (see checkFirmwareUpdate above).
extern "C" bool verifyRollbackLater() {
  return true;
}

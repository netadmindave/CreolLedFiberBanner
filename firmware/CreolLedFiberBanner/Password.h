/*
  PASSWORD.H
  Makes sure that only people who know the password can see or change anything.

  THE PROBLEM
    Radio signals can be overheard. If the app sent us the password, anyone nearby could pick it up.

  THE SOLUTION: PROVE THAT YOU KNOW IT, WITHOUT SAYING IT
    1. We send the app a random text, called the CHALLENGE. It is different every time.
    2. The app mixes the password and the challenge together with a function called HMAC.
       HMAC works in one direction only: you cannot get the password back out of the result.
    3. We do the same calculation. If both results match, the app must know the password.
    An eavesdropper sees the challenge and the answer, but next time the challenge is different,
    so the old answer is useless.

    The result of mixing password and challenge is called the KEY of that connection.

  BLUETOOTH AND WI-FI ARE DIFFERENT
    Bluetooth is like a phone call: once the app has proven itself, we know who is on the line.
    Wi-Fi is like letters in the mail: every letter could come from someone else.
    So over Wi-Fi, every message carries its own proof, calculated from the key, the message and a number
    that goes up each time. That way nobody can change a message, or send a copy of an old one.
*/
#pragma once
#include "Settings.h"
#include <mbedtls/md.h>

String password = DEFAULT_PASSWORD;

void loadPassword() {
  password = notebook.getString("pw", DEFAULT_PASSWORD);
}

// What we remember about one connected app
struct Session {
  char     challenge[33];                // 32 characters, plus the zero that ends every text in C
  uint8_t  key[32];
  uint32_t lastMessageNumber;            // Wi-Fi only: the highest message number so far
  uint32_t lastUsed;
  bool     active;
  bool     loggedIn;
};

Session bluetoothSession = {};           // Bluetooth has one app at a time
Session wifiSessions[4] = {};            // Wi-Fi can have up to four


// ------------------------------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------------------------------

// HMAC-SHA256: mixes a secret key and a message into 32 bytes that nobody can calculate without the key
void calculateHmac(const uint8_t *key, size_t keyLength, const uint8_t *message, size_t messageLength, uint8_t result[32]) {
  mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), key, keyLength, message, messageLength, result);
}

// Writes bytes as text, two characters per byte. The byte 255 becomes "ff".
void bytesToHex(const uint8_t *bytes, int count, char *text) {
  for (int i = 0; i < count; i++) sprintf(text + i * 2, "%02x", bytes[i]);
  text[count * 2] = 0;
}

// The value of one hex character: '0' to '9' are 0 to 9, 'a' to 'f' are 10 to 15. -1 means not valid.
int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

bool hexToBytes(const char *text, uint8_t *bytes, int count) {
  for (int i = 0; i < count; i++) {
    int high = hexDigit(text[i * 2]);
    if (high < 0) return false;
    int low = hexDigit(text[i * 2 + 1]);
    if (low < 0) return false;
    bytes[i] = high * 16 + low;
  }
  return true;
}


// ------------------------------------------------------------------------------------------
// Checking a proof
// ------------------------------------------------------------------------------------------

// Makes a new random challenge and calculates the key that belongs to it
void startSession(Session &session) {
  uint8_t randomBytes[16];
  esp_fill_random(randomBytes, sizeof(randomBytes));
  bytesToHex(randomBytes, sizeof(randomBytes), session.challenge);
  calculateHmac((const uint8_t *)password.c_str(), password.length(),
                (const uint8_t *)session.challenge, 32, session.key);
  session.lastMessageNumber = 0;
  session.lastUsed = millis();
  session.active = true;
  session.loggedIn = false;
}

// After 5 wrong tries we stop checking for 20 seconds, so guessing takes too long
int wrongTries = 0;
uint32_t blockedSince = 0;

bool tooManyWrongTries() {
  if (wrongTries < 5) return false;
  if (millis() - blockedSince < 20000) return true;
  wrongTries = 4;                        // the wait is over: one more try before the next block
  return false;
}

bool proofIsRight(Session &session, const uint8_t *message, size_t length, const char *proofText) {
  if (tooManyWrongTries()) return false;

  uint8_t expected[32];
  uint8_t received[32];
  calculateHmac(session.key, 32, message, length, expected);

  bool matches = (strlen(proofText) == 64) && hexToBytes(proofText, received, 32);
  if (matches) {
    // We always compare all 32 bytes. Stopping at the first difference would take less time for a
    // very wrong answer, and an attacker could measure that to get closer step by step.
    int differences = 0;
    for (int i = 0; i < 32; i++) {
      if (expected[i] != received[i]) differences++;
    }
    matches = (differences == 0);
  }

  if (matches) {
    wrongTries = 0;
    session.loggedIn = true;
  } else {
    wrongTries++;
    if (wrongTries >= 5) blockedSince = millis();
  }
  return matches;
}


// ------------------------------------------------------------------------------------------
// Wi-Fi sessions
// ------------------------------------------------------------------------------------------

// Finds a place for a new app. Returns NULL (nothing) if all four are in use.
Session *newWifiSession() {
  Session *best = NULL;
  uint32_t longestIdle = 0;
  for (Session &session : wifiSessions) {
    if (!session.active) {               // an empty place
      best = &session;
      break;
    }
    // Do not push out an app that logged in and was active in the last minute
    uint32_t idle = millis() - session.lastUsed;
    if (session.loggedIn && idle < 60000) continue;
    if (best == NULL || idle > longestIdle) {
      best = &session;
      longestIdle = idle;
    }
  }
  if (best != NULL) startSession(*best);
  return best;
}

Session *findWifiSession(const String &challenge) {
  for (Session &session : wifiSessions) {
    if (session.active && challenge == session.challenge) return &session;
  }
  return NULL;
}

// Checks one Wi-Fi message. "ticket" is "challenge.number.proof".
// If the message is genuine, the session is returned, otherwise NULL.
Session *checkWifiMessage(const String &ticket, const String &path, const String &body) {
  int firstDot = ticket.indexOf('.');
  int secondDot = ticket.indexOf('.', firstDot + 1);
  if (firstDot < 0 || secondDot < 0) return NULL;
  String challenge = ticket.substring(0, firstDot);
  String numberText = ticket.substring(firstDot + 1, secondDot);
  String proof = ticket.substring(secondDot + 1);

  Session *session = findWifiSession(challenge);
  if (session == NULL) return NULL;

  // Each message must have a higher number than the one before, so a recorded copy is refused
  uint32_t number = strtoul(numberText.c_str(), NULL, 10);
  if (number <= session->lastMessageNumber) return NULL;

  // The proof covers the number, the path and the body, so none of them can be changed on the way
  String message = String(number) + "\n" + path + "\n" + body;
  if (!proofIsRight(*session, (const uint8_t *)message.c_str(), message.length(), proof.c_str())) return NULL;

  session->lastMessageNumber = number;
  session->lastUsed = millis();
  return session;
}


// ------------------------------------------------------------------------------------------
// Unlocking secrets
// The app encrypts two things on their way to us: a new password, and the Wi-Fi password.
//
// The trick is XOR (written ^), which flips bits. Flipping the same bits twice gives back the original:
//     secret ^ mask = scrambled        scrambled ^ mask = secret
// Both sides calculate the same mask from the key, so only they can unscramble the text.
// The text starts with 8 random characters, which make the mask different every time.
// ------------------------------------------------------------------------------------------

bool decryptSecret(const uint8_t key[32], const String &encrypted, String &secret) {
  secret = "";
  int hexLength = (int)encrypted.length() - 8;               // what is left after the random characters
  if (hexLength < 0 || hexLength > 128 || hexLength % 2 != 0) return false;

  // The mask is the HMAC of "seal" + the 8 random characters + a block number
  uint8_t maskRecipe[13] = {'s', 'e', 'a', 'l'};
  memcpy(maskRecipe + 4, encrypted.c_str(), 8);

  uint8_t mask[32];
  for (int i = 0; i < hexLength / 2; i++) {
    if (i % 32 == 0) {                                       // one mask is enough for 32 characters
      maskRecipe[12] = i / 32;
      calculateHmac(key, 32, maskRecipe, sizeof(maskRecipe), mask);
    }
    uint8_t scrambled;
    if (!hexToBytes(encrypted.c_str() + 8 + i * 2, &scrambled, 1)) return false;
    char letter = scrambled ^ mask[i % 32];
    if (letter == 0) return false;                           // a password never contains a zero byte
    secret += letter;
  }
  return true;
}

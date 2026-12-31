/*
  WEBCONTROL.H
  Talks to the app over Wi-Fi.

  The ESP32 runs a tiny web server. The app asks for "pages", just like a web browser does,
  but instead of web pages it gets short texts:

      GET  /info     what this controller can do (or a challenge, for someone who has not logged in)
      GET  /status   all current settings. The address is /state, a shorter word for the same thing.
      GET  /page     one page of a file (see Storage.h)
      POST /set      do a command, such as "play=2;bri=200"
      POST /data     receive a piece of a file

  GET means "give me something", POST means "here is something for you".
  Every request carries a line called X-Auth, with the proof that the app knows the password (see Password.h).
*/
#pragma once
#include "Settings.h"
#include "Password.h"
#include "Status.h"
#include "Commands.h"
#include <WebServer.h>
#include <mbedtls/base64.h>

WebServer webServer(80);                 // 80 is the usual "door number" (port) for web servers
uint8_t requestKey[32];                  // the key of the app whose request we are answering

// The numbers are standard web codes. 404 "not found" is the famous one.
#define WEB_OK            200
#define WEB_NOT_ALLOWED   401
#define WEB_BUSY          503


// ------------------------------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------------------------------

// Checks the proof that came with the request. If it is wrong, this also sends the refusal.
bool requestIsAllowed(const char *path) {
  String ticket = webServer.header("X-Auth");
  String body = webServer.arg("plain");            // "plain" = the content that was sent along

  lockShared();
  Session *session = checkWifiMessage(ticket, path, body);
  if (session != NULL) memcpy(requestKey, session->key, 32);
  unlockShared();

  if (session == NULL) webServer.send(WEB_NOT_ALLOWED, "text/plain", "password needed");
  return session != NULL;
}

// Sends one of the shared texts. We copy it first, so the lock is not held while sending.
void sendSharedText(const char *text) {
  lockShared();
  String copy = text;
  unlockShared();
  webServer.send(WEB_OK, "text/plain", copy);
}

void sendOkOrBusy(bool ok) {
  if (ok) webServer.send(WEB_OK, "text/plain", "ok");
  else webServer.send(WEB_BUSY, "text/plain", "busy");
}


// ------------------------------------------------------------------------------------------
// One function for each address
// ------------------------------------------------------------------------------------------

void answerInfo() {
  // With a proof: the full information
  if (webServer.hasHeader("X-Auth")) {
    if (requestIsAllowed("/info")) sendSharedText(infoText);
    return;
  }
  // Without one: only our name and a new challenge
  lockShared();
  Session *session = newWifiSession();
  if (session != NULL) writeHello(*session);
  String hello = helloText;
  unlockShared();

  if (session != NULL) webServer.send(WEB_OK, "text/plain", hello);
  else sendOkOrBusy(false);
}

void answerStatus() {
  if (requestIsAllowed("/state")) sendSharedText(statusText);
}

void answerPage() {
  if (requestIsAllowed("/page")) sendSharedText(pageText);
}

void answerSet() {
  if (!requestIsAllowed("/set")) return;
  String command = webServer.arg("plain");
  bool added = addToWaitingLine(WIFI, false, requestKey, command.c_str(), command.length());
  sendOkOrBusy(added);
}

// Wi-Fi pieces are bigger than Bluetooth pieces (up to 3840 bytes), to save time.
// We cut them into Bluetooth-sized ones, so the rest of the program only has to know one size.
void answerData() {
  if (!requestIsAllowed("/data")) return;
  const int PIECE_SIZE = 480;
  static uint8_t received[4 + 3840];
  size_t length = 0;

  // The bytes arrive as text (base64), because a web request like this can only carry text
  String text = webServer.arg("plain");
  int error = mbedtls_base64_decode(received, sizeof(received), &length, (const uint8_t *)text.c_str(), text.length());
  if (error != 0 || length <= 4) {
    sendOkOrBusy(false);
    return;
  }

  // The first 4 bytes are the position in the file
  uint32_t position;
  memcpy(&position, received, 4);
  int dataLength = length - 4;

  bool ok = true;
  for (int done = 0; done < dataLength && ok; done += PIECE_SIZE) {
    uint8_t piece[4 + PIECE_SIZE];
    int pieceLength = min(PIECE_SIZE, dataLength - done);
    uint32_t piecePosition = position + done;
    memcpy(piece, &piecePosition, 4);
    memcpy(piece + 4, received + 4 + done, pieceLength);
    ok = addToWaitingLine(WIFI, true, requestKey, piece, 4 + pieceLength);
  }
  sendOkOrBusy(ok);
}

void answerHome() {
  webServer.send(WEB_OK, "text/plain",
                 "CREOL LED Fiber Banner. Please use the app for Android or Windows.");
}


// ------------------------------------------------------------------------------------------
// Running the server
// ------------------------------------------------------------------------------------------

// This is a separate TASK: it runs at the same time as loop(). That way,
// a slow phone cannot make the animation stutter.
void webTask(void *unused) {
  const char *headersToKeep[] = {"X-Auth"};
  webServer.collectHeaders(headersToKeep, 1);
  webServer.on("/",      HTTP_GET,  answerHome);
  webServer.on("/info",  HTTP_GET,  answerInfo);
  webServer.on("/state", HTTP_GET,  answerStatus);
  webServer.on("/page",  HTTP_GET,  answerPage);
  webServer.on("/set",   HTTP_POST, answerSet);
  webServer.on("/data",  HTTP_POST, answerData);
  webServer.begin();
  while (true) {
    webServer.handleClient();
    vTaskDelay(pdMS_TO_TICKS(4));        // rest for 4 thousandths of a second, so others can work
  }
}

void startWebControl() {
  const int workingMemory = 8192;        // bytes
  const int priority = 1;                // the same as loop()
  xTaskCreate(webTask, "web", workingMemory, NULL, priority, NULL);
}

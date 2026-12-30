/*
  WIFINETWORK.H
  Joins a Wi-Fi network, and searches for networks when the app asks for a list.

  Joining a network takes several seconds. If we simply waited for it, the animation would freeze.
  So we only START things here, and checkWifi() looks in on them each time loop() runs.
*/
#pragma once
#include "Settings.h"
#include <WiFi.h>
#include <ESPmDNS.h>

String wifiName = "";                    // empty = Wi-Fi is not set up
String wifiPassword = "";

// Filled in by onWifiEvent() below. "volatile" warns that another part of the ESP32's software
// can change these at any moment.
volatile bool wifiPasswordWasWrong = false;
volatile bool wifiNotFound = false;

uint32_t lastWifiAttempt = 0;
bool searchingForNetworks = false;
char networkList[500] = "";              // the result of the last search

void startWebControl();                  // written in WebControl.h. This line only announces that it exists.


// ------------------------------------------------------------------------------------------
// Connecting
// ------------------------------------------------------------------------------------------

// The numbers are sent to the app, which turns them into messages
enum WifiState {
  WIFI_NOT_SET_UP = 0,
  WIFI_CONNECTING = 1,
  WIFI_CONNECTED = 2,
  WIFI_WRONG_PASSWORD = 3,
  WIFI_NOT_FOUND = 4
};

WifiState currentWifiState() {
  if (wifiName == "") return WIFI_NOT_SET_UP;
  if (WiFi.status() == WL_CONNECTED) return WIFI_CONNECTED;
  if (wifiPasswordWasWrong) return WIFI_WRONG_PASSWORD;
  if (wifiNotFound) return WIFI_NOT_FOUND;
  return WIFI_CONNECTING;
}

void connectToWifi() {
  wifiPasswordWasWrong = false;
  wifiNotFound = false;
  lastWifiAttempt = millis();
  WiFi.mode(WIFI_STA);                   // STA = "station", a device that joins someone else's network
  WiFi.disconnect();
  WiFi.begin(wifiName.c_str(), wifiPassword.c_str());
}

// The ESP32 calls this by itself when something happens with the Wi-Fi
void onWifiEvent(WiFiEvent_t event, WiFiEventInfo_t details) {
  if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    wifiPasswordWasWrong = false;
    wifiNotFound = false;
  }
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    int reason = details.wifi_sta_disconnected.reason;
    if (reason == WIFI_REASON_NO_AP_FOUND) wifiNotFound = true;
    // A wrong password shows up as one of these three
    if (reason == WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT) wifiPasswordWasWrong = true;
    if (reason == WIFI_REASON_HANDSHAKE_TIMEOUT) wifiPasswordWasWrong = true;
    if (reason == WIFI_REASON_AUTH_FAIL) wifiPasswordWasWrong = true;
  }
}

void loadWifiLogin() {
  wifiName = notebook.getString("ssid", "");
  wifiPassword = notebook.getString("pass", "");
}

void startWifi() {
  WiFi.persistent(false);                // we remember the login ourselves
  WiFi.onEvent(onWifiEvent);
  WiFi.setHostname(networkName);
  if (wifiName != "") connectToWifi();
}

// The app chose a network, or an empty name to forget the current one
void changeWifi(const String &newName, const String &newPassword) {
  wifiName = newName;
  wifiPassword = newPassword;
  notebook.putString("ssid", wifiName);
  notebook.putString("pass", wifiPassword);
  if (wifiName != "") {
    connectToWifi();
  } else {
    WiFi.disconnect();
    WiFi.mode(WIFI_OFF);
  }
}

// Runs the first time we get connected
void announceOnNetwork() {
  // mDNS lets apps find us by asking the whole network "is there a fiber banner here?",
  // so nobody has to type an IP address
  if (MDNS.begin(networkName)) {
    MDNS.setInstanceName(deviceName);
    MDNS.addService("fiberbanner", "tcp", 80);
  }
  startWebControl();
}


// ------------------------------------------------------------------------------------------
// Searching for networks
// ------------------------------------------------------------------------------------------

void startNetworkSearch() {
  if (searchingForNetworks) return;
  WiFi.mode(WIFI_STA);
  if (WiFi.status() != WL_CONNECTED) WiFi.disconnect();     // we cannot search while trying to connect
  WiFi.scanDelete();
  int result = WiFi.scanNetworks(true);                     // "true" = work in the background
  searchingForNetworks = (result != WIFI_SCAN_FAILED);
}

// Names can contain any character, including the ; and , that we use to separate things.
// So we replace special characters with % and their number, like web addresses do: a space becomes %20.
String encodeText(const String &text) {
  String result;
  for (int i = 0; i < (int)text.length(); i++) {
    uint8_t c = text[i];
    if (isalnum(c) || c == '-' || c == '_' || c == '.') {
      result += (char)c;
    } else {
      char code[4];
      snprintf(code, sizeof(code), "%%%02X", c);            // "%%" prints one % sign
      result += code;
    }
  }
  return result;
}

String decodeText(const String &text) {
  String result;
  int i = 0;
  while (i < (int)text.length()) {
    if (text[i] == '%' && i + 2 < (int)text.length()) {
      String code = text.substring(i + 1, i + 3);
      result += (char)strtol(code.c_str(), NULL, 16);       // 16 = the text is a hexadecimal number
      i += 3;
    } else {
      result += text[i];
      i += 1;
    }
  }
  return result;
}

// Large buildings have many transmitters with the same name. We only want to list each name once.
bool nameAppearedBefore(int index) {
  for (int i = 0; i < index; i++) {
    if (WiFi.SSID(i) == WiFi.SSID(index)) return true;
  }
  return false;
}

// Makes the list: "name,signal strength,needs password" for each network, separated by |
void finishNetworkSearch(int networksFound) {
  String list;
  int listed = 0;
  for (int i = 0; i < networksFound && listed < 12; i++) {  // the strongest networks come first
    String name = WiFi.SSID(i);
    if (name == "" || nameAppearedBefore(i)) continue;

    String needsPassword = "1";
    if (WiFi.encryptionType(i) == WIFI_AUTH_OPEN) needsPassword = "0";
    String entry = encodeText(name) + "," + String(WiFi.RSSI(i)) + "," + needsPassword;

    if (list.length() + entry.length() + 1 >= sizeof(networkList)) break;     // no room for more
    if (listed > 0) list += "|";
    list += entry;
    listed++;
  }
  WiFi.scanDelete();                                        // free the memory
  strlcpy(networkList, list.c_str(), sizeof(networkList));
  searchingForNetworks = false;

  // Go back to what we were doing before the search
  if (wifiName == "") WiFi.mode(WIFI_OFF);
  else if (WiFi.status() != WL_CONNECTED) connectToWifi();
}


// ------------------------------------------------------------------------------------------
// loop() calls this all the time
// ------------------------------------------------------------------------------------------

void checkWifi() {
  if (searchingForNetworks) {
    int result = WiFi.scanComplete();
    if (result == WIFI_SCAN_RUNNING) return;                // not done yet, look again next time
    if (result < 0) result = 0;                             // the search failed, so the list is empty
    finishNetworkSearch(result);
    return;
  }

  WifiState state = currentWifiState();

  static bool announced = false;
  if (state == WIFI_CONNECTED && !announced) {
    announced = true;
    Serial.printf("Wi-Fi connected: http://%s\n", WiFi.localIP().toString().c_str());
    announceOnNetwork();
  }

  // If it does not work, try again every 30 seconds. The router may only have been restarting.
  bool wantsConnection = (state != WIFI_NOT_SET_UP && state != WIFI_CONNECTED);
  if (wantsConnection && millis() - lastWifiAttempt > 30000) connectToWifi();
}

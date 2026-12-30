/*
  CREOL LED Fiber Banner - ESP32 controller for NeoPixels (WS2812 / SK6812) feeding fiber optics
  https://github.com/netadmindave/CreolLedFiberBanner
  Controlled from the "CREOL LED Fiber Banner" app for Android or Windows over Bluetooth LE or Wi-Fi.

  FIRST INSTALL, WITH ARDUINO IDE (later updates can come from the app)
    0. Keep partitions.csv in the same folder as this file. Wireless updates need it.
    1. Boards Manager: install "esp32 by Espressif Systems", version 3.x
    2. Tools > Board: pick your board (ESP32, ESP32-S3, C3, C5 or C6)
    3. Tools > Partition Scheme: "Huge APP (3MB No OTA/1MB SPIFFS)"
       It only lifts the size limit; the layout itself comes from partitions.csv.
    4. Upload. No extra libraries are needed.

  WIRING
    Strip DIN -> GPIO below, through a 330 ohm resistor
    Strip GND -> ESP32 GND AND power supply GND (they must share a ground)
    Strip 5V  -> 5 V supply. Do not run long strips from the ESP32's USB power.

  Everything below can be changed from the app and is saved on the ESP32.
  These are only the first-boot defaults.
*/
#define FW_VERSION      "1.0"
#ifndef FW_BUILD
#define FW_BUILD        0       // set by the GitHub build; 0 means "compiled by hand"
#endif
#define DEFAULT_PIN     4
#define DEFAULT_COUNT   30
#define DEFAULT_MA      500     // current limit for the LEDs, in mA (0 = no limit)
#define MAX_PIXELS      1000
#define DEFAULT_PASSWORD "creol"   // change it in the app. Hold the BOOT button for 8 seconds to go back to this.

#include <Arduino.h>
#include <Preferences.h>
#include <LittleFS.h>
#include <Update.h>
#include <esp_ota_ops.h>
#include <mbedtls/pk.h>
#include <mbedtls/md.h>
#include <mbedtls/sha256.h>
#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <esp_mac.h>
#include <mbedtls/base64.h>
#include <math.h>

#if ESP_ARDUINO_VERSION_MAJOR < 3
#error "Update the 'esp32 by Espressif Systems' boards package to version 3.x in Boards Manager."
#endif
#include <driver/rmt_tx.h>

// ---- Pins offered in the app. Flash, USB, serial and most boot-strapping pins are left out. ----
#if CONFIG_IDF_TARGET_ESP32
  #define CHIP "ESP32"
  static const uint8_t PINS[] = {2,4,5,13,14,15,16,17,18,19,21,22,23,25,26,27,32,33};
  #define RMT_SYMBOLS 256
#elif CONFIG_IDF_TARGET_ESP32S3
  #define CHIP "ESP32-S3"
  static const uint8_t PINS[] = {1,2,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,21,38,39,40,41,42,47,48};
  #define RMT_SYMBOLS 192
#elif CONFIG_IDF_TARGET_ESP32C3
  #define CHIP "ESP32-C3"
  static const uint8_t PINS[] = {0,1,3,4,5,6,7,8,10};
  #define RMT_SYMBOLS 96
#elif CONFIG_IDF_TARGET_ESP32C5
  #define CHIP "ESP32-C5"
  static const uint8_t PINS[] = {0,1,4,5,6,8,9,10,23,24,27};   // 27 is the RGB LED on Espressif's DevKitC-1
  #define RMT_SYMBOLS 96
#elif CONFIG_IDF_TARGET_ESP32C6
  #define CHIP "ESP32-C6"
  static const uint8_t PINS[] = {0,1,2,3,6,7,8,10,11,18,19,20,21,22,23};
  #define RMT_SYMBOLS 96
#else
  #error "Pick an ESP32, ESP32-S3, C3, C5 or C6 board (the ESP32-S2 has no Bluetooth)."
#endif

#define SVC_UUID   "7a1e0001-5c3b-4f0e-9a52-6e656f706978"
#define CMD_UUID   "7a1e0002-5c3b-4f0e-9a52-6e656f706978"   // write:  key=value;key=value
#define STATE_UUID "7a1e0003-5c3b-4f0e-9a52-6e656f706978"   // read, notify (notify = "read me again")
#define INFO_UUID  "7a1e0004-5c3b-4f0e-9a52-6e656f706978"   // read:   chip, pins, patterns
#define DATA_UUID  "7a1e0006-5c3b-4f0e-9a52-6e656f706978"   // write:  picture data, 4-byte offset then bytes
#define MAP_UUID   "7a1e0007-5c3b-4f0e-9a52-6e656f706978"   // read:   one page of the pixel map
#define NETS_UUID  "7a1e0005-5c3b-4f0e-9a52-6e656f706978"   // read:   Wi-Fi scan results

// ===================== Settings =====================
struct Config {
  uint8_t  ver;
  uint8_t  on, bri, pat, spd, siz, rev, pin, ord;
  uint16_t cnt, ma;
  uint32_t c1, c2;
};
#define CFG_VER 1
Config cfg = {CFG_VER, 1, 128, 4, 40, 40, 0, DEFAULT_PIN, 0, DEFAULT_COUNT, DEFAULT_MA, 0xFF6A00, 0x0050FF};

// Byte order on the wire, in the same order as the app's list
static const char *ORDERS[] = {"GRB","RGB","BRG","RBG","GBR","BGR","GRBW","RGBW"};
#define N_ORDERS 8

enum { FROM_BLE, FROM_NET, DATA };
struct Command { uint8_t kind; uint16_t len; uint8_t key[32]; char text[508]; };

// One connected app (see "Password" below)
struct Session { char nonce[33]; uint8_t key[32]; uint32_t counter; uint32_t usedAt; bool active, proven; };
static Session bleSession = {}, netSessions[4] = {};

// ===BEGIN PATTERNS===
// Letters say which controls the app shows: c=color 1, d=color 2, s=speed, z=size, r=reverse
static const char *PATTERNS[] = {
  "Solid:c", "Gradient:cdsr", "Breathe:cs", "Blink:cds", "Rainbow:szr",
  "Wipe:cdsr", "Chase:cdszr", "Scanner:csz", "Comet:cszr", "Waves:cdszr",
  "Stripes:cdszr", "Twinkle:cdsz", "Confetti:sz", "Fire:szr", "Strip test:",
  "My picture:s"
};
#define N_PATTERNS 16
#define PAT_PICTURE 15

static uint8_t fb[MAX_PIXELS][3];
static uint8_t heat[MAX_PIXELS];
static double  phase = 0;         // advances with time and speed, so speed changes never jump
static double  fireAcc = 0;

static inline float fractf_(float x) { return x - floorf(x); }
static inline float clamp01(float x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

static uint32_t hash32(uint32_t x) {
  x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16;
  return x;
}

static void put(int i, uint32_t c, float k) {
  k = clamp01(k);
  fb[i][0] = ((c >> 16) & 255) * k;
  fb[i][1] = ((c >> 8) & 255) * k;
  fb[i][2] = (c & 255) * k;
}

static uint32_t mixColor(uint32_t a, uint32_t b, float t) {
  t = clamp01(t);
  uint32_t out = 0;
  for (int s = 16; s >= 0; s -= 8) {
    float x = (a >> s) & 255, y = (b >> s) & 255;
    out |= (uint32_t)(x + (y - x) * t + 0.5f) << s;
  }
  return out;
}

static uint32_t hue(float h) {
  h = fractf_(h) * 6;
  float r = clamp01(fabsf(h - 3) - 1), g = clamp01(2 - fabsf(h - 2)), b = clamp01(2 - fabsf(h - 4));
  return ((uint32_t)(r * 255) << 16) | ((uint32_t)(g * 255) << 8) | (uint32_t)(b * 255);
}

static void renderPattern(const Config &c, float dt) {
  const int n = c.cnt;
  const float sz = c.siz / 100.0f;
  const double freq = 0.05 * exp(c.spd / 100.0 * 4.382);   // speed 1..100 -> 0.05..4 cycles/s
  phase += dt * freq;

  switch (c.pat) {
    case 0:   // Solid
      for (int i = 0; i < n; i++) put(i, c.c1, 1);
      break;

    case 1: { // Gradient
      float p = (float)(phase * 0.25 - floor(phase * 0.25));
      for (int i = 0; i < n; i++) {
        float t = fractf_((float)i / n * 0.5f - p + 1) * 2;
        put(i, mixColor(c.c1, c.c2, t > 1 ? 2 - t : t), 1);
      }
      break;
    }
    case 2: { // Breathe
      float p = (float)(phase * 0.5 - floor(phase * 0.5));
      float k = 0.04f + 0.96f * (0.5f - 0.5f * cosf(p * 2 * PI));
      for (int i = 0; i < n; i++) put(i, c.c1, k);
      break;
    }
    case 3: { // Blink (tops out at 2 color cycles per second)
      float p = (float)(phase * 0.5 - floor(phase * 0.5));
      for (int i = 0; i < n; i++) put(i, p < 0.5f ? c.c1 : c.c2, 1);
      break;
    }
    case 4: { // Rainbow: size = how much strip one full rainbow covers
      float len = 6 + sz * sz * 294, p = (float)(phase * 0.5 - floor(phase * 0.5));
      for (int i = 0; i < n; i++) put(i, hue(i / len - p + 1), 1);
      break;
    }
    case 5: { // Wipe
      float p = (float)(phase * 0.25 - floor(phase * 0.25)) * 2;
      bool second = p >= 1;
      float edge = (second ? p - 1 : p) * n;
      for (int i = 0; i < n; i++) {
        float k = clamp01(edge - i);
        put(i, second ? mixColor(c.c1, c.c2, k) : mixColor(c.c2, c.c1, k), 1);
      }
      break;
    }
    case 6: { // Chase: short dots of color 1 on a dim color 2 background
      int w = 1 + (int)(sz * 9), period = w * 3;
      float off = (float)fmod(phase * 6, period);
      for (int i = 0; i < n; i++) {
        float x = fmodf(i - off + period, period);
        float k = clamp01(x < 1 ? x : (x <= w ? 1 : w + 1 - x));
        put(i, mixColor(mixColor(0, c.c2, 0.25f), c.c1, k), 1);
      }
      break;
    }
    case 7: { // Scanner: bounces end to end
      float p = (float)(phase * 0.5 - floor(phase * 0.5)) * 2;
      float pos = (p > 1 ? 2 - p : p) * (n - 1), w = 1 + sz * n * 0.25f;
      for (int i = 0; i < n; i++) { float k = clamp01(1 - fabsf(i - pos) / w); put(i, c.c1, k * k); }
      break;
    }
    case 8: { // Comet: tail runs off the end before the next one starts
      float tail = 2 + sz * n * 0.6f, pos = (float)(phase * 0.5 - floor(phase * 0.5)) * (n + tail);
      for (int i = 0; i < n; i++) {
        float d = pos - i;
        float k = d < 0 ? clamp01(1 + d) : clamp01(1 - d / tail);
        put(i, c.c1, k * k);
      }
      break;
    }
    case 9: { // Waves: two sine waves blending the colors
      float len = 6 + sz * 60;
      float a = (float)fmod(phase * 0.5, 1.0) * 2 * PI, b = (float)fmod(phase * 0.3, 1.0) * 2 * PI;
      for (int i = 0; i < n; i++) {
        float v = sinf(i / len * 2 * PI - a) + sinf(i / (len * 1.7f) * 2 * PI + b);
        put(i, mixColor(c.c1, c.c2, 0.5f + v * 0.25f), 1);
      }
      break;
    }
    case 10: { // Stripes
      int w = 1 + (int)(sz * 29);
      float off = (float)fmod(phase * 6, 2.0 * w);
      for (int i = 0; i < n; i++) {
        float x = fmodf(i - off + 2 * w, 2 * w);
        put(i, x < w ? c.c1 : c.c2, 1);
      }
      break;
    }
    case 11:   // Twinkle (two colors)
    case 12: { // Confetti (random colors). Size = how many are lit
      for (int i = 0; i < n; i++) {
        double t = phase * 0.6 + (hash32(i + 1) & 0xFFFF) / 65536.0;
        uint32_t h = hash32((uint32_t)t * 7919u + i * 104729u + 17u);
        float f = (float)(t - floor(t));
        float k = ((h & 255) < 12 + sz * 200) ? sinf(f * PI) : 0;
        uint32_t col = c.pat == 11 ? ((h >> 8 & 1) ? c.c1 : c.c2) : hue((h >> 8 & 255) / 256.0f);
        put(i, col, k * k);
      }
      break;
    }
    case 13: { // Fire: size = flame height
      fireAcc += dt * (15 + c.spd * 0.6);
      int steps = fireAcc; if (steps > 4) steps = 4;
      fireAcc -= (int)fireAcc;
      int cooling = 2 + (int)((1.05f - sz) * 900 / (n + 5));
      while (steps-- > 0) {
        for (int i = 0; i < n; i++) { int d = random(0, cooling + 1); heat[i] = heat[i] > d ? heat[i] - d : 0; }
        for (int i = n - 1; i >= 2; i--) heat[i] = (heat[i-1] + heat[i-2] + heat[i-2]) / 3;
        if (random(255) < 130) {
          int y = random(0, n < 7 ? n : 7);
          int v = heat[y] + random(160, 255); heat[y] = v > 255 ? 255 : v;
        }
      }
      for (int i = 0; i < n; i++) {
        int t = heat[i] * 3;   // black -> red -> yellow -> white
        fb[i][0] = t > 255 ? 255 : t;
        fb[i][1] = t > 510 ? 255 : (t > 255 ? t - 255 : 0);
        fb[i][2] = t > 510 ? (t - 510) / 2 : 0;
      }
      break;
    }
    default:  // Strip test: first green, last red, every 10th blue, the rest dim white
      for (int i = 0; i < n; i++) put(i, 0x303030, 1);
      for (int i = 9; i < n; i += 10) put(i, 0x0000FF, 1);
      put(n - 1, 0xFF0000, 1);
      put(0, 0x00FF00, 1);
  }
}

static uint8_t gammaLut[256];
static void buildGamma() { for (int i = 0; i < 256; i++) gammaLut[i] = (uint8_t)(powf(i / 255.0f, 2.2f) * 255 + 0.5f); }

// Turns the frame buffer into wire bytes: gamma, brightness, current limit, direction, color order.
static size_t encodeFrame(const Config &c, uint8_t *out) {
  const int n = c.cnt;
  const bool rgbw = c.ord >= 6;
  static const uint8_t MAP[8][3] = {{1,0,2},{0,1,2},{2,0,1},{0,2,1},{1,2,0},{2,1,0},{1,0,2},{0,1,2}};
  uint32_t scale = c.on ? (uint32_t)c.bri * c.bri * 65536UL / 65025UL : 0;   // squared = even-looking steps
  size_t k = 0;
  uint32_t sum = 0;
  for (int i = 0; i < n; i++) {
    const uint8_t *p = fb[c.rev ? n - 1 - i : i];
    uint8_t v[3], w = 0;
    for (int j = 0; j < 3; j++) v[j] = (gammaLut[p[j]] * scale + 32768) >> 16;
    if (rgbw) {   // use the white LED for the part common to all three colors
      w = min(v[0], min(v[1], v[2]));
      for (int j = 0; j < 3; j++) v[j] -= w;
    }
    for (int j = 0; j < 3; j++) { out[k++] = v[MAP[c.ord][j]]; sum += v[j]; }
    if (rgbw) { out[k++] = w; sum += w; }
  }
  if (c.ma) {   // about 20 mA per fully lit color channel, plus 1 mA idle per pixel
    uint32_t need = sum * 20 / 255;
    uint32_t have = c.ma > n + 20 ? c.ma - n : 20;
    if (need > have) {
      uint32_t s = have * 256 / need;
      for (size_t i = 0; i < k; i++) out[i] = (out[i] * s) >> 8;
    }
  }
  return k;
}
// ===END PATTERNS===

// ===================== Pictures made in the app =====================
// The phone works out what each pixel should show from the camera map, and uploads finished frames
// (3 bytes per pixel). They live in flash, so they keep playing without the phone.
#define PIC_FILE "/loop.bin"
struct PicHeader { char magic[4]; uint16_t frames, pixels; uint16_t fps; uint16_t pad; };
static File picFile, upFile;
static PicHeader pic = {};
static uint8_t picA[MAX_PIXELS * 3], picB[MAX_PIXELS * 3];
static int picAt = -1;
static double picPos = 0;
static uint32_t upWant = 0, upGot = 0;
static bool upBad = false, fsOk = false;
enum { UP_PICTURE, UP_MAP, UP_FIRMWARE };
static uint8_t upKind = UP_PICTURE;
static char upResult[16] = "";

static void picRead(int frame, uint8_t *to) {
  size_t len = (size_t)pic.pixels * 3;
  if (!picFile.seek(sizeof(PicHeader) + (uint32_t)frame * len) || picFile.read(to, len) != len) memset(to, 0, len);
}

static void picOpen() {
  if (picFile) picFile.close();
  pic.frames = 0; picAt = -1; picPos = 0;
  if (!fsOk || !LittleFS.exists(PIC_FILE)) return;
  picFile = LittleFS.open(PIC_FILE, "r");
  PicHeader h;
  if (picFile && picFile.read((uint8_t *)&h, sizeof(h)) == sizeof(h) && !memcmp(h.magic, "NPX1", 4)
      && h.frames && h.pixels && h.pixels <= MAX_PIXELS && h.fps
      && picFile.size() == sizeof(h) + (uint32_t)h.frames * h.pixels * 3) pic = h;
  else if (picFile) picFile.close();
}

static void renderPicture(const Config &c, float dt) {
  if ((upWant && upKind == UP_PICTURE) || !pic.frames) {                 // nothing uploaded yet, or an upload is in progress
    memset(fb, 0, sizeof(fb));
    return;
  }
  picPos = fmod(picPos + dt * pic.fps * pow(2, (c.spd - 50) / 25.0), pic.frames);   // speed 50 = as designed
  int f = (int)picPos;
  if (f >= pic.frames) f = 0;
  if (f != picAt) {
    int next = (f + 1) % pic.frames;
    if (picAt >= 0 && f == (picAt + 1) % pic.frames) memcpy(picA, picB, sizeof(picA));
    else picRead(f, picA);
    picRead(next, picB);
    picAt = f;
  }
  int k = (int)((picPos - f) * 256);           // blend between frames for smooth motion
  for (int i = 0; i < c.cnt; i++)
    for (int j = 0; j < 3; j++) {
      int a = i < pic.pixels ? picA[i * 3 + j] : 0, b = i < pic.pixels ? picB[i * 3 + j] : 0;
      fb[i][j] = a + (((b - a) * k) >> 8);
    }
}

// up=<id>,<frames>,<pixels>,<fps>
static void uploadBegin(const char *v) {
  int id = 0, frames = 0, pixels = 0, fps = 0;
  upBad = true; upWant = 0; upGot = 0; upKind = UP_PICTURE;
  if (upFile) upFile.close();
  if (sscanf(v, "%d,%d,%d,%d", &id, &frames, &pixels, &fps) != 4 || !fsOk) return;
  if (frames < 1 || frames > 2000 || pixels < 1 || pixels > MAX_PIXELS || fps < 1 || fps > 60) return;
  if (picFile) picFile.close();
  pic.frames = 0;
  LittleFS.remove(PIC_FILE);                   // there may not be room for the old and the new one
  uint32_t bytes = (uint32_t)frames * pixels * 3;
  if (bytes + 16384 > LittleFS.totalBytes() - LittleFS.usedBytes()) return;
  upFile = LittleFS.open(PIC_FILE, "w");
  PicHeader h = {{'N','P','X','1'}, (uint16_t)frames, (uint16_t)pixels, (uint16_t)fps, 0};
  if (!upFile || upFile.write((uint8_t *)&h, sizeof(h)) != sizeof(h)) return;
  upWant = bytes; upBad = false;
}

// The camera map is kept here too, as text the apps understand, so every phone and PC shares it.
// mup=<id>,<bytes>
#define MAP_FILE "/map.txt"
#define MAP_TEMP "/map.tmp"
#define MAP_PAGE 480
static uint32_t mapId = 0;
static char mapPage[MAP_PAGE + 8] = "";

static void mapUploadBegin(const char *v) {
  int id = 0, bytes = 0;
  upBad = true; upWant = 0; upGot = 0; upKind = UP_MAP;
  if (upFile) upFile.close();
  if (sscanf(v, "%d,%d", &id, &bytes) != 2 || !fsOk || bytes < 1 || bytes > 16000) return;
  upFile = LittleFS.open(MAP_TEMP, "w");
  if (!upFile) return;
  upWant = bytes; upBad = false;
}

// Loads page n as "n:text". An empty text means the end.
static void mapReadPage(int n) {
  int k = snprintf(mapPage, 8, "%d:", n);
  size_t got = 0;
  if (fsOk && mapId && LittleFS.exists(MAP_FILE)) {
    File f = LittleFS.open(MAP_FILE, "r");
    if (f && f.seek((uint32_t)n * MAP_PAGE)) got = f.read((uint8_t *)mapPage + k, MAP_PAGE);
    if (f) f.close();
  }
  mapPage[k + got] = 0;
}

// ===================== Wireless firmware updates =====================
// Only firmware signed with the project's private key is accepted. This is the matching public key.
static const char FW_PUBLIC_KEY[] =
  "-----BEGIN PUBLIC KEY-----\n"
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAENTB7HYV/Q3ZxIoy2fzGKs/9h3bo7\n"
  "DugZmzjqDw00EfLsbgKvi/J5ZmunNvWhr7TdHuOE/4fBCG/w7gmD+xMVfg==\n"
  "-----END PUBLIC KEY-----\n";

static bool fwActive = false;
static uint32_t fwLastData = 0, restartAt = 0;
static uint8_t fwSig[80];
static size_t fwSigLen = 0;
static mbedtls_sha256_context fwSha;

static void firmwareStop() {
  if (!fwActive) return;
  fwActive = false;
  Update.abort();
  mbedtls_sha256_free(&fwSha);
  upWant = 0; upBad = true;
}

// fwup=<id>,<bytes>,<signature in base64>
static void firmwareBegin(const char *v) {
  int id = 0, bytes = 0, at = 0;
  upBad = true; upWant = 0; upGot = 0; upKind = UP_FIRMWARE;
  if (upFile) upFile.close();
  if (sscanf(v, "%d,%d,%n", &id, &bytes, &at) != 2 || !at || bytes < 1) return;
  if (mbedtls_base64_decode(fwSig, sizeof(fwSig), &fwSigLen, (const uint8_t *)v + at, strlen(v + at))) return;
  const esp_partition_t *slot = esp_ota_get_next_update_partition(NULL);
  if (!slot || (uint32_t)bytes > slot->size || !Update.begin(bytes, U_FLASH)) return;
  mbedtls_sha256_init(&fwSha);
  mbedtls_sha256_starts(&fwSha, 0);
  fwActive = true; fwLastData = millis();
  upWant = bytes; upBad = false;
}

static size_t firmwareWrite(const uint8_t *d, size_t len) {
  fwLastData = millis();
  mbedtls_sha256_update(&fwSha, d, len);
  return Update.write((uint8_t *)d, len);
}

static bool signatureOk() {
  uint8_t hash[32];
  mbedtls_sha256_finish(&fwSha, hash);
  mbedtls_pk_context pk;
  mbedtls_pk_init(&pk);
  bool ok = mbedtls_pk_parse_public_key(&pk, (const uint8_t *)FW_PUBLIC_KEY, sizeof(FW_PUBLIC_KEY)) == 0
         && mbedtls_pk_verify(&pk, MBEDTLS_MD_SHA256, hash, sizeof(hash), fwSig, fwSigLen) == 0;
  mbedtls_pk_free(&pk);
  return ok;
}

static void firmwareEnd(int id, bool complete) {
  bool ok = fwActive && complete && signatureOk() && Update.end();   // end() also checks the image itself
  if (ok) {
    fwActive = false;
    mbedtls_sha256_free(&fwSha);
    upWant = 0; upBad = true;
    restartAt = millis() + 3500;       // leave time for the app to hear about it
  } else firmwareStop();
  snprintf(upResult, sizeof(upResult), "%d%s", id, ok ? "ok" : "er");
}

// New firmware counts as good only after it has run for a while. If it crashes first, the ESP32
// goes back to the previous version by itself.
extern "C" bool verifyRollbackLater() { return true; }
SET_LOOP_TASK_STACK_SIZE(16 * 1024);   // checking a signature needs more than the usual 8 KB

static void uploadData(const uint8_t *d, size_t len) {
  if (upBad || !upWant || len <= 4) return;
  uint32_t off;
  memcpy(&off, d, 4);
  d += 4; len -= 4;
  if (off + len <= upGot) return;              // a repeat of something already stored
  if (off != upGot || upGot + len > upWant) { upBad = true; return; }
  size_t wrote = upKind == UP_FIRMWARE ? firmwareWrite(d, len) : upFile.write(d, len);
  if (wrote != len) { upBad = true; return; }
  upGot += len;
}

static void uploadEnd(const char *id) {
  bool ok = !upBad && upWant && upGot == upWant;
  if (upFile) upFile.close();
  if (upKind == UP_FIRMWARE) { firmwareEnd(atoi(id), ok); return; }
  if (upKind == UP_MAP) {
    upWant = 0; upBad = true;
    if (ok) { LittleFS.remove(MAP_FILE); ok = LittleFS.rename(MAP_TEMP, MAP_FILE); }
    if (ok) mapId = atoi(id);
    snprintf(upResult, sizeof(upResult), "%d%s", atoi(id), ok ? "ok" : "er");
    return;
  }
  upWant = 0; upBad = true;
  if (!ok && fsOk) LittleFS.remove(PIC_FILE);
  picOpen();
  ok = ok && pic.frames;
  if (ok) { cfg.pat = PAT_PICTURE; cfg.on = 1; }
  snprintf(upResult, sizeof(upResult), "%d%s", atoi(id), ok ? "ok" : "er");
}

// ===================== Camera mapping =====================
// The app lights one pixel at a time while the camera looks for it.
static int mapPixel = -3;                      // 0.. = that pixel, -1 = all dark, -2 = all lit, -3 = not mapping
static int mapLevel = 255;
static uint32_t mapUntil = 0;

static void renderMapping() {
  memset(fb, 0, sizeof(fb));
  for (int i = 0; i < cfg.cnt; i++) if (mapPixel == -2 || i == mapPixel) fb[i][0] = fb[i][1] = fb[i][2] = 255;
}

// ===================== LED output (RMT hardware) =====================
static uint8_t wire[MAX_PIXELS * 4];
static rmt_channel_handle_t rmtChan = NULL;
static rmt_encoder_handle_t rmtEnc = NULL;
static int activePin = -1;

static bool pinAllowed(int p) {
  for (uint8_t x : PINS) if (x == p) return true;
  return false;
}

static void ledSend(size_t len) {
  if (!rmtChan || !len) return;
  rmt_transmit_config_t tx = {};
  if (rmt_transmit(rmtChan, rmtEnc, wire, len, &tx) == ESP_OK) rmt_tx_wait_all_done(rmtChan, 200);
  delayMicroseconds(300);   // latch
}

// Turn off "count" pixels on the current pin (used before the pin, count or type changes)
static void ledBlank(int count) {
  memset(wire, 0, sizeof(wire));
  ledSend((size_t)count * (cfg.ord >= 6 ? 4 : 3));
}

static void ledBegin(int pin) {
  if (rmtChan) {
    rmt_disable(rmtChan);
    rmt_del_channel(rmtChan);
    rmtChan = NULL;
    pinMode(activePin, INPUT_PULLDOWN);
  }
  if (!rmtEnc) {
    rmt_bytes_encoder_config_t e = {};
    e.bit0.level0 = 1; e.bit0.duration0 = 4; e.bit0.level1 = 0; e.bit0.duration1 = 8;   // 0.4 / 0.8 us
    e.bit1.level0 = 1; e.bit1.duration0 = 8; e.bit1.level1 = 0; e.bit1.duration1 = 4;   // 0.8 / 0.4 us
    e.flags.msb_first = 1;
    ESP_ERROR_CHECK(rmt_new_bytes_encoder(&e, &rmtEnc));
  }
  rmt_tx_channel_config_t t = {};
  t.gpio_num = (gpio_num_t)pin;
  t.clk_src = RMT_CLK_SRC_DEFAULT;
  t.resolution_hz = 10000000;            // 0.1 us ticks
  t.mem_block_symbols = RMT_SYMBOLS;     // a big buffer prevents flicker while the radios are busy
  t.trans_queue_depth = 1;
  esp_err_t err = rmt_new_tx_channel(&t, &rmtChan);
  if (err != ESP_OK) { rmtChan = NULL; Serial.printf("LED output failed on GPIO %d: %s\n", pin, esp_err_to_name(err)); return; }
  rmt_enable(rmtChan);
  activePin = pin;
  Serial.printf("LED output on GPIO %d\n", pin);
}

// ===================== Shared state =====================
Preferences prefs;
QueueHandle_t cmdQueue;
SemaphoreHandle_t txtLock, sendLock;
static char stateTxt[460], infoTxt[512], helloTxt[120], netsTxt[500];
static char devName[20], hostName[20];
String wifiSsid, wifiPass;
volatile bool wifiBadPass = false, wifiNoAp = false;
bool netStarted = false, scanning = false;
uint32_t lastWifiTry = 0;
BLECharacteristic *chState = NULL, *chNets = NULL, *chMap = NULL, *chInfo = NULL;
volatile bool bleConnected = false, needAdvertise = false;
bool cfgDirty = false, stateDirty = true;
uint32_t dirtyAt = 0, stateAt = 0;

static String urlEncode(const String &s) {
  String o; char b[4];
  for (size_t i = 0; i < s.length(); i++) {
    uint8_t c = s[i];
    if (isalnum(c) || c == '-' || c == '_' || c == '.') o += (char)c;
    else { snprintf(b, sizeof(b), "%%%02X", c); o += b; }
  }
  return o;
}

static String urlDecode(const char *s) {
  String o;
  for (; *s; s++) {
    if (*s == '%' && isxdigit((uint8_t)s[1]) && isxdigit((uint8_t)s[2])) {
      char h[3] = {s[1], s[2], 0};
      o += (char)strtol(h, NULL, 16);
      s += 2;
    } else o += *s;
  }
  return o;
}

static void buildInfo() {
  String s = String("v=5;chip=" CHIP ";ver=" FW_VERSION ";fw=") + FW_BUILD + ";ota=" + (esp_ota_get_next_update_partition(NULL) ? 1 : 0)
           + ";flash=" + ESP.getFlashChipSize() / 1048576 + ";room=" + (fsOk ? LittleFS.totalBytes() : 0) + ";name=" + devName + ";max=" + MAX_PIXELS + ";pins=";
  bool first = true;
  for (uint8_t p : PINS) { if (!first) s += ','; first = false; s += p; }
  s += ";pats=";
  for (int i = 0; i < N_PATTERNS; i++) { if (i) s += ','; s += PATTERNS[i]; }
  strlcpy(infoTxt, s.c_str(), sizeof(infoTxt));
}

static int wifiState() {   // 0 not set up, 1 connecting, 2 connected, 3 wrong password, 4 network not found
  if (!wifiSsid.length()) return 0;
  if (WiFi.status() == WL_CONNECTED) return 2;
  if (wifiBadPass) return 3;
  if (wifiNoAp) return 4;
  return 1;
}

static void publishState() {
  char b[sizeof(stateTxt)];
  int w = wifiState();
  snprintf(b, sizeof(b),
    "on=%u;bri=%u;pat=%u;spd=%u;siz=%u;rev=%u;pin=%u;ord=%u;cnt=%u;ma=%u;c1=%06lX;c2=%06lX;wst=%d;scn=%d;ssid=%s;ip=%s;pf=%u;mid=%lu;upr=%s",
    cfg.on, cfg.bri, cfg.pat, cfg.spd, cfg.siz, cfg.rev, cfg.pin, cfg.ord, cfg.cnt, cfg.ma,
    (unsigned long)cfg.c1, (unsigned long)cfg.c2, w, scanning ? 1 : 0,
    urlEncode(wifiSsid).c_str(), w == 2 ? WiFi.localIP().toString().c_str() : "",
    pic.frames, (unsigned long)mapId, upResult);
  xSemaphoreTake(txtLock, portMAX_DELAY);
  bool changed = strcmp(b, stateTxt) != 0;
  if (changed) strcpy(stateTxt, b);
  bool tell = changed && chState && bleSession.proven;
  if (tell) chState->setValue((uint8_t *)b, strlen(b));
  xSemaphoreGive(txtLock);
  if (tell) {
    if (bleConnected) chState->notify();   // app reads the full value when it sees this
  }
}

// ===BEGIN AUTH===
// ===================== Password =====================
// The password itself is never sent. The ESP32 hands out a random challenge, and both sides work out
//   key = HMAC-SHA256(password, challenge)
// Bluetooth: the app proves it has the key once per connection.
// Wi-Fi: every request carries a rising counter and an HMAC of counter, path and body.
// Secrets sent to the ESP32 (a new password, the Wi-Fi password) are encrypted with the same key.
static String password = DEFAULT_PASSWORD;
static uint8_t badTries = 0;
static uint32_t blockedUntil = 0;

static void hmac(const uint8_t *key, size_t keyLen, const void *msg, size_t len, uint8_t out[32]) {
  mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), key, keyLen, (const uint8_t *)msg, len, out);
}

static void toHex(const uint8_t *in, size_t n, char *out) {
  for (size_t i = 0; i < n; i++) sprintf(out + i * 2, "%02x", in[i]);
  out[n * 2] = 0;
}

static int nibble(char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1; }

static bool fromHex(const char *in, uint8_t *out, size_t n) {
  for (size_t i = 0; i < n; i++) {
    int a = nibble(in[i * 2]), b = a < 0 ? -1 : nibble(in[i * 2 + 1]);
    if (b < 0) return false;
    out[i] = a << 4 | b;
  }
  return true;
}

static void sessionStart(Session &s) {
  uint8_t r[16];
  esp_fill_random(r, sizeof(r));
  toHex(r, sizeof(r), s.nonce);
  hmac((const uint8_t *)password.c_str(), password.length(), s.nonce, 32, s.key);
  s.counter = 0; s.usedAt = millis(); s.active = true; s.proven = false;
}

// Compares in constant time, and pauses all checking for 20 seconds after 5 wrong tries in a row
static bool proofOk(Session &s, const void *msg, size_t len, const char *hex) {
  if (badTries >= 5) {
    if ((int32_t)(millis() - blockedUntil) < 0) return false;
    badTries = 4;                      // one more try, then blocked again
  }
  uint8_t want[32], got[32], diff = 0;
  hmac(s.key, 32, msg, len, want);
  bool ok = strlen(hex) == 64 && fromHex(hex, got, 32);
  if (ok) for (int i = 0; i < 32; i++) diff |= want[i] ^ got[i];
  ok = ok && !diff;
  if (ok) { badTries = 0; s.proven = true; }
  else if (++badTries >= 5) blockedUntil = millis() + 20000;
  return ok;
}

// A slot for a new Wi-Fi app. Apps that are in use are not pushed out by strangers.
static Session *netSessionNew() {
  Session *best = NULL;
  uint32_t now = millis(), bestAge = 0;
  for (Session &s : netSessions) {
    if (!s.active) { best = &s; break; }
    uint32_t age = now - s.usedAt;
    if (s.proven && age < 60000) continue;
    if (!best || age > bestAge) { best = &s; bestAge = age; }
  }
  if (best) sessionStart(*best);
  return best;
}

// auth = "<challenge>.<counter>.<proof>"
static bool netRequestOk(const char *auth, const char *path, const char *body, size_t bodyLen, uint8_t key[32]) {
  if (strlen(auth) < 33 + 2 + 64 || auth[32] != '.') return false;
  char *dot = NULL;
  uint32_t counter = strtoul(auth + 33, &dot, 10);
  if (*dot != '.' || !counter) return false;
  for (Session &s : netSessions) {
    if (!s.active || memcmp(s.nonce, auth, 32)) continue;
    if (counter <= s.counter) return false;            // a recorded request played back
    String msg = String(counter) + "\n" + path + "\n";
    size_t head = msg.length();
    uint8_t *all = (uint8_t *)malloc(head + bodyLen);
    if (!all) return false;
    memcpy(all, msg.c_str(), head);
    memcpy(all + head, body, bodyLen);
    bool ok = proofOk(s, all, head + bodyLen, dot + 1);
    free(all);
    if (ok) { s.counter = counter; s.usedAt = millis(); memcpy(key, s.key, 32); }
    return ok;
  }
  return false;
}

// Undoes the app's encryption: 8 characters of random text, then the bytes in hex
static bool unseal(const uint8_t key[32], const char *in, String &out) {
  size_t len = strlen(in);
  out = "";
  if (len < 8 || len > 8 + 128 || len % 2) return false;
  uint8_t pad[32], msg[13] = {'s','e','a','l'}, c;
  memcpy(msg + 4, in, 8);
  for (size_t i = 0; i < (len - 8) / 2; i++) {
    if (i % 32 == 0) { msg[12] = i / 32; hmac(key, 32, msg, 13, pad); }
    if (!fromHex(in + 8 + i * 2, &c, 1)) return false;
    c ^= pad[i % 32];
    if (!c) return false;
    out += (char)c;
  }
  return true;
}
// ===END AUTH===

// ===================== Commands =====================
static long num(const char *v, long lo, long hi) { long x = atol(v); return x < lo ? lo : (x > hi ? hi : x); }

static void wifiConnect() {
  { wifiBadPass = false; wifiNoAp = false; }
  lastWifiTry = millis();
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
}

static void bleLock();

// npw=<id>,<encrypted password>
static void changePassword(const char *v, const uint8_t key[32]) {
  const char *comma = strchr(v, ',');
  String p;
  bool ok = comma && unseal(key, comma + 1, p) && p.length() >= 4 && p.length() <= 32 && prefs.putString("pw", p);
  if (ok) {
    xSemaphoreTake(txtLock, portMAX_DELAY);
    password = p;
    for (Session &s : netSessions) if (memcmp(s.key, key, 32)) s.active = false;   // everyone else logs in again
    bool other = memcmp(bleSession.key, key, 32);
    xSemaphoreGive(txtLock);
    if (other) bleLock();
  }
  snprintf(upResult, sizeof(upResult), "%d%s", atoi(v), ok ? "ok" : "er");
}

// Holding the BOOT button shows you have the board in your hands, so it brings back the default password
#if CONFIG_IDF_TARGET_ESP32C5
  #define BOOT_BUTTON 28
#elif CONFIG_IDF_TARGET_ESP32C3 || CONFIG_IDF_TARGET_ESP32C6
  #define BOOT_BUTTON 9
#else
  #define BOOT_BUTTON 0
#endif
static void checkResetButton() {
  static uint32_t since = 0;
  static bool done = false;
  if (digitalRead(BOOT_BUTTON)) { since = 0; done = false; return; }
  if (!since) since = millis() | 1;
  if (done || millis() - since < 8000) return;
  done = true;
  prefs.remove("pw");
  xSemaphoreTake(txtLock, portMAX_DELAY);
  password = DEFAULT_PASSWORD;
  badTries = 0;
  for (Session &s : netSessions) s.active = false;
  xSemaphoreGive(txtLock);
  bleLock();
  ledBlank(cfg.cnt);
  delay(800);                          // the lights go dark for a moment to confirm
  Serial.println("Password is back to the default");
}

static void applyCommand(Command &m) {
  if (m.kind == DATA) { uploadData((const uint8_t *)m.text, m.len); return; }
  const bool fromBle = m.kind == FROM_BLE;
  Config was = cfg;
  bool newWifi = false;
  String nSsid, nPass;
  char *save = NULL;
  for (char *tok = strtok_r(m.text, ";\n", &save); tok; tok = strtok_r(NULL, ";\n", &save)) {
    char *v = strchr(tok, '=');
    if (!v) continue;
    *v++ = 0;
    if      (!strcmp(tok, "on"))  cfg.on  = num(v, 0, 1);
    else if (!strcmp(tok, "bri")) cfg.bri = num(v, 1, 255);
    else if (!strcmp(tok, "pat")) cfg.pat = num(v, 0, N_PATTERNS - 1);
    else if (!strcmp(tok, "spd")) cfg.spd = num(v, 1, 100);
    else if (!strcmp(tok, "siz")) cfg.siz = num(v, 1, 100);
    else if (!strcmp(tok, "rev")) cfg.rev = num(v, 0, 1);
    else if (!strcmp(tok, "ord")) cfg.ord = num(v, 0, N_ORDERS - 1);
    else if (!strcmp(tok, "cnt")) cfg.cnt = num(v, 1, MAX_PIXELS);
    else if (!strcmp(tok, "ma"))  cfg.ma  = num(v, 0, 60000);
    else if (!strcmp(tok, "c1"))  cfg.c1  = strtoul(v, NULL, 16) & 0xFFFFFF;
    else if (!strcmp(tok, "c2"))  cfg.c2  = strtoul(v, NULL, 16) & 0xFFFFFF;
    else if (!strcmp(tok, "pin")) { int p = atoi(v); if (pinAllowed(p)) cfg.pin = p; }
    else if (!strcmp(tok, "one")) { mapPixel = num(v, -3, MAX_PIXELS - 1); mapUntil = millis() + 15000; }
    else if (!strcmp(tok, "lvl")) mapLevel = num(v, 1, 255);
    else if (!strcmp(tok, "up"))  { firmwareStop(); uploadBegin(v); }
    else if (!strcmp(tok, "fwup")) { firmwareStop(); firmwareBegin(v); ledBlank(cfg.cnt); }
    else if (!strcmp(tok, "mup")) { firmwareStop(); mapUploadBegin(v); }
    else if (!strcmp(tok, "mpg")) {
      xSemaphoreTake(txtLock, portMAX_DELAY);
      mapReadPage(num(v, 0, 99));
      if (chMap && bleSession.proven) chMap->setValue((uint8_t *)mapPage, strlen(mapPage));
      xSemaphoreGive(txtLock);
    }
    else if (!strcmp(tok, "fin")) {
      uint32_t before = mapId;
      uploadEnd(v);
      if (mapId != before) prefs.putUInt("mid", mapId);
    }
    // Wi-Fi settings are accepted over Bluetooth only, never from the network
    else if (fromBle && !strcmp(tok, "ssid")) { nSsid = urlDecode(v); newWifi = true; }
    else if (fromBle && !strcmp(tok, "pass")) { if (!unseal(m.key, v, nPass)) newWifi = false; }
    else if (!strcmp(tok, "npw")) changePassword(v, m.key);
    else if (fromBle && !strcmp(tok, "scan") && !scanning) {
      WiFi.mode(WIFI_STA);
      if (WiFi.status() != WL_CONNECTED) WiFi.disconnect();   // a pending connection blocks scanning
      WiFi.scanDelete();
      scanning = WiFi.scanNetworks(true) != WIFI_SCAN_FAILED;
    }
  }

  if (cfg.pin != was.pin || cfg.cnt < was.cnt || (cfg.ord >= 6) != (was.ord >= 6)) {
    Config now = cfg; cfg = was;     // blank the strip using the old settings first
    ledBlank(was.cnt);
    cfg = now;
    if (cfg.pin != was.pin) ledBegin(cfg.pin);
  }
  if (cfg.pat != was.pat) { memset(heat, 0, sizeof(heat)); phase = 0; picAt = -1; picPos = 0; }
  if (memcmp(&cfg, &was, sizeof(cfg))) { cfgDirty = true; dirtyAt = millis(); }

  if (newWifi) {
    wifiSsid = nSsid; wifiPass = nPass;
    prefs.putString("ssid", wifiSsid);
    prefs.putString("pass", wifiPass);
    if (wifiSsid.length()) wifiConnect();
    else { WiFi.disconnect(); WiFi.mode(WIFI_OFF); }
  }
  stateDirty = true;
}

static bool queueCommand(const void *data, size_t len, uint8_t kind, const uint8_t *key = NULL) {
  static Command c;                       // guarded by sendLock, which loop() never takes
  if (len >= sizeof(c.text)) return false;
  xSemaphoreTake(sendLock, portMAX_DELAY);
  c.kind = kind;
  c.len = len;
  if (key) memcpy(c.key, key, 32); else memset(c.key, 0, 32);
  memcpy(c.text, data, len);
  c.text[len] = 0;
  bool ok = xQueueSend(cmdQueue, &c, pdMS_TO_TICKS(1500)) == pdTRUE;   // wait while flash catches up
  xSemaphoreGive(sendLock);
  return ok;
}

// ===================== Bluetooth =====================
static uint32_t bleSince = 0;

static const char *helloFor(const Session &s) {
  snprintf(helloTxt, sizeof(helloTxt), "v=5;lock=1;chip=" CHIP ";name=%s;nonce=%s", devName, s.nonce);
  return helloTxt;
}

// Hides everything behind a fresh challenge
static void bleLock() {
  if (!chMap) return;
  xSemaphoreTake(txtLock, portMAX_DELAY);
  sessionStart(bleSession);
  helloFor(bleSession);
  chInfo->setValue((uint8_t *)helloTxt, strlen(helloTxt));
  chState->setValue((uint8_t *)"locked=1", 8);
  chNets->setValue((uint8_t *)"", 0);
  chMap->setValue((uint8_t *)"", 0);
  xSemaphoreGive(txtLock);
}

static void bleLogin(const char *proof) {
  xSemaphoreTake(txtLock, portMAX_DELAY);
  if (proofOk(bleSession, "login", 5, proof)) {
    chInfo->setValue((uint8_t *)infoTxt, strlen(infoTxt));
    chState->setValue((uint8_t *)stateTxt, strlen(stateTxt));
  }
  xSemaphoreGive(txtLock);
}

class ServerCb : public BLEServerCallbacks {
  void onConnect(BLEServer *) override { bleLock(); bleSince = millis(); bleConnected = true; }
  void onDisconnect(BLEServer *) override { bleConnected = false; bleLock(); needAdvertise = true; }
};
class CmdCb : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override {
    size_t len = c->getLength();
    if (len > 5 && len < 80 && !memcmp(c->getData(), "auth=", 5)) {
      char proof[80];
      memcpy(proof, c->getData() + 5, len - 5);
      proof[len - 5] = 0;
      bleLogin(proof);
    } else if (bleSession.proven) queueCommand(c->getData(), len, FROM_BLE, bleSession.key);
  }
};
class DataCb : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override { if (bleSession.proven) queueCommand(c->getData(), c->getLength(), DATA); }
};

static void bleBegin() {
  BLEDevice::init(devName);
  BLEDevice::setMTU(517);
  BLEServer *srv = BLEDevice::createServer();
  srv->setCallbacks(new ServerCb());
  BLEService *svc = srv->createService(BLEUUID(SVC_UUID), 24);
  BLECharacteristic *cmd = svc->createCharacteristic(CMD_UUID, BLECharacteristic::PROPERTY_WRITE);
  cmd->setCallbacks(new CmdCb());
  svc->createCharacteristic(DATA_UUID, BLECharacteristic::PROPERTY_WRITE)->setCallbacks(new DataCb());
  chState = svc->createCharacteristic(STATE_UUID, BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
#if CONFIG_BLUEDROID_ENABLED
  chState->addDescriptor(new BLE2902());   // the newer chips' Bluetooth stack adds this itself
#endif
  chInfo = svc->createCharacteristic(INFO_UUID, BLECharacteristic::PROPERTY_READ);
  chNets = svc->createCharacteristic(NETS_UUID, BLECharacteristic::PROPERTY_READ);
  chMap = svc->createCharacteristic(MAP_UUID, BLECharacteristic::PROPERTY_READ);
  bleLock();
  svc->start();
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SVC_UUID);
  adv->setScanResponse(true);
  BLEDevice::startAdvertising();
}

// ===================== Wi-Fi =====================
WebServer http(80);

static void sendText(const char *src) {
  char b[sizeof(infoTxt)];
  xSemaphoreTake(txtLock, portMAX_DELAY);
  strlcpy(b, src, sizeof(b));
  xSemaphoreGive(txtLock);
  http.send(200, "text/plain", b);
}

static uint8_t netKey[32];                          // the key of the app whose request is being handled

static bool netAllowed(const char *path) {
  String auth = http.header("X-Auth"), body = http.arg("plain");
  xSemaphoreTake(txtLock, portMAX_DELAY);
  bool ok = netRequestOk(auth.c_str(), path, body.c_str(), body.length(), netKey);
  xSemaphoreGive(txtLock);
  if (!ok) http.send(401, "text/plain", "password needed");
  return ok;
}

static void httpTask(void *) {   // own task, so a slow client never stalls the animation
  static const char *wanted[] = {"X-Auth"};
  http.collectHeaders(wanted, 1);
  http.on("/info",  HTTP_GET, [] {
    if (http.hasHeader("X-Auth")) { if (netAllowed("/info")) sendText(infoTxt); return; }
    char b[sizeof(helloTxt)] = "";                 // before logging in: only a name and a challenge
    xSemaphoreTake(txtLock, portMAX_DELAY);
    Session *s = netSessionNew();
    if (s) strlcpy(b, helloFor(*s), sizeof(b));
    xSemaphoreGive(txtLock);
    http.send(s ? 200 : 503, "text/plain", b);
  });
  http.on("/state", HTTP_GET, [] { if (netAllowed("/state")) sendText(stateTxt); });
  http.on("/map",   HTTP_GET, [] { if (netAllowed("/map")) sendText(mapPage); });
  http.on("/set",   HTTP_POST, [] {
    if (!netAllowed("/set")) return;
    String b = http.arg("plain");
    bool ok = b.length() && queueCommand(b.c_str(), b.length(), FROM_NET, netKey);
    http.send(ok ? 200 : 503, "text/plain", ok ? "ok" : "busy");
  });
  http.on("/data",  HTTP_POST, [] {        // same bytes as the Bluetooth version, in base64
    if (!netAllowed("/data")) return;
    String b = http.arg("plain");
    static uint8_t raw[4 + 3840]; size_t n = 0;
    bool ok = mbedtls_base64_decode(raw, sizeof(raw), &n, (const uint8_t *)b.c_str(), b.length()) == 0 && n > 4;
    uint32_t off;
    memcpy(&off, raw, 4);
    for (size_t at = 4; ok && at < n; at += 480) {      // passed on in Bluetooth-sized pieces
      uint8_t piece[484]; size_t len = min((size_t)480, n - at); uint32_t o = off + at - 4;
      memcpy(piece, &o, 4); memcpy(piece + 4, raw + at, len);
      ok = queueCommand(piece, len + 4, DATA);
    }
    http.send(ok ? 200 : 503, "text/plain", ok ? "ok" : "busy");
  });
  http.on("/", HTTP_GET, [] { http.send(200, "text/plain", "CREOL LED Fiber Banner. Use the CREOL LED Fiber Banner app for Android or Windows."); });
  http.begin();
  for (;;) { http.handleClient(); vTaskDelay(pdMS_TO_TICKS(4)); }
}

static void onWifiEvent(WiFiEvent_t e, WiFiEventInfo_t i) {
  if (e == ARDUINO_EVENT_WIFI_STA_GOT_IP) { wifiBadPass = false; wifiNoAp = false; }
  else if (e == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    uint8_t r = i.wifi_sta_disconnected.reason;
    if (r == WIFI_REASON_NO_AP_FOUND) wifiNoAp = true;
    else if (r == WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT || r == WIFI_REASON_HANDSHAKE_TIMEOUT || r == WIFI_REASON_AUTH_FAIL) wifiBadPass = true;
  }
}

static void finishScan(int n) {
  String out;
  int kept = 0;
  for (int i = 0; i < n && kept < 12; i++) {       // results come strongest first
    String s = WiFi.SSID(i);
    if (!s.length()) continue;
    bool dup = false;
    for (int j = 0; j < i; j++) if (WiFi.SSID(j) == s) { dup = true; break; }
    if (dup) continue;
    String row = urlEncode(s) + "," + WiFi.RSSI(i) + "," + (WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? "0" : "1");
    if (out.length() + row.length() + 1 >= sizeof(netsTxt)) break;
    if (kept++) out += '|';
    out += row;
  }
  WiFi.scanDelete();
  strlcpy(netsTxt, out.c_str(), sizeof(netsTxt));
  xSemaphoreTake(txtLock, portMAX_DELAY);
  if (bleSession.proven) chNets->setValue((uint8_t *)netsTxt, strlen(netsTxt));
  xSemaphoreGive(txtLock);
  scanning = false;
  if (wifiSsid.length()) { if (WiFi.status() != WL_CONNECTED) wifiConnect(); }
  else WiFi.mode(WIFI_OFF);
  stateDirty = true;
}

static void wifiLoop() {
  static int last = -1;
  if (scanning) {
    int n = WiFi.scanComplete();
    if (n != WIFI_SCAN_RUNNING) finishScan(n < 0 ? 0 : n);
    return;
  }
  int s = wifiState();
  if (s != last) {
    last = s; stateDirty = true;
    if (s == 2) {
      Serial.printf("Wi-Fi connected: http://%s\n", WiFi.localIP().toString().c_str());
      if (!netStarted) {
        netStarted = true;
        if (MDNS.begin(hostName)) { MDNS.setInstanceName(devName); MDNS.addService("fiberbanner", "tcp", 80); }
        xTaskCreate(httpTask, "http", 8192, NULL, 1, NULL);
      }
    }
  }
  if (s != 0 && s != 2 && millis() - lastWifiTry > 30000) wifiConnect();
}

// ===================== Main =====================
void setup() {
  Serial.begin(115200);
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_BT);
  snprintf(devName, sizeof(devName), "FiberBanner-%02X%02X", mac[4], mac[5]);
  snprintf(hostName, sizeof(hostName), "fiberbanner-%02x%02x", mac[4], mac[5]);

  cmdQueue = xQueueCreate(6, sizeof(Command));
  txtLock = xSemaphoreCreateMutex();
  sendLock = xSemaphoreCreateMutex();
  buildGamma();

  prefs.begin("neopixel", false);      // older name, kept so saved settings carry over
  Config saved;
  if (prefs.getBytesLength("cfg") == sizeof(saved) && prefs.getBytes("cfg", &saved, sizeof(saved)) == sizeof(saved)
      && saved.ver == CFG_VER && saved.cnt >= 1 && saved.cnt <= MAX_PIXELS && saved.pat < N_PATTERNS
      && saved.ord < N_ORDERS && pinAllowed(saved.pin)) cfg = saved;
  wifiSsid = prefs.getString("ssid", "");
  wifiPass = prefs.getString("pass", "");
  password = prefs.getString("pw", DEFAULT_PASSWORD);
  pinMode(BOOT_BUTTON, INPUT_PULLUP);

  fsOk = LittleFS.begin(true);          // the first start formats it, which takes a few seconds
  if (!fsOk) Serial.println("No storage for pictures. Check Tools > Partition Scheme.");
  picOpen();
  mapId = LittleFS.exists(MAP_FILE) ? prefs.getUInt("mid", 0) : 0;
  buildInfo();

  ledBegin(cfg.pin);
  bleBegin();
  WiFi.persistent(false);
  WiFi.onEvent(onWifiEvent);
  WiFi.setHostname(hostName);
  if (wifiSsid.length()) wifiConnect();
  Serial.printf("%s ready on %s\n", devName, CHIP);
}

void loop() {
  static Command cmd;
  static uint32_t lastFrame = 0, advAt = 0;

  while (xQueueReceive(cmdQueue, &cmd, 0) == pdTRUE) applyCommand(cmd);

  uint32_t now = millis();
  if (fwActive && now - fwLastData > 30000) firmwareStop();                  // the app went away
  if (restartAt && (int32_t)(now - restartAt) > 0) ESP.restart();
  static bool confirmed = false;
  if (!confirmed && now > 15000) { confirmed = true; esp_ota_mark_app_valid_cancel_rollback(); }

  if (!fwActive && !restartAt && now - lastFrame >= 16) {
    float dt = (now - lastFrame) / 1000.0f;
    lastFrame = now;
    if (dt > 0.1f) dt = 0.1f;
    Config show = cfg;
    if (mapPixel != -3 && (int32_t)(now - mapUntil) > 0) mapPixel = -3;   // the phone went away
    if (mapPixel != -3) {
      renderMapping();
      show.on = 1; show.rev = 0; show.bri = mapLevel;
    } else if (cfg.pat == PAT_PICTURE) {
      renderPicture(cfg, dt);
      show.rev = 0;                       // positions come from the map, so direction does not apply
    } else renderPattern(cfg, dt);
    ledSend(encodeFrame(show, wire));
  }

  wifiLoop();
  checkResetButton();
  if (bleConnected && !bleSession.proven && now - bleSince > 90000) {   // do not let a stranger hold the only slot
    bleSince = now;
    BLEDevice::getServer()->disconnect(BLEDevice::getServer()->getConnId());
  }

  if (stateDirty && now - stateAt > 150) { stateDirty = false; stateAt = now; publishState(); }

  // Wait for changes to settle before saving, to spare the flash
  if (cfgDirty && now - dirtyAt > 2000) { cfgDirty = false; prefs.putBytes("cfg", &cfg, sizeof(cfg)); }

  if (needAdvertise) { if (!advAt) advAt = now; else if (now - advAt > 300) { needAdvertise = false; advAt = 0; BLEDevice::startAdvertising(); } }
  delay(1);
}

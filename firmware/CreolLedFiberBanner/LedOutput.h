/*
  LEDOUTPUT.H
  Turns the colors in "frame" into electrical pulses on one wire.

  HOW NEOPIXELS LISTEN
    All pixels share one data wire. Each pixel needs 24 bits (8 each for green, red and blue).
    The first pixel keeps the first 24 bits it hears and passes the rest on to the next pixel.

    A bit is a pulse. The LENGTH of the pulse says if it is a 0 or a 1:

        0 bit:  on for 0.4 millionths of a second, then off for 0.8
        1 bit:  on for 0.8 millionths of a second, then off for 0.4

    A pause of about 300 millionths of a second means "show your colors now".

    Those times are too short to control with normal code. The ESP32 has a pulse machine called
    RMT for this. We give it the numbers, and it makes the pulses on its own.
*/
#pragma once
#include "Settings.h"
#include "Patterns.h"
#include <driver/rmt_tx.h>


// ------------------------------------------------------------------------------------------
// Bytes per pixel: one for each color (see COLOR_ORDERS in Settings.h)
// ------------------------------------------------------------------------------------------

int bytesPerPixel(int colorOrder) {
  if (colorOrder >= FIRST_ORDER_WITH_WHITE) return 4;
  return 3;
}


// ------------------------------------------------------------------------------------------
// Gamma
// An LED given half the power looks much brighter than "half" to your eye. Screens correct for
// that, so without the same correction, colors on the strip would look washed out.
// We calculate the correction once for all 256 values and look it up afterward.
// ------------------------------------------------------------------------------------------

uint8_t gammaTable[256];

void prepareGammaTable() {
  for (int i = 0; i < 256; i++) {
    gammaTable[i] = powf(i / 255.0, 2.2) * 255 + 0.5;
  }
}


// ------------------------------------------------------------------------------------------
// From colors to bytes
// "wireBytes" holds exactly what will be sent down the wire, in the right order.
// ------------------------------------------------------------------------------------------

uint8_t wireBytes[MAX_PIXELS * 4];
int wireByteCount = 0;

// Applies the gamma correction and the brightness to one color channel.
// brightnessScale goes from 0 to 65536 instead of 0 to 1, because whole numbers are faster.
uint8_t adjustChannel(uint8_t value, uint32_t brightnessScale) {
  return (gammaTable[value] * brightnessScale + 32768) / 65536;        // + 32768 rounds
}

void addWireByte(uint8_t value) {
  wireBytes[wireByteCount] = value;
  wireByteCount++;
}

// Adds one pixel's bytes in the order that the strip expects
void addPixelToWire(uint8_t red, uint8_t green, uint8_t blue) {
  bool hasWhite = (bytesPerPixel(settings.colorOrder) == 4);
  uint8_t white = 0;
  if (hasWhite) {
    // The part that all three colors share is white, so let the white LED make it
    white = min(red, min(green, blue));
    red -= white;
    green -= white;
    blue -= white;
  }

  // Look at the order's name, such as "GRB", and send the colors in that order
  const char *order = COLOR_ORDERS[settings.colorOrder];
  for (int i = 0; i < 3; i++) {
    if (order[i] == 'R') addWireByte(red);
    if (order[i] == 'G') addWireByte(green);
    if (order[i] == 'B') addWireByte(blue);
  }
  if (hasWhite) addWireByte(white);
}

// Dims everything if the strip would draw more current than allowed.
// A lit color channel draws about 20 mA at full power, and each pixel's chip about 1 mA.
void limitCurrent() {
  if (settings.maxMilliamps == 0) return;          // 0 means no limit

  uint32_t total = 0;
  for (int i = 0; i < wireByteCount; i++) total += wireBytes[i];
  uint32_t milliampsNeeded = total * 20 / 255;

  // What is left for light after all the pixel chips have had their share
  uint32_t milliampsAllowed = 20;
  if (settings.maxMilliamps > settings.pixelCount + 20) {
    milliampsAllowed = settings.maxMilliamps - settings.pixelCount;
  }
  if (milliampsNeeded <= milliampsAllowed) return;

  uint32_t scale = milliampsAllowed * 256 / milliampsNeeded;           // 256 would mean "no change"
  for (int i = 0; i < wireByteCount; i++) {
    wireBytes[i] = wireBytes[i] * scale / 256;
  }
}

void buildWireBytes(bool lightsOn, int brightness, bool reversed) {
  // Squaring the brightness makes the steps of the slider look even
  uint32_t brightnessScale = 0;
  if (lightsOn) brightnessScale = (uint32_t)brightness * brightness * 65536UL / 65025UL;    // 65025 = 255 x 255

  wireByteCount = 0;
  for (int i = 0; i < settings.pixelCount; i++) {
    int source = i;
    if (reversed) source = settings.pixelCount - 1 - i;                // read the frame backward
    Color color = frame[source];
    addPixelToWire(adjustChannel(color.red, brightnessScale),
                   adjustChannel(color.green, brightnessScale),
                   adjustChannel(color.blue, brightnessScale));
  }
  limitCurrent();
}


// ------------------------------------------------------------------------------------------
// The pulse machine (RMT)
// ------------------------------------------------------------------------------------------

rmt_channel_handle_t pulseChannel = NULL;          // the connection to one output pin
rmt_encoder_handle_t pulseEncoder = NULL;          // knows what a 0 and a 1 look like
int activePin = -1;

// Describes the pulses. Times are counted in ticks of 0.1 millionths of a second.
void createPulseEncoder() {
  rmt_bytes_encoder_config_t config = {};
  config.bit0.level0 = 1;  config.bit0.duration0 = 4;    // a 0: on for 0.4
  config.bit0.level1 = 0;  config.bit0.duration1 = 8;    //      off for 0.8
  config.bit1.level0 = 1;  config.bit1.duration0 = 8;    // a 1: on for 0.8
  config.bit1.level1 = 0;  config.bit1.duration1 = 4;    //      off for 0.4
  config.flags.msb_first = 1;                            // send the biggest bit of each byte first
  ESP_ERROR_CHECK(rmt_new_bytes_encoder(&config, &pulseEncoder));
}

void startLedOutput(int pin) {
  // If another pin was in use, let go of it first
  if (pulseChannel != NULL) {
    rmt_disable(pulseChannel);
    rmt_del_channel(pulseChannel);
    pulseChannel = NULL;
    pinMode(activePin, INPUT_PULLDOWN);
  }
  if (pulseEncoder == NULL) createPulseEncoder();

  rmt_tx_channel_config_t config = {};
  config.gpio_num = (gpio_num_t)pin;
  config.clk_src = RMT_CLK_SRC_DEFAULT;
  config.resolution_hz = 10000000;                 // 10 million ticks per second
  config.mem_block_symbols = PULSE_MEMORY;         // a bigger buffer prevents flicker while the radio is busy
  config.trans_queue_depth = 1;

  esp_err_t error = rmt_new_tx_channel(&config, &pulseChannel);
  if (error != ESP_OK) {
    pulseChannel = NULL;
    Serial.printf("LED output failed on GPIO %d: %s\n", pin, esp_err_to_name(error));
    return;
  }
  rmt_enable(pulseChannel);
  activePin = pin;
  Serial.printf("LED output is on GPIO %d\n", pin);
}

// Sends wireBytes to the strip and waits until it is done
void sendWireBytes() {
  if (pulseChannel == NULL || wireByteCount == 0) return;
  rmt_transmit_config_t options = {};
  esp_err_t error = rmt_transmit(pulseChannel, pulseEncoder, wireBytes, wireByteCount, &options);
  if (error == ESP_OK) rmt_tx_wait_all_done(pulseChannel, 200);
  delayMicroseconds(300);                          // the pause that means "show your colors now"
}

void sendFrameToStrip(bool lightsOn, int brightness, bool reversed) {
  buildWireBytes(lightsOn, brightness, reversed);
  sendWireBytes();
}

// Turns every pixel off. NeoPixels keep their last color, so this is needed before
// changing the pin or making the strip shorter. Otherwise, some pixels would stay lit.
void turnStripOff() {
  memset(wireBytes, 0, sizeof(wireBytes));
  wireByteCount = settings.pixelCount * bytesPerPixel(settings.colorOrder);
  sendWireBytes();
}


// ------------------------------------------------------------------------------------------
// The color order test
// How do we find out in which order a strip expects its colors? We send a single lit byte and ask
// a person what they see on the first pixel:
//
//     byte 0 lit, looks green   ->  the order starts with G
//     byte 1 lit, looks red     ->  G, then R
//     the third must be blue    ->  GRB
//
// Then we light byte 3. On a strip with a white LED, that is the first pixel's white. On a normal strip,
// each pixel only takes 3 bytes, so byte 3 already belongs to the SECOND pixel and the first stays dark.
// ------------------------------------------------------------------------------------------

#define COLOR_TEST_OFF -1

int colorTestByte = COLOR_TEST_OFF;      // which byte is lit, 0 to 3
uint32_t colorTestLastRequest = 0;

void lightForColorTest(int byteNumber) {
  colorTestByte = byteNumber;
  colorTestLastRequest = millis();
}

bool isTestingColors() {
  // Stop by itself if the app has been silent for 15 seconds
  if (millis() - colorTestLastRequest > 15000) colorTestByte = COLOR_TEST_OFF;
  return colorTestByte != COLOR_TEST_OFF;
}

void sendColorTest() {
  memset(wireBytes, 0, sizeof(wireBytes));         // everything dark...
  wireBytes[colorTestByte] = 120;                  // ...except for one byte, at about half power
  wireByteCount = settings.pixelCount * 4;         // enough for both kinds of strip
  sendWireBytes();
}

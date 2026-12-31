# CREOL LED Fiber Banner

An ESP32-C5 drives NeoPixels that feed fiber optic bundles in a sign. Apps for Android and Windows control it over
Bluetooth or Wi-Fi. They find out with a camera where each bundle ends up, so that a rainbow or a beam of light sweeps across
the real layout. The photo, the map and all sequences are stored on the ESP32. Every phone and PC sees the same thing, and the
lights keep playing without an app, even after a restart.

## Install

1. **ESP32-C5, once over USB.** Open `firmware/CreolLedFiberBanner/CreolLedFiberBanner.ino` in Arduino IDE with
   "esp32 by Espressif Systems" 3.x installed. Keep `partitions.csv` next to it. Pick your ESP32-C5 board and
   Tools > Partition Scheme > Huge APP, then upload.
2. **Apps.** Get the APK or the Windows installer from [Releases](../../releases/latest).
3. Connect. The default password is `creol`. Change it under Setup.

After that, Setup > Check for updates installs new firmware wirelessly.

Default wiring: ESP32 GPIO 4, then a 74AHCT125 level shifter, then a 330 ohm resistor, then DIN of the strip. The strip,
the ESP32 and the 5 V supply share one ground. The level shifter matters: the ESP32 sends 3.3 V, and 5 V pixels may not see
that as "on". Without it, the strip can stay dark or show random colors.

If the colors are wrong, use Setup > Find the color order. It lights the first pixel and asks what color you see.

## Set up the banner

1. **Setup:** set the number of pixels and the rating of your power supply.
2. **Photo > Choose a photo.** This is the background picture. Drag the corners to the edges of the banner.
3. **Photo > Find lights with the camera.** The lights flash in colors for about 20 seconds. Hold the phone steady.
4. **Drag the four colored markers** to where you see those lights. All others move along.
5. **Photo > Edit lights** to correct a light, or to mark an LED as "Not used".
6. **Lights > New area** to group lights, such as a word. Tap lights or draw around them.
7. **Lights > New sequence** to choose what each area does. All other lights are the "Background".

A short press on the board's BOOT button plays the next sequence.

## Power

The ESP32 estimates the current and dims the lights to stay below 80% of the supply's rating. For a better estimate, use
Setup > Measure the real current with a meter. Five pixels are enough: the app calculates the current per pixel.

## Security

- Nothing can be read or changed without the password. It is never sent: the ESP32 issues a random challenge, and
  apps answer with HMAC-SHA256. Over Wi-Fi every request is signed and numbered, so it can't be altered or replayed.
- A new password and the Wi-Fi password are encrypted on the way to the ESP32. Other traffic, such as sequences and
  the photo, is signed but not hidden.
- Someone who records a login can guess weak passwords offline, so replace the default with a long one.
- The ESP32 only installs firmware signed with this project's key. If new firmware crashes on its first start, the
  ESP32 goes back to the previous version.
- Hold BOOT for 8 seconds while running to restore the default password.

## How it works: a tour of the code

```
   phone or PC                                            ESP32-C5
  +---------------------------+                         +----------------------------+
  | the page (assets folder)  |                         | Commands.h  what to change |
  |            |              |   "play=2;bri=200"      | Show.h      what to show   |
  | Android or Windows part   | ----------------------> | LedOutput.h  to the pixels |
  +---------------------------+   Bluetooth or Wi-Fi    +----------------------------+
```

Every file starts with a comment that explains its idea. Good places to begin:

1. `firmware/CreolLedFiberBanner/CreolLedFiberBanner.ino` starts the ESP32 and has a guide to its other files.
2. `Effects.h` has the moving effects. Each one is a small function, and a good first thing to change.
3. `android/app/src/main/assets/effects.js` has the same effects for the preview in the app.

| ESP32 file | What it does |
|---|---|
| `Settings.h` | The settings, and storing them so they survive a restart |
| `Storage.h` | Stores the photo, the map and the show |
| `Layout.h` | Where each pixel's light is on the banner |
| `Colors.h`, `Effects.h` | Mixing colors, and the moving effects |
| `Show.h` | Areas and sequences: which pixel shows which effect |
| `Power.h` | Estimates the current and dims if needed |
| `LedOutput.h`, `TestLights.h` | Sends colors to the pixels, and lights single ones for the app |
| `Uploads.h`, `FirmwareUpdate.h` | Receives files, and installs new firmware |
| `Password.h` | Logging in without sending the password |
| `Commands.h`, `Status.h` | Understands commands, reports the settings |
| `Bluetooth.h`, `WebControl.h`, `WifiNetwork.h` | The ways to reach it |

| Page file (both apps) | What it does |
|---|---|
| `index.html`, `style.css` | What is on the screen, and how it looks |
| `helpers.js`, `questions.js` | Small tools used everywhere |
| `device.js` | The bridge to the phone or PC |
| `messages.js`, `login.js`, `crypto.js`, `connect.js` | Finding a controller, logging in, sending changes |
| `storage.js` | Keeps the three files the same on all devices |
| `map.js`, `show.js`, `effects.js`, `preview.js` | Lights, areas, sequences, and the moving preview |
| `lights.js`, `sequence-editor.js`, `color-picker.js` | The Lights tab |
| `editor.js`, `light-editor.js`, `area-editor.js`, `align.js` | The full-screen editors |
| `photo.js`, `crop.js`, `perspective.js` | The background photo |
| `camera.js`, `find-lights.js`, `shake.js` | Finding all lights by their colors |
| `setup.js`, `power.js`, `color-test.js`, `wifi.js`, `backup.js`, `updates.js` | The Setup tab |
| `old-data.js` | Moves over what version 1 had stored on the phone |

| Other folder | Contents |
|---|---|
| `android/` | The Android app, in Java. `MainActivity.java` has the guide to its files |
| `windows/` | The Windows app, using Electron. Start with `main.js` |
| `tools/` | The public half of the key that signs the firmware |

Pushing to `main` builds and publishes everything. That needs one Actions secret, `SIGNING_BUNDLE`: a base64 tar.gz of
`release.jks`, `password.txt` and `firmware-key.pem`. Never commit those files.

The sketch also compiles for the ESP32-S3, C3 and C6, but releases only include firmware for the ESP32-C5.

## Protocol

Commands are text like `play=2;bri=128;on=1`. Bluetooth uses one characteristic for commands and one for state;
Wi-Fi uses `POST /set` and `GET /state`. See `Password.h` for the login scheme, and `messages.js` for all names.

- `play=<sequence>` plays a sequence. `draft=<parts>;p0=...` shows one that is not saved yet.
- `dots=<colors>` lights any pixels for a moment (3 bits per pixel, base64), `lvl=<1-255>` sets their brightness.
- `raw=<0-3>` lights only that color byte of the first pixel, for the color order test (-1 ends it).
- `get=<file>,<page>,<size>` asks for a page of `photo`, `map` or `show`. Read it from `GET /page`.
- Uploads start with `up=<file>,<new number>,<bytes>,<number it is based on>` or `fwup=<id>,<bytes>,<signature>`, continue with
  data chunks (4-byte little-endian offset, then bytes), and end with `fin=<id>`. State then shows `upr=` with the id and
  `ok`, `er` (error) or `cf` (conflict: someone else saved a newer version).

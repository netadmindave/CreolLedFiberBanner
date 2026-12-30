# CREOL LED Fiber Banner

An ESP32-C5 drives NeoPixels that feed fiber optic bundles in a sign. Apps for Android and Windows control it over
Bluetooth or Wi-Fi, map where each fiber bundle ends up using a camera, and send pictures, text and effects that
line up with the real layout. Sequences are stored on the ESP32 and keep playing without an app, even after a restart.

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

## Map the banner

1. Picture > Open camera. The LEDs go off. Take a photo of the banner.
2. Drag the four corners to the area that the lights should fill. A slanted photo is pulled straight.
3. Tap Find lights and hold the phone steady, or tap By hand. A full-screen editor then shows every light. Tap to place one,
   drag to move it, pinch to match its size. Rotate turns the whole banner.
4. Add areas for parts of the banner that should stay the same or have their own effect.
5. Send to lights.

The photo stays on the phone or PC that took it. The positions are also stored on the ESP32, so other devices can use them.
Areas are remembered on the device where you drew them.

## Security

- Nothing can be read or changed without the password. It is never sent: the ESP32 issues a random challenge, and
  apps answer with HMAC-SHA256. Over Wi-Fi every request is signed and numbered, so it can't be altered or replayed.
- A new password and the Wi-Fi password are encrypted on the way to the ESP32. Other traffic, such as patterns and
  pictures, is signed but not hidden.
- Someone who records a login can guess weak passwords offline, so replace the default with a long one.
- The ESP32 only installs firmware signed with this project's key. If new firmware crashes on its first start, the
  ESP32 goes back to the previous version.
- Hold BOOT for 8 seconds while running to restore the default password.

## How it works: a tour of the code

```
   phone or PC                                            ESP32-C5
  +---------------------------+                         +----------------------------+
  | the page (assets folder)  |                         | Commands.h  what to change |
  |            |              |   "pat=4;spd=60"        | Patterns.h  what to show   |
  | Android or Windows part   | ----------------------> | LedOutput.h  to the pixels |
  +---------------------------+   Bluetooth or Wi-Fi    +----------------------------+
```

Every file starts with a comment that explains its idea. Good places to begin:

1. `firmware/CreolLedFiberBanner/CreolLedFiberBanner.ino` starts the ESP32 and has a guide to its other files.
2. `Patterns.h` has the moving patterns. Each one is a small function, and a good first thing to change.
3. `android/app/src/main/assets/effects.js` does the same for the Picture tab. Add your own effect there.

| ESP32 file | What it does |
|---|---|
| `Settings.h` | The settings, and storing them so they survive a restart |
| `Patterns.h` | The built-in patterns |
| `LedOutput.h` | Sends the colors to the pixels, limits the current, tests the color order |
| `Pictures.h` | Plays the stored picture or movie |
| `PixelMap.h` | Stores where each pixel sits |
| `Uploads.h` | Receives files in pieces |
| `FirmwareUpdate.h` | Checks and installs new firmware |
| `Password.h` | Logging in without sending the password |
| `Commands.h`, `Status.h` | Understands commands, reports the settings |
| `Bluetooth.h`, `WebControl.h`, `WifiNetwork.h` | The ways to reach it |

| Page file (both apps) | What it does |
|---|---|
| `index.html`, `style.css` | What is on the screen, and how it looks |
| `helpers.js` | Small tools used everywhere |
| `device.js` | The bridge to the phone or PC |
| `messages.js`, `login.js`, `crypto.js`, `connect.js` | Finding a controller, logging in, sending changes |
| `lights.js`, `setup.js`, `color-test.js`, `wifi.js` | The Lights and Setup tabs |
| `map-camera.js`, `map-crop.js`, `map-shake.js` | Photo, crop and finding the lights with the camera |
| `editor.js`, `map-fix.js`, `map-store.js` | Placing lights by hand, and keeping the map |
| `areas.js`, `effects.js`, `picture.js` | Areas, effects, and turning them into colors for each pixel |
| `updates.js` | Installing new versions |

| Other folder | Contents |
|---|---|
| `android/` | The Android app, in Java. `MainActivity.java` has the guide to its files |
| `windows/` | The Windows app, using Electron. Start with `main.js` |
| `tools/` | The public half of the key that signs the firmware |

Pushing to `main` builds and publishes everything. That needs one Actions secret, `SIGNING_BUNDLE`: a base64 tar.gz of
`release.jks`, `password.txt` and `firmware-key.pem`. Never commit those files.

The sketch also compiles for the ESP32-S3, C3 and C6, but releases only include firmware for the ESP32-C5.

## Protocol

Commands are text like `pat=4;spd=60;bri=128;on=1`. Bluetooth uses one characteristic for commands and one for state;
Wi-Fi uses `POST /set` and `GET /state`. See `Password.h` for the login scheme.

- `one=<pixel>` lights a single pixel for mapping (-1 none, -2 all, -3 done), `lvl=<1-255>` sets its brightness.
- `raw=<0-3>` lights only that color byte of the first pixel, for the color order test (-1 ends it).
- `mapclear=1` forgets the stored map.
- Uploads start with `up=<id>,<frames>,<pixels>,<fps>` (sequence), `mup=<id>,<bytes>` (map) or
  `fwup=<id>,<bytes>,<signature>` (firmware), continue with data chunks (4-byte little-endian offset, then bytes),
  and end with `fin=<id>`. State then shows `upr=<id>ok` or `<id>er`.

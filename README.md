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

Default wiring: strip DIN to GPIO 4 through a 330 ohm resistor, and a shared ground between strip, ESP32 and 5 V supply.

## Security

- Nothing can be read or changed without the password. It is never sent: the ESP32 issues a random challenge, and
  apps answer with HMAC-SHA256. Over Wi-Fi every request is signed and numbered, so it can't be altered or replayed.
- A new password and the Wi-Fi password are encrypted on the way to the ESP32. Other traffic, such as patterns and
  pictures, is signed but not hidden.
- Someone who records a login can guess weak passwords offline, so replace the default with a long one.
- The ESP32 only installs firmware signed with this project's key. If new firmware crashes on its first start, the
  ESP32 goes back to the previous version.
- Hold BOOT for 8 seconds while running to restore the default password.

## Layout

| Folder | Contents |
|---|---|
| `firmware/` | ESP32 sketch and flash layout (4 MB: two firmware slots, 448 KB for sequences) |
| `android/` | Android app. Its `assets` folder holds the screens both apps share |
| `windows/` | Windows app (Electron) and installer script |
| `tools/` | Public half of the firmware signing key |

Pushing to `main` builds and publishes everything. That needs one Actions secret, `SIGNING_BUNDLE`: a base64 tar.gz of
`release.jks`, `password.txt` and `firmware-key.pem`. Never commit those files.

The sketch also compiles for the ESP32-S3, C3 and C6, but releases only include firmware for the ESP32-C5.

## Protocol

Commands are text like `pat=4;spd=60;bri=128;on=1`. Bluetooth uses one characteristic for commands and one for state;
Wi-Fi uses `POST /set` and `GET /state`. See the "Password" section of the sketch for the login scheme.

- `one=<pixel>` lights a single pixel for mapping (-1 none, -2 all, -3 done), `lvl=<1-255>` sets its brightness.
- Uploads start with `up=<id>,<frames>,<pixels>,<fps>` (sequence), `mup=<id>,<bytes>` (map) or
  `fwup=<id>,<bytes>,<signature>` (firmware), continue with data chunks (4-byte little-endian offset, then bytes),
  and end with `fin=<id>`. State then shows `upr=<id>ok` or `<id>er`.

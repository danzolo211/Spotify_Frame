# ESP32-S3 emulator bench

This bench adapts LiveRadar's ESP-EMU workflow to GraceFrame's single ESP32-S3.
It uses the Espressif ROM, Arduino bootloader, compiled application, 16 MiB raw
flash, 8 MiB PSRAM, virtual Wi-Fi and the firmware's HTTP endpoints. The control
socket reads and writes virtual flash so the same Python migration code can run
without a USB device.

## Inputs

Use the installed ESP-EMU 1.3.0, WSL Python with cryptography, the existing
Arduino ESP32 3.3.11 tools and registry-verified libraries. Reuse the compiled
public build and installed ESP-IDF NVS tools. Never put private migration
firmware, real credentials, or a physical recovery archive into this bench.

- Place a credential-free merged **offline** Arduino image at
  `build/emu/public-input/Spotify_Frame.ino.merged.bin`. It must contain
  Arduino's original boot selector and erased NVS and FFAT areas.
- Run `python -B tools/emu/fixtures.py csv` to write a synthetic NVS CSV.
  Convert it with the existing ESP-IDF NVS generator to
  `build/emu/fixture/nvs.bin` sized `0x5000`. Create a `0x9E0000` LittleFS
  image at `build/emu/fixture/littlefs.bin` from the sketch's data folder
  with the installed Arduino mklittlefs (4,096-byte blocks, 256-byte pages).
  Run `fixtures.py image` to check the verse index and merge the synthetic
  flash.
- Use `test_trust.py` to create disposable HTTPS and signing trust.
  `relink.py --fixture-clock` uses the public build's compile database,
  expanded link and image recipes, and object inputs staged at
  `build/emu/relink` to make three test images. The fixture clock takes
  the place of SNTP so the WSL runner does not need a privileged port.
  Staging trust points to the emulator host loopback. Production OTA and
  trial code run as compiled.

From WSL, run `python3 -B tools/emu/emu_tests.py migration` and
`python3 -B tools/emu/emu_tests.py ota`. The `automatic` case exercises the
persisted auto-update switch with a full-length damaged payload and a working
release. The `full-recovery` case verifies full-flash restoration and reboots
the restored app. The `installer-image`
case boots the current unsigned production image with synthetic data and
tests the install diagnostics endpoint. It keeps emulator network restriction
enabled. The wireless update cases allow NAT egress only for their isolated
synthetic firmware, since ESP-EMU 1.3.0 otherwise blocks its own gateway's
HTTPS service.
Logs and JSON evidence appear under `build/emu/evidence`.

The bench cannot verify physical e-paper output or timing, real USB behavior,
radio conditions, the deployed board's flash or credentials, Spotify, or remote
note delivery. The virtual e-paper driver times out because the display BUSY
signal is not modeled. Draw and refresh counters are software signals only.

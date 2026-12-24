#!/usr/bin/env bash
# Compile the firmware that ships, into firmware/. Linux or macOS, or Git Bash on Windows.
#   tools/build_firmware.sh VERSION
# Needs arduino-cli (https://arduino.github.io/arduino-cli) and python3. The first run fetches
# the exact ESP32 core and libraries below. The result has blanks where private values go
# (Spotify_Frame/blanks.h) and never reads secrets.h.
set -euo pipefail
cd "$(dirname "$0")/.."
version=${1:?Give the version, such as 2.1.1}
core=3.3.11
url=https://espressif.github.io/arduino-esp32/package_esp32_index.json
libs=("GxEPD2@1.6.9" "Adafruit GFX Library@2.0.1" "Adafruit BusIO@1.17.4" "ArduinoJson@7.4.3" "TJpg_Decoder@1.1.0")
board=esp32:esp32:esp32s3:FlashSize=16M,PartitionScheme=app3M_fat9M_16MB,PSRAM=opi,CDCOnBoot=default
if ! arduino-cli core list | grep -q "esp32:esp32 *$core"; then
  arduino-cli core update-index --additional-urls "$url"
  arduino-cli core install "esp32:esp32@$core" --additional-urls "$url"
fi
for lib in "${libs[@]}"; do arduino-cli lib install --no-deps "$lib" >/dev/null; done   # exactly these, up or down
out=${GF_BUILD:-build/firmware}; mkdir -p "$out/include"
python3 -B tools/release/graceframe_release.py prepare --mode blank --output "$out/include"
include=$(cd "$out/include" && pwd)
arduino-cli compile --fqbn "$board" --build-path "$out/sketch" \
  --build-property "compiler.cpp.extra_flags=-I$include" --build-property "compiler.c.extra_flags=-I$include" Spotify_Frame | tail -3
python3 -B tools/install/ship.py "$out/sketch" "$version"

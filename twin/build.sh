#!/usr/bin/env bash
# Build the twin: twin/build.sh SKETCH_DIR OUTPUT  (needs g++, zlib and mbedtls headers,
# and the Arduino libraries in $GF_LIBS, as arduino-cli installs them)
set -euo pipefail
src=$(cd "$1" && pwd); out=$2; here=$(cd "$(dirname "$0")" && pwd); L=${GF_LIBS:?set GF_LIBS to the Arduino libraries folder}
G=$(dirname "$(find "$L" -name Adafruit_GFX.h -print -quit)"); obj=$out.obj; mkdir -p "$obj"
inc=(-I"$here/shim" -I"$src" -I"$G" -I"$L/ArduinoJson/src" -I"$L/GxEPD2/src" -I"$L/GxEPD2/src/gdey" -I"$L/TJpg_Decoder/src" ${GF_INCLUDE:+-I"$GF_INCLUDE"})
flags=(-O2 -g -w -fpermissive -DESP32 -DARDUINO=10819 -DARDUINO_ARCH_ESP32 -DGF_TWIN -DARDUINOJSON_ENABLE_STD_STRING=1 -DARDUINOJSON_ENABLE_ARDUINO_STREAM=1 -DARDUINOJSON_ENABLE_ARDUINO_STRING=1 -DARDUINOJSON_ENABLE_ARDUINO_PRINT=0 -DARDUINOJSON_ENABLE_PROGMEM=0 ${GF_FLAGS:-})
sed 's/^#include <Arduino.h>/&/' "$src"/*.ino > "$obj/sketch.cpp"
files=("$obj/sketch.cpp" "$here/twin.cpp" "$here/ota_stub.cpp" "$G/Adafruit_GFX.cpp" "$L/GxEPD2/src/GxEPD2_EPD.cpp" "$(find "$L/GxEPD2/src" -name GxEPD2_420_GDEY042T81.cpp)" "$L/TJpg_Decoder/src/TJpg_Decoder.cpp" "$L/TJpg_Decoder/src/tjpgd.c")
for f in "$src"/*.cpp "$src"/*.c; do [[ -e $f ]] || continue; [[ $f == */ota.cpp ]] || files+=("$f"); done
pids=(); for f in "${files[@]}"; do [[ $f == *.c ]] && skip=-fpermissive || skip=; o=$obj/$(basename "$f").o; [[ $o -nt $f && -z ${GF_CLEAN:-} && -z $(find "$here" "$src" -maxdepth 2 -name '*.h' -newer "$o" -print -quit) ]] || { x=g++; std=-std=gnu++20; [[ $f == *.c ]] && { x=gcc; std=; }; $x $std "${flags[@]}" "${inc[@]}" -c "$f" -o "$o" & pids+=($!); } ; done
[[ ${#pids[@]} -eq 0 ]] || for p in "${pids[@]}"; do wait "$p"; done
g++ "$obj"/*.o -o "$out" -lz -lmbedcrypto

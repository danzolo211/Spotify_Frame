"""Construct synthetic GraceFrame test flash using captured public firmware."""

import argparse
from pathlib import Path
import struct
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/migration"))
import migration_core as migration

WORK = ROOT / "build/emu"
PUBLIC = WORK / "public-input"
FLASH_NAME = "Spotify_Frame.ino.merged.bin"
TEST_ID = migration.Identity(r"USB\VID_303A&PID_1001\EMU", "02:00:00:00:00:01", 0)
SSID = "GraceFrameEmu"
PASSWORD = "test-network-123"
SETTINGS = {"verse_min": 23, "idle_min": 12, "spotify_on": False,
            "progress_s": 19, "lyric_lead_ms": 175, "quiet_start": 5,
            "quiet_end": 5, "lyrics_on": False, "her_name": "Emulator"}


def nvs_csv():
    return f"""key,type,encoding,value
gf,namespace,,
wifi_ssid,data,string,{SSID}
wifi_pass,data,string,{PASSWORD}
v_min,data,u16,11
name,data,string,Virtual baseline
sp_on,data,u8,0
"""


def fixture(nvs, littlefs):
    image = bytearray((PUBLIC / FLASH_NAME).read_bytes())
    migration.check_live_table(image[0x8000:0x9000])
    migration.require(migration.selected_slot(image[0xE000:0x10000]) == (0, 0, 1),
                      "The captured stock Arduino seed did not select app0.")
    for offset, size, value in ((0x9000, 0x5000, nvs), (0x610000, 0x9E0000, littlefs)):
        migration.require(len(value) == size, "Synthetic partition geometry differs.")
        migration.require(image[offset:offset + size] == b"\xff" * size,
                          "Public input already has data in the fixture partition.")
        image[offset:offset + size] = value
    migration.require(len(image) == migration.FLASH_BYTES, "Unexpected virtual flash size.")
    return image


def check_verse_index(data):
    verses = (data / "verses.jsonl").read_bytes()
    index = (data / "verses.idx").read_bytes()
    offsets = []
    offset = 0
    for line in verses.splitlines(keepends=True):
        offsets.append(offset)
        offset += len(line)
    expected = struct.pack(f"<{len(offsets) + 1}I", len(offsets), *offsets)
    migration.require(index == expected and bool(offsets),
                      "Verse byte offsets do not match the data; use the LF checkout.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("csv", "image"))
    args = parser.parse_args()
    directory = WORK / "fixture"
    directory.mkdir(parents=True, exist_ok=True)
    if args.action == "csv":
        (directory / "nvs.csv").write_text(nvs_csv(), encoding="ascii")
    else:
        check_verse_index(ROOT / "Spotify_Frame/data")
        flash = fixture((directory / "nvs.bin").read_bytes(),
                        (directory / "littlefs.bin").read_bytes())
        (directory / "baseline.bin").write_bytes(flash)

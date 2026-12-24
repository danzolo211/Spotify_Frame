"""Put a finished compile into firmware/, with the record the installer checks. Used by build_firmware.sh."""
import json
from pathlib import Path
import sys

import blanks
import migration_core as core

ROOT = Path(__file__).resolve().parents[2]
build, version = Path(sys.argv[1]), sys.argv[2]
app = (build / "Spotify_Frame.ino.bin").read_bytes()
boot = (build / "Spotify_Frame.ino.bootloader.bin").read_bytes()
core.check_table((build / "Spotify_Frame.ino.partitions.bin").read_bytes())
core.image_bytes(app, app=True, standalone=True)
core.require(not any(blanks.read(app).values()), "The blanks are not blank.")
out = ROOT / "firmware"
out.mkdir(exist_ok=True)
(out / "graceframe.bin").write_bytes(app)
(out / "bootloader.bin").write_bytes(boot)
(out / "graceframe.json").write_bytes(core.json_bytes({
    "version": version, "app": "graceframe.bin", "app_sha256": core.sha256(app), "bootloader": "bootloader.bin",
    "bootloader_sha256": core.sha256(boot), "bootloader_image_sha256": core.sha256(core.image_bytes(boot, app=False)),
    "core": "esp32:esp32@3.3.11"}))
print(f"firmware/ now holds {version}: {len(app):,} bytes, {len(app) * 100 // core.SLOT_BYTES}% of its place")

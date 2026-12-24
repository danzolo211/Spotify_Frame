"""Fill in the blanks of the shipped firmware. The block is described in Spotify_Frame/blanks.h."""
import hashlib
import json
import struct
from functools import reduce
from operator import xor

import migration_core as core

MAGIC = b"GF-BLANKS-V1".ljust(16, b"\0")
FIELDS = (("marker", 112), ("sequence", None), ("version", 28), ("base", 160), ("key", 256), ("bootloader", 68),
          ("WIFI_SSID", 36), ("WIFI_PASS", 68), ("SP_CLIENT_ID", 68), ("SP_CLIENT_SECRET", 68),
          ("SP_REFRESH_TOKEN", 1200))
PRIVATE = tuple(name for name, _ in FIELDS if name.isupper())
SIZE = sum(size or 4 for _, size in FIELDS)


def find(app):
    core.require(app.count(MAGIC) == 1, "This firmware file has no blanks to fill in.")
    return app.index(MAGIC) + len(MAGIC)


def read(app):
    """What a filled-in firmware says about itself. Works on an image read back from a frame."""
    at, out = find(app), {}
    for name, size in FIELDS:
        raw = app[at:at + (size or 4)]
        out[name] = raw.rstrip(b"\0").decode("utf-8") if size else struct.unpack("<I", raw)[0]
        at += size or 4
    return out


def seal(app):
    """Work out the image's checksum and SHA-256 again."""
    app = bytearray(app)
    at, check = 24, 0xEF
    for _ in range(app[1]):
        size = struct.unpack_from("<I", app, at + 4)[0]
        check = reduce(xor, memoryview(app)[at + 8:at + 8 + size], check)
        at += 8 + size
    end = (at | 15) + 1
    app[end - 1] = check
    app[end:end + 32] = hashlib.sha256(app[:end]).digest()
    return bytes(app)


def fill(app, mode, *, sequence, version, base, key, bootloader, private=None):
    """Returns the finished app and the build record that tools/release signs against."""
    private = private or {}
    core.require(mode == "migration" or not any(private.values()), "Only the USB build may hold private values.")
    core.require(set(private) <= set(PRIVATE), "Unknown private value.")
    at = find(app)
    core.require(not any(app[at:at + SIZE]), "This firmware has already been filled in.")
    build = {"version": version, "sequence": sequence, "assets": core.sha256(app), "mode": mode, "base": base,
             "public_key": key, "ca": "", "bootloader": bootloader}
    marker = f"GRACEFRAME-OTA-{mode.upper()}:" + core.sha256(json.dumps(build, sort_keys=True, separators=(",", ":")).encode()) + ";"
    values = {"marker": marker, "sequence": sequence, "version": version, "base": base, "key": key, "bootloader": bootloader, **private}
    block = b""
    for name, size in FIELDS:
        value = values.get(name) or ("" if size else 0)
        if size is None:
            block += struct.pack("<I", value)
            continue
        raw = value.encode("utf-8")
        core.require(len(raw) < size and b"\0" not in raw, f"{name} is longer than its place in the firmware ({size - 1} bytes).")
        block += raw.ljust(size, b"\0")
    done = seal(app[:at] + block + app[at + SIZE:])
    core.image_bytes(done, app=True, standalone=True)
    return done, {**build, "marker": marker}

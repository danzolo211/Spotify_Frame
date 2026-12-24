"""Offline validation and device-independent GraceFrame migration operations."""

import hashlib
import json
import re
import struct
import zlib
from dataclasses import asdict, dataclass
from functools import reduce
from operator import xor

FLASH_BYTES = 0x1000000
SECTOR = 0x1000
TABLE_OFFSET = 0x8000
TABLE_BYTES = 0xC00
OTA_OFFSET = 0xE000
SLOT_OFFSETS = (0x10000, 0x310000)
SLOT_BYTES = 0x300000
LAYOUT = (
    ("nvs", 1, 0x02, 0x9000, 0x5000),
    ("otadata", 1, 0x00, OTA_OFFSET, 2 * SECTOR),
    ("app0", 0, 0x10, SLOT_OFFSETS[0], SLOT_BYTES),
    ("app1", 0, 0x11, SLOT_OFFSETS[1], SLOT_BYTES),
    ("ffat", 1, 0x81, 0x610000, 0x9E0000),
    ("coredump", 1, 0x03, 0xFF0000, 0x10000),
)
ERASED = b"\xff" * SECTOR


class MigrationError(Exception):
    """A gate failed and previously verified recovery data should be retained."""


def require(condition, message):
    if not condition:
        raise MigrationError(message)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def require_digest(value):
    require(isinstance(value, str) and re.fullmatch(r"[0-9a-fA-F]{64}", value),
            "Expected a SHA-256 digest.")
    return value.lower()


def canonical_table():
    entries = b"".join(struct.pack("<HBBII16sI", 0x50AA, kind, subtype, offset, size,
                                   name.encode("ascii"), 0)
                       for name, kind, subtype, offset, size in LAYOUT)
    data = entries + b"\xeb\xeb" + b"\xff" * 14 + hashlib.md5(entries).digest()
    return data.ljust(TABLE_BYTES, b"\xff")


def check_table(table):
    require(table == canonical_table(),
            "Partition table differs from the exact 16 MiB Arduino FFAT map.")


def check_live_table(sector):
    require(sector == canonical_table().ljust(SECTOR, b"\xff"),
            "This board's flash is laid out differently from Grace Frame's. Is it the right board? Nothing was changed.")


def image_bytes(blob, *, app, revision=None, standalone=False):
    limit = SLOT_BYTES if app else TABLE_OFFSET
    require(24 <= len(blob) <= limit and blob[0] == 0xE9 and 1 <= blob[1] <= 16
            and struct.unpack_from("<H", blob, 12)[0] == 9,
            "Invalid ESP32-S3 image header or image exceeds its region.")
    if revision is not None:
        minimum, maximum = struct.unpack_from("<HH", blob, 15)
        require(minimum <= revision and (maximum in (0, 65535) or revision <= maximum),
                "Image does not support the verified silicon revision.")
    require(blob[23] == 1, "ESP image must include its appended SHA-256.")
    pos = 24
    checksum = 0xEF
    for _ in range(blob[1]):
        require(pos + 8 <= len(blob), "Truncated ESP image segment header.")
        size = struct.unpack_from("<I", blob, pos + 4)[0]
        pos += 8
        require(size % 4 == 0 and pos + size <= len(blob), "Invalid ESP image segment size.")
        if app and pos == 32:
            require(size >= 256 and blob[pos:pos + 4] == b"\x32\x54\xcd\xab",
                    "ESP application descriptor is missing.")
        checksum = reduce(xor, memoryview(blob)[pos:pos + size], checksum)
        pos += size
    end = (pos | 15) + 1
    require(end + 32 <= len(blob) and blob[end - 1] == checksum
            and hashlib.sha256(blob[:end]).digest() == blob[end:end + 32],
            "ESP image checksum or appended SHA-256 is invalid.")
    require(not standalone or len(blob) == end + 32,
            "Expected a standalone, unsigned ESP32-S3 application binary.")
    return blob[:end + 32]


@dataclass(frozen=True)
class Identity:
    usb_instance: str
    mac: str
    revision: int
    flash_bytes: int = FLASH_BYTES

    def __post_init__(self):
        require(isinstance(self.usb_instance, str) and
                re.fullmatch(r"USB\\VID_[0-9A-F]{4}&PID_[0-9A-F]{4}(?:&MI_[0-9A-F]{2})?\\[^\\\s]+",
                             self.usb_instance),
                "Expected a USB device description.")
        require(isinstance(self.mac, str) and re.fullmatch(r"(?:[0-9a-f]{2}:){5}[0-9a-f]{2}",
                self.mac) and self.mac not in ("00:00:00:00:00:00", "ff:ff:ff:ff:ff:ff"),
                "Expected the ESP32-S3 base MAC.")
        require(type(self.revision) is int and 0 <= self.revision <= 9999
                and self.flash_bytes == FLASH_BYTES, "Expected ESP32-S3 with exactly 16 MiB flash.")


def ota_sector(sequence):
    crc = zlib.crc32(struct.pack("<I", sequence), 0xFFFFFFFF)
    # ESP_OTA_IMG_VALID preserves selection even when the legacy bootloader uses rollback.
    return struct.pack("<I20sII", sequence, b"\xff" * 20, 2, crc).ljust(SECTOR, b"\xff")


def selected_slot(data):
    require(len(data) == 2 * SECTOR, "OTA selection data has an unexpected size.")
    # Arduino ESP32 3.3.11 initializes app0 with its exact boot_app0.bin
    # image. The second sector's zero-sequence sentinel is intentional.
    if sha256(data) == "f94c5d786a7a8fab06ac5d10e33bf37711a6697636dc037559ea19cc410a17f0":
        return 0, 0, 1
    records = []
    for index in range(2):
        sector = data[index * SECTOR:(index + 1) * SECTOR]
        if sector == ERASED:
            continue
        sequence, _, state, crc = struct.unpack_from("<I20sII", sector)
        require(0 < sequence < 0xFFFFFFFF and
                crc == zlib.crc32(sector[:4], 0xFFFFFFFF) and state in (2, 3, 4, 0xFFFFFFFF)
                and sector[32:] == ERASED[32:],
                "OTA selection is corrupt or a previous update is pending.")
        if state in (2, 0xFFFFFFFF):
            records.append((sequence, index))
    if not records:
        require(data == ERASED * 2, "OTA selection has no stable bootable slot.")
        return 0, None, 1
    require(len({seq for seq, _ in records}) == len(records),
            "OTA selection has duplicate sequence numbers.")
    sequence, index = max(records)
    return (sequence - 1) % 2, index, sequence


def snapshot_slot(blob, identity):
    require(len(blob) == FLASH_BYTES, "Expected an exact 16 MiB full flash image.")
    check_live_table(blob[TABLE_OFFSET:TABLE_OFFSET + SECTOR])
    image_bytes(blob[:TABLE_OFFSET], app=False, revision=identity.revision)
    slot, _, _ = selected_slot(blob[OTA_OFFSET:OTA_OFFSET + 2 * SECTOR])
    offset = SLOT_OFFSETS[slot]
    image_bytes(blob[offset:offset + SLOT_BYTES], app=True, revision=identity.revision)
    return slot


def exact_read(device, offset, size):
    data = device.read(offset, size)
    require(isinstance(data, bytes) and len(data) == size, "Flash read returned an unexpected length.")
    return data


def holds(device, offset, data):
    """Does the flash hold exactly this? The chip works out its own checksum when it can,
    which is a second opinion as well as many minutes quicker than sending it all again."""
    digest = getattr(device, "digest", None)
    if digest:
        return digest(offset, len(data)) == hashlib.md5(data).hexdigest()
    return exact_read(device, offset, len(data)) == bytes(data)


def capture(device):
    first = exact_read(device, 0, FLASH_BYTES)
    device.assert_identity()
    require(holds(device, 0, first), "The backup does not match the frame. Check the cable and start again.")
    snapshot_slot(first, device.identity)
    return first


def backup_metadata(blob, identity):
    snapshot_slot(blob, identity)
    return {"schema": 1, "identity": asdict(identity), "bytes": FLASH_BYTES,
            "sha256": sha256(blob)}


def verify_backup(blob, metadata):
    identity = Identity(**metadata["identity"])
    # Backups made by the 2.0 installer also counted their reads.
    require({k: v for k, v in metadata.items() if k != "full_reads"} == backup_metadata(blob, identity), "Recovery image metadata or SHA-256 differs.")
    return identity


def write_verified(device, offset, data):
    device.assert_identity()
    device.write(offset, data)
    require(holds(device, offset, data), "What was written does not read back the same.")


def migrate(device, backup, app, bootloader_digest, confirm, bootloader=None):
    """Write the other slot, then point the frame at it. Nothing else changes.
    With bootloader, the startup code is replaced too (its whole 32 KB region)."""
    legacy_slot = snapshot_slot(backup, device.identity)
    if bootloader:
        require(len(bootloader) == TABLE_OFFSET, "Expected a full bootloader region.")
        image_bytes(bootloader, app=False, revision=device.identity.revision)
    require(bootloader_digest is None or
            sha256(image_bytes(bootloader or backup[:TABLE_OFFSET], app=False)) == bootloader_digest,
            "Legacy bootloader differs from the reviewed compatible bootloader.")
    image_bytes(app, app=True, revision=device.identity.revision, standalone=True)
    selector = backup[OTA_OFFSET:OTA_OFFSET + 2 * SECTOR]
    _, active_record, sequence = selected_slot(selector)
    target_offset = SLOT_OFFSETS[1 - legacy_slot]
    selector_offset = OTA_OFFSET + (SECTOR if active_record == 0 else 0)
    require(sequence + 1 < 0xFFFFFFFF, "OTA sequence cannot be advanced safely.")
    new_selector = ota_sector(sequence + 1)
    require(holds(device, 0, backup), "Current flash differs from the verified pre-migration snapshot.")
    confirm()
    app_region = app.ljust((len(app) + SECTOR - 1) // SECTOR * SECTOR, b"\xff")
    write_verified(device, target_offset, app_region)
    if bootloader:
        write_verified(device, 0, bootloader)
    write_verified(device, selector_offset, new_selector)
    # Check the whole chip while the legacy/migration app is still held in download mode.
    expected = bytearray(backup)
    expected[target_offset:target_offset + len(app_region)] = app_region
    expected[selector_offset:selector_offset + SECTOR] = new_selector
    if bootloader:
        expected[:TABLE_OFFSET] = bootloader
    require(holds(device, 0, expected),
            "Final readback differs outside the planned app and selector writes. Keep download mode.")


def rollback(device, backup, confirm):
    slot = snapshot_slot(backup, device.identity)
    require(holds(device, 0, backup[:TABLE_OFFSET]),
            "The startup code was replaced too, so only a full restore goes back. Run:  .\\Install.ps1 -Restore")
    check_live_table(exact_read(device, TABLE_OFFSET, SECTOR))
    offset = SLOT_OFFSETS[slot]
    require(holds(device, offset, backup[offset:offset + SLOT_BYTES]),
            "The earlier program is no longer on the frame. Run:  .\\Install.ps1 -Restore")
    original = backup[OTA_OFFSET:OTA_OFFSET + 2 * SECTOR]
    current = exact_read(device, OTA_OFFSET, 2 * SECTOR)
    changed = [i for i in (0, SECTOR) if current[i:i + SECTOR] != original[i:i + SECTOR]]
    require(len(changed) <= 1, "The frame has changed too much since the backup. Run:  .\\Install.ps1 -Restore")
    if changed:
        confirm()
        index = changed[0]
        write_verified(device, OTA_OFFSET + index, original[index:index + SECTOR])
        require(exact_read(device, OTA_OFFSET, 2 * SECTOR) == original, "Selector recovery differs.")
    return bool(changed)


def restore(device, backup, confirm):
    snapshot_slot(backup, device.identity)
    confirm()
    write_verified(device, 0, backup)


def json_bytes(value):
    return (json.dumps(value, indent=2, sort_keys=True) + "\n").encode("utf-8")

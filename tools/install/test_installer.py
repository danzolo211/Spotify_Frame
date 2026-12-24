"""Checks added for the one-command installer and Arduino boot initializer."""
import hashlib
import struct
import unittest
from unittest.mock import Mock, patch

import install
import migration_core as core
from test_migration import BOOT, IDENTITY


# Arduino ESP32 3.3.11 boot_app0.bin, from the installed core.
STOCK = bytes.fromhex(
    "01000000ffffffffffffffffffffffffffffffffffffffffffffffff9a984347"
).ljust(core.SECTOR, b"\xff") + bytes.fromhex("00000000").ljust(core.SECTOR, b"\xff")


def image(content):
    header = bytearray(24)
    header[:2] = b"\xe9\x01"
    struct.pack_into("<H", header, 12, 9)
    header[23] = 1
    body = b"\x32\x54\xcd\xab" + b"\0" * 252 + content
    body = body.ljust((len(body)+3)//4*4, b"\0")
    checksum = 0xEF
    for byte in body:
        checksum ^= byte
    encoded = header + struct.pack("<II", 0x3C000020, len(body)) + body
    encoded.extend(b"\0" * (15 - len(encoded) % 16))
    encoded.append(checksum)
    return bytes(encoded) + hashlib.sha256(encoded).digest()


class InstallerTests(unittest.TestCase):
    def test_exact_stock_selector_is_accepted(self):
        self.assertEqual(core.selected_slot(STOCK), (0, 0, 1))
        altered = bytearray(STOCK)
        altered[-1] = 0x00
        with self.assertRaises(core.MigrationError):
            core.selected_slot(altered)

    def test_reference_legacy_and_fallback_agree(self):
        value = b"fixture-fallback-only"
        region = BOOT.ljust(core.TABLE_OFFSET, b"\xff")
        old = image(b"\0".join((*install.PRODUCT_MARKERS, value)) + b"\0")
        data = bytearray(b"\xff" * core.FLASH_BYTES)
        data[:core.TABLE_OFFSET] = region
        off = core.TABLE_OFFSET
        data[off:off + core.TABLE_BYTES] = core.canonical_table()
        off = core.OTA_OFFSET
        data[off:off+len(STOCK)] = STOCK
        off = core.SLOT_OFFSETS[0]
        data[off:off+len(old)] = old
        manifest = {
            "bootloader_region_sha256": core.sha256(region),
            "bootloader_sha256": core.sha256(BOOT),
            "defaults": [{"bytes": len(value), "sha256": core.sha256(value)}],
        }
        with self.assertRaisesRegex(core.MigrationError, "does not identify"):
            install.verify_legacy(bytes(data), IDENTITY, manifest)
        signature = b"littlefs\\0verses.jsonl\\0verses.idx".replace(b"\\0", b"\0")
        data[0x610008:0x610008+len(signature)] = signature
        self.assertEqual(install.verify_legacy(bytes(data), IDENTITY, manifest), 0)
        data[core.TABLE_OFFSET-1] ^= 1
        with self.assertRaisesRegex(core.MigrationError, "bootloader bytes differ"):
            install.verify_legacy(bytes(data), IDENTITY, manifest)
        data[core.TABLE_OFFSET-1] ^= 1
        manifest["defaults"][0]["sha256"] = "0" * 64
        with self.assertRaisesRegex(core.MigrationError, "defaults differ"):
            install.verify_legacy(bytes(data), IDENTITY, manifest)

    def test_post_install_requires_matching_hardware_identity(self):
        actual = hashlib.sha256(bytes.fromhex(IDENTITY.mac.replace(":", ""))).hexdigest()[:32]
        status = {
            "identity": actual, "sequence": 1, "version": "2.0.0", "defaults_ready": True,
            "verses": 135, "backgrounds": 30, "wireless_ready": True, "refreshes": 3,
        }
        response = Mock(status=200, read=Mock(return_value=core.json_bytes(status)))
        conn = Mock(getresponse=Mock(return_value=response))
        with patch("install.http.client.HTTPConnection", return_value=conn):
            self.assertIsNone(install.check_post_install("graceframe.local", IDENTITY, 1, "2.0.0", 1))
        response.read.return_value = core.json_bytes({**status, "identity": "wrong"})
        with patch("install.http.client.HTTPConnection", return_value=conn), \
             patch("install.time.monotonic", side_effect=(0, 0, 2)), patch("install.time.sleep"):
            self.assertIn("could not verify", install.check_post_install(
                "graceframe.local", IDENTITY, 1, "2.0.0", 1))


if __name__ == "__main__":
    unittest.main()

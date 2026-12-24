"""Read-only tests using synthetic bytes and a fake transport."""

import hashlib
import io
import struct
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, Mock, patch
import zipfile

import device as usb
import migration_core as core


IDENTITY = core.Identity(r"USB\VID_303A&PID_1001&MI_00\FAKE", "02:00:00:00:00:01", 100)


def image(marker, app=True, minimum=0, payload_size=256):
    header = bytearray(24)
    header[0:2] = b"\xe9\x01"
    struct.pack_into("<H", header, 12, 9)
    struct.pack_into("<H", header, 15, minimum)
    header[23] = 1
    payload = bytearray([marker]) * payload_size
    if app:
        payload[:4] = b"\x32\x54\xcd\xab"
    checksum = 0xEF
    for byte in payload:
        checksum ^= byte
    body = header + struct.pack("<II", 0x3C000020, len(payload)) + payload
    body.extend(b"\x00" * (15 - len(body) % 16))
    body.append(checksum)
    return bytes(body) + bytes.fromhex(core.sha256(body))


BOOT = image(0x33, app=False)
APP = image(0x84, payload_size=4096)
LEGACY = image(0x16)


class Flash:
    def __init__(self, blob):
        self.blob = bytearray(blob)
        self.identity = IDENTITY
        self.events = []
        self.identity_ok = True

    def assert_identity(self):
        self.events.append(("identity",))
        core.require(self.identity_ok, "Identity mismatch.")

    def read(self, offset, size):
        self.events.append(("read", offset, size))
        return bytes(self.blob[offset:offset + size])

    def write(self, offset, data):
        self.events.append(("write", offset, len(data)))
        self.blob[offset:offset + len(data)] = data

    @property
    def writes(self):
        return [event for event in self.events if event[0] == "write"]


def archive(entries):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as file:
        for name, data in entries.items():
            file.writestr(name, data)
    stream.seek(0)
    return stream


class WorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        original = bytearray(b"\xff") * core.FLASH_BYTES
        original[:len(BOOT)] = BOOT
        original[0x8000:0x8C00] = core.canonical_table()
        original[0x10000:0x10000 + len(LEGACY)] = LEGACY
        original[0x9000:0xE000] = bytes([0x24]) * 0x5000
        original[0x610000:0xFF0000] = bytes([0x89]) * 0x9E0000
        original[0xFF0033] = 0x12
        cls.original = bytes(original)

    def setUp(self):
        self.device = Flash(self.original)
        self.confirm = Mock()

    def migrate(self, original=None, app=APP, boot_digest=core.sha256(BOOT)):
        core.migrate(self.device, self.original if original is None else original,
                     app, boot_digest, self.confirm)

    def test_layout_matches_independent_arduino_generator(self):
        self.assertEqual(core.sha256(core.canonical_table()),
                         "ace02503447d0f470692e65fa76002f2d77a92dc81cd3813d8aa66718d716da9")
        self.assertEqual(core.snapshot_slot(self.original, IDENTITY), 0)
        for offset in (0, 0xA2, 0xDF, 0xBFF, 0xFFF):
            with self.subTest(offset=offset):
                sector = bytearray(self.original[0x8000:0x9000])
                sector[offset] ^= 1
                with self.assertRaises(core.MigrationError):
                    core.check_live_table(sector)

    def test_backup_is_read_and_then_compared(self):
        self.assertEqual(core.capture(self.device), self.original)
        self.assertEqual(self.device.writes, [])
        self.assertIn(("identity",), self.device.events)

    def test_backup_rejects_short_long_or_changing_reads(self):
        for second in (self.original[:-1], self.original + b"\0", self.original[:-1] + b"\0"):
            with self.subTest(length=len(second)):
                self.device.read = Mock(side_effect=[self.original, second])
                with self.assertRaises(core.MigrationError):
                    core.capture(self.device)

    def test_the_chips_own_checksum_is_believed_only_when_it_matches(self):
        self.device.digest = lambda at, size: hashlib.md5(self.device.blob[at:at + size]).hexdigest()
        self.assertEqual(core.capture(self.device), self.original)
        self.device.digest = lambda at, size: "0" * 32
        with self.assertRaises(core.MigrationError):
            core.capture(self.device)

    def test_backups_made_by_the_earlier_installer_still_open(self):
        old = {**core.backup_metadata(self.original, IDENTITY), "full_reads": 2}
        self.assertEqual(core.verify_backup(self.original, old), IDENTITY)

    def test_startup_code_can_be_replaced_and_then_only_a_restore_goes_back(self):
        new = image(0x35, app=False).ljust(core.TABLE_OFFSET, b"\xff")
        core.migrate(self.device, self.original, APP, None, self.confirm, new)
        self.assertEqual(self.device.blob[:core.TABLE_OFFSET], new)
        with self.assertRaisesRegex(core.MigrationError, "-Restore"):
            core.rollback(self.device, self.original, self.confirm)
        core.restore(self.device, self.original, self.confirm)
        self.assertTrue(self.device.blob == self.original)

    def test_manifest_checks_digest_length_count_and_identity(self):
        metadata = core.backup_metadata(self.original, IDENTITY)
        self.assertEqual(core.verify_backup(self.original, metadata), IDENTITY)
        for patch_values in ({"extra": 1}, {"sha256": "0" * 64}, {"bytes": 1024}):
            with self.assertRaises(core.MigrationError):
                core.verify_backup(self.original, {**metadata, **patch_values})
        for usb, mac, revision, size in (
            (r"PCI\VID_303A&PID_1001\FAKE", IDENTITY.mac, 100, 0x1000000),
            (IDENTITY.usb_instance, "00:00:00:00:00:00", 100, 0x1000000),
            (IDENTITY.usb_instance, IDENTITY.mac, 100, 0x400000),
        ):
            with self.assertRaises(core.MigrationError):
                core.Identity(usb, mac, revision, size)
        with self.assertRaises(core.MigrationError):
            core.verify_backup(self.original[:-1] + b"\0", metadata)

    def test_before_any_write_requires_exact_current_snapshot_and_bootloader(self):
        for address in (0x1100, 0x9000, 0x610000, 0xFFFFFF):
            self.device.blob[address] ^= 1
            with self.assertRaises(core.MigrationError):
                self.migrate()
            self.device.blob[address] ^= 1
        with self.assertRaises(core.MigrationError):
            self.migrate(boot_digest="0" * 64)
        self.confirm.assert_not_called()
        self.assertFalse(self.device.writes)

    def test_wrong_image_revision_chip_integrity_size_or_trailing_bytes(self):
        wrong_chip = bytearray(APP)
        wrong_chip[12] = 8
        for app in (image(3, minimum=101), bytes(wrong_chip), APP[:-1], APP + b"\0",
                    APP[:-1] + bytes([APP[-1] ^ 1]), APP.ljust(core.SLOT_BYTES + 1, b"\0")):
            with self.assertRaises(core.MigrationError):
                self.migrate(app=app)
        self.confirm.assert_not_called()
        self.assertFalse(self.device.writes)

    def test_migration_preserves_all_bytes_outside_inactive_slot_and_selector(self):
        self.migrate()
        self.confirm.assert_called_once()
        self.assertEqual(self.device.writes, [
            ("write", 0x310000, 0x2000), ("write", 0xE000, 0x1000)])
        expected = bytearray(self.original)
        expected[0x310000:0x312000] = APP.ljust(0x2000, b"\xff")
        expected[0xE000:0xF000] = core.ota_sector(2)
        self.assertTrue(self.device.blob == expected)
        self.assertEqual(core.selected_slot(self.device.blob[0xE000:0x10000]), (1, 0, 2))
        self.assertEqual(struct.unpack_from("<I", core.ota_sector(2), 28)[0], 0x55F63774)
        for _, offset, length in self.device.writes:
            index = self.device.events.index(("write", offset, length))
            self.assertEqual(self.device.events[index - 1], ("identity",))
            self.assertEqual(self.device.events[index + 1], ("read", offset, length))

    def test_original_app1_uses_app0_and_preserves_its_active_selector(self):
        self.device.blob[0x310000:0x310000 + len(LEGACY)] = LEGACY
        self.device.blob[0xE000:0xF000] = core.ota_sector(2)
        backup = bytes(self.device.blob)
        self.migrate(backup)
        self.assertEqual(self.device.writes, [
            ("write", 0x10000, 0x2000), ("write", 0xF000, 0x1000)])
        self.assertEqual(self.device.blob[0xE000:0xF000], core.ota_sector(2))
        self.assertEqual(core.selected_slot(self.device.blob[0xE000:0x10000]), (0, 1, 3))

    def test_unstable_or_corrupt_selector_stops_before_writes(self):
        alternatives = (
            core.ota_sector(2)[:24] + struct.pack("<I", 1) + core.ota_sector(2)[28:] + core.ERASED,
            core.ota_sector(2) * 2,
            b"\0" * (core.SECTOR * 2),
        )
        for selector in alternatives:
            self.device.blob[0xE000:0x10000] = selector
            with self.assertRaises(core.MigrationError):
                self.migrate(bytes(self.device.blob))
        self.assertFalse(self.device.writes)

    def test_failed_app_readback_or_changed_identity_leaves_selector_original(self):
        real_write = self.device.write
        def bad_write(offset, data):
            real_write(offset, data)
            self.device.blob[offset] ^= 1

        with patch.object(self.device, "write", side_effect=bad_write):
            with self.assertRaisesRegex(core.MigrationError, "does not read back"):
                self.migrate()
        self.assertEqual(self.device.writes, [("write", 0x310000, 0x2000)])
        self.assertEqual(self.device.blob[0xE000:0x10000], self.original[0xE000:0x10000])
        self.device = Flash(self.original)
        self.device.identity_ok = False
        with self.assertRaises(core.MigrationError):
            self.migrate()
        self.assertFalse(self.device.writes)

    def test_final_comparison_detects_any_collateral_write(self):
        real_write = self.device.write
        def collateral_write(offset, data):
            real_write(offset, data)
            if offset == 0x310000:
                self.device.blob[0x9FFF] ^= 1

        with patch.object(self.device, "write", side_effect=collateral_write):
            with self.assertRaisesRegex(core.MigrationError, "Final readback differs"):
                self.migrate()

    def test_selector_only_rollback_preserves_changes_after_first_boot(self):
        self.migrate()
        self.device.blob[0x9000] = 0xE0
        self.device.blob[0x610000] = 0xF1
        self.assertTrue(core.rollback(self.device, self.original, self.confirm))
        self.assertFalse(core.rollback(self.device, self.original, self.confirm))
        self.assertEqual(self.device.blob[0x9000], 0xE0)
        self.assertEqual(self.device.blob[0x610000], 0xF1)
        self.assertEqual(self.device.blob[0xE000:0x10000], self.original[0xE000:0x10000])
        self.assertEqual(self.device.writes[-1], ("write", 0xE000, 0x1000))

    def test_partial_selector_write_has_a_rollback_path(self):
        real_write = self.device.write
        def interrupted_write(offset, data):
            if offset == 0xE000:
                real_write(offset, data[:12])
                raise core.MigrationError("Simulated interruption.")
            real_write(offset, data)

        with patch.object(self.device, "write", side_effect=interrupted_write):
            with self.assertRaises(core.MigrationError):
                self.migrate()
        self.assertTrue(core.rollback(self.device, self.original, self.confirm))
        self.assertEqual(self.device.blob[0xE000:0x10000], self.original[0xE000:0x10000])

    def test_rollback_requires_original_app_and_at_most_one_changed_sector(self):
        self.device.blob[0x10008] ^= 1
        with self.assertRaises(core.MigrationError):
            core.rollback(self.device, self.original, self.confirm)
        self.device.blob[0x10008] ^= 1
        self.device.blob[0xE000] ^= 1
        self.device.blob[0xF000] ^= 1
        with self.assertRaises(core.MigrationError):
            core.rollback(self.device, self.original, self.confirm)
        self.confirm.assert_not_called()

    def test_full_recovery_writes_and_verifies_entire_flash_even_with_damaged_table(self):
        self.device.blob[:] = b"\x00" * core.FLASH_BYTES
        core.restore(self.device, self.original, self.confirm)
        self.assertEqual(self.device.events, [
            ("identity",), ("write", 0, core.FLASH_BYTES), ("read", 0, core.FLASH_BYTES)])
        self.assertTrue(self.device.blob == self.original)

    def test_rollback_stops_if_bootloader_region_changed(self):
        self.device.blob[0x4000] ^= 1
        with self.assertRaisesRegex(core.MigrationError, "startup code was replaced"):
            core.rollback(self.device, self.original, self.confirm)
        self.confirm.assert_not_called()
        self.assertFalse(self.device.writes)

    def test_private_backup_archive_roundtrip(self):
        entries = {"manifest.json": core.json_bytes(core.backup_metadata(self.original, IDENTITY)),
                   "flash.bin": self.original}
        identity, flash = usb.read_backup(archive(entries))
        self.assertEqual(identity, IDENTITY)
        self.assertTrue(flash == self.original)
        entries["flash.bin"] = self.original[:-1] + b"\0"
        with self.assertRaises(core.MigrationError):
            usb.read_backup(archive(entries))


class CableTests(unittest.TestCase):
    def setUp(self):
        self.esp = MagicMock()
        self.esp.CHIP_NAME = "ESP32-S3"
        self.esp.secure_download_mode = False
        self.esp.get_secure_boot_enabled.return_value = False
        self.esp.get_flash_encryption_enabled.return_value = False
        self.esp.get_major_chip_version.return_value = 1
        self.esp.get_minor_chip_version.return_value = 0
        self.esp.read_mac.return_value = bytes.fromhex("020000000001")
        self.stub = Mock(IS_STUB=True)
        self.stub.read_mac.return_value = self.esp.read_mac.return_value
        self.commands = Mock()
        self.commands.detect_chip.return_value = self.esp
        self.commands.run_stub.return_value = self.stub
        self.commands.detect_flash_size.return_value = "16MB"
        for p in (patch.dict(sys.modules, {"esptool": SimpleNamespace(cmds=self.commands)}),
                  patch.object(usb, "version", return_value=usb.ESPTOOL_VERSION),
                  patch.object(usb, "describe", return_value=IDENTITY.usb_instance)):
            p.start()
            self.addCleanup(p.stop)

    def refuse(self, words):
        with self.assertRaisesRegex(core.MigrationError, words):
            with usb.open_device("COM6"):
                self.fail("The wrong board got through.")

    def test_right_board_opens_and_never_reconnects_in_the_middle(self):
        with usb.open_device("COM6") as frame:
            self.assertEqual(frame.identity, IDENTITY)
            self.assertEqual(self.stub.WRITE_FLASH_ATTEMPTS, 1)
        self.commands.write_flash.assert_not_called()

    def test_wrong_boards_are_refused(self):
        self.commands.detect_flash_size.return_value = "4MB"
        self.refuse("16 MB")
        self.esp.get_secure_boot_enabled.return_value = True
        self.refuse("locked")
        self.esp.CHIP_NAME = "ESP32"
        self.refuse("not the frame's")
        self.commands.write_flash.assert_not_called()

    def test_a_swapped_board_stops_the_write(self):
        frame = usb.EspDevice(self.stub, self.commands, IDENTITY, True)
        self.stub.read_mac.return_value = bytes.fromhex("020000000002")
        with self.assertRaisesRegex(core.MigrationError, "different board"):
            core.write_verified(frame, 0x10000, b"x" * 4096)
        self.commands.write_flash.assert_not_called()

    def test_errors_never_carry_what_was_on_the_frame(self):
        self.commands.read_flash.side_effect = RuntimeError("secret-from-flash")
        frame = usb.EspDevice(self.stub, self.commands, IDENTITY, True)
        with self.assertRaises(core.MigrationError) as caught:
            frame.read(0, 16)
        self.assertNotIn("secret", str(caught.exception))
        self.assertTrue(caught.exception.__suppress_context__)


if __name__ == "__main__":
    unittest.main()

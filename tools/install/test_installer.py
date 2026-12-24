"""What the installer accepts, asks about and refuses, on made-up frames."""
import contextlib
import hashlib
import io
from pathlib import Path
import struct
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import blanks
import install
import migration_core as core
from test_migration import BOOT, IDENTITY, Flash

# Arduino ESP32 3.3.11 boot_app0.bin, from the installed core.
STOCK = bytes.fromhex(
    "01000000ffffffffffffffffffffffffffffffffffffffffffffffff9a984347"
).ljust(core.SECTOR, b"\xff") + bytes.fromhex("00000000").ljust(core.SECTOR, b"\xff")
OURS = b"GraceFrame\0graceframe\0https://accounts.spotify.com\0"
PRIVATE = {"WIFI_SSID": "fixture-wifi", "WIFI_PASS": "fixture-pass", "SP_REFRESH_TOKEN": "fixture-refresh"}
RECORD = {"version": "9.9.9", "bootloader_image_sha256": core.sha256(BOOT)}


def image(content):
    header = bytearray(24)
    header[:2] = b"\xe9\x01"
    struct.pack_into("<H", header, 12, 9)
    header[23] = 1
    body = b"\x32\x54\xcd\xab" + b"\0" * 252 + content
    body = body.ljust((len(body) + 3) // 4 * 4, b"\0")
    checksum = 0xEF
    for byte in body:
        checksum ^= byte
    encoded = header + struct.pack("<II", 0x3C000020, len(body)) + body
    encoded.extend(b"\0" * (15 - len(encoded) % 16))
    encoded.append(checksum)
    return bytes(encoded) + hashlib.sha256(encoded).digest()


BLANK = image(OURS + blanks.MAGIC + b"\0" * blanks.SIZE)


def frame(program=None, storage=b"littlefs\0verses.jsonl\0verses.idx", settings=b""):
    data = bytearray(b"\xff" * core.FLASH_BYTES)
    program = program or image(OURS + b"\0".join(v.encode() for v in PRIVATE.values()) + b"\0")
    for at, what in ((0, BOOT), (core.TABLE_OFFSET, core.canonical_table()), (core.OTA_OFFSET, STOCK),
                     (core.SLOT_OFFSETS[0], program), (0x9000, settings), (0x610008, storage)):
        data[at:at + len(what)] = what
    return bytes(data)


def fill(private=None, mode="migration"):
    return blanks.fill(BLANK, mode, sequence=7, version="9.9.9", base="https://example.invalid/", key="k", bootloader="0" * 64, private=private)


class Quiet(unittest.TestCase):
    def setUp(self):
        self.out = io.StringIO()
        redirect = contextlib.redirect_stdout(self.out)
        redirect.__enter__()
        self.addCleanup(redirect.__exit__, None, None, None)


class LookTests(Quiet):
    def look(self, data, private=PRIVATE, answers=()):
        with patch("builtins.input", side_effect=list(answers)):
            return install.inspect(data, IDENTITY, RECORD, private)

    def refuse(self, words, *args, **more):
        with self.assertRaisesRegex(core.MigrationError, words):
            self.look(*args, **more)

    def test_exact_stock_selector_is_accepted(self):
        self.assertEqual(core.selected_slot(STOCK), (0, 0, 1))
        altered = bytearray(STOCK)
        altered[-1] = 0
        with self.assertRaises(core.MigrationError):
            core.selected_slot(altered)

    def test_his_frame_is_recognised(self):
        self.assertTrue(self.look(frame()))
        self.assertIn("the ones it was built with", self.out.getvalue())

    def test_other_startup_code_is_reported_not_refused(self):
        with patch.dict(RECORD, bootloader_image_sha256="0" * 64):
            self.assertFalse(self.look(frame()))

    def test_refusals(self):
        empty = bytearray(frame())
        empty[core.TABLE_OFFSET:] = b"\xff" * (core.FLASH_BYTES - core.TABLE_OFFSET)
        self.refuse("laid out differently", bytes(empty))
        self.refuse("not running Grace Frame", frame(image(b"another project\0")))
        self.refuse("no verses", frame(storage=b"littlefs\0"))
        self.refuse("no secrets.h", frame(), private={})

    def test_different_private_values_are_asked_about_by_name_only(self):
        other = {**PRIVATE, "SP_REFRESH_TOKEN": "another-refresh"}
        self.refuse("Stopped before writing", frame(), private=other, answers=["n"])
        self.assertIn("Spotify sign-in", self.out.getvalue())
        self.assertTrue(self.look(frame(), private=other, answers=["what", "y"]))
        for secret in ("another-refresh", *PRIVATE.values()):
            self.assertNotIn(secret, self.out.getvalue())

    def test_version_2_needs_no_secrets_file(self):
        self.assertTrue(self.look(frame(fill()[0]), private={}))
        self.assertTrue(self.look(frame(settings=b"gf_fallback"), private={}))
        self.assertIn("version 9.9.9", self.out.getvalue())

    def test_nothing_is_written_without_the_word(self):
        chip = Flash(frame())
        chip.write_started = chip.can_reset = False
        chip.restart = lambda: None
        opened = contextlib.nullcontext(chip)
        opened.__enter__()
        with tempfile.TemporaryDirectory() as home, patch("builtins.input", side_effect=["no thanks"]), \
                patch.object(install, "BACKUPS", Path(home)), patch.object(install, "NOTE", Path(home) / "installed.json"), \
                patch.object(install, "prepare", return_value=(RECORD, BLANK, BOOT, PRIVATE, "k")), \
                patch.object(install, "connect", return_value=(opened, chip)):
            with self.assertRaisesRegex(core.MigrationError, "Stopped before writing"):
                install.install(SimpleNamespace(address="", port=None))
            self.assertFalse((Path(home) / "installed.json").exists())
            self.assertEqual(len(list(Path(home).glob("*.zip"))), 1)
        self.assertEqual(chip.writes, [])


class BackTests(Quiet):
    def back(self, everything, answers, mac="02:00:00:00:00:09"):
        old, chip = frame(), Flash(b"\xff" * core.FLASH_BYTES)
        chip.identity = core.Identity(IDENTITY.usb_instance, mac, 100)
        chip.restart = lambda: None
        opened = contextlib.nullcontext(chip)
        with tempfile.NamedTemporaryFile() as file, patch("builtins.input", side_effect=list(answers)), \
                patch.object(install.usb, "read_backup", return_value=(IDENTITY, old)), \
                patch.object(install, "connect", return_value=(opened, chip)):
            try:
                install.go_back(SimpleNamespace(backup=file.name), everything)
            except core.MigrationError as error:
                self.assertEqual(chip.writes, [])
                return str(error)
        return bytes(chip.blob) == old

    def test_a_replacement_board_can_take_over_the_backup(self):
        self.assertIs(self.back(True, ["y", "RESTORE"]), True)

    def test_another_board_is_not_written_by_accident(self):
        self.assertIn("Stopped", self.back(True, ["n"]))
        self.assertIn("Stopped", self.back(True, ["y", "no"]))
        self.assertIn("different board", self.back(False, []))


class BlankTests(unittest.TestCase):
    def test_filled_in_firmware_is_valid_and_reads_back(self):
        app, build = fill(PRIVATE)
        core.image_bytes(app, app=True, standalone=True)
        told = blanks.read(app)
        self.assertEqual((told["sequence"], told["version"], told["marker"]), (7, "9.9.9", build["marker"]))
        self.assertEqual({k: told[k] for k in PRIVATE}, PRIVATE)
        self.assertEqual(len(app), len(BLANK))

    def test_a_wireless_update_can_never_hold_private_values(self):
        with self.assertRaisesRegex(core.MigrationError, "private"):
            fill(PRIVATE, "release")
        app, _ = fill(mode="release")
        self.assertFalse(any(v.encode() in app for v in PRIVATE.values()))

    def test_too_long_twice_or_not_ours(self):
        with self.assertRaisesRegex(core.MigrationError, "longer"):
            fill({"WIFI_SSID": "x" * 36})
        with self.assertRaisesRegex(core.MigrationError, "already"):
            blanks.fill(fill()[0], "migration", sequence=8, version="1", base="", key="", bootloader="")
        with self.assertRaisesRegex(core.MigrationError, "no blanks"):
            blanks.read(image(OURS))

    def test_the_shipped_firmware(self):
        record, app, boot = install.firmware()
        self.assertFalse(any(blanks.read(app).values()))
        self.assertEqual(core.sha256(core.image_bytes(boot, app=False)), record["bootloader_image_sha256"])


class SecretsTests(Quiet):
    def test_reads_only_the_known_lines(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "secrets.h"
            path.write_text('\ufeff#pragma once\n#define WIFI_SSID "a \\"b\\""\n  # define WIFI_PASS "p"\n// #define SP_CLIENT_ID "no"\n#define NOTES_TOPIC "old"\n#define SP_CLIENT_SECRET ""\n', encoding="utf-8")
            self.assertEqual(install.private_values(path), {"WIFI_SSID": 'a "b"', "WIFI_PASS": "p"})

    def test_com3_is_never_picked_alone(self):
        ports = [[SimpleNamespace(device="COM3", description="other")], [SimpleNamespace(device="COM6", description="frame")]]
        with patch.object(install.usb, "candidates", side_effect=ports), patch("builtins.input", return_value=""):
            self.assertEqual(install.choose_port(None), "COM6")


if __name__ == "__main__":
    unittest.main()

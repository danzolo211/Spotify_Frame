"""What the installer accepts, asks about and refuses, on made-up frames."""
import contextlib
import hashlib
import io
from pathlib import Path
import struct
import subprocess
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


class TrialReleaseTests(Quiet):
    def setUp(self):
        super().setUp()
        self.args = SimpleNamespace(address="graceframe.local", secrets=None)
        self.here = {"bootloader": "0" * 64, "mac": "aa:bb:cc:dd:ee:ff"}
        self.told = {"version": "2.2.1", "sequence": 5, "wireless_ready": True}
        self.state = {"configured": True, "phase": "idle", "trial": False, "sequence": 5}
        for name, value in (("firmware", ({"version": "2.2.2"}, b"app", b"boot")),
                            ("remembered", self.here), ("owner_key", "trusted-key"),
                            ("wait_for", self.told), ("call", (200, self.state)),
                            ("search", None), ("offer", 6), ("ask", "TRIAL")):
            patcher = patch.object(install, name, return_value=value)
            setattr(self, name, patcher.start())
            self.addCleanup(patcher.stop)

    def test_trial_records_no_physical_pass(self):
        self.assertEqual(install.trial_release(self.args), 0)
        evidence = self.offer.call_args.args[4]
        self.assertEqual(evidence["physical_pass"], False)
        self.assertEqual(evidence["supervised_trial"], True)

    def test_trial_requires_local_frame_and_consent(self):
        self.wait_for.return_value = None
        with self.assertRaises(core.MigrationError):
            install.trial_release(self.args)
        self.wait_for.return_value = self.told
        self.ask.return_value = "n"
        with self.assertRaises(core.MigrationError):
            install.trial_release(self.args)
        self.offer.assert_not_called()

    def test_trial_cannot_replace_an_active_trial(self):
        self.call.return_value = (200, {**self.state, "trial": True})
        with self.assertRaises(core.MigrationError):
            install.trial_release(self.args)
        self.call.return_value = (200, {**self.state, "phase": "staged"})
        with self.assertRaises(core.MigrationError):
            install.trial_release(self.args)
        self.offer.assert_not_called()


class PublishTests(Quiet):
    def test_publish_from_branch_behind_live_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            origin, repo, signed = (root / name for name in ("origin", "repo", "signed"))
            def git(*args, cwd=repo):
                return subprocess.run(["git", *map(str, args)], cwd=cwd, check=True,
                                      capture_output=True, text=True).stdout.strip()
            git("init", "--bare", "--initial-branch=main", origin, cwd=root)
            git("clone", origin, repo, cwd=root)
            git("config", "user.email", "fixture@example.invalid")
            git("config", "user.name", "Fixture")
            ota = repo / "ota"
            ota.mkdir()
            (ota / "manifest.txt").write_text("graceframe-s3-16m-ota-v1\n5\n")
            (ota / "manifest.sig").write_bytes(b"signature-5")
            (ota / "firmware-5.bin").write_bytes(b"old firmware")
            git("add", ".")
            git("commit", "-m", "Sequence 5")
            git("branch", "feature")
            (ota / "manifest.txt").write_text("graceframe-s3-16m-ota-v1\n6\n")
            (ota / "manifest.sig").write_bytes(b"signature-6")
            (ota / "firmware-5.bin").rename(ota / "firmware-6.bin")
            (repo / "site.txt").write_text("latest site")
            git("add", "-A")
            git("commit", "-m", "Sequence 6")
            git("push", "origin", "main")
            git("checkout", "feature")
            (repo / "local.txt").write_text("local staged work")
            git("add", "local.txt")
            before = (git("rev-parse", "HEAD"), git("status", "--porcelain"),
                      git("write-tree"), (ota / "manifest.txt").read_bytes(),
                      (ota / "manifest.sig").read_bytes())
            signed.mkdir()
            (signed / "manifest.txt").write_bytes(b"graceframe-s3-16m-ota-v1\n7\n")
            (signed / "manifest.sig").write_bytes(b"signature-7")
            (signed / "firmware-7.bin").write_bytes(b"new firmware")
            with patch.object(install, "ROOT", repo), patch.object(install, "HOME", root):
                install.put_online(signed, 7)
            self.assertEqual(git("ls-tree", "-r", "--name-only", "main", "ota", cwd=origin).splitlines(),
                             ["ota/firmware-7.bin", "ota/manifest.sig", "ota/manifest.txt"])
            self.assertEqual(git("show", "main:ota/manifest.sig", cwd=origin), "signature-7")
            self.assertEqual(git("show", "main:ota/manifest.txt", cwd=origin), "graceframe-s3-16m-ota-v1\n7")
            self.assertEqual(git("show", "main:site.txt", cwd=origin), "latest site")
            self.assertEqual(before, (git("rev-parse", "HEAD"), git("status", "--porcelain"),
                                      git("write-tree"), (ota / "manifest.txt").read_bytes(),
                                      (ota / "manifest.sig").read_bytes()))
            self.assertEqual(git("branch", "--show-current"), "feature")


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
                patch.object(install, "PLAN", Path(home) / "prepared.json"), \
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


class AirTests(Quiet):
    """The update check of the first evening, against a pretend frame and a real Git remote."""

    def setUp(self):
        super().setUp()
        self.temp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.temp.cleanup)
        top = Path(self.temp.name)
        self.home, self.far, project = top / "home", top / "far.git", top / "project with space"
        for folder in (self.home, project):
            folder.mkdir()
        quiet = {"check": True, "capture_output": True}
        subprocess.run(["git", "init", "-q", "--bare", "-b", "main", self.far], **quiet)
        subprocess.run(["git", "init", "-q", "-b", "main", project], **quiet)
        (project / "a.txt").write_bytes(b"one\n")
        for words in (["add", "."], ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "one"],
                      ["remote", "add", "origin", str(self.far)], ["push", "-q", "origin", "main"]):
            subprocess.run(["git", "-C", project, *words], **quiet)
        for name, value in {"ROOT": project, "HOME": self.home, "NOTE": self.home / "installed.json", "PLAN": self.home / "prepared.json"}.items():
            p = patch.object(install, name, value)
            p.start()
            self.addCleanup(p.stop)
        self.record = {**RECORD, "app_sha256": "a" * 64}

    def far_file(self, name):
        return subprocess.run(["git", "--git-dir", self.far, "cat-file", "blob", "main:" + name], check=True, capture_output=True).stdout

    def three(self, number, body=b"\r\n\x00line\n"):
        folder = Path(tempfile.mkdtemp(dir=self.home))
        (folder / f"firmware-{number}.bin").write_bytes(body)
        (folder / "manifest.txt").write_bytes(f"graceframe-s3-16m-ota-v1\n{number}\n4\n{'0' * 64}\n".encode())
        (folder / "manifest.sig").write_bytes(b"\r\n\x00")
        return folder

    def test_an_update_goes_online_byte_for_byte_and_replaces_the_last(self):
        install.put_online(self.three(3), 3)
        install.put_online(self.three(4), 4)
        self.assertEqual(self.far_file("ota/firmware-4.bin"), b"\r\n\x00line\n")
        self.assertEqual(self.far_file("a.txt"), b"one\n")
        listing = subprocess.run(["git", "--git-dir", self.far, "ls-tree", "-r", "--name-only", "main"], capture_output=True, text=True).stdout.split()
        self.assertEqual(listing, ["a.txt", "ota/firmware-4.bin", "ota/manifest.sig", "ota/manifest.txt"])
        self.assertEqual(subprocess.run(["git", "-C", install.ROOT, "status", "--porcelain"], capture_output=True).stdout, b"")
        with self.assertRaisesRegex(core.MigrationError, "newer update"):
            install.put_online(self.three(4), 4)

    def test_the_frame_gets_the_number_below_the_waiting_update(self):
        self.assertEqual(install.install_number(self.record), 2)
        install.PLAN.write_bytes(core.json_bytes({"install": 2, "update": 3, "app": "a" * 64}))
        self.assertEqual(install.install_number(self.record), 2)
        self.assertEqual(install.install_number({**self.record, "app_sha256": "b" * 64}), 4)
        install.PLAN.write_bytes(core.json_bytes({"install": 2, "update": 3, "app": ""}))      # signing was interrupted
        self.assertEqual(install.install_number(self.record), 4)

    def evening(self, frame, plan=None):
        install.NOTE.write_bytes(core.json_bytes({"sequence": 2, "bootloader": "b" * 64}))
        install.PLAN.write_bytes(core.json_bytes(plan or {"install": 2, "update": 3, "app": "a" * 64, "bootloader": "b" * 64}))
        offered = []

        def offer(*_):
            offered.append(max(frame.online, install.last_sequence()) + 1)
            frame.online = offered[-1]
            install.PLAN.write_bytes(core.json_bytes({"install": 2, "update": frame.online, "app": "a" * 64, "bootloader": "b" * 64}))
            return frame.online
        now = iter(range(100000))
        with patch.object(install, "call", frame), patch.object(install, "offer", offer), patch.object(install, "owner_key", return_value="k"), \
                patch.object(install, "time", SimpleNamespace(sleep=lambda _: None, monotonic=lambda: next(now))):
            return install.wireless(SimpleNamespace(secrets=None), "frame"), offered

    def test_the_evening_update(self):
        frame = PretendFrame()
        self.assertEqual(self.evening(frame), (True, []))
        self.assertEqual((frame.running, frame.auto), (3, True))
        self.assertEqual(install.remembered(install.NOTE)["wireless"], 3)
        self.assertEqual(self.evening(frame), (True, []))                                       # asked again: nothing new is needed

    def test_a_blocked_number_and_other_startup_code_get_a_fresh_update(self):
        frame = PretendFrame(blocked=3)
        self.assertEqual(self.evening(frame), (True, [4]))
        frame = PretendFrame()
        self.assertEqual(self.evening(frame, {"install": 2, "update": 3, "app": "a" * 64, "bootloader": "c" * 64}), (True, [4]))

    def test_a_failed_trial_or_no_wireless_leaves_automatic_updates_off(self):
        frame = PretendFrame(passes=False)
        self.assertEqual(self.evening(frame), (False, []))
        self.assertEqual((frame.running, frame.auto), (2, False))
        self.assertIn("went back", self.out.getvalue())
        self.assertEqual(self.evening(PretendFrame(configured=False)), (False, []))


class PretendFrame:
    def __init__(self, blocked=0, passes=True, configured=True):
        self.running, self.online, self.auto, self.phase, self.message = 2, 3, False, "idle", ""
        self.blocked, self.passes, self.configured, self.trial = blocked, passes, configured, 0

    def __call__(self, _at, path, body=None, **_):
        if path.endswith("check"):
            self.phase = "failed" if self.online == self.blocked else "staged"
            self.message = "This release is blocked after a failed trial." if self.phase == "failed" else ""
        elif path.endswith("install"):
            self.old, self.running, self.phase, self.trial = self.running, self.online, "trial", 5
        elif path.endswith("auto"):
            self.auto = body["enabled"]
        elif self.trial:
            self.trial -= 1
            if not self.trial:
                self.phase = "idle"
                if not self.passes:
                    self.running = self.old
        return 200, {"configured": self.configured, "sequence": self.running, "release_sequence": self.online, "phase": self.phase,
                     "message": self.message, "trial": self.phase == "trial", "auto": self.auto}


class KeyTests(Quiet):
    def test_the_key_comes_back_from_the_note(self):
        with tempfile.TemporaryDirectory() as home, patch.object(install, "KEYS", Path(home) / "keys"), patch("builtins.input", return_value="y"):
            public = install.owner_key()
            board, plain = [""], install.powershell

            def clipboard(script, **values):
                if "Set-Clipboard" in script:
                    board.append(values.get("GF_NOTE", ""))
                    return ""
                return board[1].replace("\n", "\r\n") if "Get-Clipboard" in script else plain(script, **values)
            with patch.object(install, "powershell", clipboard):
                install.key_backup(first=True)
                self.assertEqual(len(board), 3)                  # written, then emptied
                install.key_backup(first=True)
                self.assertEqual(len(board), 3)                  # and not asked for twice
                for file in install.KEYS.iterdir():
                    file.unlink()
                install.key_restore()
            self.assertEqual(install.owner_key(), public)
            self.assertNotIn(install.password(), self.out.getvalue())


class SecretsTests(Quiet):
    def test_finds_ours_and_not_another_projects(self):
        with tempfile.TemporaryDirectory() as home:
            top = Path(home)
            for folder, text in (("Desktop/Old/Spotify_Frame", '#define WIFI_SSID "x"\n'), ("Desktop/Other", '#define API "y"\n')):
                (top / folder).mkdir(parents=True)
                (top / folder / "secrets.h").write_text(text)
            with patch.object(Path, "home", return_value=top), patch.object(install, "ROOT", top / "GraceFrame"), \
                    patch.object(install, "HOME", top / "x"), patch.object(install, "PLAN", top / "none"), patch.dict("os.environ", {"OneDrive": ""}):
                self.assertEqual(install.find_secrets(None), (top / "Desktop/Old/Spotify_Frame/secrets.h").resolve())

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

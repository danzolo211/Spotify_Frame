"""GraceFrame Windows USB migration and offline package verification."""

import argparse
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from importlib.metadata import version
import io
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
import zipfile
import zlib

import migration_core as core

ESPTOOL_VERSION = "5.3.1"
SOURCES = ("graceframe_migration.py", "migration_core.py", "MIGRATION.md")
PAYLOADS = ("migration-app.bin", "partitions.bin", *SOURCES)


def bounded_file(path, limit):
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    core.require(len(data) <= limit, "An input file is larger than expected.")
    return data


def read_archive(path, limits):
    with zipfile.ZipFile(path) as archive:
        members = archive.infolist()
        core.require(len(members) == len(limits) and {m.filename for m in members} == set(limits),
                     "Archive members differ from the expected allowlist.")
        core.require(all(0 < m.file_size <= limits[m.filename] and not m.flag_bits & 1
                         and m.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                         for m in members), "Archive member size or encoding is unsupported.")
        return {m.filename: archive.read(m) for m in members}


def save_archive(path, entries, check):
    # Exclusive create keeps a prior recovery archive intact even on a retry.
    with path.open("xb") as stream:
        try:
            with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
                for name, data in entries.items():
                    archive.writestr(name, data)
            stream.flush()
            os.fsync(stream.fileno())
            check(path)
        except BaseException:
            stream.close()
            path.unlink()
            raise


def verify_package(path):
    limits = dict.fromkeys(SOURCES, 64 * 1024)
    limits.update({"manifest.json": 4096, "migration-app.bin": core.SLOT_BYTES,
                   "partitions.bin": core.TABLE_BYTES})
    entries = read_archive(path, limits)
    manifest = json.loads(entries.pop("manifest.json"))
    core.require(manifest == {
        "schema": 1, "chip": "ESP32-S3", "flash_bytes": core.FLASH_BYTES,
        "legacy_bootloader_sha256": core.require_digest(manifest["legacy_bootloader_sha256"]),
        "review_sha256": core.require_digest(manifest["review_sha256"]),
        "files": {name: core.sha256(data) for name, data in entries.items()},
    }, "Package manifest or SHA-256 differs.")
    core.image_bytes(entries["migration-app.bin"], app=True, standalone=True)
    core.check_table(entries["partitions.bin"])
    return manifest, entries["migration-app.bin"]


def create_package(args):
    root = Path(__file__).resolve().parent
    app = bounded_file(args.app, core.SLOT_BYTES)
    table = bounded_file(args.partitions, core.TABLE_BYTES)
    core.require(core.sha256(app) == core.require_digest(args.app_sha256)
                 and core.sha256(table) == core.require_digest(args.partitions_sha256),
                 "An artifact differs from the independently reviewed SHA-256.")
    core.image_bytes(app, app=True, standalone=True)
    core.check_table(table)
    entries = {"migration-app.bin": app, "partitions.bin": table}
    entries.update({name: bounded_file(root / name, 64 * 1024) for name in SOURCES})
    manifest = {"schema": 1, "chip": "ESP32-S3", "flash_bytes": core.FLASH_BYTES,
                "legacy_bootloader_sha256": core.require_digest(args.legacy_bootloader_sha256),
                "review_sha256": core.require_digest(args.review_sha256),
                "files": {name: core.sha256(data) for name, data in entries.items()}}
    entries["manifest.json"] = core.json_bytes(manifest)
    save_archive(args.output, entries, verify_package)


def read_backup(path):
    entries = read_archive(path, {"manifest.json": 4096, "flash.bin": core.FLASH_BYTES})
    blob = entries["flash.bin"]
    identity = core.verify_backup(blob, json.loads(entries["manifest.json"]))
    return identity, blob


def save_backup(path, data, identity):
    save_archive(path, {"manifest.json": core.json_bytes(core.backup_metadata(data, identity)),
                        "flash.bin": data}, read_backup)


def pnp_instance(port):
    # The COM string is normalized and validated before it reaches PowerShell.
    command = (r"$ErrorActionPreference = 'Stop'; "
               r"$matchesForPort = @(Get-PnpDevice -PresentOnly -Class Ports | "
               rf"Where-Object {{ $_.FriendlyName -like '* ({port})' }}); "
               r"if ($matchesForPort.Count -ne 1) { exit 2 }; $matchesForPort[0].InstanceId")
    result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
                            capture_output=True, text=True, timeout=30, check=False)
    core.require(result.returncode == 0, "Could not identify a unique present Windows COM device.")
    return result.stdout.strip().upper()


def quiet(function, *args, **kwargs):
    # Keep transport diagnostics and device bytes out of console and exception logs.
    with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
        try:
            return function(*args, **kwargs)
        except Exception:
            raise core.MigrationError("USB transport failed. Keep download mode and preserve the recovery archive.") from None


class EspDevice:
    def __init__(self, esp, commands, identity, port):
        self.esp = esp
        self.commands = commands
        self.identity = identity
        self.port = port
        self.write_started = False

    def assert_identity(self):
        core.require(pnp_instance(self.port) == self.identity.usb_instance,
                     "The Windows USB device instance changed.")
        mac = bytes(quiet(self.esp.read_mac)).hex(":")
        core.require(mac == self.identity.mac, "ESP32-S3 base MAC changed.")

    def read(self, offset, size):
        print(f"Reading {size:,} bytes from 0x{offset:06x}…", flush=True)
        return quiet(self.commands.read_flash, self.esp, offset, size, no_progress=True)

    def write(self, offset, data):
        self.write_started = True
        print(f"Writing {len(data):,} bytes at 0x{offset:06x}…", flush=True)
        quiet(self.commands.write_flash, self.esp, [(offset, data)], compress=True,
              flash_size="keep", flash_mode="keep", flash_freq="keep", no_progress=True)

    def restart(self):
        self.assert_identity()
        quiet(self.commands.reset_chip, self.esp, reset_mode="hard-reset")


@contextmanager
def open_device(args):
    usb = args.usb_instance.upper()
    mac = args.mac.lower() if args.mac else None
    core.Identity(usb, mac or "02:00:00:00:00:01", 0)
    port = args.port.upper()
    core.require(os.name == "nt" and re.fullmatch(r"COM[1-9][0-9]{0,2}", port) and port != "COM3",
                 "Use the explicit Windows USB COM port, excluding COM3.")
    core.require(pnp_instance(port) == usb, "Windows USB device instance differs.")
    core.require(version("esptool") == ESPTOOL_VERSION, "Install the pinned esptool version.")
    from esptool import cmds
    reset_mode = "default-reset" if getattr(args, "auto_reset", False) else "no-reset"
    esp = quiet(cmds.detect_chip, port=port, connect_mode=reset_mode, connect_attempts=2)
    with esp:
        core.require(esp.CHIP_NAME == "ESP32-S3" and not esp.secure_download_mode
                     and not quiet(esp.get_secure_boot_enabled) and not quiet(esp.get_flash_encryption_enabled),
                     "Expected ESP32-S3 with unrestricted download mode and plain flash.")
        actual_mac = bytes(quiet(esp.read_mac)).hex(":")
        core.require(mac is None or actual_mac == mac, "ESP32-S3 base MAC differs.")
        revision = 100 * quiet(esp.get_major_chip_version) + quiet(esp.get_minor_chip_version)
        stub = quiet(cmds.run_stub, esp)
        core.require(stub.IS_STUB, "A RAM stub is required for exact full-flash reads.")
        # esptool 5.3.1 otherwise reopens a disconnected COM port during a write.
        # A lost connection must end the operation and require a new identity check.
        stub.WRITE_FLASH_ATTEMPTS = 1
        quiet(cmds.attach_flash, stub)
        core.require(quiet(cmds.detect_flash_size, stub) == "16MB", "Physical flash is not 16 MiB.")
        quiet(stub.change_baud, args.baud)
        device = EspDevice(stub, cmds, core.Identity(usb, actual_mac, revision), port)
        device.assert_identity()
        yield device
    # Never reset from the tool. In case of interruption the operator can recover
    # from download mode before manually permitting the application to boot.


def confirmation(word):
    def confirm():
        core.require(sys.stdin.isatty() and input(f"Type {word} to continue: ").strip() == word,
                     "Cancelled before flash writes.")
    return confirm


def on_device(args):
    if args.command == "backup":
        core.require(args.recovery.parent.is_dir() and not args.recovery.exists(),
                     "Choose a new recovery file in an existing private folder.")
        confirmation("BACKUP")()
        with open_device(args) as device:
            save_backup(args.recovery, core.capture(device), device.identity)
        print("Two full reads matched. The private recovery archive verified.")
        return

    identity, data = read_backup(args.recovery)
    core.require(identity.usb_instance == args.usb_instance.upper() and identity.mac == args.mac.lower(),
                 "Recovery archive is bound to a different USB instance or base MAC.")
    if args.command == "migrate":
        manifest, app = verify_package(args.package)
    with open_device(args) as device:
        core.require(device.identity == identity, "Connected device identity differs from recovery metadata.")
        if args.command == "migrate":
            core.migrate(device, data, app, manifest["legacy_bootloader_sha256"], confirmation("MIGRATE"))
            print("App and selector verified. All other flash bytes matched the snapshot before boot.")
        elif args.command == "rollback":
            changed = core.rollback(device, data, confirmation("ROLLBACK"))
            print("Original boot selection verified." if changed else "Original boot selection is already present.")
        else:
            print("Full recovery replaces the entire flash with the snapshot, including NVS and the filesystem.")
            core.restore(device, data, confirmation("RESTORE-FULL"))
            print("Every flash byte matched the recovery snapshot.")
    print("Device remains in download mode. Use the guide before manually resetting.")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    package = commands.add_parser("package", help="create one private ZIP from reviewed artifacts")
    for name in ("app", "partitions", "output"):
        package.add_argument("--" + name, required=True, type=Path)
    for name in ("app-sha256", "partitions-sha256", "legacy-bootloader-sha256", "review-sha256"):
        package.add_argument("--" + name, required=True)
    commands.add_parser("verify-package", help="validate a ZIP offline").add_argument("package", type=Path)
    commands.add_parser("verify-backup", help="validate a private snapshot offline").add_argument("recovery", type=Path)
    for name in ("backup", "migrate", "rollback", "restore"):
        command = commands.add_parser(name, help=f"{name} on an explicitly identified USB device")
        command.add_argument("--port", required=True)
        command.add_argument("--usb-instance", required=True)
        command.add_argument("--mac", required=True)
        command.add_argument("--baud", type=int, choices=(115200, 460800, 921600), default=460800)
        command.add_argument("--recovery", type=Path, required=True)
        if name == "migrate":
            command.add_argument("--package", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "package":
            create_package(args)
            print("Private migration package verified.")
        elif args.command == "verify-package":
            verify_package(args.package)
            print("Migration package verified offline.")
        elif args.command == "verify-backup":
            read_backup(args.recovery)
            print("Recovery archive verified offline.")
        else:
            on_device(args)
    except core.MigrationError as error:
        print(f"Stopped. {error}", file=sys.stderr)
        return 1
    except (OSError, ValueError, TypeError, KeyError, AttributeError, struct.error, zipfile.BadZipFile,
            zlib.error, subprocess.SubprocessError, EOFError, KeyboardInterrupt):
        print("Stopped. Check file integrity, free space, permissions and tool prerequisites. "
              "For an interrupted USB operation, follow recovery in the guide.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

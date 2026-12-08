"""Interactive installer host for the single-file Windows package."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import sys
import time
from types import SimpleNamespace

import graceframe_migration as usb
import migration_core as core


BOOT_REGION_BYTES = core.TABLE_OFFSET
PRODUCT_MARKERS = (
    b"GraceFrame", b"graceframe\0", b"/bg/index.json\0",
    b"accounts.spotify.com", b"ntfy.sh/",
)


def load_payload(root):
    manifest = json.loads(usb.bounded_file(root / "installer.json", 8192))
    core.require(manifest.get("schema") == 1, "Unsupported installer format.")
    app = usb.bounded_file(root / "migration-app.bin", core.SLOT_BYTES)
    table = usb.bounded_file(root / "partitions.bin", core.TABLE_BYTES)
    core.require(manifest["app_sha256"] == core.sha256(app) and
                 manifest["table_sha256"] == core.sha256(table), "Firmware package did not verify.")
    core.check_table(table)
    core.image_bytes(app, app=True, standalone=True)
    core.require(manifest["marker"].startswith("GRACEFRAME-OTA-MIGRATION:") and
                 app.count(manifest["marker"].encode("ascii")) == 1,
                 "Firmware does not match the prepared migration build.")
    for field in ("bootloader_sha256", "bootloader_region_sha256"):
        core.require_digest(manifest[field])
    return manifest, app


def verify_defaults(app, fingerprints):
    # The compiler may suffix-share string literals, so inspect each NUL-ended
    # suffix at the approved lengths without recovering or logging any values.
    checks = {(record["bytes"], record["sha256"]) for record in fingerprints}
    core.require(checks and all(0 < length <= 2048 for length, _ in checks),
                 "Credential preservation record is incomplete.")
    sizes = {length for length, _ in checks}
    for value in app.split(b"\0")[:-1]:
        for length in sizes:
            if len(value) >= length:
                checks.discard((length, core.sha256(value[-length:])))
        if not checks:
            return
    raise core.MigrationError(
        "Firmware-only defaults differ from the reviewed local defaults. No flash writes performed.")


def verify_legacy(snapshot, identity, manifest):
    slot = core.snapshot_slot(snapshot, identity)
    region = snapshot[:BOOT_REGION_BYTES]
    core.require(core.sha256(region) == manifest["bootloader_region_sha256"] and
                 core.sha256(core.image_bytes(region, app=False)) == manifest["bootloader_sha256"],
                 "The bootloader bytes differ from the rollback-capable reference.")
    base = core.SLOT_OFFSETS[slot]
    app = core.image_bytes(snapshot[base:base + core.SLOT_BYTES], app=True, revision=identity.revision)
    core.require(all(marker in app for marker in PRODUCT_MARKERS) and
                 b"GRACEFRAME-OTA-MIGRATION:" not in app and b"GRACEFRAME-OTA-RELEASE:" not in app,
                 "The running image did not identify as a compatible legacy GraceFrame.")
    verify_defaults(app, manifest["defaults"])
    ffat = next(entry for entry in core.LAYOUT if entry[0] == "ffat")
    offset, size = ffat[3:]
    filesystem = memoryview(snapshot)[offset:offset + size]
    core.require(b"littlefs" in filesystem[:2 * core.SECTOR].tobytes() and
                 snapshot.find(b"verses.jsonl", offset, offset + size) >= 0 and
                 snapshot.find(b"verses.idx", offset, offset + size) >= 0,
                 "The preserved data partition does not identify as GraceFrame LittleFS with verse data.")
    return slot


def check_post_install(host, identity, sequence, version, timeout=65):
    expected = hashlib.sha256(bytes.fromhex(identity.mac.replace(":", ""))).hexdigest()[:32]
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        conn = http.client.HTTPConnection(host, timeout=2)
        try:
            conn.request("GET", "/api/install-check")
            response = conn.getresponse()
            if response.status == 200:
                status = json.loads(response.read(4096))
                if status.get("identity") == expected:
                    if status.get("sequence") != sequence or status.get("version") != version:
                        return "The identified frame reported a different firmware version."
                    if not status.get("defaults_ready"):
                        return "The frame reported a fallback-setting persistence error."
                    if status.get("verses", 0) < 1 or status.get("backgrounds") != 30:
                        return "The frame reported missing stored verses or scenes."
                    if not status.get("wireless_ready"):
                        return "The frame booted. Wireless update trust is unavailable."
                    # Startup and Wi-Fi each use one refresh before the first verse.
                    if status.get("refreshes", 0) >= 3:
                        print(f"Frame reports GraceFrame {version}, a completed first render, and wireless update readiness.")
                        return None
        except (OSError, http.client.HTTPException, ValueError, TypeError):
            pass
        finally:
            conn.close()
        time.sleep(1)
    return "The laptop could not verify the matching frame on Wi-Fi. Check its screen and the companion app."


def use_device(args, manifest, app):
    recovery = Path(args.recovery).resolve()
    exists = args.action in ("rollback", "restore")
    if exists:
        identity, snapshot = usb.read_backup(recovery)
        core.require(identity.usb_instance == args.usb_instance.upper(),
                     "Recovery archive is bound to a different Windows USB device.")
    else:
        core.require(recovery.parent.is_dir() and not recovery.exists(),
                     "Choose an unused private recovery path.")
        identity = None
    transport = SimpleNamespace(port=args.port, usb_instance=args.usb_instance,
                                mac=identity.mac if identity else None,
                                baud=460800, auto_reset=not args.rom_mode)
    installed = None
    with usb.open_device(transport) as device:
        try:
            if identity:
                core.require(device.identity == identity, "Recovery device identity differs from the archive.")
            if args.action in ("install", "preflight"):
                identity = device.identity
                print(f"ESP32-S3 {identity.mac.upper()} on {args.port}, 16 MiB.", flush=True)
                snapshot = core.capture(device)
                usb.save_backup(recovery, snapshot, identity)
                print(f"Two full flash reads matched. Verified backup: {recovery}", flush=True)
                legacy_slot = verify_legacy(snapshot, identity, manifest)
                print(f"Legacy GraceFrame validated in app{legacy_slot}. Bootloader and fallback checks passed.",
                      flush=True)
                if args.action == "install":
                    core.migrate(device, snapshot, app, manifest["bootloader_sha256"],
                                 usb.confirmation("INSTALL"))
                    installed = identity
                    print("Verified the new slot and selector. All other flash bytes still match the backup.",
                          flush=True)
            elif args.action == "rollback":
                core.rollback(device, snapshot, usb.confirmation("ROLLBACK"))
                print("Original boot selection verified.")
            else:
                print("Full recovery replaces flash, including settings changed since backup.")
                core.restore(device, snapshot, usb.confirmation("RESTORE-FULL"))
                print("The full recovered flash matched the verified backup.")
            device.restart()
        except BaseException:
            if not device.write_started:
                try:
                    device.restart()
                except core.MigrationError:
                    pass
            raise

    if installed:
        issue = check_post_install(args.address, installed, manifest["sequence"], manifest["version"])
        if issue:
            print(issue)
            print("Flash verification passed. Keep the recovery archive and finish physical acceptance.")
            return 2
        print("Next, check the e-paper display, Spotify and a remote note before enabling automatic updates.")
    return 0


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=("verify", "install", "preflight", "rollback", "restore"))
    p.add_argument("--port")
    p.add_argument("--usb-instance")
    p.add_argument("--recovery")
    p.add_argument("--rom-mode", action="store_true")
    p.add_argument("--address", default="graceframe.local")
    args = p.parse_args(argv)
    try:
        manifest, app = load_payload(Path(__file__).resolve().parent)
        if args.action == "verify":
            from importlib.metadata import version
            import esptool, serial  # verify portable imports and native dependency loading
            core.require(version("esptool") == usb.ESPTOOL_VERSION, "Unexpected portable esptool version.")
            print(f"GraceFrame {manifest['version']}: portable tools and firmware verified offline.")
            return 0
        core.require(args.port and args.usb_instance and args.recovery and
                     re.fullmatch(r"[A-Za-z0-9.-]{1,253}", args.address),
                     "Device, private backup path, and local host are required.")
        return use_device(args, manifest, app)
    except core.MigrationError as error:
        print(f"Stopped. {error}", file=sys.stderr)
        print("Keep any verified backup. If flash activity began, recover before relying on the frame.",
              file=sys.stderr)
        return 1
    except (OSError, ValueError, TypeError, KeyError, EOFError, KeyboardInterrupt):
        print("Stopped. Check the package and device connection. Keep any verified backup.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

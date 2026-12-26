"""Build a complete GraceFrame asset bundle and sign an accepted OTA image offline."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "install"))
from migration_core import (canonical_table, check_table, image_bytes, require,
                            sha256, TABLE_OFFSET, MigrationError)

DATA = ROOT / "Spotify_Frame" / "data"
VERSION = "2.2.1"
CHANNEL = b"graceframe-s3-16m-ota-v1\n"
APP_FILES = {
    "index.html": "text/html; charset=utf-8",
    "manifest.json": "application/manifest+json",
    "sw.js": "application/javascript",
    "icon.png": "image/png",
    "icon-512.png": "image/png",
}


def read_assets():
    records = json.loads((DATA / "bg/index.json").read_bytes())
    require(len(records) == 30 and [b["i"] for b in records] == list(range(30)),
            "Expected all 30 indexed scenes.")
    require(records[0]["name"] == "note-flourish" and records[1]["name"] == "celebration",
            "The note and celebration scene IDs must be preserved.")
    entries = [("/bg/index.json", "application/json", (DATA / "bg/index.json").read_bytes())]
    for bg in records:
        path = f"/bg/{bg['i']:03}.bin"
        payload = (DATA / path[1:]).read_bytes()
        require(len(payload) == 15000, f"Expected a native 400×300 bitmap at {path}.")
        x, y, width, height = bg["zone"]
        require(x >= 0 and y >= 0 and width > 0 and height > 0 and x+width <= 400 and y+height <= 300,
                f"Invalid text zone at {path}.")
        background = bg["ink"] == "white"
        for iy in range(y, y+height):
            for ix in range(x, x+width):
                bit = payload[iy*50 + ix//8] & (128 >> (ix%8))
                require(bool(bit) == background, f"Artwork touches the text zone at {path}.")
        entries.append((path, "application/octet-stream", payload))
    for item, mime in APP_FILES.items():
        payload = (DATA / "www" / item).read_bytes()
        require(payload, f"Companion file is empty: {item}")
        entries.append(("/www/" + item, mime, payload))
    return entries


def config(args, assets):
    require(0 <= args.sequence <= 0xffffffff, "Invalid release sequence.")
    require(re.fullmatch(r"[0-9][0-9A-Za-z.+-]{0,23}", args.version), "Invalid version.")
    asset_hash = hashlib.sha256()
    for path, mime, data in assets:
        asset_hash.update(path.encode() + b"\0" + mime.encode() + b"\0" + bytes.fromhex(sha256(data)))
    config = {"version": args.version, "sequence": args.sequence, "assets": asset_hash.hexdigest(),
              "mode": args.mode, "base": "", "public_key": "", "ca": "", "bootloader": ""}
    if args.mode in ("offline", "blank"):
        require(args.sequence == 0 and not any((args.base, args.ca, args.public_key, args.bootloader_region)),
                "Offline asset builds have no release trust settings.")
    else:
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec

        url = urlsplit(args.base or "")
        require(args.sequence > 0 and url.scheme == "https" and url.hostname and
                not url.username and not url.password and not url.query and not url.fragment and
                args.base.endswith("/") and len(args.base) <= 150 and url.path.endswith("/") and
                args.ca and args.public_key and args.bootloader_region,
                "Supply a sequence, an HTTPS directory, TLS trust, a public key, and a verified bootloader region.")
        boot = args.bootloader_region.read_bytes()
        require(len(boot) == TABLE_OFFSET, "Expected the exact 0x8000-byte rollback-capable bootloader readback.")
        image_bytes(boot, app=False)
        key = serialization.load_pem_public_key(args.public_key.read_bytes())
        require(isinstance(key, ec.EllipticCurvePublicKey) and isinstance(key.curve, ec.SECP256R1),
                "OTA requires a P-256 public key.")
        from cryptography import x509
        ca = args.ca.read_text(encoding="ascii")
        require(bool(x509.load_pem_x509_certificates(ca.encode("ascii"))), "Expected HTTPS CA certificates.")
        config.update(base=args.base, bootloader=sha256(boot), ca=ca,
                      public_key=key.public_bytes(serialization.Encoding.PEM,
                          serialization.PublicFormat.SubjectPublicKeyInfo).decode("ascii"))
    serialized = json.dumps(config, sort_keys=True, separators=(",", ":")).encode()
    config["marker"] = "GRACEFRAME-OTA-" + args.mode.upper() + ":" + sha256(serialized) + ";"
    return config


def prepare(args):
    assets = read_assets()
    build = config(args, assets)
    args.output.mkdir(parents=True, exist_ok=True)
    header = [
        "#pragma once",
        "#include <stddef.h>",
        "#include <stdint.h>",
        '#define GRACEFRAME_OTA_ASSETS 1',
        f"#define GRACEFRAME_OTA_SEQUENCE {build['sequence']}u",
        f'#define GRACEFRAME_OTA_BOOTLOADER_VERIFIED {int(bool(build["bootloader"]))}',
        f'#define GRACEFRAME_OTA_PUBLIC_BUILD {int(build["mode"] in ("release", "staging"))}',
    ]
    for macro, key in (("BASE", "base"), ("VERSION", "version"), ("CA", "ca"), ("PUBLIC_KEY", "public_key"),
                       ("BOOTLOADER_SHA256", "bootloader"), ("BUILD_MARKER", "marker")):
        header.append(f"#define GRACEFRAME_OTA_{macro} {json.dumps(build[key], ensure_ascii=True)}")
    if args.mode == "blank":
        header = ["#pragma once", "#include <stddef.h>", "#include <stdint.h>", '#include "blanks.h"',
                  "#define GRACEFRAME_BLANKS 1", "#define GRACEFRAME_OTA_ASSETS 1",
                  "#define GRACEFRAME_OTA_BOOTLOADER_VERIFIED 1", '#define GRACEFRAME_OTA_CA ""']
        header += [f"#define GRACEFRAME_OTA_{macro} blanks.{field}" for macro, field in (
            ("SEQUENCE", "sequence"), ("BASE", "base"), ("VERSION", "version"), ("PUBLIC_KEY", "key"),
            ("BOOTLOADER_SHA256", "bootloader"), ("BUILD_MARKER", "marker"))]
    header += [
        "#ifdef GRACEFRAME_OTA_DEFINE_ASSETS",
        "namespace graceframe::ota {",
        "struct EmbeddedAsset { const char* path; const uint8_t* data; size_t size; const char* contentType; };",
    ]
    for i, (_, _, payload) in enumerate(assets):
        header.append(f"static const uint8_t data{i}[] = {{")
        for offset in range(0, len(payload), 24):
            header.append("  " + ",".join(f"0x{value:02x}" for value in payload[offset:offset+24]) + ",")
        header.append("};")
    header.append("static const EmbeddedAsset builtAssets[] = {")
    for i, (name, mime, _) in enumerate(assets):
        header.append(f'  {{"{name}", data{i}, sizeof data{i}, "{mime}"}},')
    header += ["};", "}", "#endif"]
    (args.output / "ota_generated.h").write_text("\n".join(header) + "\n", encoding="ascii")
    (args.output / "build.json").write_text(json.dumps(build, sort_keys=True, indent=2) + "\n", encoding="ascii")
    print(f"{args.mode}: {len(assets)} embedded assets, {sum(len(row[2]) for row in assets):,} bytes.")


def manifest(sequence, payload):
    require(type(sequence) is int and 1 <= sequence <= 0xffffffff and 4096 <= len(payload) <= 0x300000,
            "Update sequence or size is out of range.")
    return CHANNEL + f"{sequence}\n{len(payload)}\n{sha256(payload)}\n".encode("ascii")


def sign(args):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    build = json.loads(args.build.read_bytes())
    mode = "staging" if args.staging else "release"
    marker = build.pop("marker")
    config_bytes = json.dumps(build, sort_keys=True, separators=(",", ":")).encode()
    require(build["mode"] == mode and marker == f"GRACEFRAME-OTA-{mode.upper()}:{sha256(config_bytes)};",
            "The build metadata does not match the selected signing channel.")
    check_table(args.partitions.read_bytes())
    payload = args.app.read_bytes()
    image_bytes(payload, app=True, standalone=True)
    require(payload.count(marker.encode("ascii")) == 1, "The app does not match the prepared release.")
    supervised_trial = getattr(args, "supervised_trial", False)
    require(not (args.staging and supervised_trial), "A supervised trial must use the signed production channel.")
    if not args.staging:
        require(args.acceptance, "Supply the acceptance record for the release.")
        accepted = json.loads(args.acceptance.read_bytes())
        if supervised_trial:
            approval = (accepted.get("supervised_trial") is True and accepted.get("physical_pass") is False
                        and accepted.get("commissioning") is not True)
        else:
            approval = (accepted.get("supervised_trial") is not True and
                        (accepted.get("physical_pass") is True or accepted.get("commissioning") is True))
        require(accepted.get("app_sha256") == sha256(payload) and accepted.get("sequence") == build["sequence"] and
                approval and bool(accepted.get("evidence")) and accepted.get("owner_approved") is True,
                "Physical acceptance or explicit supervised-trial approval and owner approval must be recorded for these exact bytes.")
    import getpass
    password = os.environ.get("GRACEFRAME_LOCAL_KEY_PASSWORD")
    if password is None:
        password = getpass.getpass("Signing key password (empty for an unencrypted key): ")
    private = serialization.load_pem_private_key(args.key.read_bytes(),
                                                 password=password.encode() if password else None)
    public = serialization.load_pem_public_key(build["public_key"].encode())
    require(isinstance(private, ec.EllipticCurvePrivateKey) and isinstance(public, ec.EllipticCurvePublicKey) and
            private.public_key().public_numbers() == public.public_numbers(), "Signing key does not match the frame.")
    body = manifest(build["sequence"], payload)
    signature = private.sign(body, ec.ECDSA(hashes.SHA256()))
    public.verify(signature, body, ec.ECDSA(hashes.SHA256()))
    args.output.mkdir(parents=True, exist_ok=False)
    (args.output / f"firmware-{build['sequence']}.bin").write_bytes(payload)
    (args.output / "manifest.sig").write_bytes(signature)
    (args.output / "manifest.txt").write_bytes(body)
    print("Signed and verified offline. Release files are local.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    compiler = commands.add_parser("prepare")
    compiler.add_argument("--mode", choices=("blank", "offline", "migration", "staging", "release"), default="offline")
    compiler.add_argument("--sequence", type=int, default=0)
    compiler.add_argument("--version", default=VERSION)
    compiler.add_argument("--base")
    for name in ("ca", "public-key", "bootloader-region", "output"):
        compiler.add_argument("--" + name, type=Path, required=name == "output")
    signer = commands.add_parser("sign")
    for name in ("build", "partitions", "app", "key", "output"):
        signer.add_argument("--" + name, type=Path, required=True)
    signer.add_argument("--acceptance", type=Path)
    signer.add_argument("--staging", action="store_true")
    signer.add_argument("--supervised-trial", action="store_true", help="require explicit unverified-trial acceptance instead of physical acceptance")
    args = parser.parse_args()
    try:
        (prepare if args.command == "prepare" else sign)(args)
    except (MigrationError, ValueError, OSError, KeyError) as error:
        parser.exit(1, f"GraceFrame release: {error}\n")


if __name__ == "__main__":
    main()

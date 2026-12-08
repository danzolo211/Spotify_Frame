"""Pack a private, self-contained PowerShell installer from a verified migration build."""
import argparse
import ast
from io import BytesIO
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile, ZIP_DEFLATED
import base64

from install import load_payload, verify_defaults
import migration_core as core

SOURCE = Path(__file__).resolve().parent
DEFAULT_KEYS = {"WIFI_SSID", "WIFI_PASS", "SP_CLIENT_ID", "SP_CLIENT_SECRET", "SP_REFRESH_TOKEN", "NOTES_TOPIC"}
FIRMWARE = ("migration-app.bin", "partitions.bin")


def defaults_record(header):
    quoted = re.findall(r'^\s*#\s*define\s+(\w+)\s+("(?:[^"\\\r\n]|\\.)*")', header, re.M)
    values = {key: ast.literal_eval(value).encode("utf-8") for key, value in quoted
              if key in DEFAULT_KEYS}
    core.require(values.keys() == DEFAULT_KEYS, "Expected all six fallback declarations in the local header.")
    core.require(all(values[key] for key in ("SP_CLIENT_ID", "SP_REFRESH_TOKEN", "NOTES_TOPIC")),
                 "The local defaults do not include the existing Spotify and remote-note fallbacks.")
    return [{"bytes": len(value), "sha256": core.sha256(value)}
            for value in values.values() if value]


def bundle_build(private, header):
    config = json.loads((private / "build-config/build.json").read_bytes())
    app, table = ((private / name).read_bytes() for name in FIRMWARE)
    region = (private / "bootloader-reference.bin").read_bytes()
    core.require(config["mode"] == "migration" and config["sequence"] > 0 and
                 len(region) == core.TABLE_OFFSET and config["bootloader"] == core.sha256(region),
                 "Expected the rollback-qualified private migration build configuration.")
    record = {
        "schema": 1, "version": config["version"], "sequence": config["sequence"],
        "marker": config["marker"], "bootloader_region_sha256": core.sha256(region),
        "bootloader_sha256": core.sha256(core.image_bytes(region, app=False)),
        "app_sha256": core.sha256(app), "table_sha256": core.sha256(table),
        "defaults": defaults_record(header.read_text(encoding="utf-8-sig")),
    }
    verify_defaults(app, record["defaults"])
    target = private / "installer.json"
    target.write_bytes(core.json_bytes(record))
    load_payload(private)
    return target


def runtime_zip(home):
    data = BytesIO()
    with ZipFile(data, "w", ZIP_DEFLATED) as stdlib:
        for source in (home / "Lib").rglob("*.py"):
            name = source.relative_to(home / "Lib")
            if not set(name.parts) & {"site-packages", "test", "tests", "ensurepip", "idlelib", "tkinter", "turtledemo"}:
                stdlib.write(source, name.as_posix())
    return data.getvalue()


def package(private, header, dependencies, destination):
    core.require(sys.version_info[:2] == (3, 13) and sys.platform == "win32",
                 "Package using the installed Windows Python 3.13 runtime.")
    project = SOURCE.parents[1]
    core.require(not private.resolve().is_relative_to(project) and
                 not destination.resolve().is_relative_to(project),
                 "Keep private firmware and the packaged installer outside the repository.")
    home = Path(sys.base_prefix)
    index = bundle_build(private, header)
    data = BytesIO()
    with ZipFile(data, "w", ZIP_DEFLATED) as bundle:
        for name in FIRMWARE:
            bundle.write(private / name, name)
        bundle.write(index, index.name)
        for name in ("install.py", "graceframe_migration.py", "migration_core.py"):
            bundle.write(SOURCE / name, name)
        for name in ("python.exe", "python3.dll", "python313.dll", "vcruntime140.dll",
                     "vcruntime140_1.dll", "LICENSE.txt"):
            bundle.write(home / name, name)
        for path in (home / "DLLs").iterdir():
            if path.suffix.lower() in {".dll", ".pyd"} and path.stem not in {"_tkinter", "tk86t", "tcl86t"}:
                bundle.write(path, "DLLs/" + path.name)
        bundle.writestr("python313._pth", "python313.zip\nDLLs\ndeps\n.\n")
        bundle.writestr("python313.zip", runtime_zip(home))
        for file in sorted(dependencies.rglob("*")):
            relative = file.relative_to(dependencies)
            if file.is_file() and "__pycache__" not in relative.parts and relative.parts[0] != "bin":
                bundle.write(file, "deps/" + relative.as_posix())
    payload = data.getvalue()
    template = (SOURCE / "Install-GraceFrame.ps1").read_text(encoding="utf-8")
    encoded = base64.encodebytes(payload).decode("ascii").rstrip()
    with destination.open("x", encoding="ascii", newline="\r\n") as output:
        output.write(template.replace("__ZIP_SHA256__", core.sha256(payload))
                     .replace("__ZIP_BASE64__", encoded))
    print(f"Private Windows installer created ({destination.stat().st_size:,} bytes).")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("private", "header", "dependencies", "output"):
        parser.add_argument("--" + field, type=Path, required=True)
    args = parser.parse_args()
    try:
        package(args.private, args.header, args.dependencies, args.output)
    except (core.MigrationError, OSError, ValueError, KeyError) as exc:
        parser.exit(1, f"Stopped: {exc}\n")


if __name__ == "__main__":
    main()

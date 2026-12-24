"""Backups, and the frame at the other end of the cable."""

from contextlib import contextmanager, redirect_stderr, redirect_stdout
from importlib.metadata import version
import io
import json
import os
from pathlib import Path
import re
import sys
import time
import zipfile

import migration_core as core

ESPTOOL_VERSION = "5.3.1"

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


def read_backup(path):
    entries = read_archive(path, {"manifest.json": 4096, "flash.bin": core.FLASH_BYTES})
    blob = entries["flash.bin"]
    identity = core.verify_backup(blob, json.loads(entries["manifest.json"]))
    return identity, blob


def save_backup(path, data, identity):
    save_archive(path, {"manifest.json": core.json_bytes(core.backup_metadata(data, identity)),
                        "flash.bin": data}, read_backup)


def quiet(function, *args, **kwargs):
    # Keep transport diagnostics and device bytes out of console and exception logs.
    with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
        try:
            return function(*args, **kwargs)
        except Exception:
            raise core.MigrationError("The connection to the frame was lost.") from None


class EspDevice:
    CHUNK = 0x80000

    def __init__(self, esp, commands, identity, can_reset):
        self.esp, self.commands, self.identity, self.can_reset = esp, commands, identity, can_reset
        self.write_started = False

    def assert_identity(self):
        core.require(bytes(quiet(self.esp.read_mac)).hex(":") == self.identity.mac, "A different board answered.")

    def read(self, offset, size):
        parts, began = [], time.monotonic()
        for at in range(offset, offset + size, self.CHUNK):
            parts.append(quiet(self.commands.read_flash, self.esp, at, min(self.CHUNK, offset + size - at), no_progress=True))
            done = at - offset + len(parts[-1])
            if size > self.CHUNK and sys.stdout.isatty():
                left = (time.monotonic() - began) / done * (size - done)
                print(f"\r    {done * 100 // size:3}%  about {left / 60:.0f} min left " if left > 90 else f"\r    {done * 100 // size:3}%  about {left:.0f} s left   ", end="", flush=True)
        if size > self.CHUNK and sys.stdout.isatty():
            print("\r" + " " * 40 + "\r", end="")
        return b"".join(parts)

    def digest(self, offset, size):
        return quiet(self.esp.flash_md5sum, offset, size)

    def write(self, offset, data):
        self.write_started = True
        quiet(self.commands.write_flash, self.esp, [(offset, bytes(data))], compress=True, flash_size="keep",
              flash_mode="keep", flash_freq="keep", no_progress=True)

    def restart(self):
        if self.can_reset:
            self.assert_identity()
            quiet(self.commands.reset_chip, self.esp, reset_mode="hard-reset")


def candidates():
    """USB serial ports that could be the frame: the chip's own first, then the usual bridge chips."""
    from serial.tools import list_ports
    ours, bridges = [], []
    for p in list_ports.comports():
        if p.vid == 0x303A:
            ours.append(p)
        elif p.vid in (0x1A86, 0x10C4, 0x0403):   # WCH, Silicon Labs, FTDI
            bridges.append(p)
    return ours or bridges


def describe(port):
    from serial.tools import list_ports
    for p in list_ports.comports():
        if p.device.upper() == port.upper() and p.vid:
            tail = re.sub(r"[^0-9A-Za-z&.:-]", "_", p.serial_number or p.location or p.device)
            return f"USB\\VID_{p.vid:04X}&PID_{p.pid:04X}\\{tail}".upper()
    return "USB\\VID_0000&PID_0000\\" + re.sub(r"[^0-9A-Za-z.:-]", "_", port).upper()


@contextmanager
def open_device(port, *, reset=True):
    core.require(version("esptool") == ESPTOOL_VERSION, f"This needs esptool {ESPTOOL_VERSION}.")
    from esptool import cmds
    socket = port.startswith("socket://")      # the emulator
    esp = quiet(cmds.detect_chip, port=port, connect_mode="default-reset" if reset and not socket else "no-reset", connect_attempts=3)
    with esp:
        core.require(esp.CHIP_NAME == "ESP32-S3", f"That is an {esp.CHIP_NAME}, not the frame's ESP32-S3.")
        core.require(not esp.secure_download_mode and not quiet(esp.get_secure_boot_enabled)
                     and not quiet(esp.get_flash_encryption_enabled), "This board's flash is locked.")
        mac = bytes(quiet(esp.read_mac)).hex(":")
        revision = 100 * quiet(esp.get_major_chip_version) + quiet(esp.get_minor_chip_version)
        stub = quiet(cmds.run_stub, esp)
        core.require(stub.IS_STUB, "The board would not start the flashing helper.")
        # esptool 5.3.1 otherwise reopens a disconnected port in the middle of a write.
        # A lost connection must end the operation and start again from the identity check.
        stub.WRITE_FLASH_ATTEMPTS = 1
        quiet(cmds.attach_flash, stub)
        core.require(quiet(cmds.detect_flash_size, stub) == "16MB", "The board does not have 16 MB of flash.")
        if not socket:
            quiet(stub.change_baud, 921600)
        device = EspDevice(stub, cmds, core.Identity(describe(port), mac, revision), not socket)
        yield device

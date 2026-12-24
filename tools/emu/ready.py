"""An installed frame without the wait: the installer's own steps, on a flash image in memory.

    ready.py FLASH PROJECT      (GRACEFRAME_HOME as for the installer)
"""
import hashlib
from pathlib import Path
import sys

flash, project = Path(sys.argv[1]), Path(sys.argv[2])
sys.path.insert(0, str(project / "tools/install"))
import blanks  # noqa: E402
import install  # noqa: E402
import migration_core as core  # noqa: E402


class Memory:
    identity = core.Identity(r"USB\VID_303A&PID_1001\BENCH", "02:00:00:00:00:01", 0)
    blob = bytearray(flash.read_bytes())

    def assert_identity(self):
        pass

    def read(self, at, size):
        return bytes(self.blob[at:at + size])

    def digest(self, at, size):
        return hashlib.md5(self.blob[at:at + size]).hexdigest()

    def write(self, at, data):
        self.blob[at:at + len(data)] = data


frame = Memory()
before = core.capture(frame)
record, app, _ = install.firmware()
region = core.sha256(before[:core.TABLE_OFFSET])
number = install.last_sequence() + 1
app, _ = blanks.fill(app, "migration", sequence=number, version=record["version"], base=install.UPDATES, key=install.owner_key(),
                     bootloader=region, private=install.private_values(install.find_secrets(None)))
core.migrate(frame, before, app, record["bootloader_image_sha256"], lambda: None)
flash.write_bytes(frame.blob)
install.NOTE.write_bytes(core.json_bytes({"sequence": number, "version": record["version"], "bootloader": region}))

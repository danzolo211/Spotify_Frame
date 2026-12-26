"""Offline signing policy and byte-for-byte manifest verification."""
import json
from pathlib import Path
import struct
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

import graceframe_release as release


def app_with_marker(marker):
    header = bytearray(24)
    header[:2] = b"\xe9\x01"
    struct.pack_into("<H", header, 12, 9)
    header[23] = 1
    payload = bytearray(4096)
    payload[:4] = b"\x32\x54\xcd\xab"
    payload[256:256+len(marker)] = marker.encode("ascii")
    checksum = 0xEF
    for byte in payload:
        checksum ^= byte
    body = header + struct.pack("<II", 0x3C000020, len(payload)) + payload
    body.extend(b"\0" * (15 - len(body) % 16))
    body.append(checksum)
    return body + bytes.fromhex(release.sha256(body))


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.args = SimpleNamespace(
            build=self.root/"build.json", partitions=self.root/"partition.bin",
            app=self.root/"app.bin", acceptance=self.root/"acceptance.json",
            key=self.root/"key.pem", output=self.root/"signed", staging=False,
        )
        self.args.key.write_bytes(self.key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption()))
        self.build = {"mode":"release", "sequence":73, "public_key":self.key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode("ascii")}
        self.app = self.prepare_fixture()

    def prepare_fixture(self):
        marker = "GRACEFRAME-OTA-" + self.build["mode"].upper() + ":" + release.sha256(
            json.dumps(self.build, sort_keys=True, separators=(",", ":")).encode()) + ";"
        app = app_with_marker(marker)
        self.args.build.write_text(json.dumps({**self.build, "marker":marker}), encoding="ascii")
        self.args.partitions.write_bytes(release.canonical_table())
        self.args.app.write_bytes(app)
        self.args.acceptance.write_text(json.dumps({"app_sha256":release.sha256(app),
            "sequence":self.build["sequence"], "physical_pass":True, "owner_approved":True,
            "evidence":"synthetic unit test only"}))
        return app

    @patch("getpass.getpass", return_value="")
    def test_sign_matches_payload_and_rejects_tampering(self, _password):
        release.sign(self.args)
        payload = (self.args.output/"firmware-73.bin").read_bytes()
        body = (self.args.output/"manifest.txt").read_bytes()
        sig = (self.args.output/"manifest.sig").read_bytes()
        self.assertEqual(payload, self.app)
        self.assertEqual(body, release.manifest(73, payload))
        self.key.public_key().verify(sig, body, ec.ECDSA(hashes.SHA256()))
        with self.assertRaises(InvalidSignature):
            self.key.public_key().verify(sig, body[:-2] + b"x\n", ec.ECDSA(hashes.SHA256()))
        wrong = ec.generate_private_key(ec.SECP256R1()).public_key()
        with self.assertRaises(InvalidSignature):
            wrong.verify(sig, body, ec.ECDSA(hashes.SHA256()))

    def test_no_output_without_acceptance(self):
        self.args.acceptance.write_text('{"physical_pass": false}')
        with self.assertRaises(release.MigrationError):
            release.sign(self.args)
        self.assertFalse(self.args.output.exists())

    @patch("getpass.getpass", return_value="")
    def test_the_first_evening_says_what_it_is(self, _password):
        record = json.loads(self.args.acceptance.read_bytes())
        self.args.acceptance.write_text(json.dumps({**record, "physical_pass": False}))
        with self.assertRaises(release.MigrationError):
            release.sign(self.args)
        self.args.acceptance.write_text(json.dumps({**record, "physical_pass": False, "commissioning": True}))
        release.sign(self.args)

    @patch("getpass.getpass", return_value="")
    def test_supervised_trial_requires_explicit_mode_and_unverified_record(self, _password):
        record = json.loads(self.args.acceptance.read_bytes())
        trial = {**record, "physical_pass": False, "supervised_trial": True}
        self.args.acceptance.write_text(json.dumps(trial))
        with self.assertRaises(release.MigrationError):
            release.sign(self.args)
        self.args.supervised_trial = True
        for changed in ({"owner_approved": False}, {"physical_pass": True}, {"commissioning": True},
                        {"sequence": 74}, {"supervised_trial": False}, {"app_sha256": "bad"}):
            self.args.acceptance.write_text(json.dumps({**trial, **changed}))
            with self.assertRaises(release.MigrationError):
                release.sign(self.args)
            self.assertFalse(self.args.output.exists())
        self.args.acceptance.write_text(json.dumps(trial))
        release.sign(self.args)
        self.assertEqual((self.args.output/"firmware-73.bin").read_bytes(), self.app)

    def test_modified_image_rejected(self):
        self.args.app.write_bytes(self.app[:-1] + b"x")
        with self.assertRaises(release.MigrationError):
            release.sign(self.args)
        self.assertFalse(self.args.output.exists())

    def test_migration_build_cannot_be_signed(self):
        self.build["mode"] = "migration"
        self.prepare_fixture()
        with self.assertRaises(release.MigrationError):
            release.sign(self.args)
        self.assertFalse(self.args.output.exists())

    def test_production_cannot_use_staging_override(self):
        self.args.staging = True
        with self.assertRaises(release.MigrationError):
            release.sign(self.args)
        self.assertFalse(self.args.output.exists())


if __name__ == "__main__":
    unittest.main()

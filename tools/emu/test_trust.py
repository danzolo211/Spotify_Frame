"""Create temporary local TLS and OTA signing trust for emulator images."""

from argparse import Namespace
from datetime import datetime, timezone
import os
import sys

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from ipaddress import ip_address

from fixtures import FLASH_NAME, PUBLIC, ROOT, WORK

TLS_PORT = 18443
GATEWAY = "10.0.2.1"
TRUST = WORK / "trust"
STAGING = WORK / "staging"
sys.path.insert(0, str(ROOT / "tools/release"))
import graceframe_release as release


def private_pem(key):
    return key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                             serialization.NoEncryption())


def prepare():
    os.umask(0o077)
    TRUST.mkdir(exist_ok=False)
    flash = (PUBLIC / FLASH_NAME).read_bytes()
    bootloader = TRUST / "bootloader-region.bin"
    bootloader.write_bytes(flash[:release.TABLE_OFFSET])
    ca_key = ec.generate_private_key(ec.SECP256R1())
    server_key = ec.generate_private_key(ec.SECP256R1())
    signing_key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "GraceFrame emulator test CA")])
    common = (x509.CertificateBuilder()
              .issuer_name(name)
              .not_valid_before(datetime(2020, 1, 1, tzinfo=timezone.utc))
              .not_valid_after(datetime(2040, 1, 1, tzinfo=timezone.utc)))
    ca = (common.subject_name(name).public_key(ca_key.public_key())
          .serial_number(x509.random_serial_number())
          .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
          .sign(ca_key, hashes.SHA256()))
    leaf = (common.subject_name(x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, GATEWAY)]))
            .public_key(server_key.public_key()).serial_number(x509.random_serial_number())
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip_address(GATEWAY))]),
                           critical=False).sign(ca_key, hashes.SHA256()))
    ca_path = TRUST / "ca.pem"
    public_path = TRUST / "signing-public.pem"
    ca_path.write_bytes(ca.public_bytes(serialization.Encoding.PEM))
    (TRUST / "server.pem").write_bytes(leaf.public_bytes(serialization.Encoding.PEM))
    (TRUST / "server-key.pem").write_bytes(private_pem(server_key))
    (TRUST / "signing-key.pem").write_bytes(private_pem(signing_key))
    public_path.write_bytes(signing_key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
    for sequence in (1, 2, 3):
        release.prepare(Namespace(mode="staging", sequence=sequence,
                                  version=f"2.0.0-emu{sequence}", base=f"https://{GATEWAY}:{TLS_PORT}/",
                                  ca=ca_path, public_key=public_path, bootloader_region=bootloader,
                                  output=STAGING / str(sequence)))


if __name__ == "__main__":
    prepare()

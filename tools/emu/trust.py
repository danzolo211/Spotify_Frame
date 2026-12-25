"""A pretend certificate authority for the bench, and firmware that believes it.

    trust.py FIRMWARE_FOLDER OUTPUT_FOLDER NAME...

The frame trusts the public list of authorities built into it. One entry of that list,
ISRG Root X2, gets the bench's own key in a copy of the firmware file. Every instruction stays the same,
and the frame still checks certificates and names the way it will on the wall.
"""
import datetime
import json
from pathlib import Path
import sys

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization as s
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.name import _ASN1Type
from cryptography.x509.oid import NameOID

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "install"))
import blanks  # noqa: E402
import migration_core as core  # noqa: E402

source, out, names = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:]
out.mkdir(parents=True, exist_ok=True)
text = _ASN1Type.PrintableString
root = x509.Name([x509.NameAttribute(NameOID.COUNTRY_NAME, "US"),
                  x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Internet Security Research Group", text),
                  x509.NameAttribute(NameOID.COMMON_NAME, "ISRG Root X2", text)])
start, end = datetime.datetime(2025, 1, 1), datetime.datetime(2040, 1, 1)


def certificate(subject, key, signer, extensions):
    b = x509.CertificateBuilder().subject_name(subject).issuer_name(root).public_key(key.public_key())
    b = b.serial_number(x509.random_serial_number()).not_valid_before(start).not_valid_after(end)
    ca = subject == root
    extensions = [*extensions, (x509.SubjectKeyIdentifier.from_public_key(key.public_key()), False),
                  (x509.AuthorityKeyIdentifier.from_issuer_public_key(signer.public_key()), False),
                  (x509.KeyUsage(not ca, False, False, False, False, ca, ca, False, False), True)]
    for e, critical in extensions:
        b = b.add_extension(e, critical)
    return b.sign(signer, hashes.SHA256())


authority = ec.generate_private_key(ec.SECP384R1())
server = ec.generate_private_key(ec.SECP256R1())
leaf = certificate(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "bench")]), server, authority,
                   [(x509.SubjectAlternativeName([x509.DNSName(n) for n in names]), False),
                    (x509.BasicConstraints(False, None), True)])
# The root goes along too. Without it OpenSSL adds the real one from this computer's store.
own = certificate(root, authority, authority, [(x509.BasicConstraints(True, None), True)])
(out / "server.pem").write_bytes(leaf.public_bytes(s.Encoding.PEM) + own.public_bytes(s.Encoding.PEM))
# Right in every way but one: it was not the authority who signed it.
liar = ec.generate_private_key(ec.SECP384R1())
forged = certificate(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "impostor")]), server, liar,
                     [(x509.SubjectAlternativeName([x509.DNSName(n) for n in names]), False), (x509.BasicConstraints(False, None), True)])
fake = certificate(root, liar, liar, [(x509.BasicConstraints(True, None), True)])
(out / "impostor.pem").write_bytes(forged.public_bytes(s.Encoding.PEM) + fake.public_bytes(s.Encoding.PEM))
(out / "server-key.pem").write_bytes(server.private_bytes(s.Encoding.PEM, s.PrivateFormat.PKCS8, s.NoEncryption()))

app = (source / "graceframe.bin").read_bytes()
name = root.public_bytes()
key = authority.public_key().public_bytes(s.Encoding.DER, s.PublicFormat.SubjectPublicKeyInfo)
core.require(app.count(name) == 1, "The firmware does not list that authority once.")
at = app.index(name) + len(name)
core.require(app[at:at + 23] == key[:23], "The list is not laid out as expected.")
app = blanks.seal(app[:at] + key + app[at + len(key):])
record = json.loads((source / "graceframe.json").read_bytes())
record["app_sha256"] = core.sha256(app)
(out / "graceframe.bin").write_bytes(app)
(out / "bootloader.bin").write_bytes((source / "bootloader.bin").read_bytes())
(out / "graceframe.json").write_bytes(core.json_bytes(record))

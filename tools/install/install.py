"""Install Grace Frame over USB, walk through the first checks, and publish later updates.

Normally started by Install.ps1 in the top folder, which provides Python and esptool.

    prepare   at home, with internet: fill in the private values and check everything
    check     look at a connected frame and back it up, write nothing
    install   back up, install, verify, restart (runs prepare first)
    tour      the first evening's checks, one question at a time, over Wi-Fi
    undo      return to the program that was there before
    restore   put back every byte from a backup, settings included
    release   sign this firmware as an update for the air
"""
import argparse
import ast
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time

import blanks
import device as usb
import migration_core as core

ROOT = Path(__file__).resolve().parents[2]
FIRMWARE = ROOT / "firmware"
HOME = Path(os.environ.get("GRACEFRAME_HOME") or
            Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local/share") / "GraceFrame")
KEYS, BACKUPS, NOTE = HOME / "Maintenance", HOME / "Recovery", HOME / "installed.json"
UPDATES = "https://danzolo211.github.io/Spotify_Frame/ota/"
WORDS = {"WIFI_SSID": "Wi-Fi name", "WIFI_PASS": "Wi-Fi password", "SP_CLIENT_ID": "Spotify app ID",
         "SP_CLIENT_SECRET": "Spotify app secret", "SP_REFRESH_TOKEN": "Spotify sign-in"}


def ok(text):
    print("  \u2713 " + text, flush=True)


def note(text):
    print("    " + text, flush=True)


def ask(question):
    print()
    return input(question + " ").strip()


def yes(question):
    while True:
        answer = ask(question + " (y/n)").lower()
        if answer[:1] in ("y", "n"):
            return answer[0] == "y"


# ------------------------------------------------------------- this computer

def powershell(script, **values):
    """Windows keeps the signing password for this account only. Values travel in the
    environment, where a list of running programs does not show them."""
    done = subprocess.run(["powershell.exe" if os.name == "nt" else "pwsh", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'; " + script],
                          env={**os.environ, **values}, capture_output=True, text=True, timeout=60)
    core.require(done.returncode == 0, "Windows would not open or store the signing password for this account.")
    return done.stdout.strip()


def password():
    return powershell("[Net.NetworkCredential]::new('', ((Get-Content -Raw -LiteralPath $env:GF_FILE).Trim() | ConvertTo-SecureString)).Password",
                      GF_FILE=str(KEYS / "signing-password.dpapi"))


def owner_key():
    """The key that signs updates. The one from the 2.0 work is used if it is here."""
    from cryptography.hazmat.primitives import serialization as s
    from cryptography.hazmat.primitives.asymmetric import ec
    path = KEYS / "signing-key.pem"
    if not path.exists():
        core.require(not (KEYS / "signing-password.dpapi").exists(), f"There is a signing password in {KEYS} but no signing-key.pem. Put it back, or move the password file away to start over.")
        KEYS.mkdir(parents=True, exist_ok=True)
        word = secrets.token_urlsafe(32)
        powershell("ConvertTo-SecureString $env:GF_WORD -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $env:GF_FILE",
                   GF_WORD=word, GF_FILE=str(KEYS / "signing-password.dpapi"))
        core.require(password() == word, "The new signing password could not be read back.")
        with path.open("xb") as out:
            out.write(ec.generate_private_key(ec.SECP256R1()).private_bytes(
                s.Encoding.PEM, s.PrivateFormat.PKCS8, s.BestAvailableEncryption(word.encode())))
        ok(f"Made a new key for signing updates, in {KEYS}")
    key = s.load_pem_private_key(path.read_bytes(), password().encode())
    core.require(isinstance(key, ec.EllipticCurvePrivateKey) and isinstance(key.curve, ec.SECP256R1), "The signing key is not a P-256 key.")
    return key.public_key().public_bytes(s.Encoding.PEM, s.PublicFormat.SubjectPublicKeyInfo).decode("ascii")


def find_secrets(given):
    if given:
        core.require(Path(given).is_file(), f"There is no file at {given}.")
        return Path(given)
    near = [ROOT / "Spotify_Frame/secrets.h", ROOT / "GraceFrame/secrets.h", HOME / "secrets.h",
            *ROOT.parent.glob("*/secrets.h"), *ROOT.parent.glob("*/Spotify_Frame/secrets.h")]
    found = [p for p in near if p.is_file()]
    return max(found, key=lambda p: p.stat().st_mtime) if found else None


def private_values(path):
    """Read the #define lines of secrets.h. Nothing from it is ever printed."""
    text = path.read_text(encoding="utf-8-sig")
    pairs = re.findall(r'^\s*#\s*define\s+(\w+)\s+("(?:[^"\\\r\n]|\\.)*")', text, re.M)
    return {k: ast.literal_eval(v) for k, v in pairs if k in blanks.PRIVATE and ast.literal_eval(v)}


def firmware():
    record = json.loads((FIRMWARE / "graceframe.json").read_bytes())
    app = usb.bounded_file(FIRMWARE / record["app"], core.SLOT_BYTES)
    boot = usb.bounded_file(FIRMWARE / record["bootloader"], core.TABLE_OFFSET)
    core.require(core.sha256(app) == record["app_sha256"] and core.sha256(boot) == record["bootloader_sha256"],
                 "The firmware files are damaged. Download the project again.")
    core.image_bytes(app, app=True, standalone=True)
    return record, app, boot.ljust(core.TABLE_OFFSET, b"\xff")


def last_sequence():
    """Every install and every release gets the next number, so newer is always newer."""
    past = [1]
    if NOTE.exists():
        past.append(json.loads(NOTE.read_bytes())["sequence"])
    published = ROOT / "ota/manifest.txt"
    if published.exists():
        past.append(int(published.read_text().split("\n")[1]))
    return max(past)


def prepare(args):
    print("\nChecking this computer")
    record, app, boot = firmware()
    ok(f"Grace Frame {record['version']} is complete and undamaged")
    path = find_secrets(args.secrets)
    private = private_values(path) if path else {}
    if private:
        missing = [WORDS[k] for k in ("SP_CLIENT_ID", "SP_REFRESH_TOKEN") if k not in private]
        ok(f"Your private settings: {path}")
        if missing:
            note("It has no " + " or ".join(missing) + ". Fine if the frame already plays your music, because the frame keeps its own copy.")
    else:
        note("No secrets.h found. That is fine only if the frame already runs version 2. Otherwise add  -Secrets PATH")
    key = owner_key()
    ok("The key that signs updates opens")
    trial, _ = blanks.fill(app, "migration", sequence=last_sequence() + 1, version=record["version"], base=UPDATES, key=key,
                           bootloader="0" * 64, private=private)
    core.require(blanks.read(trial)["key"] == key, "Filling in the firmware did not work.")
    ok("Your settings fit the firmware, and the finished file checks out")
    import esptool  # noqa: F401  (everything the cable needs is on this computer now)
    ok("The USB tools work, and no internet is needed from here on")
    return record, app, boot, private, key


# ----------------------------------------------------------------- the frame

def choose_port(given):
    if given:
        return given
    while True:
        found = usb.candidates()
        # COM3 belongs to something else on the owner's laptop, so it is never picked alone.
        if len(found) == 1 and found[0].device.upper() != "COM3":
            return found[0].device
        if not found:
            print("\nI can't see the frame. Connect it to this computer with a USB cable that carries data.\n"
                  "Many charging cables don't. If it is connected, close the Arduino IDE and any serial monitor.")
            ask("Press Enter to look again.")
            continue
        print("\nMore than one device could be the frame:")
        for i, p in enumerate(found, 1):
            print(f"  {i}. {p.device}  {p.description}")
        pick = ask("Type its number, or unplug the others and press Enter.")
        if pick.isdigit() and 0 < int(pick) <= len(found):
            return found[int(pick) - 1].device


def connect(args):
    """Find the frame and start its flashing helper, with the button way as the second try."""
    port = choose_port(args.port)
    try:
        opened = usb.open_device(port, reset=not args.by_hand)
        return opened, opened.__enter__()
    except core.MigrationError as error:
        if "lost" not in str(error):
            raise
    print(f"\nThe frame on {port} did not answer. Hold its BOOT button, tap RESET, then let go of BOOT.")
    ask("Press Enter when that's done.")
    opened = usb.open_device(choose_port(args.port), reset=False)
    return opened, opened.__enter__()


def inspect(snapshot, identity, record, private):
    """Is this the right board, and what is on it? Raises before anything is written."""
    slot = core.snapshot_slot(snapshot, identity)
    at = core.SLOT_OFFSETS[slot]
    old = core.image_bytes(snapshot[at:at + core.SLOT_BYTES], app=True, revision=identity.revision)
    core.require(all(word in old for word in (b"GraceFrame", b"graceframe\0", b"accounts.spotify.com")),
                 "This ESP32 is not running Grace Frame. Is it the right board? Nothing was changed.")
    store = snapshot[0x610000:0xFF0000]
    core.require(b"littlefs" in store[:2 * core.SECTOR] and b"verses.jsonl" in store,
                 "The frame's own storage has no verses in it. See \"If the storage is empty\" in INSTALL.md. Nothing was changed.")
    has_private = b"gf_fallback" in snapshot[0x9000:0xE000]
    filled = blanks.read(old) if blanks.MAGIC in old else None
    ok("It is the frame, running " + (f"version {filled['version']}" if filled else "version 2.0" if b"GRACEFRAME-OTA-" in old else "the earlier version"))
    if not filled and not has_private:
        core.require(private, "The frame's Spotify sign-in may exist only inside its present program, and there is no secrets.h to carry it over. Add  -Secrets PATH")
        strange = [WORDS[k] for k, v in private.items() if v.encode() + b"\0" not in old]
        if strange:
            print("\nThese differ between secrets.h and what the frame was built with: " + ", ".join(strange) + ".\n"
                  "Settings saved on the frame itself still win over both.")
            core.require(yes("Use the ones in secrets.h?"), "Stopped before writing anything.")
        else:
            ok("Your private settings are the ones it was built with")
    region = snapshot[:core.TABLE_OFFSET]
    current = core.sha256(core.image_bytes(region, app=False)) == record["bootloader_image_sha256"]
    if current:
        ok("Its startup code can undo a bad update by itself")
    return current


def backup_path(mac):
    BACKUPS.mkdir(parents=True, exist_ok=True)
    return BACKUPS / f"GraceFrame-{time.strftime('%Y%m%d-%H%M%S')}-{mac.replace(':', '')[-6:]}.zip"


def install(args, only_look=False):
    record, app, boot, private, key = prepare(args)
    print("\nLooking at the frame")
    opened, frame = connect(args)
    problem = (None, None, None)
    try:
        ok(f"ESP32-S3 with 16 MB, {frame.identity.mac}")
        note("Copying everything on it to this computer first. This is the slow part: usually 3 to 8 minutes.")
        snapshot = core.capture(frame)
        path = backup_path(frame.identity.mac)
        usb.save_backup(path, snapshot, frame.identity)
        ok(f"Backed up and compared: {path}")
        can_undo = inspect(snapshot, frame.identity, record, private)
        if only_look:
            print("\nThe frame is ready for installation. Nothing was changed.")
            frame.restart()
            return 0
        new_boot = None
        if not can_undo:
            print("\nThe frame's startup code is from another version, and may not be able to undo a bad wireless update.\n"
                  "I can replace it. The backup holds the old one. Without it, everything works except updating over Wi-Fi.")
            if yes("Replace the startup code?"):
                new_boot = boot
        region = new_boot or snapshot[:core.TABLE_OFFSET]
        sequence = last_sequence() + 1
        ready, build = blanks.fill(app, "migration", sequence=sequence, version=record["version"], base=UPDATES, key=key,
                                   bootloader=core.sha256(region) if can_undo or new_boot else "", private=private)

        def confirm():
            print("\nThe new program goes beside the old one. Wi-Fi, Spotify, verses and favourites are not touched.")
            core.require(ask("Type INSTALL to go ahead.").upper() == "INSTALL", "Stopped before writing anything.")
            print("\nInstalling. Leave the cable in for about a minute.", flush=True)
        core.migrate(frame, snapshot, ready, None, confirm, new_boot)
        ok("Installed, and every byte of the frame's flash is as planned")
        NOTE.parent.mkdir(parents=True, exist_ok=True)
        NOTE.write_bytes(core.json_bytes({"sequence": sequence, "version": record["version"], "bootloader": build["bootloader"],
                                          "mac": frame.identity.mac, "backup": str(path), "at": time.strftime("%Y-%m-%d %H:%M")}))
        frame.restart()
    except BaseException as error:
        problem = (type(error), error, error.__traceback__)
        if not frame.write_started:
            try:
                frame.restart()
            except Exception:  # it was not changed, and unplugging it does the same
                pass
        else:
            print("\nThe frame was being written to. Run the same command again. If that stops early, put everything back with:  .\\Install.ps1 -Restore", file=sys.stderr)
        raise
    finally:
        try:
            opened.__exit__(*problem)
        except core.MigrationError:
            pass
    ok("Restarted" if frame.can_reset else "Restart the frame now")
    print("\nThe two birds appear first, then a verse. If the glass stays as it was for two minutes, unplug the frame and plug it in again.")
    status = wait_for(args.address, frame.identity.mac, sequence)
    if not status:
        print("\nI can't reach the frame from this computer. That's normal if they are not on the same Wi-Fi.\n"
              "Look at the glass. A verse means it is running. \"Let's get connected\" means it needs this home's Wi-Fi.\n"
              "Once both are on the same Wi-Fi, run:  .\\Install.ps1 -Tour")
        return 0
    report(status)
    if yes("Go through the first checks together now?"):
        return tour(args)
    print("\nLater:  .\\Install.ps1 -Tour")
    return 0


def go_back(args, everything):
    paths = sorted(BACKUPS.glob("*.zip"), key=lambda p: p.stat().st_mtime)
    path = Path(args.backup) if args.backup else paths[-1] if paths else None
    if not args.backup and not everything and NOTE.exists():
        path = Path(json.loads(NOTE.read_bytes()).get("backup") or path)
    core.require(path and path.is_file(), f"There is no backup in {BACKUPS}. Add  -Backup PATH")
    print(f"\nUsing the backup {path}")
    identity, snapshot = usb.read_backup(path)
    opened, frame = connect(args)
    with_error = (None, None, None)
    try:
        if frame.identity.mac != identity.mac:
            core.require(everything, "That backup belongs to a different board.")
            print("\nThis is a different board from the one in the backup.")
            core.require(yes("Is it a new board, taking the old one's place?"), "Stopped before writing anything.")
        if everything:
            def confirm():
                print("This makes every byte the way it was in the backup, settings included.")
                core.require(ask("Type RESTORE to go ahead.").upper() == "RESTORE", "Stopped before writing anything.")
            core.restore(frame, snapshot, confirm)
            ok("Every byte matches the backup")
        else:
            def confirm():
                core.require(ask("Type UNDO to return to the earlier program. Settings stay.").upper() == "UNDO", "Stopped before writing anything.")
            changed = core.rollback(frame, snapshot, confirm)
            ok("The earlier program starts from now on" if changed else "The earlier program was already the one that starts")
        frame.restart()
    except BaseException as error:
        with_error = (type(error), error, error.__traceback__)
        raise
    finally:
        try:
            opened.__exit__(*with_error)
        except core.MigrationError:
            pass
    return 0


# --------------------------------------------------------------- over Wi-Fi

def call(address, path, body=None):
    link = http.client.HTTPConnection(address, timeout=6)
    try:
        link.request("POST" if body is not None else "GET", path, json.dumps(body) if body is not None else None,
                     {"Content-Type": "application/json"} if body is not None else {})
        reply = link.getresponse()
        data = reply.read(65536)
        return reply.status, json.loads(data) if data[:1] in (b"{", b"[") else {}
    except (OSError, http.client.HTTPException, ValueError):
        return 0, {}
    finally:
        link.close()


def wait_for(address, mac=None, sequence=None, seconds=100):
    """The frame's own report, once it has drawn its first verse."""
    who = hashlib.sha256(bytes.fromhex(mac.replace(":", ""))).hexdigest()[:32] if mac else None
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        status, told = call(address, "/api/install-check")
        if status == 200 and who in (None, told.get("identity")) and sequence in (None, told.get("sequence")) and told.get("refreshes", 0) >= 3:
            return told
        time.sleep(1)
    return None


def report(told):
    ok(f"Running version {told['version']} on this Wi-Fi, with {told['verses']} saved verses and {told['backgrounds']} scenes")
    if not told["defaults_ready"]:
        note("It could not save your private settings. Restart it, then run -Tour.")
    ok("Ready for updates over Wi-Fi") if told["wireless_ready"] else note("Updates over Wi-Fi are off. Everything else works.")


def tour(args):
    """The checks that only eyes can make. Each experiment stays off unless it looked right."""
    at = args.address
    told = wait_for(at, seconds=20)
    core.require(told, f"I can't reach the frame at {at}. Put this computer on the same Wi-Fi, or add  -Address  with the number shown in your router.")
    report(told)
    results = {"version": told["version"], "sequence": told["sequence"], "at": time.strftime("%Y-%m-%d %H:%M"), "checks": {}}
    checks = results["checks"]

    def trial(what):
        for _ in range(45):
            if call(at, "/api/stage/test", {"what": what})[0] == 200:
                return True
            time.sleep(1)
        note("The frame was busy, so this check was skipped.")
        return False

    def settle():
        time.sleep(3)
        for _ in range(60):
            if not call(at, "/api/stage")[1].get("playing"):
                return
            time.sleep(1)

    print("\nLook at the glass for these. They take about ten minutes.")
    if trial("chart"):
        settle()
        checks["picture"] = yes("1. A test card is up. Are the fine lines separate, the black even, and all four edges visible?")
    if trial("grey"):
        settle()
        checks["grey"] = yes("2. It flashed and drew the card again in four tones. Do you see two clear, even greys between white and black?")
        call(at, "/api/stage", {"grey": checks["grey"]})
        note("Four-tone photographs are " + ("on." if checks["grey"] else "off. Photographs use fine dots instead, which always works."))
    if trial("motion"):
        settle()
        checks["motion"] = yes("3. Two birds just moved, a step at a time. Was it calm, without heavy flashing, and is the last picture clean?")
        call(at, "/api/stage", {"motion": checks["motion"]})
        note("Moving stories are " + ("on." if checks["motion"] else "off. Every story arrives as its finished picture instead."))
    def code(who):
        for _ in range(45):
            if call(at, "/api/pair", {"who": who})[0] == 200:
                return
            time.sleep(1)
        note(f"The frame did not answer. Open http://{at}, choose Moments, and ask for the code there.")
    code("him")
    print("\n4. Your phone. The code on the glass is yours, for three minutes. Scan it with your camera, open the page,\n"
          "   and add it to your home screen. Send something small.")
    checks["story"] = yes("   Did it appear on the glass, and does your phone say it was shown?")
    ask("   Press Enter when their phone is ready.")
    code("her")
    print("\n5. Their phone. The code on the glass is theirs now. Scan, open, add to the home screen, open it from there.")
    checks["her_phone"] = yes("   Is the picture you sent in their app?")
    checks["push"] = yes("   With notifications turned on in their app, does the next thing you send make their phone buzz?")
    print("\n6. Play a song on Spotify.")
    checks["spotify"] = yes("   Does the frame show it, keep time, and return to a verse after you stop?")
    print("\n7. Unplug the frame, wait five seconds, and plug it in where it will live.")
    ask("   Press Enter once it has power.")
    back = wait_for(at, seconds=120)
    checks["power"] = bool(back)
    ok("It came back by itself") if back else note("I couldn't reach it. Look at the glass: a verse means it is fine.")
    update = call(at, "/api/update")[1]
    checks["updates"] = bool(update.get("configured"))
    path = HOME / f"tour-{time.strftime('%Y%m%d-%H%M%S')}.json"
    path.write_bytes(core.json_bytes(results))
    essential = ("picture", "story", "her_phone", "spotify", "power")
    bad = [k for k in essential if not checks.get(k)]
    print("\n" + ("Everything that matters works. It's ready to give." if not bad else
                  "Still open: " + ", ".join(bad) + ". See \"If something isn't right\" in INSTALL.md."))
    print(f"Saved: {path}")
    return 0 if not bad else 2


# ------------------------------------------------------------------- updates

def release(args):
    """Sign the shipped firmware, without anything private in it, as the next update."""
    sys.path.insert(0, str(ROOT / "tools/release"))
    import graceframe_release as tool
    from types import SimpleNamespace
    record, app, _ = firmware()
    core.require(NOTE.exists(), "Updates are signed for the frame this computer installed, and this computer has not installed one.")
    here = json.loads(NOTE.read_bytes())
    core.require(here.get("bootloader"), "That frame was installed without wireless updates. Install over USB again to turn them on.")
    sequence = last_sequence() + 1
    ready, build = blanks.fill(app, "release", sequence=sequence, version=record["version"], base=UPDATES, key=owner_key(),
                               bootloader=here["bootloader"])
    path = find_secrets(args.secrets)
    for name, value in (private_values(path) if path else {}).items():
        core.require(len(value) < 6 or value.encode() not in ready, f"The update would contain your {WORDS[name]}. Stopped.")
    print(f"\nThis makes update number {sequence}: Grace Frame {record['version']}.")
    seen = yes("Have you seen this exact version work on a real frame?")
    agreed = seen and yes("Should the frame on the wall be offered it?")
    core.require(seen and agreed, "Stopped. Nothing was made.")
    work = HOME / f"release-{sequence}"
    work.mkdir(parents=True)
    (work / "build.json").write_bytes(core.json_bytes(build))
    (work / "app.bin").write_bytes(ready)
    (work / "partitions.bin").write_bytes(core.canonical_table())
    (work / "acceptance.json").write_bytes(core.json_bytes({"app_sha256": core.sha256(ready), "sequence": sequence, "physical_pass": True,
                                                            "owner_approved": True, "evidence": "Confirmed by the owner " + time.strftime("%Y-%m-%d %H:%M")}))
    os.environ["GRACEFRAME_LOCAL_KEY_PASSWORD"] = password()
    try:
        tool.sign(SimpleNamespace(build=work / "build.json", partitions=work / "partitions.bin", app=work / "app.bin", staging=False,
                                  acceptance=work / "acceptance.json", key=KEYS / "signing-key.pem", output=work / "signed"))
    finally:
        del os.environ["GRACEFRAME_LOCAL_KEY_PASSWORD"]
    out = ROOT / "ota"
    out.mkdir(exist_ok=True)
    for old in out.glob("firmware-*.bin"):
        old.unlink()
    for file in (f"firmware-{sequence}.bin", "manifest.sig", "manifest.txt"):
        (out / file).write_bytes((work / "signed" / file).read_bytes())
    ok(f"Signed. The three files are in {out}")
    print("\nNothing has been published. To offer it to the frame:\n"
          f"  git add -f ota\n  git commit -m \"Offer update {sequence}\"\n  git push origin HEAD:main")
    return 0


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("action", nargs="?", default="install", choices=("prepare", "check", "install", "tour", "undo", "restore", "release"))
    p.add_argument("--port", help="the frame's serial port, such as COM6")
    p.add_argument("--secrets", help="path of secrets.h")
    p.add_argument("--backup", help="a backup file to go back to")
    p.add_argument("--address", default="graceframe.local", help="the frame's address on the Wi-Fi")
    p.add_argument("--by-hand", action="store_true", help="the frame is already in download mode")
    args = p.parse_args(argv)
    try:
        if args.action == "prepare":
            prepare(args)
            print("\nReady. At the frame, run:  .\\Install.ps1")
            return 0
        return {"check": lambda: install(args, True), "install": lambda: install(args), "tour": lambda: tour(args),
                "undo": lambda: go_back(args, False), "restore": lambda: go_back(args, True), "release": lambda: release(args)}[args.action]()
    except core.MigrationError as error:
        print(f"\nStopped. {error}", file=sys.stderr)
    except (KeyboardInterrupt, EOFError):
        print("\nStopped.", file=sys.stderr)
    except (OSError, ValueError, KeyError) as error:
        print(f"\nStopped. {type(error).__name__}: {error}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())

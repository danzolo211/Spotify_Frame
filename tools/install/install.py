"""Install Grace Frame over USB, walk through the first checks, and publish later updates.

Normally started by Install.ps1 in the top folder, which provides Python and esptool.

    prepare   at home, with internet: fill in the private values, check everything, and
              put a signed update online for the first checks to install over the air
    check     look at a connected frame and back it up, write nothing
    install   back up, install, verify, restart (runs prepare first)
    tour      the first evening's checks, one question at a time, over Wi-Fi
    undo      return to the program that was there before
    restore   put back every byte from a backup, settings included
    release   sign this physically verified firmware and put it online
    trialrelease   sign an explicitly unverified update while supervising the real frame
    keybackup, keyrestore   a copy of the signing key, for a password manager
"""
import argparse
import ast
from concurrent.futures import ThreadPoolExecutor
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

import blanks
import device as usb
import migration_core as core

ROOT = Path(__file__).resolve().parents[2]
FIRMWARE = ROOT / "firmware"
HOME = Path(os.environ.get("GRACEFRAME_HOME") or
            Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local/share") / "GraceFrame")
KEYS, BACKUPS, NOTE, PLAN = HOME / "Maintenance", HOME / "Recovery", HOME / "installed.json", HOME / "prepared.json"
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


def remembered(path):
    return json.loads(path.read_bytes()) if path.exists() else {}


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
    before = remembered(PLAN).get("secrets")
    if before and Path(before).is_file():
        return Path(before)
    me, cloud = Path.home(), os.environ.get("OneDrive")
    places = [ROOT, HOME, ROOT.parent, *(base / name for base in (me, *([Path(cloud)] if cloud else [])) for name in
              ("Desktop", "Documents", "Documents/Arduino", "Downloads"))]
    found = {}
    for place in places:
        for shape in ("secrets.h", "*/secrets.h", "*/*/secrets.h"):
            try:
                for p in place.glob(shape):
                    if p.is_file() and private_values(p):    # another project's secrets.h has none of ours
                        found[p.resolve()] = p.stat().st_mtime
            except (OSError, ValueError, SyntaxError):
                continue
    return max(found, key=found.get) if found else None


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
    here = remembered(NOTE)
    past = [1, here.get("sequence", 0), here.get("wireless", 0), remembered(PLAN).get("update", 0)]
    published = ROOT / "ota/manifest.txt"
    if published.exists():
        past.append(int(published.read_text().split("\n")[1]))
    return max(past)


def install_number(record):
    """Just below the update that waits online for the first checks, so that the frame finds it newer."""
    plan = remembered(PLAN)
    if plan.get("install") and plan["app"] == record["app_sha256"] and plan["install"] >= remembered(NOTE).get("sequence", 0):
        return plan["install"]
    return last_sequence() + 1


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
    trial, _ = blanks.fill(app, "migration", sequence=install_number(record), version=record["version"], base=UPDATES, key=key,
                           bootloader="0" * 64, private=private)
    core.require(blanks.read(trial)["key"] == key, "Filling in the firmware did not work.")
    ok("Your settings fit the firmware, and the finished file checks out")
    import esptool  # noqa: F401  (everything the cable needs is on this computer now)
    ok("The USB tools work")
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
        sequence = install_number(record)
        ready, build = blanks.fill(app, "migration", sequence=sequence, version=record["version"], base=UPDATES, key=key,
                                   bootloader=core.sha256(region) if can_undo or new_boot else "", private=private)

        def confirm():
            print("\nThe new program goes beside the old one. Wi-Fi, Spotify, verses and favourites are not touched.")
            core.require(ask("Type INSTALL to go ahead.").upper() == "INSTALL", "Stopped before writing anything.")
            print("\nInstalling. Leave the cable in for about a minute.", flush=True)
        core.migrate(frame, snapshot, ready, None, confirm, new_boot)
        ok("Installed, and every byte of the frame's flash is as planned")
        NOTE.parent.mkdir(parents=True, exist_ok=True)
        before = remembered(NOTE)
        NOTE.write_bytes(core.json_bytes({**(before if before.get("mac") == frame.identity.mac else {}), "sequence": sequence, "version": record["version"], "bootloader": build["bootloader"],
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
        note("Looking for it on this Wi-Fi.")
        args.address = search(frame.identity.mac) or args.address
        status = wait_for(args.address, frame.identity.mac, sequence, seconds=20)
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

def call(address, path, body=None, timeout=6):
    link = http.client.HTTPConnection(address, timeout=timeout)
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


def whose(mac):
    return hashlib.sha256(bytes.fromhex(mac.replace(":", ""))).hexdigest()[:32]


def search(mac):
    """Some routers block names like graceframe.local. Ask every number on this Wi-Fi instead."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            probe.connect(("192.0.2.1", 9))      # sends nothing: it only shows which address is ours
            near = probe.getsockname()[0].rsplit(".", 1)[0]
        except OSError:
            return None

    def look(address):
        return address if call(address, "/api/install-check", timeout=4)[1].get("identity") == whose(mac) else None
    with ThreadPoolExecutor(64) as pool:
        return next(filter(None, pool.map(look, (f"{near}.{n}" for n in range(1, 255)))), None)


def wait_for(address, mac=None, sequence=None, seconds=100):
    """The frame's own report, once it has drawn its first verse."""
    who = whose(mac) if mac else None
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
    if not told and remembered(NOTE).get("mac"):
        note("Looking for it on this Wi-Fi.")
        at = search(remembered(NOTE)["mac"]) or at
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

    print("\nLook at the glass for these. They take about fifteen minutes.")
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
    print("\n7. A real update over the air: signed on this computer, fetched from the internet, tried and kept by the frame.\n"
          "   The glass goes quiet and starts again. It is the same program with the next number, so nothing else changes.")
    ask("   Press Enter to begin. It takes about three minutes.")
    checks["updates"] = wireless(args, at)
    print("\n8. Unplug the frame, wait five seconds, and plug it in where it will live.")
    ask("   Press Enter once it has power.")
    back = wait_for(at, seconds=120)
    checks["power"] = bool(back)
    ok("It came back by itself") if back else note("I couldn't reach it. Look at the glass: a verse means it is fine.")
    path = HOME / f"tour-{time.strftime('%Y%m%d-%H%M%S')}.json"
    path.write_bytes(core.json_bytes(results))
    essential = ("picture", "story", "her_phone", "spotify", "updates", "power")
    bad = [k for k in essential if not checks.get(k)]
    print("\n" + ("Everything that matters works. It's ready to give." if not bad else
                  "Still open: " + ", ".join(bad) + ". See \"If something isn't right\" in INSTALL.md."))
    print(f"Saved: {path}")
    return 0 if not bad else 2


# ------------------------------------------------------------------- updates

def git(*words, may_fail=False, show=False, **env):
    """Git as this computer has it, with its own sign-in. Anything it has to say about signing in is shown."""
    try:
        done = subprocess.run(["git", "-C", str(ROOT), *map(str, words)], env={**os.environ, **env}, stdout=subprocess.PIPE,
                              stderr=None if show else subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
    except FileNotFoundError:
        raise core.MigrationError("Git is needed. Install it from https://git-scm.com/download/win and run this again.") from None
    if may_fail:
        return done.stdout.strip() if done.returncode == 0 else None
    core.require(done.returncode == 0, "Git could not do its part. Check the internet connection and run this again. It said: "
                 + (done.stderr or "see above").strip()[-300:])
    return done.stdout.strip()


def online_number():
    """The number of the update on the main branch right now."""
    git("fetch", "-q", "origin", "main", show=True)
    text = git("show", "FETCH_HEAD:ota/manifest.txt", may_fail=True)
    return int(text.split("\n")[1]) if text else 0


def last_online():
    """What the update on offer says about the frame it was made for."""
    number = online_number()
    if not number:
        return {}
    with tempfile.TemporaryDirectory(dir=HOME) as folder:
        copy = Path(folder) / "app.bin"
        with copy.open("wb") as out:
            subprocess.run(["git", "-C", str(ROOT), "cat-file", "blob", f"FETCH_HEAD:ota/firmware-{number}.bin"], stdout=out, check=False)
        return blanks.read(copy.read_bytes())


def make_update(record, app, key, sequence, bootloader, evidence, given=None):
    """Sign the shipped firmware, without anything private in it. Returns the folder with its three files."""
    sys.path.insert(0, str(ROOT / "tools/release"))
    import graceframe_release as tool
    from types import SimpleNamespace
    ready, build = blanks.fill(app, "release", sequence=sequence, version=record["version"], base=UPDATES, key=key, bootloader=bootloader)
    path = find_secrets(given)
    for name, value in (private_values(path) if path else {}).items():
        # A Wi-Fi called "Internet" is a word the public program contains anyway.
        core.require(ready.count(value.encode()) == app.count(value.encode()), f"The update would contain your {WORDS[name]}.")
    work = Path(tempfile.mkdtemp(prefix=f"update-{sequence}-", dir=HOME))
    (work / "build.json").write_bytes(core.json_bytes(build))
    (work / "app.bin").write_bytes(ready)
    (work / "partitions.bin").write_bytes(core.canonical_table())
    (work / "acceptance.json").write_bytes(core.json_bytes({"app_sha256": core.sha256(ready), "sequence": sequence, "owner_approved": True, **evidence}))
    os.environ["GRACEFRAME_LOCAL_KEY_PASSWORD"] = password()
    try:
        tool.sign(SimpleNamespace(build=work / "build.json", partitions=work / "partitions.bin", app=work / "app.bin", staging=False,
                                  acceptance=work / "acceptance.json", key=KEYS / "signing-key.pem", output=work / "signed",
                                  supervised_trial=evidence.get("supervised_trial") is True))
    finally:
        del os.environ["GRACEFRAME_LOCAL_KEY_PASSWORD"]
    return work / "signed"


def put_online(folder, sequence):
    """One commit on the main branch, which the website is made from. The files and branch on this computer are not touched."""
    who = {} if git("config", "user.email", may_fail=True) else {
        f"GIT_{role}_{part}": value for role in ("AUTHOR", "COMMITTER") for part, value in (("NAME", "Grace Frame"), ("EMAIL", "graceframe@localhost"))}
    for _ in range(3):
        core.require(online_number() < sequence, "A newer update is already online. Get the latest copy of the project and run this again.")
        parent = git("rev-parse", "FETCH_HEAD")
        with tempfile.TemporaryDirectory(dir=HOME) as folder_:
            index = {"GIT_INDEX_FILE": str(Path(folder_) / "index")}
            git("read-tree", parent, **index)
            # This private index is based on remote main, not the checked-out branch.
            # Force removal only from that index; neither local files nor the real index change.
            git("rm", "-q", "-f", "-r", "--cached", "--ignore-unmatch", "ota", **index)
            for file in sorted(folder.iterdir()):
                blob = git("hash-object", "-w", "--no-filters", file)
                git("update-index", "--add", "--cacheinfo", f"100644,{blob},ota/{file.name}", **index)
            tree = git("write-tree", **index)
        commit = git("commit-tree", tree, "-p", parent, "-m", f"Offer update {sequence}", **who)
        if git("push", "-q", "origin", f"{commit}:refs/heads/main", may_fail=True, show=True) is not None:
            return
    raise core.MigrationError("GitHub did not accept the update. Sign in when it asks, as the owner of the project, and run this again.")


def wait_online(folder, seconds=900):
    """Until the website serves exactly these bytes, as the frame will fetch them."""
    end, told = time.monotonic() + seconds, False
    want = {f.name: f.read_bytes() for f in folder.iterdir()}
    while True:
        try:
            for name in sorted(want, reverse=True):        # the small ones first
                with urllib.request.urlopen(UPDATES + name, timeout=60) as reply:
                    if reply.read(core.SLOT_BYTES + 1) != want[name]:
                        raise OSError
            return
        except (OSError, http.client.HTTPException):
            core.require(time.monotonic() < end, "The update was sent to GitHub, but the website does not show it yet. Run this again in ten minutes.")
        if not told:
            note("GitHub is putting it on the website. Usually a minute or two, sometimes ten.")
            told = True
        time.sleep(10)


def offer(record, app, key, bootloader, evidence, given=None):
    """The next update: signed, on the website, and remembered here."""
    sequence = max(last_sequence(), online_number()) + 1
    plan = remembered(PLAN)
    folder = make_update(record, app, key, sequence, bootloader, evidence, given)
    put_online(folder, sequence)
    PLAN.write_bytes(core.json_bytes({**plan, "install": plan.get("install", 0), "app": record["app_sha256"], "update": sequence,
                                      "bootloader": bootloader, "key": core.sha256(key.encode()), "folder": str(folder)}))
    wait_online(folder)
    ok(f"Update {sequence} is signed and online")
    return sequence


REHEARSAL = {"commissioning": True, "physical_pass": False,
             "evidence": "The program that is installed over USB, with the next number. Installed only by the first checks, after the glass was looked at."}


def make_ready(args):
    """Everything that needs internet or a sign-in, so that the evening itself needs neither until the update check."""
    record, app, boot, private, key = prepare(args)
    path = find_secrets(args.secrets)
    PLAN.write_bytes(core.json_bytes({**remembered(PLAN), "secrets": str(path) if path else ""}))
    print("\nThe first update over the air")
    plan = remembered(PLAN)
    if remembered(NOTE).get("wireless"):
        ok("The frame already takes updates over the air. Later ones:  .\\Install.ps1 -Release")
    elif (plan.get("app"), plan.get("key"), plan.get("update")) == (record["app_sha256"], core.sha256(key.encode()), online_number()) \
            and Path(plan["folder"]).is_dir():
        wait_online(Path(plan["folder"]))
        ok(f"Update {plan['update']} is signed and online")
    else:
        # The frame gets one number less than the update, so one number is left free for it.
        number = max(last_sequence(), online_number()) + 1
        PLAN.write_bytes(core.json_bytes({**plan, "install": number, "update": number, "app": ""}))
        offer(record, app, key, core.sha256(boot), REHEARSAL, args.secrets)
    key_backup(first=True)
    print("\nReady. At the frame, run:  .\\Install.ps1")
    return 0


def wireless(args, at):
    """A real update, start to finish. Afterwards the frame looks for new ones by itself."""
    def state(good, seconds):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            told = call(at, "/api/update")[1]
            if told and good(told):
                return told
            time.sleep(1)
        return {}
    told, here, plan = state(bool, 30), remembered(NOTE), remembered(PLAN)
    if not told.get("configured") or not here.get("bootloader"):
        note("Updates over the air are off on this frame. Install once more over USB and answer y to replacing the startup code.")
        return False
    running = told["sequence"]
    if running <= here["sequence"]:
        try:
            fits = plan.get("update", 0) > running and plan.get("bootloader") == here["bootloader"]
            for turn in range(4):
                if not fits:
                    note("Making an update that fits this frame.")
                    record, app, _ = firmware()
                    offer(record, app, owner_key(), here["bootloader"], REHEARSAL, args.secrets)
                    fits = True
                call(at, "/api/update/check", {})
                time.sleep(1)
                told = state(lambda t: t["phase"] in ("staged", "failed", "up_to_date", "cancelled", "idle"), 240)
                if told.get("phase") == "staged":
                    break
                fits = "blocked" not in told.get("message", "")
                note(told.get("message") or "The frame did not answer.")
                time.sleep(15 if turn else 5)
            else:
                return False
        except core.MigrationError as error:
            note(str(error))
            return False
        wanted = told["release_sequence"]
        ok(f"The frame fetched update {wanted} and checked its signature")
        call(at, "/api/update/install", {})
        if not state(lambda t: t["sequence"] == wanted, 120):
            note("It did not start the update, and carries on with the program it had.")
            return False
        note("It is running, on trial. Without Wi-Fi, the mailbox and music it would now go back by itself.")
        told = state(lambda t: not t["trial"] and t["phase"] != "restarting", 200)
        if told.get("sequence") != wanted:
            note("The trial didn't pass, and the frame went back to the program it had. Everything else works. Run -Tour to try again.")
            return False
        running = wanted
    ok(f"The frame runs update {running}, which came over the air")
    NOTE.write_bytes(core.json_bytes({**here, "wireless": running}))
    call(at, "/api/update/auto", {"enabled": True})
    on = state(lambda t: t.get("auto"), 10)
    ok("From now on it looks for new ones by itself, every six hours") if on else note("Turn on automatic updates on the frame's own page, under Settings.")
    return bool(on)


def release(args):
    """Sign the shipped firmware as the next update and put it on the website."""
    record, app, _ = firmware()
    here, key = remembered(NOTE), owner_key()
    if not here:                                   # a new computer, with the key from the password manager
        here = last_online()
        core.require(here, "This computer has not installed the frame, and there is no earlier update online to go by.")
        core.require(here["key"] == key, "This is not the key the frame trusts. Bring the right one back with:  .\\Install.ps1 -KeyRestore")
    core.require(here.get("bootloader"), "That frame was installed without wireless updates. Install over USB again to turn them on.")
    print(f"\nThis makes the next update from Grace Frame {record['version']}, and puts it online.")
    seen = yes("Have you seen this exact version work on a real frame?")
    core.require(seen and yes("Should the frame on the wall be offered it?"), "Stopped. Nothing was made.")
    sequence = offer(record, app, key, here["bootloader"],
                     {"physical_pass": True, "evidence": "Confirmed by the owner " + time.strftime("%Y-%m-%d %H:%M")}, args.secrets)
    print(f"\nThe frame takes it within about six hours, when no music plays. Your app shows  update {sequence}  under Frame once it is running.\n"
          "If anything is wrong with it, the frame goes back to the one before by itself.")
    return 0


def trial_release(args):
    """Offer an unverified build only with the matching frame and owner present on the LAN."""
    record, app, _ = firmware()
    here, key = remembered(NOTE), owner_key()
    core.require(here and here.get("mac") and here.get("bootloader"),
                 "A previous installation record from this computer is needed for a supervised trial.")
    at = args.address
    told = wait_for(at, here["mac"], seconds=8)
    if not told:
        note("Looking for your frame on this Wi-Fi.")
        at = search(here["mac"]) or at
        told = wait_for(at, here["mac"], seconds=15)
    core.require(told and told.get("wireless_ready"), "Can't verify the original frame with OTA enabled. Join its Wi-Fi and try again.")
    code, state = call(at, "/api/update")
    core.require(code == 200 and state.get("configured") and not state.get("trial") and
                 state.get("phase") in ("idle", "up_to_date", "cancelled", "failed") and
                 state.get("sequence") == told.get("sequence"),
                 "The frame is not ready for another update. Check Settings first.")
    core.require(told.get("version") != record["version"], "This version is already running. Check the actual glass instead of offering another update.")
    print(f"\nFrame runs {told['version']}; the unverified trial is {record['version']}.")
    print("This offers the signed candidate on your normal OTA channel. The frame may install it automatically.")
    print("Automatic rollback checks startup and connectivity, not whether the glass looks right.")
    print("If the glass is wrong but the frame is online, re-offer the previous verified firmware; if it cannot reconnect, USB recovery may be necessary.")
    core.require(ask("Are you beside the frame and willing to test this build now? Type TRIAL to offer it.").upper() == "TRIAL",
                 "Stopped. Nothing was made.")
    sequence = offer(record, app, key, here["bootloader"],
                     {"supervised_trial": True, "physical_pass": False,
                      "evidence": "Owner explicitly approved a supervised OTA trial before physical verification " + time.strftime("%Y-%m-%d %H:%M")}, args.secrets)
    print(f"\nTrial update {sequence} is online. On http://{at}, open Settings, check for updates and install if prompted.")
    print("You can check the actual display after the reboot. This is not a record of physical acceptance.")
    return 0


# ------------------------------------------------------------ the signing key

HEADING = "Grace Frame signing key. Keep this whole note in a password manager.\nPassword: "


def key_backup(first=False):
    """Everything needed to make the key again, on the clipboard and nowhere else."""
    owner_key()
    pem = (KEYS / "signing-key.pem").read_text(encoding="ascii")
    done = KEYS / "backed-up.txt"
    if first and done.exists() and done.read_text().strip() == core.sha256(pem.encode()):
        return 0
    print("\nThe key that signs updates exists only on this computer. If it is lost, the frame can be updated only over USB.")
    if not yes("Put a copy on the clipboard now, to paste into a password manager?"):
        note("Later:  .\\Install.ps1 -KeyBackup")
        return 0
    powershell("Set-Clipboard -Value $env:GF_NOTE", GF_NOTE=HEADING + password() + "\n" + pem)
    try:
        if yes("Paste it into a new note there and save it. Is it saved?"):
            done.write_text(core.sha256(pem.encode()) + "\n")
            ok("The key has a second home")
    finally:
        powershell("Set-Clipboard -Value ' '")
    note("The clipboard is empty again.")
    return 0


def key_restore():
    """The key from that note, on a new computer."""
    from cryptography.hazmat.primitives import serialization as s
    ask("Copy the whole note from the password manager, then press Enter here.")
    text = powershell("Get-Clipboard -Raw").replace("\r\n", "\n")
    found = re.search(r"Password: (\S+)\s*(-----BEGIN ENCRYPTED PRIVATE KEY-----.+?-----END ENCRYPTED PRIVATE KEY-----)", text, re.S)
    core.require(found, "The clipboard does not hold that note. Copy all of it, from its first line to its last.")
    word, pem = found[1], found[2] + "\n"
    try:
        s.load_pem_private_key(pem.encode(), word.encode())
    except ValueError:
        raise core.MigrationError("The note is damaged: its password does not open its key.") from None
    KEYS.mkdir(parents=True, exist_ok=True)
    aside = time.strftime(".before-%Y%m%d-%H%M%S")
    for file in ("signing-key.pem", "signing-password.dpapi"):
        if (KEYS / file).exists():
            (KEYS / file).rename(KEYS / (file + aside))
    powershell("ConvertTo-SecureString $env:GF_WORD -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $env:GF_FILE",
               GF_WORD=word, GF_FILE=str(KEYS / "signing-password.dpapi"))
    (KEYS / "signing-key.pem").write_text(pem, encoding="ascii", newline="\n")
    owner_key()
    (KEYS / "backed-up.txt").write_text(core.sha256(pem.encode()) + "\n")
    ok("This computer can sign updates again")
    return 0


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("action", nargs="?", default="install", choices=("prepare", "check", "install", "tour", "undo", "restore", "release", "trialrelease", "keybackup", "keyrestore"))
    p.add_argument("--port", help="the frame's serial port, such as COM6")
    p.add_argument("--secrets", help="path of secrets.h")
    p.add_argument("--backup", help="a backup file to go back to")
    p.add_argument("--address", default="graceframe.local", help="the frame's address on the Wi-Fi")
    p.add_argument("--by-hand", action="store_true", help="the frame is already in download mode")
    args = p.parse_args(argv)
    try:
        return {"prepare": lambda: make_ready(args), "keybackup": key_backup, "keyrestore": key_restore, "check": lambda: install(args, True), "install": lambda: install(args), "tour": lambda: tour(args),
                "undo": lambda: go_back(args, False), "restore": lambda: go_back(args, True), "release": lambda: release(args), "trialrelease": lambda: trial_release(args)}[args.action]()
    except core.MigrationError as error:
        print(f"\nStopped. {error}", file=sys.stderr)
    except (KeyboardInterrupt, EOFError):
        print("\nStopped.", file=sys.stderr)
    except (OSError, ValueError, KeyError) as error:
        print(f"\nStopped. {type(error).__name__}: {error}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())

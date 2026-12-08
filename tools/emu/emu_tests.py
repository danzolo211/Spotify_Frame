"""Exercise GraceFrame's compiled ESP32-S3 firmware on virtual flash."""

import argparse
from contextlib import contextmanager
import hashlib
import http.server
import json
import os
from pathlib import Path
import shutil
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
from threading import Thread
import time
import urllib.error
import urllib.request

from fixtures import FLASH_NAME, PASSWORD, PUBLIC, SETTINGS, SSID, TEST_ID, WORK, migration

EVIDENCE = WORK / "evidence"
BASELINE = WORK / "fixture/baseline.bin"
APP_NAME = "Spotify_Frame.ino.bin"
STAGING = WORK / "staging"
HTTP_PORT = int(os.environ.get("GRACEFRAME_EMU_HTTP_PORT", "18083"))
CONTROL_PORT = int(os.environ.get("GRACEFRAME_EMU_CONTROL_PORT", "18337"))
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def demand(condition, message):
    if not condition:
        raise RuntimeError(message)


def poll(callback, description, seconds=125):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            result = callback()
            if result:
                return result
        except (OSError, urllib.error.URLError, json.JSONDecodeError):
            pass
        time.sleep(0.5)
    raise TimeoutError(description)


class VirtualFlash:
    identity = TEST_ID

    def __init__(self, work):
        self.transfer = work / "transfer.bin"
        self.writes = []
        self.interrupt = False

    def control(self, request):
        with socket.create_connection(("127.0.0.1", CONTROL_PORT), 8) as conn:
            conn.settimeout(15)
            conn.sendall((request + "\n").encode())
            reply = conn.makefile("rb").readline().decode(errors="replace").strip()
        if not reply.startswith("ok"):
            raise RuntimeError(f"control command {request.partition(' ')[0]} failed: {reply}")

    def assert_identity(self):
        self.control("ping")

    def read(self, offset, size):
        self.control(f"read-region {offset:#x} {size:#x} {self.transfer.name}")
        return self.transfer.read_bytes()

    def write(self, offset, data):
        stopped = self.interrupt and offset in migration.SLOT_OFFSETS
        if stopped:
            data = data[:4 * migration.SECTOR]
        self.writes.append((offset, len(data)))
        self.transfer.write_bytes(data)
        self.control(f"write-region {offset:#x} {self.transfer.name}")
        if stopped:
            raise InterruptedError("scripted interruption after four app sectors")


@contextmanager
def emulator(work, image, label, *, download=False, limit=300):
    with (EVIDENCE / f"{label}.uart.log").open("wb") as uart, (
            EVIDENCE / f"{label}.emulator.log").open("wb") as stderr:
        # ESP-EMU 1.3.0 restrict mode blocks loopback gateway services too.
        # Only the OTA fixture needs egress, and it has synthetic settings.
        net = "user,net=10.0.2.0/24" + ("" if label in {"ota", "automatic"} else ",restrict=on")
        if not download:
            net += f",hostfwd=tcp:127.0.0.1:{HTTP_PORT}-:80"
        argv = [os.environ.get("ESP_EMU", str(Path.home() / ".local/bin/esp-emu")),
                "--chip", "esp32s3", "--firmware", str(image), "--psram-size", "8M",
                "--control-tcp", f"127.0.0.1:{CONTROL_PORT}", "--net", net,
                "--wifi-ssid", SSID, "--wifi-password", PASSWORD, "--wifi-auth", "wpa2-psk",
                "--log-color", "never", "--timeout", f"{limit}s"]
        if download:
            argv += ["--strap-mode", "0x02"]
        process = subprocess.Popen(argv, cwd=work, stdout=uart, stderr=stderr, stdin=subprocess.DEVNULL)
        flash = VirtualFlash(work)
        try:
            poll(lambda: (flash.assert_identity() is None), "emulator control did not start", 25)
            yield flash
        finally:
            process.terminate()
            try:
                process.wait(8)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def api(path, body=None, raw=False):
    headers = {"Content-Type": "application/json"} if body is not None else {}
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(f"http://127.0.0.1:{HTTP_PORT}{path}", data, headers)
    with HTTP.open(request, timeout=3) as response:
        return response.read() if raw else json.load(response)


def wait_settings(expected):
    def ready():
        data = api("/api/settings")
        return data if all(data.get(k) == v for k, v in expected.items()) else None
    return poll(ready, f"settings did not match {expected}")


def selector(flash):
    return flash.read(migration.OTA_OFFSET, 2 * migration.SECTOR)


def records(data):
    return [{"sequence": seq, "state": state} for seq, _, state, _ in (
        struct.unpack_from("<I20sII", data, at) for at in (0, migration.SECTOR))]


def save_image(flash, image):
    image.write_bytes(flash.read(0, migration.FLASH_BYTES))


def nvs_settings(flash, work):
    path = work / "nvs.bin"
    path.write_bytes(flash.read(0x9000, 0x5000))
    nvs_tool = os.environ.get("NVS_TOOL", str(Path.home() /
        "esp/esp-idf-v5.5.5/components/nvs_flash/nvs_partition_tool/nvs_tool.py"))
    decoded = json.loads(subprocess.check_output(
        [sys.executable, "-B", nvs_tool, "-d", "minimal", "-f", "json", str(path)]))
    keys = dict(zip(("v_min", "i_min", "sp_on", "p_s", "lyr_lead", "q_s", "q_e",
                     "lyr_on", "name"), SETTINGS))
    restored = {keys[row["key"]]: row["data"] for row in decoded
                if row["namespace"] == "gf" and row["key"] in keys}
    demand(restored == SETTINGS, "extracted settings differ from those sent to the API")
    return restored


def migration_cases(work, evidence):
    new_app = (STAGING / "1" / APP_NAME).read_bytes()
    for scenario in ("interruption", "migration"):
        path = work / f"{scenario}.bin"
        shutil.copyfile(BASELINE, path)
        with emulator(work, path, f"{scenario}-download", download=True) as flash:
            backup = migration.capture(flash)
            original_selector = backup[0xE000:0x10000]
            boot_hash = migration.sha256(migration.image_bytes(backup[:0x8000], app=False))
            flash.interrupt = scenario == "interruption"
            try:
                migration.migrate(flash, backup, new_app, boot_hash, lambda: None)
                demand(not flash.interrupt, "the transfer fault never interrupted migration")
            except InterruptedError:
                demand(flash.interrupt, "unexpected interruption")
            post = flash.read(0, migration.FLASH_BYTES)
            selected = migration.snapshot_slot(post, TEST_ID)
            expected_slot = 0 if flash.interrupt else 1
            demand(selected == expected_slot, "migration selected an unexpected slot")
            demand(post[0x9000:0xE000] == backup[0x9000:0xE000], "migration changed NVS")
            demand(post[0x610000:0xFF0000] == backup[0x610000:0xFF0000], "migration changed LittleFS")
            demand(post[0x310000:0x314000] == new_app[:0x4000], "inactive slot was not written")
            if flash.interrupt:
                demand(post[0xE000:0x10000] == original_selector, "interruption changed the selector")
            evidence[scenario] = {"preboot_slot": selected, "writes": flash.writes,
                                  "nvs_unchanged": True, "littlefs_unchanged": True,
                                  "original_selector_sha256": migration.sha256(original_selector)}
            path.write_bytes(post)

        with emulator(work, path, f"{scenario}-boot") as flash:
            data = wait_settings({"verse_min": 11, "her_name": "Virtual baseline"})
            update = api("/api/update")
            demand(update["sequence"] == int(scenario == "migration"),
                   "booted unexpected GraceFrame build")
            actual_fs = flash.read(0x610000, 0x9E0000)
            demand(actual_fs == post[0x610000:0xFF0000], "firmware changed the fixture LittleFS")
            evidence[scenario].update(settings=data, update=update)
            if scenario == "migration":
                api("/api/settings", SETTINGS)
                wait_settings(SETTINGS)
                evidence[scenario]["nvs_settings"] = nvs_settings(flash, work)
                save_image(flash, path)

        if scenario == "migration":
            with emulator(work, path, "selector-rollback-download", download=True) as flash:
                current_nvs = flash.read(0x9000, 0x5000)
                demand(migration.rollback(flash, backup, lambda: None), "selector rollback wrote nothing")
                demand(flash.read(0x9000, 0x5000) == current_nvs, "rollback changed NVS")
                demand(selector(flash) == original_selector, "rollback did not restore stock selector bytes")
                save_image(flash, path)
            with emulator(work, path, "selector-rollback-boot") as flash:
                saved = wait_settings(SETTINGS)
                update = api("/api/update")
                demand(update["sequence"] == 0, "selector rollback did not boot offline app0")
                evidence["selector_rollback"] = {"settings": saved, "update": update,
                                                 "selector": records(selector(flash)),
                                                 "nvs_settings": nvs_settings(flash, work)}
        (EVIDENCE / "migration-results.json").write_text(json.dumps(evidence, indent=2) + "\n")


@contextmanager
def servers():
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from test_trust import TLS_PORT, TRUST, release

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            payload = self.server.payloads.get(self.path)
            if payload is None:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Connection", "close")
            self.end_headers()
            if self.server.cut and self.path.endswith(".bin"):
                payload = payload[:0x40000]
            try:
                self.wfile.write(payload)
                self.wfile.flush()
                print(f"HTTPS {self.path} sent {len(payload)} bytes", flush=True)
            except OSError as error:
                print(f"HTTPS {self.path} disconnected: {error}", flush=True)

    key = serialization.load_pem_private_key((TRUST / "signing-key.pem").read_bytes(), None)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", TLS_PORT), Handler)
    server.cut = False
    server.payloads = {}
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    tls.load_cert_chain(TRUST / "server.pem", TRUST / "server-key.pem")
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def publish(sequence, *, cut=False, bad_signature=False, corrupt=False):
        app = (STAGING / str(sequence) / APP_NAME).read_bytes()
        manifest = release.manifest(sequence, app)
        signature = key.sign(manifest, ec.ECDSA(hashes.SHA256()))
        if bad_signature:
            signature = signature[:-1] + bytes([signature[-1] ^ 1])
        sent_app = app
        if corrupt:
            offset = len(app) // 2
            sent_app = app[:offset] + bytes([app[offset] ^ 1]) + app[offset + 1:]
        server.cut = cut
        server.payloads = {"/manifest.txt": manifest, "/manifest.sig": signature,
                           f"/firmware-{sequence}.bin": sent_app}
        return app

    try:
        yield publish
    finally:
        server.shutdown()
        server.server_close()


def ota_status(phase, sequence, *, release=None):
    data = api("/api/update")
    if data["phase"] in phase and data["sequence"] == sequence:
        if release is None or data["release_sequence"] == release:
            return data


def seed_ota(work, path, label):
    shutil.copyfile(BASELINE, path)
    with emulator(work, path, label + "-seed-download", download=True) as flash:
        base = migration.capture(flash)
        boot_hash = migration.sha256(migration.image_bytes(base[:0x8000], app=False))
        migration.migrate(flash, base, (STAGING / "1" / APP_NAME).read_bytes(),
                          boot_hash, lambda: None)
        save_image(flash, path)
    return base


def ota_cases(work):
    evidence = {}
    path = work / "ota.bin"
    base = seed_ota(work, path, "ota")

    def remember(label, value):
        evidence[label] = value
        (EVIDENCE / "ota-results.json").write_text(json.dumps(evidence, indent=2) + "\n")
        print(label, json.dumps(value), flush=True)

    with servers() as publish, emulator(work, path, "ota", limit=650) as flash:
        wait_settings({"her_name": "Virtual baseline"})
        state = api("/api/update")
        remember("initial", state)
        demand(state["configured"] and state["sequence"] == 1, "OTA seed is not configured")
        api("/api/settings", SETTINGS)
        wait_settings(SETTINGS)
        before = selector(flash)
        app2 = publish(2, bad_signature=True)
        api("/api/update/check", {})
        failed = poll(lambda: ota_status({"failed"}, 1), "bad signature did not reach Failed")
        demand("authenticate" in failed["message"], failed)
        demand(before == selector(flash), "bad signature changed the selector")
        demand(flash.read(0x10000, len(app2)) == base[0x10000:0x10000 + len(app2)],
               "bad signature changed the inactive slot")
        remember("bad_signature", failed)

        publish(2, cut=True)
        api("/api/update/check", {})
        failed = poll(lambda: ota_status({"failed"}, 1), "short transfer did not reach Failed")
        demand("download" in failed["message"], failed)
        interrupted_selector = selector(flash)
        expected_slot, active_sector, active_sequence = migration.selected_slot(before)
        active_offset = active_sector * migration.SECTOR
        # IDF invalidates the inactive slot's old selector in esp_ota_begin.
        # The selected, bootable app and its selection record must survive.
        demand(migration.selected_slot(interrupted_selector) == (expected_slot, active_sector, active_sequence) and
               interrupted_selector[active_offset:active_offset + migration.SECTOR] ==
               before[active_offset:active_offset + migration.SECTOR],
               "interrupted release changed the active boot selection")
        partial = flash.read(0x10000, len(app2))
        # IDF defers the first image sector while an OTA write is in progress.
        demand(partial[0x1000:0x20000] == app2[0x1000:0x20000] and partial != app2,
               "short transfer did not produce a partially written update")
        remember("interrupted_download", {"status": failed, "selector": records(interrupted_selector),
                                          "partial_bytes_match": 0x1F000})

        flash.control("reset")
        wait_settings(SETTINGS)
        state = api("/api/update")
        demand(state["sequence"] == 1 and interrupted_selector == selector(flash),
               "reset after interrupted OTA selected another app")
        remember("interrupted_download_reboot", state)

        publish(2)
        api("/api/update/check", {})
        staged = poll(lambda: ota_status({"staged"}, 1, release=2), "full app2 did not stage")
        demand(interrupted_selector == selector(flash), "staging changed the active selector before install")
        demand(flash.read(0x10000, len(app2)) == app2, "staged app2 readback differs")
        remember("staged_2", {"status": staged, "app_sha256": hashlib.sha256(app2).hexdigest()})
        api("/api/update/install", {})
        pending = poll(lambda: next((r for r in records(selector(flash)) if r["state"] == 1), None),
                       "the bootloader did not enter PENDING_VERIFY")
        remember("trial_2", pending)
        accepted = poll(lambda: ota_status({"idle"}, 2), "sequence 2 did not complete trial", 165)
        current = selector(flash)
        demand(migration.selected_slot(current)[0] == 0 and
               any(r["sequence"] == pending["sequence"] and r["state"] == 2 for r in records(current)),
               "sequence 2 did not become VALID")
        remember("accepted_2", {"status": accepted, "selector": records(current),
                                 "settings": wait_settings(SETTINGS)})

        app3 = publish(3)
        api("/api/update/check", {})
        poll(lambda: ota_status({"staged"}, 2, release=3), "full app3 did not stage")
        demand(flash.read(0x310000, len(app3)) == app3, "staged app3 readback differs")
        api("/api/update/install", {})
        third_pending = poll(lambda: next((r for r in records(selector(flash)) if r["state"] == 1), None),
                             "sequence 3 did not enter PENDING_VERIFY")
        remember("trial_3_reset", third_pending)
        flash.control("reset")
        rolled_back = poll(lambda: ota_status({"idle", "failed"}, 2), "reset did not roll back to app2")
        final = selector(flash)
        demand(migration.selected_slot(final)[0] == 0 and
               any(r["sequence"] == third_pending["sequence"] and r["state"] == 4 for r in records(final)),
               "bootloader did not mark the interrupted trial ABORTED")
        api("/api/update/check", {})
        rejected = poll(lambda: ota_status({"failed"}, 2, release=3), "failed sequence was not blocked")
        demand("blocked" in rejected["message"], rejected)
        demand(flash.read(0x610000, 0x9E0000) == base[0x610000:0xFF0000], "OTA changed LittleFS")
        remember("rollback_3", {"status": rolled_back, "retry": rejected,
                                "selector": records(final), "settings": wait_settings(SETTINGS),
                                "littlefs_unchanged": True})


def confirmed_automatic_trial(flash, pending):
    status = api("/api/update")
    if status["sequence"] == 2 and status["auto"] and not status["trial"]:
        if any(r["sequence"] == pending["sequence"] and r["state"] == 2
               for r in records(selector(flash))):
            return status


def automatic_case(work):
    path = work / "automatic.bin"
    seed_ota(work, path, "automatic")
    with servers() as publish, emulator(work, path, "automatic", limit=600) as flash:
        wait_settings({"her_name": "Virtual baseline"})
        api("/api/settings", SETTINGS)
        wait_settings(SETTINGS)
        good_app = publish(2, corrupt=True)
        api("/api/update/auto", {"enabled": True})
        failed = poll(lambda: ota_status({"failed"}, 1, release=2),
                      "automatic check did not reject the modified image", 150)
        demand(failed["auto"] and "verification failed" in failed["message"]
               and migration.selected_slot(selector(flash))[0] == 1,
               "a full-length corrupted image changed the running slot")
        print("automatic rejected modified payload", json.dumps(failed), flush=True)

        publish(2)
        flash.control("reset")
        wait_settings(SETTINGS)
        demand(api("/api/update")["auto"], "automatic setting did not survive reboot")
        pending = poll(lambda: next((r for r in records(selector(flash)) if r["state"] == 1), None),
                       "automatic mode did not activate the release", 150)
        # Automatic mode can check again immediately after a successful trial.
        accepted = poll(lambda: confirmed_automatic_trial(flash, pending),
                        "automatic trial did not become VALID", 170)
        demand(flash.read(0x10000, len(good_app)) == good_app, "automatic app readback differs")
        result = {"corrupt_image_rejected": failed, "accepted": accepted,
                  "selector": records(selector(flash)), "settings": wait_settings(SETTINGS),
                  "app_sha256": hashlib.sha256(good_app).hexdigest()}
        (EVIDENCE / "automatic-results.json").write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result), flush=True)


def installer_image_case(work):
    firmware = (WORK.parent / "firmware" / FLASH_NAME).read_bytes()
    fixture = BASELINE.read_bytes()
    demand(len(firmware) == migration.FLASH_BYTES, "unexpected unsigned release flash length")
    image = bytearray(firmware)
    for offset, size in ((0x9000, 0x5000), (0x610000, 0x9E0000)):
        image[offset:offset + size] = fixture[offset:offset + size]
    path = work / "installer-diagnostics.bin"
    path.write_bytes(image)
    with emulator(work, path, "installer-diagnostics") as flash:
        wait_settings({"her_name": "Virtual baseline"})
        result = api("/api/install-check")
        demand(result["version"] == "2.0.0" and result["sequence"] == 2 and
               result["defaults_ready"] and result["wireless_ready"] and
               result["refreshes"] >= 3 and result["verses"] == 135 and
               result["backgrounds"] == 30 and len(result["identity"]) == 32,
               "the exact updated build did not report verified diagnostics")
        demand(flash.read(0x610000, 0x9E0000) == fixture[0x610000:0xFF0000],
               "the exact release build changed LittleFS")
        result["littlefs_unchanged"] = True
        (EVIDENCE / "installer-diagnostics-results.json").write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result), flush=True)


def full_recovery_case(work):
    image = work / "recovery.bin"
    shutil.copyfile(BASELINE, image)
    with emulator(work, image, "full-recovery-download", download=True) as flash:
        backup = migration.capture(flash)
        flash.write(migration.TABLE_OFFSET, b"\xff" * migration.SECTOR)
        flash.write(0x9000, b"\xff" * migration.SECTOR)
        migration.restore(flash, backup, lambda: None)
        save_image(flash, image)
        demand(image.read_bytes() == backup, "recovered virtual flash differs from the original")
    with emulator(work, image, "full-recovery-boot") as flash:
        settings = wait_settings({"her_name": "Virtual baseline", "verse_min": 11})
        demand(migration.selected_slot(selector(flash))[0] == 0,
               "recovered image did not select the original slot")
        result = {"full_flash_sha256": hashlib.sha256(backup).hexdigest(),
                  "readback_bytes": len(backup), "booted_original_slot": True,
                  "settings": settings}
        (EVIDENCE / "full-recovery-results.json").write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("suite", choices=("migration", "ota", "automatic", "installer-image", "full-recovery"))
    args = parser.parse_args()
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=WORK, prefix=f"{args.suite}-") as path:
        if args.suite == "migration":
            migration_cases(Path(path), {})
        elif args.suite == "ota":
            ota_cases(Path(path))
        elif args.suite == "automatic":
            automatic_case(Path(path))
        elif args.suite == "installer-image":
            installer_image_case(Path(path))
        else:
            full_recovery_case(Path(path))


if __name__ == "__main__":
    main()

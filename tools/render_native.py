"""Audit and export native-resolution frames from the firmware C++ renderer."""
import argparse
import json
from pathlib import Path
import subprocess

import numpy as np
from PIL import Image

from audit_backgrounds import SAMPLE, DEFAULT
from build_artwork import save_sheet
import preview_app as mirror

ROOT = Path(__file__).resolve().parents[1]
BG = ROOT / "Spotify_Frame" / "data" / "bg"

NOTES = [
    ("short", "Thinking of you! ❤️", ""),
    ("with-signature", "Good morning, love. 🌸✨\nI’m grateful for you.", "Daniel"),
    ("long", "I love the little things about our days together: the coffee, the stories "
             "we save for one another, the quiet evenings, and the way you make me laugh. "
             "I’m thankful for you today and every day. 💕", "Daniel"),
    ("emoji", "❤️ 😍 🙂 😂 🙏 ✨ 🌸 🎉 🎵 👍 🫶", ""),
    ("reject-unsupported", "See you soon! 🧑‍🚀", ""),
    ("reject-overflow", "Words without a clean break " * 18, ""),
    ("reject-wide", "Unbroken" * 28, ""),
    ("reject-signature", "Hello", "Across the country and back across the country"),
    ("reject-empty", "\n\t ", ""),
]


def unpack(data):
    if len(data) != 15000:
        raise ValueError(f"Packed frame has {len(data)} bytes.")
    return Image.frombytes("1", (400, 300), bytes(255 - b for b in data)).convert("L")


def fixture_file(path):
    rows = [str(len(mirror.BGS))]
    for bg in mirror.BGS:
        rows.append(" ".join(map(str, [*bg["zone"], int(bg["ink"] == "white"),
                                       int("special" in bg["tags"])])))
    for verse in mirror.VERSES:
        rows += [f"verse-{verse['i']:03}", verse["r"], verse["t"].replace("\n", " ")]
    for bg in mirror.BGS:
        if "special" in bg["tags"]:
            continue
        text, ref = SAMPLE.get(bg["name"], DEFAULT)
        if not mirror._fits(bg, text, ref):
            sample = next(v for v in sorted(mirror.VERSES, key=lambda v: len(v["t"]))
                          if mirror._fits(bg, v["t"], v["r"]))
            text, ref = sample["t"], sample["r"]
        rows += [f"scene-{bg['i']:02}", ref, text]
    for name, text, sender in NOTES:
        rows += ["note-" + name, sender, text.replace("\n", "\f")]
    rows += ["spotify", "", "", "spotify-paused", "", "", "special", "", ""]
    path.write_bytes(("\n".join(rows) + "\n").encode("utf-8"))


def check_zone(frame, bg):
    image = np.asarray(frame)
    source = np.asarray(unpack((BG / f"{bg['i']:03}.bin").read_bytes()))
    x, y, w, h = bg["zone"]
    changed = image != source
    expected = np.zeros_like(changed)
    expected[y:y+h, x:x+w] = True
    if not changed.any() or np.any(changed & ~expected):
        raise ValueError(f"Unexpected pixels outside the text zone for {bg['name']}.")


def verify_notes(out):
    results = subprocess.run(["node", "-e", r"""
const fs = require("node:fs");
require("./note-preview.js");
const result = JSON.parse(fs.readFileSync(0, "utf8")).map(([name, text, sender]) => {
  try { return [name, Buffer.from(GraceNote.preview(text, sender)).toString("base64")]; }
  catch (err) { return [name, null]; }
});
process.stdout.write(JSON.stringify(result));
"""], input=json.dumps(NOTES), cwd=ROOT, text=True, capture_output=True, check=True)
    from base64 import b64decode
    for name, data in json.loads(results.stdout):
        file = out / f"note-{name}.bin"
        if (data is None) != name.startswith("reject-"):
            raise ValueError(f"Browser accepted/rejected the wrong note: {name}.")
        if data is not None and b64decode(data) != file.read_bytes():
            raise ValueError(f"Remote preview differs from the C++ renderer: {name}.")


def build(exe, review):
    raw = review / "packed"
    raw.mkdir(parents=True, exist_ok=True)
    fixtures = review / "fixtures.txt"
    fixture_file(fixtures)
    # Bring the very same art format into the Spotify test path used on-device.
    art = unpack((BG / "028.bin").read_bytes()).crop((65, 230, 345, 300)).resize((152, 152), Image.Resampling.NEAREST)
    (raw / "spotify-art.bin").write_bytes(bytes(255 - byte for byte in art.convert("1").tobytes()))
    launcher = ["node", "--no-warnings", str(ROOT / "tools/native/run_wasi.cjs")] if exe.suffix == ".wasm" else []
    result = subprocess.run([*launcher, str(exe), str(BG), str(raw), str(fixtures)],
                            stdout=subprocess.PIPE, check=True)
    (review / "verse-fit.tsv").write_bytes(b"fixture\tverse\tpolarity\tbackground\tline_height\n" + result.stdout)
    fit = result.stdout.decode("utf-8").splitlines()
    assert len(fit) == 2 * len(mirror.VERSES)
    verify_notes(raw)
    frames = review / "native"
    frames.mkdir(exist_ok=True)
    for file in raw.glob("*.bin"):
        if file.name == "spotify-art.bin":
            continue
        image = unpack(file.read_bytes())
        image.save(frames / (file.stem + ".png"), optimize=True)
        if file.name.startswith("verse-"):
            scene = int(file.stem.rpartition("-")[2])
            check_zone(image, mirror.BGS[scene])
        if file.name.startswith("scene-") and not file.stem.endswith("-art"):
            check_zone(image, mirror.BGS[int(file.stem.split("-")[1])])
        if file.name.startswith("note-"):
            check_zone(image, mirror.BGS[0])
        if file.stem == "special":
            check_zone(image, mirror.BGS[1])
    sheets = []
    for b in mirror.BGS:
        i = b["i"]
        name = ["note-with-signature", "special"][i] if i < 2 else f"scene-{i:02}"
        sheets.append((f"{i:02} {b['name']}", Image.open(frames / f"{name}.png")))
    for i in range(0, len(sheets), 6):
        save_sheet(review / f"rendered-scenes-{i // 6 + 1}.png", sheets[i:i+6])
    longest = max(mirror.VERSES, key=lambda v: len(v["t"]))
    examples = [(longest["r"] + " · longest", Image.open(path))
                for path in sorted(frames.glob(f"verse-{longest['i']:03}-*.png"))]
    for label in ("note-short", "note-long", "note-emoji", "spotify", "spotify-paused", "special"):
        examples.append((label, Image.open(frames / f"{label}.png")))
    save_sheet(review / "native-examples.png", examples)
    print(f"{len(mirror.BGS)} scenes and {len(fit)} verse renders. Browser note bytes match C++.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("renderer", type=Path)
    parser.add_argument("--review", type=Path, default=ROOT / "build" / "visual-review")
    args = parser.parse_args()
    build(args.renderer.resolve(), args.review.resolve())

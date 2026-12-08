"""Produce the 400x300, MSB-first GraceFrame 2.0 art from the reviewed sources."""
import argparse
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

# Tile number and cutoff after grayscale resampling. Night engraving uses
# lighter-than-cutoff strokes on solid black, day darker-than-cutoff on white.
FINAL = {5: (0, 150), 24: (1, 150), 25: (2, 159), 1: (3, 164),
         20: (4, 151), 22: (5, 151)}
DAY = {11: (1, 158), 12: (2, 151), 19: (3, 151),
       28: (4, 150), 13: (5, 157), 0: (7, 174), 17: (8, 154)}
NIGHT = {26: (0, 116), 29: (1, 124), 27: (2, 128), 16: (3, 119),
         6: (4, 121), 21: (5, 122), 18: (6, 155), 23: (8, 158)}
NAMES = {16: "moonlit-coast", 21: "starlit-bramble"}
ROOT = Path(__file__).resolve().parents[1]


def get_tile(sheet, tile, rows=3):
    row, col = divmod(tile, 3)
    w, h = sheet.size
    # Remove the atlas separator stroke before filtering.
    return sheet.crop((round(col * w / 3) + 2, round(row * h / rows) + 2,
                       round((col + 1) * w / 3) - 2, round((row + 1) * h / rows) - 2))


def clean(points, remove_holes=False):
    padded = np.pad(points, 1, constant_values=False)
    neighbours = sum(padded[1+y:301+y, 1+x:401+x].astype(np.uint8)
                     for y in (-1, 0, 1) for x in (-1, 0, 1) if (x, y) != (0, 0))
    points = points & (neighbours > 0)
    if remove_holes:
        points |= neighbours == 8
    return points


def clean_rect(points, want_width=340, want_height=200):
    # Search actual blank space in the image, leaving clearance from the artwork.
    foreground = Image.fromarray(points).convert("L").filter(ImageFilter.MaxFilter(9))
    ink = np.asarray(foreground) > 0
    best = None
    for y in range(8, 132, 2):
        blocked = np.zeros(400, dtype=bool)
        for end in range(y, 293):
            blocked |= ink[end]
            h = end - y + 1
            if h < 84 or h % 2:
                continue
            stops = np.flatnonzero(np.diff(np.r_[True, blocked, True]))
            for l, r in zip(stops[::2], stops[1::2]):
                x, x2 = max(l, 8), min(r, 392)
                w = x2 - x
                if w < 174:
                    continue
                # Broad uncluttered area, enough vertical room for text and an
                # optical center close to the middle of the composition.
                score = min(w / want_width, h / want_height) * 20 + w * h / 15000
                score -= abs(x + w / 2 - 200) / 110
                if best is None or score > best[0]:
                    best = (score, [int(x), y, int(w), h])
    return best[1] if best else None


def convert(src, night, cutoff):
    tone = np.asarray(src.resize((400, 300), Image.Resampling.LANCZOS))
    return clean(tone >= cutoff if night else tone < cutoff), tone


def save_sheet(path, tiles):
    sheet = Image.new("L", (1200, ((len(tiles) + 2) // 3) * 324), 235)
    labels = ImageDraw.Draw(sheet)
    for i, (title, image) in enumerate(tiles):
        y, x = divmod(i, 3)
        sheet.paste(image, (x * 400, y * 324 + 24))
        labels.text((x * 400 + 8, y * 324 + 5), title, fill=0)
    sheet.save(path, optimize=True)


def display(points, night):
    return Image.fromarray(np.where(points == night, 255, 0).astype(np.uint8))


def build(archive, day_atlas, night_atlas, final_atlas, review):
    dest = ROOT / "Spotify_Frame" / "data" / "bg"
    sheets = []
    with ZipFile(archive) as source:
        records = json.loads(source.read("bg/index.json"))
        for b in records:
            i = b["i"]
            night = b["ink"] == "white"
            if i in NAMES:
                b["name"] = NAMES[i]
                b["ink"] = "white"
                b["tags"] = ["night"] + (["water"] if i == 16 else [])
                night = True
            if i in DAY or i in NIGHT or i in FINAL:
                if i in FINAL:
                    tile, cutoff = FINAL[i]
                    src = get_tile(final_atlas, tile, rows=2)
                elif i in DAY:
                    tile, cutoff = DAY[i]
                    src = get_tile(day_atlas, tile)
                else:
                    tile, cutoff = NIGHT[i]
                    src = get_tile(night_atlas, tile)
                if i in (11, 12, 22, 27, 28):
                    # Both plates have open sky at the upper edge. Give long
                    # text more height while keeping the landscape full-width.
                    factor = {11: .87, 12: .91, 22: .70, 27: .78, 28: .76}[i]
                    lowered = Image.new("L", (400, 300), 0 if night else 255)
                    h = round(300 * factor)
                    lowered.paste(src.resize((400, h), Image.Resampling.LANCZOS), (0, 300 - h))
                    src = lowered
                points, _ = convert(src, night, cutoff)
                comparisons = [(f"{i:02} {b['name']} selected {cutoff}", display(points, night))]
                for offset in (-24, 24):
                    other, _ = convert(src, night, cutoff + offset)
                    comparisons.append((f"{i:02} contrast {cutoff + offset}", display(other, night)))
                save_sheet(review / f"replacement-{i:02}.png", comparisons)
            else:
                packed = np.frombuffer(source.read(f"bg/{i:03}.bin"), dtype=np.uint8)
                points = np.unpackbits(packed).reshape(300, 400).astype(bool) != night
                points = clean(points)
            if i == 0:
                # Give long notes two generous white gutters. Keep both upper
                # lilies and the engraved bottom flourish, with a short,
                # 1-bit ornamental border where the plate has natural blank space.
                top = display(points, False).crop((0, 0, 400, 125))
                base = display(points, False).crop((0, 190, 400, 300))
                paper = Image.new("L", (400, 300), 255)
                paper.paste(top.resize((400, 32), Image.Resampling.LANCZOS), (0, 0))
                paper.paste(base.resize((400, 42), Image.Resampling.LANCZOS), (0, 258))
                points = clean(np.asarray(paper) < 163)
                b["zone"] = [14, 35, 372, 218]
            else:
                zone = clean_rect(points)
                if zone:
                    b["zone"] = zone
            x, y, w, h = b["zone"]
            if points[y:y+h, x:x+w].any():
                raise ValueError(f"{i} {b['name']}: ink in declared text zone")
            ink = points ^ night
            (dest / f"{i:03}.bin").write_bytes(np.packbits(ink, bitorder="big").tobytes())
            final = display(points, night)
            final.save(review / f"{i:02}-{b['name']}.png")
            sheets.append((f"{i:02} {b['name']}   {w} x {h} text zone", final))
            print(i, b["name"], b["zone"])
    (dest / "index.json").write_text(json.dumps(records, indent=2) + "\n", encoding="utf-8")
    for i in range(0, len(sheets), 6):
        save_sheet(review / f"artwork-{i // 6 + 1}.png", sheets[i:i+6])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("day_atlas", type=Path)
    parser.add_argument("night_atlas", type=Path)
    parser.add_argument("final_atlas", type=Path)
    parser.add_argument("--review", type=Path, default=ROOT / "build" / "art-review")
    args = parser.parse_args()
    args.review.mkdir(parents=True, exist_ok=True)
    build(args.archive, Image.open(args.day_atlas).convert("L"),
          Image.open(args.night_atlas).convert("L"),
          Image.open(args.final_atlas).convert("L"), args.review)

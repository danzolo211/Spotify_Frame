#!/usr/bin/env python3
"""Add public-domain verses to the firmware (Spotify_Frame/verses_more.h).

The text is the Berean Standard Bible, dedicated to the public domain, taken
word for word from eBible.org's engbsb_vpl.txt:

  python3 tools/add_scripture.py PATH/engbsb_vpl.txt

Nothing is typed by hand. A passage is used only if it reads as a whole on its
own (starts a sentence, ends one, quotation marks balanced) and is short enough
to set well on the frame; anything else is listed and left out.
"""
import json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LONGEST = 178
BOOKS = {"Genesis": "GEN", "Exodus": "EXO", "Numbers": "NUM", "Deuteronomy": "DEU", "Joshua": "JOS", "Ruth": "RUT", "1 Samuel": "1SA", "2 Samuel": "2SA",
         "1 Chronicles": "1CH", "2 Chronicles": "2CH", "Nehemiah": "NEH", "Job": "JOB", "Psalm": "PSA", "Proverbs": "PRO", "Ecclesiastes": "ECC",
         "Song of Songs": "SOL", "Isaiah": "ISA", "Jeremiah": "JER", "Lamentations": "LAM", "Daniel": "DAN", "Hosea": "HOS", "Joel": "JOE", "Micah": "MIC", "Nahum": "NAH",
         "Habakkuk": "HAB", "Zechariah": "ZEC", "Malachi": "MAL", "Matthew": "MAT", "Mark": "MAR", "Luke": "LUK", "John": "JOH", "Acts": "ACT", "Romans": "ROM",
         "1 Corinthians": "1CO", "2 Corinthians": "2CO", "Galatians": "GAL", "Ephesians": "EPH", "Philippians": "PHI", "Colossians": "COL",
         "1 Thessalonians": "1TH", "2 Thessalonians": "2TH", "1 Timothy": "1TI", "2 Timothy": "2TI", "Hebrews": "HEB", "Titus": "TIT", "Amos": "AMO", "James": "JAM",
         "1 Peter": "1PE", "2 Peter": "2PE", "1 John": "1JO", "3 John": "3JO", "Jude": "JUD", "Revelation": "REV"}
PASSAGES = {
 "peace": "Psalm 4:8; Psalm 131:2; Psalm 119:165; Proverbs 3:24; Isaiah 32:17; Isaiah 26:12; Isaiah 54:10; Exodus 14:14; Exodus 33:14; Numbers 6:26; Romans 5:1; Romans 14:19; 2 Thessalonians 3:16; Hebrews 4:9; Psalm 23:2; Psalm 127:2; Psalm 116:7; Isaiah 55:12; Luke 1:79; John 20:19; Job 11:18; Job 11:19; Psalm 85:8; Matthew 5:9; Mark 6:31; Psalm 3:5; Psalm 63:6",
 "love": "Song of Songs 8:7; Song of Songs 8:6; Song of Songs 2:4; Song of Songs 6:3; Song of Songs 3:4; Song of Songs 4:7; Jeremiah 31:3; 1 Corinthians 13:8; 1 Corinthians 13:6; 1 Corinthians 13:7; Colossians 3:14; 1 John 3:18; 1 John 4:12; 1 John 4:16; 1 John 3:1; Psalm 63:3; Psalm 36:5; Psalm 36:7; Psalm 136:26; Romans 12:10; 1 Peter 4:8; John 15:9; John 15:12; John 15:13; Ephesians 4:2; Ephesians 5:2; Ruth 1:16; Proverbs 10:12; Psalm 143:8; Isaiah 49:16; Isaiah 54:10; Galatians 5:14; 1 John 4:11; Proverbs 17:17; Psalm 86:15; Romans 13:10",
 "hope": "Psalm 130:5; Psalm 130:6; Psalm 39:7; Psalm 71:14; Psalm 33:22; Psalm 33:20; Lamentations 3:24; Lamentations 3:25; Lamentations 3:26; Romans 5:5; Romans 8:18; Romans 8:24; Romans 15:4; Hebrews 10:23; Hebrews 6:19; Isaiah 60:1; Isaiah 9:2; Job 19:25; Psalm 27:13; Psalm 27:14; Revelation 21:5; Titus 2:13; 1 Peter 1:3; Micah 7:7; Habakkuk 2:3; Psalm 31:24; Proverbs 23:18; Proverbs 24:14; Song of Songs 2:11; Song of Songs 2:12; 2 Corinthians 4:16; 2 Corinthians 5:17; 2 Corinthians 4:17",
 "joy": "Psalm 16:9; Psalm 90:14; Psalm 92:4; Psalm 95:1; Psalm 97:11; Psalm 98:4; Psalm 126:2; Psalm 126:3; Psalm 5:11; Psalm 68:3; Psalm 47:1; Isaiah 61:10; Isaiah 35:10; Isaiah 51:11; Habakkuk 3:18; John 15:11; John 16:22; John 16:24; Proverbs 15:13; Proverbs 15:30; Ecclesiastes 3:12; Ecclesiastes 9:7; Psalm 65:8; Psalm 113:9; 1 Peter 1:8; Luke 2:10; Psalm 4:7; Psalm 119:111",
 "comfort": "Psalm 23:4; Psalm 56:3; Psalm 56:8; Psalm 61:2; Psalm 86:7; Psalm 116:1; Psalm 119:50; Psalm 119:76; Psalm 145:14; Isaiah 40:1; Isaiah 40:11; Isaiah 49:13; Isaiah 51:12; Isaiah 66:13; Isaiah 25:8; Isaiah 46:4; 2 Corinthians 1:3; 2 Corinthians 1:4; Nahum 1:7; Deuteronomy 33:27; Matthew 11:29; Matthew 11:30; John 14:18; Psalm 121:3; Psalm 121:5; Psalm 121:7; Psalm 121:8; Psalm 138:3; Psalm 9:9; Matthew 10:31; Luke 12:7; Zechariah 2:8",
 "strength": "Psalm 28:8; Psalm 84:5; Psalm 105:4; Psalm 118:14; Psalm 138:8; Psalm 18:32; Psalm 18:29; Psalm 59:17; Isaiah 40:28; Habakkuk 3:19; Ephesians 6:10; Ephesians 3:16; 2 Samuel 22:33; Exodus 15:2; Deuteronomy 33:25; 2 Thessalonians 3:3; Colossians 1:11; Psalm 46:5; 2 Corinthians 12:10; 1 Chronicles 16:11; Proverbs 24:16; Psalm 73:23",
 "courage": "Psalm 27:3; Psalm 56:4; Psalm 56:11; Psalm 118:6; Psalm 112:7; Deuteronomy 31:8; Joshua 1:5; 1 Corinthians 16:13; Hebrews 13:6; Isaiah 35:4; Isaiah 51:7; Proverbs 28:1; Proverbs 3:25; 2 Chronicles 32:7; Daniel 10:19; Mark 5:36; Matthew 14:27; Acts 18:9; Romans 8:15; 1 Samuel 17:47",
 "faith": "Psalm 9:10; Psalm 13:5; Psalm 20:7; Psalm 31:14; Psalm 62:8; Psalm 125:1; Isaiah 7:9; Habakkuk 2:4; Mark 9:23; Matthew 17:20; Luke 17:6; John 11:25; John 11:40; John 20:29; Romans 10:17; Hebrews 11:6; Hebrews 12:2; 1 John 5:4; 2 Timothy 4:7; 1 Corinthians 2:9; Proverbs 30:5",
 "guidance": "Psalm 25:4; Psalm 25:5; Psalm 25:9; Psalm 37:23; Psalm 48:14; Psalm 73:24; Psalm 119:133; Psalm 139:10; Proverbs 16:9; Proverbs 20:24; Isaiah 30:21; Isaiah 42:16; Isaiah 58:11; Exodus 13:21; Micah 4:2; John 10:27; Psalm 5:8; Psalm 86:11; Psalm 43:3; 2 Thessalonians 3:5",
 "praise": "Psalm 8:1; Psalm 8:3; Psalm 19:2; Psalm 33:3; Psalm 34:1; Psalm 57:9; Psalm 66:1; Psalm 66:4; Psalm 69:34; Psalm 71:8; Psalm 92:1; Psalm 96:11; Psalm 96:12; Psalm 100:1; Psalm 100:2; Psalm 104:24; Psalm 104:33; Psalm 113:3; Psalm 148:3; Psalm 150:6; Isaiah 6:3; Isaiah 55:8; Habakkuk 2:20; Romans 11:36; Psalm 145:9; Psalm 65:11; Psalm 111:2",
 "prayer": "Psalm 5:3; Psalm 17:6; Psalm 17:8; Psalm 20:4; Psalm 66:20; Psalm 67:1; Psalm 90:12; Psalm 90:17; Psalm 141:2; Isaiah 65:24; Jeremiah 29:12; Jeremiah 29:13; Matthew 18:20; Matthew 6:8; Colossians 4:2; James 5:16; 1 John 5:14; Philippians 1:3; 1 Samuel 1:27; 3 John 1:2; Psalm 4:3; 1 Chronicles 4:10; Numbers 6:24",
 "promise": "Genesis 28:15; Genesis 9:13; Deuteronomy 7:9; Joshua 21:45; Joshua 23:14; Psalm 84:11; Psalm 103:12; Psalm 145:13; Isaiah 41:18; Isaiah 43:4; Isaiah 54:17; Isaiah 55:11; Isaiah 65:17; Jeremiah 31:25; Joel 2:25; Matthew 28:20; Romans 8:32; 2 Corinthians 1:20; 2 Peter 3:9; Hebrews 7:25; Revelation 3:20; Malachi 4:2; Zechariah 8:12",
 "wisdom": "Proverbs 2:6; Proverbs 4:18; Proverbs 9:10; Proverbs 11:25; Proverbs 12:25; Proverbs 15:1; Proverbs 15:23; Proverbs 16:24; Proverbs 19:21; Proverbs 25:11; Proverbs 27:9; Proverbs 31:10; Proverbs 31:26; Proverbs 31:28; Ecclesiastes 3:11; Ecclesiastes 7:8; Ecclesiastes 11:1; Ecclesiastes 11:7; Ecclesiastes 4:12; Matthew 6:21; Matthew 6:26; Matthew 6:28; James 1:19; James 3:17; Proverbs 13:12; Proverbs 27:19",
 "salvation": "Psalm 62:7; Psalm 98:3; Isaiah 1:18; Isaiah 44:22; Isaiah 53:5; Isaiah 9:6; John 1:5; John 1:14; John 1:16; John 5:24; John 8:36; John 10:11; John 10:28; Acts 4:12; Romans 8:1; Romans 5:1; Ephesians 2:4; Ephesians 2:10; Colossians 1:13; 1 John 1:9; Luke 19:10; Luke 24:6; Matthew 1:23; Galatians 2:20; 2 Corinthians 5:21",
 "water": "Psalm 42:1; Psalm 42:7; Psalm 65:7; Psalm 77:19; Psalm 95:5; Psalm 98:7; Psalm 104:25; Isaiah 12:3; Isaiah 43:16; Isaiah 44:3; Isaiah 48:18; Isaiah 55:1; Isaiah 58:11; Habakkuk 2:14; John 4:14; John 7:38; Psalm 1:3; Psalm 36:9; Jeremiah 17:8; Revelation 21:6; Revelation 22:17; Psalm 33:7; Amos 5:24",
}

# True words, but odd or heavy alone on a bedside table, or the same as another verse here.
NOT_ALONE = set("""Mark 6:31; Song of Songs 8:7; Song of Songs 3:4; 1 Corinthians 13:8; Job 11:18; Job 11:19; Psalm 85:8; Proverbs 10:12;
Deuteronomy 33:27; Proverbs 24:16; Isaiah 35:4; Isaiah 51:7; 2 Chronicles 32:7; 1 Samuel 17:47; Isaiah 7:9; Isaiah 51:11; 1 Chronicles 16:11;
Proverbs 28:1; Psalm 113:9; Psalm 5:8; Joel 2:25; Isaiah 43:4; Isaiah 48:18; Isaiah 66:13; Proverbs 31:10; Psalm 18:29""".replace("\n", " ").split("; "))
# Headings and musical directions that the plain-text file runs into verse 1 or the last verse.
HEADING = re.compile(r"^(For the choirmaster\. ?|According to Gittith\. ?|A (Psalm|song|Maskil)( of [^.]*)?\. ?|Of David[^.]*\. ?)+| ?For the choirmaster\. With stringed instruments\.$")

def load(path):
    out = {}
    for line in Path(path).read_text(encoding="utf-8-sig").splitlines():
        m = re.match(r"(\w{3}) (\d+):(\d+) (.*)", line)
        if m: out[f"{m[1]} {m[2]}:{m[3]}"] = m[4].strip()
    return out

def whole(t):
    """The verse as a passage of its own, or the reason it cannot be one."""
    t = HEADING.sub("", re.sub(r"\s+", " ", t).strip())
    t = re.sub(r"— (?=\w)", "—", t)
    if t.count("“") != t.count("”"):            # speech that began or ends in another verse
        if t.startswith("“") and t.count("“") == t.count("”") + 1: t = t[1:]
        elif t.endswith("”") and t.count("”") == t.count("“") + 1: t = t[:-1]
        else: return None, "quotation"
    if t.startswith("“") and t.endswith("”") and t.count("“") == 1: t = t[1:-1]
    if not re.match(r"[“‘]?[A-Z]", t): return None, "starts mid-sentence"
    if not re.search(r"[.!?][”’]?$", t): return None, "ends mid-sentence"
    if len(t) > LONGEST: return None, "long"
    return t, None

def main():
    bible = load(sys.argv[1])
    have = {json.loads(l)["r"] for l in (ROOT / "Spotify_Frame/data/verses.jsonl").read_text(encoding="utf-8").splitlines()}
    rows, left, seen = [], [], set(have)
    for cat, refs in PASSAGES.items():
        for ref in refs.split("; "):
            book, at = ref.rsplit(" ", 1)
            if ref in seen or ref in NOT_ALONE: continue
            seen.add(ref)
            text = bible.get(f"{BOOKS[book]} {at}")
            if not text: left.append((ref, "not found")); continue
            t, why = whole(text)
            rows.append((ref, t, cat)) if t else left.append((ref, why))
    out = ["#pragma once", "// Berean Standard Bible (public domain). Made by tools/add_scripture.py; do not edit.",
           "// Append only: a favourite is remembered by its position.", "struct MoreVerse { const char *ref, *text, *cat; };", "static const MoreVerse MORE_VERSES[] = {"]
    out += ["  {%s, %s, \"%s\"}," % (json.dumps(r), json.dumps(t, ensure_ascii=False), c) for r, t, c in rows] + ["};"]
    (ROOT / "Spotify_Frame/verses_more.h").write_text("\n".join(out) + "\n", encoding="utf-8")
    print(len(rows), "verses added;", "left out:", "; ".join(f"{r} ({w})" for r, w in left))

if __name__ == "__main__": main()

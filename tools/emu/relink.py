"""Relink emulator releases from captured public Arduino objects (Windows)."""

import argparse
import json
from pathlib import Path
import re
import subprocess

from fixtures import ROOT, WORK, migration

LINK = WORK / "relink"
STAGE = WORK / "staging"
NAME = "Spotify_Frame.ino"


def split_recipe(recipe):
    return [part.strip('"') for part in re.findall(r'"[^"]*"|[^\s"]+', recipe)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture-clock", action="store_true",
                        help="Seed a fixed test clock, without contacting an SNTP server.")
    args = parser.parse_args()
    commands = {Path(row["file"]).name: row["arguments"] for row in
                json.loads((LINK / "compile_commands.json").read_text(encoding="utf-8-sig"))}
    recipes = dict(line.split("=", 1) for line in
                   (LINK / "properties.txt").read_text(encoding="utf-8-sig").splitlines()
                   if line.startswith(("recipe.c.combine.pattern=", "recipe.objcopy.bin.pattern=")))
    objects = sorted(LINK.glob("sketch/**/*.o")) + sorted(LINK.glob("libraries/**/*.o"))
    if not objects or not (LINK / "core/core.a").is_file():
        raise SystemExit("The isolated public object snapshot is incomplete.")

    def compile_object(source, include, override_text=None):
        copy = LINK / "source" / source
        if override_text is not None:
            copy = LINK / "source" / "emu_ntp.cpp"
            copy.write_text(override_text, encoding="utf-8")
        argv = list(commands[source])
        # Redirect build response files, sketch headers, source and object output.
        build_path = str(ROOT / "build/firmware")
        original_sketch = str(ROOT / "Spotify_Frame")
        argv = [argument.replace(build_path, str(LINK)).replace(
            original_sketch, str(LINK / "source")) for argument in argv]
        argv[-3] = str(copy)
        argv.insert(1, "-I" + str(include))
        subprocess.run(argv, cwd=LINK, check=True)

    if args.fixture_clock:
        source = (LINK / "source/netmgr.cpp").read_text(encoding="utf-8")
        public_servers = '"pool.ntp.org", "time.nist.gov", "time.google.com"'
        if source.count(public_servers) != 1:
            raise SystemExit("The source snapshot no longer has the expected SNTP arguments.")
        source = "#include <sys/time.h>\n" + source
        pos = source.index("configTzTime(")
        end = source.index(";", pos)
        source = (source[:pos] + "timeval fixtureClock{1796083200, 0};\n  "
                  + "settimeofday(&fixtureClock, nullptr)" + source[end:])
        compile_object("netmgr.cpp", STAGE / "1", source)

    for sequence in (1, 2, 3):
        stage = STAGE / str(sequence)
        compile_object("ota.cpp", stage)
        link = []
        for part in split_recipe(recipes["recipe.c.combine.pattern"]):
            if part == "{object_files}":
                link.extend(str(obj) for obj in objects)
            elif part == "{archive_file_path}":
                link.append(str(LINK / "core/core.a"))
            else:
                link.append(part.replace(str(LINK) + "/" + NAME, str(stage / NAME)))
        # A response file avoids the Windows process command length limit.
        response = LINK / "link.rsp"
        response.write_text("\n".join(f'"{part.replace(chr(92), "/")}"' for part in link[1:]),
                            encoding="utf-8")
        subprocess.run([link[0], "@" + str(response)], cwd=LINK, check=True)
        conversion = [part.replace(str(LINK) + "/" + NAME, str(stage / NAME))
                      for part in split_recipe(recipes["recipe.objcopy.bin.pattern"])]
        subprocess.run(conversion, cwd=LINK, check=True)
        app = (stage / (NAME + ".bin")).read_bytes()
        migration.image_bytes(app, app=True, standalone=True)
        metadata = json.loads((stage / "build.json").read_bytes())
        if app.count(metadata["marker"].encode("ascii")) != 1:
            raise SystemExit(f"Sequence {sequence} is missing its staging marker.")
        print(f"Staging app {sequence}: {len(app)} bytes, SHA-256 {migration.sha256(app)}")


if __name__ == "__main__":
    main()

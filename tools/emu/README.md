# The bench

The exact file in `firmware/` on [Espressif's own emulator](https://github.com/espressif/esp-emulator), installed by the real
`Install.ps1` through the real esptool, with a pretend panel (`panel/`), button, Wi-Fi, clock and internet. It runs in a
sealed network, so nothing can reach the real services.

    node tools/emu/bench.mjs install    the evening itself: back up, install, first checks, both codes, power cut
    node tools/emu/bench.mjs phones     a story arrives pixel for pixel, survives a power cut, gets a heart
    node tools/emu/bench.mjs rescue     the cable comes out while writing; second try; undo; restore
    node tools/emu/bench.mjs odd        startup code from another version: keep it, then replace it
    node tools/emu/bench.mjs air        updates over Wi-Fi: bad signature, cut short, damaged, good, power cut on trial
    node tools/emu/bench.mjs music      an impostor gets no Spotify sign-in; an expired one holds back no update

Each takes two to seven minutes and they can run side by side. Linux, with user namespaces, PowerShell and Node 22.

| Setting | What it points at |
|---|---|
| `GF_EMU` | `esp-emu` 1.3.0 |
| `GF_PARTS` | a folder with `panel.wasm` (build `panel/` for `wasm32-unknown-unknown`) and the emulator's own `pushbutton.wasm` |
| `GF_OLD` | a folder with a made-up `secrets.h` and `flash.bin`, 16 MB, holding an older version built with it |
| `GF_PYHOME` | a `GRACEFRAME_HOME` made by `Install.ps1 -Prepare`, with a throwaway signing key |
| `GF_SHOTS` | optional: where to put pictures of the glass |

**What it cannot show:** real ink, real timing on real glass, real radio, heat, or a real USB cable.

One thing differs from the shipped file: `trust.py` swaps the key of one public certificate authority for the bench's own, so
the frame's certificate checks run for real against pretend servers.

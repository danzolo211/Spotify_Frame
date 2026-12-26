# Looking after Grace Frame

For whoever opens this next, probably you in six months.

## How it fits together

**The phone is the studio, the frame is the stage.** A phone draws a story, packs it as a small film of 1-bit pictures
(a *reel*), seals it with the frame's private key, and leaves it at one of two public mailboxes. The frame collects it,
checks it, keeps it, and plays it when the moment is right. The phone's preview plays the same bytes. A new story is
therefore a change to a web page, never to the frame.

| Folder | What it is |
|---|---|
| `Spotify_Frame/` | The frame's program. `stage.cpp` decides what is shown, `reel.cpp` checks and plays, `relay.cpp` talks to the phones, `ota.cpp` updates |
| `studio/` | Drawing, lettering, photographs, reels. Shared by both apps |
| `send/`, `keep/` | The app that sends and the app that keeps |
| `demo/` | All of it in one page, with nothing sent anywhere |
| `twin/` | The real program compiled for a computer, with a pretend panel, router, Spotify and mailbox. The behaviour tests |
| `tools/emu/` | The exact shipped file on Espressif's emulator, installed by the real installer |
| `firmware/` | The shipped file. Private values are blanks that the installer fills in |
| `tools/install/`, `Install.ps1` | The installer |

## Changing the apps or a story

Edit `studio/`, `send/` or `keep/`, then run `node tools/studio/stamp.mjs` so phones notice the change, and push to `main`.
Look first: `python -m http.server 8000`, then http://localhost:8000/demo/

## Changing the frame's program

1. Edit `Spotify_Frame/`, then `tools/build_firmware.sh 2.2.3`. It downloads the exact tested compiler and libraries, and
   writes `firmware/`.
2. Run the tests below.
3. Try it on a frame over USB with `Install.ps1`.
4. Commit and push to `main`. Then `Install.ps1 -Release` asks whether you saw it work, signs it, and puts it online.

The frame looks for updates every few hours if automatic updates are on, or when someone taps **Check for updates** on its
own page. It accepts only a file signed by the key on your laptop, with a higher number than its own. It writes the update
beside the running program and tries it. Unless Wi-Fi, the clock, the mailbox and the glass all work within two minutes, and
Spotify too if it worked before, it goes back by itself and won't try that number again. To offer the same program once more, run
`-Release` again: it gets the next number.

**From far away**, your own app shows under **Frame** which version and update number the frame runs.


### A supervised OTA trial before physical verification

Use `powershell -NoProfile -ExecutionPolicy Bypass -File .\Install.ps1 -TrialRelease` only beside the frame on the same Wi-Fi, with the original laptop and installation record. It checks the frame identity and OTA status, requires typing `TRIAL`, and signs an explicit unverified-trial record, not a physical pass. The existing signed update channel is used. Open the frame's Settings and check for updates. Verify the actual display, messaging and restart before considering the candidate accepted. Automatic rollback detects boot/connectivity failures, not visual quality. If a visually bad trial leaves the frame online, re-offer the previously verified firmware from its original branch using `-Release` and a new update number; otherwise USB recovery may be required.

## The signing key

It lives in `%LOCALAPPDATA%\GraceFrame\Maintenance` on your laptop, and its password opens only in your Windows account.
It was never sent anywhere. `Install.ps1 -Prepare` offers to copy both to the clipboard for a password manager, and these do it any time:

| | |
|---|---|
| Copy the key to the clipboard, to save as a note | `powershell -ExecutionPolicy Bypass -File .\Install.ps1 -KeyBackup` |
| Bring it back on a new laptop | `powershell -ExecutionPolicy Bypass -File .\Install.ps1 -KeyRestore` |

On a new laptop, first get the project as in [INSTALL.md](INSTALL.md) (only the lines before `cd $place`), then `-KeyRestore`, then
`-Release` works as before. If the key is lost, the frame keeps working and stays on its version, until it is installed over USB again
with a new key. If it was stolen, do the same: a frame installed again trusts only the new one.

## Limits the frame keeps

The panel's maker states about 1,000,000 refreshes or 5 years, 0 to 50 °C, and at least one refresh a day.

| | |
|---|---|
| Small steps in a moving story | at most 40 a story, 160 an hour, 900 a day. After that, finished pictures only |
| Length of a story | 90 seconds, 48 pictures |
| A short story on the glass | the performance, a three-second closing beat, then Scripture; queued stories are spaced by at least 90 seconds |
| Photographs, notes, cards and paged letters | selected hold time (four hours by default) |
| After a story | a full Scripture refresh; other animated cards with more than 8 small steps get a settling full refresh |
| Night | new stories wait for the morning, except one marked for the night |
| Temperature | no small steps when the chip is below 18 °C or above 72 °C |
| Music | a story borrows the glass for at most 8 minutes, then the song comes back |

Moving stories and four-tone photographs are off until someone in front of the glass turns them on. No phone and no
message can turn them on from far away.

## When something changes in the world

- **New router or password.** The frame shows its setup screen when it can't find its network. Join **GraceFrame-Setup**.
- **Spotify asks for a new sign-in.** `python tools/spotify_auth.py --id … --secret … --device graceframe.local`
- **A mailbox closes.** The two are ntfy.hostux.net and ntfy.adminforge.de, run by volunteers. They hold sealed envelopes
  for twelve hours and can't open them. If one stops, everything goes through the other by itself. If both stop, verses,
  scenes, music and everything kept on the frame carry on, and updates still arrive, so new ones can be sent from afar:
  `RELAY_URLS` in `config.h`, `RELAYS` in `studio/line.js`, and `connect-src` at the top of `send/index.html` and
  `keep/index.html`. The project's own ntfy.sh won't do: since 16 December 2026 it refuses messages from web pages.
  Others are listed at https://docs.ntfy.sh/integrations/.
- **GitHub Pages closes.** Apps already on the phones open from their own copy. The address is in `config.h` (`APP_URL`) and
  `install.py` (`UPDATES`).
- **A phone is lost.** Make a new key on the frame's own page, under **Settings**. Both phones then need the new code.

## Tests

| | |
|---|---|
| `node --test twin/spotify.test.mjs` | music: 19 checks |
| `node --test twin/moments.test.mjs` | arriving, waiting, power cuts, bad messages, a mailbox that fails: 28 |
| `node --test twin/house.test.mjs` | long runs, outages, wear limits: 12 |
| `node --test twin/apps.test.mjs` | both apps in a browser against the frame's program: 10 |
| `node --test twin/home.test.mjs` | the page on the Wi-Fi: 3 |
| `python -m unittest` in `tools/install` and `tools/release` | installer, publishing and signing: 46 and 6 |
| `node tools/emu/bench.mjs install` (also `phones`, `rescue`, `odd`, `air`, `music`) | the shipped file, on the emulator |

`.github/workflows/windows.yml` runs the installer tests and the commands from INSTALL.md on a real Windows computer after every
change to them. `twin/build.sh Spotify_Frame OUTPUT` builds the twin; the first lines of each test name the settings it reads.

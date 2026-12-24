# Grace Frame

A small e-ink picture frame, made for one person. When she plays Spotify it shows the song. When the music stops it goes
back to a verse over an engraving. And now and then two sparrows turn up with something from him.

![The sending phone, the frame, and the keeping phone](demo/pictures/demo.webp)

| | |
|---|---|
| **Try it** | `python -m http.server 8000`, then http://localhost:8000/demo/ for the frame with both phones, or [/demo/gallery.html](demo/gallery.html) for everything it can show. Nothing is sent anywhere |
| **Install it** | [INSTALL.md](INSTALL.md) |
| **Look after it** | [MAINTENANCE.md](MAINTENANCE.md): how it fits together, updates, limits, tests |
| **Build one** | [WIRING.md](WIRING.md), then [BUILD_Stand_Assembly.md](BUILD_Stand_Assembly.md) |
| **The card that goes with it** | [For_Emily.pdf](For_Emily.pdf), 5 × 7 inches, two sides |

## What it does

- **Moving pictures that end still.** Thirteen short stories with the same two birds, drawn in small steps and finished as a
  picture worth leaving up. Each works just as well if nobody saw it move.
- **Your words, your way.** A tag on the branch, a postcard, letterpress, a letter with pages, your own handwriting
  stroke by stroke, or a photograph developed for e-ink with faces first.
- **A day of its own.** Goodnight under that night's real moon, good morning from the same branch, 419 verses, 30 engravings,
  and now and then a picture from months ago.
- **A tree** that grows a leaf for everything sent.
- **Private.** Everything is sealed on the phone with a key made by the frame and shown only on its glass.
- **Truthful.** *Sent*, *on the frame* and *shown* are different things, and the app says which one it is.
- **It works alone.** Without internet it shows its verses, its scenes and everything already sent.

## The parts

ESP32-S3 (16 MB flash, 8 MB PSRAM), Waveshare 4.2-inch black and white e-paper (400 × 300), a printed stand, any USB-C charger.

## Credits

Verses from the New International Version (1984) are for this one personal, non-commercial frame. The other 284 are from the
[Berean Standard Bible](https://berean.bible), which is in the public domain. Lettering and typefaces are under the SIL Open Font
License, with their licences beside them in `studio/fonts/`. Face finding is [pico.js](https://github.com/tehnokv/picojs) (MIT) and code
reading is [jsQR](https://github.com/cozmo/jsQR) (Apache 2.0), both running on the phone. Sample photographs are by NASA, which does not
endorse this.

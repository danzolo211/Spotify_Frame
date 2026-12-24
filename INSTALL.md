# Installing Grace Frame

You need the frame, a Windows laptop, and a USB-C cable that carries data. Many charging cables don't.
Your Wi-Fi details, Spotify sign-in, settings, verses and favourites stay on the frame.

**The stand.** In the V3 stand the power socket on the back carries power only. To install over USB, take the display out of
the bezel and plug the cable into the ESP32 board itself. So install before closing the stand if you can. After this once,
updates arrive over Wi-Fi and it never needs opening again.

## At home, with internet

**1. Get the project onto the laptop.** In PowerShell:

```powershell
cd ([Environment]::GetFolderPath('Desktop'))
git clone -b claude/relaxed-galileo-0cwp3m https://github.com/danzolo211/Spotify_Frame.git GraceFrame
cd GraceFrame
```

Use a new folder like this one, next to the old project. The installer then finds your existing `secrets.h` by itself.

**2. Put the two phone apps online.** They are served from the `main` branch, so nothing works from a phone until this is done.
The old `send-note.html` stops working at the same moment.

```powershell
git push origin claude/relaxed-galileo-0cwp3m:main
```

After a minute or two, https://danzolo211.github.io/Spotify_Frame/demo/ should open.

**3. Get everything ready.** This needs Python 3.10 to 3.14 from [python.org](https://www.python.org/downloads/), the ordinary 64-bit version.

```powershell
powershell -ExecutionPolicy Bypass -File .\Install.ps1 -Prepare
```

It ends with **Ready**. If it says no `secrets.h` was found, add `-Secrets "C:\path\to\secrets.h"`.

**4. Check the Wi-Fi name in `secrets.h`** if you know theirs. Settings already saved on the frame win over the file,
and a frame that can't find a known network shows its own setup screen, so this is a convenience.

## At the frame

Close the Arduino IDE. Connect the laptop to the ESP32 board's own USB socket, and put the laptop on the same Wi-Fi the frame uses.

```powershell
cd (Join-Path ([Environment]::GetFolderPath('Desktop')) 'GraceFrame')
powershell -ExecutionPolicy Bypass -File .\Install.ps1
```

It finds the frame, copies its whole memory to the laptop, checks that it really is Grace Frame, and asks you to type
`INSTALL`. Then it writes the new program beside the old one, compares every byte, and restarts the frame. No internet is
needed for this part. Most of the wait is the backup, usually 3 to 8 minutes.

If it asks to **replace the startup code**, answer `y`. That is what lets the frame undo a bad wireless update by itself.
Keep the cable in while it writes.

When the frame is back, answer `y` to go through the first checks together.

## The first checks

About ten minutes. To run them again: `powershell -ExecutionPolicy Bypass -File .\Install.ps1 -Tour`

| | What happens | What to look for |
|---|---|---|
| 1 | A test card | Fine lines separate, even black, all four edges visible |
| 2 | The card in four tones | Two clear, even greys. If not, answer `n`: photographs use fine dots instead |
| 3 | Two birds move, step by step | Calm, no heavy flashing, a clean last picture. If not, answer `n`: stories arrive as finished pictures |
| 4 | Your phone | Send something small. It appears on the glass and your app says when |
| 5 | Their phone | The same picture is in their app. With notifications on, the next one makes the phone buzz |
| 6 | Spotify | The song shows, keeps time, and gives way to a verse after you stop |
| 7 | Power | Unplug, wait five seconds, plug it in where it will live. It comes back alone |

Steps 2 and 3 decide whether the two experimental display modes are switched on. Everything else works without them, and
both can be changed later on the frame's own page, under **Settings**. It is worth looking again the next day: if a faint
trace of an old picture stays on the glass, switch **Moving stories** off.

## The two phones

The frame draws a private code on its own glass. That code is the only key, so don't photograph it for anyone.
The first checks show each code when it is needed. Any other time, on the same Wi-Fi, open http://graceframe.local,
choose **Moments**, and tap **For the person who lives here** or **For the person who sends**. It stays for three minutes.

Scan with the camera and open the page. Then:

- **iPhone:** in Safari, Share → **Add to Home Screen**. Open it from the new icon. Notifications only work from there.
- **Android:** in Chrome, menu → **Add to Home screen** or **Install app**.

If the app opened from the icon asks to be paired again, show the code again and tap **Scan the code** inside it.

If the board's small BOOT button is within reach in your stand, it does things too: a tap shows the last picture again, a
second leaves a heart, four seconds shows the code.

**One more switch.** On http://graceframe.local, under **Settings**, turn on automatic updates. Then you can improve the frame
from anywhere, and only with a file signed on your laptop.

There is also a page for anyone on the same Wi-Fi, with verses, scenes, music and Wi-Fi settings: http://graceframe.local

## Going back

| | |
|---|---|
| Return to the earlier program, keep all settings | `powershell -ExecutionPolicy Bypass -File .\Install.ps1 -Undo` |
| Make every byte the way it was before | `powershell -ExecutionPolicy Bypass -File .\Install.ps1 -Restore` |
| Look and back up, change nothing | `powershell -ExecutionPolicy Bypass -File .\Install.ps1 -Check` |

Backups are in `%LOCALAPPDATA%\GraceFrame\Recovery`. They contain Wi-Fi and Spotify details, so keep them to yourself.
If the board ever dies, connect a new one of the same kind and run `-Restore`: it asks whether the new board takes the old
one's place, and both phones stay connected.

## If something isn't right

**The frame isn't found.** Try another cable first. Then hold **BOOT**, tap **RESET**, let go of **BOOT**, and run it again
with `-ByHand`. If two devices are listed, choose by number, or add `-Port COM6`.

**It stopped while writing.** Nothing is lost. Run the same command again. If that stops early, run `-Restore`.

**The glass stays as it was for two minutes.** Unplug the frame and plug it in again.

**"Let's get connected" on the glass.** It needs this home's Wi-Fi. On a phone, join **GraceFrame-Setup** and choose the
2.4 GHz network.

**The laptop can't reach `graceframe.local`.** Some routers block names like this. Find the frame's number in the router's
list and add `-Address 192.168.1.23`.

**A picture says "on its way" and doesn't appear.** During quiet hours it waits for the morning, unless
you marked it for the night. Your app keeps *sent*, *on the frame* and *shown* apart, with the time.

**The phone doesn't buzz.** On iPhone the app must be opened from its home-screen icon, and notifications allowed there.

**Spotify never shows.** Play something for ten seconds. If it still doesn't, connect Spotify again from the laptop:
`python tools\spotify_auth.py --id YOUR_APP_ID --secret YOUR_APP_SECRET --device graceframe.local`

**If the storage is empty.** The installer refuses a frame with no verses in its storage, because that usually means the
wrong board. If you have any backup, `-Restore` it. Without one, open `Spotify_Frame` in the Arduino IDE, use the
[LittleFS upload plugin](https://github.com/earlephilhower/arduino-littlefs-upload) to write the `data` folder, then
install again.

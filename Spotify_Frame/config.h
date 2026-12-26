// ============================================================
//  GraceFrame — everything you might want to personalize
// ============================================================
#pragma once
#include <Arduino.h>
#if __has_include("bench.h")   // test builds only
#include "bench.h"
#endif

// ---------- her ----------
// The name shown on greetings & special days (change any time in the app).
#define HER_NAME        "Emily"
#define ADD_QUOTES      true          // wrap verses in quotation marks

// Special dates: {month, day, title, message} — shown from 7am to noon.
// Keep messages warm and encouraging. Add/remove your own.
struct SpecialDate {
  uint8_t month, day;
  const char* title;
  const char* message;
};
static const SpecialDate SPECIAL_DATES[] = {
  { 1,  1, "Happy New Year",   "A fresh page, and grace for every line of it." },
  { 7, 10, "The Day We Met",   "I'm so grateful for the day we met!! I was never the same since." },
  { 8, 15, "Happy Birthday!",  "The world shone a little brighter since the day you were born." },
};


// POSIX timezone string (default: US Eastern).
// Central: "CST6CDT,M3.2.0,M11.1.0"  Mountain: "MST7MDT,M3.2.0,M11.1.0"
// Pacific: "PST8PDT,M3.2.0,M11.1.0"  Arizona:  "MST7"
#define TIMEZONE        "EST5EDT,M3.2.0,M11.1.0"

// ---------- behavior defaults (all changeable live in the app) ----------
#define DEF_VERSE_MIN    20   // minutes between verses
#define DEF_IDLE_MIN     3    // minutes of Spotify silence before verses return
#define DEF_SPOTIFY_ON   true // follow Spotify when the linked account is playing
#define DEF_PROGRESS_S   10   // Now-Playing timer update seconds (0 = frozen).
                              // The elapsed time is interpolated locally between
                              // Spotify polls, so it stays truthful even though
                              // the panel only repaints this often. Ordinary
                              // timer/bar updates are no-blank differential
                              // partials.
                              // Cadence is floored to 10s to keep movement gentle.
#define MIN_PROGRESS_S   10
#define DEF_QUIET_START  23   // hour the screen goes still for the night
#define DEF_QUIET_END    7

// ---------- e-ink protection ----------
#define PARTIALS_BEFORE_FULL  30     // fast refreshes before a deep clean
#define FULL_EVERY_MS         1800000UL // ...or at most every 30 minutes
#define MIN_REFRESH_GAP_MS    3000   // never refresh faster than this
// The library would wait 120 s for a stalled handshake, exactly as long as the watchdog does.
#define TLS_HANDSHAKE_S       8
#define EPD_PARTIAL_POWER_HOLD_MS 15000UL
                                     // keep panel drive rails up across active
                                     // lyric/progress partials; powering down
                                     // after every tiny strip update can make
                                     // unrelated glass visibly pulse
#define TRACK_STABLE_MS       2500   // song must survive this long to be drawn
                                     // (skip-storms never touch the panel)

// ---------- Spotify polling ----------
#define POLL_ACTIVE_MS   2500    // active song state, especially pause/play, should feel prompt
#define POLL_IDLE_MS     5000    // how fast music is noticed when nothing's on
                                 // (kept snappy so Now Playing appears promptly)
#define PROGRESS_JITTER_MS 3000  // ignore small Spotify poll jitter; snap only on real seeks

// ---------- live synced lyrics (LrcLib) ----------
// A single current line, centered under the album art, advanced in time with the
// song. Lyric changes clean only this lyric band through white so old glyphs
// cannot remain. Ordinary timer ticks use a no-blank differential partial, and
// no partial powers the panel down immediately, so lyric refreshes cannot make
// the timestamp/progress strip disappear.
#define LYRIC_BAND_X    0
#define LYRIC_BAND_Y    199
#define LYRIC_BAND_W    400
#define LYRIC_BAND_H    36
#define NP_BAR_STRIP_X  0
#define NP_BAR_STRIP_Y  266
#define NP_BAR_STRIP_W  400
#define NP_BAR_STRIP_H  34
#define NP_BAR_BOX_X    16
#define NP_BAR_BOX_Y    266
#define NP_BAR_BOX_W    368
#define NP_BAR_BOX_H    14
#define NP_TIME_LEFT_X  16
#define NP_TIME_LEFT_Y  282
#define NP_TIME_LEFT_W  80
#define NP_TIME_LEFT_H  18
#define NP_FILL_X       20
#define NP_FILL_Y       269
#define NP_FILL_MAX_W   360
#define NP_FILL_H       8
#define NP_FILL_EDGE_OVERLAP 8
// The Now-Playing timer/bar refreshes on its own cadence (progressS, floored to
// MIN_PROGRESS_S), fully independent of lyric density. To keep that scheduled
// update from ever landing on a lyric line change, a due tick yields while a lyric
// change is within this guard window -- but never longer than PROGRESS_MAX_DEFER_MS,
// so the timer can never starve during a dense lyric run and then jump the fill
// forward when the lyrics thin out. See progressTick() in Spotify_Frame.ino.
#define PROGRESS_LYRIC_GUARD_MS 700      // keep timer updates this far from a lyric change
#define PROGRESS_MAX_DEFER_MS   2000     // ...but defer a due tick at most this long

#define LYRIC_MIN_GAP_MS        900      // min ms between clean strip repaints
#define LYRIC_FETCH_TIMEOUT_MS  8000     // body-read cap (matches the Spotify client;
                                         // 3s was too short to read a ~10KB TLS body and
                                         // the parse timed out -> "no lyrics")
#define LYRIC_MAX_LINES         240      // hard bound on stored lines
#define LYRIC_BUF_BYTES         12288    // PSRAM text buffer for one song's lyrics
#define DEF_LYRIC_LEAD_MS       1100     // paint this early so the e-ink transition
                                         // finishes at the lyric timestamp
#define LYRIC_MAX_TRIES         3        // fetch attempts before giving up (backoff)
#define LYRIC_RETRY_MS          10000    // wait between failed fetch attempts
#define LYRIC_USER_AGENT        "GraceFrame/1.0 (https://github.com/graceframe)"

// ---------- network ----------
#define MDNS_NAME        "graceframe"   // app lives at http://graceframe.local
#define AP_NAME          "GraceFrame-Setup"

// ---------- the two phones ----------
// Where the apps are published, and what carries sealed messages between them
// and the frame. Both must match studio/line.js.
#define APP_URL          "https://danzolo211.github.io/Spotify_Frame/"
#define RELAY_URLS       {"https://ntfy.hostux.net", "https://ntfy.adminforge.de"}

// ---------- moments ----------
#define BUTTON_PIN       0       // the BOOT button: tap = show it again,
                                 // 1 s = a heart, 4 s = pair a phone
#define MOMENT_APART_S   90      // the least time one keeps the glass before the next
#define MOMENT_MUSIC_MS  480000UL  // with music playing, give it back after 8 minutes
#define MOTION_PER_HOUR  160     // partial refreshes spent on stories, at most
#define MOTION_PER_DAY   900
#define STORY_REST_MS    3000    // brief final picture, then return to Scripture/music
#define SETTLE_MS        12000   // after a story: one clean refresh of its last picture

// ---------- e-paper wiring (ESP32-S3) ----------
#define EPD_CS    10
#define EPD_DC    11
#define EPD_RST   12
#define EPD_BUSY  13
#define EPD_SCK   14
#define EPD_MOSI  21

// ---------- panel ----------
// Waveshare 4.2" V2 (SSD1683 / GDEY042T81) is the default.
// If the screen stays blank or scrambled, comment the first line and
// uncomment the second (older UC8176 / GDEW042T2 panel).
#define PANEL_GDEY042T81
// #define PANEL_GDEW042T2

#define SCREEN_W 400
#define SCREEN_H 300

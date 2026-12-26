/* =====================================================================
   GraceFrame — an e-ink frame that shows what she's listening to,
   and speaks Scripture over her day when the music stops.

   ESP32-S3 + Waveshare 4.2" e-paper (400x300)

   Modes
     SPOTIFY  music is playing: album art, title, artist, progress
     VERSE    rotating NIV verses over hand-drawn backgrounds
     NOTE     a note sent from the phone app
     SPECIAL  birthdays / anniversaries, shown in the morning

   The phone app lives at  http://graceframe.local
   Full setup guide in ../README.md — wiring in ../WIRING.md

   Libraries (Library Manager): GxEPD2, Adafruit GFX, ArduinoJson,
   TJpg_Decoder. Board: "ESP32S3 Dev Module", PSRAM: "OPI PSRAM",
   Flash Size: 16MB, Partition: "16M Flash (3MB APP/9.9MB FATFS)".
   ===================================================================== */

#include <Arduino.h>
#include <WiFi.h>
#include <LittleFS.h>
#include <time.h>
#include "esp_task_wdt.h"
#include "esp_heap_caps.h"
#ifdef CONFIG_IDF_TARGET_ESP32S3
#include <mbedtls/platform.h>
#endif

#include "config.h"
#include "state.h"
#include "util.h"
#include "epaper.h"
#include "render.h"
#include "verses.h"
#include "bgs.h"
#include "spotify.h"
#include "lyrics.h"
#include "netmgr.h"
#include "webapi.h"
#include "relay.h"
#include "stage.h"
#include "private_config.h"
#include "ota.h"
#include <Preferences.h>

// ------------------------------------------------------------ locals
static uint32_t nextPollAt = 0;
static String committedTrack = "";
static String pendingTrack = "";
static uint32_t pendingSince = 0;
static Track pendingInfo;
static uint32_t lastBarPush = 0;
static uint32_t lastCleanStripPush = 0;
static int shownBarFillW = -1;
static String shownElapsedText = "";
static uint8_t shownProgressStrip[(SCREEN_W / 8) * NP_BAR_STRIP_H];
static bool artValid = false;
static bool prevPlaying = false;
static bool spotifyLivePlaying = false;  // latest successful poll, even before screen commit
// Live-lyric display tracker. lyrShownIdx: -3 = band blank, -4 = instrumental note,
// >=-1 = the line index currently on the glass. (Kept at file scope so commitTrack
// can reset it in lock-step with lyricsOnNewTrack.)
static int lyrShownIdx = -3;
static int lyrShownState = LX_NONE;
static uint32_t lastLyricPush = 0;
static uint32_t specialShownAt = 0;
static uint32_t lastWifiCheck = 0;
static bool assetsOk = false;

// Local progress interpolation: Spotify is only polled every few seconds, but
// the elapsed time ticks smoothly. We remember the last reported position and
// advance it with the clock, so what's drawn matches the song without extra
// API calls. See liveProgressMs().
static long     progressAnchorMs = 0;
static uint32_t progressAnchorAt = 0;

// ------------------------------------------------------------ helpers
static bool migrationSeedReady = false;

bool installDefaultsReady() { return migrationSeedReady; }

static bool timeSynced() { return time(nullptr) > 1600000000; }

static bool isNightNow() {
  if (!timeSynced()) return false;
  time_t now = time(nullptr);
  struct tm t;
  localtime_r(&now, &t);
  return t.tm_hour >= 20 || t.tm_hour < 6;
}

static bool inQuietHours() {
  if (!timeSynced()) return false;
  time_t now = time(nullptr);
  struct tm t;
  localtime_r(&now, &t);
  uint8_t h = t.tm_hour, s = settings.quietStart, e = settings.quietEnd;
  if (s == e) return false;
  return (s < e) ? (h >= s && h < e) : (h >= s || h < e);
}

// Pick a background that actually has room for this verse. Tries a handful of
// random (recent-avoiding) scenes; if none fit — a very long verse — it falls
// back to the roomiest one it saw, so the words are never chopped off.
static bool bgFitsVerse(const Verse& v, int bg) {
  if (bg < 0 || bg >= bgsCount()) return false;
  const BgInfo& b = bgsGet(bg);
  return renderVerseFits(v.text, v.ref, b.zw - 12, b.zh);
}

static int pickBgFor(const Verse& verse, bool night, const String& theme = "") {
  // Rank usable scenes by the font they can actually show. Theme breaks a
  // tie, so a short water verse stays on a lake without shrinking long text.
  struct Fit { int16_t w, h, size; };
  Fit layouts[64];
  int used = 0;
  int bestRank = 0, best = -1, ties = 0;
  for (int i = 0; i < bgsCount(); ++i) {
    const auto& bg = bgsGet(i);
    if (bg.special || bg.night != night) continue;
    const int width = bg.zw - 12;
    int fit = -1;
    for (int j = 0; j < used; ++j)
      if (layouts[j].w == width && layouts[j].h == bg.zh) {
        fit = layouts[j].size;
        break;
      }
    if (fit < 0) {
      fit = renderVerseTypeSize(verse.text, verse.ref, width, bg.zh);
      if (used < int(sizeof layouts / sizeof layouts[0]))
        layouts[used++] = {int16_t(width), bg.zh, int16_t(fit)};
    }
    if (!fit) continue;
    const bool matches = theme.length() && bg.theme == theme;
    const int rank = fit * 4 + (matches ? 2 : 0) + (bgsWasRecent(i) ? 0 : 1);
    if (rank < bestRank) continue;
    if (rank > bestRank) {
      bestRank = rank;
      ties = 0;
    }
    // Avoid an immediate repeat when the pool has more than one match.
    if (i == app.bgId && ties > 0) continue;
    if (++ties == 1 || best == app.bgId || random(ties) == 0) best = i;
  }
  if (best >= 0) {
    bgsRemember(best);
    return best;
  }
  for (int i = 0; i < bgsCount(); ++i)
    if (!bgsGet(i).special && bgFitsVerse(verse, i)) return i;
  return bgsPickRandom(night);
}

static bool showRandomVerse(const String& cat = "", int forceBg = -1) {
  if (!assetsOk) return false;
  int id = versesPickRandom(cat);
  if (id < 0) return false;
  Verse v;
  if (!versesGet(id, v) || !v.text.length()) return false;
  int bg = (forceBg >= 0 && bgFitsVerse(v, forceBg))
             ? forceBg : pickBgFor(v, isNightNow(), v.cat);
  renderVerse(v, bg);
  epdPush(PUSH_FULL);
  app.mode = MODE_VERSE;
  app.verseId = id;
  app.bgId = bg;
  app.verseShownAt = millis();
  versesHistoryAdd(id);
  return true;
}

static void showVerseById(int id, int forceBg = -1) {
  Verse v;
  if (!versesGet(id, v)) return;
  int bg = (forceBg >= 0 && bgFitsVerse(v, forceBg))
             ? forceBg : pickBgFor(v, isNightNow(), v.cat);
  renderVerse(v, bg);
  epdPush(PUSH_FULL);
  app.mode = MODE_VERSE;
  app.verseId = id;
  app.bgId = bg;
  app.verseShownAt = millis();
  versesHistoryAdd(id);
}

static void showNoteScreen() {
  if (app.note.moment) { stageShowNote(); return; }
  renderNote(app.note.text, app.note.from);
  epdPush(PUSH_FULL);
  app.mode = MODE_NOTE;
}

// Whatever belongs on the glass when nothing else does.
static void showScripture() {
  if (showRandomVerse()) return;
  // A missing/corrupt asset must not leave the most recent moment (or a
  // damaged picture) on the glass. This public-domain verse is always available.
  Verse fallback;
  fallback.ref = "Psalm 23:2";
  fallback.text = "He makes me lie down in green pastures; He leads me beside quiet waters.";
  renderVerse(fallback, -1);
  epdPush(PUSH_FULL);
  app.mode = MODE_VERSE;
  app.verseId = app.bgId = -1;
  app.verseShownAt = millis();
}

void showIdle() {
  if (app.note.active) showNoteScreen();
  if (app.note.active) return;           // (a stored moment can turn out to be gone)
  if (app.quiet && stageNight()) return;
  showScripture();
}

// ------------------------------------------------------------ spotify
// Where the song is right now, interpolated from the last poll so the elapsed
// time is honest between API calls (and never runs past the song's end).
static long liveProgressMs() {
  long p = progressAnchorMs;
  if (app.trackPlaying) p += (long)(millis() - progressAnchorAt);
  if (p < 0) p = 0;
  if (app.trackDuration > 0 && p > app.trackDuration) p = app.trackDuration;
  return p;
}

static void rememberProgressShown() {
  shownBarFillW = spotifyProgressFillWidth();
  shownElapsedText = spotifyElapsedTimeText();
  const uint8_t* buf = canvas.getBuffer();
  const int bytesPerRow = SCREEN_W / 8;
  for (int row = 0; row < NP_BAR_STRIP_H; row++) {
    memcpy(shownProgressStrip + row * bytesPerRow,
           buf + (NP_BAR_STRIP_Y + row) * bytesPerRow,
           bytesPerRow);
  }
}

// Draw the Now Playing screen with a fresh, interpolated position.
static void drawSpotify() {
  app.trackProgress = liveProgressMs();
  renderSpotify(spotifyArtBits(), artValid);
  rememberProgressShown();
}

static void pushSpotifyProgressTick() {
  app.trackProgress = liveProgressMs();
  int nextFillW = spotifyProgressFillWidth();
  String nextElapsed = spotifyElapsedTimeText();
  bool barChanged = (shownBarFillW < 0 || nextFillW != shownBarFillW);
  bool barShrank = (shownBarFillW >= 0 && nextFillW < shownBarFillW);
  bool hardClean = (shownBarFillW < 0 || barShrank);
  bool elapsedChanged = (nextElapsed != shownElapsedText);
  EpdCleanRect cleanRects[3];
  int cleanCount = 0;

  if (barChanged) {
    renderSpotifyProgressBarOnly();
    if (barShrank || shownBarFillW < 0) {
      cleanRects[cleanCount++] = {NP_FILL_X, NP_FILL_Y, NP_FILL_MAX_W, NP_FILL_H};
    } else if (nextFillW > shownBarFillW) {
      int cleanStartW = shownBarFillW > NP_FILL_EDGE_OVERLAP
                          ? shownBarFillW - NP_FILL_EDGE_OVERLAP : 0;
      int cleanW = nextFillW - cleanStartW;
      if (cleanW > 0) {
        cleanRects[cleanCount++] = {
          NP_FILL_X + cleanStartW, NP_FILL_Y, cleanW, NP_FILL_H
        };
      }
    }
  }

  if (elapsedChanged) {
    renderSpotifyElapsedTimeOnly();
    cleanRects[cleanCount++] = {
      NP_TIME_LEFT_X, NP_TIME_LEFT_Y, NP_TIME_LEFT_W, NP_TIME_LEFT_H
    };
  }

  if (barChanged || elapsedChanged) {
    if (hardClean) {
      epdPushRegionMaskedClean(NP_BAR_STRIP_X, NP_BAR_STRIP_Y,
                               NP_BAR_STRIP_W, NP_BAR_STRIP_H,
                               cleanRects, cleanCount,
                               shownProgressStrip);
    } else {
      epdPushRegionDiff(NP_BAR_STRIP_X, NP_BAR_STRIP_Y,
                        NP_BAR_STRIP_W, NP_BAR_STRIP_H);
    }
    rememberProgressShown();
    lastCleanStripPush = millis();
  }
  lastBarPush = millis();
}

static void pushSpotifyLyricStrip() {
  renderLyricBand();
  epdPushLyric(LYRIC_BAND_X, LYRIC_BAND_Y, LYRIC_BAND_W, LYRIC_BAND_H);
  uint32_t now = millis();
  lastCleanStripPush = lastLyricPush = now;
}

static bool cleanStripReady(uint32_t now) {
  return lastCleanStripPush == 0 ||
         now - lastCleanStripPush >= LYRIC_MIN_GAP_MS;
}

static uint32_t progressIntervalMs() {
  if (settings.progressS == 0) return 0;
  uint16_t everyS = settings.progressS < MIN_PROGRESS_S
                      ? MIN_PROGRESS_S : settings.progressS;
  return (uint32_t)everyS * 1000UL;
}

static bool progressScreenActive() {
  return app.mode == MODE_SPOTIFY &&
         app.trackPlaying &&
         committedTrack.length() &&
         app.trackId == committedTrack;
}

static bool musicPlaybackActive() {
  return spotifyLivePlaying || app.trackPlaying || pendingTrack.length();
}

static void rememberSpotifyDevice(const Track& t) {
  app.trackDeviceName = t.deviceName;
  app.trackDeviceType = t.deviceType;
  app.trackDeviceActive = t.deviceActive;
  app.trackDeviceVolume = t.deviceVolume;
  app.trackShuffle = t.shuffle;
}

void spotifyUiReset() {
  committedTrack = "";
  pendingTrack = "";
  pendingSince = 0;
  spotifyLivePlaying = false;
  app.trackPlaying = false;
  app.trackId = "";
  app.trackTitle = "";
  app.trackArtist = "";
  app.trackAlbum = "";
  app.trackDeviceName = "";
  app.trackDeviceType = "";
  app.trackDeviceActive = false;
  app.trackDeviceVolume = -1;
  app.trackShuffle = false;
  app.trackProgress = 0;
  app.trackDuration = 1;
  progressAnchorMs = 0;
  progressAnchorAt = millis();
  shownBarFillW = -1;
  shownElapsedText = "";
  lyrShownState = LX_NONE;
  lyrShownIdx = -3;
  renderSetLyric("", false);
  lyricsClear();
  if (app.mode == MODE_SPOTIFY) showIdle();
  nextPollAt = millis() + 50;
}

static void commitTrack(const Track& t) {
  committedTrack = t.id;
  app.trackId = t.id;
  app.trackTitle = t.title;
  app.trackArtist = t.artist;
  app.trackAlbum = t.album;
  app.trackPlaying = t.playing;
  app.trackProgress = t.progress;
  app.trackDuration = t.duration;
  rememberSpotifyDevice(t);
  progressAnchorMs = t.progress;
  progressAnchorAt = millis();
  artValid = t.artUrl.length() ? spotifyFetchArt(t.artUrl) : false;
  renderSetLyric("", false);          // wipe the previous song's line before drawing
  drawSpotify();
  // A new song is a clean slate: always a full refresh so the previous title,
  // artist and art are wiped instead of ghosting under the new ones.
  epdPush(PUSH_FULL);
  app.mode = MODE_SPOTIFY;
  lastBarPush = millis();
  prevPlaying = t.playing;
  // Kick off the off-loop lyric fetch and align the on-screen tracker with the
  // just-set LOADING state (band is blank right now) so the first line renders
  // promptly and we never blink a blank-over-blank band.
  lyricsOnNewTrack(t.artist, t.title, t.album, t.duration, t.id);
  lyrShownState = LX_LOADING;
  lyrShownIdx = -3;
  lastLyricPush = millis();
  lastCleanStripPush = lastLyricPush;
}

static void spotifyTick() {
  if (!settings.spotifyOn) {
    if (app.mode == MODE_SPOTIFY || committedTrack.length() ||
        pendingTrack.length() || app.trackPlaying || spotifyLivePlaying) {
      spotifyUiReset();
    }
    nextPollAt = millis() + POLL_IDLE_MS;
    return;
  }

  if ((int32_t)(millis() - nextPollAt) < 0) return;

  uint32_t pollStartedAt = millis();
  long predictedAtPollStart = liveProgressMs();
  bool wasPlaying = app.trackPlaying;
  Track t;
  int r = spotifyPoll(t);
  uint32_t pollFinishedAt = millis();
  bool active = false;
  bool debouncingNew = false;   // waiting on the stability debounce to show a song

  if (r == SP_OK) {
    long predictedAtPollFinish = liveProgressMs();
    bool sameCommittedTrack = committedTrack.length() && t.id == committedTrack;
    bool showingThis = app.mode == MODE_SPOTIFY && sameCommittedTrack;
    spotifyLivePlaying = t.playing;
    rememberSpotifyDevice(t);

    if (t.playing) {
      app.lastMusicActive = millis();
      active = true;
    }

    if (sameCommittedTrack) {
      pendingTrack = "";
      app.trackId = t.id;
      app.trackTitle = t.title;
      app.trackArtist = t.artist;
      app.trackAlbum = t.album;
      app.trackDuration = t.duration;
      app.trackPlaying = t.playing;

      if (t.playing && wasPlaying) {
        // Spotify's progress sample can be taken any time during the blocking
        // HTTP request. Treat anything inside that request window (+ jitter) as
        // ordinary network latency and keep our local interpolation continuous;
        // only values outside the window are real seeks.
        uint32_t pollElapsed = pollFinishedAt - pollStartedAt;
        long expectedMin = predictedAtPollStart - PROGRESS_JITTER_MS;
        long expectedMax = predictedAtPollStart + (long)pollElapsed + PROGRESS_JITTER_MS;
        progressAnchorMs = (t.progress < expectedMin || t.progress > expectedMax)
                             ? t.progress : predictedAtPollFinish;
      } else {
        progressAnchorMs = t.progress;
      }
      progressAnchorAt = pollFinishedAt;
      app.trackProgress = progressAnchorMs;

      // Same song already on the panel. Polls only correct the interpolation
      // anchor and catch play/pause; progressTick owns the visible timer cadence
      // so dense lyric changes cannot starve it between Spotify polls.
      if (showingThis && t.playing != prevPlaying) {  // play <-> pause
        prevPlaying = t.playing;
        drawSpotify();
        epdPush(PUSH_FULL);
        lastCleanStripPush = lastBarPush = millis();
      }
    } else {
      // A different song has been observed but has not survived the skip
      // debounce yet. Do not write it into app.track*, because those fields are
      // the committed screen model; mixing pending metadata with old lyrics/art
      // is what produced mismatched songs and lyric backtracking.
      if (app.mode == MODE_SPOTIFY && committedTrack.length()) {
        app.trackPlaying = false;       // freeze old lyric/progress ticks
        app.trackProgress = progressAnchorMs;
      }
      if (!t.playing) {
        pendingTrack = "";
      } else if (!app.note.active) {
        // Music is playing but the panel is on a verse (or a different song).
        // Music has priority, so bring Now Playing (back) up. A note keeps
        // priority until it ends. The debounce lets a skip-storm settle to one
        // refresh of the song she lands on; debouncingNew re-polls the moment
        // the debounce clears so a newly-started song appears promptly.
        if (t.id != pendingTrack) {
          pendingTrack = t.id;
          pendingSince = millis();
          pendingInfo = t;
          debouncingNew = true;
        } else if (millis() - pendingSince >= TRACK_STABLE_MS) {
          commitTrack(t);
        } else {
          debouncingNew = true;
        }
      }
    }
  } else if (r == SP_IDLE) {
    spotifyLivePlaying = false;
    pendingTrack = "";
    app.trackDeviceName = "";
    app.trackDeviceType = "";
    app.trackDeviceActive = false;
    app.trackDeviceVolume = -1;
    app.trackShuffle = false;
    app.trackPlaying = false;
  }

  // Out of touch with Spotify for so long that this song must be over. Without
  // this the last song stayed on the glass until Spotify answered again.
  if (r != SP_OK && r != SP_IDLE && (app.trackPlaying || spotifyLivePlaying) &&
      millis() - app.lastMusicActive >= 15UL * 60000UL) {
    app.trackPlaying = false;
    spotifyLivePlaying = false;
    pendingTrack = "";
  }

  // music stopped long enough -> return to verses (a live note keeps the screen)
  if (app.mode == MODE_SPOTIFY && !app.trackPlaying &&
      millis() - app.lastMusicActive >= settings.idleMin * 60000UL) {
    committedTrack = "";
    pendingTrack = "";
    showIdle();
  }

  uint32_t interval =
      (active || millis() - app.lastMusicActive < 120000UL)
          ? POLL_ACTIVE_MS : POLL_IDLE_MS;
  if (r == SP_ERROR) interval = 15000;
  if (r == SP_COOLDOWN) interval = max(spotifyCooldownMs() + 500, (uint32_t)5000);
  // A newly-started song is one poll away from clearing the debounce; re-poll
  // right when it clears (not a full interval later) so it appears promptly.
  if (debouncingNew) {
    uint32_t elapsed = millis() - pendingSince;
    interval = elapsed < TRACK_STABLE_MS ? (TRACK_STABLE_MS - elapsed + 50) : 50;
  }
  nextPollAt = millis() + interval;
}

// ------------------------------------------------------------ lyrics
// Advances the on-screen lyric line in time with the song. First runs any due
// LrcLib fetch (off the commit's refresh path). Then, while a song with synced
// lyrics is on the panel, repaints the lyric band whenever the active line
// changes with a clean repaint confined to that band. The panel is not powered
// down after each lyric partial, so the bottom strip does not pulse with lyrics.
// The active line is recomputed from liveProgressMs() each tick, so pause
// freezes it, a seek jumps straight to the right line, and if partials fall
// behind fast lines it always converges on the current one.
static void lyricsTick() {
  if (!settings.lyricsOn) {
    bool stripReady = cleanStripReady(millis());
    if (app.mode == MODE_SPOTIFY &&
        (lyrShownIdx >= 0 || lyrShownState == LX_INSTRUMENTAL) && stripReady) {
      renderSetLyric("", false);
      pushSpotifyLyricStrip();
      lyrShownIdx = -3;
      lyrShownState = LX_NONE;
    }
    return;
  }
  lyricsPoll();   // runs a due fetch once per song; bounded (stops on the first
                  // unreachable request) so it can't freeze the loop for long

  if (app.mode != MODE_SPOTIFY) { lyrShownState = LX_NONE; lyrShownIdx = -3; return; }

  int st = lyricsState();
  uint32_t now = millis();
  bool stripReady = cleanStripReady(now);

  // Fetch result just changed -> settle the band once for the new state.
  if (st != lyrShownState) {
    int prev = lyrShownState;
    if (st == LX_INSTRUMENTAL) {
      if (!stripReady) return;
      lyrShownState = st;
      renderSetLyric("", true);
      pushSpotifyLyricStrip();
      lyrShownIdx = -4;                       // note shown
      return;
    }
    if (st != LX_READY) {                     // LOADING / UNAVAILABLE / NONE -> blank
      if (lyrShownIdx >= 0 || prev == LX_INSTRUMENTAL) {   // only if it wasn't already blank
        if (!stripReady) return;
        lyrShownState = st;
        renderSetLyric("", false);
        pushSpotifyLyricStrip();
      } else {
        lyrShownState = st;
      }
      lyrShownIdx = -3;
      return;
    }
    lyrShownState = st;
    lyrShownIdx = -3;                         // READY: force the current line to draw below
  }

  if (st != LX_READY || !app.trackPlaying) return;

  long pos = liveProgressMs() + settings.lyricLeadMs;
  if (pos < 0) pos = 0;
  int idx = lyricsActiveIndex((uint32_t)pos);
  int want = (idx < 0) ? -3 : idx;           // before the first line -> blank sentinel
  if (want != lyrShownIdx && stripReady &&
      (millis() - lastLyricPush) >= LYRIC_MIN_GAP_MS) {
    lyrShownIdx = want;
    renderSetLyric(idx >= 0 ? String(lyricsText(idx)) : String(""), false);
    pushSpotifyLyricStrip();
  }
}

// True when a lyric line change is happening or about to happen. progressTick
// uses this only as a *preference* so a scheduled timer update can step out of the
// lyric transition; it is honored for at most PROGRESS_MAX_DEFER_MS (below), so it
// can never gate the timer indefinitely the way the old hard guard did.
static bool lyricChangeImminent(uint32_t now) {
  if (lastLyricPush != 0 && now - lastLyricPush < PROGRESS_LYRIC_GUARD_MS)
    return true;                                   // a line just changed on the glass
  if (!settings.lyricsOn || app.mode != MODE_SPOTIFY || !app.trackPlaying)
    return false;
  if (lyricsState() != LX_READY) return false;
  long pos = liveProgressMs() + settings.lyricLeadMs;
  if (pos < 0) pos = 0;
  int idx = lyricsActiveIndex((uint32_t)pos);
  int want = (idx < 0) ? -3 : idx;
  if (want != lyrShownIdx) return true;            // a line change is pending right now
  int next = idx + 1;
  if (next < 0 || next >= lyricsCount()) return false;
  long until = (long)lyricsLineTimeMs(next) - pos;
  return until >= 0 && until <= PROGRESS_LYRIC_GUARD_MS;   // next change is imminent
}

// The timer/bar owns its own cadence, independent of lyric density: due every
// progressS (>= MIN_PROGRESS_S), measured from the last push. When due it prefers
// a lyric-quiet gap so its update never coincides with a lyric line change -- but
// it yields for at most PROGRESS_MAX_DEFER_MS, after which it refreshes regardless.
// That upper bound is exactly what kills the old "glitch forward": the fill can
// never sit frozen through a long dense-lyric run and then leap ahead; worst case
// it advances one interval plus the small guard. The drawn position is
// liveProgressMs() sampled at the fire instant, so it is always the true elapsed
// time, never a stale or future value. A due tick preempts a pending lyric at most
// once per interval (only after the full defer window), so lyrics never starve.
static void progressTick() {
  uint32_t now = millis();
  uint32_t interval = progressIntervalMs();
  if (interval == 0 || !progressScreenActive()) return;
  int32_t overdue = (int32_t)(now - (lastBarPush + interval));
  if (overdue < 0) return;                         // not due yet
  if (!cleanStripReady(now)) return;               // panel just cleaned a strip; wait out the gap
  if ((uint32_t)overdue < PROGRESS_MAX_DEFER_MS && lyricChangeImminent(now))
    return;                                        // step aside for the lyric (bounded)
  pushSpotifyProgressTick();
}

// ------------------------------------------------------------ ticks
static void verseTick() {
  if (app.mode != MODE_VERSE || app.quiet || !assetsOk) return;
  if (millis() - app.verseShownAt >= settings.verseMin * 60000UL)
    showRandomVerse();
}

static void noteTick() {
  if (!app.note.active || app.note.until == 0) return;
  const bool musicsTurn = app.note.moment && musicPlaybackActive() &&
                          millis() - app.note.since >= MOMENT_MUSIC_MS;
  if (musicsTurn || (int32_t)(millis() - app.note.until) >= 0) {
    stagePutAway();
    app.note.active = false;
    if (app.mode == MODE_NOTE) {
      if (musicPlaybackActive()) {     // music is on: let Now Playing retake
        committedTrack = "";
        pendingTrack = "";
        nextPollAt = millis();
      }
      // A complete Scripture page is the fallback even if Spotify is slow.
      showScripture();
    }
  }
}

static void specialTick() {
  static uint32_t lastCheck = 0;
  static int lastDay = -1;
  if (millis() - lastCheck < 30000) return;
  lastCheck = millis();
  if (!timeSynced()) return;
  time_t now = time(nullptr);
  struct tm t;
  localtime_r(&now, &t);
  if (t.tm_mday != lastDay) {           // new day
    lastDay = t.tm_mday;
    app.specialShownToday = false;
  }
  if (app.specialShownToday || app.mode != MODE_VERSE || app.quiet) return;
  if (t.tm_hour < 7 || t.tm_hour >= 12) return;
  for (const SpecialDate& d : SPECIAL_DATES) {
    if (d.month == t.tm_mon + 1 && d.day == t.tm_mday) {
      renderSpecial(d.title, d.message, settings.herName);
      epdPush(PUSH_FULL);
      app.mode = MODE_SPECIAL;
      app.specialShownToday = true;
      specialShownAt = millis();
      return;
    }
  }
}

static void specialTimeout() {
  if (app.mode == MODE_SPECIAL && millis() - specialShownAt >= 90UL * 60000UL)
    showRandomVerse();
}

static void quietTick() {
  bool q = inQuietHours();
  if (q == app.quiet) return;
  app.quiet = q;
  if (app.mode != MODE_VERSE && app.mode != MODE_SPECIAL && app.mode != MODE_SCENE) return;
  if (q ? stageNight() : stageMorning()) return;
  if (q) {
    // goodnight: a verse of peace under a night sky, held all night
    if (!assetsOk) return;
    int id = versesPickRandom("peace");
    Verse v;
    if (id >= 0 && versesGet(id, v)) {
      int bg = pickBgFor(v, true);
      renderVerse(v, bg);
      epdPush(PUSH_FULL);
      app.mode = MODE_VERSE;
      app.verseId = id;
      app.bgId = bg;
      app.verseShownAt = millis();
      versesHistoryAdd(id);
    }
  } else {
    showRandomVerse("hope");   // new morning, new mercies
  }
}

static void processPending() {
  Pending& p = app.pending;
  if (p.newNote) {
    p.newNote = false;
    stagePutAway();
    app.note = p.note;
    app.note.active = true;
    app.note.since = millis();
    showNoteScreen();
  }
  if (p.clearNote) {
    p.clearNote = false;
    if (app.note.active) {
      stagePutAway();
      app.note.active = false;
      if (app.mode == MODE_NOTE) {
        if (musicPlaybackActive()) {   // music is on: let Now Playing retake
          committedTrack = "";
          pendingTrack = "";
        } else {
          showIdle();
        }
      }
    }
  }
  if (p.showVerseId != -2) {
    int id = p.showVerseId;
    String cat = p.verseCat;
    p.showVerseId = -2;
    p.verseCat = "";
    // Music has priority: while a song is playing, Now Playing stays and the
    // verse pick is ignored (it takes effect once music is paused/stopped), so
    // the frame can never get stuck off Now Playing during a song.
    if (!musicPlaybackActive()) {
      stagePutAway();
      app.note.active = false;   // an explicit verse pick dismisses any lingering
                                 // note, so it can't resurrect via backToIdleScreen
      if (id == -1) showRandomVerse(cat);
      else showVerseById(id);
    }
  }
  if (p.showBgId >= 0) {
    int bg = p.showBgId;
    p.showBgId = -1;
    if (!musicPlaybackActive() &&      // (ignored while music is playing)
        (app.mode == MODE_VERSE || app.mode == MODE_NOTE) &&
        app.verseId >= 0 && bg < bgsCount()) {
      stagePutAway();
      app.note.active = false; // a new-scene pick also drops the note
      showVerseById(app.verseId, bg);   // re-skins the verse (back to SCRIPTURE)
    }
  }
  if (p.forceRefresh) {
    p.forceRefresh = false;
    switch (app.mode) {
      case MODE_SPOTIFY: drawSpotify(); break;
      case MODE_NOTE:    if (!app.note.moment) renderNote(app.note.text, app.note.from); break;
      case MODE_SCENE:                    // the picture is still in the canvas
      case MODE_PAIR:    break;
      default: {
        Verse v;
        if (app.verseId >= 0 && versesGet(app.verseId, v))
          renderVerse(v, app.bgId);
        break;
      }
    }
    epdPush(PUSH_FULL);
  }
}

// Guards the one failure a multi-day, unattended run can still hit: heap
// fragmentation. Every secure connection (Spotify, notes) briefly grabs a big
// contiguous block of *internal* RAM; over many days the largest free block can
// shrink until a new TLS session can't be made and music/notes quietly stop
// (verses keep going — they need no network). If we ever get that low, a clean
// reboot fully de-fragments the heap and everything resumes; favorites,
// settings, Wi-Fi and Spotify credentials all live in flash and survive it.
// It only fires in genuinely bad shape (two low readings a minute apart) so a
// healthy frame never reboots, and never while she's reading a note.
static void healthTick() {
  static uint32_t lastCheck = 0;
  static uint8_t lowStreak = 0;
  if (millis() < 180000UL) return;                 // 3-min grace after boot
  if (millis() - lastCheck < 60000UL) return;
  lastCheck = millis();
  size_t largest = heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL);
  if (largest < 30000 && !app.note.active) {       // a TLS handshake needs ~40KB
    if (++lowStreak >= 2) {
      Serial.printf("heap critically low (largest internal=%u) — rebooting\n",
                    (unsigned)largest);
      delay(50);
      ESP.restart();
    }
  } else {
    lowStreak = 0;
  }
}

static void wifiTick() {
  if (millis() - lastWifiCheck < 30000) return;
  lastWifiCheck = millis();
  static bool wasConnected = true;
  bool up = (WiFi.status() == WL_CONNECTED);
  static uint32_t lastUp = 0;
  static bool everUp = false;
  if (up) { everUp = true; lastUp = millis(); }
  if (!up) {
    Serial.println("wifi: reconnecting...");
    // Gone for minutes: perhaps another house, or another router.
    if (everUp && millis() - lastUp < 180000UL) WiFi.reconnect(); else netRetry();
    // A new router, or a new password: after a while, open the setup page for
    // ten minutes, then go back to showing what we have and trying again.
    if (!everUp && !app.note.active && millis() >= netRescueAfterMs()) netPortal(600000);
    if (everUp && millis() - lastUp > 86400000UL) ESP.restart();
  } else if (!wasConnected) {
    netReannounce();   // came back after a drop -> graceframe.local works again
  }
  wasConnected = up;
}

static bool automaticUpdates = false;

bool updateAutoEnabled() { return automaticUpdates; }

bool saveUpdateAuto(bool enabled) {
  if (enabled && !otaConfigured()) return false;
  Preferences prefs;
  if (!prefs.begin("gf_maint", false)) return false;
  const bool ok = prefs.putBool("automatic", enabled) != 0;
  if (ok) automaticUpdates = enabled;
  return ok;
}

bool musicLinked() {
  return settings.spotifyOn && spotifyConfigured() && spotifyLinkState() == SP_LINK_OK;
}

static void updateTick() {
  const auto phase = otaStatus().phase;
  if (phase == OtaPhase::Trial) {
    // Panel activity is a software signal. Physical legibility and refresh
    // behavior are verified separately on the target panel before release.
    static uint32_t healthySince = 0;
    static const bool music = otaTrialNeedsMusic();
    const bool healthy = migrationSeedReady && assetsOk && canvas.getBuffer() &&
        epdRefreshCount() >= 3 && WiFi.status() == WL_CONNECTED && timeSynced() &&
        relayHealthy() &&
        (!music || !settings.spotifyOn || !spotifyConfigured() || spotifyLinkState() == SP_LINK_OK);
    if (!healthy) healthySince = 0;
    else if (!healthySince) healthySince = millis();
    else if (millis() - healthySince >= 15000) otaAcceptTrial();
    return;
  }
  if (!automaticUpdates || !otaConfigured() || !timeSynced() ||
      WiFi.status() != WL_CONNECTED) return;
  const bool canRestart = app.mode == MODE_VERSE && !app.quiet && !app.note.active &&
                          !app.pending.newNote && !app.trackPlaying;
  if (phase == OtaPhase::Staged) {
    if (canRestart) otaActivate();
    return;
  }
  static uint32_t nextCheck = 60000;
  if (canRestart && (int32_t)(millis() - nextCheck) >= 0 && otaStart())
    nextCheck = millis() + 6UL * 60 * 60 * 1000;
}

// ------------------------------------------------------------ setup/loop
// Every secure connection wants two buffers of 16 kB. In the small internal memory
// there was room for one connection, so with the mailbox open an update could not
// be fetched and music had to wait. The large pieces go to the 8 MB outside.
static void secureBuffersOutside() {
#ifdef CONFIG_IDF_TARGET_ESP32S3
  mbedtls_platform_set_calloc_free(
      [](size_t n, size_t size) -> void* {
        if (size && n > SIZE_MAX / size) return nullptr;
        void* p = n * size >= 8192 ? heap_caps_calloc(n, size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT) : nullptr;
        return p ? p : heap_caps_calloc(n, size, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
      },
      heap_caps_free);
#endif
}

void setup() {
  Serial.begin(115200);
  delay(200);
  randomSeed(esp_random());
  secureBuffersOutside();                      // before anything opens a connection
  otaBootCheck();
  Preferences maintenance;
  if (maintenance.begin("gf_maint", true)) automaticUpdates = maintenance.getBool("automatic", false);
  maintenance.end();

  epdInit();
  renderInit();
  renderMessage("Good things are loading...", "");
  epdPush(PUSH_FULL);

  // Mount the data partition. formatOnFail is deliberately FALSE: a transient
  // mount failure (e.g. a brownout mid-write) must never trigger a reformat,
  // which would erase every verse, background and favorite with no way to
  // restore them in the field. On a real failure we retry once, then run in a
  // degraded "please re-upload data" state — the data is left intact to recover.
  bool mounted = LittleFS.begin(false, "/littlefs", 10, "ffat");
  if (!mounted) {
    Serial.println("LittleFS mount failed — retrying once");
    delay(100);
    mounted = LittleFS.begin(false, "/littlefs", 10, "ffat");
  }
  if (!mounted) Serial.println("LittleFS mount failed (data left intact)");
  migrationSeedReady = persistPrivateConfig();
  Serial.println(migrationSeedReady ? "Migration defaults ready" : "Could not persist migration defaults");
  settings.load();
  bool v = versesBegin();
  bool b = bgsBegin();
  assetsOk = v && b;

  const NetStart net = netConnect();
  if (net == NET_SETUP) netPortal(0);   // blocks, then restarts
  // No Wi-Fi yet (after a power cut the router is often slower than we are):
  // carry on with what is stored here and keep trying from wifiTick().
  if (net == NET_UP) {
    renderConnected(WiFi.SSID(), WiFi.localIP().toString(),
                    String("http://") + MDNS_NAME + ".local");
    epdPush(PUSH_FULL);
    delay(1800);
  }
  netTimeMdns();
  spotifyBegin();
  lyricsBegin();
  webBegin();
  stageBegin();

  if (assetsOk) {
    showRandomVerse();
  } else {
    renderMessage("Almost there!",
                  "Upload the data folder (see README step 6)");
    epdPush(PUSH_FULL);
  }
  app.lastMusicActive = 0;

  // Self-healing watchdog: if the main loop ever wedges (a hung driver, a stuck
  // library) for longer than this, the chip reboots and comes back on its own —
  // no one has to unplug it. Every network call is already capped at ~8s, and
  // the loop feeds the watchdog each pass, so this 2-minute window can only be
  // hit by a genuine lock-up, never by a slow-but-progressing operation.
  esp_task_wdt_config_t wdt = {};
  wdt.timeout_ms = 120000;
  wdt.idle_core_mask = 0;
  wdt.trigger_panic = true;
  if (esp_task_wdt_init(&wdt) == ESP_ERR_INVALID_STATE)
    esp_task_wdt_reconfigure(&wdt);   // core already started it — just widen it
  esp_task_wdt_add(NULL);             // watch this (the main) loop task
}

void loop() {
  esp_task_wdt_reset();               // "still alive" — feed the watchdog
  webHandle();
  netCableTick();
  if (stageTick(musicPlaybackActive())) {   // a story is on the glass
    wifiTick();
    epdPowerTick();
    delay(2);
    return;
  }
  // Return an expired story before any network poll can delay the new page.
  noteTick();
  processPending();
  spotifyTick();
  progressTick();
  lyricsTick();
  verseTick();
  specialTick();
  specialTimeout();
  quietTick();
  wifiTick();
  healthTick();
  updateTick();
  epdPowerTick();
  delay(2);
}

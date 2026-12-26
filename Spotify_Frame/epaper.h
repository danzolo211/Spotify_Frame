#pragma once
#include <Adafruit_GFX.h>
#include "config.h"

// The whole UI is drawn into this offscreen canvas, then pushed to the
// panel. The same buffer feeds the phone app's live screen mirror.
extern GFXcanvas1 canvas;

// How hard the panel is driven.
struct EpdTune {
  uint8_t erase = 1;       // extra passes over lines a story has just rubbed out
  bool deepFull = false;   // the panel's slow, thorough full refresh instead of the quick one
};
extern EpdTune epdTune;

enum PushMode { PUSH_FULL, PUSH_FAST, PUSH_REGION };

void epdInit();
// Pushes the canvas to the panel. PUSH_FAST counts toward the partial
// budget and is silently upgraded to a clean PUSH_FULL when the panel
// has earned one. Refreshes are rate-limited to MIN_REFRESH_GAP_MS.
void epdPush(PushMode mode, int x = 0, int y = 0, int w = SCREEN_W, int h = SCREEN_H);

// Repaints a region "cleanly": it blanks the region to white, then paints the
// current canvas into it back to back. Use only for small isolated regions where
// old black pixels must be erased.
void epdPushRegionClean(int x, int y, int w, int h);

// Single differential partial update from the current controller baseline to
// the current canvas. This is the no-blank path for normal progress/timestamp
// ticks.
void epdPushRegionDiff(int x, int y, int w, int h);

struct EpdCleanRect {
  int x, y, w, h;
};

// One clean transaction over a small region. Only cleanRects are driven through
// white; every other pixel in the region is preserved from the current canvas in
// both phases. This is for compound UI updates such as the progress bar + time.
void epdPushRegionMaskedClean(int x, int y, int w, int h,
                              const EpdCleanRect* cleanRects,
                              int cleanRectCount,
                              const uint8_t* phase1Canvas = nullptr);

// Live-lyric strip update. This cleans only the lyric band so old lyric glyphs
// cannot remain; delayed panel power-off keeps the bottom strip from pulsing.
void epdPushLyric(int x, int y, int w, int h);
// ---- moments
// The next picture of a story: one differential update of exactly the changed
// window, of any height. No rate limit; stage.cpp keeps the budget, and counts what this returns.
int epdStoryStep(int x, int y, int w, int h);   // how many refreshes it took
// Four tones, by the panel maker's own waveform. `packed` is 30000 bytes, two
// bits a pixel, 0 white .. 3 black. Always followed by a full refresh.
void epdGrey(const uint8_t* packed);
uint32_t epdStepsSinceFull();
void epdPowerTick();
uint32_t epdRefreshCount();

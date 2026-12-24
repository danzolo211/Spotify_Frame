#pragma once
// Reels: short flip books drawn on a phone and played here.
//
// The format and its limits are described in studio/reel.js. Everything in a
// reel is untrusted. reelOpen() checks the whole thing before a single pixel is
// drawn, in the same order as the studio does, and no later step can fail.
// Plain C++ on purpose: tools/native/fuzz_reel.cpp runs this exact file.
#include <stddef.h>
#include <stdint.h>

constexpr int REEL_W = 400, REEL_H = 300, REEL_STRIDE = REEL_W / 8;
constexpr uint32_t REEL_MAX_PACKED = 60000, REEL_MAX_BODY = 480000;
constexpr int REEL_MAX_FRAMES = 48, REEL_MAX_PARTIALS = 40, REEL_MAX_PAGES = 6;
constexpr int REEL_MAX_HOLD_CS = 6000, REEL_MAX_TOTAL_CS = 9000;

struct ReelFrame {
  bool page;                 // a full refresh that starts from white
  uint8_t x0, bytes;         // in units of eight pixels
  uint16_t y0, rows, holdCs;
  uint32_t at;               // offset of its XOR data in the body
};

struct Reel {
  uint8_t* body = nullptr;
  uint32_t size = 0;
  bool dark = false, pages = false;
  uint8_t count = 0;
  uint8_t partials = 0;
  ReelFrame frame[REEL_MAX_FRAMES];
  const uint8_t* grey = nullptr;   // 30000 bytes, two bits a pixel, 0 white .. 3 black
};

// nullptr when the reel is sound, otherwise why it was refused.
const char* reelOpen(Reel& reel, const uint8_t* packed, size_t length);
void reelClose(Reel& reel);
// Turn the picture (bit 1 = ink) from frame n-1 into frame n.
void reelApply(const Reel& reel, int n, uint8_t* picture);
// Draw the last picture directly.
void reelLast(const Reel& reel, uint8_t* picture);

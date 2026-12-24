#include "reel.h"

#include <stdlib.h>
#include <string.h>

#include "miniz.h"                       // in the chip's ROM; tools/native and twin/ supply their own

#ifdef ESP32
#include <Arduino.h>
static void* big(size_t n) { void* p = ps_malloc(n); return p ? p : malloc(n); }
#else
static void* big(size_t n) { return malloc(n); }
#endif

static uint16_t u16(const uint8_t* p) { return uint16_t(p[0] | p[1] << 8); }
static uint32_t u32(const uint8_t* p) { return u16(p) | uint32_t(u16(p + 2)) << 16; }

static uint32_t crc32of(const uint8_t* p, size_t n) {
  static const uint32_t t[16] = {
    0x00000000, 0x1db71064, 0x3b6e20c8, 0x26d930ac, 0x76dc4190, 0x6b6b51f4, 0x4db26158, 0x5005713c,
    0xedb88320, 0xf00f9344, 0xd6d6a3e8, 0xcb61b38c, 0x9b64c2b0, 0x86d3d2d4, 0xa00ae278, 0xbdbdf21c};
  uint32_t c = ~0u;
  while (n--) { c ^= *p++; c = c >> 4 ^ t[c & 15]; c = c >> 4 ^ t[c & 15]; }
  return ~c;
}

void reelClose(Reel& r) {
  free(r.body);
  r = Reel();
}

static const char* check(Reel& r, const uint8_t* in, size_t length) {
  if (length < 18 || length > REEL_MAX_PACKED) return "size";
  if (memcmp(in, "GFR1", 4)) return "not a reel";
  const uint8_t flags = in[4], count = in[5];
  if (flags & ~7 || u16(in + 6)) return "from a newer studio";
  if (!count || count > REEL_MAX_FRAMES) return "frame count";
  const uint32_t size = u32(in + 8);
  if (size < 9 || size > REEL_MAX_BODY) return "body size";

  r.body = (uint8_t*)big(size);
  // 11 KB: far too much for the stack of any task here.
  auto* inflator = (tinfl_decompressor*)big(sizeof(tinfl_decompressor));
  if (!r.body || !inflator) { free(inflator); return "out of memory"; }
  tinfl_init(inflator);
  size_t used = length - 16, made = size;
  const auto status = tinfl_decompress(inflator, in + 16, &used, r.body, r.body, &made,
                                       TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF);
  free(inflator);
  if (status != TINFL_STATUS_DONE || made != size || used != length - 16) return "cut short";
  if (crc32of(r.body, size) != u32(in + 12)) return "damaged";

  uint32_t o = 0, time = 0;
  int partials = 0, pages = 0;
  for (int n = 0; n < count; n++) {
    if (size - o < 9) return "cut short";
    const uint8_t* p = r.body + o;
    ReelFrame& f = r.frame[n];
    const uint8_t kind = p[0];
    f = {kind == 0, p[1], p[2], u16(p + 3), u16(p + 5), u16(p + 7), o + 9};
    o += 9;
    if (kind > 1 || (n == 0 && kind)) return "frame kind";
    if (f.x0 + f.bytes > REEL_STRIDE || f.y0 + f.rows > REEL_H ||
        (f.page && (f.bytes != REEL_STRIDE || f.rows != REEL_H))) return "rectangle";
    if (f.holdCs > REEL_MAX_HOLD_CS) return "hold";
    const uint32_t bytes = uint32_t(f.rows) * f.bytes;
    if (size - o < bytes) return "cut short";
    o += bytes;
    f.page ? pages++ : partials++;
    time += f.holdCs + (f.page ? 150 : 45);
    if (partials > REEL_MAX_PARTIALS || pages > REEL_MAX_PAGES) return "refresh budget";
  }
  r.pages = flags & 4;
  if (time > uint32_t(REEL_MAX_TOTAL_CS) && !r.pages) return "too long";
  if (flags & 2) {
    if (size - o < 30000) return "cut short";
    r.grey = r.body + o;
    o += 30000;
  }
  if (o != size) return "trailing data";
  r.size = size;
  r.dark = flags & 1;
  r.count = count;
  r.partials = partials;
  return nullptr;
}

const char* reelOpen(Reel& r, const uint8_t* packed, size_t length) {
  r = Reel();
  const char* why = check(r, packed, length);
  if (why) reelClose(r);
  return why;
}

void reelApply(const Reel& r, int n, uint8_t* picture) {
  if (n < 0 || n >= r.count) return;
  const ReelFrame& f = r.frame[n];
  if (f.page) memset(picture, 0, REEL_STRIDE * REEL_H);
  const uint8_t* s = r.body + f.at;
  for (int y = 0; y < f.rows; y++) {
    uint8_t* d = picture + (f.y0 + y) * REEL_STRIDE + f.x0;
    for (int x = 0; x < f.bytes; x++) *d++ ^= *s++;
  }
}

void reelLast(const Reel& r, uint8_t* picture) {
  int from = r.count - 1;
  while (from > 0 && !r.frame[from].page) from--;
  for (int n = from; n < r.count; n++) reelApply(r, n, picture);
}

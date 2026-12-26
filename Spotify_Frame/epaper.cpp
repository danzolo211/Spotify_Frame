#include "epaper.h"
#include <SPI.h>
#include <GxEPD2_BW.h>

GFXcanvas1 canvas(SCREEN_W, SCREEN_H);

#if defined(PANEL_GDEY042T81)
static GxEPD2_BW<GxEPD2_420_GDEY042T81, GxEPD2_420_GDEY042T81::HEIGHT>
  display(GxEPD2_420_GDEY042T81(EPD_CS, EPD_DC, EPD_RST, EPD_BUSY));
#elif defined(PANEL_GDEW042T2)
static GxEPD2_BW<GxEPD2_420, GxEPD2_420::HEIGHT>
  display(GxEPD2_420(EPD_CS, EPD_DC, EPD_RST, EPD_BUSY));
#else
#error "Pick a panel in config.h"
#endif

static uint16_t partials = 0;
static uint32_t lastFullMs = 0;
static uint32_t lastPushMs = 0;
static uint32_t refreshes = 0;
static bool powerOffPending = false;
static uint32_t powerOffDueAt = 0;
static const int CLEAN_MAX_H = 100;
EpdTune epdTune;
// Both live in the large memory: the small one is what secure connections are made in.
static uint8_t* onGlass = nullptr;   // what the glass shows, bit 1 = ink
static uint8_t* lie = nullptr;       // and what a second wipe says it shows

static void remember(int x0, int y, int w0, int h) {
  if (!onGlass) return;
  const uint8_t* buf = canvas.getBuffer();
  for (int r = y; r < y + h; r++) memcpy(onGlass + r * (SCREEN_W / 8) + x0 / 8, buf + r * (SCREEN_W / 8) + x0 / 8, w0 / 8);
}

// The panel (SSD1683) holds two pictures, and every partial refresh swaps them: the
// one just shown becomes "previous", and the next command to write "current" lands
// in the older one. A partial refresh also compares the whole glass, not just its
// window. So after every refresh BOTH must be made equal to the glass. Write only
// one, and the next refresh brings back pieces of the picture before last.
static void settleBanks(const uint8_t* picture, int x, int y, int w, int h) {
  display.epd2.writeImagePartAgain(picture, x, y, SCREEN_W, SCREEN_H, x, y, w, h, true);
}

static void epdPowerOffNow() {
  display.epd2.powerOff();
  powerOffPending = false;
}

static void epdHoldPartialPower() {
  powerOffPending = true;
  powerOffDueAt = millis() + EPD_PARTIAL_POWER_HOLD_MS;
}

void epdInit() {
  onGlass = (uint8_t*)ps_calloc(SCREEN_W / 8 * SCREEN_H, 1);
  lie = (uint8_t*)ps_calloc(SCREEN_W / 8 * SCREEN_H, 1);
  SPI.begin(EPD_SCK, -1, EPD_MOSI, EPD_CS);
  display.init(115200, true, 2, false);   // short reset pulse for Waveshare
  display.setRotation(0);
  lastFullMs = millis();
}

void epdPush(PushMode mode, int x, int y, int w, int h) {
  // rate limit — protects the panel from anything pathological
  uint32_t since = millis() - lastPushMs;
  if (lastPushMs != 0 && since < MIN_REFRESH_GAP_MS) {
    delay(MIN_REFRESH_GAP_MS - since);
  }
  // upgrade to a clean full refresh when the budget says so
  if (mode != PUSH_FULL &&
      (partials >= PARTIALS_BEFORE_FULL ||
       millis() - lastFullMs >= FULL_EVERY_MS)) {
    mode = PUSH_FULL;
  }
  // canvas: bit 1 = ink; GxEPD2 buffer: bit 1 = white  -> invert
  const uint8_t* buf = canvas.getBuffer();

  // byte-align the partial window in x (the panel addresses partial windows on
  // 8-pixel boundaries); harmless for full/fast, used by PUSH_REGION.
  int x0 = x & ~7;
  int x1 = (x + w + 7) & ~7;
  int w0 = x1 - x0;
  if (x0 < 0) x0 = 0;
  if (w0 > SCREEN_W - x0) w0 = SCREEN_W - x0;

  switch (mode) {
    case PUSH_FULL:
      display.epd2.selectFastFullUpdate(!epdTune.deepFull);
      display.epd2.writeImageForFullRefresh(buf, 0, 0, SCREEN_W, SCREEN_H, true);   // both: it may show either
      display.refresh(false);
      partials = 0;
      lastFullMs = millis();
      break;
    case PUSH_FAST:
      display.epd2.writeImage(buf, 0, 0, SCREEN_W, SCREEN_H, true);
      display.refresh(true);
      partials++;
      break;
    case PUSH_REGION:
      display.epd2.writeImagePart(buf, x0, y, SCREEN_W, SCREEN_H, x0, y, w0, h, true);
      display.refresh(x0, y, w0, h);
      partials++;
      break;
  }
  if (mode == PUSH_REGION) settleBanks(buf, x0, y, w0, h);
  else settleBanks(buf, 0, 0, SCREEN_W, SCREEN_H);
  if (mode == PUSH_REGION) remember(x0, y, w0, h); else remember(0, 0, SCREEN_W, SCREEN_H);
  // Full refreshes can power down immediately. Partial refreshes stay powered
  // briefly so lyric/progress strips do not power-cycle the whole glass every
  // line; epdPowerTick() powers down once updates have gone quiet.
  if (mode == PUSH_FULL) epdPowerOffNow();
  else epdHoldPartialPower();
  lastPushMs = millis();
  refreshes++;
}

// The two-phase "clean" repaint of a small strip. Use it when old black pixels
// must be erased inside that strip (lyrics, resets/seeks). Phase 1 is visible,
// so callers keep the window small and disjoint from unrelated UI.
static void regionCleanCore(int x, int y, int w, int h) {
  if (w <= 0 || h <= 0) return;
  if (x < 0) { w += x; x = 0; }
  if (y < 0) { h += y; y = 0; }
  if (x >= SCREEN_W || w <= 0) return;
  if (y >= SCREEN_H || h <= 0) return;
  if (w > SCREEN_W - x) w = SCREEN_W - x;
  if (h > SCREEN_H - y) h = SCREEN_H - y;
  if (h > CLEAN_MAX_H) h = CLEAN_MAX_H;   // this helper is for small strips

  // byte-align x/w for the panel's partial RAM window
  int x0 = x & ~7;
  int x1 = (x + w + 7) & ~7;
  int w0 = x1 - x0;
  if (x0 < 0) x0 = 0;
  if (w0 > SCREEN_W - x0) w0 = SCREEN_W - x0;

  static uint8_t white[(SCREEN_W / 8) * CLEAN_MAX_H];   // all-white scratch (bit1 = white)
  memset(white, 0xFF, sizeof(white));

  const uint8_t* buf = canvas.getBuffer();

  // Phase 1 — blank the region to white, in both banks, so the next transition
  // starts from a clean white, not the old glyphs.
  display.epd2.writeImage(white, x0, y, w0, h, false);
  display.refresh(x0, y, w0, h);
  display.epd2.writeImageAgain(white, x0, y, w0, h, false);

  // Phase 2 — paint only this window's real content, a clean white->content
  // transition. Do not load the full canvas into current RAM here: on this
  // panel that can make unrelated rows visibly twitch during a strip refresh.
  display.epd2.writeImagePart(buf, x0, y, SCREEN_W, SCREEN_H,
                              x0, y, w0, h, true);
  display.refresh(x0, y, w0, h);
  settleBanks(buf, x0, y, w0, h);
  remember(x0, y, w0, h);

  epdHoldPartialPower();
  lastPushMs = millis();
  refreshes += 2;
}

void epdPushRegionClean(int x, int y, int w, int h) {
  uint32_t since = millis() - lastPushMs;
  if (lastPushMs != 0 && since < MIN_REFRESH_GAP_MS) {
    delay(MIN_REFRESH_GAP_MS - since);
  }
  regionCleanCore(x, y, w, h);
  partials += 2;   // counts toward the deep-clean budget, like other pushes
}

static void scratchWhiteRect(uint8_t* scratch, int sx, int sy, int sw, int sh,
                             const EpdCleanRect& r) {
  int rx0 = r.x & ~7;
  int rx1 = (r.x + r.w + 7) & ~7;
  int ry0 = r.y;
  int ry1 = r.y + r.h;
  if (rx0 < sx) rx0 = sx;
  if (rx1 > sx + sw) rx1 = sx + sw;
  if (ry0 < sy) ry0 = sy;
  if (ry1 > sy + sh) ry1 = sy + sh;
  if (rx0 >= rx1 || ry0 >= ry1) return;

  int bytesPerRow = sw / 8;
  int startByte = (rx0 - sx) / 8;
  int byteCount = (rx1 - rx0) / 8;
  for (int yy = ry0; yy < ry1; yy++) {
    memset(scratch + (yy - sy) * bytesPerRow + startByte, 0xFF, byteCount);
  }
}

void epdPushRegionMaskedClean(int x, int y, int w, int h,
                              const EpdCleanRect* cleanRects,
                              int cleanRectCount,
                              const uint8_t* phase1Canvas) {
  if (w <= 0 || h <= 0) return;
  if (x < 0) { w += x; x = 0; }
  if (y < 0) { h += y; y = 0; }
  if (x >= SCREEN_W || w <= 0) return;
  if (y >= SCREEN_H || h <= 0) return;
  if (w > SCREEN_W - x) w = SCREEN_W - x;
  if (h > SCREEN_H - y) h = SCREEN_H - y;
  if (h > CLEAN_MAX_H) h = CLEAN_MAX_H;

  int x0 = x & ~7;
  int x1 = (x + w + 7) & ~7;
  int w0 = x1 - x0;
  if (x0 < 0) x0 = 0;
  if (w0 > SCREEN_W - x0) w0 = SCREEN_W - x0;

  static uint8_t scratch[(SCREEN_W / 8) * CLEAN_MAX_H];
  const uint8_t* buf = canvas.getBuffer();
  const int screenBytesPerRow = SCREEN_W / 8;
  const int bytesPerRow = w0 / 8;
  const int srcByte0 = x0 / 8;

  // Start phase 1 from the caller's previous-region snapshot when supplied.
  // Falling back to the final canvas is fine for static-preserve pixels, but
  // the progress bar needs the old strip here so it cannot jump to its next
  // position during the white-clean phase.
  for (int row = 0; row < h; row++) {
    uint8_t* dst = scratch + row * bytesPerRow;
    const uint8_t* src = phase1Canvas
                           ? phase1Canvas + row * bytesPerRow
                           : buf + (y + row) * screenBytesPerRow + srcByte0;
    for (int col = 0; col < bytesPerRow; col++) dst[col] = ~src[col];
  }
  for (int i = 0; i < cleanRectCount; i++) {
    scratchWhiteRect(scratch, x0, y, w0, h, cleanRects[i]);
  }

  display.epd2.writeImage(scratch, x0, y, w0, h, false);
  display.refresh(x0, y, w0, h);
  display.epd2.writeImageAgain(scratch, x0, y, w0, h, false);

  display.epd2.writeImagePart(buf, x0, y, SCREEN_W, SCREEN_H,
                              x0, y, w0, h, true);
  display.refresh(x0, y, w0, h);
  settleBanks(buf, x0, y, w0, h);
  remember(x0, y, w0, h);
  epdHoldPartialPower();
  lastPushMs = millis();
  refreshes += 2;
}

void epdPushRegionDiff(int x, int y, int w, int h) {
  if (w <= 0 || h <= 0) return;
  if (x < 0) { w += x; x = 0; }
  if (y < 0) { h += y; y = 0; }
  if (x >= SCREEN_W || w <= 0) return;
  if (y >= SCREEN_H || h <= 0) return;
  if (w > SCREEN_W - x) w = SCREEN_W - x;
  if (h > SCREEN_H - y) h = SCREEN_H - y;
  if (h > CLEAN_MAX_H) h = CLEAN_MAX_H;

  int x0 = x & ~7;
  int x1 = (x + w + 7) & ~7;
  int w0 = x1 - x0;
  if (x0 < 0) x0 = 0;
  if (w0 > SCREEN_W - x0) w0 = SCREEN_W - x0;

  const uint8_t* buf = canvas.getBuffer();
  display.epd2.writeImagePart(buf, x0, y, SCREEN_W, SCREEN_H,
                              x0, y, w0, h, true);
  display.refresh(x0, y, w0, h);
  settleBanks(buf, x0, y, w0, h);
  remember(x0, y, w0, h);
  epdHoldPartialPower();
  lastPushMs = millis();
  refreshes++;
}

// Lyric strip repaint. Lyrics need the white phase to erase old glyphs cleanly;
// the important change is that the clean no longer immediately powers the whole
// panel down afterward, so the bottom strip stays stable.
void epdPushLyric(int x, int y, int w, int h) {
  regionCleanCore(x, y, w, h);
}

// ------------------------------------------------------------------ moments
int epdStoryStep(int x, int y, int w, int h) {
  if (w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > SCREEN_W || y + h > SCREEN_H) return 0;
  const int x0 = x & ~7, w0 = ((x + w + 7) & ~7) - x0;
  const uint8_t* buf = canvas.getBuffer();
  display.epd2.writeImagePart(buf, x0, y, SCREEN_W, SCREEN_H, x0, y, w0, h, true);
  display.refresh(x0, y, w0, h);
  partials++;
  refreshes++;
  int took = 1;
  // One differential update leaves a pale trace of every erased line. Tell the
  // controller those pixels are still black and let it drive just them to white again.
  for (int pass = 0; onGlass && lie && pass < epdTune.erase; pass++) {
    bool any = false;
    for (int r = y; r < y + h; r++)
      for (int c = x0 / 8; c < (x0 + w0) / 8; c++) {
        const int i = r * (SCREEN_W / 8) + c;
        const uint8_t gone = onGlass[i] & ~buf[i];
        any |= gone != 0;
        lie[i] = buf[i] | gone;
      }
    if (!any) break;
    display.epd2.writeImagePartToPrevious(lie, x0, y, SCREEN_W, SCREEN_H, x0, y, w0, h, true);
    display.epd2.writeImagePart(buf, x0, y, SCREEN_W, SCREEN_H, x0, y, w0, h, true);
    display.refresh(x0, y, w0, h);
    partials++;
    refreshes++;
    took++;
  }
  settleBanks(buf, x0, y, w0, h);
  remember(x0, y, w0, h);
  epdHoldPartialPower();
  lastPushMs = millis();
  return took;
}

uint32_t epdStepsSinceFull() { return partials; }

// The controller's four-tone mode needs its own voltages and waveform, which
// GxEPD2 has no call for, so this speaks to it directly: the sequence and table
// are Waveshare's (EPD_4in2_V2, "4Gray"). Both RAM banks together select one of
// four waveforms per pixel: 1,1 white; 0,1 light; 1,0 dark; 0,0 black, as seen on
// the glass. The other way round, the two greys trade places and a face looks like
// an X-ray. Everything is reset afterwards.
#if defined(PANEL_GDEY042T81)
static const SPISettings greySpi(4000000, MSBFIRST, SPI_MODE0);

static void raw(uint8_t command, std::initializer_list<uint8_t> data = {}) {
  SPI.beginTransaction(greySpi);
  digitalWrite(EPD_CS, LOW);
  digitalWrite(EPD_DC, LOW);
  SPI.transfer(command);
  digitalWrite(EPD_DC, HIGH);
  for (uint8_t b : data) SPI.transfer(b);
  digitalWrite(EPD_CS, HIGH);
  SPI.endTransaction();
}

static bool rawWait(uint32_t most) {
  const uint32_t t = millis();
  delay(2);
  while (digitalRead(EPD_BUSY) == HIGH) {
    if (millis() - t > most) return false;
    delay(5);
  }
  return true;
}

static void rawPlane(uint8_t command, const uint8_t* packed, uint8_t oneFor) {
  // oneFor: which of the four tones get a 1 in this bank
  raw(command);
  SPI.beginTransaction(greySpi);
  digitalWrite(EPD_CS, LOW);
  for (int i = 0; i < 30000; i += 2) {
    uint8_t b = 0;
    const uint16_t v = packed[i] << 8 | packed[i + 1];
    for (int p = 0; p < 8; p++) b = b << 1 | (oneFor >> (v >> (14 - p * 2) & 3) & 1);
    SPI.transfer(b);
  }
  digitalWrite(EPD_CS, HIGH);
  SPI.endTransaction();
}

#include "grey_waveform.h"

void epdGrey(const uint8_t* packed) {
  const uint32_t since = millis() - lastPushMs;
  if (lastPushMs && since < MIN_REFRESH_GAP_MS) delay(MIN_REFRESH_GAP_MS - since);
  if (powerOffPending) epdPowerOffNow();
  digitalWrite(EPD_RST, HIGH); delay(10);
  digitalWrite(EPD_RST, LOW); delay(2);
  digitalWrite(EPD_RST, HIGH); delay(10);
  raw(0x12);
  rawWait(1000);
  raw(0x21, {0x00, 0x00});
  raw(0x3C, {0x03});
  raw(0x0C, {0x8B, 0x9C, 0xA4, 0x0F});
  raw(0x32);
  SPI.beginTransaction(greySpi);
  digitalWrite(EPD_CS, LOW);
  for (int i = 0; i < 227; i++) SPI.transfer(GREY_WAVEFORM[i]);
  digitalWrite(EPD_CS, HIGH);
  SPI.endTransaction();
  raw(0x3F, {GREY_WAVEFORM[227]});
  raw(0x03, {GREY_WAVEFORM[228]});
  raw(0x04, {GREY_WAVEFORM[229], GREY_WAVEFORM[230], GREY_WAVEFORM[231]});
  raw(0x2C, {GREY_WAVEFORM[232]});
  raw(0x11, {0x03});
  raw(0x44, {0x00, 0x31});
  raw(0x45, {0x00, 0x00, 0x2B, 0x01});
  raw(0x4E, {0x00});
  raw(0x4F, {0x00, 0x00});
  rawPlane(0x24, packed, 0b0101);        // white, dark
  raw(0x4E, {0x00});
  raw(0x4F, {0x00, 0x00});
  rawPlane(0x26, packed, 0b0011);        // white, light
  raw(0x22, {0xCF});
  raw(0x20);
  if (!rawWait(8000)) Serial.println("panel: the four-tone refresh did not finish");
  // Back to the library, from a clean reset. Its idea of "previous" is now
  // wrong, so whatever comes next must be a full refresh.
  display.init(0, true, 2, false);
  partials = PARTIALS_BEFORE_FULL;
  lastPushMs = millis();
  refreshes++;
}
#else
void epdGrey(const uint8_t*) {}
#endif

void epdPowerTick() {
  if (powerOffPending && (int32_t)(millis() - powerOffDueAt) >= 0) {
    epdPowerOffNow();
  }
}

uint32_t epdRefreshCount() { return refreshes; }

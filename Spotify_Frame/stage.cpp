#include "stage.h"

#include "config.h"
#include "epaper.h"
#include "moments.h"
#include "ota.h"
#include "qr.h"
#include "relay.h"
#include "render.h"
#include "scenes.h"
#include "state.h"

#include <Preferences.h>
#include <time.h>

StageFlags stageFlags;
extern void showIdle();                 // Spotify_Frame.ino: whatever belongs there now

static constexpr uint32_t FOREVER = 0;

// What is being played.
static Reel reel;
static int frameNo = -1;                // the picture on the glass
static bool playing = false;
static uint32_t frameAt = 0;
static String playingId;                // "" for the frame's own scenes
static uint32_t sceneUntil = 0;
static bool wantGrey = false, night = false, dark = false;
// After it.
static uint32_t settleAt = 0;
static uint32_t turnAt = 0;             // the next page of a long letter
static bool shortStory = false;         // not a photo, note, or paged letter
static uint32_t nextMomentAt = 0;       // keep space between queued stories even after returning to Scripture
static String recentStoryId;            // keep the physical heart button useful just after a story
static uint32_t pairUntil = 0;
static Mode pairedFrom = MODE_VERSE;
static bool pairHis = false;
static uint32_t pairSince = 0;
// Wear.
static uint32_t hourStart = 0, dayStart = 0;
static uint16_t stepsHour = 0, stepsDay = 0;
static bool stateWanted = false;
static uint32_t stateAt = 0;
static bool restored = false;

static uint32_t clockNow() { const time_t t = time(nullptr); return t > 1600000000 ? (uint32_t)t : 0; }

// ----------------------------------------------------------------- settings
static void loadFlags() {
  Preferences p;
  if (!p.begin("gf_stage", true)) return;
  stageFlags.motion = p.getBool("motion", false);
  stageFlags.grey = p.getBool("grey", false);
  stageFlags.night = p.getBool("night", true);
  stageFlags.memories = p.getBool("memories", true);
  stageFlags.visits = p.getBool("visits", false);
  stageFlags.touchPin = p.getUChar("touch", 0);
  p.end();
}

bool stageSaveFlags() {
  Preferences p;
  if (!p.begin("gf_stage", false)) return false;
  p.putBool("motion", stageFlags.motion);
  p.putBool("grey", stageFlags.grey);
  p.putBool("night", stageFlags.night);
  p.putBool("memories", stageFlags.memories);
  p.putBool("visits", stageFlags.visits);
  p.putUChar("touch", stageFlags.touchPin);
  p.end();
  stateWanted = true;
  return true;
}

// ------------------------------------------------------------------- talking
static void tell(const char* e, const char* id, const char* key = nullptr, uint32_t value = 0, const char* why = nullptr) {
  JsonDocument d;
  d["e"] = e;
  d["i"] = id;
  d["t"] = clockNow();
  if (key) d[key] = value;
  if (why) d["why"] = why;
  String s;
  serializeJson(d, s);
  relayTell(s);
}

extern bool updateAutoEnabled();

static void tellState() {
  JsonDocument d;
  d["e"] = "state";
  d["t"] = clockNow();
  d["v"] = otaVersion();
  d["u"] = otaStatus().runningSequence;
  d["auto"] = updateAutoEnabled();
  d["up"] = millis() / 1000;
  d["quiet"][0] = settings.quietStart;
  d["quiet"][1] = settings.quietEnd;
  d["asleep"] = app.quiet;
  d["motion"] = stageFlags.motion;
  d["story_return"] = true;
  d["grey"] = stageFlags.grey;
  d["night"] = stageFlags.night;
  d["memories"] = stageFlags.memories;
  d["visits"] = stageFlags.visits;
  d["name"] = settings.herName;
  d["tz"] = TIMEZONE;
  d["key"] = pushPublicKey();
  d["push"][0] = pushOn(PUSH_HER);
  d["push"][1] = pushOn(PUSH_HIM);
  d["n"] = momentsCount();
  if (app.note.active && app.note.moment) d["now"] = app.note.id;
  JsonArray list = d["list"].to<JsonArray>();
  for (int i = momentsCount() - 1, k = 0; i >= 0 && k < 60; i--, k++) {
    const Moment& m = *momentAt(i);
    JsonObject o = list.add<JsonObject>();
    o["i"] = m.id;
    if (m.show) o["s"] = m.show;
    if (!m.shown) continue;              // still a surprise: say nothing about it
    o["d"] = m.shown;
    o["m"] = m.made;
    o["k"] = m.kind;
    o["x"] = m.text;
    if (m.flags & M_HEART) o["h"] = 1;
  }
  String s;
  serializeJson(d, s);
  relayTell(s);
}

// ----------------------------------------------------------------- the glass
static bool motionAllowed(int steps) {
  const uint32_t now = millis();
  if (now - hourStart >= 3600000UL) { hourStart = now; stepsHour = 0; }
  if (now - dayStart >= 86400000UL) { dayStart = now; stepsDay = 0; }
  if (stepsHour + steps > MOTION_PER_HOUR || stepsDay + steps > MOTION_PER_DAY) return false;
  // The chip runs some 15-25 degrees warmer than the room, and the panel is
  // rated 0-50 C; fast updates smear well before that when it is cold.
  const float chip = temperatureRead();
  return chip != chip || (chip > 18 && chip < 72);
}

static void drawMoon() {
  if (!night || !clockNow()) return;
  // days since a new moon (6 January 2000, 18:14 UTC)
  const double age = fmod((clockNow() - 947182440.0) / 86400.0, 29.530588853);
  const uint8_t* s = SCENE_MOON[int(age / 29.530588853 * MOON_PHASES + .5) % MOON_PHASES];
  uint8_t* c = canvas.getBuffer();
  for (int y = 0; y < MOON_ROWS; y++)
    for (int x = 0; x < MOON_BYTES; x++) c[(SCENE_MOON_Y + y) * REEL_STRIDE + SCENE_MOON_X + x] &= ~pgm_read_byte(s + y * MOON_BYTES + x);
}

// Cards are intended to be read at leisure, even when their arrival is animated.
// A short story is a performance; leave a brief beat for its final picture.
static bool restAsStory(const Moment& m, const Reel& r, bool arrivalOrReplay) {
  if (!arrivalOrReplay || r.pages || r.count < 2) return false;
  for (const char* card : {"photo", "tag", "press", "quiet", "postcard", "verse", "long", "drawn", "tree"})
    if (!strcmp(m.kind, card)) return false;
  return true;
}

static void finish() {
  playing = false;
  settleAt = 0;
  if (wantGrey && reel.grey) epdGrey(reel.grey);
  else if (!shortStory && epdStepsSinceFull() > 8) settleAt = (millis() + SETTLE_MS) | 1;
  if (!playingId.length()) { reelClose(reel); return; }

  Moment* m = momentById(playingId.c_str());
  const uint32_t now = clockNow();
  app.note.since = millis();
  if (shortStory) {
    // The next full refresh will draw Scripture (or resume music), not re-ink
    // the old story. Keep the final image visible for a few seconds, not hours.
    app.note.until = (millis() + STORY_REST_MS) | 1;
    nextMomentAt = (millis() + MOMENT_APART_S * 1000UL) | 1;
    recentStoryId = playingId;
  }
  if (reel.pages && reel.count > 1) turnAt = (millis() + reel.frame[0].holdCs * 10UL) | 1;
  else reelClose(reel);
  if (!m) return;
  const bool first = !m->shown;
  if (first) m->shown = now ? now : 1;   // 1: shown, but the clock was not set
  // A completed short story is a keepsake, not a screen to restore after reboot.
  m->until = shortStory ? 0 : (now ? now + (int32_t)(app.note.until - millis()) / 1000 : 1);
  if (m->plays < 255) m->plays++;
  momentsSave();
  if (first) {
    tell("shown", m->id, "d", m->shown);
    // The picture goes along at once, so it is waiting when she opens her app, even
    // if this frame is unplugged by then.
    std::vector<uint8_t> item;
    if (momentsLoadFile(m->id, item)) relayTellItem(m->id, std::move(item));
    pushKnock(PUSH_HER);
    pushKnock(PUSH_HIM);
  }
}

static bool start(bool move, bool grey) {
  wantGrey = grey;
  dark = reel.dark;
  turnAt = settleAt = 0;
  int steps = 0;
  for (int i = 0; i < reel.count; i++) steps += !reel.frame[i].page;
  if (!move || reel.pages || reel.count < 2 || !motionAllowed(steps * (1 + epdTune.erase))) {
    if (reel.pages) reelApply(reel, 0, canvas.getBuffer()); else reelLast(reel, canvas.getBuffer());
    drawMoon();
    frameNo = reel.pages ? 0 : reel.count - 1;
    // Going straight to four tones: skip a needless flash first.
    if (!(wantGrey && reel.grey)) epdPush(PUSH_FULL);
    finish();
    return true;
  }
  frameNo = 0;
  reelApply(reel, 0, canvas.getBuffer());
  drawMoon();
  epdPush(PUSH_FULL);
  playing = true;
  frameAt = millis();
  return true;
}

// One picture per call, so the rest of the loop keeps breathing.
static void step() {
  if (millis() - frameAt < reel.frame[frameNo].holdCs * 10UL) return;
  if (frameNo + 1 >= reel.count) { finish(); return; }
  const ReelFrame& f = reel.frame[++frameNo];
  reelApply(reel, frameNo, canvas.getBuffer());
  if (f.page) { drawMoon(); epdPush(PUSH_FULL); }
  else {
    // Every refresh counts against the hour, the second wipe too.
    const int took = epdStoryStep(f.x0 * 8, f.y0, f.bytes * 8, f.rows);
    stepsHour += took;
    stepsDay += took;
  }
  frameAt = millis();
#if GF_BENCH
  Serial.printf("step %d %lu\n", frameNo, (unsigned long)frameAt);
#endif
}

static bool showMoment(Moment& m, bool move, uint16_t holdMin, bool restoring = false) {
  reelClose(reel);
  if (const char* why = momentsOpenReel(m.id, reel)) {
    // It was sound when it arrived, so the file is gone or damaged. Do not try forever.
    Serial.printf("stage: %s: %s\n", m.id, why);
    char id[12];
    strcpy(id, m.id);
    tell("refused", id, nullptr, 0, why);
    momentsRemove(id);
    return false;
  }
  if (restoring && restAsStory(m, reel, true)) {
    // 2.2.1 could persist a completed animation with a many-hour hold.
    // After updating, keep the keepsake but do not resurrect that display.
    m.until = 0;
    momentsSave();
    reelClose(reel);
    return true;
  }
  playingId = m.id;
  shortStory = restAsStory(m, reel, move);
  night = false;
  app.note = NoteState();
  app.note.active = app.note.moment = true;
  app.note.text = m.text;
  app.note.id = m.id;
  app.note.since = millis();
  app.note.until = (millis() + holdMin * 60000UL) | 1;
  app.mode = MODE_NOTE;
  return start(move && stageFlags.motion, stageFlags.grey);
}

static bool showScene(const Scene& s, bool move, uint32_t forMs, bool grey = false) {
  reelClose(reel);
  if (const char* why = reelOpen(reel, s.data, s.size)) { Serial.printf("stage: scene: %s\n", why); return false; }
  playingId = "";
  shortStory = false;
  sceneUntil = forMs == FOREVER ? 0 : (millis() + forMs) | 1;
  app.mode = MODE_SCENE;
  return start(move, grey);
}

void stageShowNote() {
  Moment* m = momentById(app.note.id.c_str());
  if (playing || !m) { if (!m) app.note.active = false; return; }
  if (shortStory || (app.note.until && (int32_t)(millis() - app.note.until) >= 0)) {
    stagePutAway();
    app.note.active = false;
    return;
  }
  const uint32_t until = app.note.until, since = app.note.since;
  const uint32_t left = until ? max<int32_t>(until - millis(), 60000) : 3600000;
  if (!showMoment(*m, false, left / 60000)) { app.note.active = false; return; }
  app.note.since = since;
}

void stagePutAway() {
  turnAt = settleAt = 0;
  shortStory = false;
  stateWanted = true;
  if (!playing) reelClose(reel);
  Moment* m = app.note.moment ? momentById(app.note.id.c_str()) : nullptr;
  if (m && m->until) { m->until = 0; momentsSave(); }
}

// --------------------------------------------------------------- own scenes
static int season() {
  const time_t t = clockNow();
  struct tm l;
  localtime_r(&t, &l);
  return ((l.tm_mon + 1) % 12) / 3;      // Dec-Feb 0, Mar-May 1, Jun-Aug 2, Sep-Nov 3
}

bool stageNight() {
  if (!stageFlags.night || !clockNow()) return false;
  const uint32_t day = clockNow() / 86400;
  night = true;
  return showScene(SCENE_NIGHT[season()][day % NIGHTS_PER_SEASON], stageFlags.motion && app.mode != MODE_SPOTIFY, FOREVER);
}

bool stageMorning() {
  night = false;
  return stageFlags.night && clockNow() && showScene(SCENE_MORNING[season()], stageFlags.motion, 15UL * 60000);
}

bool stageTry(const String& what) {
  if (playing) return false;
  if (app.note.active) { stagePutAway(); app.note.active = false; }
  night = what == "night";
  // These run whether or not the switch is on: that is how it gets decided.
  if (what == "motion")  return showScene(SCENE_HELLO, true, 120000);
  if (what == "chart")   return showScene(SCENE_CHART, false, 600000);
  if (what == "grey")    return showScene(SCENE_CHART, false, 600000, true);
  if (what == "visit")   return showScene(SCENE_VISIT[random(VISITS)], true, 60000);
  if (what == "morning") return showScene(SCENE_MORNING[season()], stageFlags.motion, 120000);
  if (what == "night")   return showScene(SCENE_NIGHT[season()][0], stageFlags.motion, 120000);
  return false;
}

bool stageReplay(const char* id) {
  if (playing) return false;
  Moment* m = id ? momentById(id) : nullptr;
  if (!id) for (int i = 0; i < momentsCount(); i++) { Moment* x = momentAt(i); if (x->shown && (!m || x->shown >= m->shown)) m = x; }
  if (!m || (id && !m->shown)) return false;
  if (app.note.active && app.note.id != m->id) stagePutAway();
  return showMoment(*m, true, min<int>(m->hold, 60));
}

// ------------------------------------------------------------------- pairing
void stagePair(bool his) {
  if (playing) return;
  if (app.mode != MODE_PAIR) pairedFrom = app.mode;
  turnAt = settleAt = 0;
  pairHis = his;
  pairSince = clockNow();
  app.mode = MODE_PAIR;
  const String url = String(APP_URL) + (his ? "send/#k=" : "keep/#k=") + relayKeyText();
  renderPairing(url, his, settings.herName);
  epdPush(PUSH_FULL);
  pairUntil = (millis() + 180000UL) | 1;
}

// ------------------------------------------------------------------- the button
static void stampHeart() {
  const bool activeMoment = app.note.active && app.note.moment && app.mode == MODE_NOTE;
  Moment* m = activeMoment ? momentById(app.note.id.c_str()) : nullptr;
  if (!m && app.mode == MODE_VERSE && nextMomentAt && (int32_t)(millis() - nextMomentAt) < 0)
    m = momentById(recentStoryId.c_str());
  if (!m || playing) return;
  const bool had = m->flags & M_HEART;
  m->flags |= M_HEART | M_SEEN;
  if (!had) { momentsSave(); tell("heart", m->id, "on", 1); pushKnock(PUSH_HIM); }
  if (!activeMoment) return;   // acknowledge a just-finished story without drawing over Scripture
  // A small heart in the corner says "it knows".
  static const uint16_t H[13] = {0x3C78, 0x7EFC, 0xFFFE, 0xFFFE, 0xFFFE, 0xFFFE, 0x7FFC, 0x3FF8, 0x1FF0, 0x0FE0, 0x07C0, 0x0380, 0x0100};
  canvas.fillRect(368, 276, 24, 20, dark ? 1 : 0);
  for (int y = 0; y < 13; y++) for (int x = 0; x < 16; x++) if (H[y] >> (15 - x) & 1) canvas.drawPixel(373 + x, 279 + y, dark ? 0 : 1);
  if (epdStepsSinceFull() >= PARTIALS_BEFORE_FULL) epdPush(PUSH_FULL);
  else epdStoryStep(368, 276, 24, 20);
}

static bool pressed() {
  if (digitalRead(BUTTON_PIN) == LOW) return true;
  if (!stageFlags.touchPin) return false;
  static uint32_t at = 0, base = 0;
  static bool on = false;
  if (millis() - at < 40) return on;
  at = millis();
  const uint32_t v = touchRead(stageFlags.touchPin);
  if (!base) base = v;
  on = v > base + base / 5;
  if (!on) base += ((int32_t)(v - base)) / 16;      // follow slow drift
  else if (v > base * 4) on = false;                // a fault, not a finger
  return on;
}

static void buttonTick() {
  static uint32_t downAt = 0;
  static bool down = false, done = false;
  const bool p = pressed();
  if (p && !down) { down = true; done = false; downAt = millis(); return; }
  const uint32_t held = millis() - downAt;
  if (p && down && !done && held >= 4000) { done = true; if (!playing) stagePair(app.mode == MODE_PAIR); return; }
  if (p || !down) return;
  down = false;
  if (done || held < 40 || playing) return;
  if (app.mode == MODE_PAIR) { pairUntil = millis() | 1; return; }
  if (held >= 900) stampHeart(); else stageReplay(nullptr);
}

// ------------------------------------------------------------------ the phones
static void refuse(const std::vector<uint8_t>& item, const char* why) {
  // Say which one, if it can be read at all.
  const size_t meta = item.size() > 2 ? item[0] | item[1] << 8 : 0;
  JsonDocument d;
  if (meta < 2 || meta + 2 > item.size() || deserializeJson(d, (const char*)item.data() + 2, meta)) return;
  const char* id = d["id"] | "";
  if (momentIdOk(id)) tell("refused", id, nullptr, 0, why);
}

static void obey(const JsonDocument& d) {
  const String c = d["c"] | "";
  const char* id = d["i"] | "";
  const uint32_t sent = d["t"] | 0u, now = clockNow();
  if (now && (sent + 14 * 86400UL < now || sent > now + 86400)) return;
  Moment* m = momentIdOk(id) ? momentById(id) : nullptr;

  if (c == "hello") {
    stateWanted = true;
    // The phone the code is meant for has it. Put the code away, so that what is sent next can be seen.
    const char* who = d["r"] | "";
    if (app.mode == MODE_PAIR && pairSince && sent + 30 > pairSince && !strcmp(who, pairHis ? "him" : "her")) pairUntil = millis() | 1;
  }
  else if (c == "heart" && m && m->shown) {
    const bool on = d["on"] | true;
    if (on != bool(m->flags & M_HEART)) { m->flags ^= M_HEART; m->flags |= M_SEEN; momentsSave(); if (on) pushKnock(PUSH_HIM); }
    tell("heart", id, "on", on);
  } else if (c == "cancel" || c == "remove") {
    const bool gone = !m || (c == "cancel" ? !m->shown : true);
    if (m && gone) {
      if (app.note.active && app.note.id == id) app.pending.clearNote = true;
      if (!playing || playingId != id) momentsRemove(id); else return;
    }
    tell(gone ? "gone" : "shown", id, "d", gone ? now : m->shown);
  } else if (c == "play" && m && m->shown) {
    if (!app.quiet && now && sent + 600 > now) stageReplay(id);     // not an hour later
  } else if (c == "fetch") {
    int n = 0;
    for (JsonVariantConst v : d["i"].as<JsonArrayConst>()) {
      const char* want = v | "";
      const Moment* w = momentIdOk(want) ? momentById(want) : nullptr;
      std::vector<uint8_t> item;
      if (w && w->shown && n++ < 6 && momentsLoadFile(want, item)) relayTellItem(want, std::move(item));
    }
  } else if (c == "push") {
    const bool ok = pushSubscribe(!strcmp(d["r"] | "", "him") ? PUSH_HIM : PUSH_HER, d["to"] | "");
    if (!ok) tell("refused", "push");
    stateWanted = true;
  } else if (c == "clear") app.pending.clearNote = true;
  else if (c == "set") {
    static uint32_t newest = 0;
    if (sent < newest) return;
    newest = sent;
    if (d["quiet"].is<JsonArrayConst>()) {
      settings.quietStart = constrain(d["quiet"][0] | 23, 0, 23);
      settings.quietEnd = constrain(d["quiet"][1] | 7, 0, 23);
      settings.save();
    }
    // The two display switches are deliberately not here: they belong to
    // someone standing in front of the glass.
    if (d["night"].is<bool>()) stageFlags.night = d["night"];
    if (d["memories"].is<bool>()) stageFlags.memories = d["memories"];
    if (d["visits"].is<bool>()) stageFlags.visits = d["visits"];
    stageSaveFlags();
  }
}

static void mailTick() {
  Arrival a;
  for (int n = 0; n < 4 && relayTake(a); n++) {
    if (a.cursor.length()) { relayCommit(a.cursor); continue; }
    if (a.data.empty()) continue;
    if (a.data[0] == '{') {
      JsonDocument d;
      if (!deserializeJson(d, (const char*)a.data.data(), a.data.size(), DeserializationOption::NestingLimit(4))) obey(d);
      continue;
    }
    if (a.data[0] != 'G') continue;
    a.data.erase(a.data.begin());
    bool isNew;
    if (const char* why = momentsAdd(a.data.data(), a.data.size(), isNew)) { refuse(a.data, why); continue; }
    const size_t meta = a.data[0] | a.data[1] << 8;
    JsonDocument d;
    deserializeJson(d, (const char*)a.data.data() + 2, meta);
    const char* id = d["id"] | "";
    const Moment* m = momentById(id);
    if (m && m->shown) tell("shown", id, "d", m->shown); else tell("got", id);
  }
}

// --------------------------------------------------------------- the frame's day
static void memoryTick(uint32_t now) {
  static uint32_t last = 0;
  if (!last) last = millis();
  if (!stageFlags.memories || millis() - last < 5UL * 3600000) return;
  last = millis();
  int n = 0;
  Moment* pick = nullptr;
  for (int i = 0; i < momentsCount(); i++) {
    Moment* m = momentAt(i);
    if ((m->flags & M_HEART) && m->shown > 1 && m->shown + 4 * 86400UL < now && random(++n) == 0) pick = m;
  }
  if (pick) showMoment(*pick, false, 40);
}

static void visitTick(uint32_t now) {
  static int day = -1, minute = 0;
  if (!stageFlags.visits || !stageFlags.motion) return;
  const time_t t = now;
  struct tm l;
  localtime_r(&t, &l);
  const int m = l.tm_hour * 60 + l.tm_min;
  if (l.tm_yday != day) { day = l.tm_yday; minute = 600 + random(540); if (m > minute) minute = 1441; }
  if (m < minute) return;
  minute = 1441;
  night = false;
  showScene(SCENE_VISIT[random(VISITS)], true, 45000);
}

void stageBegin() {
  loadFlags();
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  momentsBegin();
  relayBegin();
  stateWanted = true;                    // after a restart, tell the phones where things stand
  hourStart = dayStart = millis();
}

bool stageTick(bool musicOn) {
  if (playing) { step(); if (playing) return true; }
  // Let the main loop replace a finished story before polling mail.
  if (shortStory && app.mode == MODE_NOTE && app.note.active &&
      (int32_t)(millis() - app.note.until) >= 0) return false;
  mailTick();
  buttonTick();
  if (playing) return true;
  const uint32_t now = clockNow();

  if (app.mode == MODE_PAIR) {
    if ((int32_t)(millis() - pairUntil) < 0) return true;
    pairUntil = 0;
    app.mode = pairedFrom;
    showIdle();
    return playing;
  }

  if (stateWanted && now && millis() - stateAt > 5000 && relayHealthy()) { stateWanted = false; stateAt = millis(); tellState(); }

  if (app.mode == MODE_SCENE) {
    if (sceneUntil && (int32_t)(millis() - sceneUntil) >= 0) { sceneUntil = 0; showIdle(); return playing; }
  }
  const bool moment = app.mode == MODE_NOTE && app.note.active && app.note.moment;
  if (settleAt && (int32_t)(millis() - settleAt) >= 0) {
    settleAt = 0;
    if (moment || app.mode == MODE_SCENE) epdPush(PUSH_FULL);
  }
  if (turnAt && (int32_t)(millis() - turnAt) >= 0) {
    turnAt = 0;
    if (moment && reel.count > 1) {
      // The first time through at reading pace, after that one page every three minutes.
      frameNo = (frameNo + 1) % reel.count;
      reelApply(reel, frameNo, canvas.getBuffer());
      epdPush(PUSH_FULL);
      const bool reading = millis() - app.note.since < 600000UL;
      turnAt = (millis() + (reading ? reel.frame[frameNo].holdCs * 10UL : 180000UL)) | 1;
    }
  }

  // Pick up where a power cut left off, once the time is known.
  if (!restored && now) {
    restored = true;
    Moment* m = nullptr;
    for (int i = 0; i < momentsCount(); i++) if (momentAt(i)->shown && momentAt(i)->until > now) m = momentAt(i);
    if (m && !app.note.active && app.mode == MODE_VERSE && !musicOn) { showMoment(*m, false, (m->until - now) / 60 + 1, true); return playing; }
  }

  static uint32_t looked = 0;
  if (millis() - looked < 500) return false;
  looked = millis();
  if (app.pending.newNote) return false;
  if (nextMomentAt) {
    if ((int32_t)(millis() - nextMomentAt) < 0) return false;
    nextMomentAt = 0;
    recentStoryId = "";
  }
  if (moment && millis() - app.note.since < MOMENT_APART_S * 1000UL) return false;
  if (Moment* m = momentsDue(now, app.quiet)) {
    if (app.note.active) stagePutAway();
    showMoment(*m, true, m->hold);
    return playing;
  }
  if (now && app.mode == MODE_VERSE && !app.quiet && !musicOn && !app.note.active) { memoryTick(now); if (!playing && app.mode == MODE_VERSE) visitTick(now); }
  return playing;
}

#if GF_BENCH
// Test builds only: put any reel on the glass.
bool stageBench(const uint8_t* data, size_t size, bool move, bool grey) {
  if (playing) return false;
  if (app.note.active) { stagePutAway(); app.note.active = false; }
  night = false;
  const Scene s = {data, (uint32_t)size};
  return showScene(s, move, 1800000, grey);
}
#endif

void stageReport(JsonDocument& d) {
  d["motion"] = stageFlags.motion;
  d["story_return"] = true;
  d["grey"] = stageFlags.grey;
  d["night"] = stageFlags.night;
  d["memories"] = stageFlags.memories;
  d["visits"] = stageFlags.visits;
  d["touch_pin"] = stageFlags.touchPin;
  d["playing"] = playing;
  d["moments"] = momentsCount();
  d["relay_ok"] = relayHealthy();
  d["relay_quiet_s"] = relayHealthy() ? (int32_t)relayQuietForS() : -1;
  d["outgoing"] = relayWaiting();
  d["push_her"] = pushOn(PUSH_HER);
  d["push_him"] = pushOn(PUSH_HIM);
  d["steps_today"] = stepsDay;
  d["chip_c"] = (int)temperatureRead();
}

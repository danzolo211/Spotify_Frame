#include "relay.h"
#include "config.h"
#include "crypt.h"
#include "state.h"
#include "trust.h"

#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_heap_caps.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/task.h>
#include <deque>
#include <time.h>

static constexpr size_t PART = 3000;               // sealed and encoded, just under ntfy's 4096
static constexpr size_t PAYLOAD_MAX = 65000;
static constexpr uint32_t POLL_MS = 15000, POLL_AWAKE_MS = 3000, POLL_SPARE_MS = 90000, AWAKE_MS = 120000;
static constexpr int ASSEMBLIES = 6;
static const char* const RELAYS[] = RELAY_URLS;
static constexpr int BOXES = sizeof RELAYS / sizeof RELAYS[0];

struct Out { uint8_t id[8]; std::vector<uint8_t> data; size_t part = 0; bool item = false, sending = false; };
struct Assembly { uint8_t id[8]; uint8_t parts = 0; uint32_t have = 0, at = 0; std::vector<std::vector<uint8_t>> part; };

static uint8_t key[32], downKey[32], upKey[32], signer[32];
static String downTopic, upTopic, signerPub, cursor[BOXES];
static SemaphoreHandle_t lock;                     // guards everything below
static std::deque<Arrival> inbox;
static std::deque<Out> outbox;
static String endpoint[2];
static bool knock[2];
static uint32_t knockedAt[2];
static volatile bool seen = false;
static volatile uint32_t seenAt = 0;
static uint32_t awakeUntil = 0;

struct Hold { Hold() { xSemaphoreTake(lock, portMAX_DELAY); } ~Hold() { xSemaphoreGive(lock); } };

// The bookmark: the last message read in each mailbox, with commas between.
static String bookmark() {
  String all = cursor[0];
  for (int i = 1; i < BOXES; i++) all += "," + cursor[i];
  return all;
}

static String topicOf(const char* info) {
  uint8_t t[16];
  derive(key, info, t, sizeof t);
  return "gf" + b64url(t, sizeof t);
}

bool relayHealthy() { return seen; }
uint32_t relayQuietForS() { return seen ? (millis() - seenAt) / 1000 : UINT32_MAX; }
String relayKeyText() { return b64url(key, sizeof key); }
String pushPublicKey() { return signerPub; }
size_t relayWaiting() { Hold h; return outbox.size(); }

static bool secret(Preferences& p, const char* name, uint8_t out[32], bool (*make)(uint8_t*)) {
  if (p.getBytesLength(name) == 32 && p.getBytes(name, out, 32) == 32) return true;
  return make(out) && p.putBytes(name, out, 32) == 32;
}

void relayNewKey() {
  Preferences p;
  if (!p.begin("gf_relay", false)) return;
  for (const char* k : {"key", "cursor", "push0", "push1"}) p.remove(k);
  p.end();
}

bool relayTake(Arrival& a) {
  Hold h;
  if (inbox.empty()) return false;
  a = std::move(inbox.front());
  inbox.pop_front();
  return true;
}

void relayCommit(const String& to) {
  Preferences p;
  if (p.begin("gf_relay", false)) { p.putString("cursor", to); p.end(); }
}

void relayTell(const String& json) {
  Out o;
  esp_fill_random(o.id, 8);
  o.data.assign(json.begin(), json.end());
  Hold h;
  // The state message repeats all of this, so an old one is safe to let go.
  if (outbox.size() >= 24) for (auto i = outbox.begin(); i != outbox.end(); ++i) if (!i->item && !i->part && !i->sending) { outbox.erase(i); break; }
  if (outbox.size() < 32) outbox.push_back(std::move(o));
}

void relayTellItem(const char* id, std::vector<uint8_t>&& item) {
  Out o;
  std::vector<uint8_t> raw;
  if (!unb64url(id, strlen(id), raw) || raw.size() != 8) return;
  memcpy(o.id, raw.data(), 8);
  o.item = true;
  o.data = std::move(item);
  o.data.insert(o.data.begin(), 'G');
  Hold h;
  for (const Out& w : outbox) if (w.item && !memcmp(w.id, o.id, 8)) return;
  if (outbox.size() < 32) outbox.push_back(std::move(o));
}

// ------------------------------------------------------------------ Web Push
static bool endpointOk(const String& e) {
  if (!e.startsWith("https://") || e.length() > 600) return false;
  const int slash = e.indexOf('/', 8);
  if (slash < 0) return false;
  const String host = e.substring(8, slash);
  for (const char* c = e.c_str(); *c; c++) if (*c <= ' ' || *c > '~' || *c == '"' || *c == '\\') return false;
  if (host == "fcm.googleapis.com" || host == "web.push.apple.com" || host == "updates.push.services.mozilla.com") return true;
  return (host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com") || host.endsWith(".push.services.mozilla.com")) &&
         host.indexOf('@') < 0 && host.indexOf(':') < 0;
}

bool pushOn(PushTo who) { Hold h; return endpoint[who].length() > 0; }

bool pushSubscribe(PushTo who, const String& e) {
  if (e.length() && !endpointOk(e)) return false;
  { Hold h; endpoint[who] = e; knock[who] = false; }
  Preferences p;
  if (!p.begin("gf_relay", false)) return false;
  const char* k = who == PUSH_HER ? "push0" : "push1";
  if (e.length()) p.putString(k, e); else if (p.isKey(k)) p.remove(k);
  p.end();
  return true;
}

void pushKnock(PushTo who) {
  const uint32_t gap = who == PUSH_HER ? 15UL * 60000 : 2UL * 60000;
  Hold h;
  if (!endpoint[who].length() || (knockedAt[who] && millis() - knockedAt[who] < gap)) return;
  knockedAt[who] = millis();
  knock[who] = true;
}

static void sendKnock(int who, const String& to) {
  WiFiClientSecure client;
  client.setHandshakeTimeout(TLS_HANDSHAKE_S);
  trustPublic(client);
  HTTPClient http;
  http.setConnectTimeout(6000);
  http.setTimeout(8000);
  if (!http.begin(client, to)) return;
  const String jwt = vapidToken(signer, to.substring(0, to.indexOf('/', 8)), time(nullptr) + 12 * 3600, APP_URL);
  http.addHeader("TTL", "43200");
  http.addHeader("Urgency", "normal");
  http.addHeader("Authorization", "vapid t=" + jwt + ", k=" + signerPub);
  const int code = http.POST("");
  http.end();
  Serial.printf("push: %d\n", code);
  if (code == 404 || code == 410) { Hold h; if (endpoint[who] == to) endpoint[who] = ""; }
}

// ------------------------------------------------------------------- the task
static void deliver(const uint8_t* p, size_t n, std::vector<Assembly>& parts) {
  std::vector<uint8_t> box, plain;
  if (n > 4100 || !unb64url((const char*)p, n, box) || !unseal(downKey, box.data(), box.size(), plain)) return;
  if (plain.size() < 11) return;
  const uint8_t part = plain[8], total = plain[9];
  if (!total || total > PAYLOAD_MAX / PART + 1 || part >= total) return;
  if (total == 1) {
    Hold h;
    if (inbox.size() < 64) inbox.push_back({std::vector<uint8_t>(plain.begin() + 10, plain.end()), ""});
    return;
  }
  Assembly* a = nullptr;
  for (Assembly& x : parts) if (!memcmp(x.id, plain.data(), 8) && x.parts == total) a = &x;
  if (!a) {
    if (parts.size() >= ASSEMBLIES) parts.erase(parts.begin());
    parts.push_back({});
    a = &parts.back();
    memcpy(a->id, plain.data(), 8);
    a->parts = total;
    a->part.resize(total);
  }
  a->at = millis();
  if (a->part[part].empty()) { a->part[part].assign(plain.begin() + 10, plain.end()); a->have++; }
  if (a->have < total) return;
  Arrival whole;
  for (auto& x : a->part) whole.data.insert(whole.data.end(), x.begin(), x.end());
  parts.erase(parts.begin() + (a - parts.data()));
  Hold h;
  if (whole.data.size() <= PAYLOAD_MAX && inbox.size() < 64) inbox.push_back(std::move(whole));
}

static bool plainId(const char* id) {
  size_t n = 0;
  for (; id[n]; n++) if (!isalnum((unsigned char)id[n]) || n >= 24) return false;
  return n >= 6;
}

static void relayTask(void*) {
  static std::vector<Assembly> parts;
  WiFiClientSecure client;
  client.setHandshakeTimeout(TLS_HANDSHAKE_S);
  trustPublic(client);
  HTTPClient http;
  http.setReuse(true);
  http.setConnectTimeout(6000);
  http.setTimeout(10000);
  uint32_t nextPoll[BOXES], nextSend = 0;
  for (uint32_t& t : nextPoll) t = millis() + 4000;
  uint8_t misses[BOXES] = {};
  int sendBox = 0, refusals = 0, open = -1;
  // One connection at a time: a second would take memory that music needs.
  auto begin = [&](int box, const String& path) {
    if (open != box) client.stop();
    open = box;
    return http.begin(client, String(RELAYS[box]) + "/" + path);
  };
  String handed = bookmark();

  for (;;) {
    vTaskDelay(pdMS_TO_TICKS(200));
    if (WiFi.status() != WL_CONNECTED || time(nullptr) < 1600000000) { client.stop(); continue; }
    // A TLS session needs room. Music has first claim on it.
    // It takes some 45 kB in all, of which 17 kB in one piece. Asking for all of it in
    // one piece shut the mailbox for good once the memory was in smaller pieces.
    const size_t spare = heap_caps_get_free_size(MALLOC_CAP_INTERNAL);
    const bool room = client.connected() ? spare > 36000 : spare > 64000 && heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL) > 20000;
    if (!room) { client.stop(); continue; }

    for (int box = 0; box < BOXES; box++) {
      if ((int32_t)(millis() - nextPoll[box]) < 0) continue;
      bool ok = false;
      if (begin(box, downTopic + "/json?poll=1&since=" + (cursor[box].length() ? cursor[box] : String("all")))) {
        const int code = http.GET();
        if (code == 200) {
          const String body = http.getString();
          ok = true;
          bool any = false;
          for (int at = 0; at < (int)body.length();) {
            int nl = body.indexOf('\n', at);
            if (nl < 0) nl = body.length();
            JsonDocument d;
            if (nl - at > 2 && !deserializeJson(d, body.c_str() + at, nl - at) && !strcmp(d["event"] | "", "message")) {
              const char* id = d["id"] | "";
              const char* text = d["message"] | "";
              if (plainId(id)) {
                cursor[box] = id;
                deliver((const uint8_t*)text, strlen(text), parts);
                any = true;
              }
            }
            at = nl + 1;
          }
          if (any) awakeUntil = millis() + AWAKE_MS;
        }
        http.end();
      }
      if (ok) { misses[box] = 0; seen = true; seenAt = millis(); } else { client.stop(); if (misses[box] < 6) misses[box]++; }
      for (size_t i = 0; i < parts.size();) if (millis() - parts[i].at > 6UL * 3600000) parts.erase(parts.begin() + i); else i++;
      // A half-arrived moment keeps the bookmark back, so its first half is
      // fetched again if the power goes.
      const String mark = bookmark();
      if (parts.empty() && mark != handed) { Hold h; inbox.push_back({{}, mark}); handed = mark; }
      const bool awake = (int32_t)(awakeUntil - millis()) > 0;
      // The later ones matter when those before them fail. Until then a look now and then is enough.
      bool spare = false;
      for (int i = 0; i < box; i++) spare |= !misses[i];
      nextPoll[box] = millis() + (misses[box] ? min(15000UL << misses[box], 180000UL) : spare ? POLL_SPARE_MS
                                  : awake ? POLL_AWAKE_MS : app.quiet ? POLL_MS * 2 : POLL_MS);
      if (!ok) for (int i = box + 1; i < BOXES; i++) if (!misses[i]) nextPoll[i] = min(nextPoll[i], (uint32_t)(millis() + POLL_MS));
    }

    if ((int32_t)(millis() - nextSend) >= 0) {
      std::vector<uint8_t> plain, box;
      { Hold h;
        if (!outbox.empty()) {
          Out& o = outbox.front();
          o.sending = true;
          const size_t total = (o.data.size() + PART - 1) / PART, from = o.part * PART, n = min(PART, o.data.size() - from);
          plain.assign(o.id, o.id + 8);
          plain.push_back(o.part);
          plain.push_back(total);
          plain.insert(plain.end(), o.data.begin() + from, o.data.begin() + from + n);
        } }
      if (plain.size() && seal(upKey, plain.data(), plain.size(), box) && begin(sendBox, upTopic)) {
        http.addHeader("Cache", "yes");
        const int code = http.POST(b64url(box.data(), box.size()));
        http.end();
        if (code == 200) {
          Hold h;
          Out& o = outbox.front();
          if (++o.part * PART >= o.data.size()) outbox.pop_front();
          if (outbox.empty()) sendBox = 0;
          refusals = 0;
          nextSend = millis() + 300;
        } else {                              // the next one, and a rest once all have said no
          client.stop();
          sendBox = (sendBox + 1) % BOXES;
          nextSend = millis() + (++refusals % BOXES ? 1000 : code == 429 ? 90000 : 20000);
        }
      }
    }

    for (int who = 0; who < 2; who++) {
      String to;
      { Hold h; if (knock[who]) { knock[who] = false; to = endpoint[who]; } }
      if (to.length()) { client.stop(); sendKnock(who, to); }
    }
  }
}

void relayBegin() {
  lock = xSemaphoreCreateMutex();
  Preferences p;
  if (!p.begin("gf_relay", false)) return;
  const bool ok = secret(p, "key", key, [](uint8_t* k) { esp_fill_random(k, 32); return true; }) && secret(p, "signer", signer, makeSigner);
  String marks = p.getString("cursor", "");
  for (String& c : cursor) {
    const int comma = marks.indexOf(',');
    c = comma < 0 ? marks : marks.substring(0, comma);
    if (!plainId(c.c_str())) c = "";
    marks = comma < 0 ? String("") : marks.substring(comma + 1);
  }
  endpoint[PUSH_HER] = p.getString("push0", "");
  endpoint[PUSH_HIM] = p.getString("push1", "");
  p.end();
  uint8_t pub[65];
  if (!ok || !signerPublic(signer, pub)) { Serial.println("relay: could not keep a key"); return; }
  signerPub = b64url(pub, sizeof pub);
  derive(key, "down key", downKey, 32);
  derive(key, "up key", upKey, 32);
  downTopic = topicOf("down topic");
  upTopic = topicOf("up topic");
  if (xTaskCreatePinnedToCore(relayTask, "relay", 16384, nullptr, 1, nullptr, 0) != pdPASS) Serial.println("relay: no room for the task");
}

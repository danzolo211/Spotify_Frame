#include "webapi.h"
#include "state.h"
#include "verses.h"
#include "bgs.h"
#include "spotify.h"
#include "lyrics.h"
#include "render.h"
#include "note_render.h"
#include "ota.h"
#include "epaper.h"
#include "netmgr.h"
#include "relay.h"
#include "stage.h"
#include "config.h"
#include <esp_heap_caps.h>
#include <esp_system.h>
#include "util.h"

#include <WebServer.h>
#include <LittleFS.h>
#include <ArduinoJson.h>
#include <WiFi.h>
#include <esp_mac.h>
#include <mbedtls/sha256.h>
#include <time.h>
#include <memory>
#include <new>

static WebServer server(80);

extern void spotifyUiReset();

static void sendJson(JsonDocument& doc) {
  String out;
  serializeJson(doc, out);
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", out);
}

static void sendOk() {
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", "{\"ok\":true}");
}

static bool readBody(JsonDocument& doc) {
  if (!server.hasArg("plain")) return false;
  return deserializeJson(doc, server.arg("plain")) == DeserializationError::Ok;
}

static const char* modeName(Mode m) {
  switch (m) {
    case MODE_SPOTIFY: return "spotify";
    case MODE_VERSE:   return "verse";
    case MODE_NOTE:    return "note";
    case MODE_SPECIAL: return "special";
    case MODE_SCENE:   return "scene";
    case MODE_PAIR:    return "pairing";
    default:           return "boot";
  }
}

// ----------------------------------------------------------- handlers
extern bool installDefaultsReady();

static void hInstallCheck() {
  uint8_t mac[6];
  uint8_t digest[32];
  if (esp_read_mac(mac, ESP_MAC_BASE) != ESP_OK ||
      mbedtls_sha256(mac, sizeof mac, digest, 0) != 0) {
    server.send(503, "text/plain", "Identity unavailable");
    return;
  }
  char identity[33];
  for (size_t i = 0; i < 16; ++i) snprintf(identity + i * 2, 3, "%02x", digest[i]);
  JsonDocument doc;
  doc["identity"] = identity;
  doc["version"] = otaVersion();
  doc["sequence"] = otaStatus().runningSequence;
  doc["defaults_ready"] = installDefaultsReady();
  doc["backgrounds"] = bgsCount();
  doc["verses"] = versesCount();
  doc["refreshes"] = epdRefreshCount();
  doc["wireless_ready"] = otaConfigured();
  sendJson(doc);
}

static void hStatus() {
  JsonDocument doc;
  doc["mode"] = modeName(app.mode);
  doc["quiet"] = app.quiet;

  Verse v;
  if (app.verseId >= 0 && versesGet(app.verseId, v)) {
    JsonObject jv = doc["verse"].to<JsonObject>();
    jv["id"] = v.id;
    jv["ref"] = v.ref;
    jv["text"] = v.text;
    jv["cat"] = v.cat;
    jv["version"] = versesTranslation(v.id);
    jv["fav"] = versesIsFav(v.id);
  }
  if (app.bgId >= 0) {
    JsonObject jb = doc["bg"].to<JsonObject>();
    jb["i"] = app.bgId;
    jb["name"] = bgsGet(app.bgId).name;
  }
  if (app.mode == MODE_VERSE) {
    uint32_t elapsed = (millis() - app.verseShownAt) / 1000;
    uint32_t total = settings.verseMin * 60U;
    doc["next_verse_s"] = elapsed < total ? total - elapsed : 0;
  }
  JsonObject jt = doc["track"].to<JsonObject>();
  jt["id"] = app.trackId;
  jt["title"] = app.trackTitle;
  jt["artist"] = app.trackArtist;
  jt["album"] = app.trackAlbum;
  jt["device"] = app.trackDeviceName;
  jt["device_type"] = app.trackDeviceType;
  jt["device_active"] = app.trackDeviceActive;
  jt["device_volume"] = app.trackDeviceVolume;
  jt["shuffle"] = app.trackShuffle;
  jt["playing"] = app.trackPlaying;
  jt["progress"] = app.trackProgress;
  jt["duration"] = app.trackDuration;

  JsonObject jn = doc["note"].to<JsonObject>();
  jn["active"] = app.note.active;
  jn["text"] = app.note.text;
  jn["from"] = app.note.from;
  jn["id"] = app.note.id;
  jn["frame_active"] = app.mode == MODE_NOTE && app.note.active;

  JsonObject jl = doc["lyrics"].to<JsonObject>();
  jl["on"] = settings.lyricsOn;
  switch (lyricsState()) {
    case LX_READY:        jl["state"] = "ready"; break;
    case LX_LOADING:      jl["state"] = "loading"; break;
    case LX_INSTRUMENTAL: jl["state"] = "instrumental"; break;
    case LX_UNAVAILABLE:  jl["state"] = "unavailable"; break;
    default:              jl["state"] = "none"; break;
  }
  jl["lines"] = lyricsCount();
  jl["http"] = lyricsLastHttp();
  jl["len"] = lyricsLastLen();
  jl["clen"] = lyricsLastContentLength();
  jl["route"] = lyricsLastRoute();
  jl["reason"] = lyricsLastReason();
  jl["lead_ms"] = settings.lyricLeadMs;

  JsonObject js = doc["settings"].to<JsonObject>();
  js["verse_min"] = settings.verseMin;
  js["idle_min"] = settings.idleMin;
  js["spotify_on"] = settings.spotifyOn;
  js["progress_s"] = settings.progressS;
  js["lyric_lead_ms"] = settings.lyricLeadMs;
  js["quiet_start"] = settings.quietStart;
  js["quiet_end"] = settings.quietEnd;
  js["lyrics_on"] = settings.lyricsOn;
  js["her_name"] = settings.herName;

  JsonObject jd = doc["device"].to<JsonObject>();
  jd["rssi"] = WiFi.RSSI();
  jd["heap"] = ESP.getFreeHeap();
  jd["heap_block"] = heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL);   // a secure connection wants 17000 in one piece
  jd["uptime_s"] = millis() / 1000;
  jd["reset"] = (int)esp_reset_reason();   // 1 power, 3 restart, 4 to 7 a crash or a hang
  jd["refreshes"] = epdRefreshCount();
  jd["verses"] = versesCount();
  jd["favs"] = versesFavCount();
  jd["bgs"] = bgsCount();
  jd["translation"] = versesTranslation();
  jd["spotify_ok"] = spotifyConfigured();
  jd["spotify_saved_override"] = spotifyHasSavedOverride();
  switch (spotifyLinkState()) {
    case SP_LINK_OK:     jd["spotify_link"] = "ok"; break;
    case SP_LINK_FAILED: jd["spotify_link"] = "failed"; break;
    case SP_LINK_NONE:   jd["spotify_link"] = "none"; break;
    default:             jd["spotify_link"] = "unknown"; break;
  }
  time_t now = time(nullptr);
  struct tm tmv;
  localtime_r(&now, &tmv);
  char buf[24];
  strftime(buf, sizeof(buf), "%H:%M", &tmv);
  jd["time"] = buf;
  sendJson(doc);
}

static void hScreen() {
  if (app.mode == MODE_PAIR) {           // the pairing code never leaves the glass
    server.send(403, "text/plain", "The pairing code is showing.");
    return;
  }
  server.sendHeader("Cache-Control", "no-store");
  server.send_P(200, "application/octet-stream",
                (const char*)canvas.getBuffer(), SCREEN_W * SCREEN_H / 8);
}

static void hVerseNext() {
  JsonDocument doc;
  readBody(doc);
  app.pending.showVerseId = -1;
  app.pending.verseCat = doc["cat"] | "";
  sendOk();
}

static void hVerseShow() {
  JsonDocument doc;
  if (!readBody(doc) || doc["id"].isNull()) {
    server.send(400, "application/json", "{\"err\":\"id required\"}");
    return;
  }
  app.pending.showVerseId = doc["id"].as<int>();
  sendOk();
}

static void hVerses() {
  String q = server.arg("q");
  q.toLowerCase();
  String cat = server.arg("cat");
  bool favOnly = server.arg("fav") == "1";
  int offset = server.arg("offset").toInt();
  int limit = server.arg("limit").toInt();
  if (limit <= 0 || limit > 40) limit = 30;

  JsonDocument doc;
  JsonArray items = doc["items"].to<JsonArray>();
  int matched = 0;

  Verse v;
  for (int id = 0; id < versesCount(); id++) {
    if (favOnly && !versesIsFav(id)) continue;
    if (!versesGet(id, v) || (cat.length() && v.cat != cat)) continue;
    if (q.length()) {
      String low = v.ref + " " + v.text;
      low.toLowerCase();
      if (low.indexOf(q) < 0) continue;
    }
    if (matched >= offset && matched < offset + limit) {
      JsonObject o = items.add<JsonObject>();
      o["i"] = id;
      o["r"] = v.ref;
      String t = v.text;
      if (t.length() > 110) {
        int cut = 107;
        while (cut > 90 && ((uint8_t)t[cut] & 0xC0) == 0x80) cut--;
        t = t.substring(0, cut) + "...";
      }
      o["s"] = t;
      o["c"] = v.cat;
      o["f"] = versesIsFav(id);
    }
    matched++;
  }
  doc["total"] = matched;
  doc["offset"] = offset;
  sendJson(doc);
}

static void hVerseGet() {
  Verse v;
  if (!versesGet(server.arg("id").toInt(), v)) {
    server.send(404, "application/json", "{\"err\":\"not found\"}");
    return;
  }
  JsonDocument doc;
  doc["id"] = v.id;
  doc["ref"] = v.ref;
  doc["text"] = v.text;
  doc["cat"] = v.cat;
  doc["version"] = versesTranslation(v.id);
  doc["fav"] = versesIsFav(v.id);
  sendJson(doc);
}

static void hFav() {
  JsonDocument doc;
  if (!readBody(doc)) { server.send(400, "text/plain", "bad body"); return; }
  versesSetFav(doc["id"].as<int>(), doc["fav"].as<bool>());
  sendOk();
}

static void hHistory() {
  JsonDocument doc;
  JsonArray arr = doc["items"].to<JsonArray>();
  int n;
  const HistEntry* h = versesHistory(n);
  for (int i = 0; i < n; i++) {
    Verse v;
    if (!versesGet(h[i].id, v)) continue;
    JsonObject o = arr.add<JsonObject>();
    o["i"] = v.id;
    o["r"] = v.ref;
    o["at"] = (uint32_t)h[i].at;
    o["f"] = versesIsFav(v.id);
  }
  sendJson(doc);
}

static void hBgs() {
  JsonDocument doc;
  JsonArray arr = doc["items"].to<JsonArray>();
  Verse cur;
  bool haveVerse = app.verseId >= 0 && versesGet(app.verseId, cur);
  for (int i = 0; i < bgsCount(); i++) {
    const BgInfo& b = bgsGet(i);
    JsonObject o = arr.add<JsonObject>();
    o["i"] = i;
    o["name"] = b.name;
    o["night"] = b.night;
    o["special"] = b.special;
    o["fits"] = !haveVerse || renderVerseFits(cur.text, cur.ref, b.zw - 12, b.zh);
  }
  doc["current"] = app.bgId;
  sendJson(doc);
}

static void hBgBin() {
  int i = server.arg("i").toInt();
  std::unique_ptr<uint8_t[]> bits(new (std::nothrow) uint8_t[BG_BYTES]);
  if (!bits || !bgsLoad(i, bits.get())) { server.send(404, "text/plain", "no bg"); return; }
  server.sendHeader("Cache-Control", "no-store");
  server.send_P(200, "application/octet-stream", reinterpret_cast<const char*>(bits.get()), BG_BYTES);
}

static void hBgShow() {
  JsonDocument doc;
  if (!readBody(doc)) { server.send(400, "text/plain", "bad body"); return; }
  int i = doc["i"].as<int>();
  if (i < 0 || i >= bgsCount()) {
    server.send(400, "application/json", "{\"ok\":false,\"err\":\"bad scene\"}");
    return;
  }
  Verse cur;
  if (app.verseId >= 0 && versesGet(app.verseId, cur)) {
    const BgInfo& b = bgsGet(i);
    if (!renderVerseFits(cur.text, cur.ref, b.zw - 12, b.zh)) {
      server.send(409, "application/json",
                  "{\"ok\":false,\"err\":\"That verse needs a roomier scene.\"}");
      return;
    }
  }
  app.pending.showBgId = i;
  sendOk();
}

static void noteResponse(bool previewOnly) {
  JsonDocument doc;
  if (!server.hasArg("plain") || server.arg("plain").length() > 4096 ||
      !readBody(doc) || !doc["text"].is<const char*>()) {
    server.send(400, "application/json", "{\"err\":\"Write a note first.\"}");
    return;
  }
  const String text = doc["text"] | "";
  const String from = doc["from"] | "";
  const String id = doc["id"] | "";
  const int minutes = doc["minutes"] | 30;
  if (minutes < 0 || minutes > 1440 || id.length() > 64) {
    server.send(422, "application/json", "{\"err\":\"Invalid note duration or ID.\"}");
    return;
  }
  // Use a separate canvas: previewing a draft must never change /api/screen
  // or the buffer that subsequent partial panel refreshes depend on.
  GFXcanvas1 preview(SCREEN_W, SCREEN_H);
  if (const char* error = renderNotePreview(preview, text, from)) {
    JsonDocument out;
    out["err"] = error;
    String body;
    serializeJson(out, body);
    server.send(422, "application/json", body);
    return;
  }
  if (previewOnly) {
    server.sendHeader("Cache-Control", "no-store");
    server.send_P(200, "application/octet-stream",
                  (const char*)preview.getBuffer(), BG_BYTES);
    return;
  }
  app.pending.note.text = text;
  app.pending.note.from = from;
  app.pending.note.id = id;
  app.pending.note.until = minutes > 0 ? millis() + uint32_t(minutes) * 60000UL : 0;
  app.pending.newNote = true;
  sendOk();
}

static void hNoteClear() {
  app.pending.clearNote = true;
  sendOk();
}

static void hSettingsGet() {
  JsonDocument doc;
  doc["verse_min"] = settings.verseMin;
  doc["idle_min"] = settings.idleMin;
  doc["spotify_on"] = settings.spotifyOn;
  doc["progress_s"] = settings.progressS;
  doc["lyric_lead_ms"] = settings.lyricLeadMs;
  doc["quiet_start"] = settings.quietStart;
  doc["quiet_end"] = settings.quietEnd;
  doc["lyrics_on"] = settings.lyricsOn;
  doc["her_name"] = settings.herName;
  sendJson(doc);
}

static void hSettingsPost() {
  JsonDocument doc;
  if (!readBody(doc)) { server.send(400, "text/plain", "bad body"); return; }
  bool spotifyWasOn = settings.spotifyOn;
  if (!doc["verse_min"].isNull())
    settings.verseMin = constrain(doc["verse_min"].as<int>(), 2, 240);
  if (!doc["idle_min"].isNull())
    settings.idleMin = constrain(doc["idle_min"].as<int>(), 1, 60);
  if (!doc["spotify_on"].isNull())
    settings.spotifyOn = doc["spotify_on"].as<bool>();
  if (!doc["progress_s"].isNull())
    settings.progressS = constrain(doc["progress_s"].as<int>(), 0, 120);
  if (!doc["lyric_lead_ms"].isNull())
    settings.lyricLeadMs = constrain(doc["lyric_lead_ms"].as<int>(), -1000, 2500);
  if (!doc["quiet_start"].isNull())
    settings.quietStart = constrain(doc["quiet_start"].as<int>(), 0, 23);
  if (!doc["quiet_end"].isNull())
    settings.quietEnd = constrain(doc["quiet_end"].as<int>(), 0, 23);
  if (!doc["lyrics_on"].isNull())
    settings.lyricsOn = doc["lyrics_on"].as<bool>();
  if (!doc["her_name"].isNull())
    settings.herName = doc["her_name"].as<String>();
  settings.save();
  if (spotifyWasOn != settings.spotifyOn) spotifyUiReset();
  sendOk();
}

static void hSpotifyCreds() {
  JsonDocument doc;
  if (!readBody(doc)) { server.send(400, "text/plain", "bad body"); return; }
  spotifySetCreds(doc["id"] | "", doc["secret"] | "", doc["refresh"] | "");
  spotifyUiReset();
  sendOk();
}

// Test a DIFFERENT Spotify account without saving or leaving the live frame on
// that account. The saved account is restored before this handler returns.
static void hSpotifyTestLive() {
  JsonDocument doc;
  if (!readBody(doc)) { server.send(400, "text/plain", "bad body"); return; }
  String id = doc["id"] | "";
  String secret = doc["secret"] | "";
  String refresh = doc["refresh"] | "";
  if (!id.length() || !secret.length() || !refresh.length()) {
    server.send(400, "application/json",
                "{\"err\":\"id, secret and refresh are required\"}");
    return;
  }
  spotifySetCredsTemp(id, secret, refresh);
  int testLink = spotifyLinkState();
  JsonDocument out;
  out["link"] = testLink == SP_LINK_OK ? "ok"
                : testLink == SP_LINK_FAILED ? "failed" : "unknown";
  out["temporary"] = false;
  out["restored_saved"] = true;
  if (testLink == SP_LINK_OK) {
    Track t;
    int r = spotifyPoll(t);
    out["poll"] = r == SP_OK ? "ok"
                  : r == SP_IDLE ? "idle"
                  : r == SP_COOLDOWN ? "cooldown" : "error";
    if (r == SP_OK) {
      JsonObject jt = out["track"].to<JsonObject>();
      jt["id"] = t.id;
      jt["title"] = t.title;
      jt["artist"] = t.artist;
      jt["album"] = t.album;
      jt["playing"] = t.playing;
      jt["progress"] = t.progress;
      jt["duration"] = t.duration;
    }
  }
  spotifyRevertToSaved();
  spotifyUiReset();
  sendJson(out);
}

static void hSpotifyRevert() {
  spotifyRevertToSaved();
  spotifyUiReset();
  sendOk();
}

static void hSpotifyFirmware() {
  spotifyUseFirmwareCreds();
  spotifyUiReset();
  sendOk();
}

static void hRefresh() {
  app.pending.forceRefresh = true;
  sendOk();
}

static void hWifiForget() {
  sendOk();
  delay(300);            // let the 200 reach the app before we drop the network
  netForgetWifi();       // clears saved Wi-Fi + arms the setup portal
  ESP.restart();         // reboots straight into "choose your Wi-Fi" mode
}

extern bool updateAutoEnabled();
extern bool saveUpdateAuto(bool enabled);

static void updateStatus() {
  const OtaStatus status = otaStatus();
  static const char* const phase[] = {"disabled", "idle", "checking", "downloading",
    "staged", "up_to_date", "cancelled", "failed", "restarting", "trial"};
  JsonDocument doc;
  doc["configured"] = otaConfigured();
  doc["phase"] = phase[static_cast<unsigned>(status.phase)];
  doc["percent"] = status.percent;
  doc["sequence"] = status.runningSequence;
  doc["release_sequence"] = status.releaseSequence;
  doc["version"] = otaVersion();
  doc["message"] = status.message;
  doc["trial"] = status.phase == OtaPhase::Trial;
  doc["auto"] = updateAutoEnabled();
  sendJson(doc);
}

static void updateCommand(bool (*action)()) {
  // Restrict mutation to JSON callers. Cross-origin browsers would need a CORS
  // preflight, which this server never authorizes.
  JsonDocument body;
  if (!readBody(body) || !server.header("Content-Type").startsWith("application/json")) {
    server.send(415, "application/json", "{\"err\":\"JSON required.\"}");
    return;
  }
  if (!action()) {
    server.send(409, "application/json", "{\"err\":\"The frame cannot do that right now.\"}");
    return;
  }
  sendOk();
}

static bool setUpdateAuto() {
  JsonDocument doc;
  return readBody(doc) && doc["enabled"].is<bool>() &&
         saveUpdateAuto(doc["enabled"].as<bool>());
}

static void serveAppAsset(const char* path, const char* type) {
  OtaAsset asset;
  server.sendHeader("Cache-Control", "no-store");
  if (otaAsset(path, asset)) {
    server.send_P(200, asset.contentType, reinterpret_cast<const char*>(asset.data), asset.size);
    return;
  }
  if (!otaAssetsBundled()) {
    File file = LittleFS.open(path, "r");
    if (file) {
      server.streamFile(file, type);
      file.close();
      return;
    }
  }
  server.send(404, "text/plain", "App asset unavailable");
}

static void hIndex() {
  if (otaAssetsBundled()) {
    serveAppAsset("/www/index.html", "text/html");
    return;
  }
  File f = LittleFS.open("/www/index.html", "r");
  if (!f) {
    server.send(200, "text/html",
                "<h2>GraceFrame is running, but the web app files are missing."
                "<br>Upload the LittleFS data folder.</h2>");
    return;
  }
  server.streamFile(f, "text/html");
  f.close();
}

// Another web page open on a phone in the house can aim requests at this
// address. A browser always says where they come from, so only our own page gets
// to change anything. Host is checked too, against DNS tricks.
static bool ourOwnPage() {
  const String host = server.header("Host"), origin = server.header("Origin");
  bool ip = host.length();
  for (char c : host) if (!isdigit((unsigned char)c) && c != '.' && c != ':') ip = false;
  if (!ip && host != MDNS_NAME ".local") return false;
  return !origin.length() || origin == "http://" + host;
}

static void onPost(const char* path, std::function<void()> handler) {
  server.on(path, HTTP_POST, [handler] {
    if (ourOwnPage()) handler();
    else server.send(403, "application/json", "{\"err\":\"Not from this page.\"}");
  });
}

// ------------------------------------------------------- the stage
static void hStage() { JsonDocument d; stageReport(d); sendJson(d); }

static void hStageSet() {
  JsonDocument d;
  if (!readBody(d)) { server.send(400, "text/plain", "bad body"); return; }
  if (d["motion"].is<bool>()) stageFlags.motion = d["motion"];
  if (d["grey"].is<bool>()) stageFlags.grey = d["grey"];
  if (d["night"].is<bool>()) stageFlags.night = d["night"];
  if (d["memories"].is<bool>()) stageFlags.memories = d["memories"];
  if (d["visits"].is<bool>()) stageFlags.visits = d["visits"];
  if (d["touch_pin"].is<int>()) stageFlags.touchPin = constrain(d["touch_pin"].as<int>(), 0, 9);
  if (!stageSaveFlags()) { server.send(500, "application/json", "{\"err\":\"Could not save.\"}"); return; }
  hStage();
}

static void hStageTest() {
  JsonDocument d;
  readBody(d);
  if (stageTry(d["what"] | "")) sendOk();
  else server.send(409, "application/json", "{\"err\":\"Not right now.\"}");
}

static void hReplay() {
  JsonDocument d;
  readBody(d);
  const char* id = d["id"] | "";
  if (stageReplay(*id ? id : nullptr)) sendOk();
  else server.send(409, "application/json", "{\"err\":\"There is nothing to show again yet.\"}");
}

// The code itself is only ever on the glass, never in a reply.
static void hPair() { JsonDocument d; readBody(d); stagePair(!strcmp(d["who"] | "", "him")); sendOk(); }

static void hPairReset() { sendOk(); delay(300); relayNewKey(); ESP.restart(); }

#if GF_BENCH
#include "crypt.h"
#include "epaper.h"
extern bool stageBench(const uint8_t*, size_t, bool, bool);
static void hBench() {
  JsonDocument d;
  std::vector<uint8_t> reel;
  if (!readBody(d)) { server.send(400, "text/plain", "bad body"); return; }
  if (d["erase"].is<int>()) epdTune.erase = d["erase"];
  if (d["deep"].is<bool>()) epdTune.deepFull = d["deep"];
  const char* b = d["reel"] | "";
  if (!*b) { sendOk(); return; }
  if (!unb64url(b, strlen(b), reel) || !stageBench(reel.data(), reel.size(), d["move"] | false, d["grey"] | false)) server.send(409, "text/plain", "no");
  else sendOk();
}
#endif

void webBegin() {
#if GF_BENCH
  onPost("/api/bench", hBench);
#endif
  server.on("/api/stage", HTTP_GET, hStage);
  onPost("/api/stage", hStageSet);
  onPost("/api/stage/test", hStageTest);
  onPost("/api/replay", hReplay);
  onPost("/api/pair", hPair);
  onPost("/api/pair/reset", hPairReset);
  server.on("/api/status", HTTP_GET, hStatus);
  server.on("/api/install-check", HTTP_GET, hInstallCheck);
  server.on("/api/screen", HTTP_GET, hScreen);
  onPost("/api/verse/next", hVerseNext);
  onPost("/api/verse/show", hVerseShow);
  server.on("/api/verses", HTTP_GET, hVerses);
  server.on("/api/verse", HTTP_GET, hVerseGet);
  onPost("/api/fav", hFav);
  server.on("/api/history", HTTP_GET, hHistory);
  server.on("/api/bgs", HTTP_GET, hBgs);
  server.on("/api/bg", HTTP_GET, hBgBin);
  onPost("/api/bg/show", hBgShow);
  onPost("/api/note", [] { noteResponse(false); });
  onPost("/api/note/preview", [] { noteResponse(true); });
  onPost("/api/note/clear", hNoteClear);
  server.on("/api/settings", HTTP_GET, hSettingsGet);
  onPost("/api/settings", hSettingsPost);
  onPost("/api/spotify", hSpotifyCreds);
  onPost("/api/spotify/test", hSpotifyTestLive);   // RAM-only, non-destructive
  onPost("/api/spotify/revert", hSpotifyRevert);
  onPost("/api/spotify/firmware", hSpotifyFirmware);
  onPost("/api/refresh", hRefresh);
  onPost("/api/wifi/forget", hWifiForget);
  server.on("/", HTTP_GET, hIndex);
  server.on("/index.html", HTTP_GET, hIndex);
  const char* headers[] = {"Content-Type", "Origin", "Host"};
  server.collectHeaders(headers, 3);
  server.on("/api/update", HTTP_GET, updateStatus);
  onPost("/api/update/check", [] { updateCommand(otaStart); });
  onPost("/api/update/install", [] { updateCommand(otaActivate); });
  onPost("/api/update/cancel", [] { updateCommand(otaCancel); });
  onPost("/api/update/auto", [] { updateCommand(setUpdateAuto); });
  server.on("/manifest.json", HTTP_GET, [] { serveAppAsset("/www/manifest.json", "application/json"); });
  server.on("/sw.js", HTTP_GET, [] { serveAppAsset("/www/sw.js", "application/javascript"); });
  server.on("/icon.png", HTTP_GET, [] { serveAppAsset("/www/icon.png", "image/png"); });
  server.on("/icon-512.png", HTTP_GET, [] { serveAppAsset("/www/icon-512.png", "image/png"); });
  server.onNotFound([] { server.send(404, "text/plain", "Not found"); });
  server.begin();
  Serial.println("web: started");
}

void webHandle() {
  server.handleClient();
}

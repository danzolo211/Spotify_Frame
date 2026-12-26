// twin.cpp: the world the firmware wakes up in.
//
// One line of JSON in, one or more lines out. The harness (twin/frame.mjs) says
// "run for 5000 ms"; the firmware runs on virtual time until then, asking the
// harness to answer each HTTP request as it happens.
#include "twin.h"
#include "SPI.h"
#include "LittleFS.h"
#include "SPIFFS.h"
#include "SD.h"
#include "WiFi.h"
#include "HTTPClient.h"
#include "WebServer.h"
#include "ESPmDNS.h"
#include "Preferences.h"
#include "esp_heap_caps.h"
#include "esp_task_wdt.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include <ArduinoJson.h>
#include <cstdarg>
#include <dirent.h>
#include <iostream>
#include <sys/stat.h>
#include <ucontext.h>
#include <unistd.h>

void setup(); void loop();
SerialT Serial; EspT ESP; SPIClass SPI; LittleFSFS LittleFS; SpiffsT SPIFFS; SDT SD; WiFiT WiFi; MDNST MDNS;
namespace twin { std::string dir = "."; uint64_t now_us = 0; }
using namespace twin;

// ------------------------------------------------------------- harness pipe
static bool say = false; static uint32_t stride = 2; static time_t epoch0 = 1790000000; static bool online = true, ntp = true; static uint64_t ntpAt = ~0ull; static size_t heapLargest = 160000; static float dieTemp = 41;
static const char B64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
static std::string b64(const std::string& s) { std::string o; for (size_t i = 0; i < s.size(); i += 3) { uint32_t v = (uint8_t)s[i] << 16 | (i + 1 < s.size() ? (uint8_t)s[i + 1] : 0) << 8 | (i + 2 < s.size() ? (uint8_t)s[i + 2] : 0); o += B64[v >> 18]; o += B64[v >> 12 & 63]; o += i + 1 < s.size() ? B64[v >> 6 & 63] : '='; o += i + 2 < s.size() ? B64[v & 63] : '='; } return o; }
static std::string unb64(const std::string& s) { std::string o; uint32_t v = 0; int n = 0; for (char c : s) { const char* p = strchr(B64, c); if (!p || !c) break; v = v << 6 | (p - B64); if ((n += 6) >= 8) { n -= 8; o += char(v >> n & 255); } } return o; }
static std::string line() { std::string s; if (!std::getline(std::cin, s)) _exit(0); return s; }
void twin::event(const std::string& j) { fputs(j.c_str(), stdout); fputc('\n', stdout); fflush(stdout); }
static void emit(JsonDocument& d) { std::string s; serializeJson(d, s); event(s); }

// ------------------------------------------------------------- fibers, time
struct Fiber { ucontext_t c; uint64_t wake = 0; std::function<void()> f; std::string name; bool dead = false; std::vector<char> stack; };
static std::vector<std::unique_ptr<Fiber>> fibers; static Fiber* cur = nullptr; static ucontext_t host; static uint64_t stopAt = 0;
static void entry() { cur->f(); cur->dead = true; swapcontext(&cur->c, &host); }
static void spawn(const std::string& n, std::function<void()> f) { auto p = std::make_unique<Fiber>(); p->name = n; p->f = f; p->wake = now_us; p->stack.resize(1 << 20); getcontext(&p->c); p->c.uc_stack.ss_sp = p->stack.data(); p->c.uc_stack.ss_size = p->stack.size(); p->c.uc_link = &host; makecontext(&p->c, entry, 0); fibers.push_back(std::move(p)); }
static void runUntil(uint64_t t) { stopAt = t; for (;;) { Fiber* n = nullptr; for (auto& f : fibers) if (!f->dead && (!n || f->wake < n->wake)) n = f.get(); if (!n || n->wake >= t) { now_us = std::max(now_us, t); return; } now_us = std::max(now_us, n->wake); cur = n; swapcontext(&host, &n->c); cur = nullptr; } }
static uint64_t lastFeed = 0, worstFeed = 0;
void delay(uint32_t ms) { uint64_t us = ms == 2 ? stride * 1000ull : ms * 1000ull; if (!cur) { now_us += us; return; }
  // nobody else due before then? just move the clock
  uint64_t w = now_us + us; if (w < stopAt) { bool alone = true; for (auto& f : fibers) if (!f->dead && f.get() != cur && f->wake <= w) alone = false; if (alone) { now_us = w; return; } }
  cur->wake = w; swapcontext(&cur->c, &host); }
void yield() {} uint32_t millis() { return now_us / 1000; } unsigned long micros() { return now_us; }  // never wraps here: "unsigned long" is 64 bits on a PC
esp_err_t esp_task_wdt_reset() { if (now_us - lastFeed > worstFeed) worstFeed = now_us - lastFeed; if (now_us - lastFeed > 120000000ull) event("{\"ev\":\"watchdog\"}"); lastFeed = now_us; return 0; }
extern "C" time_t time(time_t* t) noexcept { time_t v = (now_us >= ntpAt && ntp ? epoch0 : 0) + now_us / 1000000; if (t) *t = v; return v; }
void configTzTime(const char* tz, const char*, const char*, const char*) { setenv("TZ", tz, 1); tzset(); if (ntpAt == ~0ull) ntpAt = online ? now_us + 1500000 : ~1ull; }
BaseType_t xTaskCreatePinnedToCore(void (*f)(void*), const char* n, uint32_t, void* a, UBaseType_t, TaskHandle_t* h, int) { spawn(n, [f, a] { f(a); }); if (h) *h = fibers.back().get(); return 1; }
void vTaskDelete(TaskHandle_t) { cur->dead = true; swapcontext(&cur->c, &host); }

static uint64_t rs = 88172645463325252ull; extern "C" uint32_t esp_random() { rs ^= rs << 13; rs ^= rs >> 7; rs ^= rs << 17; return rs >> 16; } extern "C" void esp_fill_random(void* p, size_t n) { for (auto b = (uint8_t*)p; n--;) *b++ = esp_random(); }
long random(long n) { return n > 0 ? esp_random() % n : 0; } long random(long a, long b) { return b > a ? a + random(b - a) : a; } void randomSeed(unsigned long) {}
static bool allocFail = false; void* ps_malloc(size_t n) { return allocFail && n > 20000 ? nullptr : malloc(n); }
size_t heap_caps_get_largest_free_block(uint32_t) { return heapLargest; } size_t heap_caps_get_free_size(uint32_t) { return heapLargest + 30000; } size_t heap_caps_get_minimum_free_size(uint32_t) { return heapLargest; } uint32_t EspT::getFreeHeap() { return heapLargest + 30000; } uint32_t EspT::getMinFreeHeap() { return heapLargest; } float temperatureRead() { return dieTemp; }
static int resetReason = ESP_RST_POWERON; esp_reset_reason_t esp_reset_reason() { return (esp_reset_reason_t)resetReason; }
void EspT::restart() { event("{\"ev\":\"restart\",\"now\":" + std::to_string(now_us / 1000) + "}"); fflush(stdout); _exit(3); }
size_t Print::printf(const char* f, ...) { char b[1024]; va_list a; va_start(a, f); int n = vsnprintf(b, sizeof b, f, a); va_end(a); return write((const uint8_t*)b, std::min<size_t>(n, sizeof b - 1)); }
size_t SerialT::write(uint8_t c) { static std::string l; if (c == '\n') { if (say) fprintf(stderr, "%8.2f  %s\n", now_us / 1e6, l.c_str()); if (l.find("Busy Timeout") != l.npos) event("{\"ev\":\"busy_timeout\"}"); l.clear(); } else l += (char)c; return 1; }

// ------------------------------------------------------------- the glass
// SSD1683, as far as this firmware drives it. It keeps the two RAM banks exactly
// as written, and swaps them after every partial refresh as the real one does (seen
// on the glass, December 2026). So a refresh whose "previous" bank does not match what is really on
// the glass is caught: on the real panel that is a ghost. The one lie allowed is the
// story's own: wiping to white, once more, a spot that is white already.
static struct Panel {
  uint8_t bank[2][15000], glass[120000]; int top = 0; uint8_t cmd = 0; std::vector<uint8_t> arg; bool dc = 1; int x0 = 0, x1 = 49, y0 = 0, y1 = 299, x = 0, y = 0; uint64_t busy = 0; bool power = false, lut = false, awake = false; uint8_t ctl = 0, ctl21 = 0; uint32_t full = 0, part = 0, grey = 0, ghosts = 0, partsSinceFull = 0, maxParts = 0, overlaps = 0; std::vector<uint8_t> lutData; uint64_t lastRefresh = 0; bool rec = false;
  void byte(uint8_t b) {
    if (now_us < busy) overlaps++;                       // talking to a busy controller
    if (!dc) { cmd = b; arg.clear(); if (b == 0x12) { x0 = 0; x1 = 49; y0 = 0; y1 = 299; lut = false; power = false; top = 0; busy = now_us + 2000; } else if (b == 0x20) update(); else if (b == 0x32) lutData.clear(); return; }
    if (cmd == 0x24 || cmd == 0x26) { if (x <= 49 && y <= 299) bank[cmd == 0x24 ? top : top ^ 1][y * 50 + x] = b; if (++x > x1) { x = x0; if (++y > y1) y = y0; } return; }
    arg.push_back(b); size_t n = arg.size();
    if (cmd == 0x44 && n == 2) { x0 = arg[0]; x1 = arg[1]; } else if (cmd == 0x45 && n == 4) { y0 = arg[0] | arg[1] << 8; y1 = arg[2] | arg[3] << 8; } else if (cmd == 0x4e && n == 1) x = b; else if (cmd == 0x4f && n == 2) y = arg[0] | arg[1] << 8; else if (cmd == 0x22) ctl = b; else if (cmd == 0x21 && n == 1) ctl21 = b; else if (cmd == 0x32) { lutData.push_back(b); lut = lutData.size() == 227; }
  }
  void update() {
    if (ctl == 0xe0) { power = true; busy = now_us + 96000; return; } if (ctl == 0x83) { power = false; busy = now_us + 268000; return; } if (ctl == 0x91) { busy = now_us + 5000; return; }
    uint8_t *cur = bank[top], *prev = bank[top ^ 1]; uint32_t changed = 0, lying = 0; const char* kind = "full";
    if (ctl == 0xd7 || ctl == 0xf7) { full++; partsSinceFull = 0; busy = now_us + (ctl == 0xd7 ? 1140000 : 3000000); power = false; cur = bank[0]; top = 0; for (int i = 0; i < 120000; i++) { uint8_t v = cur[i >> 3] >> (7 - (i & 7)) & 1 ? 0 : 3; changed += glass[i] != v; glass[i] = v; } }
    else if (ctl == 0xfc || ctl == 0xff) { kind = "part"; part++; partsSinceFull++; maxParts = std::max(maxParts, partsSinceFull); busy = now_us + 358000 + (power ? 0 : 96000); power = true; for (int i = 0; i < 120000; i++) { int s = 7 - (i & 7); bool c = cur[i >> 3] >> s & 1, p = prev[i >> 3] >> s & 1; if ((glass[i] == 0) != p && !(c && !glass[i])) lying++; if (c != p) { uint8_t v = c ? 0 : 3; changed += glass[i] != v; glass[i] = v; } } if (lying) { if (!ghosts++) event("{\"ev\":\"ghost\",\"px\":" + std::to_string(lying) + ",\"x\":" + std::to_string(x0 * 8) + ",\"y\":" + std::to_string(y0) + ",\"h\":" + std::to_string(y1 - y0 + 1) + ",\"since\":" + std::to_string(partsSinceFull) + "}"); } top ^= 1; }
    else if (ctl == 0xcf && lut) { kind = "grey"; grey++; partsSinceFull = 0; busy = now_us + 1900000; power = false; for (int i = 0; i < 120000; i++) { int s = 7 - (i & 7); bool a = cur[i >> 3] >> s & 1, b = prev[i >> 3] >> s & 1; uint8_t v = a ? (b ? 0 : 2) : (b ? 1 : 3); changed += glass[i] != v; glass[i] = v; } }
    else { event("{\"ev\":\"unknown_update\",\"ctl\":" + std::to_string(ctl) + "}"); return; }
    uint64_t gap = lastRefresh ? now_us - lastRefresh : 0; lastRefresh = now_us;
    if (rec) { std::string s; if (changed) { s.resize(30000); for (int i = 0; i < 120000; i++) s[i >> 2] |= glass[i] << (6 - (i & 3) * 2); } event("{\"ev\":\"refresh\",\"kind\":\"" + std::string(kind) + "\",\"at\":" + std::to_string(now_us / 1000) + ",\"gap\":" + std::to_string(gap / 1000) + ",\"changed\":" + std::to_string(changed) + ",\"lying\":" + std::to_string(lying) + (s.empty() ? "" : ",\"glass\":\"" + b64(s) + "\"") + "}"); }
  }
} panel;
static std::map<int, int> pins{{0, 1}}; static std::map<int, uint32_t> touch;
uint8_t SPIClass::transfer(uint8_t b) { panel.byte(b); return 0; }
void digitalWrite(int p, int v) { if (p == 11) panel.dc = v; else if (p == 12 && !v) { panel.lut = false; panel.power = false; panel.busy = 0; } } int digitalRead(int p) { if (p == 13) return now_us < panel.busy; auto i = pins.find(p); return i == pins.end() ? 1 : i->second; } uint32_t touchRead(int p) { auto i = touch.find(p); return i == touch.end() ? 30000 + esp_random() % 200 : i->second; }

// ------------------------------------------------------------- flash
static std::string real(const String& p) { return dir + "/fs" + (p.startsWith("/") ? "" : "/") + p.v; }
static bool slurp(const std::string& p, std::string& o) { FILE* f = fopen(p.c_str(), "rb"); if (!f) return false; char b[65536]; o.clear(); for (size_t n; (n = fread(b, 1, sizeof b, f)) > 0;) o.append(b, n); fclose(f); return true; }
static uint64_t flashWritten = 0; static bool diskFull = false;
static bool spit(const std::string& p, const std::string& d) { if (diskFull) return false; std::string t = p + ".tw~"; FILE* f = fopen(t.c_str(), "wb"); if (!f) return false; fwrite(d.data(), 1, d.size(), f); fclose(f); flashWritten += d.size(); return ::rename(t.c_str(), p.c_str()) == 0; }
fs::File::File(std::string p, std::string v, bool w, bool a) { d = std::make_shared<Data>(); d->path = p; d->vpath = v; d->name = v.substr(v.rfind('/') + 1); d->w = w || a; struct stat s; if (!w && !a) { if (stat(p.c_str(), &s)) { d = nullptr; return; } if (S_ISDIR(s.st_mode)) { d->isDir = true; if (DIR* D = opendir(p.c_str())) { while (auto e = readdir(D)) if (e->d_name[0] != '.') d->kids.push_back(e->d_name); closedir(D); } std::sort(d->kids.begin(), d->kids.end()); ok_ = true; return; } slurp(p, d->data); } if (a) { slurp(p, d->data); pos = d->data.size(); } if (w) { d->dirty = true; std::string parent = p.substr(0, p.rfind('/')); if (stat(parent.c_str(), &s)) { d = nullptr; return; } } ok_ = true; }
size_t fs::File::write(const uint8_t* b, size_t n) { if (!d || !d->w || diskFull) return 0; if (pos + n > d->data.size()) d->data.resize(pos + n); memcpy(&d->data[pos], b, n); pos += n; d->dirty = true; return n; }
void fs::File::flush() { if (d && d->w && d->dirty) { spit(d->path, d->data); d->dirty = false; } } void fs::File::close() { flush(); d = nullptr; ok_ = false; }
fs::File fs::File::openNextFile() { if (!d || d->next >= d->kids.size()) return {}; auto k = d->kids[d->next++]; return File(d->path + "/" + k, d->vpath + "/" + k, false, false); }
fs::File fs::FS::open(const String& p, const char* m, bool) { return File(real(p), p.v, m[0] == 'w', m[0] == 'a'); } bool fs::FS::exists(const String& p) { return access(real(p).c_str(), F_OK) == 0; } bool fs::FS::remove(const String& p) { return unlink(real(p).c_str()) == 0; } bool fs::FS::rename(const String& a, const String& b) { return !diskFull && ::rename(real(a).c_str(), real(b).c_str()) == 0; } bool fs::FS::mkdir(const String& p) { return ::mkdir(real(p).c_str(), 0755) == 0 || errno == EEXIST; } bool fs::FS::rmdir(const String& p) { return ::rmdir(real(p).c_str()) == 0; }
bool LittleFSFS::begin(bool, const char*, int, const char*) { return exists("/"); }
static size_t du(const std::string& p) { struct stat s; if (stat(p.c_str(), &s)) return 0; if (!S_ISDIR(s.st_mode)) return (s.st_size + 4095) / 4096 * 4096; size_t n = 8192; if (DIR* D = opendir(p.c_str())) { while (auto e = readdir(D)) if (e->d_name[0] != '.') n += du(p + "/" + e->d_name); closedir(D); } return n; }
size_t LittleFSFS::usedBytes() { return du(dir + "/fs"); }
static std::map<std::string, std::map<std::string, std::string>> nvs; static std::map<std::string, uint32_t> nvsWrites; static void nvsSave(const std::string& ns) { JsonDocument d; for (auto& k : nvs[ns]) d[k.first] = b64(k.second); std::string s; serializeJson(d, s); spit(dir + "/nvs/" + ns, s); }
bool Preferences::begin(const char* n, bool r) { ns = n; ro = r; if (!nvs.count(n)) { std::string s; if (!slurp(dir + "/nvs/" + n, s)) { if (r) return false; } JsonDocument d; deserializeJson(d, s); auto& m = nvs[n]; for (JsonPair p : d.as<JsonObject>()) m[p.key().c_str()] = unb64(p.value().as<std::string>()); } m = &ns; return true; }
bool Preferences::isKey(const char* k) { return m && nvs[ns].count(k); } bool Preferences::remove(const char* k) { if (!m || ro) return false; bool r = nvs[ns].erase(k); nvsSave(ns); return r; } bool Preferences::clear() { nvs[ns].clear(); nvsSave(ns); return true; }
bool Preferences::put(const char* k, const std::string& v) { if (!m || ro || strlen(k) > 15) { event("{\"ev\":\"nvs_refused\",\"key\":\"" + std::string(k) + "\"}"); return false; } auto& s = nvs[ns]; if (s.count(k) && s[k] == v) return true; s[k] = v; nvsWrites[ns + "." + k]++; nvsSave(ns); return true; } bool Preferences::get(const char* k, std::string& o) { if (!m) return false; auto& s = nvs[ns]; auto i = s.find(k); if (i == s.end()) return false; o = i->second; return true; }

// ------------------------------------------------------------- network
static std::string ssid, joined, wantSsid = "Twin Wi-Fi", wantPass = "correct horse"; static uint64_t joinAt = 0; static bool portalUp = false;
bool twin::wifiUp() { return online && !ssid.empty() && now_us >= joinAt; } void WiFiT::begin(const char* s, const char* p) { portalUp = false; ssid = wantSsid == s && wantPass == p ? s : ""; joinAt = now_us + 2200000; } int WiFiT::status() { return wifiUp() ? WL_CONNECTED : WL_DISCONNECTED; } void WiFiT::reconnect() {} String WiFiT::SSID() { return ssid; } void WiFiT::softAP(const char*, const char*, int, int, int) { portalUp = true; event("{\"ev\":\"portal\"}"); }
Reply twin::http(const std::string& m, const std::string& u, const std::map<std::string, std::string>& h, const std::string& b, uint32_t timeout) {
  Reply r; if (!wifiUp()) { delay(20); return r; }
  JsonDocument q; q["ev"] = "http"; q["m"] = m; q["u"] = u; q["at"] = now_us / 1000; if (cur) q["task"] = cur->name; for (auto& k : h) q["h"][k.first] = k.second; if (b.size()) q["b"] = b64(b); emit(q);
  JsonDocument a; if (deserializeJson(a, line())) return r; r.status = a["s"] | -1; r.latency = a["l"] | 120; r.body = unb64(a["b"] | ""); if (!a["n"].isNull()) r.size = a["n"]; for (JsonPair p : a["h"].as<JsonObject>()) r.headers[p.key().c_str()] = p.value().as<std::string>();
  if (r.latency > timeout) { r = Reply(); r.latency = timeout; r.status = -11; } delay(std::max(3u, r.latency)); if (!wifiUp()) r.status = -1; return r; }
int HTTPClient::go(const char* m, const std::string& b) { r = twin::http(m, url, req, b, timeout); client->buf = r.body; client->pos = 0; return r.status; } void HTTPClient::end() { if (client) { client->buf.clear(); client->pos = 0; } }
struct WebReq { std::string m, path; std::map<std::string, std::string> args, hdr; }; static std::vector<WebReq> web; static bool served = false; static std::vector<WebServer*> servers;
void WebServer::begin() { servers.push_back(this); }
void WebServer::handleClient() { if (web.empty() || servers.empty() || servers.back() != this) return; auto q = web.front(); web.erase(web.begin()); args = q.args; hdr = q.hdr; path = q.path; m = q.m == "POST" ? HTTP_POST : HTTP_GET; out.clear(); sent = false; auto i = r.find({q.path, m}); if (i == r.end()) i = r.find({q.path, HTTP_ANY}); if (i != r.end()) i->second(); else if (nf) nf(); if (!sent) reply(500, "text/plain", "handler sent nothing"); }
void WebServer::reply(int c, const char* t, const std::string& b) { if (sent) return; sent = true; served = true; JsonDocument d; d["ev"] = "web"; d["s"] = c; d["t"] = t; for (auto& h : out) d["h"][h.first] = h.second; std::string j; serializeJson(d, j); j.pop_back(); event(j + ",\"b\":\"" + b64(b) + "\"}"); }  // by hand: ArduinoJson strings stop at 64 KB

// ------------------------------------------------------------- commands
int main(int n, char** v) {
  std::ios::sync_with_stdio(false); std::string cfg = n > 1 ? v[1] : "{}"; JsonDocument c; deserializeJson(c, cfg);
  dir = c["dir"] | "."; epoch0 = c["epoch"] | epoch0; stride = c["stride"] | 2; say = c["say"] | false; online = c["online"] | true; rs ^= (uint64_t)(c["seed"] | 1) * 0x9E3779B97F4A7C15ull; panel.rec = c["record"] | false; resetReason = c["reset"] | (int)ESP_RST_POWERON; wantPass = c["pass"] | "correct horse"; ::mkdir((dir + "/fs").c_str(), 0755); ::mkdir((dir + "/nvs").c_str(), 0755);
  if (slurp(dir + "/glass", cfg) && cfg.size() == 120000) memcpy(panel.glass, cfg.data(), 120000); memset(panel.bank[0], 0xA5, 15000); memset(panel.bank[1], 0x5A, 15000);
  spawn("main", [] { setup(); lastFeed = now_us; for (;;) loop(); });
  for (;;) {
    JsonDocument q; if (deserializeJson(q, line())) return 2; std::string k = q["c"] | "";
    if (k == "run") { runUntil(now_us + (uint64_t)(q["ms"] | 0) * 1000); JsonDocument d; d["ev"] = "ran"; d["now"] = now_us / 1000; emit(d); }
    else if (k == "web") { WebReq w; w.m = q["m"] | "GET"; w.path = q["p"] | "/"; for (JsonPair p : q["a"].as<JsonObject>()) w.args[p.key().c_str()] = p.value().as<std::string>(); for (JsonPair p : q["h"].as<JsonObject>()) w.hdr[p.key().c_str()] = p.value().as<std::string>(); web.push_back(w); served = false; for (int i = 0; i < 40000 && !served; i++) runUntil(now_us + 5000); if (!served) { web.clear(); event("{\"ev\":\"web\",\"s\":0,\"t\":\"\",\"b\":\"\"}"); } event("{\"ev\":\"ran\"}"); }
    else if (k == "glass") { std::string s(30000, 0); for (int i = 0; i < 120000; i++) s[i >> 2] |= panel.glass[i] << (6 - (i & 3) * 2); JsonDocument d; d["ev"] = "glass"; d["b"] = b64(s); d["full"] = panel.full; d["part"] = panel.part; d["grey"] = panel.grey; d["ghosts"] = panel.ghosts; d["maxParts"] = panel.maxParts; d["overlaps"] = panel.overlaps; d["power"] = panel.power; d["now"] = now_us / 1000; d["written"] = flashWritten; d["worstLoop"] = worstFeed / 1000; for (auto& w : nvsWrites) d["nvs"][w.first] = w.second; emit(d); }
    else if (k == "set") { if (!q["online"].isNull()) { bool o = q["online"]; if (o && !online) joinAt = now_us + 3000000; online = o; if (o && ntpAt == ~1ull) ntpAt = now_us + 5000000; } if (!q["heap"].isNull()) heapLargest = q["heap"]; if (!q["temp"].isNull()) dieTemp = q["temp"]; if (!q["stride"].isNull()) stride = q["stride"]; if (!q["full"].isNull()) diskFull = q["full"]; if (!q["alloc"].isNull()) allocFail = q["alloc"]; if (!q["record"].isNull()) panel.rec = q["record"]; if (!q["epoch"].isNull()) epoch0 = (time_t)q["epoch"] - now_us / 1000000; for (JsonPair p : q["pin"].as<JsonObject>()) pins[atoi(p.key().c_str())] = p.value(); for (JsonPair p : q["touch"].as<JsonObject>()) touch[atoi(p.key().c_str())] = p.value(); event("{\"ev\":\"ran\"}"); }
    else if (k == "cut") { FILE* f = fopen((dir + "/glass").c_str(), "wb"); fwrite(panel.glass, 1, 120000, f); fclose(f); event("{\"ev\":\"ran\"}"); _exit(0); }
  }
}

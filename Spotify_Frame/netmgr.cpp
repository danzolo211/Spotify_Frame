#include "netmgr.h"
#include "config.h"
#include "private_config.h"
#include "render.h"
#include "epaper.h"

#include "esp_task_wdt.h"
#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <utility>

// ------------------------------------------------------- the networks it knows
// The frame lives in more than one house. Every network that ever worked is kept,
// and it joins whichever is in the air. "gf" holds the newest, where an earlier
// version looks too; "gf_nets" holds the others, newest first; "gf_fallback" holds
// the one that came with the installer.
struct Net { String ssid, pass; int rssi = -999; };
static constexpr int KEEP = 5;

static int knownNets(Net* out) {
  int n = 0;
  auto add = [&](const String& ssid, const String& pass) {
    if (!ssid.length() || n >= KEEP + 2) return;
    for (int i = 0; i < n; i++) if (out[i].ssid == ssid) return;   // the newest password wins
    out[n].ssid = ssid;
    out[n++].pass = pass;
  };
  Preferences p;
  if (p.begin("gf", true)) { add(p.getString("wifi_ssid", ""), p.getString("wifi_pass", "")); p.end(); }
  if (p.begin("gf_nets", true)) {
    for (int i = 0; i < KEEP; i++) {
      const char s[] = {'s', char('0' + i), 0}, k[] = {'p', char('0' + i), 0};
      if (p.isKey(s)) add(p.getString(s, ""), p.getString(k, ""));
    }
    p.end();
  }
  bool own = false;
  if (p.begin("gf_fallback", true)) {
    if (p.isKey("wifi_ssid")) { own = true; add(p.getString("wifi_ssid", ""), p.getString("wifi_pass", "")); }
    p.end();
  }
  if (!own) add(WIFI_SSID, WIFI_PASS);
  return n;
}

bool netSave(const String& ssid, const String& pass) {
  if (!ssid.length() || ssid.length() > 32 || pass.length() > 63) return false;
  Net nets[KEEP + 2];
  const int n = knownNets(nets);
  Preferences p;
  // The others first: a power cut half way must not lose one.
  if (!p.begin("gf_nets", false)) return false;
  bool ok = true;
  for (int i = 0, k = 0; i < n && k < KEEP; i++) {
    if (nets[i].ssid == ssid) continue;
    const char s[] = {'s', char('0' + k), 0}, w[] = {'p', char('0' + k), 0};
    ok &= p.putString(s, nets[i].ssid) == nets[i].ssid.length();
    ok &= p.putString(w, nets[i].pass) == nets[i].pass.length();
    k++;
  }
  p.end();
  if (!ok || !p.begin("gf", false)) return false;
  ok = p.putString("wifi_ssid", ssid) == ssid.length();
  ok &= p.putString("wifi_pass", pass) == pass.length();
  p.end();
  return ok;
}

static void beginJoin(const Net& to) {
  // The radio refuses a new name while it is still trying the last one.
  WiFi.disconnect(false, false);
  delay(100);
  WiFi.begin(to.ssid.c_str(), to.pass.c_str());
}

static bool tryJoin(const Net& to, uint32_t ms) {
  Serial.printf("wifi: joining %s", to.ssid.c_str());
  beginJoin(to);
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < ms) {
    delay(300);
    Serial.print(".");
  }
  Serial.println(WiFi.status() == WL_CONNECTED
                 ? " ok " + WiFi.localIP().toString() : " failed");
  return WiFi.status() == WL_CONNECTED;
}

// Other networks are in the air, and none it knows: most likely another house, so
// offer setup soon. With nothing in the air it is more likely a power cut.
static bool strangeHouse = false;

// Put the ones in the air first, strongest first. The rest keep their order: a
// hidden network never shows in a scan.
static void rank(Net* nets, int n, int found) {
  strangeHouse = found > 0;
  for (int i = 0; i < found; i++)
    for (int k = 0; k < n; k++)
      if (WiFi.SSID(i) == nets[k].ssid) strangeHouse = false, nets[k].rssi = max<int>(nets[k].rssi, WiFi.RSSI(i));
  for (int i = 1; i < n; i++)
    for (int k = i; k > 0 && nets[k].rssi > nets[k - 1].rssi; k--) std::swap(nets[k], nets[k - 1]);
}

NetStart netConnect() {
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);   // SDK also rejoins on its own after a drop
  Preferences p;
  p.begin("gf", false);                          // read-write: may set/clear flags
  const bool force = p.getBool("force_setup", false);
  const bool pending = p.getBool("wifi_pending", false);
  if (pending) {
    // Typed into setup a moment ago: test ONLY this one, and say so if it is wrong,
    // instead of quietly joining another network.
    p.putBool("wifi_pending", false);
    Net typed;
    typed.ssid = p.getString("wifi_ssid", "");
    typed.pass = p.getString("wifi_pass", "");
    const bool ok = tryJoin(typed, 18000);
    p.putBool("wifi_failed", !ok);
    p.putBool("force_setup", !ok);
    p.end();
    return ok ? NET_UP : NET_SETUP;
  }
  p.end();
  if (force) return NET_SETUP;                   // "choose another Wi-Fi" was requested

  Net nets[KEEP + 2];
  const int n = knownNets(nets);
  if (!n) return NET_SETUP;
  const int found = WiFi.scanNetworks();
  rank(nets, n, found);
  WiFi.scanDelete();
  uint32_t t0 = millis();
  for (int i = 0; i < n && millis() - t0 < 36000; i++)
    if (tryJoin(nets[i], nets[i].rssi > -999 ? 18000 : 9000)) return NET_UP;
  return NET_LATER;
}

// Called every half minute while there is no Wi-Fi. A scan runs in the background
// between two calls, so nothing on the glass waits for it.
void netRetry() {
  static uint8_t turn = 0;
  static bool scanning = false;
  if (!scanning) {
    WiFi.disconnect(false, false);
    scanning = WiFi.scanNetworks(true) != WIFI_SCAN_FAILED;
    if (scanning) return;
  }
  Net nets[KEEP + 2];
  const int n = knownNets(nets), found = WiFi.scanComplete();
  if (found == WIFI_SCAN_RUNNING) return;
  scanning = false;
  if (n) {
    rank(nets, n, max(found, 0));
    int seen = 0;
    while (seen < n && nets[seen].rssi > -999) seen++;
    // Take turns, in case the strongest has a new password.
    beginJoin(nets[turn++ % (seen ? seen : n)]);
  }
  WiFi.scanDelete();
}

// Survives a restart but not a power cut.
static RTC_NOINIT_ATTR uint32_t rescues;
uint32_t netRescueAfterMs() {
  const uint32_t n = rescues ^ 0x47465243u;
  if (n > 0 && n < 100) return 3UL * 3600000;        // offered already since it got power
  return (strangeHouse ? 3UL : 15UL) * 60000;
}

// Open the setup page at the next start, to add a network. The ones it knows stay,
// so it finds its way back to another house by itself.
void netForgetWifi() {
  Preferences p;
  p.begin("gf", false);
  p.putBool("force_setup", true);
  p.end();
}

// ------------------------------------------------------------- portal
static const char PORTAL_HTML[] PROGMEM = R"html(<!doctype html>
<html><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>GraceFrame Setup</title><style>
*{box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
background:#f6f1e7;color:#2b2620;margin:0;display:flex;justify-content:center}
main{width:100%;max-width:430px;padding:28px 22px 36px}
.mark{font-family:Georgia,serif;font-size:34px;line-height:1;margin-bottom:12px}
h1{font-family:Georgia,serif;font-size:30px;margin:0 0 8px}
p{color:#645a4f;line-height:1.45;margin:0 0 14px}
.steps{background:#fffaf0;border:1px solid #d9cbb5;border-radius:14px;padding:14px 16px;margin:18px 0}
.steps b{color:#2b2620}ol{margin:8px 0 0 20px;padding:0;color:#4f463d;line-height:1.45}
label{display:block;margin:16px 0 6px;font-weight:700;color:#2b2620}
input{width:100%;padding:13px 12px;font-size:17px;border:1px solid #c9bda8;
border-radius:10px;background:#fffdf8}
button{margin-top:22px;width:100%;padding:15px;font-size:17px;font-weight:700;border:0;
border-radius:12px;background:#2b2620;color:#f6f1e7}
.hint{font-size:14px;color:#7c7063;margin-top:18px}
.show{font-weight:500;font-size:14px;color:#645a4f;margin-top:9px}
.show input{width:auto;margin-right:7px;vertical-align:middle}</style></head>
<body><main>
<div class=mark>+</div>
<h1>Connect GraceFrame</h1>
<p>Choose the home Wi-Fi network this frame should use.</p>
%BANNER%
<div class=steps><b>If your iPhone says this network has no Internet, tap
"Use Without Internet".</b><ol>
<li>Pick the home Wi-Fi below.</li>
<li>Enter the Wi-Fi password.</li>
<li>Tap Save &amp; Connect, then watch the frame.</li>
</ol></div>
<form method=POST action=/save onsubmit="return !!this.ssid.value.trim()">
<label>Home Wi-Fi</label>
<input name=ssid list=nets placeholder="Network name" autocomplete=off
 autocapitalize=off autocorrect=off spellcheck=false required>
<datalist id=nets>%OPTIONS%</datalist>
<label>Password</label>
<input id=pw name=pass type=password placeholder="Wi-Fi password"
 autocomplete=off autocapitalize=off autocorrect=off spellcheck=false>
<label class=show><input type=checkbox onchange="pw.type=this.checked?'text':'password'">Show password</label>
<button>Save &amp; Connect</button></form>
<p class=hint>GraceFrame uses 2.4 GHz Wi-Fi. If setup comes back with a red
message, the password probably needs a small fix.</p>
</main></body></html>)html";

void netPortal(uint32_t forMs) {
  if (forMs) rescues = (rescues ^ 0x47465243u) < 99 ? ((rescues ^ 0x47465243u) + 1) ^ 0x47465243u : 0x47465243u ^ 1;
  // AP_STA (not plain AP) so the one network scan below cannot knock the access
  // point offline. The old code scanned in AP mode AND re-scanned on every
  // captive-portal probe — and each scan briefly tears the SoftAP down, which is
  // what made the phone "connect then nothing", hang on Save, and fail to join.
  WiFi.persistent(false);
  WiFi.mode(WIFI_AP_STA);
  WiFi.setSleep(false);                       // keep the AP responsive to the phone
  WiFi.softAP(AP_NAME, nullptr, 1, 0, 4);     // open, channel 1, up to 4 clients
  delay(300);
  IPAddress ip = WiFi.softAPIP();
  renderSetup(AP_NAME, "http://" + ip.toString());
  epdPush(PUSH_FULL);

  // ONE scan up front to fill the network list, then leave the radio alone for
  // the rest of setup so the AP stays rock-solid while she joins and types.
  String options = "";
  int n = WiFi.scanNetworks();                // synchronous, ~2-4s, done before serving
  for (int i = 0; i < n && i < 20; i++) {
    String s = WiFi.SSID(i);
    if (!s.length() || options.indexOf(">" + s + "<") >= 0) continue;  // skip dupes
    options += "<option value=\"" + s + "\">";
  }
  WiFi.scanDelete();

  // Did the last saved network fail to connect? If so, show a clear banner (one
  // shot) instead of silently looping — so she knows to re-check the password.
  Preferences pf;
  pf.begin("gf", false);
  bool failed = pf.getBool("wifi_failed", false);
  pf.putBool("wifi_failed", false);
  pf.end();

  DNSServer dns;
  dns.start(53, "*", ip);                      // wildcard DNS -> everything is us
  WebServer portal(80);

  auto servePortal = [&]() {
    String page(FPSTR(PORTAL_HTML));
    page.replace("%OPTIONS%", options);        // may be empty -> she can type it
    page.replace("%BANNER%", failed ?
      "<p style=\"background:#f6d9d0;border:1px solid #d9a08e;padding:10px 12px;"
      "border-radius:10px;color:#8a3b28;line-height:1.4\">That Wi-Fi name or "
      "password didn&rsquo;t connect. Please check them (passwords are "
      "case-sensitive) and try again.</p>" : "");
    portal.send(200, "text/html; charset=utf-8", page);
  };
  portal.on("/", HTTP_GET, servePortal);
  // every other URL (the OS captive-detection probes) -> bounce to the portal.
  // A 302 to our root is what makes the "Sign in to network" sheet pop reliably
  // on iOS and Android instead of the browser hanging.
  portal.onNotFound([&]() {
    portal.sendHeader("Location", "http://" + ip.toString() + "/", true);
    portal.send(302, "text/plain", "");
  });
  portal.on("/save", HTTP_POST, [&]() {
    String ssid = portal.arg("ssid");
    ssid.trim();
    if (!ssid.length()) {                                  // never save a blank network
      portal.send(200, "text/html",
                  "<!doctype html><html><head><meta charset=utf-8>"
                  "<meta name=viewport content='width=device-width,initial-scale=1'>"
                  "<style>body{font-family:-apple-system,BlinkMacSystemFont,"
                  "'Segoe UI',sans-serif;background:#f6f1e7;color:#2b2620;"
                  "padding:28px 22px}main{max-width:430px;margin:auto}"
                  "a{color:#2b2620;font-weight:700}</style></head><body><main>"
                  "<h2>Please enter the Wi-Fi name.</h2>"
                  "<p><a href='/'>Go back to setup</a></p></main></body></html>");
      return;
    }
    netSave(ssid, portal.arg("pass"));
    Preferences p;
    p.begin("gf", false);
    p.putBool("wifi_pending", true);      // TEST these on the next boot
    p.putBool("force_setup", false);
    p.end();
    portal.send(200, "text/html; charset=utf-8",
                "<!doctype html><html><head><meta charset=utf-8>"
                "<meta name=viewport content='width=device-width,initial-scale=1'>"
                "<style>*{box-sizing:border-box}body{font-family:-apple-system,"
                "BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f6f1e7;"
                "color:#2b2620;margin:0;padding:28px 22px}main{max-width:430px;"
                "margin:auto}.mark{font-family:Georgia,serif;font-size:34px}"
                "h1{font-family:Georgia,serif;font-size:30px;margin:12px 0 8px}"
                "p{color:#645a4f;line-height:1.45}.box{background:#fffaf0;"
                "border:1px solid #d9cbb5;border-radius:14px;padding:14px 16px;"
                "margin-top:18px}b{color:#2b2620}</style></head><body><main>"
                "<div class=mark>+</div><h1>GraceFrame is connecting</h1>"
                "<p>The frame is testing the home Wi-Fi now. Watch the frame, "
                "not this browser page.</p><div class=box><p><b>If your iPhone "
                "asks about no Internet, tap \"Use Without Internet\".</b></p>"
                "<p>That message is normal because your phone is still on the "
                "temporary GraceFrame-Setup network.</p></div>"
                "<p>If the password worked, the frame will leave setup and show "
                "a verse in a few seconds. If setup opens again with a red "
                "message, re-enter the Wi-Fi password.</p></main></body></html>");
    delay(1200);
    ESP.restart();
  });
  portal.begin();
  Serial.println("portal: waiting for setup...");
  const uint32_t opened = millis();
  while (true) {
    dns.processNextRequest();
    portal.handleClient();
    esp_task_wdt_reset();
    if (forMs && millis() - opened > forMs) ESP.restart();
    delay(5);
  }
}

void netTimeMdns() {
  configTzTime(TIMEZONE, "pool.ntp.org", "time.nist.gov", "time.google.com");
  if (MDNS.begin(MDNS_NAME)) {
    MDNS.addService("http", "tcp", 80);
    Serial.printf("mdns: http://%s.local\n", MDNS_NAME);
  }
}

// After the frame drops and rejoins Wi-Fi (e.g. she reboots her router), the
// mDNS responder needs to be restarted or graceframe.local stops resolving.
void netReannounce() {
  MDNS.end();
  if (MDNS.begin(MDNS_NAME)) {
    MDNS.addService("http", "tcp", 80);
    Serial.printf("mdns: re-announced http://%s.local\n", MDNS_NAME);
  }
}

// ------------------------------------------------------------ over the cable
// One line from the installer adds a network without the setup page:
//   GF+WIFI <name in hex> <password in hex>
// Whoever holds the USB cable can already read and write all of the frame.
static bool unhex(const char* s, size_t n, String& out) {
  out = "";
  if (n % 2) return false;
  for (size_t i = 0; i < n; i += 2) {
    if (!isxdigit((unsigned char)s[i]) || !isxdigit((unsigned char)s[i + 1])) return false;
    const char two[3] = {s[i], s[i + 1], 0};
    const char c = strtol(two, nullptr, 16);
    if (!c) return false;
    out += c;
  }
  return true;
}

void netCableTick() {
  static char line[212];
  static size_t n = 0;
  while (Serial.available()) {
    const char c = Serial.read();
    if (c != '\n') { if (n < sizeof line - 1) line[n++] = c; else n = 0; continue; }
    while (n && line[n - 1] == '\r') n--;
    line[n] = 0;
    const size_t got = n;
    n = 0;
    if (got < 9 || strncmp(line, "GF+WIFI ", 8)) continue;
    char* gap = strchr(line + 8, ' ');
    String ssid, pass;
    const bool ok = gap && unhex(line + 8, gap - line - 8, ssid) && unhex(gap + 1, line + got - gap - 1, pass) && netSave(ssid, pass);
    memset(line, 0, sizeof line);
    Serial.println(ok ? "GF+WIFI saved" : "GF+WIFI refused");
  }
}

#pragma once
#include "WiFiClientSecure.h"
#define HTTPC_STRICT_FOLLOW_REDIRECTS 1
#define HTTPC_DISABLE_FOLLOW_REDIRECTS 0
class HTTPClient { public:
  bool begin(WiFiClient& c, const String& u) { client = &c; url = u.v; req.clear(); r = {}; return u.startsWith("http"); } void end(); void setReuse(bool) {} void setFollowRedirects(int) {} void setUserAgent(const String&) {}
  void setConnectTimeout(int32_t) {} void setTimeout(uint16_t t) { timeout = t; } void addHeader(const String& k, const String& v) { req[k.v] = v.v; } void collectHeaders(const char*[], size_t) {}
  int GET() { return go("GET", ""); } int POST(const String& b) { return go("POST", b.v); } int POST(uint8_t* b, size_t n) { return go("POST", std::string((char*)b, n)); }
  String header(const char* n) { for (auto& h : r.headers) if (!strcasecmp(h.first.c_str(), n)) return h.second; return ""; } bool hasHeader(const char* n) { return header(n).length(); }
  String getString() { String s = client->buf.substr(client->pos); client->pos = client->buf.size(); return s; } int getSize() { return r.size == -2 ? (int)r.body.size() : (int)r.size; } WiFiClient* getStreamPtr() { return client; } WiFiClient& getStream() { return *client; } bool connected() { return client && client->available() > 0; }
  static String errorToString(int) { return "error"; }
 private: int go(const char* m, const std::string& b); WiFiClient* client = nullptr; std::string url; std::map<std::string, std::string> req; twin::Reply r; uint32_t timeout = 5000; };

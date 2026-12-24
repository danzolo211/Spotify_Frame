#pragma once
#include "WiFi.h"
#include "FS.h"
enum HTTPMethod { HTTP_ANY, HTTP_GET, HTTP_POST, HTTP_OPTIONS };
class WebServer { public: using Fn = std::function<void()>;
  explicit WebServer(int) {} void on(const char* p, HTTPMethod m, Fn f) { r[{p, m}] = f; } void onNotFound(Fn f) { nf = f; } void begin(); void handleClient(); void collectHeaders(const char*[], size_t) {} void stop() {} void close() {}
  bool hasArg(const String& n) { return args.count(n.v); } String arg(const String& n) { auto i = args.find(n.v); return i == args.end() ? String() : String(i->second); } String header(const String& n) { for (auto& h : hdr) if (!strcasecmp(h.first.c_str(), n.c_str())) return h.second; return ""; } bool hasHeader(const String& n) { return header(n).length(); } String uri() { return path; } HTTPMethod method() { return m; } String hostHeader() { return header("Host"); }
  void sendHeader(const String& k, const String& v, bool = false) { out[k.v] = v.v; } void send(int c, const char* t = "", const String& b = "") { reply(c, t, b.v); } void send_P(int c, const char* t, const char* b, size_t n) { reply(c, t, std::string(b, n)); } size_t streamFile(File& f, const String& t) { std::string s = f.readString().v; reply(200, t.c_str(), s); return s.size(); }
  void setContentLength(size_t) {} 
 private: void reply(int, const char*, const std::string&); std::map<std::pair<std::string, int>, Fn> r; Fn nf; std::map<std::string, std::string> args, hdr, out; std::string path; HTTPMethod m = HTTP_GET; bool sent = false; };

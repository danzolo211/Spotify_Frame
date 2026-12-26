// The host side of the digital twin: just enough Arduino-ESP32 to compile the
// real firmware for a PC, on virtual time. Behaviour the firmware relies on is
// modelled (timing, persistence, power cuts, a dropped network, a hung server);
// anything it does not rely on is left out so a new dependency fails to compile.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

#define PROGMEM
#define F(s) (s)
#define FPSTR(s) (s)
#define PSTR(s) (s)
#define IRAM_ATTR
#define EXT_RAM_BSS_ATTR
#define RTC_NOINIT_ATTR
#define pgm_read_byte(p) (*(const uint8_t*)(p))
#define pgm_read_word(p) (*(const uint16_t*)(p))
#define pgm_read_dword(p) (*(const uint32_t*)(p))
#define pgm_read_pointer(p) (*(void* const*)(p))
#define memcpy_P memcpy
#define strlen_P strlen
#define radians(d) ((d) * 0.017453292519943295)
#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
#define MSBFIRST 1
#define SPI_MODE0 0
#define bit(b) (1UL << (b))
#define _BV(b) (1UL << (b))
using std::max; using std::min;
using boolean = bool; using byte = uint8_t; using word = uint16_t;
template <class A, class B, class C> auto constrain(A x, B lo, C hi) { return x < (A)lo ? (A)lo : x > (A)hi ? (A)hi : x; }
class __FlashStringHelper;

uint32_t millis(); unsigned long micros(); void delay(uint32_t ms); void yield(); inline void delayMicroseconds(uint32_t) {}
void digitalWrite(int pin, int v); int digitalRead(int pin); inline void pinMode(int, int) {}
uint32_t touchRead(int pin); float temperatureRead();
long random(long n); long random(long a, long b); void randomSeed(unsigned long); extern "C" uint32_t esp_random(); extern "C" void esp_fill_random(void*, size_t);
void* ps_malloc(size_t n); inline void* ps_calloc(size_t a, size_t b) { return calloc(a, b); } inline void* ps_realloc(void* p, size_t n) { return realloc(p, n); } inline bool psramFound() { return true; }
void configTzTime(const char* tz, const char*, const char* = nullptr, const char* = nullptr);

class String {
 public:
  String(const char* s = "") : v(s ? s : "") {}
  String(const std::string& s) : v(s) {}
  String(char c) : v(1, c) {}
  String(const char* s, unsigned n) : v(s, n) {}
  explicit String(int n, int base = 10) : v(num((long long)n, base)) {}
  explicit String(unsigned n, int base = 10) : v(num((long long)n, base)) {}
  explicit String(long n, int base = 10) : v(num(n, base)) {}
  explicit String(unsigned long n, int base = 10) : v(num((long long)n, base)) {}
  explicit String(long long n, int base = 10) : v(num(n, base)) {}
  explicit String(unsigned long long n, int base = 10) : v(num((long long)n, base)) {}
  explicit String(double d, int p = 2) { char b[40]; snprintf(b, sizeof b, "%.*f", p, d); v = b; }
  unsigned length() const { return v.size(); }
  bool isEmpty() const { return v.empty(); }
  const char* c_str() const { return v.c_str(); }
  char* begin() { return &v[0]; } char* end() { return &v[0] + v.size(); }
  const char* begin() const { return v.data(); } const char* end() const { return v.data() + v.size(); }
  char operator[](unsigned i) const { return i < v.size() ? v[i] : 0; }
  char& operator[](unsigned i) { return v[i]; }
  char charAt(unsigned i) const { return (*this)[i]; }
  void setCharAt(unsigned i, char c) { if (i < v.size()) v[i] = c; }
  bool startsWith(const String& p, unsigned o = 0) const { return v.compare(o, p.v.size(), p.v) == 0; }
  bool endsWith(const String& p) const { return v.size() >= p.v.size() && v.compare(v.size() - p.v.size(), p.v.size(), p.v) == 0; }
  int indexOf(char c, unsigned o = 0) const { auto n = v.find(c, o); return n == v.npos ? -1 : (int)n; }
  int indexOf(const String& s, unsigned o = 0) const { auto n = v.find(s.v, o); return n == v.npos ? -1 : (int)n; }
  int lastIndexOf(char c) const { auto n = v.rfind(c); return n == v.npos ? -1 : (int)n; }
  int lastIndexOf(const String& s) const { auto n = v.rfind(s.v); return n == v.npos ? -1 : (int)n; }
  int lastIndexOf(char c, unsigned from) const { auto n = v.rfind(c, from); return n == v.npos ? -1 : (int)n; }
  String substring(unsigned a) const { return a >= v.size() ? String() : String(v.substr(a)); }
  String substring(unsigned a, unsigned b) const { if (a > b) std::swap(a, b); return a >= v.size() ? String() : String(v.substr(a, b - a)); }
  void replace(const String& a, const String& b) { if (a.v.empty()) return; for (size_t p = 0; (p = v.find(a.v, p)) != v.npos; p += b.v.size()) v.replace(p, a.v.size(), b.v); }
  void remove(unsigned i, unsigned n = ~0u) { if (i < v.size()) v.erase(i, n); }
  void trim() { auto a = v.find_first_not_of(" \t\r\n"); if (a == v.npos) { v.clear(); return; } v = v.substr(a, v.find_last_not_of(" \t\r\n") - a + 1); }
  void toLowerCase() { for (auto& c : v) c = tolower(c); } void toUpperCase() { for (auto& c : v) c = toupper(c); }
  long toInt() const { return atol(v.c_str()); } double toFloat() const { return atof(v.c_str()); }
  bool reserve(unsigned n) { v.reserve(n); return true; } void clear() { v.clear(); }
  bool concat(const char* s, unsigned n) { v.append(s, n); return true; } bool concat(const char* s) { v += s; return true; } bool concat(char c) { v += c; return true; } bool concat(const String& s) { v += s.v; return true; }
  bool equalsIgnoreCase(const String& o) const { return strcasecmp(v.c_str(), o.v.c_str()) == 0; } bool equals(const String& o) const { return v == o.v; }
  String& operator+=(const String& s) { v += s.v; return *this; } String& operator+=(const char* s) { v += s; return *this; } String& operator+=(char c) { v += c; return *this; }
  String& operator+=(int n) { v += std::to_string(n); return *this; }
  bool operator==(const String& o) const { return v == o.v; } bool operator!=(const String& o) const { return v != o.v; } bool operator==(const char* o) const { return v == o; } bool operator!=(const char* o) const { return v != o; }
  bool operator<(const String& o) const { return v < o.v; }
  friend String operator+(const String& a, const String& b) { return String(a.v + b.v); }
  explicit operator bool() const { return true; }
  std::string v;
 private:
  static std::string num(long long n, int base) { if (base == 10) return std::to_string(n); char b[70]; int i = 69; b[i] = 0; bool neg = n < 0; unsigned long long u = neg ? -n : n; do { b[--i] = "0123456789abcdefghijklmnopqrstuvwxyz"[u % base]; u /= base; } while (u); if (neg) b[--i] = '-'; return b + i; }
};
using StringSumHelper = String;

class Print {
 public:
  virtual ~Print() = default;
  virtual size_t write(uint8_t) = 0;
  virtual size_t write(const uint8_t* b, size_t n) { size_t k = 0; while (n--) k += write(*b++); return k; }
  size_t write(const char* s) { return write((const uint8_t*)s, strlen(s)); }
  size_t print(const String& s) { return write((const uint8_t*)s.c_str(), s.length()); } size_t print(const char* s) { return write(s); } size_t print(char c) { return write((uint8_t)c); }
  size_t print(int n) { return print(String(n)); } size_t print(unsigned n) { return print(String(n)); } size_t print(unsigned long n) { return print(String(n)); } size_t print(long n) { return print(String(n)); }
  template <class T> size_t println(T t) { return print(t) + write((uint8_t)'\n'); } size_t println() { return write((uint8_t)'\n'); }
  size_t printf(const char* f, ...) __attribute__((format(printf, 2, 3)));
  virtual void flush() {}
};
class Printable { public: virtual ~Printable() = default; virtual size_t printTo(Print&) const = 0; };
class Stream : public Print {
 public:
  virtual int available() = 0; virtual int read() = 0; virtual int peek() = 0; void setTimeout(uint32_t) {}
  virtual size_t readBytes(char* b, size_t n) { size_t k = 0; while (k < n) { int c = read(); if (c < 0) break; b[k++] = c; } return k; }
  size_t readBytes(uint8_t* b, size_t n) { return readBytes((char*)b, n); }
  String readStringUntil(char t) { std::string s; for (int c; (c = read()) >= 0 && c != t;) s += (char)c; return s; }
  String readString() { std::string s; for (int c; (c = read()) >= 0;) s += (char)c; return s; }
};
struct SerialT : Print { void begin(unsigned long) {} size_t write(uint8_t c) override; explicit operator bool() const { return true; } using Print::write; int available() { return 0; } int read() { return -1; } };
extern SerialT Serial;
struct EspT { [[noreturn]] void restart(); uint32_t getFreeHeap(); uint32_t getMinFreeHeap(); uint32_t getFreePsram() { return 6000000; } uint32_t getChipRevision() { return 0; } }; extern EspT ESP;

// ---- shared with the harness
namespace twin {
struct Reply { int status = -1; std::map<std::string, std::string> headers; std::string body; uint32_t latency = 0; long size = -2; };
Reply http(const std::string& method, const std::string& url, const std::map<std::string, std::string>& h, const std::string& body, uint32_t timeout);
bool wifiUp();
extern std::string dir;       // this frame's flash
extern uint64_t now_us;
void event(const std::string& json);
}

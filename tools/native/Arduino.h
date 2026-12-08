#pragma once
// Minimal Arduino value/Print adapter for compiling the real renderer on a PC.
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <string>

#define PROGMEM
#define radians(degrees) ((degrees) * 0.017453292519943295)
template<typename T> T constrain(T x, T low, T high) { return std::clamp(x, low, high); }
using std::min;
using std::max;
using boolean = bool;
struct __FlashStringHelper;

class String {
public:
  String() = default;
  String(const char* input) : value(input ? input : "") {}
  String(char ch) : value(1, ch) {}
  explicit String(std::string input) : value(std::move(input)) {}
  unsigned int length() const { return value.size(); }
  const char* c_str() const { return value.c_str(); }
  char operator[](unsigned int i) const { return value[i]; }
  bool startsWith(const char* prefix) const { return value.rfind(prefix, 0) == 0; }
  int indexOf(char ch, unsigned int start = 0) const { return static_cast<int>(value.find(ch, start)); }
  String substring(unsigned int start) const { return substring(start, value.size()); }
  String substring(unsigned int start, unsigned int end) const {
    return String(value.substr(start, end - start));
  }
  void reserve(unsigned int count) { value.reserve(count); }
  void remove(unsigned int start) { value.erase(start); }
  void trim() {
    const auto first = value.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) { value.clear(); return; }
    value = value.substr(first, value.find_last_not_of(" \t\r\n") - first + 1);
  }
  String& operator+=(const String& suffix) { value += suffix.value; return *this; }
  friend String operator+(String lhs, const String& rhs) { return lhs += rhs; }
private:
  std::string value;
};

inline void* ps_malloc(size_t size) { return malloc(size); }
inline void yield() {}

inline struct {
  void println(const char* line) const { std::fprintf(stderr, "%s\n", line); }
} Serial;

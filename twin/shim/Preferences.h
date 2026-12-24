#pragma once
#include "twin.h"
// NVS commits each value atomically, so every put is written through at once.
class Preferences { public: bool begin(const char* ns, bool ro = false); void end() { m = nullptr; } bool isKey(const char* k); bool remove(const char* k); bool clear();
  size_t putString(const char* k, const String& v) { return put(k, v.v) ? v.length() : 0; } String getString(const char* k, const String& d = "") { std::string s; return get(k, s) ? String(s) : d; }
#define N(name, T) size_t put##name(const char* k, T v) { return put(k, std::string((char*)&v, sizeof v)) ? sizeof v : 0; } T get##name(const char* k, T d = 0) { std::string s; if (get(k, s) && s.size() == sizeof d) memcpy(&d, s.data(), sizeof d); return d; }
  N(Bool, bool) N(UChar, uint8_t) N(UShort, uint16_t) N(Short, int16_t) N(UInt, uint32_t) N(Int, int32_t) N(ULong, uint32_t) N(ULong64, uint64_t)
#undef N
  size_t putBytes(const char* k, const void* b, size_t n) { return put(k, std::string((const char*)b, n)) ? n : 0; } size_t getBytesLength(const char* k) { std::string s; return get(k, s) ? s.size() : 0; } size_t getBytes(const char* k, void* b, size_t n) { std::string s; if (!get(k, s) || s.size() > n) return 0; memcpy(b, s.data(), s.size()); return s.size(); }
 private: bool put(const char*, const std::string&); bool get(const char*, std::string&); std::string* m = nullptr; std::string ns; bool ro = false; };

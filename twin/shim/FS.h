#pragma once
#include "twin.h"
// Files live in <flash>/fs. Like LittleFS, a write becomes visible only when the
// file is closed or flushed, so killing the twin loses exactly what a power cut would.
namespace fs {
class File : public Stream {
 public:
  File() = default; File(std::string path, std::string name, bool write, bool append);
  explicit operator bool() const { return ok_; }
  int available() override { return d ? (int)(d->data.size() - pos) : 0; } int read() override { return d && pos < d->data.size() ? (uint8_t)d->data[pos++] : -1; } int peek() override { return d && pos < d->data.size() ? (uint8_t)d->data[pos] : -1; }
  size_t read(uint8_t* b, size_t n) { if (!d) return 0; n = std::min(n, d->data.size() - pos); memcpy(b, d->data.data() + pos, n); pos += n; return n; }
  size_t readBytes(char* b, size_t n) override { return read((uint8_t*)b, n); } using Stream::readBytes;
  size_t write(uint8_t c) override { return write(&c, 1); } size_t write(const uint8_t* b, size_t n) override; using Print::write;
  bool seek(uint32_t p) { if (!d || p > d->data.size()) return false; pos = p; return true; } size_t position() const { return pos; } size_t size() const { return d ? d->data.size() : 0; }
  void flush() override; void close(); const char* name() const { return d ? d->name.c_str() : ""; } const char* path() const { return d ? d->vpath.c_str() : ""; }
  bool isDirectory() const { return d && d->isDir; } File openNextFile();
  struct Data { std::string path, vpath, name, data; bool w = false, dirty = false, isDir = false; std::vector<std::string> kids; size_t next = 0; };
  std::shared_ptr<Data> d; size_t pos = 0; bool ok_ = false;
};
class FS { public:
  File open(const String& p, const char* mode = "r", bool create = false); bool exists(const String& p); bool remove(const String& p); bool rename(const String& a, const String& b); bool mkdir(const String& p); bool rmdir(const String& p);
};
}
using fs::File; using fs::FS;

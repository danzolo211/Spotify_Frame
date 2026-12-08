#pragma once

#include <stddef.h>
#include <stdint.h>
#include <string.h>

namespace graceframe::ota {

constexpr char ManifestHeader[] = "graceframe-s3-16m-ota-v1\n";
constexpr size_t ManifestLimit = 256;
constexpr size_t SignatureLimit = 144;
constexpr uint32_t MinImage = 4096;
constexpr uint32_t SlotSize = 0x300000;

struct Partition {
  const char* label;
  uint8_t type;
  uint8_t subtype;
  uint32_t offset;
  uint32_t size;
};

constexpr Partition Layout[] = {
  {"nvs",      1, 0x02, 0x009000, 0x005000},
  {"otadata",  1, 0x00, 0x00e000, 0x002000},
  {"app0",     0, 0x10, 0x010000, SlotSize},
  {"app1",     0, 0x11, 0x310000, SlotSize},
  {"ffat",     1, 0x81, 0x610000, 0x9e0000},
  {"coredump", 1, 0x03, 0xff0000, 0x010000},
};

struct Manifest {
  uint32_t sequence = 0;
  uint32_t size = 0;
  uint8_t sha256[32] = {};
};

// Adapted from StillOtaCore.h. Only one representation of each signed value is legal.
inline bool parseNumber(const char*& cursor, const char* end, uint32_t& value) {
  if (cursor == end || *cursor < '1' || *cursor > '9') return false;
  uint32_t number = 0;
  while (cursor != end && *cursor >= '0' && *cursor <= '9') {
    const unsigned digit = *cursor++ - '0';
    if (number > (UINT32_MAX - digit) / 10) return false;
    number = number * 10 + digit;
  }
  if (cursor == end || *cursor++ != '\n') return false;
  value = number;
  return true;
}

inline int hexDigit(char digit) {
  if (digit >= '0' && digit <= '9') return digit - '0';
  if (digit >= 'a' && digit <= 'f') return digit - 'a' + 10;
  return -1;
}

inline bool parseManifest(const char* body, size_t length, Manifest& out) {
  constexpr size_t header = sizeof(ManifestHeader) - 1;
  if (!body || length < header + 69 || length > ManifestLimit ||
      memcmp(body, ManifestHeader, header) != 0) return false;

  const char* cursor = body + header;
  const char* end = body + length;
  Manifest parsed;
  if (!parseNumber(cursor, end, parsed.sequence) ||
      !parseNumber(cursor, end, parsed.size) ||
      parsed.size < MinImage || parsed.size > SlotSize ||
      end - cursor != 65 || cursor[64] != '\n') return false;

  for (size_t i = 0; i < sizeof(parsed.sha256); ++i) {
    const int high = hexDigit(cursor[2 * i]);
    const int low = hexDigit(cursor[2 * i + 1]);
    if (high < 0 || low < 0) return false;
    parsed.sha256[i] = static_cast<uint8_t>(16 * high + low);
  }
  out = parsed;
  return true;
}

struct Journal {
  uint32_t pending = 0;
  uint32_t rejectedThrough = 0;
};

enum class ReleaseDecision { Current, Rejected, Install };

inline ReleaseDecision decideRelease(uint32_t sequence, uint32_t running, Journal journal) {
  if (sequence <= running) return ReleaseDecision::Current;
  if (sequence <= journal.rejectedThrough) return ReleaseDecision::Rejected;
  return ReleaseDecision::Install;
}

inline Journal recordRollback(Journal journal, uint32_t sequence) {
  if (sequence > journal.rejectedThrough) journal.rejectedThrough = sequence;
  journal.pending = 0;
  return journal;
}

}  // namespace graceframe::ota

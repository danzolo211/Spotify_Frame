#pragma once
// Moments: everything he has sent, kept on the frame.
//
// Each one is a file, /gf/i/<id>.m, exactly as it arrived (a little JSON, then a
// reel). A single table, /gf/table, holds their state. It is rewritten whole
// and renamed into place, so a power cut leaves either the old one or the new
// one; if it is ever unreadable it is rebuilt from the files.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <vector>
#include "reel.h"

enum : uint8_t { M_HEART = 1, M_NIGHT = 2, M_SEEN = 4, M_GREY = 8, M_LEFT = 16 };

struct Moment {
  char id[12];          // 11 characters of base64url: eight random bytes
  char kind[12];
  uint32_t made;        // when he sent it
  uint32_t show;        // not before (0 = as soon as it arrives)
  uint32_t shown;       // when it first reached the glass (0 = not yet)
  uint32_t until;       // stays up until (0 = already put away)
  uint16_t hold;        // minutes
  uint8_t flags;
  uint8_t plays;
  char text[80];        // the start of his words, for lists
};

constexpr int MOMENTS_MAX = 600;

bool momentsBegin();
int momentsCount();
Moment* momentAt(int i);                 // oldest first
Moment* momentById(const char* id);
bool momentIdOk(const char* id);
// Store an arrival. nullptr on success, otherwise why not. Never replaces one.
const char* momentsAdd(const uint8_t* item, size_t n, bool& isNew);
bool momentsRemove(const char* id);
bool momentsSave();                      // after changing a Moment
bool momentsLoadFile(const char* id, std::vector<uint8_t>& item);
const char* momentsOpenReel(const char* id, Reel& reel);
// The first to show next at this time, or nullptr. now = 0 when the clock is unset.
Moment* momentsDue(uint32_t now, bool night);
size_t momentsBytes();

#pragma once
// The stage: decides when a moment goes up, plays it, and answers the phones.
#include <Arduino.h>
#include <ArduinoJson.h>

struct StageFlags {
  // Display behaviour that has to be seen on the real panel first. Both start
  // off, are switched on by commissioning, and can be switched off at any time;
  // a story then simply appears as its last picture.
  bool motion = false;      // turn pages with partial refreshes
  bool grey = false;        // four-tone photographs
  // The frame's own habits.
  bool night = true;        // a drawn goodnight and good morning at quiet hours
  bool memories = true;     // now and then, something she hearted comes back
  bool visits = false;      // a sparrow drops in, once a day
  uint8_t touchPin = 0;     // a copper pad on GPIO 1-9; 0 = none
};
extern StageFlags stageFlags;
bool stageSaveFlags();

void stageBegin();
// Once per loop. True while a story is playing: leave the panel alone.
bool stageTick(bool musicOn);

// Draw the moment that app.note names (after a reboot, or when the music ends).
void stageShowNote();
// The note on the glass is being put away.
void stagePutAway();
// Goodnight / good morning. False when switched off.
bool stageNight();
bool stageMorning();

// "motion", "grey", "chart", "visit", "night", "morning": for commissioning.
bool stageTry(const String& what);
bool stageReplay(const char* id);        // nullptr = the latest
void stagePair(bool his);
void stageReport(JsonDocument& d);

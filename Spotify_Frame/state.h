#pragma once
#include <Arduino.h>

enum Mode : uint8_t { MODE_BOOT, MODE_SPOTIFY, MODE_VERSE, MODE_NOTE, MODE_SPECIAL,
                      MODE_SCENE,   // a drawing of the frame's own: goodnight, good morning, a visit
                      MODE_PAIR };  // the pairing code is on the glass

struct Settings {
  uint16_t verseMin;
  uint16_t idleMin;
  bool spotifyOn;
  uint16_t progressS;
  int16_t lyricLeadMs;
  uint8_t quietStart, quietEnd;
  bool lyricsOn;
  String herName;
  void load();
  void save();
};

struct NoteState {
  bool active = false;
  String text, from, id;
  uint32_t until = 0;      // millis deadline; 0 = until dismissed
  bool moment = false;     // id names a stored moment, drawn by stage.cpp
  uint32_t since = 0;      // millis when it went up
};

// Actions requested by the web app; executed on the main loop.
struct Pending {
  int showVerseId = -2;    // -2 none, -1 random, >=0 specific
  String verseCat;
  int showBgId = -1;       // pin a background for the current verse
  bool forceRefresh = false;
  bool newNote = false;
  NoteState note;
  bool clearNote = false;
};

struct AppState {
  Mode mode = MODE_BOOT;
  int verseId = -1;
  int bgId = -1;
  uint32_t verseShownAt = 0;
  uint32_t lastMusicActive = 0;
  NoteState note;
  Pending pending;
  bool quiet = false;
  bool specialShownToday = false;
  // last known track (for the app's Now screen)
  String trackTitle, trackArtist, trackAlbum, trackId;
  String trackDeviceName, trackDeviceType;
  bool trackDeviceActive = false;
  bool trackShuffle = false;
  int trackDeviceVolume = -1;
  bool trackPlaying = false;
  long trackProgress = 0, trackDuration = 1;
};

extern AppState app;
extern Settings settings;

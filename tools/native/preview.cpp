// Host entry point. render.cpp, note_render.cpp, and GFXcanvas1 do the drawing.
#include "bgs.h"
#include "epaper.h"
#include "render.h"
#ifndef GRACEFRAME_BASELINE
#include "note_render.h"
#else
static int renderVerseTypeSize(const String& text, const String& ref, int w, int h) {
  return renderVerseFits(text, ref, w, h) ? 1 : 0;
}
#endif
#include "state.h"
#include "spotify.h"
#include "util.h"

#include <string>
#include <vector>


GFXcanvas1 canvas(SCREEN_W, SCREEN_H);
AppState app;
Settings settings;
static std::vector<BgInfo> scenes;
static std::string assetDir;

int bgsCount() { return scenes.size(); }
const BgInfo& bgsGet(int i) { return scenes.at(i); }
int bgsNoteFrame() { return 0; }
int bgsCelebration() { return 1; }

bool bgsLoad(int id, uint8_t* output) {
  char name[20];
  std::snprintf(name, sizeof name, "/%03d.bin", id);
  FILE* file = fopen((assetDir + name).c_str(), "rb");
  if (!file) return false;
  size_t read = fread(output, 1, BG_BYTES, file);
  fclose(file);
  return read == BG_BYTES;
}

static void save(const std::string& directory, const std::string& label) {
  FILE* file = fopen((directory + "/" + label + ".bin").c_str(), "wb");
  if (!file) { fprintf(stderr, "Could not open %s\n", label.c_str()); exit(2); }
  size_t written = fwrite(canvas.getBuffer(), 1, BG_BYTES, file);
  int closed = fclose(file);
  if (written != BG_BYTES || closed) { fprintf(stderr, "Could not save %s\n", label.c_str()); exit(2); }
}

static bool readLine(FILE* input, std::string& text) {
  char buffer[4096];
  if (!fgets(buffer, sizeof buffer, input)) return false;
  text = buffer;
  if (!text.empty() && text.back() == '\n') text.pop_back();
  return true;
}

int main(int argc, char** argv) {
  if (argc != 4) return 2;
  assetDir = argv[1];
  const std::string directory = argv[2];
  FILE* input = fopen(argv[3], "rb");
  int sceneCount = 0;
  if (!input || fscanf(input, "%d", &sceneCount) != 1 || sceneCount < 2 || sceneCount > 64) return 2;
  for (int i = 0; i < sceneCount; ++i) {
    BgInfo bg{};
    int night, special;
    if (fscanf(input, "%hd %hd %hd %hd %d %d", &bg.zx, &bg.zy,
               &bg.zw, &bg.zh, &night, &special) != 6) return 2;
    bg.whiteInk = bg.night = night;
    bg.special = special;
    scenes.push_back(bg);
  }
  std::string label;
  readLine(input, label);
  renderInit();
  canvas.setTextWrap(false);

  int failures = 0;
  while (readLine(input, label)) {
    std::string ref, message;
    if (!readLine(input, ref) || !readLine(input, message)) return 2;
    // Notes and verse fixtures stay UTF-8 until the real drawing boundary.
    if (label.rfind("note-", 0) == 0) {
      for (auto& ch : message) if (ch == '\f') ch = '\n';
#ifdef GRACEFRAME_BASELINE
      renderNote(message.c_str(), ref.c_str());
      const bool rejected = false;
#else
      const bool rejected = renderNotePreview(canvas, message.c_str(), ref.c_str()) != nullptr;
#endif
      if (rejected != (label.rfind("note-reject-", 0) == 0)) {
        fprintf(stderr, "Unexpected note result: %s\n", label.c_str());
        ++failures;
      }
      if (!rejected) save(directory, label);
      continue;
    }
    if (label == "spotify" || label == "spotify-paused") {
      const auto fixture = directory + "/spotify-art.bin";
      uint8_t album[ART_PX * ART_PX / 8]{};
      FILE* file = fopen(fixture.c_str(), "rb");
      bool artValid = file && fread(album, 1, sizeof album, file) == sizeof album;
      if (file) fclose(file);
      app.trackTitle = "Morning Light";
      app.trackArtist = "The Meadow Sessions";
      app.trackAlbum = "Field Notes";
      app.trackPlaying = label == "spotify";
      settings.lyricsOn = app.trackPlaying;
      app.trackProgress = 68000;
      app.trackDuration = 229000;
      renderSetLyric("I hear the river waking", false);
      renderSpotify(album, artValid);
      save(directory, label);
      continue;
    }
    if (label == "special") {
      renderSpecial("Happy Birthday", "You are deeply loved.", "Emily");
      save(directory, label);
      continue;
    }

    Verse verse;
#ifdef GRACEFRAME_BASELINE
    verse.text = utf8ToLatin1(message.c_str());
    verse.ref = utf8ToLatin1(ref.c_str());
#else
    verse.text = message.c_str();
    verse.ref = ref.c_str();
#endif
    if (label.rfind("scene-", 0) == 0) {
      int scene = std::stoi(label.substr(6));
      if (!bgsLoad(scene, canvas.getBuffer())) return 2;
      save(directory, label + "-art");
      const auto& bg = bgsGet(scene);
      if (!renderVerseFits(verse.text, verse.ref, bg.zw - 12, bg.zh)) {
        fprintf(stderr, "Scene sample will not fit: %s\n", label.c_str());
        ++failures;
        continue;
      }
      renderVerse(verse, scene);
      save(directory, label);
      continue;
    }
    for (bool night : {false, true}) {
      int best = -1, size = 0;
      for (int i = 0; i < bgsCount(); ++i) {
        const auto& bg = bgsGet(i);
        if (bg.special || bg.night != night) continue;
        const int fit = renderVerseTypeSize(verse.text, verse.ref, bg.zw - 12, bg.zh);
        if (fit > size) { best = i; size = fit; }
      }
      if (best < 0) {
        fprintf(stderr, "No fitting %s scene for %s\n", night ? "night" : "day", ref.c_str());
        ++failures;
        continue;
      }
      renderVerse(verse, best);
      save(directory, label + (night ? "-night-" : "-day-") + std::to_string(best));
      printf("%s\t%s\t%s\t%d\t%d\n", label.c_str(), ref.c_str(), night ? "night" : "day", best, size);
    }
  }
  fclose(input);
  return failures ? 1 : 0;
}

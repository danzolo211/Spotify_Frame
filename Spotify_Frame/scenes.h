#pragma once
// Drawings the frame has of its own. Baked by tools/studio/bake.mjs; see scenes_data.h.
#include <stddef.h>
#include <stdint.h>

struct Scene { const uint8_t* data; uint32_t size; };

constexpr int NIGHTS_PER_SEASON = 4, VISITS = 6;
constexpr int MOON_PHASES = 30, MOON_BYTES = 12, MOON_ROWS = 88;

extern const Scene SCENE_HELLO;                          // the commissioning story
extern const Scene SCENE_CHART;                          // tones, lines and text, with a four-tone rest
extern const Scene SCENE_NIGHT[4][NIGHTS_PER_SEASON];    // winter, spring, summer, autumn
extern const Scene SCENE_MORNING[4];
extern const Scene SCENE_VISIT[VISITS];
extern const uint8_t SCENE_MOON[MOON_PHASES][MOON_BYTES * MOON_ROWS];   // 1 = paper, on the night sky
extern const uint8_t SCENE_MOON_X, SCENE_MOON_Y;         // in bytes, in rows

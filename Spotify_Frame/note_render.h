#pragma once
#include <Adafruit_GFX.h>

// Returns nullptr on success or a message safe to show in the composer.
const char* renderNotePreview(GFXcanvas1& target, const String& raw,
                              const String& sender, bool strict = true);

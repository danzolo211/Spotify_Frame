#pragma once
#include <Arduino.h>
// Draw a QR code on the canvas, centred at cx, no wider than `size`.
bool drawQr(const char* text, int cx, int top, int size);

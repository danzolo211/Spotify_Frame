#pragma once
#include "FS.h"
struct LittleFSFS : fs::FS { bool begin(bool = false, const char* = "", int = 10, const char* = ""); size_t totalBytes() { return 0x9E0000; } size_t usedBytes(); void end() {} }; extern LittleFSFS LittleFS;

#pragma once
#include "twin.h"
struct SPISettings { SPISettings(uint32_t = 0, int = 0, int = 0) {} };
struct SPIClass { void begin(int = -1, int = -1, int = -1, int = -1) {} void end() {} void beginTransaction(SPISettings) {} void endTransaction() {} uint8_t transfer(uint8_t b); void writeBytes(const uint8_t* p, uint32_t n) { while (n--) transfer(*p++); } };
extern SPIClass SPI;

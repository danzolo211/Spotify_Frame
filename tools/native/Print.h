#pragma once
#include "Arduino.h"

class Print {
public:
  virtual ~Print() = default;
  virtual size_t write(uint8_t byte) = 0;
  size_t print(const String& text) {
    size_t n = 0;
    for (unsigned int i = 0; i < text.length(); ++i) n += write(text[i]);
    return n;
  }
};

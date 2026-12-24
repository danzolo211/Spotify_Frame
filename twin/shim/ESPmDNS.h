#pragma once
#include "twin.h"
struct MDNST { bool begin(const char*) { return true; } void end() {} void addService(const char*, const char*, int) {} }; extern MDNST MDNS;

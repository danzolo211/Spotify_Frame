#pragma once
#include <WiFiClientSecure.h>

// Every secure connection checks who it is talking to, against the list of public
// authorities built into the ESP32 core.
#ifdef GF_TWIN
static const uint8_t caStart[1] = {}, caEnd[1] = {};
#else
extern const uint8_t caStart[] asm("_binary_x509_crt_bundle_start");
extern const uint8_t caEnd[] asm("_binary_x509_crt_bundle_end");
#endif

inline void trustPublic(WiFiClientSecure& client) { client.setCACertBundle(caStart, caEnd - caStart); }

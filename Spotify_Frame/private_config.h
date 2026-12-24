#pragma once
#include <Arduino.h>

#if __has_include("ota_generated.h")
#include "ota_generated.h"
#endif
#if GRACEFRAME_BLANKS
// The shipped build. See blanks.h.
#include "blanks.h"
#define WIFI_SSID blanks.wifiSsid
#define WIFI_PASS blanks.wifiPass
#define SP_CLIENT_ID blanks.spId
#define SP_CLIENT_SECRET blanks.spSecret
#define SP_REFRESH_TOKEN blanks.spRefresh
#elif __has_include("secrets.h")
#include "secrets.h"
#endif

#ifndef WIFI_SSID
#define WIFI_SSID ""
#endif
#ifndef WIFI_PASS
#define WIFI_PASS ""
#endif
#ifndef SP_CLIENT_ID
#define SP_CLIENT_ID ""
#endif
#ifndef SP_CLIENT_SECRET
#define SP_CLIENT_SECRET ""
#endif
#ifndef SP_REFRESH_TOKEN
#define SP_REFRESH_TOKEN ""
#endif

// USB migration imports firmware-only fallbacks. Public OTA builds read the
// same defaults from their own NVS namespace and contain no private seed.
bool persistPrivateConfig();

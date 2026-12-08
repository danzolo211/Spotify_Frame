#pragma once
#include <Arduino.h>

#if __has_include("secrets.h")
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
#ifndef NOTES_TOPIC
#define NOTES_TOPIC ""
#endif

// USB migration imports firmware-only fallbacks. Public OTA builds read the
// same defaults from their own NVS namespace and contain no private seed.
bool persistPrivateConfig();

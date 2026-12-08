#include "private_config.h"
#include <Preferences.h>

bool persistPrivateConfig() {
  struct Seed { const char* key; const char* value; };
  static constexpr Seed seeds[] = {
    {"wifi_ssid", WIFI_SSID}, {"wifi_pass", WIFI_PASS},
    {"sp_id", SP_CLIENT_ID}, {"sp_secret", SP_CLIENT_SECRET},
    {"sp_refresh", SP_REFRESH_TOKEN}, {"note_topic", NOTES_TOPIC},
  };

  bool any = false;
  for (const Seed& seed : seeds) any |= seed.value[0] != '\0';
  if (!any) return true;
  Preferences config;
  if (!config.begin("gf_fallback", false)) return false;
  bool ok = true;
  for (const Seed& seed : seeds) {
    if (!seed.value[0] || config.isKey(seed.key)) continue;
    if (!config.putString(seed.key, seed.value) || config.getString(seed.key) != seed.value)
      ok = false;
  }
  config.end();
  return ok;
}

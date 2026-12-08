#include "ota.h"

#include <string.h>

#if __has_include("ota_generated.h")
#define GRACEFRAME_OTA_DEFINE_ASSETS
#include "ota_generated.h"
#endif

bool otaAssetsBundled() {
#ifdef GRACEFRAME_OTA_ASSETS
  return true;
#else
  return false;
#endif
}

bool otaAsset(const char* path, OtaAsset& out) {
  out = {};
#ifdef GRACEFRAME_OTA_ASSETS
  if (!path) return false;
  for (const auto& asset : graceframe::ota::builtAssets) {
    if (strcmp(path, asset.path) == 0) {
      out = {asset.data, asset.size, asset.contentType};
      return true;
    }
  }
#else
  (void)path;
#endif
  return false;
}

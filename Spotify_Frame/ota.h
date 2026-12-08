#pragma once

#include <stddef.h>
#include <stdint.h>

enum class OtaPhase : uint8_t {
  Disabled, Idle, Checking, Downloading, Staged, UpToDate,
  Cancelled, Failed, Restarting, Trial
};

struct OtaStatus {
  OtaPhase phase = OtaPhase::Disabled;
  uint8_t percent = 0;
  uint32_t runningSequence = 0;
  uint32_t releaseSequence = 0;
  char message[112] = "Wireless updates are unavailable.";
};

// Call once early in setup, before initializing peripherals or networking.
void otaBootCheck();
OtaStatus otaStatus();
const char* otaVersion();
bool otaConfigured();
bool otaStart();
bool otaCancel();
bool otaActivate();
bool otaTrial();
// Call only when the application has observed its required health checks.
bool otaAcceptTrial();
bool otaRejectTrial();

struct OtaAsset {
  const uint8_t* data = nullptr;
  size_t size = 0;
  const char* contentType = nullptr;
};

bool otaAssetsBundled();
bool otaAsset(const char* path, OtaAsset& out);
using OtaWebAsset = OtaAsset;
inline bool otaWebAsset(const char* path, OtaWebAsset& out) {
  return otaAsset(path, out);
}

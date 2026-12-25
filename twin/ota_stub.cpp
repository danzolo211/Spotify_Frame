// The twin has one slot. ota_core.h and the release tools have their own tests.
#include "ota.h"
void otaBootCheck() {} OtaStatus otaStatus() { return {}; } const char* otaVersion() { return "twin"; } bool otaConfigured() { return false; } bool otaStart() { return false; } bool otaCancel() { return false; } bool otaActivate() { return false; } bool otaTrial() { return false; } bool otaTrialNeedsMusic() { return true; } bool otaAcceptTrial() { return false; } bool otaRejectTrial() { return false; }

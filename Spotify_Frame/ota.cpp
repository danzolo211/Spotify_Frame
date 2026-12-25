#include "ota.h"
#include "ota_core.h"
#include "private_config.h"

#include <Arduino.h>
#include <WiFi.h>
#include <atomic>
#include <esp_crt_bundle.h>
#include <esp_flash.h>
#include <esp_http_client.h>
#include <esp_ota_ops.h>
#include <esp_system.h>
#include <mbedtls/ecp.h>
#include <mbedtls/pk.h>
#include <mbedtls/sha256.h>
#include <nvs.h>
#include <sdkconfig.h>

#if __has_include("ota_generated.h")
#include "ota_generated.h"
#else
#define GRACEFRAME_OTA_VERSION "2.0.0-dev"
#define GRACEFRAME_OTA_BASE ""
#define GRACEFRAME_OTA_CA ""
#define GRACEFRAME_OTA_PUBLIC_KEY ""
#define GRACEFRAME_OTA_SEQUENCE 0u
#define GRACEFRAME_OTA_BOOTLOADER_VERIFIED 0
#define GRACEFRAME_OTA_BOOTLOADER_SHA256 ""
#define GRACEFRAME_OTA_BUILD_MARKER "GRACEFRAME-OTA-UNCONFIGURED"
#endif

#if GRACEFRAME_OTA_PUBLIC_BUILD
static_assert(!*WIFI_SSID && !*WIFI_PASS && !*SP_CLIENT_ID && !*SP_CLIENT_SECRET &&
              !*SP_REFRESH_TOKEN,
              "Use a credential-free sketch directory for published OTA firmware.");
#endif

const char* otaVersion() { return GRACEFRAME_OTA_VERSION; }

extern bool musicLinked();

// The Arduino core otherwise confirms its pending image during initArduino().
extern "C" bool verifyRollbackLater() { return true; }

namespace {
using namespace graceframe::ota;

constexpr uint32_t TrialMinimumMs = 15000;
constexpr uint32_t TrialTimeoutMs = 120000;
constexpr uint32_t DownloadTimeoutMs = 180000;
constexpr size_t BootloaderBytes = 0x8000;
constexpr char JournalNamespace[] = "gf_ota";
constexpr char JournalKey[] = "trial_v1";
constexpr char MusicKey[] = "music";

#if GRACEFRAME_BLANKS
const char* const buildMarker = blanks.marker;
#else
[[gnu::used]] const char buildMarker[] = GRACEFRAME_OTA_BUILD_MARKER;
#endif
portMUX_TYPE lock = portMUX_INITIALIZER_UNLOCKED;
OtaStatus status;
const esp_partition_t* stagedPartition = nullptr;
std::atomic<bool> configured{false};
std::atomic<bool> cancelRequested{false};
uint32_t trialStart = 0;
bool trialFinishing = false;

void setStatusLocked(OtaPhase phase, const char* message, uint8_t percent = 0,
                     uint32_t release = 0) {
  status.phase = phase;
  status.percent = percent;
  status.runningSequence = GRACEFRAME_OTA_SEQUENCE;
  status.releaseSequence = release;
  strlcpy(status.message, message, sizeof status.message);
}

void publish(OtaPhase phase, const char* message, uint8_t percent = 0,
             uint32_t release = 0) {
  portENTER_CRITICAL(&lock);
  setStatusLocked(phase, message, percent, release);
  portEXIT_CRITICAL(&lock);
}

bool provisionedFlash() {
  uint32_t size = 0;
  if (esp_flash_get_size(nullptr, &size) != ESP_OK || size != 0x1000000) return false;
  uint8_t sector[0x1000];
  uint8_t digest[32];
  static const uint8_t expected[] = { 0x0b, 0xcf, 0x17, 0x87, 0xe4, 0x6f, 0x4b, 0xf1, 0xce, 0x9a, 0xd2, 0x8b, 0xd2, 0x2c, 0x22, 0x57, 0xe7, 0x15, 0x98, 0x7e, 0x91, 0x3a, 0xdd, 0x50, 0x08, 0xc0, 0x26, 0x5d, 0x3f, 0xeb, 0x2f, 0xcd };
  return esp_flash_read(nullptr, sector, 0x8000, sizeof sector) == ESP_OK &&
         mbedtls_sha256(sector, sizeof sector, digest, 0) == 0 &&
         memcmp(digest, expected, sizeof digest) == 0;
}

bool matchingLayout() {
  size_t matched = 0;
  esp_partition_iterator_t iter =
      esp_partition_find(ESP_PARTITION_TYPE_ANY, ESP_PARTITION_SUBTYPE_ANY, nullptr);
  for (; iter; iter = esp_partition_next(iter)) {
    const auto* actual = esp_partition_get(iter);
    bool found = false;
    for (const auto& expected : Layout) {
      if (strcmp(expected.label, actual->label) == 0 &&
          expected.type == actual->type && expected.subtype == actual->subtype &&
          expected.offset == actual->address && expected.size == actual->size &&
          !actual->encrypted && !actual->readonly) {
        found = true;
        break;
      }
    }
    if (!found) {
      esp_partition_iterator_release(iter);
      return false;
    }
    ++matched;
  }
  return matched == sizeof Layout / sizeof Layout[0];
}

bool runningState(esp_ota_img_states_t& state) {
  const auto* running = esp_ota_get_running_partition();
  return running && esp_ota_get_state_partition(running, &state) == ESP_OK;
}

const esp_partition_t* updateTarget() {
  const auto* running = esp_ota_get_running_partition();
  const auto* selected = esp_ota_get_boot_partition();
  const auto* target = esp_ota_get_next_update_partition(nullptr);
  esp_ota_img_states_t state;
  // A recoverable seed has an existing OTA selection (Arduino seeds UNDEFINED).
  if (!running || !selected || !target || running->address != selected->address ||
      !runningState(state) || (state != ESP_OTA_IMG_VALID && state != ESP_OTA_IMG_UNDEFINED)) {
    return nullptr;
  }
  const auto& a = Layout[2];
  const auto& b = Layout[3];
  const bool pair = (running->address == a.offset && target->address == b.offset) ||
                    (running->address == b.offset && target->address == a.offset);
  return pair && running->size == SlotSize && target->size == SlotSize ? target : nullptr;
}

bool verifiedBootloader() {
#if CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE && GRACEFRAME_OTA_BOOTLOADER_VERIFIED
  const char* expected = GRACEFRAME_OTA_BOOTLOADER_SHA256;
  if (strlen(expected) != 64) return false;
  uint8_t buffer[512];
  uint8_t digest[32];
  mbedtls_sha256_context sha;
  mbedtls_sha256_init(&sha);
  bool ok = mbedtls_sha256_starts(&sha, 0) == 0;
  for (size_t offset = 0; ok && offset < BootloaderBytes; offset += sizeof buffer) {
    ok = esp_flash_read(nullptr, buffer, offset, sizeof buffer) == ESP_OK &&
         mbedtls_sha256_update(&sha, buffer, sizeof buffer) == 0;
  }
  ok = ok && mbedtls_sha256_finish(&sha, digest) == 0;
  mbedtls_sha256_free(&sha);
  for (size_t i = 0; ok && i < sizeof digest; ++i) {
    const int high = hexDigit(expected[2 * i]);
    const int low = hexDigit(expected[2 * i + 1]);
    ok = high >= 0 && low >= 0 && digest[i] == (high << 4 | low);
  }
  return ok;
#else
  return false;
#endif
}

bool readJournal(Journal& journal) {
  nvs_handle_t nvs;
  const esp_err_t opened = nvs_open(JournalNamespace, NVS_READONLY, &nvs);
  if (opened == ESP_ERR_NVS_NOT_FOUND) return true;
  if (opened != ESP_OK) return false;
  size_t size = sizeof journal;
  const esp_err_t result = nvs_get_blob(nvs, JournalKey, &journal, &size);
  nvs_close(nvs);
  return result == ESP_ERR_NVS_NOT_FOUND || (result == ESP_OK && size == sizeof journal);
}

bool saveJournal(const Journal& journal, int music = -1) {
  nvs_handle_t nvs;
  if (nvs_open(JournalNamespace, NVS_READWRITE, &nvs) != ESP_OK) return false;
  const bool ok = (music < 0 || nvs_set_u8(nvs, MusicKey, music) == ESP_OK) &&
                  nvs_set_blob(nvs, JournalKey, &journal, sizeof journal) == ESP_OK &&
                  nvs_commit(nvs) == ESP_OK;
  nvs_close(nvs);
  return ok;
}

class Response {
 public:
  ~Response() {
    if (client_) esp_http_client_cleanup(client_);
  }

  bool open(const char* filename, size_t limit) {
    char url[384];
    const int n = snprintf(url, sizeof url, "%s%s", GRACEFRAME_OTA_BASE, filename);
    if (n < 0 || static_cast<size_t>(n) >= sizeof url) return false;
    esp_http_client_config_t config = {};
    config.url = url;
    // Any public authority will do. What makes an update genuine is its
    // signature, and a frame that hangs on a wall for years must outlive its
    // host's choice of certificate. A bench can still insist on its own.
    if (*GRACEFRAME_OTA_CA) config.cert_pem = GRACEFRAME_OTA_CA;
    else config.crt_bundle_attach = esp_crt_bundle_attach;
    config.transport_type = HTTP_TRANSPORT_OVER_SSL;
    config.disable_auto_redirect = true;
    config.timeout_ms = 8000;
    client_ = esp_http_client_init(&config);
    if (!client_ || esp_http_client_open(client_, 0) != ESP_OK) return false;
    const int64_t length = esp_http_client_fetch_headers(client_);
    if (length <= 0 || static_cast<uint64_t>(length) > limit ||
        esp_http_client_is_chunked_response(client_) ||
        esp_http_client_get_status_code(client_) != 200) return false;
    size_ = static_cast<size_t>(length);
    return true;
  }

  int read(void* out, size_t capacity) {
    return esp_http_client_read(client_, static_cast<char*>(out), capacity);
  }

  bool complete() const { return esp_http_client_is_complete_data_received(client_); }
  size_t size() const { return size_; }

 private:
  esp_http_client_handle_t client_ = nullptr;
  size_t size_ = 0;
};

bool fetchSmall(const char* name, void* out, size_t limit, size_t& size) {
  Response response;
  if (!response.open(name, limit)) return false;
  size = response.size();
  size_t received = 0;
  const uint32_t started = millis();
  while (received < size && !cancelRequested && millis() - started < 20000) {
    const int count = response.read(static_cast<uint8_t*>(out) + received, size - received);
    if (count <= 0) return false;
    received += count;
  }
  return received == size && response.complete();
}

bool verifySignature(const char* manifest, size_t size, const uint8_t* signature,
                     size_t signatureSize) {
  uint8_t digest[32];
  if (mbedtls_sha256(reinterpret_cast<const uint8_t*>(manifest), size, digest, 0)) return false;
  const char* pem = GRACEFRAME_OTA_PUBLIC_KEY;
  mbedtls_pk_context key;
  mbedtls_pk_init(&key);
  const bool valid = mbedtls_pk_parse_public_key(&key, reinterpret_cast<const uint8_t*>(pem),
                                                strlen(pem) + 1) == 0 &&
      mbedtls_pk_can_do(&key, MBEDTLS_PK_ECDSA) &&
      mbedtls_pk_get_bitlen(&key) == 256 &&
      mbedtls_pk_verify(&key, MBEDTLS_MD_SHA256, digest, sizeof digest,
                        signature, signatureSize) == 0;
  mbedtls_pk_free(&key);
  return valid;
}

bool download(const Manifest& manifest, const esp_partition_t* target) {
  char name[40];
  snprintf(name, sizeof name, "firmware-%lu.bin", static_cast<unsigned long>(manifest.sequence));
  Response response;
  if (!response.open(name, manifest.size) || response.size() != manifest.size ||
      cancelRequested) return false;

  esp_ota_handle_t handle;
  if (esp_ota_begin(target, OTA_WITH_SEQUENTIAL_WRITES, &handle) != ESP_OK) return false;

  mbedtls_sha256_context sha;
  mbedtls_sha256_init(&sha);
  bool ok = mbedtls_sha256_starts(&sha, 0) == 0;
  uint8_t buffer[4096];
  uint32_t received = 0;
  const uint32_t started = millis();
  uint8_t percent = 0;
  while (ok && received < manifest.size && !cancelRequested &&
         millis() - started < DownloadTimeoutMs) {
    const size_t remaining = manifest.size - received;
    const int count = response.read(buffer, min(remaining, sizeof buffer));
    if (count <= 0 || cancelRequested) break;
    ok = mbedtls_sha256_update(&sha, buffer, count) == 0 &&
         esp_ota_write(handle, buffer, count) == ESP_OK;
    if (!ok) break;
    received += count;
    const uint8_t nextPercent = received * 100 / manifest.size;
    if (nextPercent != percent) {
      percent = nextPercent;
      publish(OtaPhase::Downloading, "Downloading signed release.", percent, manifest.sequence);
    }
    vTaskDelay(1);
  }

  uint8_t digest[32];
  ok = ok && !cancelRequested && received == manifest.size && response.complete() &&
       mbedtls_sha256_finish(&sha, digest) == 0 &&
       memcmp(digest, manifest.sha256, sizeof digest) == 0;
  mbedtls_sha256_free(&sha);
  if (!ok) {
    esp_ota_abort(handle);
    return false;
  }
  return esp_ota_end(handle) == ESP_OK;
}

void checkAndStage() {
  const auto* target = updateTarget();
  Journal journal;
  if (!target || !readJournal(journal) || journal.pending) {
    publish(OtaPhase::Failed, "The rollback slot or update record is unavailable.");
    return;
  }
  char text[ManifestLimit];
  uint8_t signature[SignatureLimit];
  size_t length = 0, signatureLength = 0;
  Manifest manifest;
  if (!fetchSmall("manifest.txt", text, sizeof text, length) ||
      !fetchSmall("manifest.sig", signature, sizeof signature, signatureLength) ||
      !parseManifest(text, length, manifest) ||
      !verifySignature(text, length, signature, signatureLength)) {
    publish(cancelRequested ? OtaPhase::Cancelled : OtaPhase::Failed,
            cancelRequested ? "Update cancelled." : "Could not authenticate the release.");
    return;
  }
  if (cancelRequested) {
    publish(OtaPhase::Cancelled, "Update cancelled.");
    return;
  }
  switch (decideRelease(manifest.sequence, GRACEFRAME_OTA_SEQUENCE, journal)) {
    case ReleaseDecision::Current:
      publish(OtaPhase::UpToDate, "GraceFrame is up to date.");
      return;
    case ReleaseDecision::Rejected:
      publish(OtaPhase::Failed, "This release is blocked after a failed trial.", 0, manifest.sequence);
      return;
    case ReleaseDecision::Install:
      break;
  }

  publish(OtaPhase::Downloading, "Downloading signed release.", 0, manifest.sequence);
  const bool written = download(manifest, target);
  portENTER_CRITICAL(&lock);
  if (cancelRequested) {
    setStatusLocked(OtaPhase::Cancelled, "Update cancelled.");
  } else if (written) {
    stagedPartition = target;
    setStatusLocked(OtaPhase::Staged, "Release verified. Restart to install.", 100, manifest.sequence);
  } else {
    setStatusLocked(OtaPhase::Failed, "The download or image verification failed.", 0, manifest.sequence);
  }
  portEXIT_CRITICAL(&lock);
}

void checkTask(void*) {
  checkAndStage();
  vTaskDelete(nullptr);
}

void activateTask(void*) {
  const uint32_t sequence = otaStatus().releaseSequence;
  const auto* target = updateTarget();
  Journal journal;
  if (!target || target != stagedPartition || !readJournal(journal) || journal.pending ||
      decideRelease(sequence, GRACEFRAME_OTA_SEQUENCE, journal) != ReleaseDecision::Install) {
    publish(OtaPhase::Failed, "The staged release is unavailable.");
  } else {
    journal.pending = sequence;
    if (!saveJournal(journal, musicLinked())) {
      publish(OtaPhase::Failed, "Could not save the trial record.");
    } else if (esp_ota_set_boot_partition(target) != ESP_OK) {
      journal.pending = 0;
      saveJournal(journal);
      publish(OtaPhase::Failed, "Could not select the new firmware slot.");
    } else {
      vTaskDelay(pdMS_TO_TICKS(1250));
      esp_restart();
    }
  }
  vTaskDelete(nullptr);
}

bool finishTrial(bool accept) {
  portENTER_CRITICAL(&lock);
  const uint32_t elapsed = millis() - trialStart;
  const bool ready = status.phase == OtaPhase::Trial && !trialFinishing &&
      (!accept || (elapsed >= TrialMinimumMs && elapsed < TrialTimeoutMs));
  if (ready) trialFinishing = true;
  portEXIT_CRITICAL(&lock);
  if (!ready) return false;

  Journal journal;
  if (!accept) {
    if (readJournal(journal)) {
      saveJournal(recordRollback(journal, GRACEFRAME_OTA_SEQUENCE));
    }
    if (esp_ota_check_rollback_is_possible()) {
      esp_ota_mark_app_invalid_rollback_and_reboot();
    } else {
      configured = false;
      publish(OtaPhase::Disabled, "Firmware trial failed and the previous slot is unavailable. USB recovery required.");
    }
  } else if (esp_ota_mark_app_valid_cancel_rollback() == ESP_OK) {
    bool settled = readJournal(journal);
    if (settled && journal.pending) {
      journal.pending = 0;
      settled = saveJournal(journal);
    }
    if (!settled) configured = false;
    publish(settled ? OtaPhase::Idle : OtaPhase::Disabled,
            settled ? "Firmware trial accepted." : "Firmware accepted. The update record needs recovery.");
    return true;
  }

  portENTER_CRITICAL(&lock);
  trialFinishing = false;
  portEXIT_CRITICAL(&lock);
  return false;
}

void trialTask(void*) {
  do {
    const uint32_t elapsed = millis() - trialStart;
    if (elapsed >= TrialTimeoutMs) finishTrial(false);
    if (otaStatus().phase == OtaPhase::Trial) vTaskDelay(pdMS_TO_TICKS(1000));
  } while (otaStatus().phase == OtaPhase::Trial && otaTrial());
  vTaskDelete(nullptr);
}
}  // namespace

void otaBootCheck() {
  const char markerByte = *static_cast<const volatile char*>(buildMarker);
  const bool trusted = markerByte == 'G' && GRACEFRAME_OTA_SEQUENCE > 0 &&
      strncmp(GRACEFRAME_OTA_BASE, "https://", 8) == 0 &&
      *GRACEFRAME_OTA_PUBLIC_KEY && otaAssetsBundled() &&
      provisionedFlash() && matchingLayout() && verifiedBootloader();

  esp_ota_img_states_t state = ESP_OTA_IMG_UNDEFINED;
  const bool hasState = runningState(state);
  Journal journal;
  bool journalOk = trusted && readJournal(journal);
  if (hasState && state == ESP_OTA_IMG_PENDING_VERIFY) {
    trialStart = millis();
    configured = journalOk && journal.pending == GRACEFRAME_OTA_SEQUENCE;
    publish(OtaPhase::Trial, "Checking firmware trial health.", 0, GRACEFRAME_OTA_SEQUENCE);
    if (!configured || xTaskCreate(trialTask, "gf-ota-trial", 4096, nullptr, 2, nullptr) != pdPASS) {
      otaRejectTrial();
    }
    return;
  }

  if (journalOk && journal.pending) {
    if (journal.pending != GRACEFRAME_OTA_SEQUENCE) {
      journal = recordRollback(journal, journal.pending);
    } else if (hasState && state == ESP_OTA_IMG_VALID) {
      journal.pending = 0;
    } else {
      // A running NEW image indicates that the bootloader did not enter trial mode.
      journalOk = false;
      esp_ota_mark_app_invalid_rollback_and_reboot();
    }
    if (journalOk) journalOk = saveJournal(journal);
  }
  configured = journalOk && updateTarget();
  publish(configured ? OtaPhase::Idle : OtaPhase::Disabled,
          configured ? "Ready to check for updates." : "Wireless updates are unavailable.");
}

OtaStatus otaStatus() {
  portENTER_CRITICAL(&lock);
  OtaStatus snapshot = status;
  portEXIT_CRITICAL(&lock);
  return snapshot;
}

bool otaConfigured() { return configured; }

bool otaStart() {
  if (!otaConfigured() || WiFi.status() != WL_CONNECTED || !updateTarget()) return false;
  portENTER_CRITICAL(&lock);
  const auto phase = status.phase;
  const bool ready = phase == OtaPhase::Idle || phase == OtaPhase::UpToDate ||
                     phase == OtaPhase::Cancelled || phase == OtaPhase::Failed;
  if (ready) {
    cancelRequested = false;
    stagedPartition = nullptr;
    setStatusLocked(OtaPhase::Checking, "Checking for a signed release.");
  }
  portEXIT_CRITICAL(&lock);
  if (!ready) return false;
  if (xTaskCreate(checkTask, "gf-ota-download", 16384, nullptr, 1, nullptr) == pdPASS) return true;
  publish(OtaPhase::Failed, "Could not start the update task.");
  return false;
}

bool otaCancel() {
  portENTER_CRITICAL(&lock);
  bool cancelled = true;
  if (status.phase == OtaPhase::Checking || status.phase == OtaPhase::Downloading) {
    cancelRequested = true;
  } else if (status.phase == OtaPhase::Staged) {
    stagedPartition = nullptr;
    setStatusLocked(OtaPhase::Cancelled, "Update cancelled.");
  } else {
    cancelled = false;
  }
  portEXIT_CRITICAL(&lock);
  return cancelled;
}

bool otaActivate() {
  if (!otaConfigured() || !updateTarget()) return false;
  portENTER_CRITICAL(&lock);
  const bool ready = status.phase == OtaPhase::Staged && stagedPartition;
  if (ready) setStatusLocked(OtaPhase::Restarting, "Restarting to install.", 100, status.releaseSequence);
  portEXIT_CRITICAL(&lock);
  if (!ready) return false;
  if (xTaskCreate(activateTask, "gf-ota-activate", 4096, nullptr, 1, nullptr) == pdPASS) return true;
  portENTER_CRITICAL(&lock);
  setStatusLocked(OtaPhase::Staged, "Could not start the restart task. Try again.", 100, status.releaseSequence);
  portEXIT_CRITICAL(&lock);
  return false;
}

bool otaTrial() {
  esp_ota_img_states_t state;
  return runningState(state) && state == ESP_OTA_IMG_PENDING_VERIFY;
}

bool otaTrialNeedsMusic() {
  nvs_handle_t nvs;
  uint8_t music = 1;
  if (nvs_open(JournalNamespace, NVS_READONLY, &nvs) != ESP_OK) return true;
  nvs_get_u8(nvs, MusicKey, &music);   // absent: put there by an older version
  nvs_close(nvs);
  return music;
}

bool otaAcceptTrial() { return configured && finishTrial(true); }
bool otaRejectTrial() { return finishTrial(false); }

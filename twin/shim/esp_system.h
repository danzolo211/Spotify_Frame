#pragma once
#include "twin.h"
enum esp_reset_reason_t { ESP_RST_UNKNOWN, ESP_RST_POWERON, ESP_RST_SW = 3, ESP_RST_PANIC, ESP_RST_TASK_WDT = 6, ESP_RST_BROWNOUT = 9 }; esp_reset_reason_t esp_reset_reason();

#pragma once
#include "esp_task_wdt.h"
#define ESP_MAC_BASE 0
inline esp_err_t esp_read_mac(uint8_t* m, int) { const uint8_t k[6] = {2, 0, 0, 0, 0, 1}; memcpy(m, k, 6); return 0; }

#pragma once
#include "twin.h"
typedef int esp_err_t;
#define ESP_OK 0
#define ESP_ERR_INVALID_STATE 0x103
struct esp_task_wdt_config_t { uint32_t timeout_ms, idle_core_mask; bool trigger_panic; };
inline esp_err_t esp_task_wdt_init(const esp_task_wdt_config_t*) { return 0; } inline esp_err_t esp_task_wdt_reconfigure(const esp_task_wdt_config_t*) { return 0; } inline esp_err_t esp_task_wdt_add(void*) { return 0; } esp_err_t esp_task_wdt_reset();

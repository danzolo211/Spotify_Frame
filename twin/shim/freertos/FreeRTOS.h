#pragma once
#include "twin.h"
// Tasks are fibers: they switch only where a real task would block, which makes
// every run repeatable. (Data races between cores are reviewed by hand.)
typedef void* TaskHandle_t; typedef struct TwinSem* SemaphoreHandle_t; typedef int BaseType_t; typedef unsigned UBaseType_t; typedef uint32_t TickType_t;
#define pdMS_TO_TICKS(x) (x)
#define pdTRUE 1
#define pdFALSE 0
#define pdPASS 1
#define portMAX_DELAY 0xffffffffu
#define configMAX_PRIORITIES 25
BaseType_t xTaskCreatePinnedToCore(void (*)(void*), const char*, uint32_t, void*, UBaseType_t, TaskHandle_t*, int); inline void vTaskDelay(TickType_t t) { delay(t ? t : 1); } inline UBaseType_t uxTaskGetStackHighWaterMark(TaskHandle_t) { return 4096; } void vTaskDelete(TaskHandle_t);
struct TwinSem { bool held = false; }; inline SemaphoreHandle_t xSemaphoreCreateMutex() { return new TwinSem; } inline BaseType_t xSemaphoreTake(SemaphoreHandle_t s, TickType_t t) { while (s->held) { if (!t) return 0; if (t != portMAX_DELAY) t--; delay(1); } s->held = true; return 1; } inline BaseType_t xSemaphoreGive(SemaphoreHandle_t s) { s->held = false; return 1; }

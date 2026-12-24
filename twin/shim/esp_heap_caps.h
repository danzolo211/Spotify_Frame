#pragma once
#include "twin.h"
#define MALLOC_CAP_INTERNAL 1
#define MALLOC_CAP_SPIRAM 2
#define MALLOC_CAP_8BIT 4
size_t heap_caps_get_largest_free_block(uint32_t); size_t heap_caps_get_free_size(uint32_t); size_t heap_caps_get_minimum_free_size(uint32_t); inline void* heap_caps_malloc(size_t n, uint32_t) { return malloc(n); } inline void* heap_caps_realloc(void* p, size_t n, uint32_t) { return realloc(p, n); } inline void heap_caps_free(void* p) { free(p); }

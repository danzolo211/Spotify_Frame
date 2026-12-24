#pragma once
#include <zlib.h>
#include "twin.h"
// The ROM inflater, by its own names, on zlib.
typedef struct { int unused; } tinfl_decompressor; typedef uint8_t mz_uint8; typedef uint32_t mz_uint32; enum { TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF = 4 }; typedef enum { TINFL_STATUS_FAILED = -1, TINFL_STATUS_DONE = 0, TINFL_STATUS_NEEDS_MORE_INPUT = 1, TINFL_STATUS_HAS_MORE_OUTPUT = 2 } tinfl_status;
#define tinfl_init(r) ((void)(r))
inline tinfl_status tinfl_decompress(tinfl_decompressor*, const mz_uint8* in, size_t* n, mz_uint8*, mz_uint8* out, size_t* m, mz_uint32) { z_stream z{}; inflateInit2(&z, -15); z.next_in = (Bytef*)in; z.avail_in = *n; z.next_out = out; z.avail_out = *m; int r = inflate(&z, Z_FINISH); *n = z.total_in; *m = z.total_out; size_t left = z.avail_out; inflateEnd(&z); return r == Z_STREAM_END ? TINFL_STATUS_DONE : r == Z_BUF_ERROR ? (left ? TINFL_STATUS_NEEDS_MORE_INPUT : TINFL_STATUS_HAS_MORE_OUTPUT) : TINFL_STATUS_FAILED; }

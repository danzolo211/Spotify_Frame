// Throw damaged reels at the frame's own decoder, under the address and undefined
// behaviour sanitizers. Also decodes a list of files, so the two decoders can be compared.
//   fuzz_reel FILE...            prints "FILE frames crc" or "FILE refused reason"
//   fuzz_reel --fuzz SECONDS SEED FILE...
#include "reel.h"
#include <chrono>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <random>
#include <string>
#include <vector>
#include <zlib.h>
typedef std::vector<uint8_t> B;
static std::string run(const B& b, bool print) {
  uint8_t* tight = (uint8_t*)malloc(b.size() ? b.size() : 1); memcpy(tight, b.data(), b.size());   // exactly sized, so one byte too far is caught
  Reel r; const char* no = reelOpen(r, tight, b.size()); free(tight); if (no) { reelClose(r); return std::string("refused ") + no; }
  std::vector<uint8_t> pic(15000, 0), last(15000, 0); uint32_t c = crc32(0, nullptr, 0); for (int n = 0; n < r.count; n++) { reelApply(r, n, pic.data()); c = crc32(c, pic.data(), 15000); }
  reelLast(r, last.data()); if (last != pic) abort(); if (r.grey) c = crc32(c, r.grey, 30000); std::string out = print ? std::to_string(r.count) + " " + std::to_string(c) : ""; reelClose(r); return out;
}
int main(int n, char** v) {
  auto load = [](const char* p) { std::ifstream f(p, std::ios::binary); return B(std::istreambuf_iterator<char>(f), {}); };
  if (n > 1 && strcmp(v[1], "--fuzz")) { for (int i = 1; i < n; i++) printf("%s %s\n", v[i], run(load(v[i]), true).c_str()); return 0; }
  std::vector<B> seeds; for (int i = 4; i < n; i++) seeds.push_back(load(v[i])); std::mt19937 R(atoi(v[3])); auto end = std::chrono::steady_clock::now() + std::chrono::seconds(atoi(v[2])); long tries = 0, taken = 0;
  while (std::chrono::steady_clock::now() < end) for (int k = 0; k < 50; k++) {
    B b = seeds[R() % seeds.size()]; int how = R() % 4;
    if (how == 0) for (int m = 1 + R() % 6; m--;) b[R() % (R() % 3 ? std::min<size_t>(b.size(), 40) : b.size())] = R();
    else if (how == 1) b.resize(R() % b.size());
    else {   // damage the inside, then seal it again so the later checks are reached
      uint32_t size; memcpy(&size, &b[8], 4); B body(size); z_stream z{}; inflateInit2(&z, -15); z.next_in = &b[16]; z.avail_in = b.size() - 16; z.next_out = body.data(); z.avail_out = size; inflate(&z, Z_FINISH); inflateEnd(&z);
      size_t o = 0; for (int frame = R() % b[5]; frame-- && o + 9 < size;) o += 9 + body[o + 2] * (body[o + 5] | body[o + 6] << 8);
      if (o + 9 < size) for (int m = 1 + R() % 3; m--;) body[o + R() % 9] = R() % 4 ? R() : 255; if (how == 3) body.resize(R() % size + 1);
      size = body.size(); memcpy(&b[8], &size, 4); uint32_t c = crc32(crc32(0, nullptr, 0), body.data(), size); memcpy(&b[12], &c, 4); B out(compressBound(size) + 64); z_stream d{}; deflateInit2(&d, 1, Z_DEFLATED, -15, 8, Z_DEFAULT_STRATEGY); d.next_in = body.data(); d.avail_in = size; d.next_out = out.data(); d.avail_out = out.size(); deflate(&d, Z_FINISH); out.resize(d.total_out); deflateEnd(&d);
      b.resize(16); b.insert(b.end(), out.begin(), out.end()); }
    tries++; taken += run(b, false).empty();
  }
  printf("%ld damaged reels, %ld still valid, no fault\n", tries, taken);
}

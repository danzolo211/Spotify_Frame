#include "qr.h"
#include "epaper.h"
#include <memory>
extern "C" {
#include "qrcodegen.h"
}

bool drawQr(const char* text, int cx, int top, int size) {
  constexpr int N = qrcodegen_BUFFER_LEN_FOR_VERSION(10);
  std::unique_ptr<uint8_t[]> code(new uint8_t[N]), scratch(new uint8_t[N]);
  if (!qrcodegen_encodeText(text, scratch.get(), code.get(), qrcodegen_Ecc_MEDIUM, 1, 10, qrcodegen_Mask_AUTO, true)) return false;
  const int n = qrcodegen_getSize(code.get()), px = size / n, x0 = cx - n * px / 2;
  if (px < 3) return false;
  for (int y = 0; y < n; y++)
    for (int x = 0; x < n; x++)
      if (qrcodegen_getModule(code.get(), x, y)) canvas.fillRect(x0 + x * px, top + y * px, px, px, 1);
  return true;
}

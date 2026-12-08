#include "note_render.h"

#include "bgs.h"
#include "config.h"
#include "epaper.h"
#include "font_NoteLarge.h"
#include "font_NoteMedium.h"
#include "font_NoteSmall.h"
#include "font_SansSmall.h"
#include "font_SerifRefIt.h"
#include "note_emoji.h"

namespace {

constexpr int maxLines = 10;
constexpr int headingSpace = 30;
constexpr const char* tooLong = "This note will not fit. Shorten it or break up long words.";

uint32_t nextCodepoint(const char*& src) {
  uint8_t first = *src++;
  if (first < 0x80) return first;
  int left = first >= 0xf0 && first <= 0xf4 ? 3 :
             first >= 0xe0 && first <= 0xef ? 2 :
             first >= 0xc2 && first <= 0xdf ? 1 : 0;
  if (!left) return 0xfffd;
  uint32_t code = first & (0x7f >> (left + 1));
  const uint32_t minimum = left == 3 ? 0x10000 : left == 2 ? 0x800 : 0x80;
  while (left--) {
    uint8_t suffix = *src;
    if ((suffix & 0xc0) != 0x80) return 0xfffd;
    ++src;
    code = (code << 6) | (suffix & 0x3f);
  }
  if (code < minimum || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff))
    return 0xfffd;
  return code;
}

bool encode(const String& input, bool signature, bool strict, String& output) {
  bool lastEmoji = false;
  for (const char* src = input.c_str(); *src;) {
    const uint32_t code = nextCodepoint(src);
    if (lastEmoji && (code == 0xfe0e || code == 0xfe0f)) continue;
    lastEmoji = false;
    for (size_t i = 0; i < sizeof(noteEmoji) / sizeof(noteEmoji[0]); ++i) {
      if (code != noteEmoji[i]) continue;
      if (signature && strict) return false;
      output += signature ? '?' : char(0x7f + i);
      lastEmoji = true;
      break;
    }
    if (lastEmoji) continue;
    if ((code >= 32 && code <= 126) || (code >= 161 && code <= 255)) {
      output += char(code);
      continue;
    }
    switch (code) {
      case '\r': break;
      case '\n':
        if (signature && strict) return false;
        output += signature ? ' ' : '\n';
        break;
      case '\t': case 0xa0: output += ' '; break;
      case 0x2018: case 0x2019: case 0x2032: output += '\''; break;
      case 0x201c: case 0x201d: output += '"'; break;
      case 0x2010: case 0x2013: case 0x2014: case 0x2022: output += '-'; break;
      case 0x2026: output += "..."; break;
      default:
        if (strict) return false;
        output += '?';
    }
  }
  // Arduino String::trim() isn't safe on the reserved high-bit glyph slots.
  unsigned int start = 0, end = output.length();
  while (start < end && (output[start] == ' ' || output[start] == '\n')) ++start;
  while (end > start && (output[end-1] == ' ' || output[end-1] == '\n')) --end;
  output = output.substring(start, end);
  return true;
}

struct Bounds {
  int16_t left, top;
  uint16_t width, height;
};

Bounds bounds(GFXcanvas1& target, const String& text) {
  Bounds b;
  target.getTextBounds(text, 0, 0, &b.left, &b.top, &b.width, &b.height);
  return b;
}

bool fits(GFXcanvas1& target, const String& text, int width, int y, int top, int bottom) {
  const Bounds b = bounds(target, text);
  return b.width <= width && y + b.top >= top && y + b.top + b.height <= bottom;
}

void drawText(GFXcanvas1& target, const String& text, int center, int baseline) {
  const Bounds b = bounds(target, text);
  target.setCursor(center - b.width / 2 - b.left, baseline);
  target.print(text);
}

int wrap(GFXcanvas1& target, const String& text, int width, int limit, String (&lines)[maxLines]) {
  int count = 0, start = 0;
  String line;
  while (start <= int(text.length())) {
    int end = start;
    while (end < int(text.length()) && text[end] != ' ' && text[end] != '\n') ++end;
    const String word = text.substring(start, end);
    const char separator = end < int(text.length()) ? text[end] : '\n';
    start = end + 1;
    if (word.length()) {
      String combined = line.length() ? line + " " + word : word;
      if (bounds(target, combined).width <= width) {
        line = combined;
      } else {
        if (!line.length() || count >= limit || bounds(target, word).width > width) return 0;
        lines[count++] = line;
        line = word;
      }
    }
    if (separator == '\n') {
      if (count >= limit) return 0;
      lines[count++] = line;
      line = "";
    }
  }
  return count;
}

int ascent(const GFXfont& font) { return font.yAdvance * 72 / 100; }

} // namespace

const char* renderNotePreview(GFXcanvas1& target, const String& raw, const String& sender, bool strict) {
  if (raw.length() > 300 || sender.length() > 80) return tooLong;
  String text, from;
  if (!encode(raw, false, strict, text))
    return "The frame cannot print one of these characters. Try a suggested emoji.";
  if (!encode(sender, true, strict, from))
    return "Use a single line of plain text for the signature.";
  if (!text.length()) return "Write a note first.";
  if (!target.getBuffer() || !bgsCount()) return "The note artwork is unavailable.";

  const int scene = bgsNoteFrame();
  const BgInfo& bg = bgsGet(scene);
  const int width = bg.zw - 12;
  const int center = bg.zx + bg.zw / 2;
  const int bodyTop = bg.zy + headingSpace, bottom = bg.zy + bg.zh;
  const String signature = from.length() ? "- " + from : "";
  const int reserve = signature.length() ? SerifRefIt.yAdvance + 6 : 0;
  const int bodyHeight = bottom - bodyTop - reserve;
  target.setTextWrap(false);
  target.setTextSize(1);
  target.setTextColor(1);
  target.setFont(&SerifRefIt);
  if (bounds(target, signature).width > width) return "Shorten the signature to fit one line.";

  const GFXfont* fonts[] = { &NoteLarge, &NoteMedium, &NoteSmall };
  for (const GFXfont* font : fonts) {
    if (bodyHeight < font->yAdvance) continue;
    String lines[maxLines];
    target.setFont(font);
    const int count = wrap(target, text, width, min(maxLines, bodyHeight / font->yAdvance), lines);
    if (!count) continue;
    const int top = bodyTop + (bodyHeight - count * font->yAdvance) / 2;
    const int baseline = top + ascent(*font);
    bool valid = true;
    for (int i = 0; i < count; ++i) {
      if (!fits(target, lines[i], width, baseline + i * font->yAdvance, bodyTop, bottom)) {
        valid = false;
        break;
      }
    }
    if (!valid) continue;
    const int signatureBaseline = top + count * font->yAdvance + ascent(SerifRefIt);
    target.setFont(&SerifRefIt);
    if (signature.length() && !fits(target, signature, width, signatureBaseline, bodyTop, bottom)) continue;

    // The stored background uses the exact packed format of this canvas.
    if (!bgsLoad(scene, target.getBuffer())) return "The note artwork is unavailable.";
    target.setFont(&SansSmall);
    drawText(target, "A NOTE FOR YOU", center, bg.zy + 16);
    target.setFont(font);
    for (int i = 0; i < count; ++i) drawText(target, lines[i], center, baseline + i * font->yAdvance);
    if (signature.length()) {
      target.setFont(&SerifRefIt);
      drawText(target, signature, center, signatureBaseline);
    }
    return nullptr;
  }
  return tooLong;
}

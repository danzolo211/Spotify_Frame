/* Binary 400x300 preview of the firmware note layout. */
(() => {
  "use strict";
  const assets = /* NOTE_ASSETS */ null;
  const emoji = assets.emoji;
  const punctuation = new Map([
    ["‘", "'"], ["’", "'"], ["′", "'"], ["“", '"'], ["”", '"'],
    ["–", "-"], ["—", "-"], ["‐", "-"], ["…", "..."], ["•", "-"],
  ]);
  const bytes = base64 => Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  for (const font of [...assets.fonts, assets.ref, assets.heading]) font.bits = bytes(font.bits);

  function encode(text) {
    let result = "";
    let previousEmoji = false;
    for (const char of text) {
      const code = char.codePointAt(0);
      if ((code === 0xfe0e || code === 0xfe0f) && previousEmoji) continue;
      const index = emoji.indexOf(char);
      previousEmoji = index !== -1;
      if (previousEmoji) result += String.fromCharCode(0x7f + index);
      else if (char === "\n" || (code >= 32 && code <= 126) || (code >= 161 && code <= 255)) result += char;
      else if (char === "\r") continue;
      else if (char === "\t" || code === 160) result += " ";
      else if (punctuation.has(char)) result += punctuation.get(char);
      else throw new Error("The frame cannot print one of these characters. Try a suggested emoji.");
    }
    return result.replace(/^ +| +$/g, "");
  }

  function bounds(font, text) {
    let pen = 0, left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const char of text) {
      const [, width, height, advance, x, y] = font.glyphs[char.charCodeAt(0) - 32];
      if (width && height) {
        left = Math.min(left, pen + x);
        right = Math.max(right, pen + x + width);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y + height);
      }
      pen += advance;
    }
    return left === Infinity ? [0, 0, 0, 0] : [left, top, right - left, bottom - top];
  }

  function wrap(text, font, width, limit) {
    const lines = [];
    for (const paragraph of text.split("\n")) {
      let line = "";
      for (const word of paragraph.split(" ").filter(Boolean)) {
        const trial = line ? line + " " + word : word;
        if (bounds(font, trial)[2] <= width) line = trial;
        else {
          if (line) lines.push(line);
          if (bounds(font, word)[2] > width || lines.length >= limit) return null;
          line = word;
        }
      }
      lines.push(line);
      if (lines.length > limit) return null;
    }
    return lines;
  }

  function centered(output, font, text, center, baseline) {
    const [left, , width] = bounds(font, text);
    let pen = center - Math.floor(width / 2) - left;
    for (const char of text) {
      const [offset, w, h, advance, x, y] = font.glyphs[char.charCodeAt(0) - 32];
      for (let row = 0; row < h; row++) {
        for (let col = 0; col < w; col++) {
          const bit = row * w + col;
          if (!(font.bits[offset + (bit >> 3)] & (128 >> (bit & 7)))) continue;
          const destX = pen + x + col, destY = baseline + y + row;
          output[destY * 50 + (destX >> 3)] |= 128 >> (destX & 7);
        }
      }
      pen += advance;
    }
  }

  function preview(raw, sender = "") {
    const byteLength = text => new TextEncoder().encode(text).length;
    if (byteLength(raw) > 300 || byteLength(sender) > 80) throw new Error("Shorten your note or signature to fit.");
    const text = encode(raw).replace(/^[ \n]+|[ \n]+$/g, "");
    const from = encode(sender);
    if (!text) throw new Error("Write a note first.");
    if (from.includes("\n") || [...from].some(c => c.charCodeAt(0) >= 0x7f && c.charCodeAt(0) < 0xa0)) {
      throw new Error("Use a single line of plain text for the signature.");
    }
    const [x, y, w, h] = assets.zone;
    const width = w - 12, center = x + Math.floor(w / 2);
    const signature = from ? "- " + from : "";
    const reserve = signature ? assets.ref.leading + 6 : 0;
    const [, sy, sw, sh] = bounds(assets.ref, signature);
    const header = "A NOTE FOR YOU";
    const headingBaseline = y + 16;
    if (sw > width) throw new Error("Shorten the signature to fit one line.");
    for (const font of assets.fonts) {
      const lines = wrap(text, font, width, Math.floor((h - 30 - reserve) / font.leading));
      if (!lines) continue;
      const top = y + 30 + Math.floor((h - 30 - reserve - lines.length * font.leading) / 2);
      const baseline = top + Math.floor(font.leading * 72 / 100);
      const signatureBaseline = top + lines.length * font.leading + Math.floor(assets.ref.leading * 72 / 100);
      if (signature && (signatureBaseline + sy < y + 30 || signatureBaseline + sy + sh > y + h)) continue;
      if (lines.some((line, i) => {
        const [, dy, , gh] = bounds(font, line);
        const by = baseline + i * font.leading;
        return by + dy < y + 30 || by + dy + gh > y + h;
      })) continue;
      const output = bytes(assets.art);
      centered(output, assets.heading, header, center, headingBaseline);
      lines.forEach((line, i) => centered(output, font, line, center, baseline + i * font.leading));
      if (signature) centered(output, assets.ref, signature, center, signatureBaseline);
      return output;
    }
    throw new Error("This note will not fit on the frame. Shorten it or break up long words.");
  }

  globalThis.GraceNote = Object.freeze({preview, emoji: Object.freeze(emoji)});
})();

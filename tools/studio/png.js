// Dependency-free PNG output for proofs: 8-bit grey, optional integer zoom.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';
export function png(w, h, grey, n = 1) {          // n = 3 for colour
  const raw = Buffer.alloc((w * n + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(grey.buffer, grey.byteOffset + y * w * n, w * n).copy(raw, y * (w * n + 1) + 1);
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(type, 4, 'ascii'); data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = n === 3 ? 2 : 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
// Lay several surfaces out in a grid on grey.
export function sheet(file, inks, cols, zoom = 1, gap = 8) {
  const w = Math.max(...inks.map(i => i.w)) * zoom, h = Math.max(...inks.map(i => i.h)) * zoom, rows = Math.ceil(inks.length / cols);
  const Wd = cols * w + (cols + 1) * gap, Ht = rows * h + (rows + 1) * gap, out = new Uint8Array(Wd * Ht).fill(150);
  inks.forEach((ink, n) => {
    const ox = gap + (n % cols) * (w + gap), oy = gap + Math.floor(n / cols) * (h + gap);
    for (let y = 0; y < ink.h * zoom; y++) for (let x = 0; x < ink.w * zoom; x++) {
      const v = ink.px[(y / zoom | 0) * ink.w + (x / zoom | 0)];
      out[(oy + y) * Wd + ox + x] = ink.grey ? [255, 170, 85, 0][v] : v ? 24 : 250;
    }
  });
  writeFileSync(file, png(Wd, Ht, out));
}

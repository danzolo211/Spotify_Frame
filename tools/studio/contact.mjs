// Contact sheets of every frame in a story: node tools/studio/contact.mjs OUT.png kind [text]
import { make, STORIES } from '../../studio/stories.js';
import { encode, decode } from '../../studio/reel.js';
import { Ink } from '../../studio/ink.js';
import { sheet } from './png.js';
const [out, kinds, text] = process.argv.slice(2);
for (const k of kinds === 'all' ? Object.keys(STORIES) : kinds.split(',')) {
  const t0 = performance.now(), f = make(k, { text: text ?? STORIES[k].sample, date: new Date(2026, 11, 24, 21) }), t1 = performance.now(), b = await encode(f), d = await decode(b);
  console.log(k.padEnd(10), String(d.frames.length).padStart(2), 'frames', String(b.length).padStart(6), 'bytes', d.frames.reduce((n, q) => n + q.hold + (q.kind ? .45 : 1.5), 0).toFixed(1) + ' s', Math.round(t1 - t0) + ' ms to draw');
  sheet(out.replace('.png', `-${k}.png`), d.frames.map(q => Ink.unpack(q.bits)), 4, 1);
}

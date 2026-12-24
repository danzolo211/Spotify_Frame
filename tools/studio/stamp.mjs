// Give both phone apps a version made from their contents. Run after any change to
// studio/, send/ or keep/:   node tools/studio/stamp.mjs        (--check only looks)
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const root = new URL('../../', import.meta.url).pathname, check = process.argv.includes('--check'); let stale = false;
const SHARED = ['app.css', 'fonts/fell.woff', 'fonts/fell-italic.woff', 'ui.js', 'line.js', 'ink.js', 'reel.js', 'type.js', 'faces.js', 'world.js', 'sparrow.js', 'stories.js', 'cards.js', 'vendor/jsqr.js'], HIS = ['compose.js', 'worker.js', 'photo.js', 'verses.json', 'vendor/pico.js', 'vendor/facefinder.bin'];
for (const [app, more, note] of [['send', HIS, ['Grace Frame', 'Something happened at the frame.']], ['keep', [], ['Your frame', 'There is something new on it.']]]) {
  const files = ['./', 'app.js', 'manifest.webmanifest', 'icon.png', ...[...SHARED, ...more].map(f => '../studio/' + f)], h = createHash('sha256'), t = readFileSync(root + 'studio/sw.template.js', 'utf8'); h.update(t);
  for (const f of files) h.update(readFileSync(root + app + '/' + (f === './' ? 'index.html' : f)));
  const out = t.replace('__VERSION__', h.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(files)).replace('__APP__', app).replace('__NOTE__', JSON.stringify(note)), at = `${root}${app}/sw.js`;
  if (!existsSync(at) || readFileSync(at, 'utf8') !== out) { stale = true; if (!check) writeFileSync(at, out); }
}
if (check && stale) { console.error('The apps changed since they were stamped. Run: node tools/studio/stamp.mjs'); process.exit(1); } console.log(stale ? 'stamped' : 'up to date');

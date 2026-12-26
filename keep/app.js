// Her app: what is on the glass, everything that has been, and the ones she kept.
import { $, h, icon, Glass, thumb, demo, openStore, when, ago, toast, sheet, ask, toggle, installCard, findKey, pairScreen, connect, pushState, pushOn, pushOff, worker, wall, picture, installed, decode } from '../studio/ui.js';
import { now, unpack } from '../studio/line.js';
import { tree } from '../studio/cards.js';
import { Ink } from '../studio/ink.js';
import { seasonOf } from '../studio/world.js';

const store = openStore('keep'), root = $('#app'); let line, frame = null, items = [], heardAt = 0, tab = 'now', only = false; const films = new Map(), pics = new Map(), asked = new Map(), early = new Map();
wall(); setInterval(wall, 6e5); worker();
const sorted = () => items.filter(i => i.d).sort((a, b) => b.d - a.d), film = async i => { if (!i?.reel) return null; if (!films.has(i.id)) films.set(i.id, await decode(i.reel)); return films.get(i.id); };

// ------------------------------------------------------------------- line
const hello = () => line?.tell({ c: 'hello', r: 'her' }).catch(() => {});
// Pictures come back from the frame itself, a few at a time and only when wanted.
function want(ids) { ids = ids.filter(id => (asked.get(id) ?? 0) < Date.now() - 120000).slice(0, 6); if (!ids.length) return; ids.forEach(id => asked.set(id, Date.now())); line.tell({ c: 'fetch', i: ids }).catch(() => ids.forEach(id => asked.delete(id))); }
async function heard({ json: e, item }) {
  if (item) { const { meta, reel } = unpack(item); try { await decode(reel); } catch { return; } const i = items.find(x => x.id === meta.id); if (!i) { early.set(meta.id, reel); return; } i.reel = reel; await store.put(i); paint(i.id); return; }
  if (!e) return; heardAt = Math.max(heardAt, e.t || now()); const i = items.find(x => x.id === e.i);
  if (e.e === 'heart' && i) { i.heart = !!e.on; await store.put(i); paint(); }
  else if (e.e === 'gone' && i) { items = items.filter(x => x !== i); await store.drop(i.id); paint(); }
  else if (e.e === 'shown') hello();
  else if (e.e === 'state' && e.t >= (frame?.t ?? 0)) {
    frame = e; await store.set('frame', e); for (const l of e.list) if (l.d) { const x = items.find(x => x.id === l.i), v = { id: l.i, d: l.d > 1 ? l.d : l.m, m: l.m, k: l.k, x: l.x ?? '', heart: !!l.h }; if (!x) { if (early.has(l.i)) { v.reel = early.get(l.i); early.delete(l.i); } items.push(v); await store.put(v); } else if (!same(x, v)) { Object.assign(x, v); await store.put(x); } }
    want(sorted().slice(0, 12).filter(i => !i.reel).map(i => i.id)); paint();
  } else topLine();
}
const same = (a, b) => ['d', 'm', 'k', 'x', 'heart'].every(k => a[k] === b[k]);
async function setHeart(i, on) { i.heart = on; await store.put(i); paint(); line.tell({ c: 'heart', i: i.id, on }).catch(() => { i.heart = !on; store.put(i); paint(); toast('No connection, so the frame does not know yet. Try again in a moment.'); }); }
const again = i => line.tell({ c: 'play', i: i.id }).then(() => toast('Look at the frame.'), () => toast('No connection to the frame just now.'));

// -------------------------------------------------------------------- now
let glass, onGlass = '';
const heartButton = i => h('button.round', { 'aria-pressed': String(!!i.heart), 'aria-label': i.heart ? 'Kept. Tap to let it go' : 'Keep this one', onclick: () => setHeart(i, !i.heart) }, icon('heart'));
async function drawNow() {
  glass ??= new Glass(h('canvas', { 'aria-label': 'The latest moment' })); const all = sorted(), i = all[0], f = await film(i);
  root.replaceChildren(shell(h('div.col', {}, h('div.frame', {}, h('div.mat', {}, glass.c, i && !f && h('p.coming', { role: 'status' }, 'The picture is on its way'))),
    i ? h('div.under', {}, h('p', {}, h('span', { style: 'font:400 19px/1.25 var(--serif);display:block' }, i.x.length > 90 ? i.x.slice(0, 88) + '\u2026' : i.x || 'A moment'), h('span', { style: 'color:var(--on-wall-soft);font-size:13.5px' }, when(i.d))), h('div.btns', {}, h('button.round', { 'aria-label': 'Play it here', disabled: !f, onclick: () => glass.play(f) }, icon('play')), heartButton(i)))
      : h('div.under', {}, h('p', {}, 'When something arrives on the frame, it will be here too.')),
    i && h('button.btn.big', { style: 'margin-top:8px', onclick: () => again(i) }, 'Show it on the frame again'), installCard(), nudge(),
    all.length > 1 && [h('div.sec', {}, h('h2', {}, 'Before this')), grid(all.slice(1, 7))])));
  if (i && !f) glass.blank();
  if (f) { if (onGlass !== i.id && await store.get('seen') !== i.id) { onGlass = i.id; await store.set('seen', i.id); glass.play(f); } else { onGlass = i.id; glass.rest(f); } }
}
function nudge() { if (!installed && !demo || !frame?.key || Notification?.permission !== 'default') return null; const c = h('section.card', {}, h('h3', {}, 'A quiet nudge?'), h('p', {}, 'This phone can tell you when something new is on the frame. It never says what.'), h('button.btn', { onclick: () => notify(true) }, 'Yes, please')); return c; }
async function notify(on) { try { if (on) { if (!frame?.key) throw Error('The frame has to say hello first.'); await line.tell({ c: 'push', r: 'her', to: await pushOn(frame.key) }); toast('Good. Only when something is really on the glass.'); } else { await pushOff(); await line.tell({ c: 'push', r: 'her', to: '' }); } } catch (e) { toast(e.message); } paint(); }

// ------------------------------------------------------------- everything
function pic(i) {
  if (pics.has(i.id)) { const s = pics.get(i.id), c = h('canvas.thumb', { 'aria-hidden': 'true' }); c.width = s.width; c.height = s.height; c.getContext('2d').drawImage(s, 0, 0); return c; }
  const w = h('span.wait'); if (i.reel) film(i).then(f => { const t = thumb(f, 320); pics.set(i.id, t); if (!t.isConnected) w.replaceWith(pic(i)); }).catch(() => {}); else eye.observe(Object.assign(w, { want: i.id })); return w;
}
const eye = new IntersectionObserver(es => { const ids = es.filter(e => e.isIntersecting).map(e => { eye.unobserve(e.target); return e.target.want; }); if (ids.length && line) want(ids); }, { rootMargin: '80px' });
const grid = list => h('div.grid', {}, list.map(i => h('button', { onclick: () => look(i), 'aria-label': (i.x || 'A moment') + ', ' + when(i.d) }, pic(i), i.heart && icon('heart', 24), when(i.d, { short: true }))));
function drawAll() {
  const all = sorted(), kept = all.filter(i => i.heart), list = only ? kept : all, months = new Map(); for (const i of list) { const k = new Date(i.d * 1000).toLocaleDateString([], { month: 'long', year: 'numeric' }); months.set(k, [...(months.get(k) ?? []), i]); }
  const y = scrollY; root.replaceChildren(shell(h('div.col', {}, h('div.card', { style: 'margin-top:0;padding:14px' }, h('div.modes', { style: 'margin:0', role: 'radiogroup', 'aria-label': 'Show' }, ...[[false, 'Everything'], [true, 'Kept']].map(([v, l]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(only === v), onclick: () => { only = v; drawAll(); } }, v && icon('heart', 18), l)))),
    list.length ? [...months].map(([m, l]) => [h('div.sec', {}, h('h2', {}, m), h('small', {}, l.length === 1 ? 'one' : String(l.length))), grid(l)]) : h('div.card.empty', {}, h('h3', {}, only ? 'None kept yet' : 'Nothing yet'), h('p', {}, only ? 'Tap the heart on one you want to keep.' : 'It is early.'))))); scrollTo(0, y);
}
async function look(i) {
  const f = await film(i), g = new Glass(h('canvas', { 'aria-label': i.x || 'A moment' })); if (f) g.rest(f); else want([i.id]); const keep = h('button.btn.plain', { onclick: async () => { await setHeart(i, !i.heart); label(); } }), label = () => keep.replaceChildren(icon('heart', 18), i.heart ? 'Kept' : 'Keep it'); label();
  let n = f ? f.frames.length - 1 : 0; const pages = f?.pages && h('div.row', { style: 'margin-top:10px' }, h('button.btn.plain', { onclick: () => g.rest(f, n = Math.max(0, n - 1)) }, 'Back'), h('button.btn.plain', { onclick: () => g.rest(f, n = Math.min(f.frames.length - 1, n + 1)) }, 'Next page')); if (f?.pages) g.rest(f, n = 0);
  const s = sheet(when(i.d).replace(/^./, c => c.toUpperCase()), h('div.frame', {}, h('div.mat', {}, g.c)), pages, i.x && h('p', { style: 'margin:16px 0 0;font:400 20px/1.35 var(--serif);white-space:pre-wrap' }, i.x), !f && h('p.fine', { style: 'margin-top:12px' }, 'The picture is on its way back from the frame.'),
    h('div.row', {}, keep, f && !f.pages && h('button.btn.plain', { onclick: () => g.play(f) }, icon('play', 18), 'Play')), h('div.row', {}, h('button.btn', { onclick: () => { s.close(); again(i); } }, 'Show it on the frame')),
    h('div.row', { style: 'justify-content:space-between' }, f && h('button.link', { onclick: () => picture(f) }, 'Save picture'), h('button.link', { style: 'color:var(--berry)', onclick: async () => { s.close(); if (await ask('Remove this for good?', 'It goes from the frame and from this phone.', 'Remove it')) line.tell({ c: 'remove', i: i.id }).then(async () => { items = items.filter(x => x !== i); await store.drop(i.id); paint(); }, () => toast('No connection, so nothing was removed.')); } }, 'Remove')));
}
// ------------------------------------------------------------------- tree
function drawTree() {
  const all = sorted().reverse(), g = new Ink(), c = h('canvas', { width: 800, height: 600, role: 'img', 'aria-label': `A tree with ${all.length} leaves` }); tree(g, all.map(i => i.k === 'photo' ? 'photo' : i.heart ? 'love' : 'leaf'), { season: seasonOf(new Date()) });
  const x = c.getContext('2d'), d = x.createImageData(400, 300); for (let i = 0; i < 120000; i++) { const v = g.px[i] ? [34, 36, 35] : [236, 236, 230]; d.data.set([...v, 255], i * 4); } const s = document.createElement('canvas'); s.width = 400; s.height = 300; s.getContext('2d').putImageData(d, 0, 0); x.imageSmoothingQuality = 'high'; x.drawImage(s, 0, 0, 800, 600);
  const n = all.length, first = all[0]; root.replaceChildren(shell(h('div.col', {}, h('div.treebox', { style: 'margin-top:0' }, c), h('section.card', {}, h('h3', {}, n ? n === 1 ? 'One leaf so far' : `${n} leaves so far` : 'It starts bare'), h('p', {}, n ? `The first one came ${when(first.d)}. Photographs flower, and the ones you keep become hearts. A leaf never moves once it has grown.` : 'Every moment that reaches the frame grows a leaf here.')), n > 0 && h('button.btn.big', { style: 'margin-top:14px', onclick: () => look(all[Math.random() * n | 0]) }, 'Pick one for me'))));
}
// --------------------------------------------------------------- settings
async function drawSet() {
  const p = await pushState(), F = frame, send = o => line.tell({ c: 'set', ...o }).then(() => { Object.assign(frame, o); store.set('frame', frame); }, () => { toast('No connection to the frame just now.'); drawSet(); });
  const hour = (label, v, on) => { const s = h('select', { 'aria-label': label, onchange: () => on(+s.value) }, Array.from({ length: 24 }, (_, k) => h('option', { value: String(k), selected: k === v }, new Date(2020, 0, 1, k).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })))); return h('label', { style: 'flex:1' }, h('span.label', { style: 'margin-top:4px' }, label), s); };
  root.replaceChildren(shell(h('div.col', {}, F ? h('section.card', { style: 'margin-top:0' }, h('h3', {}, 'How it lives with you'), toggle('Goodnight pages', 'At bedtime it draws the two of them asleep, with a verse and tonight\u2019s real moon.', F.night, v => send({ night: v })), toggle('Old favourites', 'Now and then, brings back something you kept.', F.memories, v => send({ memories: v })), toggle('Little visits', 'Once a day the sparrows may get up to something.', F.visits, v => send({ visits: v })),
      h('div', { style: 'border-top:1px solid var(--rule);padding-top:12px' }, h('b', {}, 'Quiet hours'), h('p.fine', {}, 'The glass stays still. Anything new waits until morning.'), h('div.row', { style: 'margin-top:4px' }, hour('From', F.quiet[0], v => send({ quiet: F.quiet = [v, F.quiet[1]] })), hour('Until', F.quiet[1], v => send({ quiet: F.quiet = [F.quiet[0], v] })))))
      : h('section.card', { style: 'margin-top:0' }, h('h3', {}, 'Waiting for the frame'), h('p', {}, 'Its settings appear here once it has said hello.')),
    h('section.card', {}, h('h3', {}, 'Notifications'), p.can ? toggle('Tell me when something new is up', 'It never says what, not even on your lock screen.', p.on, notify) : h('p', {}, installed ? 'This phone cannot do notifications for web apps.' : 'Add this to your Home Screen first, then you can turn them on here.')), installCard(),
    h('section.card', {}, h('h3', {}, 'The button on the frame'), h('p', {}, 'If your frame has its button within reach: tap it to see the last thing again, or hold it for two seconds to leave a heart on what is showing.')),
    h('section.card', {}, h('h3', {}, 'Verses, music and Wi-Fi'), h('p', {}, 'Those live on the frame itself. At home, on the same Wi-Fi, open:'), h('p', { style: 'margin-top:8px' }, h('a.link', { href: 'http://graceframe.local', target: '_blank', rel: 'noopener' }, 'graceframe.local'))),
    h('section.card', {}, h('h3', {}, 'This phone'), h('p', {}, F ? `The frame was last heard from ${ago(now() - heardAt)}, running ${F.v}.` : ''), h('button.link', { onclick: async () => { if (await ask('Forget the frame on this phone?', 'Everything stays on the frame. You can come back by scanning its code.', 'Forget it')) { await pushOff().catch(() => {}); await store.wipe(); location.replace(location.pathname + location.search); } } }, 'Forget the frame')))));
}
// ------------------------------------------------------------------ shell
const lineText = () => demo ? 'Demo. Nothing is sent.' : !heardAt ? 'Waiting to hear from the frame' : now() - heardAt < 1800 ? 'The frame is awake' : 'Last heard ' + ago(now() - heardAt);
function topLine() { const s = $('.top span'); if (s) s.textContent = lineText(); }
function shell(body) { const t = (k, i, l) => h('button', { 'aria-current': tab === k && 'page', onclick: () => go(k) }, icon(i), l); return h('div', {}, h('div.col.top', {}, h('b', {}, frame?.name ? frame.name + '\u2019s frame' : 'Your frame'), h('span', {}, lineText())), body, h('nav.tabs', { 'aria-label': 'Sections' }, t('now', 'frame', 'Now'), t('all', 'heart', 'Keepsakes'), t('tree', 'tree', 'Tree'), t('set', 'cog', 'Settings'))); }
const paint = () => { if (document.querySelector('dialog[open]') || document.activeElement?.tagName === 'SELECT') { topLine(); return; } ({ now: drawNow, all: drawAll, tree: drawTree, set: drawSet })[tab](); };
function go(k) { const same = tab === k; tab = k; ({ now: drawNow, all: drawAll, tree: drawTree, set: drawSet })[k](); if (!same) scrollTo(0, 0); }

async function begin(key) {
  await store.set('key', key); line = await connect(key); frame = await store.get('frame') ?? null; heardAt = frame?.t ?? 0; items = await store.all(); go('now'); let since = await store.get('since') ?? '';
  const pull = line.poll.bind(line); line.poll = async (s, f) => { const n = await pull(s, f); if (n !== since) { since = n; await store.set('since', n); } return n; }; line.listen(since, heard); hello(); setInterval(topLine, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') hello(); });
  // Browsers sometimes replace a push address without asking; the frame needs the new one.
  const p = await pushState(); if (p.on) { const e = (await (await navigator.serviceWorker.getRegistration()).pushManager.getSubscription()).endpoint; if (e !== await store.get('push')) line.tell({ c: 'push', r: 'her', to: e }).then(() => store.set('push', e)).catch(() => {}); }
}
if (demo && parent === window) { const { openHub, DemoFrame } = await import('../studio/demo.js'); openHub(); const f = await new DemoFrame({ show: f => new Promise(r => setTimeout(r, 300)), idle() {} }).start(); const { sample } = await import('../demo/samples.js'); await sample(f); }
const key = demo ? (await import('../studio/demo.js')).DEMO_KEY : await findKey(store);
if (key) begin(key); else root.replaceChildren(h('div.col', {}, h('div.top', {}, h('b', {}, 'Your frame'), h('span', {})), pairScreen('her', begin)));

// His app: say something, see exactly what she will see, send it.
import { $, h, icon, Glass, seconds, thumb, demo, openStore, when, ago, toast, sheet, ask, choice, toggle, installCard, findKey, pairScreen, connect, pushState, pushOn, pushOff, worker, wall, picture, installed, decode } from '../studio/ui.js';
import { newId, now, pack } from '../studio/line.js';
import { KINDS, SHELF, suggest } from '../studio/compose.js';
import { SHAPES, LOOKS, shapeAspect } from '../studio/photo.js';
import { seasonOf } from '../studio/world.js';

const store = openStore('send'), root = $('#app'); let line, frame = null, items = [], tab = 'make';
wall(); setInterval(wall, 6e5); worker();

// ----------------------------------------------------------- the studio
const studio = new Worker(new URL('../studio/worker.js', import.meta.url), { type: 'module' }), asked = new Map(); let serial = 0;
studio.onmessage = ({ data }) => { asked.get(data.n)?.(data); asked.delete(data.n); };
const draw = (q, move) => new Promise(ok => { q.n = ++serial; asked.set(q.n, ok); studio.postMessage(q, move ?? []); });
const latest = { busy: false, next: null };      // only the newest preview is worth drawing
async function preview(q) { latest.next = q; if (latest.busy) return; latest.busy = true; while (latest.next) { const job = latest.next; latest.next = null; const r = await draw(job.q); if (!latest.next) await job.then(r); } latest.busy = false; }

const FRESH = () => ({ mode: 'words', kind: 'tag', text: '', ref: '', photo: { shape: 'full', look: 'natural', light: 0, contrast: 0 }, caption: '', strokes: [], dark: false, at: 0, hold: 240, night: false });
let d = FRESH(), reel = null, film = null, lost = false, source = null;
const kindNow = () => d.mode === 'photo' ? 'photo' : d.mode === 'drawn' ? 'drawn' : d.kind;
const keepDraft = () => { clearTimeout(keepDraft.t); keepDraft.t = setTimeout(() => store.set('draft', { ...d, photo: { ...d.photo, faces: undefined, crop: undefined } }), 300); };
const leaves = () => items.filter(i => i.shown).sort((a, b) => a.made - b.made).map(i => i.kind === 'photo' ? 'photo' : i.heart ? 'love' : 'leaf');
function request() {
  if (d.mode === 'photo') return source && { kind: 'photo', photo: { ...d.photo, caption: d.caption } };
  if (d.mode === 'drawn') return d.strokes.length ? { kind: 'drawn', strokes: d.strokes, dark: d.dark } : null;
  const date = (d.at || now()) * 1000, season = seasonOf(new Date(date)); if (d.kind === 'tree') return { kind: 'tree', items: leaves(), season };
  return { kind: d.kind, text: d.text || (MUTE.has(d.kind) ? '' : KINDS[d.kind].sample), ref: d.kind === 'verse' ? d.text ? d.ref : KINDS.verse.ref : undefined, name: frame?.name, date };
}
// These say enough on their own; the rest wait for words.
const MUTE = new Set(['hello', 'kiss', 'letter', 'hug', 'umbrella', 'flower', 'missyou', 'crown', 'celebrate', 'goodnight', 'stars', 'morning', 'peek', 'tree']);
const empty = () => d.mode === 'photo' ? !source : d.mode === 'drawn' ? !d.strokes.length : !d.text.trim() && !MUTE.has(d.kind);

// ------------------------------------------------------------- the make tab
let glass, ui = {};
function refresh(play) {
  keepDraft(); const q = request(); paintSend(); if (!q) { reel = film = null; glass.blank(); return; }
  ui.busy?.(true); preview({ q, then: async r => { ui.busy?.(false); if (r.error) { reel = null; say(r.error, true); return; } reel = r.bytes; lost = r.lost; film = await decode(r.bytes); if (r.crop) { d.photo.crop = r.crop; d.photo.faces = r.faces; ui.crop?.(); }
    if (play) glass.play(film); else glass.rest(film); notes(r); paintSend(); } });
}
const say = (text, bad, act) => { ui.hint.className = 'hint' + (bad ? ' bad' : ''); ui.hint.replaceChildren(text, ...(act ? [act] : [])); };
function notes(r) {
  const next = d.mode === 'words' && suggest(d.text, d.kind), link = (label, k) => h('button.link', { onclick: () => pick(k) }, label);
  if (lost) return say('That is more than this one can hold. ', true, d.mode === 'words' && d.kind !== 'long' && link('Make it a longer letter', 'long'));
  if (r.dropped?.length) return say(`The frame has no ink for ${[...new Set(r.dropped)].slice(0, 5).join(' ')}, so it will leave that out. Hearts work.`);
  if (next) return say('This could be ', false, link('\u201c' + KINDS[next].title + '\u201d', next));
  if (empty()) return say(d.mode === 'words' ? 'An example, until you write your own.' : ''); const s = film && seconds(film);
  if (returnsAfterStory()) return say('The frame returns to its usual display after the story.');
  say(film.pages ? `${film.frames.length} pages. She can turn them too.` : film.frames.length > 1 && s > 3 ? `Plays for about ${s} seconds, then rests like this.` : 'Appears just like this.');
}
function pick(k) { d.kind = k; if (d.mode !== 'words') d.mode = 'words'; if (k === 'goodnight' && !d.at) { const t = evening(); if (t > now()) d.at = t; d.night = true; } drawMake(true); }
const at = (h, m = 0, days = 0) => { const t = new Date(); t.setDate(t.getDate() + days); t.setHours(h, m, 0, 0); return Math.floor(t / 1000); };
const evening = () => at(21, 30), inQuiet = t => { if (!frame?.quiet) return false; const [a, b] = frame.quiet, H = new Date(t * 1000).getHours(); return a !== b && (a < b ? H >= a && H < b : H >= a || H < b); };
const clock = H => new Date(2020, 0, 1, H).toLocaleTimeString([], { hour: 'numeric' });

const returnsAfterStory = () => !!(frame?.story_return && KINDS[kindNow()]?.moves);
function paintSend() {
  if (!ui.send) return; if (ui.duration) ui.duration.hidden = returnsAfterStory(); const none = empty(); ui.send.disabled = none || lost || !reel; ui.save.disabled = none; ui.send.replaceChildren(d.at > now() ? 'Send for ' + when(d.at) : 'Send');
  const t = Math.max(d.at, now()), q = inQuiet(t); ui.quiet.hidden = !q; if (q) ui.quiet.firstChild.replaceChildren(d.night ? 'It will show even though the frame is resting.' : `The frame rests until ${clock(frame.quiet[1])}. This will wait for morning.`);
}
const thumbs = new Map();
async function fillShelf(box) {
  for (const b of box.querySelectorAll('button')) { const k = b.dataset.k; if (k === 'tree') { thumbs.delete(k); } if (!thumbs.has(k)) { const r = await draw(k === 'tree' ? { kind: k, items: leaves().length ? leaves() : Array(24).fill('leaf'), season: seasonOf(new Date()) } : { kind: k, text: KINDS[k].sample, ref: KINDS[k].ref, name: frame?.name, date: Date.now() }); if (r.bytes) thumbs.set(k, thumb(await decode(r.bytes), 224)); } if (thumbs.has(k)) b.querySelector('.wait')?.replaceWith(thumbs.get(k)); }
}
function drawMake(play) {
  glass ??= new Glass(h('canvas', { 'aria-label': 'What the frame will show' })); ui = {}; const K = KINDS[kindNow()];
  const mode = (m, i, label) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(d.mode === m), onclick: () => { d.mode = m; drawMake(); } }, icon(i, 19), label);
  ui.hint = h('div.hint', { 'aria-live': 'polite' }); ui.send = h('button.btn', { onclick: send }, 'Send'); ui.save = h('button.round', { 'aria-label': 'Save as an idea for later', title: 'Save for later', onclick: () => still(saveIdea) }, icon('save'));
  ui.quiet = h('div.hint', { hidden: true }, h('span'), h('button.link', { onclick: () => { d.night = !d.night; paintSend(); keepDraft(); } }, 'Change')); const replay = h('button.round', { 'aria-label': 'Play it', onclick: () => film && glass.play(film) }, icon('play'));
  const body = d.mode === 'photo' ? photoTools() : d.mode === 'drawn' ? drawTools() : wordTools(K);
  const whens = [['now', 'Now'], ...(evening() > now() ? [['eve', 'Tonight, 9:30']] : []), ['morn', 'Tomorrow, 8:00'], ['pick', 'Choose']], cur = !d.at || d.at <= now() ? 'now' : d.at === evening() ? 'eve' : d.at === at(8, 0, 1) ? 'morn' : 'pick';
  const picker = h('input', { type: 'datetime-local', hidden: cur !== 'pick', 'aria-label': 'Date and time', value: cur === 'pick' ? local(d.at) : '', min: local(now()), onchange: () => { d.at = Math.floor(new Date(picker.value) / 1000) || 0; refresh(); }, style: 'margin-top:10px' });
  const whenBox = choice('When', cur, whens, k => { picker.hidden = k !== 'pick'; d.at = { now: 0, eve: evening(), morn: at(8, 0, 1) }[k] ?? d.at; if (k === 'pick') { d.at = at(new Date().getHours() + 1, 0, 0); picker.value = local(d.at); picker.focus(); } refresh(); });
  root.replaceChildren(shell(h('div.col.wide', {}, h('div.hang', {}, h('div.frame', {}, h('div.mat', {}, glass.c)), h('div.under', {}, h('p', { style: 'font:400 20px var(--serif)' }, K.title), h('div.btns', {}, replay))),
    h('div.card', { style: 'margin-top:2px' }, h('div.modes', { role: 'radiogroup', 'aria-label': 'What to send' }, mode('words', 'make', 'Words'), mode('photo', 'photo', 'Photo'), mode('drawn', 'draw', 'Draw')), body, ui.hint, h('span.label', {}, 'When'), whenBox, picker, ui.quiet,
      ui.duration = h('details', {}, h('summary.label', {}, 'How long it stays'), choice('How long it stays', d.hold, [[60, 'An hour'], [240, 'A few hours'], [1440, 'All day']], v => { d.hold = v; keepDraft(); })), h('div.send', {}, ui.save, ui.send)))));
  refresh(play);
}
const local = t => { const x = new Date(t * 1000); return new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
function wordTools(K) {
  const shelf = h('div.shelf', { role: 'radiogroup', 'aria-label': 'How to say it' }, SHELF.map(k => h('button', { type: 'button', role: 'radio', 'aria-checked': String(k === d.kind), 'data-k': k, onclick: e => { shelf.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b === e.currentTarget))); pickInPlace(k); } }, h('span.wait'), KINDS[k].title)));
  requestAnimationFrame(() => { const b = shelf.querySelector('[aria-checked=true]'); shelf.scrollLeft = b ? b.offsetLeft - shelf.clientWidth / 2 + 56 : 0; }); fillShelf(shelf);
  const pickInPlace = k => { const y = shelf.scrollLeft; pick(k); const s = root.querySelector('.shelf'); if (s) requestAnimationFrame(() => { s.scrollLeft = y; }); };
  const area = h('textarea', { placeholder: K.hint, 'aria-label': 'Your words', maxLength: 1700, value: d.text, oninput: () => { d.text = area.value; if (d.kind === 'verse') d.ref = ''; clearTimeout(area.t); area.t = setTimeout(refresh, 160); } });
  const surprise = h('button.link', { onclick: () => { const fit = SHELF.filter(k => !['verse', 'tree', 'long', 'goodnight', 'celebrate', d.kind].includes(k) && d.text.length <= KINDS[k].max && (d.text || MUTE.has(k))); if (fit.length) pick(fit[Math.random() * fit.length | 0]); } }, 'Surprise me');
  return [shelf, h('p.fine', { style: 'margin-bottom:10px' }, K.blurb), K.max ? area : null, d.kind === 'verse' ? h('div.tools', {}, h('button.link', { onclick: verses }, 'Choose a verse'), h('span.fine', {}, d.ref)) : d.kind === 'long' ? h('div', { style: 'margin-top:10px' }, choice('Lettering', d.face ?? 'typed', [['typed', 'Typewritten'], ['hand', 'By hand']], f => { d.face = f; refresh(); })) : h('div.tools', {}, surprise)];
}
async function verses() {
  const all = await (await fetch('../studio/verses.json')).json(), box = h('div.verses'), fill = q => box.replaceChildren(...all.filter(v => !q || (v[0] + v[1] + v[2]).toLowerCase().includes(q)).slice(0, 80).map(v => h('button', { onclick: () => { d.text = v[1]; d.ref = v[0]; s.close(); drawMake(true); } }, h('b', {}, v[0]), h('span', {}, v[1]))));
  const s = sheet('Choose a verse', h('input', { type: 'search', placeholder: 'peace, Psalm, light\u2026', 'aria-label': 'Search verses', oninput: e => fill(e.target.value.trim().toLowerCase()) }), box, h('p.fine', { style: 'margin-top:12px' }, 'Berean Standard Bible, public domain.')); fill('');
}
// ------------------------------------------------------------------ photos
async function open(file) {
  try { const b = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 1500 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, c.width, c.height); b.close?.();
    const m = x.getImageData(0, 0, c.width, c.height), img = { data: m.data, width: m.width, height: m.height }, r = await draw({ kind: 'faces', img }, [m.data.buffer]); source = { c, faces: r.faces ?? [] }; d.photo = { ...d.photo, crop: undefined, faces: source.faces }; drawMake(); }
  catch { toast('This phone could not open that picture. A JPEG will work.'); }
}
function photoTools() {
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => file.files[0] && open(file.files[0]) }), choose = label => h(source ? 'button.link' : 'button.btn.big', { onclick: () => file.click() }, label);
  if (!source) return [file, h('p.fine', { style: 'margin-bottom:14px' }, 'It is developed here on your phone, faces first, and sent sealed.'), choose('Choose a photograph')];
  const P = d.photo, box = h('div.crop'), c = document.createElement('canvas'), x = c.getContext('2d'); box.append(c); let face = false; c.width = 560;
  const aspect = shapeAspect(P.shape); c.height = Math.round(560 / aspect);
  ui.crop = () => { const q = P.crop; if (!q) return; x.fillStyle = '#222'; x.fillRect(0, 0, c.width, c.height); x.drawImage(source.c, q.x, q.y, q.w, q.h, 0, 0, c.width, c.height); zoom.value = 100 * source.c.width / q.w; x.lineWidth = 3; x.strokeStyle = '#ffffffc0'; const k = c.width / q.w; for (const f of P.faces ?? []) { x.beginPath(); x.ellipse((f.x - q.x) * k, (f.y - q.y) * k, f.r * k, f.r * k * 1.2, 0, 0, 7); x.stroke(); } };
  const slow = () => { clearTimeout(slow.t); slow.t = setTimeout(refresh, 140); }, limit = q => { q.w = Math.min(q.w, source.c.width, source.c.height * aspect); q.h = q.w / aspect; q.x = Math.max(0, Math.min(source.c.width - q.w, q.x)); q.y = Math.max(0, Math.min(source.c.height - q.h, q.y)); return q; };
  const resize = w => { const q = P.crop, cx = q.x + q.w / 2, cy = q.y + q.h / 2; q.w = Math.max(120, w); limit(q); q.x = cx - q.w / 2; q.y = cy - q.h / 2; limit(q); ui.crop(); slow(); }, touch = new Map(); let gap = 0;
  const zoom = h('input', { type: 'range', min: 100, max: 700, value: 100, 'aria-label': 'Zoom', oninput: () => P.crop && resize(source.c.width / zoom.value * 100) });
  const spot = e => { const r = box.getBoundingClientRect(), q = P.crop; return [q.x + (e.clientX - r.left) / r.width * q.w, q.y + (e.clientY - r.top) / r.height * q.h, q.w / r.width]; };
  box.onpointerdown = e => { if (!P.crop) return; if (face) { const [fx, fy] = spot(e); P.faces = [...(P.faces ?? []), { x: fx, y: fy, r: P.crop.w * .1, q: 99 }]; face = false; add.textContent = 'Missed a face? Tap here, then tap it'; ui.crop(); slow(); return; } box.setPointerCapture(e.pointerId); touch.set(e.pointerId, e); };
  box.onpointermove = e => { const was = touch.get(e.pointerId); if (!was || !P.crop) return; touch.set(e.pointerId, e); if (touch.size === 2) { const [a, b] = [...touch.values()], g = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); if (gap) resize(P.crop.w * gap / g); gap = g; return; } const k = spot(e)[2]; P.crop.x -= (e.clientX - was.clientX) * k; P.crop.y -= (e.clientY - was.clientY) * k; limit(P.crop); ui.crop(); slow(); };
  box.onpointerup = box.onpointercancel = e => { touch.delete(e.pointerId); gap = 0; }; requestAnimationFrame(() => ui.crop?.());
  const slider = (label, key) => h('label.range', {}, label, h('input', { type: 'range', min: -100, max: 100, value: P[key] * 100, oninput: e => { P[key] = e.target.value / 100; slow(); } })), add = h('button.link', { onclick: () => { face = !face; add.textContent = face ? 'Now tap the face' : 'Missed a face? Tap here, then tap it'; } }, 'Missed a face? Tap here, then tap it');
  const cap = h('textarea', { placeholder: KINDS.photo.hint, 'aria-label': 'Words underneath', maxLength: 120, value: d.caption, style: 'min-height:52px;margin-top:12px', oninput: () => { d.caption = cap.value; slow(); } });
  return [file, choice('Shape', P.shape, Object.entries(SHAPES).map(([k, s]) => [k, s.title]), k => { P.shape = k; P.crop = undefined; drawMake(); }), h('div', { style: 'height:12px' }), box, h('label.range', {}, 'Zoom', zoom), add, P.shape === 'full' ? null : cap, h('span.label', {}, 'Treatment'), choice('Treatment', P.look, Object.entries(LOOKS), k => { P.look = k; refresh(); }), slider('Light', 'light'), slider('Contrast', 'contrast'), choose('Choose another')];
}
// ----------------------------------------------------------------- drawing
function drawTools() {
  const c = h('canvas.pad' + (d.dark ? '.dark' : ''), { width: 800, height: 600, 'aria-label': 'Draw here' }), x = c.getContext('2d'); let s = null, w = d.pen ?? 3.2;
  const paint = () => { x.clearRect(0, 0, 800, 600); x.lineCap = x.lineJoin = 'round'; x.strokeStyle = d.dark ? '#ecece6' : '#222423'; for (const l of d.strokes) { x.lineWidth = (l.w ?? 3.2) * 2; x.beginPath(); l.forEach(([a, b], i) => i ? x.lineTo(a * 2, b * 2) : x.moveTo(a * 2, b * 2)); if (l.length === 1) x.lineTo(l[0][0] * 2 + .1, l[0][1] * 2); x.stroke(); } };
  const p = e => { const r = c.getBoundingClientRect(); return [Math.round((e.clientX - r.left) / r.width * 4000) / 10, Math.round((e.clientY - r.top) / r.height * 3000) / 10]; };
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); s = [p(e)]; s.w = w; d.strokes.push(s); paint(); }; c.onpointermove = e => { if (!s) return; for (const q of e.getCoalescedEvents?.() ?? [e]) { const a = p(q), b = s.at(-1); if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1.6) s.push(a); } paint(); }; c.onpointerup = c.onpointercancel = () => { if (s) { s = null; refresh(); } }; paint();
  return [c, h('div.tools', {}, choice('Pen', w, [[2, 'Fine'], [3.2, 'Pen'], [6, 'Brush']], v => { d.pen = w = v; }), h('div', { style: 'display:flex' }, h('button.round', { 'aria-label': 'Undo', onclick: () => { d.strokes.pop(); paint(); refresh(); } }, icon('undo')), h('button.round', { 'aria-label': 'Start again', onclick: () => { d.strokes = []; paint(); refresh(); } }, icon('trash')))), h('button.link', { onclick: () => { d.dark = !d.dark; drawMake(); } }, d.dark ? 'White paper' : 'Black paper')];
}

// ------------------------------------------------------------------ sending
const wordsOf = q => (q.mode === 'photo' ? q.caption : q.mode === 'drawn' ? '' : q.text).trim();
// The picture on the screen may be a moment behind his last word. What goes is drawn
// from what he wrote, never whatever was drawn last.
async function fresh() { const q = request(); if (!q) return null; const r = await Promise.race([draw(q), new Promise(ok => setTimeout(ok, 20000, { error: true }))]); return r.error || r.lost ? null : r.bytes; }
// The page holds still meanwhile: a tap on Photo would change what is being sent, and then be cleared away.
async function still(work) { if (root.inert) return; root.inert = true; try { await work(); } finally { root.inert = false; paintSend(); } }
const send = () => still(async () => sendNow(await fresh()));
async function sendNow(reel) {
  if (!reel) { refresh(); return; }
  const was = d, id = newId(), kind = kindNow(), m = { id, k: kind, m: now(), x: wordsOf(d).slice(0, 600), ...(d.at > now() && { s: d.at }), h: d.hold, ...(d.night && { n: true }) }, i = { id, kind, text: m.x, ref: d.ref, made: m.m, s: m.s ?? 0, hold: d.hold, reel, meta: m, parts: 0 };
  if (!was.at && kind === 'goodnight') m.n = true;
  try { await store.put(i); } catch { toast('This phone has no room to save it, so it was not sent.'); return; } items.push(i); if (d.idea) { await store.drop(d.idea); items = items.filter(x => x.id !== d.idea); }
  d = FRESH(); d.kind = 'tag'; source = null; await store.set('draft', d); drawMake(); scrollTo(0, 0); toast(m.s ? 'Sealed. It will wait for its moment.' : 'On its way.', { label: 'See it', act: () => go('sent') }); flush();
}
async function saveIdea() { const id = d.idea ?? newId(), idea = { id, idea: true, made: now(), kind: kindNow(), text: wordsOf(d) || KINDS[kindNow()].title, reel: await fresh() ?? reel, draft: d.mode === 'photo' ? { ...d, photo: { ...d.photo, crop: undefined } } : d }; await store.put(idea); items = items.filter(i => i.id !== id).concat(idea); d = FRESH(); await store.set('draft', d); drawMake(); toast('Saved for another day.', { label: 'Ideas', act: () => { side = 'ideas'; go('sent'); } }); }

let sending = null; const settled = i => i.idea || i.got || i.shown || i.gone || i.refused || !i.reel;
function flush() { return sending ??= (async () => { await null; try {
  for (const i of items.filter(i => !settled(i))) { const old = i.posted && now() - i.posted > 36000 || i.began && !i.posted && now() - i.began > 36000; if (old) { i.parts = 0; i.posted = 0; } if (i.posted) continue; if (!i.parts) i.began = now();
    await line.sendItem(pack(i.meta, i.reel), { from: i.parts, progress: () => { i.parts++; } }).then(() => { i.posted = now(); i.stuck = ''; }, e => { i.stuck = e.message; throw e; }).finally(() => store.put(i)); if (tab === 'sent') drawSent(); }
} catch { clearTimeout(flush.t); flush.t = setTimeout(flush, 25000); if (tab === 'sent') drawSent(); } finally { sending = null; } })(); }
addEventListener('online', () => flush()); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { hello(); flush(); } });
const hello = () => line?.tell({ c: 'hello', r: 'him' }).catch(() => {});

async function heard({ json: e }) {
  if (!e) return; const i = items.find(x => x.id === e.i), mark = async (o) => { if (i) { Object.assign(i, o); await store.put(i); } }; await store.set('heard', heardAt = Math.max(heardAt, e.t || now()));
  if (e.e === 'got') await mark({ got: e.t }); else if (e.e === 'shown') await mark({ got: i?.got || e.d, shown: e.d }); else if (e.e === 'heart') await mark({ heart: !!e.on }); else if (e.e === 'gone') await mark({ gone: true }); else if (e.e === 'refused') await mark({ refused: e.why });
  else if (e.e === 'state' && e.t >= (frame?.t ?? 0)) { frame = e; await store.set('frame', e); const L = new Map(e.list.map(x => [x.i, x]));
    for (const x of items) { const l = L.get(x.id); if (l) { const was = JSON.stringify([x.got, x.shown, x.heart]); x.got ||= e.t; if (l.d) x.shown = l.d; x.heart = !!l.h; if (JSON.stringify([x.got, x.shown, x.heart]) !== was) await store.put(x); } else if (!settled(x) && x.posted && e.t > x.posted + 240) { x.posted = 0; x.parts = 0; } }
    // Sent from another phone, or before this one was set up.
    for (const l of e.list) if (l.d && !items.some(x => x.id === l.i)) { const x = { id: l.i, kind: KINDS[l.k] ? l.k : 'tag', text: l.x ?? '', made: l.m, shown: l.d, got: l.d, heart: !!l.h }; items.push(x); await store.put(x); } flush(); }
  topLine(); if (tab === 'make') paintSend(); if (tab === 'sent') drawSent(); if (tab === 'frame') drawFrame();
}
let heardAt = 0;
const WHY = { storage: 'The frame is full. Removing a few old ones will make room.', clock: 'The frame does not know the time yet.' };
function status(i) {
  if (i.gone) return ['Taken back']; if (i.heart) return ['She kept this one', 'kept']; if (i.shown > 1) return ['On the glass ' + when(i.shown)]; if (i.shown) return ['It has been on the glass']; if (i.refused) return [WHY[i.refused] ?? 'The frame could not use it (' + i.refused + ').', 'bad'];
  if (i.got) return [i.s > now() ? 'At the frame, waiting for ' + when(i.s) : inQuiet(now()) && !i.meta?.n ? 'At the frame, waiting for morning' : 'At the frame, waiting its turn']; if (i.posted) return ['Sent. The frame has not picked it up yet.']; return [i.stuck ? 'Still on this phone. ' + i.stuck + ' It will keep trying while this is open.' : 'Leaving your phone\u2026', i.stuck && 'bad'];
}
// ------------------------------------------------------------------- sent
let side = 'sent'; const pics = new Map();
const pic = i => { if (pics.has(i.id)) return pics.get(i.id).cloneNode() && copy(pics.get(i.id)); const w = h('span.thumb', { style: 'background:var(--glass);display:grid;place-items:center;color:var(--soft)' }, !i.reel && icon(i.kind === 'photo' ? 'photo' : i.kind === 'drawn' ? 'draw' : i.heart ? 'heart' : 'frame', 26)); if (i.reel) decode(i.reel).then(f => { const t = thumb(f, 184); pics.set(i.id, t); w.replaceWith(copy(t)); }).catch(() => {}); return w; };
const copy = c => { const n = h('canvas.thumb', { 'aria-hidden': 'true' }); n.width = c.width; n.height = c.height; n.getContext('2d').drawImage(c, 0, 0); return n; };
function drawSent() {
  const ideas = items.filter(i => i.idea).sort((a, b) => b.made - a.made), sent = items.filter(i => !i.idea).sort((a, b) => b.made - a.made), rows = side === 'ideas' ? ideas : sent;
  const y = scrollY; root.replaceChildren(shell(h('div.col', {}, h('div.card', { style: 'padding:14px;margin-top:0' }, choice('Show', side, [['sent', 'Sent'], ['ideas', `Ideas${ideas.length ? ' (' + ideas.length + ')' : ''}`]], k => { side = k; drawSent(); })),
    rows.length ? h('div.list', {}, rows.slice(0, 200).map(i => { const [t, c] = i.idea ? ['Saved ' + when(i.made, { short: true })] : status(i); return h('button.item', { onclick: () => i.idea ? useIdea(i) : detail(i) }, pic(i), h('span', {}, h('b', {}, i.text || KINDS[i.kind]?.title || 'A moment'), h('small' + (c ? '.' + c : ''), {}, t))); })) : h('div.card.empty', {}, h('h3', {}, side === 'ideas' ? 'Nothing saved yet' : 'Nothing sent yet'), h('p', {}, side === 'ideas' ? 'When something makes you think of her at the wrong moment, write it down and tap the bookmark.' : 'It does not have to be clever.'))))); scrollTo(0, y);
}
async function useIdea(i) { d = { ...FRESH(), ...i.draft, idea: i.id }; source = null; if (d.mode === 'photo') toast('Choose the photograph again. Your phone keeps the original, not this app.'); go('make'); }
async function detail(i) {
  const g = new Glass(h('canvas', { 'aria-label': i.text || KINDS[i.kind].title })), f = i.reel && await decode(i.reel); if (f) g.rest(f); const said = t => () => { s.close(); toast(t); };
  const s = sheet(KINDS[i.kind]?.title ?? 'A moment', f ? h('div.frame', {}, h('div.mat', {}, g.c)) : h('p.empty', {}, 'Sent from another phone. The picture is on the frame.'), h('p', { style: 'margin:14px 0 4px;font-size:17px' }, i.text), h('p.fine', {}, status(i)[0]), h('p.fine', {}, 'Made ' + when(i.made)),
    h('div.row', {}, f && h('button.btn.plain', { onclick: () => g.play(f) }, icon('play', 18), 'Play here'), i.shown && h('button.btn.plain', { onclick: () => line.tell({ c: 'play', i: i.id }).then(said('Asked the frame to show it again.'), said('No connection, so nothing was asked.')) }, 'Show it again'),
      !i.shown && !i.gone && !i.refused && h('button.btn.plain', { onclick: async () => { if (!i.posted && !i.parts) { i.gone = true; await store.put(i); s.close(); drawSent(); return; } line.tell({ c: 'cancel', i: i.id }).then(said('Asked the frame to give it back, if she has not seen it.'), said('No connection. Try again in a moment.')); } }, 'Take it back'), f && h('button.btn.plain', { onclick: () => picture(f) }, 'Save picture')),
    h('div.row', {}, i.kind !== 'photo' && i.kind !== 'drawn' && h('button.link', { onclick: () => { d = { ...FRESH(), kind: i.kind, text: i.text, ref: i.ref ?? '' }; s.close(); go('make'); } }, 'Write another like this')));
}
// ------------------------------------------------------------------ frame
async function drawFrame() {
  const p = await pushState(), F = frame, shown = items.filter(i => i.shown).length, kept = items.filter(i => i.heart).length, row = (a, b) => h('div.toggle', {}, h('b', {}, a), h('span.fine', { style: 'text-align:right' }, b));
  root.replaceChildren(shell(h('div.col', {}, installCard(),
    h('section.card', { style: 'margin-top:0' }, h('h3', {}, F?.name ? F.name + '\u2019s frame' : 'The frame'), F ? h('div', {}, row('Last heard from', ago(now() - heardAt)), row('Shown so far', `${shown}${kept ? `, ${kept} kept` : ''}`), F.quiet && row('Rests', F.quiet[0] === F.quiet[1] ? 'never' : `${clock(F.quiet[0])} to ${clock(F.quiet[1])}`), row('Little movements', F.motion ? 'on' : 'off, so moments simply appear'), row('Four-tone photographs', F.grey ? 'on' : 'off'), row('Software', F.u ? `${F.v}, update ${F.u}${F.auto ? '' : ', new ones by hand'}` : F.v)) : h('p', {}, 'Nothing heard yet. When the frame is on and has Wi-Fi, this fills in by itself.'), h('p.fine', { style: 'margin-top:10px' }, 'She sets how it behaves, from her own phone.')),
    h('section.card', {}, h('h3', {}, 'When she sees it'), p.can ? toggle('Tell me quietly', 'A nudge with nothing private in it.', p.on, async on => { try { if (on) { if (!F?.key) throw Error('The frame has to say hello first.'); await line.tell({ c: 'push', r: 'him', to: await pushOn(F.key) }); } else { await pushOff(); await line.tell({ c: 'push', r: 'him', to: '' }); } } catch (e) { toast(e.message); } drawFrame(); }) : h('p', {}, installed ? 'This phone cannot do notifications for web apps.' : 'Add this to your Home Screen first, then you can turn on notifications here.')),
    h('section.card', {}, h('h3', {}, 'A reminder, if you want one'), h('p', {}, 'Adds a private entry to your own calendar. Nothing is sent to anyone.'), h('div.row', {}, h('button.btn.plain', { onclick: () => remind('WEEKLY') }, 'Once a week'), h('button.btn.plain', { onclick: () => remind('WEEKLY;INTERVAL=2') }, 'Every two weeks'))),
    h('section.card', {}, h('h3', {}, 'This phone'), h('p', {}, 'What you have sent is kept here and on the frame. On the way it is sealed, and the mailbox between them drops its copy after twelve hours.'), h('button.link', { onclick: async () => { if (await ask('Forget this frame?', 'This removes the key and everything saved on this phone. The frame keeps what it has. You will need its code to come back.', 'Forget it')) { await pushOff().catch(() => {}); await store.wipe(); location.replace(location.pathname + location.search); } } }, 'Forget this frame')))));
}
function remind(rule) { const t = new Date(); t.setDate(t.getDate() + 3); t.setHours(19, 15, 0, 0); const f = x => x.toISOString().replace(/[-:]|\.\d+/g, ''), l = new Date(t - t.getTimezoneOffset() * 6e4).toISOString().replace(/[-:]|\.\d+Z/g, ''); const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Grace Frame//EN', 'BEGIN:VEVENT', 'UID:' + newId() + '@graceframe', 'DTSTAMP:' + f(new Date()), 'DTSTART:' + l, 'DURATION:PT10M', 'RRULE:FREQ=' + rule, 'SUMMARY:Something small for the frame', 'DESCRIPTION:' + location.origin + location.pathname, 'TRANSP:TRANSPARENT', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT0M', 'DESCRIPTION:Something small for the frame', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'), a = h('a', { href: URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })), download: 'grace-frame-reminder.ics' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

// ------------------------------------------------------------------- shell
function lineText() { if (demo) return 'Demo. Nothing is sent.'; if (!heardAt) return 'Waiting to hear from the frame'; const o = now() - heardAt; return o < 1800 ? 'The frame is there' : 'Last heard ' + ago(o); }
function topLine() { const s = $('.top span'); if (s) s.textContent = lineText(); }
function shell(body) { const t = (k, i, l) => h('button', { 'aria-current': tab === k && 'page', onclick: () => go(k) }, icon(i), l); return h('div', {}, h('div.col.top', {}, h('b', {}, 'Grace Frame'), h('span', {}, lineText())), body, h('nav.tabs', { 'aria-label': 'Sections' }, t('make', 'make', 'Make'), t('sent', 'sent', 'Sent'), t('frame', 'frame', 'Frame'))); }
function go(k) { const same = tab === k; tab = k; ({ make: () => drawMake(), sent: drawSent, frame: drawFrame })[k](); if (!same) scrollTo(0, 0); }

async function begin(key) {
  await store.set('key', key); line = await connect(key); [frame, heardAt] = [await store.get('frame') ?? null, await store.get('heard') ?? 0]; items = await store.all(); const saved = await store.get('draft'); if (saved) d = { ...FRESH(), ...saved, photo: { ...FRESH().photo, ...saved.photo } }; if (d.at && d.at < now()) d.at = 0;
  go('make'); let since = await store.get('since') ?? '';
  const pull = line.poll.bind(line); line.poll = async (s, f) => { const n = await pull(s, f); if (n !== since) { since = n; await store.set('since', n); } return n; }; line.listen(since, m => heard(m)); hello(); flush(); setInterval(topLine, 30000);
}
if (demo && parent === window) { const { openHub, DemoFrame } = await import('../studio/demo.js'); openHub(); new DemoFrame({ show: f => new Promise(r => setTimeout(r, (seconds(f) ?? 6) * 1000)), idle() {} }).start(); }
const key = demo ? (await import('../studio/demo.js')).DEMO_KEY : await findKey(store);
if (key) begin(key); else root.replaceChildren(h('div.col', {}, h('div.top', {}, h('b', {}, 'Grace Frame'), h('span', {})), pairScreen('him', begin)));

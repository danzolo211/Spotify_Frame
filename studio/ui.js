// ui.js: what both phone apps share. A picture that behaves like the glass, a small
// store, pairing, and a few helpers. No framework and no build step: these files
// have to still make sense, and still run, years from now.
import { decode, encode, FLAG } from './reel.js';
import { Line, readKey } from './line.js';
import { Ink } from './ink.js';

export const $ = s => document.querySelector(s);
export function h(tag, props = {}, ...kids) {
  const [t, ...cls] = tag.split('.'), e = document.createElement(t || 'div'); if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) { if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v; else e.setAttribute(k, v === true ? '' : v); }
  e.append(...kids.flat(9).filter(k => k != null && k !== false)); return e;
}
const ICON = {
  make: 'M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19l-4 1zM14.5 6.5l3 3', sent: 'M3 6h18v12H3zM3 7l9 6 9-6', frame: 'M4 4h16v16H4zM8 8h8v8H8z', heart: 'M12 20C5 15 3 12 3 8.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 9 1.5C21 12 19 15 12 20z', play: 'M8 5l11 7-11 7z', tree: 'M12 21v-9M12 15l-4-3M12 13l4-3M12 3a6 6 0 0 1 5 9 5 5 0 0 1-10 0 6 6 0 0 1 5-9z', cog: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0', close: 'M6 6l12 12M18 6L6 18', photo: 'M4 6h16v13H4zM4 16l5-5 4 4 3-3 4 4M15 10h.01', draw: 'M3 17c4-9 6-9 6-4s3 5 5 0 4-4 7-2', shuffle: 'M4 7h4l8 10h4M4 17h4l2-2.5M14 9.5L16 7h4M18 5l2 2-2 2M18 15l2 2-2 2', undo: 'M8 5L4 9l4 4M4 9h9a6 6 0 0 1 0 12h-2', trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13', save: 'M6 4h12v16l-6-5-6 5z', share: 'M12 15V4M8 7l4-4 4 4M5 12v8h14v-8' };
export function icon(n, size = 22) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('aria-hidden', 'true'); s.classList.add('icon', 'i-' + n); p.setAttribute('d', ICON[n]); s.append(p); return s; }

// ------------------------------------------------------------ the glass
const PAPER = [236, 236, 230], INK = [34, 36, 35], MIX = [0, .30, .66, 1];
const FULL = 1240, PART = 455;                   // the panel's documented refresh times, in ms
export const still = matchMedia('(prefers-reduced-motion: reduce)');
export class Glass {
  constructor(canvas) { this.c = canvas; canvas.width = 400; canvas.height = 300; canvas.setAttribute('role', 'img'); this.x = canvas.getContext('2d'); this.d = this.x.createImageData(400, 300); this.t = new Float32Array(120000); this.run = 0; this.paint(); }
  paint() { const { data } = this.d; for (let i = 0; i < 120000; i++) { const t = this.t[i], o = i * 4; for (let k = 0; k < 3; k++) data[o + k] = PAPER[k] + (INK[k] - PAPER[k]) * t; data[o + 3] = 255; } this.x.putImageData(this.d, 0, 0); }
  static tones(film, n = film.frames.length - 1) { const t = new Float32Array(120000); if (film.grey && n === film.frames.length - 1) for (let i = 0; i < 120000; i++) t[i] = MIX[film.grey[i >> 2] >> (6 - (i & 3) * 2) & 3]; else { const b = film.frames[n].bits; for (let i = 0; i < 120000; i++) t[i] = b[i >> 3] >> (7 - (i & 7)) & 1; } return t; }
  rest(film, n) { this.run++; this.t = Glass.tones(film, n); this.paint(); }
  blank() { this.run++; this.t.fill(0); this.paint(); }
  async to(goal, ms, run, flash) {
    const from = this.t.slice(), t0 = performance.now();
    for (;;) { const now = await new Promise(requestAnimationFrame); if (run !== this.run) return false; const u = Math.min(1, (now - t0) / ms);
      // A whole-page refresh passes softly through its negative, then through white.
      if (flash) for (let i = 0; i < 120000; i++) this.t[i] = u < .4 ? from[i] + (.62 - from[i] * .5 - from[i]) * (u / .4) : u < .7 ? (.62 - from[i] * .5) * (1 - (u - .4) / .3) : goal[i] * ((u - .7) / .3);
      else { const v = Math.min(1, u * 1.6); for (let i = 0; i < 120000; i++) this.t[i] = from[i] + (goal[i] - from[i]) * v; }
      if (u === 1) this.t.set(goal); this.paint(); if (u === 1) return true; }
  }
  // Play it as the frame will: every page a full refresh, every change a partial one.
  async play(film, { onframe, motion = true } = {}) {
    const run = ++this.run; if (still.matches || !motion) { const ok = await this.to(Glass.tones(film), FULL, run, !still.matches); return ok; }
    for (let n = 0; n < film.frames.length; n++) { const f = film.frames[n], last = n === film.frames.length - 1; onframe?.(n);
      if (!await this.to(Glass.tones({ frames: film.frames }, n), f.kind ? PART : FULL, run, !f.kind)) return false;
      const wait = Math.min(f.hold, film.pages ? 5 : 60) * 1000; if (wait) await new Promise(r => setTimeout(r, wait)); if (run !== this.run) return false;
      if (last && film.grey && !await this.to(Glass.tones(film), 2600, run, true)) return false; }
    return true;
  }
}
export const seconds = film => film.pages ? null : Math.round(film.frames.reduce((s, f) => s + f.hold + (f.kind ? PART : FULL) / 1000, film.grey ? 2.6 : 0));
export function thumb(film, w = 200) { const g = new Glass(document.createElement('canvas')); g.rest(film); const c = h('canvas.thumb', { 'aria-hidden': 'true' }); c.width = w; c.height = w * .75; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(g.c, 0, 0, w, w * .75); return c; }
export const isMoving = film => film.frames.length > 1;

// ------------------------------------------------------------- keeping
const demoName = new URLSearchParams(location.search).has('demo') ? '-demo' : '';
export const demo = !!demoName;
export function openStore(name) {
  const db = new Promise((ok, no) => { const r = indexedDB.open('graceframe-' + name + demoName, 1); r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('items', { keyPath: 'id' }); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const go = (s, mode, f) => db.then(d => new Promise((ok, no) => { const t = d.transaction(s, mode), q = f(t.objectStore(s)); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); }));
  return { get: k => go('kv', 'readonly', s => s.get(k)), set: (k, v) => go('kv', 'readwrite', s => v === undefined ? s.delete(k) : s.put(v, k)), all: () => go('items', 'readonly', s => s.getAll()), put: i => go('items', 'readwrite', s => s.put(i)), drop: id => go('items', 'readwrite', s => s.delete(id)), wipe: async () => { await go('kv', 'readwrite', s => s.clear()); await go('items', 'readwrite', s => s.clear()); } };
}

// ---------------------------------------------------------------- words
const sameDay = (a, b) => a.toDateString() === b.toDateString();
export function when(unix, { short = false } = {}) {
  const d = new Date(unix * 1000), n = new Date(), y = new Date(n - 864e5), m = new Date(+n + 864e5), t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (sameDay(d, n)) return (short ? '' : 'today at ') + t; if (sameDay(d, y)) return short ? 'yesterday' : 'yesterday at ' + t; if (sameDay(d, m)) return 'tomorrow at ' + t;
  const far = Math.abs(d - n) > 6 * 864e5, day = d.toLocaleDateString([], far ? { month: 'short', day: 'numeric', ...(d.getFullYear() !== n.getFullYear() && { year: 'numeric' }) } : { weekday: 'long' }); return short ? day : `${day} at ${t}`;
}
export const ago = s => s < 90 ? 'just now' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 129600 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago';
export function toast(text, { act, label } = {}) { $('.toast')?.remove(); const t = h('div.toast', { role: 'status' }, text, act && h('button.link', { onclick: () => { act(); t.remove(); } }, label)); document.body.append(t); setTimeout(() => t.remove(), act ? 7000 : 3600); }
export function sheet(title, ...kids) {
  const back = document.activeElement, d = h('dialog.sheet', { 'aria-label': title, onclose: () => { d.remove(); d.onshut?.(); back?.focus?.({ preventScroll: true }); }, onclick: e => { if (e.target === d) d.close(); } }, h('div.sheet-in', {}, h('header', {}, h('h2', {}, title), h('button.round', { 'aria-label': 'Close', onclick: () => d.close() }, icon('close'))), ...kids));
  document.body.append(d); d.showModal(); return d;
}
export const ask = (title, text, yes) => new Promise(ok => { let v = false; const d = sheet(title, h('p', {}, text), h('div.row', {}, h('button.btn.plain', { onclick: () => d.close() }, 'Never mind'), h('button.btn', { onclick: () => { v = true; d.close(); } }, yes))); d.onshut = () => ok(v); });
export function choice(name, value, options, on) { const box = h('div.chips', { role: 'radiogroup', 'aria-label': name }); const draw = v => box.replaceChildren(...options.map(([k, label]) => h('button.chip', { type: 'button', role: 'radio', 'aria-checked': String(k === v), onclick: () => { draw(k); on(k); } }, label))); draw(value); box.pick = draw; return box; }
export const toggle = (label, note, value, on) => { const i = h('input', { type: 'checkbox', role: 'switch', checked: !!value, onchange: () => on(i.checked) }); return h('label.toggle', {}, h('span', {}, h('b', {}, label), note && h('small', {}, note)), i); };

// -------------------------------------------------------------- pairing
export const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let offer = null; addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; dispatchEvent(new Event('installable')); });
export function installCard() {
  if (installed || demo) return null;
  if (iPhone) return h('section.card.install', {}, h('h3', {}, 'Keep it on your Home Screen'), h('p', {}, 'In Safari, tap Share, then \u201cAdd to Home Screen\u201d. It opens like an app, and it is the only way an iPhone will let it send you a quiet nudge.'));
  const c = h('section.card.install', { hidden: !offer }, h('h3', {}, 'Keep it on your Home Screen'), h('p', {}, 'It opens like an app and works without a signal.'), h('button.btn', { onclick: async () => { await offer?.prompt(); offer = null; c.hidden = true; } }, 'Add it')); addEventListener('installable', () => { c.hidden = false; }); return c;
}
// The key arrives in the part of a link that browsers never send to a server.
export async function findKey(store) {
  const fromLink = readKey(location.hash); let key = await store.get('key');
  if (fromLink && fromLink !== key) { if (!key || await ask('Pair with a different frame?', 'This phone already belongs to a frame. The link you opened is for another one.', 'Use the new one')) { if (key) await store.wipe(); await store.set('key', key = fromLink); } }
  // An iPhone gives an installed app its own empty storage, so until it is installed the
  // link keeps its key: that is what the new icon will open.
  if (location.hash && (installed || !iPhone)) history.replaceState(null, '', location.pathname + location.search); return key;
}
export function pairScreen(who, done) {
  const note = h('p.fine', { role: 'status' }), video = h('video', { muted: true, playsInline: true, hidden: true }), field = h('input', { placeholder: 'Paste the link or code', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': 'Link or code' });
  let stream, on = false; const stop = () => { on = false; stream?.getTracks().forEach(t => t.stop()); video.hidden = true; };
  const take = t => { const k = readKey(t); if (!k) return false; stop(); done(k); return true; };
  const scan = async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } }); } catch { note.textContent = 'The camera is not available here. You can paste the code instead.'; return; }
    video.srcObject = stream; video.hidden = false; await video.play(); on = true; const { default: jsQR } = await import('./vendor/jsqr.js'), c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    while (on) { await new Promise(r => setTimeout(r, 160)); if (!video.videoWidth) continue; const k = Math.min(1, 900 / Math.max(video.videoWidth, video.videoHeight)); c.width = video.videoWidth * k; c.height = video.videoHeight * k; x.drawImage(video, 0, 0, c.width, c.height); const m = x.getImageData(0, 0, c.width, c.height), r = jsQR(m.data, m.width, m.height, { inversionAttempts: 'dontInvert' }); if (r && !take(r.data)) note.textContent = 'That is a code, but not this frame\u2019s.'; }
  };
  return h('section.pair', {}, h('h1', {}, who === 'him' ? 'Meet the frame' : 'Your frame has something to tell you'), h('p', {}, 'On the same Wi-Fi as the frame, open ', h('a', { href: 'http://graceframe.local/', target: '_blank', rel: 'noopener' }, 'graceframe.local'), ', choose Moments, and tap \u201c', who === 'him' ? 'For the person who sends' : 'For the person who lives here', '\u201d. A square code appears on the glass. Point this phone at it.'), video, h('button.btn.big', { onclick: scan }, 'Scan the code'), h('div.paste', {}, field, h('button.btn.plain', { onclick: () => { if (!take(field.value)) note.textContent = 'That does not look like a frame\u2019s code.'; } }, 'Use it')), note, h('p.fine', {}, 'The code is the only key. It stays on this phone, and nothing is readable without it. If the frame\u2019s small button is within reach, holding it for four seconds also shows a code, and holding it again shows the other one.'));
}

// ------------------------------------------------------------ the line
export async function connect(key) { if (demo) { const { demoOptions } = await import('./demo.js'); return Line.open(key, demoOptions()); } return Line.open(key); }
export async function pushState() { return 'PushManager' in globalThis && 'serviceWorker' in navigator && 'Notification' in globalThis ? { can: true, on: Notification.permission === 'granted' && !!(await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) } : { can: false }; }
export async function pushOn(vapid) {
  if (await Notification.requestPermission() !== 'granted') throw Error('Your phone said no to notifications. You can change that in its settings.');
  const reg = await navigator.serviceWorker.ready, key = Uint8Array.from(atob(vapid.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); let s = await reg.pushManager.getSubscription();
  if (s && s.options.applicationServerKey && String(new Uint8Array(s.options.applicationServerKey)) !== String(key)) { await s.unsubscribe(); s = null; }
  s ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); return s.endpoint;
}
export async function pushOff() { const s = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription(); await s?.unsubscribe(); }
export function worker() { if (demo || !('serviceWorker' in navigator)) return; navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {}); navigator.storage?.persist?.().catch(() => {}); }
export function wall() { const t = new Date().getHours(); document.documentElement.dataset.light = t < 6 || t >= 21 ? 'night' : t < 10 ? 'morning' : t >= 17 ? 'evening' : 'day'; }
export async function picture(film) { const g = new Glass(document.createElement('canvas')); g.rest(film); const c = document.createElement('canvas'); c.width = 1200; c.height = 900; const x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(g.c, 0, 0, 1200, 900); const b = await new Promise(r => c.toBlob(r, 'image/png')), f = new File([b], 'grace-frame.png', { type: 'image/png' }); if (navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f] }).catch(() => {}); const a = h('a', { href: URL.createObjectURL(b), download: f.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
export { decode, encode, Ink, FLAG };

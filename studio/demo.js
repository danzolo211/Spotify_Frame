// demo.js: a stand-in frame and relay that live in the browser. Nothing leaves the
// page. It keeps the real frame's manners (one moment at a time, waits its turn,
// says so truthfully) and turns pages at the real speed.
import { Line, unpack, pack, newId, now, b64 } from './line.js';
import { decode } from './reel.js';
export const DEMO_KEY = b64(new Uint8Array(32).fill(7));
const hub = () => { let w = globalThis.window; try { while (w.parent !== w && w.parent.graceHub !== undefined) w = w.parent; } catch {} return w; };
export function openHub() { const w = globalThis.window ?? globalThis; w.graceHub ??= { topics: new Map(), ears: new Set(), n: 0 }; return w.graceHub; }
const H = () => { const w = hub(); return w.graceHub ?? openHub(); };
export function demoOptions(flip = false) {
  return { flip, relays: ['https://demo.invalid'], fetch: async (url, o = {}) => { const g = H(), [, t, rest] = new URL(url).pathname.split('/'), l = g.topics.get(t) ?? []; if (o.method === 'POST') { l.push({ id: 'm' + ++g.n, event: 'message', message: o.body }); g.topics.set(t, l); setTimeout(() => g.ears.forEach(e => e(t)), 60); return { ok: true, status: 200 }; } void rest; const since = new URL(url).searchParams.get('since'), k = l.findIndex(m => m.id === since); return { ok: true, status: 200, text: async () => l.slice(k + 1).map(m => JSON.stringify(m)).join('\n') }; },
    source: (topic, on) => { const g = H(), ear = t => { if (t === topic) on(); }; g.ears.add(ear); return { readyState: 1, close: () => g.ears.delete(ear) }; } };
}
export class DemoFrame {
  constructor({ show, idle }) { this.show = show; this.idle = idle; this.items = []; this.set = { quiet: [22, 7], night: true, memories: true, visits: false }; this.busy = null; this.seen = ''; }
  async start() { openHub(); this.line = await Line.open(DEMO_KEY, demoOptions(true)); this.line.listen('', m => m.item ? this.take(m.item) : this.obey(m.json)); setInterval(() => this.tick(), 500); return this; }
  tell(o) { return this.line.tell(o); }
  async take(item) { const { meta, reel } = unpack(item); if (this.items.some(i => i.id === meta.id)) return this.tell({ e: 'got', i: meta.id }); try { const film = await decode(reel); this.items.push({ ...meta, reel, film, d: 0, heart: false }); await this.tell({ e: 'got', i: meta.id }); this.tick(); } catch (e) { this.tell({ e: 'refused', i: meta.id, why: String(e.message).replace('reel: ', '') }); } }
  async tick() { if (this.busy) return; const i = this.items.find(i => !i.d && (i.s ?? 0) <= now()); if (i) await this.present(i, true); }
  async present(i, first) { this.busy = i; this.current = i; await this.show(i.film, i); if (first) { i.d = now(); await this.tell({ e: 'shown', i: i.id, d: i.d }); } setTimeout(() => { this.busy = null; }, first ? 4000 : 500); }
  heart(i, on = !i.heart) { i.heart = on; this.show(i.film, i, true); return this.tell({ e: 'heart', i: i.id, on: on ? 1 : 0 }); }
  async obey(c) { const i = this.items.find(x => x.id === c.i); switch (c.c) {
    case 'hello': case 'set': if (c.c === 'set') for (const k in this.set) if (c[k] !== undefined) this.set[k] = c[k]; return this.tell({ e: 'state', v: '3.0.0', up: 86400, ...this.set, asleep: false, motion: true, grey: true, name: 'Grace', tz: '', key: '', push: [false, false], n: this.items.length, now: this.current?.id ?? '', list: this.items.map(x => x.d ? { i: x.id, d: x.d, m: x.m, k: x.k, x: x.x, h: x.heart } : { i: x.id, s: x.s ?? 0 }).reverse() });
    case 'heart': return i?.d && this.heart(i, !!c.on); case 'play': return i?.d && !this.busy && this.present(i, false);
    case 'cancel': if (i && !i.d) { this.items = this.items.filter(x => x !== i); return this.tell({ e: 'gone', i: i.id }); } return;
    case 'remove': if (i) { this.items = this.items.filter(x => x !== i); if (this.current === i) { this.current = null; this.idle(); } return this.tell({ e: 'gone', i: i.id }); } return;
    case 'fetch': for (const id of c.i.slice(0, 6)) { const x = this.items.find(x => x.id === id && x.d); if (x) await this.line.sendItem(pack({ id: x.id, k: x.k, m: x.m, x: x.x }, x.reel)); } } }
}
export { newId };

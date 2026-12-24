// frame.mjs: one simulated Grace Frame. `new Frame({ bin, data })`, then run, look, poke.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync, cpSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { World } from './world.mjs';

export const EPOCH = Date.UTC(2026, 5, 10, 14, 0, 0) / 1000;       // a Wednesday, ten in the morning, Eastern
const open = new Set();
export const closeAll = () => { for (const f of open) { f.p?.kill('SIGKILL'); f.clean(); } open.clear(); };
process.on('exit', closeAll);
export class Frame {
  constructor({ bin = process.env.GF_TWIN, data = new URL('../Spotify_Frame/data', import.meta.url).pathname, world = new World(), epoch = EPOCH, nvs = {}, cfg = {}, dir } = {}) {
    this.bin = bin; this.world = world; this.epoch = epoch; this.cfg = cfg; this.elapsed = 0; this.restarts = []; this.events = []; this.now = 0; this.refreshes = [];
    this.dir = dir ?? mkdtempSync(join(tmpdir(), 'gf-')); if (!dir) { mkdirSync(join(this.dir, 'fs')); mkdirSync(join(this.dir, 'nvs')); cpSync(data, join(this.dir, 'fs'), { recursive: true }); for (const [ns, kv] of Object.entries({ gf_fallback: { wifi_ssid: 'Twin Wi-Fi', wifi_pass: 'correct horse', sp_id: 'client-id-0000', sp_secret: 'secret-0000000', sp_refresh: 'refresh-0000000' }, ...nvs })) this.nvsSet(ns, kv); }
    world.relay.clock = () => this.time(); open.add(this);
  }
  nvsSet(ns, kv) { const f = join(this.dir, 'nvs', ns), o = existsSync(f) ? JSON.parse(readFileSync(f)) : {}; for (const [k, v] of Object.entries(kv)) o[k] = (Buffer.isBuffer(v) ? v : typeof v === 'boolean' ? Buffer.from([+v]) : Buffer.from(String(v))).toString('base64'); writeFileSync(f, JSON.stringify(o)); }
  time() { return Math.floor(this.epoch + (this.elapsed + this.now) / 1000); }
  async start(extra = {}) {
    const cfg = { dir: this.dir, epoch: Math.floor(this.epoch + this.elapsed / 1000), seed: this.restarts.length + 7, ...this.cfg, ...extra };
    this.now = 0; this.p = spawn(this.bin, [JSON.stringify(cfg)], { stdio: ['pipe', 'pipe', 'inherit'] }); this.queue = []; this.wait = null; this.dead = false;
    createInterface({ input: this.p.stdout }).on('line', l => { const e = JSON.parse(l); this.wait ? (this.wait(e), this.wait = null) : this.queue.push(e); });
    this.p.on('exit', (code, sig) => { this.dead = true; const e = { ev: 'exit', code, sig }; this.wait ? (this.wait(e), this.wait = null) : this.queue.push(e); }); this.p.stdin.on('error', () => {}); return this;
  }
  next() { return this.queue.length ? Promise.resolve(this.queue.shift()) : new Promise(r => { this.wait = r; }); }
  tell(o) { this.p.stdin.write(JSON.stringify(o) + '\n'); }
  async until(kind) {
    for (;;) {
      const e = await this.next(); if (e.now) this.now = e.now; if (e.ev === kind) return e;
      if (e.ev === 'http') { this.now = Math.max(this.now, e.at); let r = this.world.answer({ ...e, at: this.elapsed + e.at }) ?? { s: 404 }; this.world.onhttp?.(e, r); if (r.b !== undefined) r = { ...r, b: Buffer.from(r.b).toString('base64') }; this.tell(r); }
      else if (e.ev === 'restart') { this.restarts.push({ at: this.elapsed + this.now, time: this.time() }); this.restarted = true; }
      else if (e.ev === 'exit') { if (this.restarted) { this.restarted = false; const left = this.target - this.now; this.elapsed += this.now + 400; await this.start({ reset: 3, record: this.recording }); if (kind === 'ran' && left > 400) { this.target = left - 400; this.tell({ c: 'run', ms: this.target }); continue; } return { ev: kind, restarted: true }; } throw Error(`the frame crashed (${e.code ?? e.sig}) after ${(this.now / 1000).toFixed(1)} s`); }
      else if (e.ev === 'refresh') this.refreshes.push({ ...e, at: this.elapsed + e.at }); else this.events.push({ ...e, at: this.elapsed + this.now });
    }
  }
  async run(ms) { for (let left = ms; left > 0;) { const n = Math.min(left, 3600000); this.target = this.now + n; this.tell({ c: 'run', ms: n }); await this.until('ran'); left -= n; } return this; }
  async web(m, p, body, headers = {}) { const [path, q] = p.split('?'), a = Object.fromEntries(new URLSearchParams(q)); if (body !== undefined) a.plain = typeof body === 'string' ? body : JSON.stringify(body); this.tell({ c: 'web', m, p: path, a, h: { 'Content-Type': 'application/json', Host: 'graceframe.local', ...headers } }); const e = await this.until('web'); await this.until('ran'); const b = Buffer.from(e.b ?? '', 'base64'); return { status: e.s, type: e.t, headers: e.h ?? {}, body: b, get json() { return JSON.parse(b); }, get text() { return b.toString(); } }; }
  get status() { return this.web('GET', '/api/status').then(r => r.json); }
  async glass() { this.tell({ c: 'glass' }); const e = await this.until('glass'); const raw = Buffer.from(e.b, 'base64'), px = new Uint8Array(120000); for (let i = 0; i < 120000; i++) px[i] = raw[i >> 2] >> (6 - (i & 3) * 2) & 3; return { ...e, b: undefined, px, w: 400, h: 300, grey: true, greys: e.grey }; }
  async set(o) { if ('record' in o) this.recording = o.record; this.tell({ c: 'set', ...o }); await this.until('ran'); }
  async record(on = true) { await this.set({ record: on }); }
  // pull the plug: whatever was not on flash is gone
  async cut(offFor = 5000) { this.tell({ c: 'cut' }); await this.until('ran'); await new Promise(r => this.dead ? r() : this.p.once('exit', r)); this.elapsed += this.now + offFor; this.queue = []; }
  async stop() { if (!this.dead) { this.p.stdin.end(); this.p.kill('SIGKILL'); } open.delete(this); }
  clean() { rmSync(this.dir, { recursive: true, force: true }); }
}

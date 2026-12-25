// world.mjs: the internet, as the frame sees it. No real service is ever contacted.
import { readFileSync } from 'node:fs';
const here = new URL('.', import.meta.url).pathname;

// A song, a playlist, a listener. Times are the frame's own virtual milliseconds.
export class Spotify {
  constructor() { this.playing = false; this.track = null; this.at = 0; this.pos = 0; this.mode = 'ok'; this.polls = 0; this.tokens = 0; this.device = true; this.jitter = () => 0; }
  play(track, now, pos = 0) { this.track = track; this.playing = true; this.at = now; this.pos = pos; }
  pause(now) { this.pos = this.progress(now); this.at = now; this.playing = false; }
  resume(now) { this.at = now; this.playing = true; }
  seek(now, pos) { this.pos = pos; this.at = now; }
  progress(now) { return this.track ? Math.min(this.track.ms, Math.max(0, this.pos + (this.playing ? now - this.at : 0))) : 0; }
  answer(url, now, req) {
    if (url.includes('accounts.spotify.com')) { this.tokens++; if (this.mode === 'revoked') return { s: 400, b: '{"error":"invalid_grant"}' }; return { s: 200, b: JSON.stringify({ access_token: 'token-' + this.tokens, expires_in: 3600 }), l: 260 }; }
    if (url.includes('api.spotify.com')) {
      this.polls++;
      if (this.mode === 'down') return { s: 503, b: '' }; if (this.mode === 'dead') return { s: -1, l: 6000 }; if (this.mode === 'limit') return { s: 429, b: '', h: { 'Retry-After': '20' } }; if (this.mode === 'expired') { this.mode = 'ok'; return { s: 401, b: '' }; } if (this.mode === 'garbage') return { s: 200, b: '{"is_playing": tru' };
      if (!this.track || !this.device) return { s: 204, b: '' };
      const t = this.track; if (this.playing && this.progress(now) >= t.ms) { if (t.next) this.play(t.next, now); else this.playing = false; }
      const q = this.track; return { s: 200, l: 180 + this.jitter(), b: JSON.stringify({ is_playing: this.playing, shuffle_state: false, progress_ms: Math.round(this.progress(now)), device: { name: 'Test phone', type: 'Smartphone', is_active: true, volume_percent: 40 }, item: { id: q.id, name: q.title, duration_ms: q.ms, artists: [{ name: q.artist }], album: { name: q.album, images: [{ url: 'https://i.scdn.co/image/' + q.id, width: 300 }] }, available_markets: Array(180).fill('US') } }) };
    }
    if (url.includes('i.scdn.co')) return { s: 200, b: readFileSync(here + 'cover.jpg'), l: 400 };
  }
}
export class Lyrics { constructor() { this.by = {}; this.mode = 'ok'; } answer(url) { if (!url.includes('lrclib')) return; if (this.mode === 'down') return { s: 500, b: '' }; if (this.mode === 'hang') return { s: -1, l: 9000 }; const t = decodeURIComponent((url.match(/track_name=([^&]*)/) || [])[1] || '').replace(/\+/g, ' '); const l = this.by[t]; return l ? { s: 200, b: url.includes('/search') ? JSON.stringify([l]) : JSON.stringify(l), l: 350 } : { s: 404, b: '{}' }; } }
export const song = (id, title, ms, next) => ({ id, title, artist: 'The Test Pattern', album: 'Fixtures', ms, next });
export function lrc(title, ms, every = 4000) { let s = ''; for (let t = 8000, n = 1; t < ms - 4000; t += every, n++) s += `[${String(t / 60000 | 0).padStart(2, '0')}:${((t % 60000) / 1000).toFixed(2).padStart(5, '0')}] line ${n} of this made up song\n`; return { trackName: title, artistName: 'The Test Pattern', duration: ms / 1000, instrumental: false, syncedLyrics: s, plainLyrics: '' }; }

// A relay that behaves like ntfy: ordered, cached for twelve hours, size limited.
export class Relay {
  constructor(clock = () => Date.now() / 1000, host = 'ntfy.hostux.net') { this.host = host; this.topics = {}; this.clock = clock; this.mode = 'ok'; this.n = 0; this.published = 0; this.listeners = new Set(); this.drop = () => false; }
  publish(topic, message) {
    if (Buffer.byteLength(message) > 4096) return null; this.published++;
    const m = { id: 'm' + String(++this.n).padStart(11, '0'), time: Math.floor(this.clock()), expires: Math.floor(this.clock()) + 43200, event: 'message', topic, message };
    (this.topics[topic] ??= []).push(m); for (const f of this.listeners) f(topic, m); return m;
  }
  since(topic, s) { const now = this.clock(), all = (this.topics[topic] ?? []).filter(m => now - m.time < 43200); if (s === 'all' || !s) return all; if (/^\d+$/.test(s)) return all.filter(m => m.time >= +s); const i = all.findIndex(m => m.id === s); return i < 0 ? all : all.slice(i + 1); }
  answer(url, now, req) {
    const u = new URL(url); if (u.host !== this.host) return; if (this.mode === 'down') return { s: 502, b: '' }; if (this.mode === 'dead') return { s: -1, l: 6000 }; if (this.mode === 'limit') return { s: 429, b: '' };
    if (u.pathname === '/v1/health') return { s: 200, b: '{"healthy":true}' };
    const [, topic, kind] = u.pathname.split('/');
    if (req.m === 'POST' || req.m === 'PUT') { const m = this.publish(topic, Buffer.from(req.b || '', 'base64').toString()); return m ? { s: 200, b: JSON.stringify(m), l: 150 } : { s: 413, b: '' }; }
    if (kind === 'json') return { s: 200, b: this.since(topic, u.searchParams.get('since')).map(m => JSON.stringify(m)).join('\n') + '\n', l: 150 };
  }
}
export class Push { constructor() { this.sent = []; this.status = 201; } answer(url, now, req) { if (!/push\.apple\.com|fcm\.googleapis|push\.services\.mozilla/.test(url)) return; this.sent.push({ url, now, h: req.h, body: req.b }); return { s: this.status, b: '' }; } }
export class World {
  constructor(o = {}) { this.spotify = new Spotify(); this.lyrics = new Lyrics(); this.relay = o.relay ?? new Relay(); this.backup = new Relay(() => this.relay.clock(), 'ntfy.adminforge.de'); this.push = new Push(); this.log = []; this.unknown = []; }
  mail(u, at, req) { return this.relay.answer(u, at, req) ?? this.backup.answer(u, at, req); }      // what a phone sees
  answer(req) { const u = req.u; for (const s of [this.spotify, this.lyrics, this.push, this.relay, this.backup]) { const r = s.answer(u, req.at, req); if (r) return r; } this.unknown.push(u); return { s: 404, b: '' }; }
}

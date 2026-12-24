// stories.js: the illustrated book. Each story is a function of a few plain
// facts (his words, the date, their names) that returns a Film.
//
// House rules, learned from the panel:
//  - Every story ends on a picture worth keeping, with his words whole. Someone who
//    walks in an hour later should understand it without having seen it move.
//  - Prefer adding ink to removing it; erased ink leaves a ghost until the next page.
//  - Two drawings a second is all there is. Hop, pause, look. Never tween.

import { Ink, Path, W, H, pen, ellipse, poly, rect, chain, at, rot, scale, apply, hatch, stipple, hash, rng, lerp, clamp } from './ink.js';
import { sparrow } from './sparrow.js';
import { settable, measure, line, setLine, drawGlyph, wrap, fit, ascent, descent } from './type.js';
import * as World from './world.js';
import { Film } from './reel.js';
const { heart, branch, limb, envelope, bubble, moon, moonPhase, stars, star, rain, snow, leafUmbrella, wire, daisy, grass, seasonOf } = World;

// ------------------------------------------------------------ words
// Lay his words out as large as the space allows, then hand them over a few at a
// time, at the pace someone would write them. Small line-hearts replace emoji.
const HEARTS = /[\u2764\u2665\u2661\u{1F493}-\u{1F49F}\u{1F496}\u{1F9E1}\u{1F90D}\u{1F90E}\u{1F5A4}\u{1FA77}]\ufe0f?/gu;
export function clean(text, face = 'hand') {
  const t = String(text ?? '').replace(HEARTS, '\u2665').replace(/<3/g, '\u2665');
  const parts = t.split('\u2665').map(p => settable(face, p));
  return { text: parts.map(p => p.text).join('\u2665').replace(/[ \t]+/g, ' ').trim(), lost: parts.flatMap(p => p.lost) };
}
export class Words {
  constructor(text, { box = [26, 20, 348, 122], face = 'hand', min = 19, max = 44, align = 'center', valign = 'middle', beats = 11, ink = 1, leading = face === 'hand' ? 1.08 : 1.16, lines = 9 } = {}) {
    const c = clean(text, face); this.ink = ink; this.text = c.text; this.lost = c.lost; this.empty = !c.text;
    // a heart is set as wide as this stand-in
    const S = c.text.replace(/\u2665/g, 'O'), hearts = [...c.text].filter(ch => ch !== '\n' && ch !== ' ').map(ch => ch === '\u2665');
    const f = this.empty ? null : fit(face, S, { w: box[2], h: box[3] }, { min, max, leading, lines });
    this.fits = this.empty || !!f; if (!this.fits) Words.overflow = true; this.glyphs = []; if (!f) { this.beats = 0; return; }
    const a = ascent(face) * f.size, h = a + (f.lines.length - 1) * f.leading;
    const y0 = box[1] + (valign === 'middle' ? (box[3] - h - descent(face) * f.size * .6) / 2 : valign === 'bottom' ? box[3] - h - descent(face) * f.size * .6 : 0) + a;
    let word = 0, n = 0;
    f.lines.forEach((l, i) => {
      const w = measure(face, l, f.size), x = align === 'center' ? box[0] + (box[2] - w) / 2 : box[0];
      for (const g of line(face, l, x, y0 + i * f.leading, f.size, { hand: face === 'hand' ? .9 : 0, seed: 3 + i })) {
        if (g.ch === ' ') { word++; continue; }
        this.glyphs.push({ ...g, word, y: y0 + i * f.leading, heart: hearts[n++] });
      }
      word++;
    });
    this.size = f.size; this.lines = f.lines.length; this.bottom = y0 + (f.lines.length - 1) * f.leading;
    this.left = Math.min(...this.glyphs.map(g => g.x)); this.right = Math.max(...this.glyphs.map(g => g.x + g.w));
    const words = this.glyphs.at(-1).word + 1; this.beats = Math.min(beats, words); this.words = words;
  }
  // k beats of `beats` shown
  draw(ink, k = this.beats) {
    if (this.empty || !this.fits) return;
    const upto = k >= this.beats ? Infinity : Math.round(k / this.beats * this.words);
    for (const g of this.glyphs) if (g.word < upto) {
      if (g.heart) heart(ink, g.x + g.w / 2, g.y - ascent('hand') * this.size * .42, this.size * .25, { a: .1, ink: this.ink });
      else drawGlyph(ink, g, { ink: this.ink, weight: this.size > 34 ? .7 : 0 });
    }
  }
}
// add a writing-on passage to a film: scene(ink, k) draws everything else
const writeOn = (film, words, scene, { hold = .05, from = 1 } = {}) => {
  for (let k = from; k <= words.beats; k++) film.next(i => { scene(i, k); words.draw(i, k); }, hold);
};

// ------------------------------------------------------------- staging
const BR = 252;
const stage = (i, c, o = {}) => branch(i, { y: BR, season: c.season, ...o });
const foot = limb(BR);
const he = (i, x, p = {}) => sparrow(i, 'he', { x, y: foot(x) + 1 - (p.lift || 0), ...p });
const she = (i, x, p = {}) => sparrow(i, 'she', { x, y: foot(x) + 1 - (p.lift || 0), face: -1, ...p });
const hop = { lift: 13, wing: 'up', tail: 10, legs: true };
const motes = (i, pts, v = 1) => { for (const [x, y, r] of pts) heart(i, x, y, r, { a: (x % 7 - 3) / 12, ink: v }); };

// ----------------------------------------------------------- the stories
export const STORIES = {
  hello: {
    title: 'Hello', blurb: 'He lands beside her and says hi.', hint: 'hi, you', max: 90, sample: 'hi, you',
    film(c) {
      const f = new Film(), short = clean(c.text).text.length <= 16, w = new Words(short ? '' : c.text);
      const S = (h, s, extra) => (i, k) => { stage(i, c); h && he(i, ...h); s && she(i, ...s); extra?.(i, k); };
      f.page(S(null, [268, { eye: 'open' }]), 1.2);
      f.next(S(null, [268, { eye: 'look-up', head: -10 }]), .5);
      f.next(S([82, { lift: 96, wing: 'up', tilt: -14, legs: false }], [268, { eye: 'look-up', head: -14 }]), .1);
      f.next(S([116, { lift: 44, wing: 'glide', tilt: -18, tail: 16 }], [268, { eye: 'wide', head: -4 }]), .1);
      f.next(S([138, { crouch: .8, wing: 'fold', tail: 8 }], [268, { eye: 'wide' }]), .4);
      f.next(S([138, {}], [264, { eye: 'open' }]), .5);
      const say = i => short ? bubble(i, clean(c.text).text || 'hi', [150, 162], { side: -1, size: 34, dy: 26, dx: 18 }) : null;
      f.next(S([138, { wing: 'wave', beak: 'open' }], [264, {}], say), .15);
      f.next(S([138, { wing: 'wave2', beak: 'open', eye: 'happy' }], [264, { eye: 'wide' }], say), .15);
      f.next(S([138, { wing: 'wave', beak: 'open', eye: 'happy' }], [264, { eye: 'happy' }], say), .15);
      const rest = S([138, { wing: 'wave2', eye: 'happy', beak: 'open' }], [264, { eye: 'happy', blush: true }], say);
      f.next(rest, .5); writeOn(f, w, rest);
      return f;
    },
  },
  kiss: {
    title: 'A kiss', blurb: 'He leans in. She goes pink, as far as ink allows.', hint: 'Anything, or nothing at all', max: 90, sample: 'one from me, since I can\u2019t be there',
    film(c) {
      const f = new Film(), w = new Words(c.text, { box: [26, 14, 348, 92], max: 38 });
      const S = (h, s, hearts = []) => i => { stage(i, c); he(i, ...h); she(i, ...s); motes(i, hearts); };
      f.page(S([122, {}], [264, {}]), 1.1);
      f.next(S([122, { eye: 'look-up', head: -8 }], [264, {}]), .5);
      f.next(S([136, hop], [264, { eye: 'open' }]), 0);
      f.next(S([150, { crouch: .5 }], [264, { eye: 'wide' }]), .5);
      f.next(S([150, { eye: 'look-down', head: 8 }], [264, { eye: 'look-back' }]), .6);
      f.next(S([154, { tilt: 9, eye: 'closed', beak: 'kiss', neck: [3, 0] }], [250, { eye: 'wide' }]), .1);
      const K = [160, { tilt: 11, eye: 'closed', beak: 'kiss', neck: [4, 1] }];
      f.next(S(K, [246, { eye: 'wide', puff: .4 }], [[206, 132, 8]]), .7);
      f.next(S(K, [246, { eye: 'closed', puff: .8, blush: true }], [[206, 128, 10]]), .4);
      f.next(S(K, [246, { eye: 'happy', puff: 1, blush: true }], [[206, 126, 12], [230, 130, 6]]), .6);
      const rest = S([156, { eye: 'happy', tilt: 4 }], [250, { eye: 'happy', puff: 1, blush: true }], [[204, 126, 13], [230, 131, 6], [184, 138, 5]]);
      f.next(rest, .5); writeOn(f, w, rest);
      return f;
    },
  },
  letter: {
    title: 'A letter', blurb: 'He carries your envelope in. It opens, and your words write themselves.', hint: 'What do you want to tell her?', max: 220, sample: 'I hope today is gentle with you. Call me when you\u2019re home?',
    film(c) {
      const f = new Film(), w = new Words(c.text, { box: [26, 14, 348, 132], max: 40, beats: 14 });
      const carry = (ink, t) => envelope(ink, t[0] - 1, t[1] + 14, 46, { a: .12 });
      const S = (h, s, e) => i => { stage(i, c); s && she(i, ...s); h && he(i, ...h); e && envelope(i, 196, foot(196) - 15, 48, e); };
      f.page(S(null, [282, { eye: 'closed' }]), 1.1);
      f.next(S([60, { lift: 112, wing: 'down', tilt: -10, legs: false, hold: carry }], [282, { eye: 'closed' }]), .05);
      f.next(S([94, { lift: 62, wing: 'up', tilt: -12, legs: false, hold: carry }], [282, { eye: 'open', head: -6 }]), .05);
      f.next(S([116, { lift: 18, wing: 'glide', tilt: -14, tail: 14, hold: carry }], [282, { eye: 'wide', head: -4 }]), .05);
      f.next(S([124, { crouch: .6, hold: carry }], [282, { eye: 'wide' }]), .5);
      f.next(S([118, { tilt: 14, head: 16, eye: 'look-down' }], [282, { eye: 'look-down', head: 6 }], {}), .5);
      f.next(S([112, { eye: 'open' }], [282, { eye: 'look-down', head: 12, tilt: 6 }], {}), .7);
      f.next(S([112, { eye: 'open' }], [276, { eye: 'look-down', head: 20, tilt: 14 }], { open: .6 }), .15);
      const rest = i => { S([112, { eye: 'happy' }], [282, { eye: 'look-up', head: -8, blush: true }], { open: 1 })(i); if (w.empty) heart(i, 196, 150, 22, { a: .08 }); };
      f.next(rest, .4); writeOn(f, w, rest);
      return f;
    },
  },
  hug: {
    title: 'I\u2019m here', blurb: 'For a hard day. He says nothing, sits close, and puts a wing around her.', hint: 'Optional. Sometimes less is better.', max: 120, sample: 'You don\u2019t have to be okay. I\u2019m here.',
    film(c) {
      const f = new Film(), w = new Words(c.text, { box: [26, 18, 348, 108], max: 36 });
      const sad = { eye: 'look-down', head: 20, puff: .5, face: -1, crouch: .5 };
      const S = (h, s) => i => { stage(i, c); s[1].first ? (she(i, ...s), he(i, ...h)) : (he(i, ...h), she(i, ...s)); };
      f.page(S([86, { eye: 'open' }], [254, sad]), 2);
      f.next(S([86, { eye: 'open', head: 8 }], [254, sad]), 1.2);
      f.next(S([112, { ...hop, wing: 'fold', lift: 7 }], [254, sad]), .1);
      f.next(S([128, {}], [254, sad]), .8);
      f.next(S([152, { lift: 6, tail: 6 }], [254, sad]), .1);
      f.next(S([170, { eye: 'look-down', head: 6 }], [254, sad]), 1.1);
      f.next(S([184, { eye: 'closed', wing: 'hug', tilt: 4, head: 6 }], [250, { ...sad, first: 1, eye: 'closed', head: 14 }]), 1);
      const rest = S([186, { eye: 'closed', wing: 'hug', tilt: 7, head: 10 }], [248, { eye: 'closed', head: 8, tilt: 8, puff: .8, first: 1 }]);
      f.next(rest, .8); writeOn(f, w, rest, { hold: .15 });
      return f;
    },
  },
  umbrella: {
    title: 'I\u2019ll hold it', blurb: 'Rain on her, or snow in winter. He goes and finds a leaf.', hint: 'I\u2019ve got you', max: 60, sample: 'I\u2019ve got you',
    film(c) {
      const f = new Film(), w = new Words(c.text, { box: [16, 14, 368, 48], max: 38, lines: 1, min: 18 });
      const winter = c.season === 'winter';   // then it is snow she is standing in
      const S = (ph, h, s, leaf) => i => {
        const m = new Uint8Array(W * H).fill(1);
        if (!w.empty) for (let y = 0; y < 64; y++) for (let x = Math.max(0, w.left - 14 | 0); x < Math.min(W, w.right + 14); x++) m[y * W + x] = 0;
        if (leaf) for (let y = leaf[1] - leaf[2] * .3 | 0; y < BR; y++) { const d = (y - leaf[1]) * .1, half = leaf[2] / 2 + 2; for (let x = Math.max(0, leaf[0] - half - d | 0); x < Math.min(W, leaf[0] + half - d); x++) m[y * W + x] = 0; }
        winter ? snow(i, ph * 1.6, m, 1, 90) : rain(i, ph, m, 1.1);
        for (const [who, a] of [[he, h], [she, s]]) if (a) halo(i, who, a);
        stage(i, c, { twigs: false }); s && she(i, ...s); h && he(i, ...h);
        if (leaf) leafUmbrella(i, leaf[0], leaf[1], leaf[2], leaf[3] || 0);
      };
      const wet = { eye: 'closed', puff: .6, head: 8, crouch: .4 };
      f.page(S(0, null, [272, wet]), .9);
      f.next(S(.3, null, [272, wet]), .1);
      f.next(S(.6, null, [272, { ...wet, eye: 'look-down' }]), .1);
      f.next(S(.9, [70, { lift: 34, wing: 'glide', legs: false, tilt: -8 }], [272, wet], [104, 122, 120, -.2]), 0);
      f.next(S(1.2, [120, { crouch: .4 }], [272, { ...wet, eye: 'open' }], [158, 140, 130]), .3);
      f.next(S(1.5, [146, { lift: 5 }], [268, { eye: 'wide', puff: .4 }], [190, 134, 156]), .1);
      f.next(S(1.8, [160, {}], [262, { eye: 'wide', puff: .2 }], [211, 136, 178]), .5);
      const rest = S(2.1, [164, { eye: 'happy' }], [256, { eye: 'happy', blush: true }], [211, 136, 184]);
      f.next(rest, .4); writeOn(f, w, rest);
      return f;
    },
  },
  flower: {
    title: 'Something growing', blurb: 'He waits by the stem until it opens, then steps back so she sees it first.', hint: 'I\u2019m proud of you', max: 110, sample: 'look what you grew',
    film(c) {
      const f = new Film(), gy = 268, w = new Words(c.text, { box: [18, 16, 210, 118], max: 36 });
      const G = (g, h, s, dx = 0) => i => { grass(i, gy, 0, 400); i.stroke(new Path().M(0, gy + 1).Q(200, gy - 1, 400, gy + 1.5), 1.6);
        daisy(i, 298, gy, 152, g); sparrow(i, 'he', { x: h[0], y: gy + 1 - (h[1].lift || 0), ...h[1] }); s && sparrow(i, 'she', { x: s[0], y: gy + 1 - (s[1].lift || 0), ...s[1] }); };
      f.page(G(0, [206, { eye: 'look-down', head: 10 }]), 1.2);
      f.next(G(.12, [206, { eye: 'look-down', head: 14 }]), .7);
      f.next(G(.22, [206, { eye: 'wide' }]), .7);
      f.next(G(.36, [206, { eye: 'open' }]), .6);
      f.next(G(.5, [206, { eye: 'look-up', head: -8 }]), .8);
      f.next(G(.64, [206, { eye: 'closed', puff: .5 }]), 1.1);
      f.next(G(.64, [206, { eye: 'closed', puff: .5 }], [58, { lift: 6 }]), .1);
      f.next(G(.66, [206, { eye: 'look-back', head: -4 }], [84, {}]), .6);
      f.next(G(.8, [206, { eye: 'look-up', head: -14 }], [92, { eye: 'wide', head: -6 }]), .4);
      const rest = G(1, [192, { eye: 'look-back', head: -6 }], [92, { eye: 'look-up', head: -14, blush: true }]);
      f.next(rest, .5); writeOn(f, w, rest);
      return f;
    },
  },
  missyou: {
    title: 'Miss you', blurb: 'Two birds, one long wire. He shuffles closer.', hint: 'miss you', max: 70, sample: 'miss you',
    film(c) {
      const f = new Film({}), w = new Words(c.text, { box: [26, 34, 348, 74], max: 46 });
      const S = (hx, hp, sx, sp) => i => {
        const a = wire(i, 214, 26), b = wire(i, 238, 30, { weight: 1.1 });
        const pole = i.fill(rect(379, 150, 7, 150)); i.fill(rect(356, 204, 44, 5)); i.fill(rect(356, 228, 44, 4)); for (const x of [361, 393]) { i.fill(ellipse(x, 202, 2.6, 4)); }
        sparrow(i, 'she', { s: .62, face: -1, x: sx, y: a(sx) + 1, ...sp }); sparrow(i, 'he', { s: .62, x: hx, y: a(hx) + 1 - (hp.lift || 0), ...hp }); };
      const away = { face: 1, eye: 'open' };
      f.page(S(42, {}, 306, { face: 1, eye: 'look-down', head: 8 }), 1.8);
      f.next(S(42, { eye: 'open', head: -6 }, 306, { face: 1, eye: 'look-down', head: 8 }), .6);
      for (const [x, l] of [[66, 6], [86, 0], [112, 6], [132, 0]]) f.next(S(x, { lift: l, tail: l }, 306, { face: 1, eye: 'open' }), l ? 0 : .35);
      f.next(S(132, {}, 306, { eye: 'wide' }), .8);
      f.next(S(158, { lift: 6, tail: 6 }, 290, { eye: 'open' }), 0);
      f.next(S(178, {}, 272, { eye: 'open' }), .4);
      const rest = S(184, { eye: 'closed', tilt: 5 }, 236, { eye: 'closed', tilt: 5, puff: .3 });
      f.next(rest, .8); writeOn(f, w, rest, { hold: .2 });
      return f;
    },
  },
  crown: {
    title: 'So proud', blurb: 'He made her a paper crown.', hint: 'You did it!', max: 90, sample: 'You did it. Of course you did.',
    film(c) {
      const f = new Film(), w = new Words(c.text, { box: [18, 14, 364, 92], max: 38 });
      const S = (h, s, cr, sparks = 0) => i => { stage(i, c); const b = she(i, ...s), a = he(i, ...h);
        if (cr === 'beak') crown(i, a.beak[0] + 2, a.beak[1] + 9, 34, .1); else if (cr === 'up') crown(i, 226, 146, 34, -.1); else if (cr) crown(i, b.top[0] + 1, b.top[1] + 9, 36, cr);
        if (sparks) for (let k = 0; k < 7; k++) { const an = -Math.PI * (.08 + k * .14), r0 = 32, r1 = r0 + 5 + sparks * 5 * (k % 2 ? 1 : .6); const [x, y] = [b.top[0], b.top[1] + 4]; i.stroke(new Path().M(x + Math.cos(an) * r0, y + Math.sin(an) * r0).L(x + Math.cos(an) * r1, y + Math.sin(an) * r1), 1.8); } };
      f.page(S([118, { }], [262, {}], 'beak'), 1.1);
      f.next(S([130, { ...hop, wing: 'fold', lift: 8 }], [264, { eye: 'wide' }], 'beak'), .05);
      f.next(S([140, {}], [266, { eye: 'wide' }], 'beak'), .5);
      f.next(S([166, { lift: 34, wing: 'up', legs: false, tilt: -6 }], [262, { eye: 'look-up' }], 'up'), .2);
      f.next(S([150, { crouch: .4 }], [262, { eye: 'closed', crouch: .5 }], .001), .5);
      f.next(S([146, { eye: 'open' }], [262, { eye: 'look-up' }], .16), .6);
      f.next(S([146, { eye: 'happy', wing: 'wave' }], [262, { eye: 'happy', blush: true }], .1, 1), .15);
      f.next(S([146, { eye: 'happy', wing: 'wave2', lift: 6 }], [262, { eye: 'happy', blush: true, puff: .4 }], .1, 2), .15);
      const rest = S([146, { eye: 'happy', wing: 'wave' }], [262, { eye: 'happy', blush: true, puff: .5 }], .1, 2);
      f.next(rest, .4); writeOn(f, w, rest);
      return f;
    },
  },
  celebrate: {
    title: 'Hooray', blurb: 'Bunting spelled out a flag at a time. Good for birthdays.', hint: 'Happy Birthday', max: 26, sample: 'Happy Birthday',
    film(c) {
      if (clean(c.text, 'sc').text.length > 26) Words.overflow = true;
      const f = new Film(), t = (clean(c.text, 'sc').text.replace(/\u2665/g, '') || 'Hooray').slice(0, 26).toUpperCase(), rows = t.length > 9 && / /.test(t) ? splitTwo(t) : [t];
      const flags = []; rows.forEach((r, n) => { const y = rows.length > 1 ? 24 + n * 62 : 44, W0 = Math.min(38, 372 / r.length), x0 = 200 - W0 * r.length / 2; [...r].forEach((ch, k) => ch !== ' ' && flags.push({ ch, x: x0 + (k + .5) * W0, w: W0 - 3, row: n, y })); });
      const string = (i, n) => { const y = rows.length > 1 ? 24 + n * 62 : 44; return x => y + 16 * (1 - ((x - 200) / 210) ** 2); };
      const conf = (i, ph) => { const R = rng(9); for (let k = 0; k < 44; k++) { const x = R() * 400, y = 134 + ((R() * 110 + ph * 22) % 110); if (Math.abs(x - 140) < 52 && y > 150 || Math.abs(x - 258) < 52 && y > 150) continue; const a = R() * 3 + ph; k % 3 ? i.stroke(new Path().M(x, y).L(x + Math.cos(a) * 6, y + Math.sin(a) * 6), 2) : k % 2 ? i.fill(ellipse(x, y, 2.2)) : i.stroke(ellipse(x, y, 2.6), 1.2); } };
      const S = (n, h, s, ph = -1) => i => {
        stage(i, c); rows.forEach((_, r) => { const g = string(i, r), p = new Path().M(-4, g(-4)); for (let x = 4; x <= 404; x += 8) p.L(x, g(x)); i.stroke(p, 1.6); });
        flags.slice(0, n).forEach((q, k) => { const y = string(i, q.row)(q.x), dark = k % 2 === 0, hh = 44, a = (hash(k, 4) - .5) * .1, m = chain(at(q.x, y), rot(a));
          const p = new Path(m).M(-q.w / 2, 0).L(q.w / 2, 0).L(q.w / 2, hh - 8).L(0, hh).L(-q.w / 2, hh - 8).Z(); i.fill(pen(p, 2.2)); i.fill(p, { ink: dark ? 1 : 0 });
          const size = Math.min(31, q.w * .92), w = measure('sc', q.ch, size); for (const g of line('sc', q.ch, q.x - w / 2, y + 28, size)) drawGlyph(i, g, { ink: dark ? 0 : 1, weight: .5 }); });
        if (ph >= 0) conf(i, ph); he(i, ...h); she(i, ...s); };
      const n = flags.length, step = Math.max(1, Math.ceil(n / 8));
      f.page(S(0, [140, { eye: 'look-up' }], [258, {}]), .9);
      let odd = 0; for (let k = step; k < n + step; k += step) { odd ^= 1; f.next(S(Math.min(k, n), [140, { lift: odd ? 10 : 0, wing: odd ? 'up' : 'fold', eye: 'look-up' }], [258, { eye: 'look-up', head: -8 }]), .05); }
      f.next(S(n, [140, { wing: 'wave', beak: 'sing', eye: 'happy' }], [258, { eye: 'wide' }], 0), .1);
      f.next(S(n, [140, { wing: 'wave2', beak: 'sing', eye: 'happy', lift: 8 }], [258, { eye: 'happy', wing: 'wave2', lift: 8 }], .7), .1);
      f.next(S(n, [140, { wing: 'wave', beak: 'sing', eye: 'happy' }], [258, { eye: 'happy', wing: 'wave' }], 1.4), .1);
      f.next(S(n, [140, { wing: 'wave2', eye: 'happy', beak: 'open' }], [258, { eye: 'happy', wing: 'wave', blush: true }], 2.1), .5);
      return f;
    },
  },
  goodnight: {
    title: 'Goodnight', blurb: 'Tonight\u2019s real moon. They settle, and sleep there until morning.', hint: 'Goodnight, love', max: 80, sample: 'Goodnight, love. Sleep well.', dark: true,
    film(c) {
      const f = new Film({ dark: true }), w = new Words(c.text, { box: [22, 22, 238, c.under ? 88 : 104], max: 36, ink: 0, ...c.words }), ph = moonPhase(c.date);
      const S = (h, s, n) => (i, k) => { stars(i, n, 12, [0, 0, 400, 146]); clearBox(i, w, c.under ? 30 : 0); c.moon === false ? i.fill(ellipse(326, 72, 47), { ink: 1 }) : moon(i, 326, 72, 42, ph); if (k === w.beats) c.under?.(i, w); night(i, c, j => { she(j, ...s); he(j, ...h); }); };
      f.page(S([142, {}], [262, {}], 0), 1.2);
      f.next(S([142, { eye: 'look-up', head: -14 }], [262, {}], 10), .8);
      f.next(S([142, { eye: 'look-up', head: -14 }], [262, { eye: 'look-up', head: -10 }], 26), .9);
      f.next(S([156, { lift: 4 }], [262, { eye: 'closed' }], 40), .3);
      f.next(S([170, {}], [252, { eye: 'closed', puff: .5 }], 52), .8);
      const rest = S([174, { eye: 'closed', puff: .7, tilt: 5, head: 10, crouch: .6 }], [240, { eye: 'closed', puff: .9, tilt: 6, head: 12, crouch: .6 }], 60);
      f.next(rest, .8); writeOn(f, w, rest, { hold: .2 });
      return f;
    },
  },
  stars: {
    title: 'Same sky', blurb: 'They look up together. The stars join into a heart.', hint: 'same sky, you and me', max: 60, sample: 'same sky, you and me', dark: true,
    film(c) {
      const f = new Film({ dark: true }), pts = [[200, 126], [168, 104], [142, 76], [144, 44], [170, 28], [200, 50], [230, 28], [257, 42], [260, 74], [234, 102]];
      const w = new Words(c.text, { box: [16, 246, 368, 44], max: 32, min: 17, lines: 1, ink: 0 });
      const S = (n, big, hp = {}, sp = {}) => i => {
        const R = rng(31); for (let k = 0; k < 80; k++) { const x = R() * 400, y = R() * 168, r = R() < .3 ? 1.9 : 1; if (pts.every(p => Math.hypot(p[0] - x, p[1] - y) > 11) && Math.hypot(x - 200, y - 74) > 34) star(i, x, y, r, 0); }
        for (let k = 0; k < n; k++) { const a = pts[k], b = pts[(k + 1) % 10], d = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; i.stroke(new Path().M(a[0] + u[0] * 9, a[1] + u[1] * 9).L(b[0] - u[0] * 9, b[1] - u[1] * 9), 1, { ink: 0 }); }
        pts.forEach(([x, y], k) => star(i, x, y, big ? (k % 3 ? 6 : 8) : 3, 0));
        // a hill, and two small backs on it
        const hill = new Path().M(-10, 252).C(90, 214, 300, 214, 410, 250).L(410, 310).L(-10, 310).Z(); i.stroke(hill, 1.6, { ink: 0 });
        i.fill(hill, { ink: 1 });
        const m = new Ink(); sparrow(m, 'he', { view: 'back', s: .96, x: 168, y: 236, ...hp }); sparrow(m, 'she', { view: 'back', s: .96, x: 232, y: 236, ...sp }); paste(i, m, 1);
      };
      f.page(S(0, 0), 1.6);
      f.next(S(0, 1), .8);
      for (let k = 1; k <= 10; k += k < 4 ? 1 : 2) f.next(S(Math.min(10, k), 1), .12);
      f.next(S(10, 1), .6);
      f.next(S(10, 1, { head: 9 }, { head: -4 }), .4);
      const rest = S(10, 1, { head: 13, x: 173, tilt: 4 }, { head: -15, x: 227, tilt: -4 });
      f.next(rest, .6); writeOn(f, w, rest, { hold: .1 });
      return f;
    },
  },
  morning: {
    title: 'Good morning', blurb: 'The sun comes up behind them.', hint: 'Good morning, sunshine', max: 60, sample: 'Good morning, sunshine',
    film(c) {
      const f = new Film(), w = new Words(c.text, { box: [18, 14, 364, 52], max: 40, lines: 1, min: 20 });
      const S = (up, rays, h, s) => i => { const cx = 200, cy = BR + 40 - up * 118, r = 62;
        if (up > 0) { if (rays) for (let k = 0; k < 25; k++) { const a = Math.PI + k / 24 * Math.PI, r0 = r + 9, r1 = r0 + (k % 2 ? 12 : 26) * rays; i.stroke(new Path().M(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0).L(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1), t => 2.4 - t); }
          i.stroke(ellipse(cx, cy, r), 2); i.fill(ellipse(cx, cy, r - 3), { pat: (x, y) => { const v = (y - (cy - r)) / (2 * r); return ((x + (y >> 1) * 2) % 4 + 4) % 4 === 0 && y % 2 === 0 && v > .1; } }); }
        for (const x of [0]) i.fill(rect(0, BR + 6, 400, 60), { ink: 0 });
        haloPair(i, h, s); stage(i, c); he(i, ...h); she(i, ...s); };
      const zz = { eye: 'closed', puff: .8, crouch: .6, head: 10 };
      f.page(S(0, 0, [120, zz], [282, zz]), 1.3);
      f.next(S(.3, 0, [120, zz], [282, zz]), .6);
      f.next(S(.6, 0, [120, zz], [282, zz]), .6);
      f.next(S(.85, 0, [120, { eye: 'wink', puff: .5 }], [282, zz]), .5);
      f.next(S(1, .5, [120, { eye: 'open', wing: 'up', head: -10 }], [282, zz]), .3);
      f.next(S(1, 1, [120, { eye: 'open' }], [282, { eye: 'wink', puff: .4 }]), .5);
      f.next(S(1, 1, [120, { eye: 'happy', beak: 'sing', head: -16 }], [282, { eye: 'open' }]), .3);
      const rest = S(1, 1, [120, { eye: 'happy', beak: 'sing', head: -14 }], [282, { eye: 'happy', beak: 'open', head: -8 }]);
      f.next(rest, .3); writeOn(f, w, rest);
      return f;
    },
  },
  peek: {
    title: 'Peekaboo', blurb: 'Small, silly, and upside down.', hint: 'psst.', max: 60, sample: 'psst. you\u2019re pretty.',
    film(c) {
      const f = new Film(), w = new Words(c.text, { box: [26, 168, 348, 108], max: 46 });
      // hung from the top edge by turning the page round; his tail end stays out of sight
      const P = (d, pose) => i => { const m = new Ink(); sparrow(m, 'he', { view: 'front', s: 1.5, x: 200, y: 150, legs: false, ...pose });
        const up = Math.round((1 - d) * 128); for (let y = 0; y < 160; y++) { const sy = 128 - y - up; if (sy >= 0) for (let x = 0; x < W; x++) if (m.px[sy * W + W - 1 - x]) i.px[y * W + x] = 1; } };
      f.page(() => {}, 1.6);
      f.next(P(.28, { eye: 'open' }), .9);
      f.next(P(.28, { eye: 'look-back' }), .5);
      f.next(P(.0, {}), .9);
      f.next(P(.72, { eye: 'wide' }), .5);
      f.next(P(1, { eye: 'wide', wing: 'wave' }), .3);
      const rest = P(1, { eye: 'happy', beak: 'open', wing: 'up', blush: true });
      f.next(rest, .4); writeOn(f, w, rest);
      return f;
    },
  },
};

// ------------------------------------------------------------- helpers
function splitTwo(t) { const w = t.split(' '); let best = [t], b = 99; for (let k = 1; k < w.length; k++) { const a = w.slice(0, k).join(' '), z = w.slice(k).join(' '), m = Math.max(a.length, z.length); if (m < b) { b = m; best = [a, z]; } } return best; }
function crown(i, x, y, w, a) { const m = chain(at(x, y), rot(a || 0), scale(w / 36)); const p = new Path(m).M(-17, 0).L(-19, -20).L(-9, -10).L(0, -24).L(9, -10).L(19, -20).L(17, 0).Q(0, 5, -17, 0).Z(); i.fill(pen(p, 3)); i.fill(p, { ink: 0 }); i.stroke(new Path(m).M(-16, -4).Q(0, 1, 16, -4), 1.2); for (const [X, Y] of [[-19, -21], [0, -25], [19, -21]]) i.fill(ellipse(X, Y, 2.8, 2.8, m)); for (const X of [-9, 0, 9]) heart(i, ...apply(m, [X, -6.5 + Math.abs(X) * -.08]), 3.4 * w / 36); }
// white space round a bird so weather and sunbeams never touch the drawing
function halo(i, who, args) { if (!args) return; const m = new Ink(); who(m, ...args); grow(m, 5); for (let n = 0; n < i.px.length; n++) if (m.px[n]) i.px[n] = 0; }
function haloPair(i, h, s) { halo(i, he, h); halo(i, she, s); }
export function grow(m, r) { // flood the outside, keep the inside, then widen
  const { w, h, px } = m, out = new Uint8Array(w * h), q = []; for (let x = 0; x < w; x++) q.push(x, (h - 1) * w + x); for (let y = 0; y < h; y++) q.push(y * w, y * w + w - 1);
  while (q.length) { const n = q.pop(); if (out[n] || px[n]) continue; out[n] = 1; const x = n % w; if (x) q.push(n - 1); if (x < w - 1) q.push(n + 1); if (n >= w) q.push(n - w); if (n < w * (h - 1)) q.push(n + w); }
  const s = px.map((_, n) => out[n] ? 0 : 1); px.fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (s[y * w + x]) for (let d = -r; d <= r; d++) { const e = r - Math.abs(d) * .6 | 0; for (let k = -e; k <= e; k++) { const X = x + k, Y = y + d; if (X >= 0 && Y >= 0 && X < w && Y < h) px[Y * w + X] = 1; } }
}
// Put a drawing made for white paper onto a dark page, with a thin rim of moonlight.
function paste(i, m, rim = 2) {
  const solid = m.clone(); grow(solid, rim); const inner = m.clone(); grow(inner, 0);
  for (let n = 0; n < i.px.length; n++) if (solid.px[n]) i.px[n] = inner.px[n] ? m.px[n] : 0;
}
function night(i, c, birds) { const m = new Ink(); branch(m, { y: BR, season: c.season }); const b = new Ink(); birds(b);
  // branch in outline only: light grain on the dark page
  const solid = m.clone(); grow(solid, 1); for (let n = 0; n < i.px.length; n++) if (solid.px[n]) i.px[n] = m.px[n] ? 1 : 0;
  edge(i, m); paste(i, b, 1); }
function edge(i, m) { const { w, h, px } = m; for (let y = 1; y < h - 1; y++) for (let x = 0; x < w; x++) { const n = y * w + x; if (!px[n] && px[n + w] ) i.px[n] = 0; } }
function clearBox(i, w, below = 0) { if (w.empty || !w.glyphs.length) return; const y0 = Math.max(0, w.glyphs[0].y - w.size | 0), y1 = Math.min(H, w.bottom + 10 + below | 0); for (let y = y0; y < y1; y++) for (let x = Math.max(0, w.left - 8 | 0); x < Math.min(W, w.right + 8); x++) i.px[y * W + x] = 1; }

export function make(kind, { text = '', date = new Date(), season = seasonOf(date), ...rest } = {}) {
  const s = STORIES[kind]; if (!s) throw Error('no story called ' + kind);
  Words.overflow = false; const f = s.film({ text, date, season, ...rest });
  f.lost = !!f.lost || Words.overflow; return f;      // words that did not fit are never dropped quietly
}

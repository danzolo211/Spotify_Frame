// compose.js: one request in, one finished reel out. Runs in a worker on the phone
// and directly in the tests, so both make exactly the same thing.
import { STORIES, make, clean } from './stories.js';
import { CARDS, makeCard, drawn, tree } from './cards.js';
import { encodePhoto, loadFaceFinder } from './photo.js';
import { Film, encode, decode } from './reel.js';

export const KINDS = Object.fromEntries([...Object.entries(STORIES).map(([k, s]) => [k, { ...s, film: undefined, moves: true }]), ...Object.entries(CARDS).map(([k, s]) => [k, { ...s, film: undefined, moves: false }]),
  ['photo', { title: 'A photograph', blurb: 'Developed for the glass, faces first.', hint: 'A few words underneath', max: 90 }], ['drawn', { title: 'By your own hand', blurb: 'Every stroke, in the order you made it.', max: 0 }], ['tree', { title: 'Our tree', blurb: 'A leaf for everything you have sent.', max: 0 }]]);
// The order people reach for them in.
export const SHELF = ['tag', 'hello', 'letter', 'kiss', 'missyou', 'quiet', 'hug', 'umbrella', 'flower', 'crown', 'celebrate', 'morning', 'goodnight', 'stars', 'peek', 'postcard', 'press', 'verse', 'long', 'tree'];

// What a few words seem to be asking for. A suggestion, never a decision.
const EAR = [['celebrate', /\b(happy (birthday|anniversary|new year)|congrat|hooray|merry)/i], ['goodnight', /\b(good ?night|sleep (well|tight)|sweet dreams)\b/i], ['morning', /\bgood morning\b/i], ['crown', /\b(proud of you|you did it|well done|nailed it|you got (it|in))\b/i], ['missyou', /\b(miss (you|u)|wish you were here)\b/i], ['hug', /\b((i'?m|so) sorry|hard day|rough (day|week)|tough|cry|sad|here for you)\b/i], ['umbrella', /\b(got you|rain(y|ing)?|don'?t worry|we'?ll be ok)/i], ['kiss', /\b(kiss|xoxo|smooch)\b/i], ['stars', /\b(stars?|same sky|moon)\b/i], ['flower', /\b(grow|bloom|flower|so far you'?ve come)/i], ['peek', /\b(psst|boo|guess who)\b/i]];
export function suggest(text, now) {
  const t = text.replace(/\u2019/g, "'"); if (t.length > 420) return now === 'long' ? null : 'long';
  const k = EAR.find(([k, r]) => r.test(t) && t.length <= KINDS[k].max)?.[0]; return k && k !== now ? k : null;
}

export async function compose(q) {
  let film, extra = {}; const date = q.date ? new Date(q.date) : new Date(), o = { text: q.text ?? '', date, ...(q.season && { season: q.season }) };
  if (q.kind === 'photo') { const r = await encodePhoto(q.img, q.photo, encode); return { bytes: r.bytes, lost: r.film.lost, dropped: r.film.words.lost, crop: r.film.crop, faces: r.film.faces }; }
  if (q.kind === 'drawn') film = drawn(q.strokes ?? [], { dark: q.dark });
  else if (q.kind === 'tree') { film = new Film(); const n = q.items.length, S = k => i => tree(i, q.items.slice(0, k), { season: q.season, birds: true }); film.page(S(0), .8); for (let k = 1; k <= Math.min(9, n); k++) film.next(S(Math.round(n * k / Math.min(9, n))), .05); }
  else if (STORIES[q.kind]) film = make(q.kind, o); else film = makeCard(q.kind, { ...o, ref: q.ref, name: q.name, face: q.face });
  const bytes = await encode(film); if (q.kind !== 'tree') extra.dropped = clean(q.text ?? '', q.kind === 'long' ? q.face ?? 'typed' : ['press', 'verse'].includes(q.kind) ? 'fell' : 'hand').lost;
  return { bytes, lost: !!film.lost, ...extra };
}
export { decode, loadFaceFinder };

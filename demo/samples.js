// A small invented past, so her side of the demo is not empty.
import { compose } from '../studio/compose.js';
import { newId, now } from '../studio/line.js';
import { decode } from '../studio/reel.js';
export const PAST = [['tag', 'Coffee\u2019s on me Saturday. Wear the green sweater.', 39, 1], ['umbrella', 'I\u2019ve got you', 31, 0], ['postcard', 'Saw a dog in a raincoat and wanted to tell you first.', 24, 1], ['press', 'Of all the rooms in the world, I like the ones you\u2019re in.', 17, 0], ['crown', 'You did it!', 9, 1], ['goodnight', 'Goodnight, love', 4, 0], ['kiss', 'one from me, since I can\u2019t be there', 1, 0]];
export async function sample(frame) { for (const [k, x, days, heart] of PAST) { const t = now() - days * 86400 - 3000, { bytes } = await compose({ kind: k, text: x, name: 'Grace', date: t * 1000 }); frame.items.push({ id: newId(), k, x, m: t, d: t + 60, heart: !!heart, reel: bytes, film: await decode(bytes) }); } frame.current = frame.items.at(-1); await frame.obey({ c: 'hello' }); }

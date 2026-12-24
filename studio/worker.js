import { compose, loadFaceFinder } from './compose.js';
import { findFaces } from './photo.js';
let ready;
const finder = () => ready ??= fetch(new URL('./vendor/facefinder.bin', import.meta.url)).then(r => r.arrayBuffer()).then(loadFaceFinder).catch(() => { ready = null; });
let img = null;                                  // the photograph stays here between tweaks
onmessage = async ({ data: q }) => {
  try {
    if (q.kind === 'faces') { await finder(); img = q.img; postMessage({ n: q.n, faces: findFaces(img) }); return; }
    if (q.kind === 'photo') q.img = img;
    const r = await compose(q); postMessage({ n: q.n, ...r });
  } catch (e) { postMessage({ n: q.n, error: String(e.message ?? e) }); }
};

// The street network (streets.json) and the night lights (lights.json) as they travel. Both are long lists of
// whole numbers. Packed, each kind of number is a list of its own, written as steps from the one before, and
// each list is a string: one printable character for a small step, more for a big one. The server's
// compression does far better on that than on digits and commas (streets 158 KB -> 79 KB on the wire, lights
// 614 KB -> 453 KB). viewer/streets.json and viewer/lights.json stay as they are for the pipeline;
// build_site.sh packs the copies that are served (scripts/pack-streetlife.mjs).

// whole numbers <-> text: base-46 digits, lowest first, in 92 printable characters (no " and no \); a
// character from the upper half means "more digits follow". Negative numbers are folded in (0, -1, 1, -2, ...).
const CHARS = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).filter(c => c !== '"' && c !== '\\').join('');
const DIGIT = new Int8Array(128).fill(-1);
for (let i = 0; i < CHARS.length; i++) DIGIT[CHARS.charCodeAt(i)] = i;

export function toText(list) {
  let s = '';
  for (const v of list) {
    if (!Number.isInteger(v) || Math.abs(v) > 2 ** 40 || Object.is(v, -0)) throw new Error(`packed: ${v} is not a whole number that fits`);
    let u = v < 0 ? -2 * v - 1 : 2 * v;
    while (u >= 46) { s += CHARS[46 + u % 46]; u = Math.floor(u / 46); }
    s += CHARS[u];
  }
  return s;
}
// a character that is not one of ours, or a number cut off half way, is a damaged file and stops the unpacking
// rather than drawing from rubbish
export function fromText(s) {
  const out = [];
  let u = 0, m = 1;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i), d = c < 128 ? DIGIT[c] : -1;
    if (d < 0) throw new Error('packed: a character that does not belong in the text');
    if (m > 2 ** 42) throw new Error('packed: a number too long to be one of ours');
    if (d >= 46) { u += (d - 46) * m; m *= 46; } else { u += d * m; out.push(u % 2 ? -(u + 1) / 2 : u / 2); u = 0; m = 1; }
  }
  if (m !== 1) throw new Error('packed: the text is cut short');
  return out;
}
const whole = (ok, what) => { if (!ok) throw new Error(`packed: the ${what} do not add up (a damaged file)`); };
const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`packed: packing would change the ${what}`); };

// ---------- streets ----------
export function packStreets(d) {
  if (Object.keys(d).join() !== 'origin,nodes,signals,edges') throw new Error('packed: streets.json has a shape this does not know');
  const c = { nx: [], ny: [], nz: [], sig: [], a: [], b: [], cls: [], oneway: [], inner: [], ix: [], iy: [], iz: [], hidden: [], at: [] };
  const n = d.nodes;
  for (let i = 0; i < n.length; i += 3) { c.nx.push(n[i] - (i ? n[i - 3] : 0)); c.ny.push(n[i + 1] - (i ? n[i - 2] : 0)); c.nz.push(n[i + 2] - (i ? n[i - 1] : 0)); }
  d.signals.forEach((v, i) => c.sig.push(v - (i ? d.signals[i - 1] : 0)));
  let was = 0;
  for (const e of d.edges) {
    if (e.length !== 6 || e[4].length % 3 || e[5].length !== 4) throw new Error('packed: an edge is not [from, to, class, one-way, points between, hidden in each of four views]');
    const [from, to, cls, oneway, inner, hidden] = e;
    c.a.push(from - was); was = from; c.b.push(to - from); c.cls.push(cls); c.oneway.push(oneway); c.inner.push(inner.length / 3);
    let x = n[from * 3], y = n[from * 3 + 1], z = n[from * 3 + 2];
    for (let k = 0; k < inner.length; k += 3) { c.ix.push(inner[k] - x); c.iy.push(inner[k + 1] - y); c.iz.push(inner[k + 2] - z); x = inner[k]; y = inner[k + 1]; z = inner[k + 2]; }
    for (const view of hidden) { c.hidden.push(view.length); view.forEach((v, i) => c.at.push(v - (i ? view[i - 1] : 0))); }
  }
  const packed = { v: 2, origin: d.origin };
  for (const k of Object.keys(c)) packed[k] = toText(c[k]);
  same(unpackStreets(packed), d, 'streets');
  return packed;
}
// the file as the viewer reads it; one that is not packed comes back as it is
export function unpackStreets(p) {
  if (p.v !== 2) return p;
  const c = {};
  for (const k of Object.keys(p)) if (typeof p[k] === 'string') c[k] = fromText(p[k]);
  const N = c.nx.length, nodes = new Array(N * 3);
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < N; i++) { nodes[i * 3] = x += c.nx[i]; nodes[i * 3 + 1] = y += c.ny[i]; nodes[i * 3 + 2] = z += c.nz[i]; }
  let s = 0, from = 0, ii = 0, hi = 0, ai = 0;
  whole(c.ny.length === N && c.nz.length === N && c.b.length === c.a.length && c.cls.length === c.a.length && c.oneway.length === c.a.length && c.inner.length === c.a.length && c.iy.length === c.ix.length && c.iz.length === c.ix.length && c.hidden.length === c.a.length * 4, 'streets');
  const signals = c.sig.map(v => s += v);
  const edges = c.a.map((step, i) => {
    from += step;
    const inner = [];
    x = nodes[from * 3]; y = nodes[from * 3 + 1]; z = nodes[from * 3 + 2];
    for (let k = c.inner[i]; k > 0; k--, ii++) inner.push(x += c.ix[ii], y += c.iy[ii], z += c.iz[ii]);
    const hidden = [0, 1, 2, 3].map(() => { const view = []; let w = 0; for (let m = c.hidden[hi++]; m > 0; m--) view.push(w += c.at[ai++]); return view; });
    return [from, from + c.b[i], c.cls[i], c.oneway[i], inner, hidden];
  });
  whole(ii === c.ix.length && ai === c.at.length, 'streets');
  return { origin: p.origin, nodes, signals, edges };
}

// ---------- lights ----------
const KINDS = ['lamps', 'windows', 'field', 'beacons'];   // each a flat list of [x step, y step, height step, flags]
export function packLights(d) {
  if (Object.keys(d).join() !== ['origin', ...KINDS].join()) throw new Error('packed: lights.json has a shape this does not know');
  const packed = { v: 2, origin: d.origin };
  for (const k of KINDS) {
    if (d[k].length % 4) throw new Error(`packed: ${k} is not in fours`);
    packed[k] = [0, 1, 2, 3].map(col => toText(d[k].filter((_, i) => i % 4 === col)));
  }
  same(unpackLights(packed), d, 'lights');
  return packed;
}
export function unpackLights(p) {
  if (p.v !== 2) return p;
  const d = { origin: p.origin };
  for (const k of KINDS) {
    const cols = p[k].map(fromText), n = cols[0].length, flat = new Array(n * 4);
    whole(cols.length === 4 && cols.every(col => col.length === n), k);
    for (let i = 0; i < n; i++) { flat[i * 4] = cols[0][i]; flat[i * 4 + 1] = cols[1][i]; flat[i * 4 + 2] = cols[2][i]; flat[i * 4 + 3] = cols[3][i]; }
    d[k] = flat;
  }
  return d;
}

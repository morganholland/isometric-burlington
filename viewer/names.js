// The street names file as it travels: the same numbers, written as whole-number steps from one point to
// the next (latitude and longitude in 1e-5 degrees, heights in decimetres, the stretches hidden behind
// buildings in thousandths of a point), each kind of number in a list of its own. Steps repeat far more than
// the values do, so the file is about 40% smaller on the wire. viewer/labels.json stays as it is for the
// pipeline; build_site.sh packs the copy that is served (scripts/pack-names.mjs).
const whole = (x, k, what) => {
  const n = Math.round(x * k);
  if (n / k !== x) throw new Error(`names: ${what} ${x} does not fit the packed form`);
  return n;
};

export function packNames(d) {
  const s = { name: [], rank: [], points: [], lat: [], lon: [], h: [], hidden: [], at: [] };
  let la = 0, lo = 0, hh = 0;
  for (const st of d.streets) {
    if (st.length !== 4 || st[3].length !== 4) throw new Error('names: a street is not [name, rank, points, hidden in each of four views]');
    s.name.push(st[0]); s.rank.push(st[1]); s.points.push(st[2].length);
    for (const p of st[2]) {
      if (p.length !== 3) throw new Error('names: a street point is not [lat, lon, height]');
      const [a, b, c] = [whole(p[0], 1e5, 'latitude'), whole(p[1], 1e5, 'longitude'), whole(p[2], 10, 'height')];
      s.lat.push(a - la); s.lon.push(b - lo); s.h.push(c - hh); la = a; lo = b; hh = c;
    }
    for (const view of st[3]) {
      s.hidden.push(view.length);
      let was = 0;
      for (const v of view) { const n = whole(v, 1000, 'hidden stretch'); s.at.push(n - was); was = n; }
    }
  }
  const packed = { ...d, v: 2, streets: s };
  // nothing may be lost: what comes back out must be what went in
  if (JSON.stringify(unpackNames(packed)) !== JSON.stringify(d)) throw new Error('names: packing would change the names');
  return packed;
}

// the file as the viewer reads it; one that is not packed comes back as it is
export function unpackNames(p) {
  if (p.v !== 2) return p;
  const s = p.streets, { v, ...d } = p;
  let i = 0, j = 0, k = 0, la = 0, lo = 0, hh = 0;
  d.streets = s.name.map((name, n) => {
    const pts = [];
    for (let m = 0; m < s.points[n]; m++, i++) pts.push([(la += s.lat[i]) / 1e5, (lo += s.lon[i]) / 1e5, (hh += s.h[i]) / 10]);
    const hidden = [0, 1, 2, 3].map(() => { const view = []; let was = 0; for (let m = s.hidden[j++]; m > 0; m--) view.push((was += s.at[k++]) / 1000); return view; });
    return [name, s.rank[n], pts, hidden];
  });
  return d;
}

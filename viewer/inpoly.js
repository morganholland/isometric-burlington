// Is the point (x, y) inside the outline? Even-odd rule, the same sum edge by edge as a plain walk
// round the outline; only edges whose y range reaches the point's band can cross its ray, so each
// outline is sorted into bands once and the rest are never looked at. Cars ask this every frame.
const BANDS = 64, banded = new WeakMap();
function bandsOf(poly) {
  const n = poly.length, xs = new Float64Array(n), ys = new Float64Array(n);
  let y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) { xs[i] = poly[i][0]; ys[i] = poly[i][1]; if (ys[i] < y0) y0 = ys[i]; if (ys[i] > y1) y1 = ys[i]; }
  // an outline thinner than arithmetic can divide (or with no height at all) goes in one band
  const k = Number.isFinite(BANDS / (y1 - y0)) ? BANDS / (y1 - y0) : 0;
  const band = y => Math.min(BANDS - 1, Math.max(0, Math.floor((y - y0) * k))) || 0;
  const lists = Array.from({ length: BANDS }, () => []);
  for (let i = 0, j = n - 1; i < n; j = i++) {
    // band() never decreases as y grows, so an edge whose y range holds the point is in the point's band
    const lo = band(Math.min(ys[i], ys[j])), hi = band(Math.max(ys[i], ys[j]));
    for (let b = lo; b <= hi; b++) lists[b].push(i, j);
  }
  const b = { xs, ys, y0, y1, k, lists: lists.map(l => Int32Array.from(l)) };
  banded.set(poly, b);      // keyed on the outline itself: an outline must not be changed in place after its first use
  return b;
}
export function inPoly(poly, x, y) {
  const b = banded.get(poly) || bandsOf(poly);
  if (!(y >= b.y0 && y <= b.y1) || !(b.y1 > b.y0)) return false;         // above or below every edge: no crossing (and NaN is outside)
  const { xs, ys } = b, l = b.lists[Math.min(BANDS - 1, Math.max(0, Math.floor((y - b.y0) * b.k))) || 0];
  let inside = false;
  for (let q = 0; q < l.length; q += 2) {
    const i = l[q], j = l[q + 1], xi = xs[i], yi = ys[i], xj = xs[j], yj = ys[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

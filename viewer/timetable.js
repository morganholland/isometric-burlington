// The bus timetable as it travels: the same numbers, written as whole-number steps from one point to the
// next (latitude and longitude in 1e-5 degrees, heights and distances in decimetres, times in seconds).
// Steps repeat far more than the values do, so the file is about a quarter of the size on the wire.
// viewer/transit.json stays as it is for the pipeline; build_site.sh packs the copy that is served.
const steps = a => a.map((v, i) => (i ? v - a[i - 1] : v));
const sums = a => { let s = 0; return a.map(v => (s += v)); };
const whole = (x, k, what) => {
  const n = Math.round(x * k);
  if (n / k !== x || Object.is(x, -0)) throw new Error(`timetable: ${what} ${x} does not fit the packed form`);
  return n;
};

export function packTransit(d) {
  const packed = {
    ...d, v: 2,
    shapes: d.shapes.map(s => {
      if (s.some(p => p.length !== 4)) throw new Error('timetable: a shape point is not [lat, lon, height, distance]');
      return [1e5, 1e5, 10, 10].map((k, j) => steps(s.map(p => whole(p[j], k, 'shape number'))));
    }),
    trips: d.trips.map(t => {
      if (t.length !== 4 || !Array.isArray(t[3]) || t[3].length % 2) throw new Error('timetable: a trip is not [route, service, shape, [time, distance, ...]]');
      return [t[0], t[1], t[2],
        steps(t[3].filter((_, i) => i % 2 === 0).map(x => whole(x, 1, 'time'))),
        steps(t[3].filter((_, i) => i % 2 === 1).map(x => whole(x, 10, 'distance')))];
    }),
  };
  // nothing may be lost: what comes back out must be what went in
  if (JSON.stringify(unpackTransit(packed)) !== JSON.stringify(d)) throw new Error('timetable: packing would change the timetable');
  return packed;
}

// a timetable that was never packed comes back as it is
export function unpackTransit(p) {
  if (p?.v !== 2) return p;
  const { v, ...rest } = p;
  return {
    ...rest,
    shapes: p.shapes.map(([la, lo, u, m]) => {
      const A = sums(la), O = sums(lo), U = sums(u), M = sums(m);
      return A.map((_, i) => [A[i] / 1e5, O[i] / 1e5, U[i] / 10, M[i] / 10]);
    }),
    trips: p.trips.map(([route, svc, shape, ts, ds]) => {
      const T = sums(ts), D = sums(ds), stops = [];
      for (let i = 0; i < T.length; i++) stops.push(T[i], D[i] / 10);
      return [route, svc, shape, stops];
    }),
  };
}

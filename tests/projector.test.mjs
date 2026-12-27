// The quick projection used for the 195,000 night lights (viewer/geo.js: llaToEnuInto, pxProjector) must give
// the very same numbers, to the last bit, as the plain one-point-at-a-time functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { llaToEnu, enuToPx, llaToEnuInto, pxProjector } from '../viewer/geo.js';

const same = (a, b, what) => assert.ok(Object.is(a, b), `${what}: ${a} against ${b}`);

test('a point of the town goes to the same east, north and up, to the last bit', () => {
  const lat = fc.double({ min: 44.2, max: 44.7, noNaN: true }), lon = fc.double({ min: -73.5, max: -72.9, noNaN: true });
  const h = fc.oneof(fc.double({ min: -50, max: 500, noNaN: true }), fc.integer({ min: -300, max: 4000 }).map(i => i / 10));
  fc.assert(fc.property(lat, lon, h, fc.nat(5), (la, lo, hh, at) => {
    const out = new Float64Array(3 * 6).fill(7), plain = llaToEnu(la, lo, hh);
    llaToEnuInto(out, at * 3, la, lo, hh);
    for (let i = 0; i < 3; i++) same(out[at * 3 + i], plain[i], 'enu ' + i);
    // and nothing else in the list was touched
    for (let i = 0; i < out.length; i++) if (i < at * 3 || i >= at * 3 + 3) same(out[i], 7, 'neighbour ' + i);
  }), { numRuns: 3000 });
});

test('the same point as stored for the lights (32-bit) lands on the same map pixel in all four views', () => {
  const m = fc.double({ min: -30000, max: 30000, noNaN: true }), u = fc.double({ min: -100, max: 600, noNaN: true });
  const projectors = [0, 1, 2, 3].map(pxProjector);
  fc.assert(fc.property(m, m, u, (e, n, up) => {
    for (const [ee, nn, uu] of [[e, n, up], [Math.fround(e), Math.fround(n), Math.fround(up)], [0, 0, 0], [-0, e, 0]]) {
      for (let a = 0; a < 4; a++) {
        const [x, y] = enuToPx(a, ee, nn, uu);
        same(projectors[a].x(ee, nn), x, `x in view ${a}`);
        same(projectors[a].y(ee, nn, uu), y, `y in view ${a}`);
      }
    }
  }), { numRuns: 3000 });
});

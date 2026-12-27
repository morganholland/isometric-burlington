// The quick projection used for the 195,000 night lights (viewer/geo.js: llaToEnuInto, pxProjector) must give
// the very same numbers, to the last bit, as the plain one-point-at-a-time functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import fs from 'node:fs';
import { llaToEnu, enuToPx, llaToEnuInto, pxProjector } from '../viewer/geo.js';
import { Points } from '../viewer/lights.js';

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

test("the lights' own list holds every real light where the plain functions put it, in all four views", () => {
  const d = JSON.parse(fs.readFileSync('viewer/lights.json', 'utf8'));
  // the lists of points in the file: flat runs of [east step, north step, height step, flag]
  const lists = Object.entries(d).filter(([, v]) => Array.isArray(v) && v.length >= 4 && v.length % 4 === 0 && typeof v[0] === 'number');
  assert.ok(lists.length >= 2, `lists of lights found: ${lists.map(l => l[0])}`);
  let checked = 0;
  for (const [name, flat] of lists) {
    const pts = new Points(flat, d.origin), views = [0, 1, 2, 3].map(a => pts.view(a));
    assert.equal(pts.n, flat.length / 4);
    let x = 0, y = 0, h = 0;
    for (let i = 0; i < pts.n; i++) {
      x += flat[i * 4]; y += flat[i * 4 + 1]; h += flat[i * 4 + 2];
      const enu = llaToEnu(d.origin[0] + y / 1e5, d.origin[1] + x / 1e5, h / 10).map(Math.fround);
      for (let k = 0; k < 3; k++) if (!Object.is(pts.enu[i * 3 + k], enu[k])) assert.fail(`${name} ${i}: enu ${k}`);
      if (pts.flag[i] !== flat[i * 4 + 3]) assert.fail(`${name} ${i}: flag`);
      for (let a = 0; a < 4; a++) {
        const [px, py] = enuToPx(a, enu[0], enu[1], enu[2]);
        if (!Object.is(views[a].xy[i * 2], Math.fround(px)) || !Object.is(views[a].xy[i * 2 + 1], Math.fround(py))) assert.fail(`${name} ${i}: pixel in view ${a}`);
      }
      checked++;
    }
    // every point is filed under the grid square it falls in, once
    for (let a = 0; a < 4; a++) {
      let filed = 0;
      for (const [key, list] of views[a].cells) for (const i of list) {
        filed++;
        if (key !== Math.floor(views[a].xy[i * 2] / 512) * 65536 + Math.floor(views[a].xy[i * 2 + 1] / 512)) assert.fail(`${name} ${i}: wrong square in view ${a}`);
      }
      assert.equal(filed, pts.n);
    }
  }
  assert.ok(checked > 100000, `${checked} lights checked`);
});

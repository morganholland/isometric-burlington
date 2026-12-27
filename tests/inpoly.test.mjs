// The "is this point on the map's drawn ground" test, which every car asks every frame.
// The quick version must give the very same answer as a plain walk round the outline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fc from 'fast-check';
import { inPoly } from '../viewer/inpoly.js';

// the plain walk, edge by edge
function plain(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const grid = JSON.parse(fs.readFileSync(new URL('../viewer/grid-lite.json', import.meta.url)));
const ext = JSON.parse(fs.readFileSync(new URL('../viewer/ext-lite.json', import.meta.url)));
const real = [...grid.angles.map(g => g.region), ...Object.values(ext).flatMap(byAngle => Object.values(byAngle))].filter(Array.isArray);

test('a square knows its inside from its outside', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.equal(inPoly(sq, 5, 5), true);
  assert.equal(inPoly(sq, 15, 5), false);
  assert.equal(inPoly(sq, 5, -1), false);
  assert.equal(inPoly(sq, 5, NaN), false);
});

test("the map's own outlines: the quick test agrees with the plain walk everywhere, corners and edges included", () => {
  assert.ok(real.length >= 4, 'outlines of the four views were found');
  for (const poly of real) {
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    // every corner, and the points just beside it
    for (const [px, py] of poly) for (const dx of [-1e-9, 0, 1e-9, -1, 1]) for (const dy of [-1e-9, 0, 1e-9, -1, 1])
      assert.equal(inPoly(poly, px + dx, py + dy), plain(poly, px + dx, py + dy));
    fc.assert(fc.property(fc.double({ min: x0 - 50, max: x1 + 50, noNaN: true }), fc.double({ min: y0 - 50, max: y1 + 50, noNaN: true }),
      (x, y) => inPoly(poly, x, y) === plain(poly, x, y)), { numRuns: 2000 });
  }
});

test('any outline at all: the quick test agrees with the plain walk', () => {
  const coord = fc.oneof(fc.integer({ min: -20, max: 20 }), fc.double({ min: -1e4, max: 1e4, noNaN: true }));
  const outline = fc.array(fc.tuple(coord, coord), { minLength: 1, maxLength: 40 });
  fc.assert(fc.property(outline, fc.array(fc.tuple(coord, coord), { minLength: 1, maxLength: 30 }), (poly, points) => {
    // whole-number outlines put many points exactly on corners, flat edges and band lines
    for (const [x, y] of [...points, ...poly]) assert.equal(inPoly(poly, x, y), plain(poly, x, y));
  }), { numRuns: 1500 });
});

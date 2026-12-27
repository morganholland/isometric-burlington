// The packed street names (viewer/names.js): what is served must unpack to exactly what the pipeline wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import fc from 'fast-check';
import { packNames, unpackNames } from '../viewer/names.js';

const text = fs.readFileSync('viewer/labels.json', 'utf8');
const real = () => JSON.parse(text);
// as a browser's r.json() would hand it over, and as JSON writes it back (a -0 height reads as 0)
const viaJson = x => JSON.parse(JSON.stringify(x));

test('the real names come back from packing exactly as they went in, and much smaller on the wire', () => {
  const d = real(), packed = packNames(d);
  assert.equal(JSON.stringify(unpackNames(viaJson(packed))), JSON.stringify(d));
  assert.deepEqual(unpackNames(viaJson(packed)), viaJson(d));
  // the compression Vercel serves with
  const wire = x => zlib.brotliCompressSync(Buffer.from(JSON.stringify(x)), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 3 } }).length;
  assert.ok(wire(packed) < wire(d) * 0.7, `packed ${wire(packed)} bytes against ${wire(d)}`);
});

test('everything that is not a street (places, areas and the rest) is carried untouched, in the same order', () => {
  const d = real(), back = unpackNames(viaJson(packNames(d)));
  assert.deepEqual(Object.keys(back), Object.keys(d));
  for (const k of Object.keys(d)) if (k !== 'streets') assert.deepEqual(back[k], d[k], k);
});

test('a names file that is not packed is read as it is', () => {
  const d = real();
  assert.equal(unpackNames(d), d);
});

// names on the grid the pipeline writes: 5 decimals of a degree, decimetres, thousandths for hidden stretches
const n = (lo, hi, k) => fc.integer({ min: lo * k, max: hi * k }).map(i => i / k);
const street = fc.tuple(fc.string({ maxLength: 12 }), fc.nat(5),
  fc.array(fc.tuple(n(44, 45, 1e5), n(-74, -73, 1e5), n(-30, 400, 10)), { minLength: 1, maxLength: 10 }),
  fc.tuple(...[0, 1, 2, 3].map(() => fc.array(n(0, 60, 1000), { maxLength: 6 }))));
const names = fc.record({ streets: fc.array(street, { maxLength: 12 }), places: fc.array(fc.tuple(fc.string(), n(44, 45, 1e5), n(-74, -73, 1e5)), { maxLength: 4 }) });

test("any names on the pipeline's grid survive packing unchanged, through JSON and back", () => {
  fc.assert(fc.property(names, d => {
    d = viaJson(d);
    assert.deepEqual(unpackNames(viaJson(packNames(d))), d);
  }), { numRuns: 300 });
});

test('a number the packed form cannot hold stops the build instead of being rounded', () => {
  const d = real();
  d.streets[0][2][0][0] = 44.479731;                        // a sixth decimal
  assert.throws(() => packNames(d), /does not fit/);
  const e = real();
  e.streets[0][2][0][2] += 0.05;                            // half a decimetre
  assert.throws(() => packNames(e), /does not fit/);
  const f = real();
  f.streets[0].push('extra');
  assert.throws(() => packNames(f), /a street is not/);
  const g = real();
  g.streets[0][2][0].push(1);
  assert.throws(() => packNames(g), /a street point is not/);
});

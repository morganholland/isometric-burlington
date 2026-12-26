// The packed bus timetable (viewer/timetable.js): what is served must unpack to exactly what the pipeline wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import fc from 'fast-check';
import { packTransit, unpackTransit } from '../viewer/timetable.js';
import { prepare, busesAt } from '../viewer/transit.js';

const real = () => JSON.parse(fs.readFileSync('viewer/transit.json', 'utf8'));

test('the real timetable comes back from packing exactly as it went in, and much smaller on the wire', () => {
  const d = real(), packed = packTransit(d);
  assert.deepEqual(unpackTransit(JSON.parse(JSON.stringify(packed))), d);
  // the compression Vercel serves with
  const wire = x => zlib.brotliCompressSync(Buffer.from(JSON.stringify(x)), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 3 } }).length;
  assert.ok(wire(packed) < wire(d) / 3, `packed ${wire(packed)} bytes against ${wire(d)}`);
});

test('the same buses are on the road from the packed timetable as from the plain one', () => {
  const plain = prepare(real()), packed = prepare(unpackTransit(packTransit(real())));
  for (const s of [6 * 3600, 8 * 3600 + 17, 12.5 * 3600, 17 * 3600 + 3.25, 23.9 * 3600, 600])
    assert.deepEqual(busesAt(packed, { ymd: '20261110', wd: 1, s }), busesAt(plain, { ymd: '20261110', wd: 1, s }));
});

// timetables on the grid the pipeline writes: 5 decimals of a degree, decimetres, whole seconds
const n = (lo, hi, k) => fc.integer({ min: lo * k, max: hi * k }).map(i => i / k);
const shape = fc.array(fc.tuple(n(44, 45, 1e5), n(-74, -73, 1e5), n(-30, 400, 10), n(0, 40000, 10)), { minLength: 1, maxLength: 12 });
const trip = fc.tuple(fc.string({ maxLength: 5 }), fc.nat(6), fc.nat(9),
  fc.array(fc.tuple(fc.integer({ min: 0, max: 120000 }), n(0, 40000, 10)), { minLength: 1, maxLength: 12 }).map(a => a.flat()));
const timetable = fc.record({
  routes: fc.dictionary(fc.string({ minLength: 1, maxLength: 5 }), fc.tuple(fc.string(), fc.string(), fc.string())),
  shapes: fc.array(shape, { maxLength: 6 }),
  services: fc.array(fc.nat(127), { maxLength: 7 }),
  trips: fc.array(trip, { maxLength: 10 }),
  dates: fc.dictionary(fc.constantFrom('20261126', '20270101', '20270704'), fc.record({ off: fc.array(fc.nat(6)), on: fc.array(fc.nat(6)) })),
});

test('any timetable on the pipeline\'s grid survives packing unchanged, through JSON and back', () => {
  fc.assert(fc.property(timetable, d => {
    d = JSON.parse(JSON.stringify(d));                       // as read from a file (no -0, plain objects)
    assert.deepEqual(unpackTransit(JSON.parse(JSON.stringify(packTransit(d)))), d);
  }), { numRuns: 300 });
});

test('a number the packed form cannot hold stops the build instead of being rounded', () => {
  const d = real();
  d.shapes[0][0][0] = 44.479731;                             // a sixth decimal
  assert.throws(() => packTransit(d), /does not fit/);
  const e = real();
  e.trips[0][3][0] += 0.5;                                   // half a second
  assert.throws(() => packTransit(e), /does not fit/);
  const g = real();
  g.shapes[0][0][2] = -0;                                    // JSON cannot tell it from 0, a strict comparison can
  assert.throws(() => packTransit(g), /does not fit/);
  const f = real();
  f.trips[0].push('extra');
  assert.throws(() => packTransit(f), /a trip is not/);
});

test('a timetable that was never packed is left alone', () => {
  const d = real();
  assert.equal(unpackTransit(d), d);
});

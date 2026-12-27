// The packed street network and night lights (viewer/packed.js): what is served must unpack to exactly what
// the pipeline wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import fc from 'fast-check';
import { toText, fromText, packStreets, unpackStreets, packLights, unpackLights } from '../viewer/packed.js';

const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const viaJson = x => JSON.parse(JSON.stringify(x));
const wire = x => zlib.brotliCompressSync(Buffer.from(JSON.stringify(x)), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 3 } }).length;

test('any list of whole numbers comes back from text exactly', () => {
  fc.assert(fc.property(fc.array(fc.oneof(fc.integer({ min: -60, max: 60 }), fc.integer(), fc.integer({ min: -(2 ** 40), max: 2 ** 40 }))), a => {
    const s = toText(a);
    assert.match(s, /^[!-~]*$/); assert.ok(!/["\\]/.test(s));
    assert.deepEqual(fromText(viaJson(s)), a);
  }), { numRuns: 2000 });
});
test('a number the text cannot hold exactly is refused, not rounded', () => {
  for (const bad of [0.5, NaN, Infinity, 2 ** 41, -0, '3', null]) assert.throws(() => toText([bad]), /packed/);
});
for (const [name, file, pack, unpack, most] of [['streets', 'viewer/streets.json', packStreets, unpackStreets, 0.55], ['lights', 'viewer/lights.json', packLights, unpackLights, 0.8]]) {
  test(`the real ${name} come back from packing exactly as they went in, and smaller on the wire`, () => {
    const d = read(file), packed = pack(d), back = unpack(viaJson(packed));
    assert.equal(JSON.stringify(back), JSON.stringify(d));
    assert.deepEqual(back, d);
    assert.ok(wire(packed) < wire(d) * most, `packed ${wire(packed)} bytes against ${wire(d)}`);
  });
  test(`${name} that are not packed are read as they are`, () => { const d = read(file); assert.equal(unpack(d), d); });
  test(`${name} with a shape the packed form does not know fail the build`, () => {
    assert.throws(() => pack({ ...read(file), extra: 1 }), /shape/);
  });
}
test('a street height with a decimal, or an edge with a seventh field, fails the build', () => {
  const d = read('viewer/streets.json'); d.nodes[2] += 0.5;
  assert.throws(() => packStreets(d), /packed/);
  const e = read('viewer/streets.json'); e.edges[0].push(1);
  assert.throws(() => packStreets(e), /packed/);
});
test('a damaged file stops the unpacking: a character that is not ours, a number or a list cut short', () => {
  assert.throws(() => fromText('ab\u00e9'), /packed/);
  assert.throws(() => fromText('ab c'), /packed/);
  assert.throws(() => fromText('\u2028'), /packed/);
  assert.throws(() => fromText(toText([5000]).slice(0, 1)), /packed/);
  const half = s => s.slice(0, s.length >> 1);
  const roads = viaJson(packStreets(read('viewer/streets.json'))); roads.iy = half(roads.iy);
  assert.throws(() => unpackStreets(roads), /packed/);
  const glow = viaJson(packLights(read('viewer/lights.json'))); glow.windows[1] = half(glow.windows[1]);
  assert.throws(() => unpackLights(glow), /packed/);
});
test('a list cut short on a number boundary, or a number longer than any we write, stops the unpacking', () => {
  const glow = viaJson(packLights(read('viewer/lights.json')));
  glow.lamps[2] = toText(fromText(glow.lamps[2]).slice(0, -1));
  assert.throws(() => unpackLights(glow), /packed/);
  const three = viaJson(packLights(read('viewer/lights.json'))); three.field = three.field.slice(0, 3);
  assert.throws(() => unpackLights(three), /packed/);
  for (const k of ['ny', 'nz', 'b', 'cls', 'oneway', 'inner', 'iz', 'hidden', 'at']) {
    const roads = viaJson(packStreets(read('viewer/streets.json'))); roads[k] = toText(fromText(roads[k]).slice(0, -1));
    assert.throws(() => unpackStreets(roads), /packed/, k);
  }
  assert.throws(() => fromText('~'.repeat(12) + '!'), /packed/);
  assert.deepEqual(fromText(toText([2 ** 40, -(2 ** 40)])), [2 ** 40, -(2 ** 40)]);
});
test('the build serves the packed files and still serves the old ones', { skip: !fs.existsSync('site/index.html') }, () => {
  for (const f of ['roads.json', 'glow.json', 'streets.json', 'lights.json']) assert.ok(fs.existsSync(`site/${f}`), f);
  assert.equal(fs.readFileSync('site/streets.json', 'utf8'), fs.readFileSync('viewer/streets.json', 'utf8'));
  assert.equal(fs.readFileSync('site/lights.json', 'utf8'), fs.readFileSync('viewer/lights.json', 'utf8'));
});

// The "jump to a town" list (docs/PLAN-more-towns.md, R6): which towns are offered, where a jump lands,
// and the box the place search asks about.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fc from 'fast-check';
import { inPoly } from '../viewer/inpoly.js';
import { latLonToPx, llaToEnu } from '../viewer/geo.js';
import { TOWNS, townsOnMap, sideFor, nearestTown, searchBox, townLabel } from '../viewer/towns.js';

const grid = JSON.parse(fs.readFileSync(new URL('../viewer/grid-lite.json', import.meta.url)));
const ext = JSON.parse(fs.readFileSync(new URL('../viewer/ext-lite.json', import.meta.url)));
const enuOf = t => llaToEnu(t.lat, t.lon, t.h);

test('R6: every piece of new ground belongs to exactly one town, and every town names real pieces', () => {
  const named = TOWNS.flatMap(t => t.areas || []);
  assert.deepEqual([...named].sort(), Object.keys(ext).sort());
  assert.equal(new Set(named).size, named.length, 'no piece is in two towns');
  assert.equal(TOWNS.filter(t => !t.areas).length, 1, 'only Burlington is the map itself');
  assert.equal(TOWNS[0].name, 'Burlington');
});

test('R6: a jump lands on the town\'s own drawn ground, from all four sides', () => {
  for (const t of TOWNS) for (const a of [0, 1, 2, 3]) {
    const [x, y] = latLonToPx(a, t.lat, t.lon, t.h);
    const inside = t.areas ? t.areas.some(n => inPoly(ext[n][a], x, y)) : inPoly(grid.angles[a].region, x, y);
    assert.ok(inside, `${t.name} from side ${a} lands at ${Math.round(x)}, ${Math.round(y)}, off its ground`);
  }
});

test('R6: only towns with drawing are offered, each with the sides it is drawn from', () => {
  const live = { 0: ['shelburne', 'shelburne-point', 'essex-core'], 1: ['shelburne'], 2: [], 3: ['waterbury'] };
  const on = townsOnMap(a => live[a]);
  assert.deepEqual(on.map(t => [t.name, t.angles]), [
    ['Burlington', [0, 1, 2, 3]], ['Shelburne', [0, 1]], ['Essex', [0]], ['Waterbury', [3]],
  ]);
  assert.deepEqual(townsOnMap(() => []).map(t => t.name), ['Burlington'], 'with no new ground the list is Burlington alone');
});

test('R6: a jump keeps the side on screen when the town is drawn from it, else takes one that is', () => {
  fc.assert(fc.property(fc.subarray([0, 1, 2, 3], { minLength: 1 }), fc.integer({ min: 0, max: 3 }), (angles, now) => {
    const side = sideFor({ angles }, now);
    return angles.includes(side) && (!angles.includes(now) || side === now);
  }));
});

test('R6: the header names the town under the middle of the screen', () => {
  for (const t of TOWNS) { const [te, tn] = enuOf(t); assert.equal(nearestTown(TOWNS, te, tn, enuOf).name, t.name); }
  const [e, n] = enuOf(TOWNS.find(t => t.name === 'Montpelier'));
  assert.equal(nearestTown(TOWNS.slice(0, 4), e, n, enuOf).name, 'Essex', 'only towns on the map are candidates');
  assert.equal(townLabel(TOWNS[0], 1), 'Burlington');
  assert.equal(townLabel(TOWNS[1], 2), 'Shelburne and 1 more town');
  assert.equal(townLabel(TOWNS[0], 4), 'Burlington and 3 more towns');
});

test('the place search asks about every town on the map, and the same box as before for the towns live today', () => {
  const pick = names => TOWNS.filter(t => names.includes(t.name));
  assert.equal(searchBox(pick(['Burlington'])), '-73.33,44.55,-73.10,44.39');
  assert.equal(searchBox(pick(['Burlington', 'Shelburne', 'Essex'])), '-73.33,44.55,-73.02,44.36');
  assert.equal(searchBox(pick(['Burlington', 'Shelburne', 'Essex', 'Charlotte'])), '-73.34,44.55,-73.02,44.25');
  assert.equal(searchBox(TOWNS), '-73.35,44.68,-72.55,44.24', 'edges are rounded outward, never cutting a town');
  // every town's whole box is inside any box that includes the town
  fc.assert(fc.property(fc.subarray(TOWNS, { minLength: 1 }), towns => {
    const [w, n, e, s] = searchBox(towns).split(',').map(Number);
    return towns.every(t => t.box[0] >= w && t.box[2] <= e && t.box[1] <= n && t.box[3] >= s);
  }));
});

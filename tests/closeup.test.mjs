// Unit tests for the "Fly as a Gull" Lake Effect coordinate bridge (viewer/share.js)
// and the high-zoom crisp vector street detail overlay (viewer/closeup.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { latLonToPx, llaToEnu, GROUND_U } from '../viewer/geo.js';
import { flyBtvUrl, flyGullUrlForView } from '../viewer/share.js';
import { buildGraph } from '../viewer/traffic.js';
import {
  CLOSEUP_MIN_ZOOM,
  CLOSEUP_FULL_ZOOM,
  ROAD_HALF_WIDTH,
  closeupAlpha,
  detRand,
  closeupPalette,
  crosswalkQuads,
  buildCloseupIndex,
} from '../viewer/closeup.js';

const streetsRaw = JSON.parse(fs.readFileSync(new URL('../viewer/streets.json', import.meta.url), 'utf8'));

test('flyBtvUrl and flyGullUrlForView build exact WGS84 Lake Effect URLs across all 4 isometric angles', () => {
  assert.equal(flyBtvUrl(44.47594, -73.21249, null), 'https://flyburlington.com/?lat=44.4759&lon=-73.2125');
  assert.equal(flyBtvUrl(NaN, -73.21, null), 'https://flyburlington.com/');
  assert.equal(flyBtvUrl(44.47594, -73.21249, 'header'), 'https://flyburlington.com/?utm_source=isoburlington&utm_medium=header&lat=44.4759&lon=-73.2125');

  const spots = [
    { name: 'Main & Church', lat: 44.47594, lon: -73.21249, h: 30 },
    { name: 'City Hall Park', lat: 44.47635, lon: -73.21345, h: 32 },
    { name: 'Winooski Rotary', lat: 44.4914, lon: -73.1862, h: 48 },
    { name: 'Shelburne Farms', lat: 44.4052, lon: -73.2491, h: 44 },
  ];
  for (const spot of spots) {
    const u = llaToEnu(spot.lat, spot.lon, spot.h)[2];
    for (const angle of [0, 1, 2, 3]) {
      const [px, py] = latLonToPx(angle, spot.lat, spot.lon, spot.h);
      const url = new URL(flyGullUrlForView(angle, px, py, u, null));
      assert.equal(url.origin, 'https://flyburlington.com');
      const gotLat = Number(url.searchParams.get('lat'));
      const gotLon = Number(url.searchParams.get('lon'));
      assert.ok(Math.abs(gotLat - spot.lat) <= 0.00015, `${spot.name} a=${angle} lat ${gotLat} vs ${spot.lat}`);
      assert.ok(Math.abs(gotLon - spot.lon) <= 0.00015, `${spot.name} a=${angle} lon ${gotLon} vs ${spot.lon}`);
    }
  }

  // Non-finite map pixels fall back cleanly without NaN in the URL
  assert.equal(flyGullUrlForView(0, NaN, 100, GROUND_U, null), 'https://flyburlington.com/');
  // Negative / overflow angles wrap cleanly mod 4
  const [px, py] = latLonToPx(3, 44.47594, -73.21249, 40);
  assert.equal(flyGullUrlForView(-1, px, py, llaToEnu(44.47594, -73.21249, 40)[2], null), flyGullUrlForView(3, px, py, llaToEnu(44.47594, -73.21249, 40)[2], null));
});

test('closeupAlpha smoothly fades from 0 below CLOSEUP_MIN_ZOOM to 1 at CLOSEUP_FULL_ZOOM and above', () => {
  assert.equal(closeupAlpha(-6.5), 0);
  assert.equal(closeupAlpha(-2.5), 0);
  assert.equal(closeupAlpha(CLOSEUP_MIN_ZOOM), 0);
  assert.equal(closeupAlpha(NaN), 0);
  assert.equal(closeupAlpha(CLOSEUP_FULL_ZOOM), 1);
  assert.equal(closeupAlpha(3), 1);

  let prev = 0;
  for (let z = CLOSEUP_MIN_ZOOM + 0.1; z <= CLOSEUP_FULL_ZOOM; z += 0.1) {
    const a = closeupAlpha(z);
    assert.ok(a > prev && a <= 1, `monotonic fade at z=${z.toFixed(1)}: ${a} > ${prev}`);
    prev = a;
  }
  const mid = closeupAlpha((CLOSEUP_MIN_ZOOM + CLOSEUP_FULL_ZOOM) / 2);
  assert.ok(Math.abs(mid - 0.5) < 1e-9, `smoothstep midpoint is 0.5 (got ${mid})`);
});

test('crosswalkQuads aligns zebra stripes perpendicular to street bearing and places stop bar behind crosswalk', () => {
  for (const angleDeg of [0, 35, 90, 145, 220, 310]) {
    const rad = (angleDeg * Math.PI) / 180;
    const dir = [Math.cos(rad), Math.sin(rad)];
    const cw = { e: 100, n: 200, u: 30, dir, halfW: 6.6, depth: 2.6, oneway: false };
    const { stripes, stopBar } = crosswalkQuads(cw);
    assert.ok(stripes.length >= 6, `wide primary street gets >= 6 zebra bars (got ${stripes.length})`);
    assert.equal(stopBar.length, 4);

    // Every stripe's long axis is parallel to dir, and its width axis is perpendicular to dir
    for (const q of stripes) {
      assert.equal(q.length, 4);
      const along = [q[1][0] - q[0][0], q[1][1] - q[0][1]];
      const across = [q[3][0] - q[0][0], q[3][1] - q[0][1]];
      const al = Math.hypot(...along), ac = Math.hypot(...across);
      assert.ok(Math.abs(al - 2.6) < 1e-6, `stripe length matches crosswalk depth (${al})`);
      assert.ok(Math.abs(ac - 0.46) < 1e-6, `stripe width matches 0.46 m (${ac})`);
      const dot = (along[0] * dir[0] + along[1] * dir[1]) / al;
      assert.ok(Math.abs(dot - 1) < 1e-6, `stripe long edge aligns with street bearing (dot=${dot})`);
      const perp = (across[0] * dir[0] + across[1] * dir[1]) / ac;
      assert.ok(Math.abs(perp) < 1e-6, `stripe width edge is perpendicular to street bearing (dot=${perp})`);
    }

    // Stop bar center sits further along `dir` (away from intersection) than crosswalk center
    const sbCenter = [
      stopBar.reduce((s, p) => s + p[0], 0) / 4,
      stopBar.reduce((s, p) => s + p[1], 0) / 4,
    ];
    const proj = (sbCenter[0] - cw.e) * dir[0] + (sbCenter[1] - cw.n) * dir[1];
    assert.ok(proj > 2.2, `stop bar sits behind crosswalk along street approach (proj=${proj})`);
  }
});

test('buildCloseupIndex indexes Burlington streets deterministically with crosswalks, parked cars, and planters', () => {
  const graph = buildGraph(streetsRaw);
  const idx = buildCloseupIndex(graph);

  assert.equal(idx.edges.length, streetsRaw.edges.length, 'one unique street edge per OSM edge');
  assert.ok(idx.crosswalks.length >= 400, `expected hundreds of Burlington crosswalk approaches (got ${idx.crosswalks.length})`);
  const parked = idx.props.filter(p => p.kind === 'car');
  const planters = idx.props.filter(p => p.kind === 'planter');
  assert.ok(parked.length >= 1000, `expected curbside parked cars across Burlington (got ${parked.length})`);
  assert.ok(planters.length >= 300, `expected urban sidewalk planters (got ${planters.length})`);

  // Every parked car stays well clear of intersections (never blocking corners or crosswalks)
  for (const car of parked) {
    assert.ok(car.s >= 12 && car.s <= car.lane.len - 12, `parked car stays clear of corners (s=${car.s} of ${car.lane.len})`);
    assert.ok(Math.abs(Math.hypot(...car.dir) - 1) < 1e-6, 'parked car bearing is unit vector');
  }

  // Every planter sits on primary/secondary/tertiary streets only (never interstates or narrow residential lanes)
  const edgeCls = new Map(idx.edges.map(e => [e.edge, e.cls]));
  for (const pl of planters) {
    const cls = edgeCls.get(pl.edge);
    assert.ok(cls >= 1 && cls <= 3, `planter on urban street class 1..3 (got ${cls})`);
  }

  // Deterministic across repeated builds
  const idx2 = buildCloseupIndex(graph);
  assert.equal(idx2.crosswalks.length, idx.crosswalks.length);
  assert.equal(idx2.props.length, idx.props.length);
  assert.equal(detRand(42, 7, 1), detRand(42, 7, 1));
  assert.ok(ROAD_HALF_WIDTH[1] > ROAD_HALF_WIDTH[4], 'primary streets wider than residential streets');
});

test('closeupPalette adapts cleanly across day, night, foliage, and winter snow lighting', () => {
  const day = closeupPalette({ night: 0, snow: 0, season: 'summer' });
  const night = closeupPalette({ night: 1, snow: 0, season: 'summer' });
  const foliage = closeupPalette({ night: 0, snow: 0, season: 'foliage' });
  const winter = closeupPalette({ night: 0, snow: 1, season: 'winter' });

  assert.ok(night.dim < day.dim, 'night mode dims street detail palette');
  assert.notEqual(foliage.planterPalette[0], day.planterPalette[0], 'foliage mode warms planter leaves');
  assert.notEqual(winter.planterPalette[0], day.planterPalette[0], 'winter mode shifts planters to frosted evergreen');
  assert.notEqual(winter.zebraFill, day.zebraFill, 'snow softens crosswalk paint alpha');
});

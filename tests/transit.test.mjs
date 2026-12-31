// Timetable buses: position along the route by the clock, service days, holidays, trips past midnight.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busesAt, prepare, burlingtonClock } from '../viewer/transit.js';
import { llaToEnu } from '../viewer/geo.js';
import fs from 'node:fs';
import fc from 'fast-check';
import { extrapolate } from '../viewer/planes.js';

const lat = 44.4759, lon0 = -73.22, lon1 = lon0 + 1000 / (111320 * Math.cos(lat * Math.PI / 180));
const mk = () => prepare({
  routes: { r7: ['7', '#ff0000', 'North Avenue'] },
  shapes: [[[lat, lon0, 10, 0], [lat, lon1, 10, 1000]]],
  services: [0b0000001, 0b0000001, 0],   // Mondays; Mondays (another service); only on listed dates
  trips: [
    ['r7', 0, 0, [8 * 3600, 0, 8 * 3600 + 600, 1000]],          // Mondays 8:00-8:10
    ['r7', 1, 0, [24 * 3600 + 600, 0, 24 * 3600 + 1200, 1000]],  // Monday's 00:10-00:20 (Tuesday early)
    ['r7', 2, 0, [12 * 3600, 0, 12 * 3600 + 600, 1000]],         // noon, special dates only
  ],
  dates: { 20261130: { off: [0], on: [] }, 20261201: { off: [], on: [2] } },
});

test('a bus halfway through its trip is halfway along the route', () => {
  const b = busesAt(mk(), { ymd: '20261109', wd: 0, s: 8 * 3600 + 300 });
  assert.equal(b.length, 1);
  const [e0] = llaToEnu(lat, lon0, 10), [e1] = llaToEnu(lat, lon1, 10);
  assert.ok(Math.abs(b[0].e - (e0 + e1) / 2) < 1, `${b[0].e} vs ${(e0 + e1) / 2}`);
  assert.ok(b[0].dir[0] > 0.99, 'heading east');
});

test('no bus before or after the trip, or on another day', () => {
  const d = mk();
  assert.equal(busesAt(d, { ymd: '20261109', wd: 0, s: 7 * 3600 }).length, 0);
  assert.equal(busesAt(d, { ymd: '20261109', wd: 0, s: 9 * 3600 }).length, 0);
  assert.equal(busesAt(d, { ymd: '20261110', wd: 1, s: 8 * 3600 + 300 }).length, 0);
});

test('a holiday takes only its own service off, and a special date adds one', () => {
  assert.equal(busesAt(mk(), { ymd: '20261130', wd: 0, s: 8 * 3600 + 300 }).length, 0);
  assert.equal(busesAt(mk(), { ymd: '20261201', wd: 1, s: 900 }).length, 1, 'Monday-night trip of the other service still runs');
  assert.equal(busesAt(mk(), { ymd: '20261201', wd: 1, s: 12 * 3600 + 300 }).length, 1);
  assert.equal(busesAt(mk(), { ymd: '20261202', wd: 2, s: 12 * 3600 + 300 }).length, 0);
});

test("a trip after midnight belongs to the day before", () => {
  const b = busesAt(mk(), { ymd: '20261110', wd: 1, s: 900 });
  assert.equal(b.length, 1);
});

test('the Burlington clock is in New York time', () => {
  const c = burlingtonClock(new Date('2026-11-10T13:30:00Z'));   // 8:30 am EST, a Tuesday
  assert.equal(c.ymd, '20261110'); assert.equal(c.wd, 1); assert.equal(Math.round(c.s), 8 * 3600 + 1800);
});

test('the Burlington clock gives the same answer whatever it was asked before, clock changes included', () => {
  // the answer worked out from scratch, with a formatter of its own
  const fresh = date => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hourCycle: 'h23',
    }).formatToParts(date).map(x => [x.type, x.value]));
    return { ymd: `${p.year}${p.month}${p.day}`, wd: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday),
      s: +p.hour * 3600 + +p.minute * 60 + +p.second + date.getMilliseconds() / 1000 };
  };
  const anyTime = fc.date({ min: new Date('2020-01-01T00:00:00Z'), max: new Date('2035-01-01T00:00:00Z'), noInvalidDate: true });
  // the hours around the spring and autumn clock changes of 2026 and 2027
  const nearChange = fc.tuple(fc.constantFrom('2026-03-08T07:00:00Z', '2026-11-01T06:00:00Z', '2027-03-14T07:00:00Z', '2027-11-07T06:00:00Z'),
    fc.integer({ min: -3 * 3600e3, max: 3 * 3600e3 })).map(([t, d]) => new Date(Date.parse(t) + d));
  // long ago, before railway time, when Burlington's clock was not a whole number of minutes from Greenwich
  const longAgo = fc.date({ min: new Date('1850-01-01T00:00:00Z'), max: new Date('1900-01-01T00:00:00Z'), noInvalidDate: true });
  // the turn of an hour, to the millisecond
  const nearHour = fc.tuple(anyTime, fc.integer({ min: -2, max: 2 })).map(([d, ms]) => new Date(Math.floor(d.getTime() / 3600e3) * 3600e3 + ms));
  // named cases: the last millisecond of an hour then the first of the next, at local midnight and at both
  // clock changes; and late evenings before railway time, when the local clock was 3 min 58 s off the hour
  for (const t of ['2026-11-10T05:00:00Z', '2026-03-08T07:00:00Z', '2026-11-01T06:00:00Z', '2026-07-04T04:00:00Z'])
    for (const d of [-1, 0, 1, -3600e3, 0]) { const at = new Date(Date.parse(t) + d); assert.deepEqual(burlingtonClock(at), fresh(at)); }
  for (const t of ['1860-06-01T04:30:00Z', '1860-06-01T04:56:01Z', '1860-06-01T04:56:03Z', '1870-01-01T04:59:59.999Z']) {
    const at = new Date(t); assert.deepEqual(burlingtonClock(at), fresh(at));
  }
  fc.assert(fc.property(fc.array(fc.oneof(anyTime, nearChange, nearHour, longAgo), { minLength: 1, maxLength: 20 }), dates => {
    for (const d of dates) assert.deepEqual(burlingtonClock(d), fresh(d));
  }), { numRuns: 300 });
});

test('the real timetable puts buses on the map on a weekday morning', () => {
  const data = prepare(JSON.parse(fs.readFileSync('viewer/transit.json', 'utf8')));
  const b = busesAt(data, { ymd: '20261110', wd: 1, s: 8 * 3600 });
  assert.ok(b.length >= 8 && b.length < 120, `${b.length} buses`);
  for (const x of b) assert.ok(Math.hypot(x.e, x.n) < 40000 && x.u > -20 && x.u < 200, JSON.stringify(x));
});

test('R17 the real timetable runs buses to Shelburne village and to Essex, at heights measured on the new ground', () => {
  const raw = JSON.parse(fs.readFileSync('viewer/transit.json', 'utf8'));
  const near = (lat, lon) => {
    let best = { d: Infinity };
    raw.shapes.forEach((s, i) => s.forEach(p => {
      const d = Math.hypot((p[0] - lat) * 111000, (p[1] - lon) * 79000);
      if (d < best.d) best = { d, i, h: p[2], dist: p[3] };
    }));
    // trips whose own timeline gets as far along the route as this point, not just trips on that route
    return { ...best, trips: raw.trips.filter(t => t[2] === best.i && t[3][t[3].length - 1] >= best.dist && t[3][1] <= best.dist).length };
  };
  // the village green on Route 7, Five Corners, Essex Center: [lat, lon, road height there in the map's metres]
  for (const [name, lat, lon, h] of [['Shelburne village', 44.3806, -73.2276, 17], ['Five Corners', 44.49068, -73.11136, 75], ['Essex Center', 44.5124, -73.0598, 118]]) {
    const n = near(lat, lon);
    assert.ok(n.d < 100, `${name}: nearest route point is ${Math.round(n.d)} m away`);
    assert.ok(n.trips >= 4, `${name}: ${n.trips} trips a day`);
    assert.ok(Math.abs(n.h - h) < 4, `${name}: bus height ${n.h}, road ${h}`);
  }
  // the feed times only some stops; the rest are timed by distance, so a trip still has a time at every stop
  assert.ok(raw.trips.reduce((n, t) => n + t[3].length, 0) > 55000, 'stops without a time of their own were dropped');
  for (const t of raw.trips) for (let k = 2; k < t[3].length; k += 2) assert.ok(t[3][k] >= t[3][k - 2], 'a trip never runs back in time');
});

test('a plane moves on by its speed, track and climb between reports', () => {
  const a = { lat: 44.47, lon: -73.21, altFt: 3000, gs: 100, track: 90, vr: 600, ground: false };
  const p = extrapolate(a, 10);
  const east = (p.lon - a.lon) * 111320 * Math.cos(44.47 * Math.PI / 180);
  assert.ok(Math.abs(east - 514.4) < 2, `${east} m east`);
  assert.ok(Math.abs(p.lat - a.lat) < 1e-6);
  assert.equal(Math.round(p.altFt), 3100);
  assert.deepEqual(extrapolate({ ...a, ground: true, gs: 1 }, 10).lat, a.lat, 'parked planes stay put');
  assert.ok(extrapolate(a, 600).lon - a.lon < 0.05, 'never guesses more than a minute ahead');
});

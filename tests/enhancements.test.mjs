// Unit tests for the modular viewer upgrades: hybrid local search, sky/seasons/scrubber,
// exclusive panel manager, aircraft classification, 3D building prism geometry, and guided tours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildLocalIndex, searchLocal, mergeSearchResults } from '../viewer/search.js';
import { skyState, seasonFor, formatMinutes } from '../viewer/sky.js';
import { PanelManager } from '../viewer/panels.js';
import { aircraftKind } from '../viewer/planes.js';
import { prismGeometry } from '../viewer/buildings.js';
import { TOURS, resolveTour } from '../viewer/tours.js';
import { llaToEnu, dampenPoint, compassBearing } from '../viewer/geo.js';
import { isOpenWater, isShelteredHarbor, distToBreakwater, pointOfSail, halton } from '../viewer/water.js';
import { eraColor, milestoneForYear, resolveBuildingYears, eraSourceLabel } from '../viewer/eras.js';
import { HUNT_CLUES, HUNT_THEMES, pickHuntDeck, dailyDateKey, dailySeedForDate, dailyHuntDeck, evaluateGuess, formatHuntScorecard, loadHuntStats, recordHuntResult } from '../viewer/hunt.js';
import ogHandler, { renderOgSvg, escapeXml } from '../api/og.js';
import busesHandler, { fetchLiveBuses } from '../api/buses.js';
import { momentsAt } from '../viewer/moments.js';
import { stormFlashLevel } from '../viewer/fx.js';
import { viewHash, readViewHash, readFollow, readHunt, flyBtvUrl } from '../viewer/share.js';

const labels = JSON.parse(fs.readFileSync(new URL('../viewer/labels.json', import.meta.url), 'utf8'));
const places = labels.places.map(([name, note, lat, lon, h]) => ({ name, note, lat, lon, h, offered: true }));

test('hybrid local search ranks Church Street and Church Street Marketplace at the top for "Church"', () => {
  const index = buildLocalIndex(places, labels);
  const hits = searchLocal(index, 'Church', 6);
  assert.ok(hits.length >= 2, `found ${hits.length} local hits for "Church"`);
  const topNames = hits.slice(0, 2).map(h => h.name);
  assert.ok(topNames.includes('Church Street Marketplace'), `top hits: ${topNames}`);
  assert.ok(topNames.includes('Church Street'), `top hits: ${topNames}`);
  // Merging remote Nominatim churches keeps local landmarks first and deduplicates identical names
  const remote = [
    { display_name: 'Church Street Marketplace, Burlington, Vermont', lat: '44.4787', lon: '-73.2127' },
    { display_name: 'First Congregational Church, Burlington, Vermont', lat: '44.4781', lon: '-73.2089' },
  ];
  const merged = mergeSearchResults(hits, remote, 6);
  assert.equal(merged.filter(m => m.name === 'Church Street Marketplace').length, 1, 'deduplicates marketplace');
  assert.equal(merged[0].local, true, 'local curated match stays first');
});

test('skyState computes day, golden hour, and night accurately for Burlington', () => {
  const noon = skyState(new Date('2026-06-15T16:30:00Z'));        // 12:30 PM EDT
  const sunsetTime = skyState(new Date('2026-06-16T00:25:00Z'));  // ~8:25 PM EDT near solstice sunset
  const midnight = skyState(new Date('2026-06-16T05:00:00Z'));    // 1:00 AM EDT
  assert.equal(noon.night, 0);
  assert.equal(noon.golden, 0);
  assert.ok(sunsetTime.golden > 0.3, `golden hour peaks near sunset (${sunsetTime.golden})`);
  assert.equal(midnight.night, 1);
  assert.equal(seasonFor(new Date('2026-10-12T16:00:00Z')), 'foliage');
  assert.equal(seasonFor(new Date('2026-01-15T16:00:00Z')), 'winter');
  assert.equal(seasonFor(new Date('2026-07-15T16:00:00Z')), 'summer');
  assert.equal(formatMinutes(0), '12:00 AM');
  assert.equal(formatMinutes(720), '12:00 PM');
  assert.equal(formatMinutes(17 * 60 + 30), '5:30 PM');
});

test('PanelManager enforces exclusivity and Escape priority', () => {
  const open = new Set();
  const pm = new PanelManager();
  pm.register('about', { isOpen: () => open.has('about'), close: () => open.delete('about') });
  pm.register('placesList', { isOpen: () => open.has('placesList'), close: () => open.delete('placesList') });
  pm.register('layers', { isOpen: () => open.has('layers'), close: () => open.delete('layers') });

  open.add('placesList');
  pm.closeOthers('about');
  open.add('about');
  assert.equal(open.has('placesList'), false, 'opening about closes placesList');
  assert.equal(open.has('about'), true);
  assert.equal(pm.handleEscape(), 'about');
  assert.equal(open.size, 0);
});

test('aircraftKind classifies Burlington aircraft types into distinct silhouettes', () => {
  assert.equal(aircraftKind('F35'), 'fighter');
  assert.equal(aircraftKind('C172'), 'prop');
  assert.equal(aircraftKind('R44'), 'heli');
  assert.equal(aircraftKind('UH60'), 'heli');
  assert.equal(aircraftKind('A320'), 'jet');
});

test('prismGeometry extrudes 3D base, roof, and vertical edges for tall buildings', () => {
  const ring = [[0, 0], [20, 0], [20, 15], [0, 15]];
  const tall = prismGeometry(ring, 30, 55, 0);
  assert.equal(tall.roof.length, 4);
  assert.equal(tall.base.length, 4);
  assert.equal(tall.walls.length, 4);
  assert.ok(tall.roof[0][1] < tall.base[0][1], 'roof projects higher up on screen than base');
  const flat = prismGeometry(ring, 30, 30, 0);
  assert.equal(flat.base, null);
  assert.equal(flat.walls.length, 0);
});

test('guided tours resolve every stop with valid isometric angles', () => {
  assert.ok(TOURS.length >= 3);
  for (const raw of TOURS) {
    const t = resolveTour(raw, places);
    assert.ok(t.stops.length >= 3, `${t.title} has at least 3 resolved stops`);
    for (const s of t.stops) {
      assert.ok([0, 1, 2, 3].includes(s.angle), `valid angle on ${s.name}`);
      assert.ok(Number.isFinite(s.lat) && Number.isFinite(s.lon), `coords on ${s.name}`);
    }
  }
});

test('Lake Champlain water mask excludes breakwaters, marina, Juniper Island, and land while distinguishing sheltered harbor', () => {
  const enu = (la, lo) => llaToEnu(la, lo, -0.9).slice(0, 2);
  assert.equal(isOpenWater(...enu(44.4760, -73.2125)), false, 'downtown land excluded');
  assert.equal(isOpenWater(...enu(44.4758, -73.22543)), false, 'main breakwater stone excluded');
  assert.equal(isOpenWater(...enu(44.48055, -73.22978)), false, 'north breakwater light excluded');
  assert.equal(isOpenWater(...enu(44.4802, -73.2254)), false, 'Burlington Harbor Marina excluded');
  assert.equal(isOpenWater(...enu(44.4502, -73.2760)), false, 'Juniper Island excluded');
  assert.ok(distToBreakwater(...enu(44.4758, -73.22543)) < 1, 'breakwater distance near zero on stone');

  const inner = enu(44.4755, -73.2238);
  assert.equal(isOpenWater(...inner), true, 'inner harbor open water included');
  assert.equal(isShelteredHarbor(...inner), true, 'inner harbor recognized as sheltered');

  const broad = enu(44.4755, -73.2385);
  assert.equal(isOpenWater(...broad), true, 'broad Burlington Bay included');
  assert.equal(isShelteredHarbor(...broad), false, 'broad lake outside breakwater is unsheltered');
});

test('Halton 2D sampling has near-zero diagonal correlation and pointOfSail classifies sailing angles', () => {
  let sx = 0, sy = 0, sxy = 0, sxx = 0, syy = 0;
  const N = 200;
  for (let i = 1; i <= N; i++) {
    const x = halton(i, 2), y = halton(i, 3);
    sx += x; sy += y; sxy += x * y; sxx += x * x; syy += y * y;
  }
  const corr = (N * sxy - sx * sy) / Math.sqrt((N * sxx - sx * sx) * (N * syy - sy * sy));
  assert.ok(Math.abs(corr) < 0.08, `Halton x/y correlation should be near zero (got ${corr.toFixed(3)})`);

  assert.equal(pointOfSail(320, 270).label, 'Close-hauled');
  assert.equal(pointOfSail(0, 270).label, 'Beam reach');
  assert.equal(pointOfSail(45, 270).label, 'Broad reach');
  assert.equal(pointOfSail(90, 270).label, 'Running downwind');
});

test('Architectural Era resolver maps historic landmarks, honors exact parcel years, and colors era bands', () => {
  const flynnEnu = llaToEnu(44.47547, -73.21304, 30);
  const sample = [
    { ring: [[flynnEnu[0], flynnEnu[1]], [flynnEnu[0] + 10, flynnEnu[1]]], base: 30, top: 48 },
    { ring: [[0, 0], [10, 0]], base: 30, top: 38 },
  ];
  const modeled = resolveBuildingYears(sample);
  assert.equal(modeled[0], 1930, 'The Flynn footprint resolves to 1930');
  const exact = resolveBuildingYears(sample, [0, 1888]);
  assert.equal(exact[1], 1888, 'explicit parcel YearBuilt overrides district model');
  assert.equal(milestoneForYear(1930).name, 'The Flynn');
  assert.match(eraColor(1870), /^rgba\(204,82,58,/);
  assert.match(eraColor(2015), /^rgba\(78,142,224,/);
});

test('Scavenger Hunt builds deterministic 5-clue decks, evaluates guesses, and formats emoji scorecards', () => {
  const deck = pickHuntDeck(5, 42);
  assert.equal(deck.length, 5);
  assert.equal(new Set(deck.map(c => c.name)).size, 5, 'all 5 clues are unique');
  const target = deck[0];
  const hit = evaluateGuess(target, target.e + 20, target.n - 15, false, 1);
  assert.equal(hit.found, true);
  assert.equal(hit.points, 200);
  assert.equal(hit.badge, '🟩');
  const miss = evaluateGuess(target, target.e - 1200, target.n, false, 1);
  assert.equal(miss.found, false);
  assert.match(miss.message, /to the east/);
  const card = formatHuntScorecard([{ badge: '🟩' }, { badge: '🟨' }, { badge: '⬜' }], 360, 'https://isoburlington.com/');
  assert.match(card, /🟩🟨⬜/);
  assert.match(card, /360\/600/);
});

test('/api/og renders valid 1200x630 SVG travel-poster card with safe XML escaping', () => {
  const svg = renderOgSvg({ title: 'Church St & <Lake>', sub: 'Burlington "Sunset"', mode: 'fireworks' });
  assert.match(svg, /^<\?xml/);
  assert.match(svg, /width="1200" height="630"/);
  assert.match(svg, /WATERFRONT FIREWORKS/);
  assert.match(svg, /Church St &amp; &lt;Lake&gt;/);
  assert.equal(escapeXml(`<script>"'&`), '&lt;script&gt;&quot;&#39;&amp;');
});

test('eraSourceLabel honestly distinguishes partial Burlington parcels from model-only fallback', () => {
  assert.equal(
    eraSourceLabel(0, 22456),
    'Estimated historic district model (not parcel records)',
  );
  assert.equal(
    eraSourceLabel(8500, 22456),
    'Burlington assessor parcels + estimated model for surrounding towns',
  );
  assert.equal(
    eraSourceLabel(500, 500),
    'City of Burlington assessor parcels',
  );
});

test('winter season mode activates Church Street holiday lights even outside late Nov to Jan 1', () => {
  const julyNight = new Date('2026-07-15T02:00:00Z');
  assert.equal(momentsAt(julyNight).holiday, false, 'ordinary July night has no holiday lights');
  assert.equal(momentsAt(julyNight, { seasonMode: 'winter' }).holiday, true, 'winter preview turns on holiday lights');
  assert.equal(momentsAt(julyNight, { seasonMode: 'summer' }).holiday, false);
});

test('stormFlashLevel yields subtle lightning flashes and stays strictly 0 under reduced motion', () => {
  let maxFlash = 0;
  let maxReduced = 0;
  for (let ms = 0; ms < 40000; ms += 50) {
    const t = ms / 1000;
    const f = stormFlashLevel(t, false);
    const r = stormFlashLevel(t, true);
    assert.ok(f >= 0 && f <= 0.35, `flash level ${f} stays subtle`);
    if (f > maxFlash) maxFlash = f;
    if (r > maxReduced) maxReduced = r;
  }
  assert.ok(maxFlash > 0.1, `storm produces at least one subtle lightning flash (got ${maxFlash})`);
  assert.equal(maxReduced, 0, 'prefers-reduced-motion disables lightning flashes');
});

test('viewHash and readViewHash stay backwards compatible and round-trip sc, se, w, f, and h', () => {
  const legacy = viewHash({ angle: 1, x: 100.4, y: -200.6, zoom: -1, time: 'night', moment: 'fireworks', list: 'abc_1' });
  assert.equal(legacy, '#a=1&x=100&y=-201&z=-1&t=night&m=fireworks&l=abc_1');
  const parsedLegacy = readViewHash(legacy);
  assert.deepEqual(parsedLegacy, { a: 1, x: 100, y: -201, z: -1, t: 'night' });

  const rich = viewHash({
    angle: 2, x: 420, y: -88, zoom: -1.5, time: 'live',
    scrub: 1125, season: 'foliage', weather: 'storm', follow: 'plane',
  });
  assert.equal(rich, '#a=2&x=420&y=-88&z=-1.5&sc=1125&se=foliage&w=storm&f=plane');
  const parsed = readViewHash(rich);
  assert.equal(parsed.sc, 1125);
  assert.equal(parsed.se, 'foliage');
  assert.equal(parsed.w, 'storm');
  assert.equal(parsed.f, 'plane');

  // Invalid values are ignored safely
  const bad = readViewHash('#a=0&x=10&y=20&z=-1&sc=9999&se=monsoon&w=lava&f=ufo!');
  assert.deepEqual(bad, { a: 0, x: 10, y: 20, z: -1, t: 'live' });

  // Standalone follow and hunt hash readers work without coordinates
  assert.equal(readFollow('#f=bus'), 'bus');
  assert.equal(readFollow('#f=boat:spirit'), 'boat:spirit');
  assert.equal(readHunt('#h=daily'), 'daily');
  assert.equal(readHunt('#h=waterfront'), 'waterfront');
  assert.equal(readHunt('#h=invalid!'), null);
});

test('flyBtvUrl passes current map center coordinates cleanly to Lake Effect', () => {
  const url = flyBtvUrl(44.4759123, -73.2160456, 'header');
  assert.equal(url, 'https://flyburlington.com/?utm_source=isoburlington&utm_medium=header&lat=44.4759&lon=-73.216');
  assert.equal(flyBtvUrl(NaN, -73.2, 'about'), 'https://flyburlington.com/?utm_source=isoburlington&utm_medium=about');
});

test('/api/og handler honors season, weather, scrub time, and follow params cleanly', () => {
  const headers = {};
  let statusCode = 0;
  let body = '';
  const res = {
    setHeader(k, v) { headers[k] = v; },
    status(c) { statusCode = c; return this; },
    send(s) { body = s; },
  };
  ogHandler({ url: '/api/og?title=Waterfront&se=winter&w=snow&sc=1260&f=bus' }, res);
  assert.equal(statusCode, 200);
  assert.match(headers['Content-Type'], /image\/svg\+xml/);
  assert.match(body, /WINTER ON THE LAKE/);
  assert.match(body, /Waterfront/);
});

test('Daily Challenge and themed Scavenger Hunts build deterministic decks, persist streaks, and share direct URLs', () => {
  assert.ok(HUNT_CLUES.length >= 18, `expanded clue bank has at least 18 clues (got ${HUNT_CLUES.length})`);
  // Zero em dashes in any clue or hint
  for (const c of HUNT_CLUES) {
    assert.ok(!c.clue.includes('—') && !c.hint.includes('—'), `no em dash in clue "${c.name}"`);
  }

  // Burlington local date rollover (UTC-4 in summer): 2026-06-15T03:00Z is still 2026-06-14 in Burlington
  assert.equal(dailyDateKey(new Date('2026-06-15T03:00:00Z')), '20260614');
  assert.equal(dailyDateKey(new Date('2026-06-15T05:00:00Z')), '20260615');
  assert.equal(dailySeedForDate(new Date('2026-06-15T12:00:00Z')), dailySeedForDate(new Date('2026-06-15T23:00:00Z')));
  assert.notEqual(dailySeedForDate(new Date('2026-06-15T12:00:00Z')), dailySeedForDate(new Date('2026-06-16T12:00:00Z')));

  const d1 = dailyHuntDeck(new Date('2026-06-15T15:00:00Z'));
  const d2 = dailyHuntDeck(new Date('2026-06-15T22:00:00Z'));
  assert.equal(d1.length, 5);
  assert.deepEqual(d1.map(c => c.name), d2.map(c => c.name), 'same Burlington date yields identical 5-clue Daily Challenge');

  for (const theme of Object.keys(HUNT_THEMES)) {
    const deck = pickHuntDeck(5, 99, theme);
    assert.equal(deck.length, 5, `theme "${theme}" produces 5 clues`);
    assert.equal(new Set(deck.map(c => c.name)).size, 5, `theme "${theme}" has 5 unique clues`);
  }

  // In-memory storage mock for streak & best-score persistence
  const bag = new Map();
  const mem = { getItem: k => bag.get(k) ?? null, setItem: (k, v) => bag.set(k, String(v)) };
  let stats = recordHuntResult(mem, { daily: true, theme: 'all', dateKey: '20260614', score: 820, maxScore: 1000 });
  assert.equal(stats.streak, 1);
  assert.equal(stats.lastDaily, '20260614');
  assert.equal(stats.best.daily, 820);
  // Repeating the same day keeps streak 1 and updates best score if higher
  stats = recordHuntResult(mem, { daily: true, theme: 'all', dateKey: '20260614', score: 940, maxScore: 1000 });
  assert.equal(stats.streak, 1);
  assert.equal(stats.best.daily, 940);
  // Next consecutive day increments streak to 2
  stats = recordHuntResult(mem, { daily: true, theme: 'all', dateKey: '20260615', score: 700, maxScore: 1000 });
  assert.equal(stats.streak, 2);
  // Gap resets streak to 1
  stats = recordHuntResult(mem, { daily: true, theme: 'all', dateKey: '20260618', score: 650, maxScore: 1000 });
  assert.equal(stats.streak, 1);
  // Non-daily themed hunt records per-theme best without breaking daily streak
  stats = recordHuntResult(mem, { daily: false, theme: 'waterfront', dateKey: '20260618', score: 880, maxScore: 1000 });
  assert.equal(stats.best.waterfront, 880);
  assert.equal(loadHuntStats(mem).streak, 1);

  const dailyCard = formatHuntScorecard([{ badge: '🟩' }, { badge: '🟨' }], 360, 'https://isoburlington.com/', { daily: true, dateKey: '20260615' });
  assert.match(dailyCard, /Daily Challenge 2026-06-15/);
  assert.match(dailyCard, /https:\/\/isoburlington\.com\/#h=daily/);
  const themeCard = formatHuntScorecard([{ badge: '🟩' }], 200, 'https://isoburlington.com/', { theme: 'waterfront' });
  assert.match(themeCard, /Waterfront/);
  assert.match(themeCard, /#h=waterfront/);
});

test('dampenPoint smoothly approaches target and compassBearing formats headings', () => {
  const step = dampenPoint([0, 0], [100, 50], 0.05, 8);
  assert.ok(step[0] > 0 && step[0] < 100, `smoothly interpolates x (${step[0]})`);
  assert.ok(step[1] > 0 && step[1] < 50, `smoothly interpolates y (${step[1]})`);
  const snapped = dampenPoint([0, 0], [100, 50], 0, 8, true);
  assert.deepEqual(snapped, [100, 50], 'snap jumps immediately across angle turns');
  assert.equal(compassBearing(0), 'N');
  assert.equal(compassBearing(90), 'E');
  assert.equal(compassBearing(225), 'SW');
});

test('/api/buses returns timetable fallback when SWIFTLY_API_KEY is unset and proxies cleanly when set', async () => {
  const prevKey = process.env.SWIFTLY_API_KEY;
  delete process.env.SWIFTLY_API_KEY;
  try {
    const headers = {};
    let statusCode = 0;
    let payload = null;
    const res = {
      setHeader(k, v) { headers[k] = v; },
      status(c) { statusCode = c; return this; },
      json(obj) { payload = obj; },
    };
    await busesHandler({}, res);
    assert.equal(statusCode, 200);
    assert.equal(payload.live, false);
    assert.equal(payload.source, 'timetable');
    assert.deepEqual(payload.vehicles, []);
    assert.match(headers['Cache-Control'], /max-age=/);
  } finally {
    if (prevKey !== undefined) process.env.SWIFTLY_API_KEY = prevKey;
  }

  // With a mock API key and Swiftly payload
  const liveRes = await fetchLiveBuses({
    apiKey: 'test-key-only',
    fetchImpl: async (url, init) => {
      assert.equal(init.headers.Authorization, 'test-key-only');
      return {
        ok: true,
        async json() {
          return {
            data: {
              vehicles: [
                { id: 'v1', routeId: '2', tripId: 't1', loc: { lat: 44.476, lon: -73.212, heading: 90, speed: 8.5 } },
                { id: 'bad', loc: {} },
              ],
            },
          };
        },
      };
    },
  });
  assert.equal(liveRes.live, true);
  assert.equal(liveRes.source, 'swiftly');
  assert.equal(liveRes.vehicles.length, 1);
  assert.equal(liveRes.vehicles[0].route, '2');

  // Graceful fallback on upstream failure
  const failRes = await fetchLiveBuses({
    apiKey: 'test-key-only',
    fetchImpl: async () => { throw new Error('network down'); },
  });
  assert.equal(failRes.live, false);
  assert.equal(failRes.source, 'timetable');
  assert.deepEqual(failRes.vehicles, []);
});




// Unit tests for all Isometric Burlington Mega-Pack upgrades:
// 1. /api/vermont-live parsers & graceful offline fallback
// 2. Aurora, 2024 Solar Eclipse, Moon-Path, ISS orbit, and Marching Lake-Effect Squall Wall
// 3. Two-Way Lake Effect portal URLs (time/mood/season/moment, bottle/drop) & gull flight-ribbon codec
// 4. Peephole Duel codec, daily challenge, 3-guess widening aperture & scorecard
// 5. Snowplow Scramble on real OSM streets.json graph
// 6. 1929 Trolley & Disappearing City presets, trolleys, and 8 archival newspaper pins
// 7. Midnight Burlington Night Owl vignettes & localStorage stamp card
// 8. Sun-Dial solar cast shadows & Brass Loupe presets
// 9. Stereo-panned Vermont acoustic sculpture (ice chirps & downtown folk plucks)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  parseSwpcKp, parseUsgsData, riverFlowScale, parseNdbcText, parseCelestrakIss,
  simulatedVermontLive, aggregateVermontLive,
} from '../api/vermont-live.js';
import { moonState, eclipseState, auroraIntensity, issPositionAt } from '../viewer/sky.js';
import { squallFrontState } from '../viewer/fx.js';
import {
  flyBtvUrl, flyGullUrlForView, bottleDropUrl, encodeGullPath, decodeGullPath, readGullPath,
  readHistoryYear, readPeephole, readStorm, readLoupe, viewHash, readViewHash,
} from '../viewer/share.js';
import {
  NIGHT_OWL_VIGNETTES, loadNightOwlStamps, stampNightOwl, nightOwlProgress, sampleGullPath,
} from '../viewer/moments.js';
import {
  PEEPHOLE_SPOTS, PEEPHOLE_APERTURES, encodePeephole, decodePeephole,
  dailyPeepholeChallenge, peepholeTargetEnu, evaluatePeepholeGuess, formatPeepholeScorecard,
} from '../viewer/peephole.js';
import {
  dailyStormSeed, createSnowplowState, plowSweep, stepSnowplow, formatSnowplowScorecard,
} from '../viewer/snowplow.js';
import {
  HISTORY_PRESETS, NEWSPAPER_PINS, TROLLEY_LINES, trolleysRunningIn,
  buildingHistoryState, trolleyPositionAt, historySummary,
} from '../viewer/history.js';
import { solarShadowVector, projectBuildingShadow, LOUPE_PRESETS } from '../viewer/loupe.js';
import { panForLandmark, shouldTriggerIceChirp, folkNoteFreq } from '../viewer/audio.js';
import { latLonToPx, llaToEnu } from '../viewer/geo.js';
import { insideRing } from '../viewer/buildings.js';
import { buildGraph } from '../viewer/traffic.js';

const grid = JSON.parse(fs.readFileSync(new URL('../viewer/grid-lite.json', import.meta.url), 'utf8'));
const streetsRaw = JSON.parse(fs.readFileSync(new URL('../viewer/streets.json', import.meta.url), 'utf8'));
const inRegion = (a, x, y) => insideRing(grid.angles[a].region, x, y);

test('vermont-live parsers handle SWPC Kp, USGS river/lake, NDBC Colchester Reef, CelesTrak ISS, and offline fallback', async () => {
  const kp = parseSwpcKp([
    ['time_tag', 'Kp', 'a_running', 'station_count'],
    ['2026-12-31 00:00:00.000', '5.33', '56', '8'],
  ]);
  assert.equal(kp.kp, 5.33);
  assert.equal(kp.active, true);
  assert.equal(kp.live, true);

  const usgs = parseUsgsData({
    value: {
      timeSeries: [
        { sourceInfo: { siteCode: [{ value: '04290500' }] }, variable: { variableCode: [{ value: '00060' }] }, values: [{ value: [{ value: '4200', dateTime: '2026-12-31T01:00:00Z' }] }] },
        { sourceInfo: { siteCode: [{ value: '04294500' }] }, variable: { variableCode: [{ value: '00065' }] }, values: [{ value: [{ value: '96.45', dateTime: '2026-12-31T01:00:00Z' }] }] },
        { sourceInfo: { siteCode: [{ value: '04294500' }] }, variable: { variableCode: [{ value: '00010' }] }, values: [{ value: [{ value: '1.2', dateTime: '2026-12-31T01:00:00Z' }] }] },
      ],
    },
  });
  assert.equal(usgs.river.cfs, 4200);
  assert.ok(usgs.river.flowScale > riverFlowScale(500), 'higher CFS yields larger Winooski Falls scale');
  assert.equal(usgs.lake.elevFt, 96.45);
  assert.equal(usgs.lake.tempC, 1.2);
  assert.equal(usgs.lake.freezeRisk, true);

  const ndbc = parseNdbcText(
    '#YY  MM DD hh mm WDIR WSPD GST  WVHT   DPD   APD MWD   PRES  ATMP  WTMP  DEWP  VIS PTDY  TIDE\n'
    + '#yr  mo dy hr mn degT m/s  m/s     m   sec   sec degT   hPa  degC  degC  degC  nmi  hPa    ft\n'
    + '2026 12 31 01 00 290  6.7  9.4   MM    MM    MM  MM  1015.2  -2.0   1.4   MM   MM   MM    MM\n',
  );
  assert.equal(ndbc.station, 'CLLV1');
  assert.equal(ndbc.windDeg, 290);
  assert.ok(Math.abs(ndbc.windMph - 15.0) < 0.2);

  const iss = parseCelestrakIss([{
    OBJECT_NAME: 'ISS (ZARYA)',
    EPOCH: '2026-12-31T00:00:00.000000',
    MEAN_MOTION: 15.495,
    INCLINATION: 51.64,
    RA_OF_ASC_NODE: 210.5,
    ARG_OF_PERICENTER: 80.1,
    MEAN_ANOMALY: 45.2,
    ECCENTRICITY: 0.0004,
  }]);
  assert.equal(iss.name, 'ISS (ZARYA)');
  assert.equal(iss.live, true);

  // Full offline fallback stays honest with mode='simulated'
  const offline = await aggregateVermontLive(async () => { throw new Error('offline'); }, new Date('2026-12-31T00:00:00Z'));
  assert.equal(offline.mode, 'simulated');
  assert.equal(offline.aurora.live, false);
  assert.equal(offline.river.live, false);
  assert.ok(offline.river.cfs > 0);
  assert.equal(simulatedVermontLive(new Date('2026-07-15T12:00:00Z')).lake.freezeRisk, false);
});

test('aurora, 2024 Total Solar Eclipse, Moon-Path, ISS orbit, and Marching Lake-Effect Squall Wall math', () => {
  assert.equal(auroraIntensity(2.0, 1.0, false), 0);
  assert.ok(auroraIntensity(6.5, 1.0, false) > 0.5);
  assert.equal(auroraIntensity(1.0, 0.0, true), 0.95);

  const ecl = eclipseState(true);
  assert.equal(ecl.active, true);
  assert.ok(ecl.night > 0.6 && ecl.golden > 0.8 && ecl.corona === 1);
  assert.equal(eclipseState(false).active, false);

  const moon = moonState(new Date('2026-12-24T04:00:00Z'));
  assert.ok(Number.isFinite(moon.azDeg) && moon.azDeg >= 0 && moon.azDeg < 360);
  assert.ok(moon.fraction >= 0 && moon.fraction <= 1);

  const iss = issPositionAt({
    name: 'ISS (ZARYA)', epoch: '2026-12-31T00:00:00Z', meanMotion: 15.495,
    inclinationDeg: 51.64, raanDeg: 210, argPerigeeDeg: 80, meanAnomalyDeg: 40, live: true,
  }, new Date('2026-12-31T00:15:00Z'));
  assert.ok(iss.lat >= -52 && iss.lat <= 52);
  assert.ok(iss.lon >= -180 && iss.lon <= 180);
  assert.equal(iss.altKm, 420);

  const sq1 = squallFrontState(1700000000000);
  const sq2 = squallFrontState(1700000000000);
  const sqLater = squallFrontState(1700000020000);
  assert.deepEqual(sq1, sq2, 'squall wall is strictly UTC deterministic');
  assert.ok(sq1.progress >= 0.08 && sq1.progress <= 0.92);
  assert.notEqual(sq1.progress, sqLater.progress);
});

test('Two-Way Portal URLs, Bottle/Crate drops, gull flight-ribbon codec, and #y=1929 hash disambiguation', () => {
  const rich = flyBtvUrl(44.4759, -73.2125, null, { time: 'night', mood: 'snow', season: 'winter', moment: 'aurora' });
  const u = new URL(rich);
  assert.equal(u.searchParams.get('time'), 'night');
  assert.equal(u.searchParams.get('mood'), 'snow');
  assert.equal(u.searchParams.get('season'), 'winter');
  assert.equal(u.searchParams.get('moment'), 'aurora');

  const [cx, cy] = latLonToPx(0, 44.4785, -73.2127, 34);
  const bUrl = new URL(bottleDropUrl({ angle: 0, x: cx, y: cy, message: 'Maple creemee on Church St', kind: 'bottle' }));
  assert.equal(bUrl.origin, 'https://flyburlington.com');
  assert.equal(bUrl.searchParams.get('bottle'), 'Maple creemee on Church St');
  const dUrl = new URL(bottleDropUrl({ angle: 0, x: cx, y: cy, message: 'Hot cider crate', kind: 'drop' }));
  assert.equal(dUrl.searchParams.get('drop'), 'Hot cider crate');

  // Gull flight-path delta codec round-trip + corruption safety + sampling
  const path = [
    { e: -420.5, n: 180.0, alt: 42.5 },
    { e: -360.0, n: 210.5, alt: 55.0 },
    { e: -280.5, n: 190.0, alt: 38.0 },
  ];
  const encoded = encodeGullPath(path);
  assert.ok(encoded && encoded.length < 180);
  const decoded = decodeGullPath(encoded);
  assert.deepEqual(decoded, path);
  assert.deepEqual(readGullPath(`#a=0&gull=${encoded}`), path);
  assert.equal(decodeGullPath('not-valid-base64!!!'), null);
  const mid = sampleGullPath(decoded, 0.5);
  assert.ok(Math.abs(mid.e - (-360)) < 0.01 && Math.abs(mid.alt - 55) < 0.01);

  // History year #y=1929 works standalone without colliding with map pixel y in #a=0&x=10&y=20&z=-1
  assert.equal(readHistoryYear('#y=1929'), 1929);
  assert.equal(readHistoryYear('#a=0&x=10&y=1929&z=-1'), null, 'map pixel y is never misread as a year');
  assert.equal(readHistoryYear('#a=0&x=10&y=20&z=-1&yr=1929'), 1929);
  const vh = viewHash({ angle: 0, x: 10, y: 20, zoom: -1, time: 'live', year: 1929, loupe: 'winter' });
  assert.match(vh, /&yr=1929/);
  assert.match(vh, /&loupe=winter/);
  assert.equal(readViewHash(vh).yr, 1929);
  assert.equal(readLoupe(vh), 'winter');
  assert.equal(readPeephole('#peep=daily'), 'daily');
  assert.equal(readStorm('#storm=20261231'), '20261231');
});

test('Peephole Duel codec, daily challenge, 3-guess widening aperture, and emoji scorecard', () => {
  const code = encodePeephole({ a: 3, x: -208, y: -1220, z: 0.5, hint: 'Church Street brick' });
  assert.ok(code);
  const dec = decodePeephole(code);
  assert.deepEqual(dec, { a: 3, x: -208, y: -1220, z: 0.5, hint: 'Church Street brick' });
  assert.equal(decodePeephole('***bad***'), null);

  const daily1 = dailyPeepholeChallenge('20261231');
  const daily2 = dailyPeepholeChallenge('20261231');
  assert.deepEqual(daily1, daily2);
  assert.ok(PEEPHOLE_SPOTS.length >= 10);

  const target = peepholeTargetEnu(daily1);
  const miss = evaluatePeepholeGuess(target, [target[0] - 800, target[1]], 1);
  assert.equal(miss.hit, false);
  assert.equal(miss.done, false);
  assert.equal(miss.nextAperture, PEEPHOLE_APERTURES[1]);
  assert.match(miss.message, /east/);

  const hit = evaluatePeepholeGuess(target, [target[0] + 35, target[1] - 25], 2);
  assert.equal(hit.hit, true);
  assert.equal(hit.done, true);
  assert.equal(hit.badge, '🟢');

  const card = formatPeepholeScorecard({ daily: true, dateKey: '20261231', badges: ['🔴', '🟢'], won: true, distM: 43, url: 'https://isoburlington.com/#peep=daily' });
  assert.match(card, /🔍 🔴🟢/);
  assert.match(card, /2\/3/);
});

test('Snowplow Scramble builds real OSM street lanes, clears drifts, triggers bus green waves, and completes after 90s', () => {
  const graph = buildGraph(streetsRaw);
  const [ce, cn] = llaToEnu(44.4772, -73.2132, 34);
  const seed = dailyStormSeed('20261231');
  const st = createSnowplowState(graph, [ce, cn], seed);
  assert.ok(st.segments.length >= 12, `expected real downtown OSM segments (got ${st.segments.length})`);
  assert.equal(st.timeLeft, 90);

  const busSeg = st.segments.find(s => s.busLane);
  assert.ok(busSeg, 'includes at least one GMT bus lane');
  // Sweep twice across the bus lane to clear drift completely
  plowSweep(st, busSeg.mid.e, busSeg.mid.n, 60);
  const res = plowSweep(st, busSeg.mid.e, busSeg.mid.n, 60);
  assert.equal(res.greenWave, true, 'clearing a bus lane triggers a green-wave speed burst');
  assert.ok(st.unstuck >= 1 && st.score >= 45 && st.greenWaveCount >= 1);

  stepSnowplow(st, 0.5);
  assert.ok(st.timeLeft < 90 && !st.done);
  // Step to end of 90s round
  for (let i = 0; i < 1000 && !st.done; i++) stepSnowplow(st, 0.1);
  assert.equal(st.done, true);
  assert.equal(st.timeLeft, 0);

  const card = formatSnowplowScorecard({
    dateKey: '20261231', score: st.score, unstuck: st.unstuck, lanesCleared: st.lanesCleared,
    greenWaveCount: st.greenWaveCount, url: 'https://isoburlington.com/#storm=20261231',
  });
  assert.match(card, /🚜/);
  assert.match(card, /green waves/);
});

test('1929 Trolley & Disappearing City presets, trolleys, and all 8 archival newspaper pins sit on drawn ground', () => {
  assert.deepEqual(HISTORY_PRESETS.map(p => p.year), [1895, 1929, 1960, 2026]);
  assert.equal(NEWSPAPER_PINS.length, 8);
  assert.equal(trolleysRunningIn(1895), true);
  assert.equal(trolleysRunningIn(1929), true);
  assert.equal(trolleysRunningIn(1960), false);
  assert.equal(buildingHistoryState(1916, 1929), 'standing');
  assert.equal(buildingHistoryState(1985, 1929), 'ghosted');

  for (const pin of NEWSPAPER_PINS) {
    assert.ok(inRegion(0, ...latLonToPx(0, pin.lat, pin.lon, pin.h)), `newspaper pin ${pin.id} inside drawn ground`);
  }
  for (const line of TROLLEY_LINES) {
    const p0 = trolleyPositionAt(line, 0);
    const p1 = trolleyPositionAt(line, 12);
    assert.ok(Number.isFinite(p0.e) && Number.isFinite(p1.n));
    assert.notEqual(p0.e, p1.e);
  }
  assert.match(historySummary(1929, 4200, 10000), /Traction streetcars running/);
});

test('Midnight Burlington Night Owl vignettes sit on drawn ground and stamp card persists cleanly', () => {
  assert.equal(NIGHT_OWL_VIGNETTES.length, 4);
  for (const v of NIGHT_OWL_VIGNETTES) {
    assert.ok(inRegion(0, ...latLonToPx(0, v.lat, v.lon, v.h)), `Night Owl vignette ${v.id} inside drawn ground`);
  }
  const mem = new Map();
  const fakeStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  assert.deepEqual(loadNightOwlStamps(fakeStorage), []);
  const r1 = stampNightOwl('firepits', fakeStorage);
  assert.equal(r1.added, true);
  const r2 = stampNightOwl('firepits', fakeStorage);
  assert.equal(r2.added, false);
  stampNightOwl('arthop', fakeStorage);
  assert.deepEqual(nightOwlProgress(loadNightOwlStamps(fakeStorage)), { count: 2, total: 4, complete: false });
});

test('Sun-Dial Cast Shadows project opposite the sun azimuth and Brass Loupe exposes 3 slice presets', () => {
  assert.equal(solarShadowVector(-5, 180).alpha, 0, 'no sun shadow at night');
  // Sun in the south (180 deg) casts shadows northward (+N)
  const vSouth = solarShadowVector(35, 180);
  assert.ok(vSouth.sn > 0.5 && Math.abs(vSouth.se) < 1e-6);

  const ring = [[0, 0], [20, 0], [20, 10], [0, 10]];
  const sh = projectBuildingShadow(ring, 30, 50, 35, 180);
  assert.ok(sh && sh.poly.length >= 4);
  const maxN = Math.max(...sh.poly.map(p => p[1]));
  assert.ok(maxN > 25, `shadow extends north beyond footprint (${maxN})`);
  assert.deepEqual(LOUPE_PRESETS.map(p => p.id), ['winter', 'night', '1895']);
});

test('Vermont Acoustic Sculpture stereo-pans landmarks across view angles and gates winter ice chirps', () => {
  // Angle 3 looks North (heading 0): screen-right is East (+E), so a landmark east of camera pans positive
  assert.ok(panForLandmark(0, 0, 700, 0, 3) > 0.4);
  // Angle 1 looks South (heading 180): screen-right is West (-E), so same east landmark pans negative
  assert.ok(panForLandmark(0, 0, 700, 0, 1) < -0.4);

  assert.equal(shouldTriggerIceChirp({ snow: 0.8, lakeTempC: 15, dLake: 500 }), true);
  assert.equal(shouldTriggerIceChirp({ snow: 0, lakeTempC: 1.5, dLake: 800 }), true);
  assert.equal(shouldTriggerIceChirp({ snow: 0, lakeTempC: 18, dLake: 500 }), false);
  assert.ok(folkNoteFreq(0) > 200 && folkNoteFreq(7) > folkNoteFreq(0));
});

test('Brass Loupe toolbar button, Charlotte places, and updated About page copy are wired', () => {
  const indexHtml = fs.readFileSync(new URL('../viewer/index.html', import.meta.url), 'utf8');
  const howHtml = fs.readFileSync(new URL('../viewer/how.html', import.meta.url), 'utf8');
  const labels = JSON.parse(fs.readFileSync(new URL('../viewer/labels.json', import.meta.url), 'utf8'));
  const extLite = JSON.parse(fs.readFileSync(new URL('../viewer/ext-lite.json', import.meta.url), 'utf8'));
  assert.match(indexHtml, /id="loupe-btn"[^>]*aria-pressed="false"/);
  assert.match(howHtml, /Brass Time-Slice Loupe/);
  assert.match(howHtml, /1929 Trolley and Disappearing City/);
  assert.match(howHtml, /NOAA SWPC/);
  assert.match(howHtml, /Charlotte/);
  const charlottePlaces = labels.places.filter(p => /Charlotte/i.test(p[0]));
  assert.ok(charlottePlaces.length >= 2, `expected >= 2 Charlotte places, got ${charlottePlaces.length}`);
  for (const [name, , lat, lon, h] of charlottePlaces) {
    const [x, y] = latLonToPx(0, lat, lon, h);
    assert.ok(insideRing(extLite['charlotte-west'][0], x, y), `${name} sits inside drawn charlotte-west ground`);
  }
});


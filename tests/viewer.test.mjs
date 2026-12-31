// End-to-end checks of the built site in a real browser (desktop + phone).
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { latLonToPx, llaToEnu, enuToPx, GROUND_U } from '../viewer/geo.js';
import { indexBuildings, insideRing } from '../viewer/buildings.js';
import { encodeList } from '../viewer/lists.js';
import { shardTest } from './helpers/shard.mjs';
import { TOWNS, searchBox } from '../viewer/towns.js';

const test = shardTest(nodeTest);   // scripts/test-js.mjs runs this file as several shares side by side
const PORT = +(process.env.VIEWER_PORT || 4817), URL0 = `http://127.0.0.1:${PORT}/`;
let server, browser;
const SHOTS = process.env.SHOTS_DIR;

before(async () => {
  server = spawn('python3', ['-m', 'http.server', String(PORT), '-d', 'site'], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 700));
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.kill(); });

async function open(opts) {
  const { snowDepth, hash, at, ...ctxOpts } = opts;
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  // a failed load is judged by its URL (the console message has none): only outside services and the
  // manifest (absent until a view is tiled) may fail
  page.on('console', m => { if (m.type() === 'error' && !/api\.weather\.gov|open-meteo|nominatim|manifest|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400 && !/api\.weather\.gov|open-meteo|nominatim|manifest\.json|\.webp$/.test(r.url())) errors.push(`${r.status()} ${r.url()}`); });
  // live flights come from a serverless function the static test server does not have: answer for it
  await page.route('**/api/flights', r => r.fulfill({ json: { now: Date.now(), ac: [
    { id: 'a1b2c3', flight: 'JBU1234', type: 'A320', lat: 44.4759, lon: -73.2121, altFt: 3000, ground: false, gs: 160, track: 15, vr: -700, age: 1 },
  ] } }));
  // live Vermont environmental feed also comes from a serverless function: answer deterministically
  await page.route('**/api/vermont-live', r => r.fulfill({ json: {
    now: Date.now(), mode: 'live',
    aurora: { kp: 2.3, active: false, live: true },
    river: { site: '04290500', cfs: 1600, flowScale: 1.0, live: true },
    lake: { site: '04294500', elevFt: 95.8, tempC: 14.0, tempF: 57, freezeRisk: false, live: true },
    reef: { station: 'CLLV1', windMph: 8.5, gustMph: 11.0, windDeg: 270, live: true },
    iss: { name: 'ISS (ZARYA)', epoch: new Date().toISOString(), meanMotion: 15.495, inclinationDeg: 51.64, raanDeg: 210, argPerigeeDeg: 80, meanAnomalyDeg: 40, live: true },
  } }));
  // snow lying at BTV (Open-Meteo): none unless a test says otherwise
  await page.route('**/api.open-meteo.com/**', r => r.fulfill({ json: { current: { snow_depth: snowDepth ?? 0 } } }));
  if (at) await page.clock.setFixedTime(new Date(at));   // a test whose result depends on the hour or the season
  await page.goto(URL0 + (hash || ''));
  await page.waitForFunction(() => window.__iso);
  return { ctx, page, errors };
}

test('desktop: loads, turns, zooms, sets time and weather', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  assert.equal(await page.isVisible('#layers'), false, 'layers panel starts closed');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-start.png` });
  const man = fs.existsSync('site/manifest.json') ? JSON.parse(fs.readFileSync('site/manifest.json', 'utf8')) : null;
  const ready = man && man.angles ? man.angles.map(Boolean) : [false, false, false, false];
  // while nothing is drawn the "being drawn" note is up; it goes once any view has tiles
  assert.equal(await page.isVisible('#drawing'), !ready.some(Boolean));
  if (!ready[0]) assert.ok(await page.locator('path.leaflet-interactive, .leaflet-overlay-pane path').count() >= 1, 'outline of the coming map');
  const firstReady = ready.indexOf(true);
  if (firstReady >= 0) {
    for (let i = 0; i < firstReady; i++) await page.click('#rot-right');
    await page.waitForFunction(() => [...document.querySelectorAll('.iso-tiles img')].some(i => i.complete && i.naturalWidth === 512), null, { timeout: 20000 });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-tiles.png` });
    for (let i = firstReady; i < 4; i++) await page.click('#rot-right');
  }
  // north arrow: angle 0 looks east, so north is to the left
  assert.match(await page.getAttribute('#compass', 'aria-label'), /left/);
  const c0 = await page.evaluate(() => window.__iso.toPx(window.__iso.map.getCenter()));
  await page.click('#rot-right');
  assert.match(await page.getAttribute('#compass', 'aria-label'), /down/);
  assert.equal(await page.evaluate(() => window.__iso.state.angle), 1);
  for (let i = 0; i < 3; i++) await page.click('#rot-right');
  assert.equal(await page.evaluate(() => window.__iso.state.angle), 0);
  const c1 = await page.evaluate(() => window.__iso.toPx(window.__iso.map.getCenter()));
  const tol = 1.5 * 2 ** -(await page.evaluate(() => window.__iso.map.getZoom()));
  assert.ok(Math.hypot(c0[0] - c1[0], c0[1] - c1[1]) <= tol, `a full turn returns to the same spot (${c0} vs ${c1})`);
  assert.match(page.url(), /#a=0&x=/);
  const z = await page.evaluate(() => window.__iso.map.getZoom());
  await page.click('#zoom-in'); await page.waitForTimeout(400);
  assert.ok(await page.evaluate(() => window.__iso.map.getZoom()) > z);
  await page.click('#layers-btn');
  await page.check('input[name=time][value=night]');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--night').trim()), '1.000');
  await page.check('input[name=wx][value=snow]');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-night-snow.png` });
  await page.check('input[name=time][value=day]');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--night').trim()), '0.000');
  // keyboard
  await page.keyboard.press(']');
  assert.equal(await page.evaluate(() => window.__iso.state.angle), 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// the place search service is answered here, so these tests check the map's own search and never skip
const CHURCH = [{ display_name: 'Church Street Marketplace, Burlington, Chittenden County, Vermont', lat: '44.4767', lon: '-73.2124' }];
const fakeSearch = (page, list, delay = 0) => page.route('https://nominatim.openstreetmap.org/**', async r => {
  const asked = new URL(r.request().url()).searchParams;      // answers only the question the search box asked
  if (asked.get('q') !== await page.inputValue('#q') || !asked.get('viewbox')) return r.fulfill({ status: 400 });
  if (delay) await new Promise(ok => setTimeout(ok, delay));
  await r.fulfill({ json: list, headers: { 'access-control-allow-origin': '*' } }).catch(() => {});
});

test('desktop: search finds Church Street and drops a pin', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  await fakeSearch(page, CHURCH);
  await page.fill('#q', 'Church Street Marketplace');
  await page.waitForSelector('#results button', { timeout: 8000 });
  await page.click('#results button >> nth=0');
  await page.waitForSelector('.pin-label');
  assert.match(await page.textContent('.pin-label'), /Church/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('desktop: Enter pressed straight after typing still goes to the place', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  await fakeSearch(page, CHURCH, 700);          // slower than the pause the map waits after a keystroke
  await page.fill('#q', 'Church Street Marketplace');
  await page.press('#q', 'Enter');
  await page.waitForSelector('.pin-label', { timeout: 8000 });
  assert.match(await page.textContent('.pin-label'), /Church/);
  await page.waitForTimeout(600);               // the pause has passed: no list opens over the answer
  assert.equal(await page.locator('#results button').count(), 0);
  await page.fill('#q', 'Church Street');       // with the list open, Enter closes it and goes
  await page.waitForSelector('#results button');
  await page.press('#q', 'Enter');
  await page.waitForFunction(() => document.querySelector('#results').hidden);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('desktop: a search that finds nothing says so without naming towns', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  await fakeSearch(page, []);
  await page.fill('#q', 'Nowhere at all');
  await page.waitForSelector('#results .empty', { timeout: 8000 });
  assert.equal(await page.textContent('#results .empty'), 'Nothing found in the area this map covers.');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('phone: nothing overflows and controls are reachable', async () => {
  const { ctx, page, errors } = await open({ ...devices['iPhone 13'] });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(overflow, false);
  for (const sel of ['#q', '#rot-left', '#rot-right', '#zoom-in', '#zoom-out', '#compass', '#tools-btn']) {
    const b = await page.locator(sel).boundingBox();
    assert.ok(b && b.x >= 0 && b.y >= 0 && b.x + b.width <= 390 && b.y + b.height <= 844, `${sel} on screen`);
    if (sel !== '#q') assert.ok(b.width >= 44 && b.height >= 44, `${sel} at least 44x44px (${b.width}x${b.height})`);
  }
  const credit = await page.locator('.status .credit-short').boundingBox();
  assert.ok(credit && credit.x >= 0 && credit.x + credit.width <= 390.5, `footer credit does not clip off right edge (${JSON.stringify(credit)})`);
  // secondary tools live cleanly inside the expandable mobile tools drawer
  await page.tap('#tools-btn');
  for (const sel of ['#layers-btn', '#share-btn', '#snap-btn', '#sound-btn', '#about-btn']) {
    const b = await page.locator(sel).boundingBox();
    assert.ok(b && b.x >= 0 && b.y >= 0 && b.x + b.width <= 390 && b.y + b.height <= 844, `${sel} in tools drawer on screen`);
    assert.ok(b.width >= 44 && b.height >= 44, `${sel} at least 44x44px`);
  }
  await page.keyboard.press('Escape');
  // brand and search must not overlap, and Fly as a Gull has a >=44px tap target with zero overlap
  const a = await page.locator('.brand').boundingBox(), s = await page.locator('#search').boundingBox();
  const fly = await page.locator('#fly-btv').boundingBox();
  const town = await page.locator('#town-btn').boundingBox();
  assert.ok(a.y + a.height <= s.y + 1, `brand above search (${JSON.stringify(a)} ${JSON.stringify(s)})`);
  assert.ok(fly && fly.width >= 44 && fly.height >= 44, `#fly-btv at least 44x44px (${JSON.stringify(fly)})`);
  assert.ok(fly.x >= 0 && fly.x + fly.width <= 390 && fly.y >= 0 && fly.y + fly.height <= s.y + 1, `#fly-btv stays inside header above search`);
  assert.ok(!town || town.x + town.width <= fly.x + 1, `town button and #fly-btv do not overlap`);
  const flyMeta = await page.evaluate(() => { const el = document.querySelector('#fly-btv'); return { href: el.href, target: el.target, rel: el.rel }; });
  assert.equal(flyMeta.target, '_blank');
  assert.match(flyMeta.rel, /\bnoopener\b/);
  assert.match(flyMeta.href, /^https:\/\/flyburlington\.com\/\?lat=-?\d+\.\d+&lon=-?\d+\.\d+$/);
  await page.tap('#rot-left');
  assert.equal(await page.evaluate(() => window.__iso.state.angle), 3);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone.png` });
  assert.deepEqual(errors, []);
  await ctx.close();
});

// the Hilton's roof (60 Battery St), from the same footprints the map uses: [map x, map y at angle 0, its outline]
function hiltonRoof() {
  const index = indexBuildings(JSON.parse(fs.readFileSync('viewer/buildings.json', 'utf8')));
  const [e, n] = llaToEnu(44.477999, -73.218176, 0);
  const c = b => b.ring.reduce((s, p) => [s[0] + p[0] / b.ring.length, s[1] + p[1] / b.ring.length], [0, 0]);
  const b = index.list.reduce((m, b) => { const [x, y] = c(b), [mx, my] = c(m); return (x - e) ** 2 + (y - n) ** 2 < (mx - e) ** 2 + (my - n) ** 2 ? b : m; });
  return { px: enuToPx(0, ...c(b), b.top), ring: b.ring };
}
const onScreen = (page, [x, y]) => page.evaluate(([x, y]) => { const p = window.__iso.map.latLngToContainerPoint([-y, x]); return [Math.round(p.x), Math.round(p.y)]; }, [x, y]);

test('tap a building: the one you see, its public record, outlined, with no owners or values', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1280, height: 820 } });
  const asked = [];
  let answer = { found: true, address: '60 Battery St', town: 'Burlington', built: 1975, kind: 'Hotel', use: 'Commercial', source: 'City of Burlington assessor', outline: null };
  await page.route('**/api/building**', r => {
    asked.push(new URL(r.request().url()).searchParams.get('pts'));
    r.fulfill(typeof answer === 'number' ? { status: answer, json: { found: false, error: 'lookup failed' } } : { json: answer });
  });
  const roof = hiltonRoof();
  await page.evaluate(([x, y]) => window.__iso.map.setView([-y, x], -1, { animate: false }), roof.px);
  await page.waitForTimeout(800);
  // zoomed right out, a tap is just a tap
  await page.evaluate(() => window.__iso.map.setZoom(-3, { animate: false }));
  await page.mouse.click(...await onScreen(page, roof.px));
  await page.waitForTimeout(700);
  assert.ok(await page.isHidden('#bldg')); assert.equal(asked.length, 0);
  await page.evaluate(() => window.__iso.map.setZoom(-1, { animate: false }));
  await page.waitForTimeout(300);
  // a double-click zooms in, and is not a tap on a building
  await page.mouse.dblclick(...await onScreen(page, roof.px));
  await page.waitForTimeout(900);
  assert.equal(asked.length, 0, 'no lookup on a double-click'); assert.ok(await page.isHidden('#bldg'));
  await page.evaluate(() => window.__iso.map.setZoom(0, { animate: false }));
  await page.waitForTimeout(300);
  // a tap on the roof asks about a point inside that building, not the lot behind it
  await page.mouse.click(...await onScreen(page, roof.px));
  await page.waitForSelector('#bldg:not([hidden])');
  await page.waitForFunction(() => document.querySelector('#bldg-title').textContent === '60 Battery St');
  assert.equal(await page.textContent('#bldg .bldg-line'), 'Hotel, built 1975');
  assert.match(await page.textContent('#bldg .bldg-src'), /Owners and values are left out/);
  assert.equal(asked.length, 1);
  const [lat, lon] = asked[0].split(';')[0].split(',').map(Number);
  assert.match(asked[0], /^44\.\d{1,5},-73\.\d{1,5};44\.\d{1,5},-73\.\d{1,5}$/, 'a point in the building and its middle, to about a metre');
  const [e, n] = llaToEnu(lat, lon, 0);
  assert.ok(insideRing(roof.ring, e, n), `${asked[0]} is inside the Hilton`);
  assert.equal(await page.locator('path.bldg-outline').count(), 1, 'the building is outlined');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'bldg-close', 'focus moves to the card');
  // the outline turns with the map
  const before = await page.locator('path.bldg-outline').getAttribute('d');
  await page.evaluate(() => window.__iso.rotate(1));
  await page.waitForTimeout(300);
  assert.notEqual(await page.locator('path.bldg-outline').getAttribute('d'), before);
  const ev = await page.evaluate(() => window.__isoEvents.filter(e => e.event === 'building_tapped').map(e => e.props));
  assert.deepEqual(ev, [{ found: true, town: 'Burlington', built: true, building: true }], 'never the address');
  await page.keyboard.press('Escape');
  assert.ok(await page.isHidden('#bldg'));
  assert.equal(await page.locator('path.bldg-outline').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'map', 'Escape hands focus back to the map');
  // a tap followed at once by "make a list" opens the list maker, not a card on top of it
  await page.mouse.click(...await onScreen(page, roof.px));
  await page.click('#places-btn'); await page.click('#mk-open');
  await page.waitForTimeout(900);
  assert.ok(await page.isHidden('#bldg')); assert.ok(await page.isVisible('#mklist'));
  await page.click('#mk-close');
  // with the layers panel open, a tap on the map only closes it
  await page.click('#layers-btn');
  assert.ok(await page.isVisible('#layers'));
  await page.mouse.click(640, 400);
  await page.waitForTimeout(700);
  assert.ok(await page.isHidden('#layers')); assert.ok(await page.isHidden('#bldg')); assert.equal(asked.length, 1);
  // the records being down is said plainly, not as "nothing there"
  answer = 503;
  await page.mouse.click(640, 400);
  await page.waitForFunction(() => /Couldn.t reach the public records/.test(document.querySelector('#toast').textContent));
  assert.ok(await page.isHidden('#bldg'));
  // nothing on record: a short note, no card
  answer = { found: false };
  await page.mouse.click(600, 380);
  await page.waitForFunction(() => /No (public record|building there)/.test(document.querySelector('#toast').textContent));
  assert.ok(await page.isHidden('#bldg'));
  assert.deepEqual(errors.filter(e => !/503/.test(e)), []);
  await ctx.close();
});

test('phone: a building card hides a list being viewed, and gives it back when closed', async () => {
  const items = [{ name: 'Church Street', note: 'Start here.', lat: 44.4780, lon: -73.2128 }];
  const code = encodeList({ title: 'Stay', items });
  const { ctx, page, errors } = await open({ ...devices['iPhone 13'], hash: `#l=${code}` });
  await page.route('**/api/building**', r => r.fulfill({ json: { found: true, address: '60 Battery St', town: 'Burlington', built: null, kind: 'Hotel', use: null, source: 's', outline: null } }));
  await page.waitForSelector('#vlist:not([hidden])');
  const roof = hiltonRoof();
  await page.evaluate(([x, y]) => window.__iso.map.setView([-y, x], 0, { animate: false }), roof.px);
  await page.waitForTimeout(800);
  await page.mouse.click(...await onScreen(page, roof.px));
  await page.waitForSelector('#bldg:not([hidden])');
  assert.ok(await page.isHidden('#vlist'), 'the list steps aside');
  await page.click('#bldg-close');
  assert.ok(await page.isVisible('#vlist'), 'and comes back');
  // the list maker opened from a building card keeps the list out of its way
  await page.mouse.click(...await onScreen(page, roof.px));
  await page.waitForSelector('#bldg:not([hidden])');
  await page.evaluate(() => document.querySelector('#mk-open').click());   // the maker's own button, wherever it sits
  assert.ok(await page.isVisible('#mklist')); assert.ok(await page.isHidden('#vlist')); assert.ok(await page.isHidden('#bldg'));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the Amtrak train parks at Union Station overnight and says so', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  await page.waitForFunction(() => window.__iso.buses.data);
  // 11 pm on a Tuesday, looking at the waterfront by the station
  await page.evaluate(() => {
    window.__iso.buses.offsetMs = Date.parse('2026-11-25T04:00:00Z') - Date.now();   // inside the feed's dates
    window.__iso.goTo(44.4757, -73.2195, 'Union Station');
  });
  await page.waitForTimeout(1600);
  await page.evaluate(() => window.__iso.map.setZoom(-0.5, { animate: false }));
  await page.waitForFunction(() => window.__iso.buses.drawn.filter(d => d.b.train).length === 6, null, { timeout: 5000 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-train.png` });
  const p = await page.evaluate(() => { const d = window.__iso.buses.drawn.find(d => d.b.train && document.elementFromPoint(d.x, d.y)?.closest('#map')); return d && [d.x, d.y]; });
  assert.ok(p, 'a car of the train in the open map');
  await page.mouse.move(p[0], p[1]);
  await page.waitForSelector('#bus-tip:not([hidden])', { timeout: 3000 });
  assert.equal(await page.textContent('#bus-tip b'), 'Amtrak Ethan Allen Express');
  assert.match(await page.textContent('#bus-tip .long'), /Parked at Union Station/);
  assert.match(await page.textContent('#bus-tip .until'), /leaves for New York at 9:25 am/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('buses run on the timetable and say which route they are', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  await page.waitForFunction(() => window.__iso.buses.data);
  // 8:30 am on a Tuesday in Burlington, looking at downtown
  await page.evaluate(() => {
    const target = Date.parse('2026-11-10T13:30:00Z');
    window.__iso.buses.offsetMs = target - Date.now();
    window.__iso.goTo(44.4759, -73.2121, 'Downtown');
  });
  await page.waitForTimeout(1600);
  await page.evaluate(() => window.__iso.map.setZoom(-3, { animate: false }));
  await page.waitForFunction(() => window.__iso.buses.drawn.length > 0, null, { timeout: 5000 });
  const n = await page.evaluate(() => window.__iso.buses.drawn.length);
  assert.ok(n >= 2 && n < 80, `${n} buses on screen`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-buses.png` });
  // a bus that is not under one of the floating cards
  const p = await page.evaluate(() => { const d = window.__iso.buses.drawn.find(d => document.elementFromPoint(d.x, d.y)?.closest('#map')); return d && [d.x, d.y]; });
  assert.ok(p, 'a bus in the open map');
  await page.mouse.move(p[0], p[1]);
  await page.waitForSelector('#bus-tip:not([hidden])', { timeout: 3000 });
  assert.match(await page.textContent('#bus-tip b'), /^Route \w+/);
  await page.click('#layers-btn');
  await page.uncheck('#show-buses');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.__iso.buses.drawn.length), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a live plane is drawn at its altitude and says what it is', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  await page.evaluate(() => window.__iso.goTo(44.4759, -73.2121, 'Downtown'));
  await page.waitForTimeout(1600);
  await page.evaluate(() => window.__iso.map.setZoom(-3, { animate: false }));
  await page.waitForFunction(() => window.__iso.planes.drawn.length === 1, null, { timeout: 15000 });
  const p = await page.evaluate(() => { const d = window.__iso.planes.drawn[0]; return [d.x, d.y]; });
  // 3000 ft up, so drawn well above the downtown pin on screen
  const pin = await page.evaluate(() => { const r = document.querySelector('.pin-dot').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  assert.ok(pin[1] - p[1] > 100, `plane ${p} vs pin ${pin}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-plane.png` });
  await page.mouse.move(p[0], p[1]);
  await page.waitForSelector('#bus-tip:not([hidden])', { timeout: 3000 });
  assert.equal(await page.textContent('#bus-tip b'), 'JBU1234');
  assert.match(await page.textContent('#bus-tip .long'), /A320 · 2,9\d\d ft|A320 · 3,000 ft/);
  await page.click('#layers-btn');
  await page.uncheck('#show-planes');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.__iso.planes.drawn.length), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('first visit shows a hint once; ? explains how to use the map', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.waitForSelector('#hint:not([hidden])');
  await page.click('#hint-more');
  await page.waitForSelector('#about:not([hidden])');
  assert.match(await page.textContent('#about'), /Turn the city/);
  assert.match(await page.textContent('#about'), /Isometric Toronto/);
  const box = await page.locator('#about').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844, JSON.stringify(box));
  assert.ok(await page.isHidden('#hint'), 'opening the guide dismisses the hint');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-about.png` });
  await page.click('#about-close');
  assert.ok(await page.isHidden('#about'));
  await page.reload();
  await page.waitForFunction(() => window.__iso && window.__iso.map._loaded);
  await page.waitForTimeout(300);
  assert.ok(await page.isHidden('#hint'), 'the hint shows only once');
  await page.click('#tools-btn');
  await page.click('#about-btn');
  await page.waitForSelector('#about:not([hidden])');
  assert.ok(await page.isVisible('#tip-link'), 'the Venmo button shows in the guide');
  await page.keyboard.press('Escape');
  assert.ok(await page.isHidden('#about'));
  assert.match(await page.textContent('.status .credit-short'), /Google/);
  assert.equal(await page.getAttribute('#tip-link', 'href'), 'https://venmo.com/morgan-holland?txn=pay&note=Isometric%20Burlington%20%E2%98%95');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('analytics: records turns, guide opens and tips, and stays silent off the live domain', async () => {
  // a June noon: no holiday lights or fireworks to report as moments
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 }, at: '2026-06-15T16:00:00Z' });
  const posthogCalls = [];
  page.on('request', r => { if (/posthog\.com/.test(r.url())) posthogCalls.push(r.url()); });
  await page.waitForFunction(() => window.__iso.map._loaded);
  await page.click('#rot-right');
  await page.click('#about-btn');
  await page.waitForSelector('#about:not([hidden])');
  // the Venmo link opens a new tab; keep the click local
  await ctx.route('https://venmo.com/**', r => r.fulfill({ body: 'ok' }));
  await page.click('#tip-link');
  const events = await page.evaluate(() => window.__isoEvents);
  assert.deepEqual(events.map(e => e.event), ['map_rotated', 'about_opened', 'tip_clicked']);
  assert.deepEqual(events[0].props, { angle: 1, direction: 'right' });
  assert.deepEqual(events[2].props, { placement: 'about' });
  assert.equal(await page.evaluate(() => typeof window.posthog), 'undefined', 'PostHog is not loaded on localhost');
  assert.deepEqual(posthogCalls, []);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('zoomed in: street names are drawn crisp, on the streets, and out of the way of buildings', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  await page.waitForFunction(() => window.__iso.labels.data);
  // downtown at the drawing's own size (zoom 0)
  await page.evaluate(() => { window.__iso.goTo(44.4766, -73.2125, 'Downtown'); });
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__iso.map.setZoom(0, { animate: false }));
  await page.waitForFunction(() => window.__iso.labels.placed && window.__iso.labels.placed.length >= 3, null, { timeout: 5000 });
  const names = await page.evaluate(() => window.__iso.labels.shown);
  assert.ok(names.includes('Main Street'), `Main Street labelled (${names})`);
  // the canvas is drawn at the screen's real pixel density
  assert.equal(await page.evaluate(() => document.querySelector('#labels').width), 1400 * (await page.evaluate(() => Math.min(devicePixelRatio, 2))));
  // never on a stretch a building stands in front of
  const bad = await page.evaluate(() => window.__iso.labels.audit());
  assert.deepEqual(bad, []);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-labels.png` });
  // zoomed out to the whole city: neighbourhoods and the lake instead of side streets
  await page.evaluate(() => window.__iso.map.setZoom(-4.5, { animate: false }));
  await page.waitForTimeout(300);
  const far = await page.evaluate(() => window.__iso.labels.shown);
  assert.ok(far.includes('DOWNTOWN') && far.includes('Lake Champlain'), `overview names (${far})`);
  assert.ok(!far.includes('Orchard Terrace'), 'no side streets from far away');
  // the paper grain grows as you zoom past the drawing's resolution
  const paper = () => page.evaluate(() => +getComputedStyle(document.documentElement).getPropertyValue('--paper'));
  assert.equal(await paper(), 0);
  await page.evaluate(() => window.__iso.map.setZoom(2, { animate: false }));
  await page.waitForTimeout(100);
  assert.equal(await paper(), 1);
  // names can be switched off
  await page.click('#layers-btn');
  await page.uncheck('#show-labels');
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.__iso.labels.placed.length), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('places worth a look: pins and the ★ list open a note, and turn with the map', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  await page.waitForFunction(() => window.__iso.places.list.length >= 10);
  await page.click('#places-btn');
  await page.waitForSelector('#places-list:not([hidden])');
  const items = await page.locator('#places-list button').allTextContents();
  assert.ok(items.includes('Battery Park'), items.join(', '));
  await page.click('#places-list button:text("Battery Park")');
  await page.waitForSelector('#place:not([hidden])');
  assert.equal(await page.textContent('#place h2'), 'Battery Park');
  assert.match(await page.textContent('#place p'), /1812/);
  assert.ok(await page.isHidden('#places-list'), 'the list closes when a place opens');
  await page.waitForTimeout(1500);
  const pin = page.locator('.place-pin[aria-label^="Battery Park"]');
  const b = await pin.boundingBox();
  assert.ok(b && Math.abs(b.x - 700) < 120 && Math.abs(b.y - 440) < 120, `the map flies to the pin (${JSON.stringify(b)})`);
  await page.keyboard.press('Escape');
  assert.ok(await page.isHidden('#place'));
  // a pin itself opens its note
  await pin.click();
  await page.waitForSelector('#place:not([hidden])');
  assert.equal(await page.textContent('#place h2'), 'Battery Park');
  await page.click('#place-close');
  // turning the map moves the pins with it
  await page.click('#rot-right');
  assert.ok(await page.locator('.place-pin[aria-label^="Battery Park"]').count() === 1);
  const ev = await page.evaluate(() => window.__isoEvents.filter(e => e.event === 'place_opened').map(e => e.props.via));
  assert.deepEqual(ev, ['list', 'pin']);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('About page: drag to compare, and a change-log link opens its spot', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1200, height: 860 } });
  await page.goto(URL0 + 'how.html');
  const frame = page.locator('.compare .frame');
  await frame.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const imgs = [...document.querySelectorAll('.compare img')];
    return imgs.length === 2 && imgs.every(i => i.complete && i.naturalWidth >= 720) && imgs[0].naturalWidth === imgs[1].naturalWidth && imgs[0].naturalHeight === imgs[1].naturalHeight;
  });
  const cut = () => frame.evaluate(f => parseFloat(f.style.getPropertyValue('--cut')));
  assert.equal(await cut(), 50, 'starts half and half');
  // the "before" picture is cut where the slider is: drag from the middle towards the left
  const box = await frame.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  const dragged = await cut();
  assert.ok(dragged > 12 && dragged < 28, `dragged to about a fifth (${dragged})`);
  // what is drawn follows: the "before" picture is cut at the same place, and the knob sits there
  const clip = await page.locator('.compare .before').evaluate(i => getComputedStyle(i).clipPath);
  assert.match(clip, new RegExp(`inset\\(0(px)? calc\\(100% - ${dragged}%\\)|inset\\(0(px)? ${100 - dragged}%`), `clipped at ${dragged}% (${clip})`);
  const knob = await page.locator('.compare .knob').boundingBox();
  assert.ok(Math.abs(knob.x + knob.width / 2 - (box.x + box.width * dragged / 100)) < 3, 'the knob is on the cut');
  assert.match(await page.getAttribute('.compare input', 'aria-valuetext'), new RegExp(`^${dragged}% Google`));
  // and from the keyboard
  await page.focus('.compare input');
  await page.keyboard.press('ArrowRight');
  assert.equal(await cut(), dragged + 1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/how-compare.png` });
  // the numbers row and change log fit a phone
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'fits a phone');
  // clicking a change-log thumbnail opens the map on that spot
  const firstThumb = page.locator('.log a.log-thumb').first();
  await firstThumb.scrollIntoViewIfNeeded();
  await firstThumb.click();
  await page.waitForFunction(() => window.__iso);
  // and "Look for Champ" opens the map with Champ asked for
  await page.goto(URL0 + 'how.html');
  await page.click('.log a[href="./#m=champ"]');
  await page.waitForFunction(() => window.__iso && window.__iso.state.moment === 'champ');
  assert.equal(await page.evaluate(() => window.__iso.moments.on), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('About page on a phone: a sideways swipe moves the cut, an up-and-down swipe scrolls the page', async () => {
  const { ctx, page, errors } = await open({ ...devices['iPhone 13'] });
  await page.goto(URL0 + 'how.html');
  await page.locator('.compare .frame').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => [...document.querySelectorAll('.compare img')].every(i => i.complete && i.naturalWidth === 720 && !i.currentSrc.includes('-1x.')));
  const cdp = await ctx.newCDPSession(page);
  const swipe = async (from, to) => {
    const pt = ([x, y]) => [{ x, y, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(from) });
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt([from[0] + (to[0] - from[0]) * i / 8, from[1] + (to[1] - from[1]) * i / 8]) });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(300);
  };
  const cut = () => page.locator('.compare .frame').evaluate(f => parseFloat(f.style.getPropertyValue('--cut')));
  let box = await page.locator('.compare .frame').boundingBox();
  const cy = box.y + box.height / 2;
  await swipe([box.x + box.width * 0.7, cy], [box.x + box.width * 0.2, cy]);
  const c = await cut();
  assert.ok(c > 12 && c < 30, `a sideways swipe moves the cut (${c})`);
  const y0 = await page.evaluate(() => scrollY);
  box = await page.locator('.compare .frame').boundingBox();
  await swipe([box.x + box.width * 0.8, box.y + box.height * 0.8], [box.x + box.width * 0.8, box.y + 10]);
  assert.ok(await page.evaluate(() => scrollY) > y0 + 40, 'the page scrolls');
  assert.equal(await cut(), c, 'scrolling past the picture leaves the cut alone');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('corrections: "Something wrong here?" sends a note with the spot in the middle of the map', async () => {
  // the map centred on the Flynn (Main Street), seen from the second side
  const [fx, fy] = latLonToPx(1, 44.47600, -73.21300, GROUND_U);
  const { ctx, page, errors } = await open({ viewport: { width: 1280, height: 820 }, hash: `#a=1&x=${Math.round(fx)}&y=${Math.round(fy)}&z=0` });
  await page.click('#about-btn');
  await page.click('#fix-open');
  assert.ok(await page.isHidden('#about'), 'the guide steps aside');
  assert.ok(await page.isVisible('#fix'));
  assert.ok(await page.isVisible('#fix-aim'), 'a crosshair marks the spot being reported');
  const aim = await page.locator('#fix-aim').boundingBox();
  assert.ok(Math.abs(aim.x + aim.width / 2 - 640) < 2 && Math.abs(aim.y + aim.height / 2 - 410) < 2, 'the crosshair is the middle of the map');
  assert.ok(await page.isDisabled('#fix-send'), 'nothing to send yet');
  await page.fill('#fix-note', 'The church steeple is missing.');
  await page.click('#fix-send');
  const ev = await page.evaluate(() => window.__isoEvents.filter(e => e.event === 'correction_sent').map(e => e.props));
  assert.equal(ev.length, 1);
  const st = await page.evaluate(() => { const [x, y] = window.__iso.toPx(window.__iso.map.getCenter()); return { a: window.__iso.state.angle, x: Math.round(x), y: Math.round(y), z: window.__iso.map.getZoom() }; });
  assert.deepEqual([ev[0].note, ev[0].angle, ev[0].x, ev[0].y, ev[0].zoom], ['The church steeple is missing.', st.a, st.x, st.y, st.z]);
  assert.ok(Math.abs(ev[0].lat - 44.476) < 1e-4 && Math.abs(ev[0].lon + 73.213) < 1e-4, `the spot is the Flynn (${ev[0].lat}, ${ev[0].lon})`);
  assert.ok(await page.isHidden('#fix') && await page.isHidden('#fix-aim'));
  assert.match(await page.textContent('#toast'), /Thanks/);
  // Escape closes it without sending
  await page.click('#about-btn'); await page.click('#fix-open');
  await page.fill('#fix-note', 'never mind');
  await page.keyboard.press('Escape');
  assert.ok(await page.isHidden('#fix'));
  assert.equal(await page.evaluate(() => window.__isoEvents.filter(e => e.event === 'correction_sent').length), 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('corrections: one card at a time, and on a phone the note stays clear of the crosshair', async () => {
  const { ctx, page, errors } = await open({ ...devices['iPhone 13'] });
  const openTool = async sel => { await page.click('#tools-btn'); await page.click(sel); };
  const openFix = async () => { await openTool('#about-btn'); await page.click('#fix-open'); await page.waitForSelector('#fix', { state: 'visible' }); };
  await openFix();
  assert.notEqual(await page.evaluate(() => document.activeElement.id), 'fix-note', 'no keyboard before the map is moved');
  // the guide, the layers panel and the places list each close the note
  await openTool('#about-btn');
  assert.ok(await page.isVisible('#about') && await page.isHidden('#fix') && await page.isHidden('#fix-aim'), 'the guide replaces the note');
  await page.click('#fix-open');
  await openTool('#layers-btn');
  assert.ok(await page.isVisible('#layers') && await page.isHidden('#fix'), 'the layers panel replaces the note');
  await openFix();
  assert.ok(await page.isHidden('#layers'), 'the note replaces the layers panel');
  // with the keyboard up the screen is short: the note must not cover the spot being reported
  await page.setViewportSize({ width: 390, height: 500 });
  const card = await page.locator('#fix').boundingBox(), aim = await page.locator('#fix-aim').boundingBox();
  assert.ok(card.y > aim.y + aim.height || card.y + card.height < aim.y, `note ${Math.round(card.y)}-${Math.round(card.y + card.height)} clear of crosshair ${Math.round(aim.y)}-${Math.round(aim.y + aim.height)}`);
  assert.ok(await page.locator('#fix-note').evaluate(t => parseFloat(getComputedStyle(t).fontSize) >= 16), 'no zoom-on-focus on iPhone');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('corrections: the About page sends people to the map with the note open', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1280, height: 820 } });
  await page.goto(URL0 + 'how.html');
  await page.click('#support a[href="./#fix"]');
  await page.waitForFunction(() => window.__iso);
  await page.waitForSelector('#fix', { state: 'visible' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'fix-note');
  assert.doesNotMatch(await page.evaluate(() => location.hash), /fix/, 'the link is not kept in the address');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('visitor lists: a link shows the list, apart from the map\'s own places', async () => {
  const list = encodeList({ title: 'Lunch <img src=x onerror="window.__pwned=1">', by: 'Dana', items: [
    { name: 'Church Street', note: 'Start at the top of the street.', lat: 44.4780, lon: -73.2128 },
    { name: 'Waterfront Park', note: 'Eat by the lake.', lat: 44.4790, lon: -73.2230 },
  ] });
  const { ctx, page, errors } = await open({ viewport: { width: 1280, height: 820 }, hash: `#l=${list}` });
  await page.waitForSelector('#vlist', { state: 'visible' });
  assert.match(await page.textContent('#vlist .eyebrow'), /A list by a visitor/);
  assert.equal(await page.textContent('#vlist-title'), 'Lunch <img src=x onerror="window.__pwned=1">', 'shown as text, never as markup');
  assert.equal(await page.evaluate(() => window.__pwned), undefined);
  assert.match(await page.textContent('#vlist .vlist-by'), /by Dana/);
  assert.equal(await page.locator('.vpin').count(), 2, 'a numbered pin for each spot');
  assert.equal(await page.locator('.vpin.place-pin, .place-pin .vpin').count(), 0, "visitors' pins are not the map's own");
  // both spots are on screen: the map opened to fit the list
  const card = await page.locator('#vlist').boundingBox();
  for (const b of await page.locator('.vpin').all()) {
    const r = await b.boundingBox();
    assert.ok(r.x > card.x + card.width && r.x + r.width < 1280 && r.y > 0 && r.y + r.height < 820, `pin ${JSON.stringify(r)} clear of the card`);
  }
  await page.click('#vlist ol li:nth-child(2) button');
  assert.ok(await page.isVisible('#vlist ol li:nth-child(2) .vnote'));
  assert.equal(await page.textContent('#vlist ol li:nth-child(2) .vnote'), 'Eat by the lake.');
  assert.equal(await page.locator('.vpin.on').count(), 1);
  // the list stays in the address as the map moves, and goes when closed
  await page.evaluate(() => window.__iso.map.panBy([120, 0], { animate: false }));
  await page.waitForFunction(() => /&l=/.test(location.hash) && /x=/.test(location.hash));
  await page.click('#vlist-close');
  assert.ok(await page.isHidden('#vlist'));
  assert.equal(await page.locator('.vpin').count(), 0);
  await page.waitForFunction(() => !/l=/.test(location.hash));
  const ev = await page.evaluate(() => window.__isoEvents.filter(e => e.event === 'list_opened').map(e => e.props));
  assert.deepEqual(ev, [{ items: 2 }], 'only the size of a list is counted, never its words');
  // a link that has been cut short is not a list, and does not break the map
  await page.goto(URL0 + '#l=eyJ0Ijoi');
  await page.reload(); await page.waitForFunction(() => window.__iso);
  assert.ok(await page.isHidden('#vlist'));
  assert.match(await page.textContent('#toast'), /cut short/, 'and says so');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('visitor lists: make one from the ★ panel, and its link opens the same list', async () => {
  const [x, y] = latLonToPx(0, 44.4780, -73.2128, GROUND_U);
  const { ctx, page, errors } = await open({ viewport: { width: 1280, height: 820 }, hash: `#a=0&x=${Math.round(x)}&y=${Math.round(y)}&z=-1` });
  await page.waitForFunction(() => window.__iso.places.list.length);
  await page.click('#places-btn');
  await page.click('#mk-open');
  assert.ok(await page.isVisible('#mklist') && await page.isVisible('#fix-aim'), 'the builder and a crosshair');
  assert.ok(await page.isDisabled('#mk-link'), 'nothing to share yet');
  // typed for real, key by key: r, R, [, ], / and ? are map shortcuts everywhere else
  await page.click('#mk-title');
  await page.keyboard.type('A short walk / bar crawl? R[]');
  assert.equal(await page.inputValue('#mk-title'), 'A short walk / bar crawl? R[]');
  assert.equal(await page.evaluate(() => window.__iso.state.angle), 0, 'typing does not turn the map');
  assert.ok(await page.isVisible('#mklist') && await page.isHidden('#about'), 'or open About');
  await page.fill('#mk-title', 'A short walk');
  await page.fill('#mk-by', 'Sam');
  await page.fill('#mk-spot', 'First stop');
  await page.click('#mk-add');
  await page.evaluate(() => window.__iso.map.panBy([300, 120], { animate: false }));
  await page.fill('#mk-spot', 'Second stop');
  await page.press('#mk-spot', 'Enter');
  assert.equal(await page.locator('#mk-items li').count(), 2);
  await page.fill('#mk-items li:nth-child(2) textarea', 'Worth the climb.');
  await page.click('#mk-items li:nth-child(1) .mk-remove');
  await page.fill('#mk-spot', 'Third stop');
  await page.click('#mk-add');
  await page.click('#mk-link');
  const url = await page.inputValue('#mk-url');
  // on a phone the maker sits below the crosshair, so the spot being added stays in view
  await page.setViewportSize({ width: 390, height: 664 });
  const card = await page.locator('#mklist').boundingBox(), aim = await page.locator('#fix-aim').boundingBox();
  assert.ok(card.y > aim.y + aim.height, `maker ${Math.round(card.y)} below crosshair ${Math.round(aim.y + aim.height)}`);
  assert.match(url, /^http.*#a=0&l=[A-Za-z0-9_-]+$/, 'no view in the link, so it opens fitted to the list');
  const ev = await page.evaluate(() => window.__isoEvents.filter(e => e.event === 'list_shared').map(e => e.props));
  assert.deepEqual(ev, [{ items: 2 }]);
  // opened on a phone: every pin on screen and clear of the list's sheet
  const p2 = await ctx.newPage();
  await p2.setViewportSize({ width: 390, height: 664 });
  await p2.goto(url); await p2.waitForSelector('#vlist', { state: 'visible' });
  await p2.waitForFunction(() => document.querySelectorAll('.vpin').length === 2);
  const sheet = await p2.locator('#vlist').boundingBox();
  const search = await p2.locator('#q').boundingBox();
  for (const b of await p2.locator('.vpin').all()) {
    const r = await b.boundingBox();
    assert.ok(r.x >= 0 && r.x + r.width <= 390 && r.y >= search.y + search.height && r.y + r.height <= sheet.y, `pin ${JSON.stringify(r)} clear of sheet at ${sheet.y}`);
  }
  assert.equal(await p2.textContent('#vlist-title'), 'A short walk');
  assert.deepEqual(await p2.locator('#vlist ol li button .vname').allTextContents(), ['Second stop', 'Third stop']);
  await p2.click('#vlist ol li:nth-child(1) button');
  assert.equal(await p2.textContent('#vlist ol li:nth-child(1) .vnote'), 'Worth the climb.');
  // a focused pin keeps focus as the map turns; Escape closes the list
  await p2.focus('.vpin[data-i="1"]');
  await p2.evaluate(() => window.__iso.rotate(1));
  assert.equal(await p2.evaluate(() => document.activeElement?.dataset.i), '1');
  await p2.keyboard.press('Escape');
  assert.ok(await p2.isHidden('#vlist'));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the About page loads, links back, serves 2x pictures, tracks tips, and is linked from the map', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 }, deviceScaleFactor: 2 });
  const statusLink = page.locator('.status .credit a[href="./how.html"]');
  assert.equal(await statusLink.count(), 1);
  assert.equal((await statusLink.textContent()).trim(), 'About');
  await page.click('#about-btn');
  const guideLink = page.locator('#about a[href="./how.html"]');
  assert.equal((await guideLink.textContent()).trim(), 'About');
  await guideLink.click();
  await page.waitForURL(/how\.html$/);
  assert.equal((await page.textContent('h1')).trim(), 'About');
  assert.match(await page.textContent('main'), /melt/);
  // every image loads at 2x resolution on a 2x display
  await page.evaluate(async () => {
    for (const img of document.querySelectorAll('img')) {
      img.loading = 'eager';
      img.scrollIntoView();
    }
  });
  await page.waitForFunction(() => [...document.querySelectorAll('img')].every(i => i.complete && i.naturalWidth > 0));
  const dims = await page.evaluate(() => [...document.querySelectorAll('img')].map(i => ({
    src: i.getAttribute('src'),
    cur: i.currentSrc,
    w: Number(i.getAttribute('width')),
    nw: i.naturalWidth,
  })));
  for (const d of dims) {
    assert.equal(d.nw, d.w, `${d.src} density-adjusted naturalWidth matches width (${d.nw} vs ${d.w})`);
    const expected2x = d.src.replace('-1x.webp', '.webp').replace(/^\.\//, '/');
    assert.ok(d.cur.endsWith(expected2x), `${d.src} loaded 2x candidate (${d.cur} should end with ${expected2x})`);
  }
  // top jump links move to their sections
  for (const [id, label] of [['#story', 'Story'], ['#changes', 'Changes'], ['#thanks', 'Thanks'], ['#support', 'Support']]) {
    await page.click(`.jump a[href="${id}"]`);
    assert.equal(await page.evaluate(() => location.hash), id, `${label} jumps to ${id}`);
  }
  // support card Venmo button tracks tip_clicked with placement: 'about_page' and stays silent off live domain
  const venmo = page.locator('#support a.tip-btn');
  assert.equal((await venmo.textContent()).trim(), 'Venmo @morgan-holland');
  await venmo.evaluate(a => a.addEventListener('click', e => e.preventDefault()));
  await venmo.click();
  const tipEvents = await page.evaluate(() => window.__isoEvents.filter(e => e.event === 'tip_clicked'));
  assert.deepEqual(tipEvents, [{ event: 'tip_clicked', props: { placement: 'about_page' } }]);
  assert.equal(await page.evaluate(() => window.posthog), undefined, 'PostHog stays off outside live domain');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(overflow, false);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'fits a phone');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/how-phone.png`, fullPage: true });
  await page.click('a.back');
  await page.waitForFunction(() => window.__iso);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('places: dragging the map from a pin does not open it; the note takes and returns focus', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  const reqs = [];
  page.on('request', r => { if (/names\.json/.test(r.url())) reqs.push(r.url()); });
  await page.reload(); await page.waitForFunction(() => window.__iso && window.__iso.places.list.length);
  assert.equal(reqs.length, 1, 'the names file is downloaded once');
  await page.evaluate(() => { const p = window.__iso.places.list.find(p => p.name === 'Battery Park'); window.__iso.goTo(p.lat, p.lon, 'x'); });
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__iso.map.setZoom(-1, { animate: false }));
  await page.waitForTimeout(300);
  const pin = page.locator('.place-pin[aria-label^="Battery Park"] .place-mark');
  const b = await pin.boundingBox();
  await page.mouse.move(b.x + 6, b.y + 6); await page.mouse.down();
  for (let k = 1; k <= 10; k++) await page.mouse.move(b.x + 6 + k * 20, b.y + 6 + k * 8);
  await page.mouse.up();
  await page.waitForTimeout(300);
  assert.ok(await page.isHidden('#place'), 'a drag that starts on a pin only moves the map');
  // keyboard: Enter on a pin opens its note, focus goes to the note and comes back on Escape
  await page.focus('.place-pin[aria-label^="Battery Park"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#place:not([hidden])');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'place-close');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.closest('.place-pin')?.dataset.i != null), true);
  // street names keep clear of the pins
  const clash = await page.evaluate(() => {
    const L = window.__iso.labels, boxes = L.reserved();
    return L.placed.filter(p => boxes.some(b => p.x0 < b.x1 && p.x1 > b.x0 && p.y0 < b.y1 && p.y1 > b.y0)).length;
  });
  assert.equal(clash, 0);
  const ev = await page.evaluate(() => window.__isoEvents.filter(e => e.event === 'place_opened').map(e => e.props.via));
  assert.deepEqual(ev, ['pin']);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('cars drive the streets when you are close, more at rush hour, and can be switched off', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  const reqs = [];
  page.on('request', r => { if (/(streets|roads)\.json/.test(r.url())) reqs.push(r.url()); });
  // from far away there is nothing to see, so the streets are not even downloaded
  await page.evaluate(() => window.__iso.map.setZoom(-5, { animate: false }));
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.__iso.cars.shown), 0);
  // 5 pm on a Tuesday, downtown, at the drawing's own size
  await page.evaluate(() => {
    window.__iso.cars.offsetMs = Date.parse('2026-11-10T22:00:00Z') - Date.now();
    window.__iso.goTo(44.4766, -73.2125, 'Downtown');
  });
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__iso.map.setZoom(-1, { animate: false }));
  await page.waitForFunction(() => window.__iso.cars.shown > 0, null, { timeout: 8000 });
  await page.waitForTimeout(1500);
  const rush = await page.evaluate(() => window.__iso.cars.shown);
  assert.ok(rush >= 8 && rush <= 1500, `${rush} cars on screen at rush hour`);
  // they move
  const where = () => page.evaluate(() => window.__iso.cars.sim.cars.slice(0, 40).map(c => [c.lane.id, c.s]));
  const p0 = await where(); await page.waitForTimeout(1200); const p1 = await where();
  assert.ok(p0.some((p, i) => p1[i] && (p[0] !== p1[i][0] || Math.abs(p[1] - p1[i][1]) > 2)), 'cars are moving');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-cars.png` });
  // 3 am: the same streets are nearly empty
  await page.evaluate(() => {
    const c = window.__iso.cars; c.offsetMs = Date.parse('2026-11-10T08:00:00Z') - Date.now();
    c.sim.setArea(null); c.aim();
  });
  await page.waitForTimeout(600);
  const small = await page.evaluate(() => window.__iso.cars.shown);
  assert.ok(small < rush / 4, `3 am (${small}) is far quieter than 5 pm (${rush})`);
  await page.click('#layers-btn');
  await page.uncheck('#show-cars');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.__iso.cars.shown), 0);
  assert.equal(await page.evaluate(() => window.__iso.cars.sim.cars.length), 0);
  assert.equal(reqs.length, 1, 'the street network is downloaded once');
  assert.match(await page.textContent('#about'), /cars are simulated, not tracked/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('cars are painted in the shade for the light they are in, by day and after dark', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  await page.evaluate(() => {
    window.__iso.cars.offsetMs = Date.parse('2026-11-10T22:00:00Z') - Date.now();
    window.__iso.goTo(44.4766, -73.2125, 'Downtown');
  });
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__iso.map.setZoom(-1, { animate: false }));
  await page.waitForFunction(() => window.__iso.cars.shown > 8, null, { timeout: 8000 });
  // every colour the cars layer fills with, for a moment, in a given light
  const fills = night => page.evaluate(async night => {
    const cars = window.__iso.cars, real = cars.ctx, seen = new Set();
    cars.night = night;
    cars.ctx = new Proxy(real, {
      get: (t, k) => { const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; },
      set: (t, k, v) => { if (k === 'fillStyle' && typeof v === 'string') seen.add(v); t[k] = v; return true; },
    });
    await new Promise(r => setTimeout(r, 700));
    cars.ctx = real;
    const still = cars.night === night;
    // each paint in each of the four shades a car body uses, worked out from scratch
    const dim = 1 - night * 0.5, want = new Set();
    for (const car of cars.sim.cars) for (const k of [0.66, 0.95, 1, 1.1]) {
      const v = parseInt(car.paint.slice(1), 16), f = x => Math.round(Math.min(255, x * k * dim));
      want.add(`rgb(${f(v >> 16 & 255)},${f(v >> 8 & 255)},${f(v & 255)})`);
    }
    const glass = ['rgb(22,28,36)', 'rgb(38,52,66)'];
    const body = [...seen].filter(c => /^rgb\(\d+,\d+,\d+\)$/.test(c) && !glass.includes(c));
    return { still, body: body.length, wrong: body.filter(c => !want.has(c)) };
  }, night);
  let looks = 0;
  for (const night of [0, 0.8, 0.4, 0]) {
    const got = await fills(night);
    if (!got.still) continue;                       // the sky moved on by itself mid-look: that look proves nothing
    looks++;
    assert.ok(got.body >= 4, `${got.body} body paints seen at night ${night}`);
    assert.deepEqual(got.wrong, [], `paints at night ${night} that are not the shade for that light`);
  }
  assert.ok(looks >= 3, `${looks} of 4 looks counted`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('people who ask for less motion start without cars or moments; a fireworks link shows them held still', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 }, reducedMotion: 'reduce' });
  assert.equal(await page.isChecked('#show-cars'), false);
  assert.equal(await page.evaluate(() => window.__iso.cars.on), false);
  assert.equal(await page.isChecked('#show-moments'), false);
  assert.equal(await page.evaluate(() => window.__iso.moments.on), false);
  await page.goto(URL0 + '#m=fireworks'); await page.reload(); await page.waitForFunction(() => window.__iso);
  await page.waitForFunction(() => window.__iso.moments.drawn.fireworks > 0, null, { timeout: 8000 });
  const where = () => page.evaluate(() => window.__iso.moments.sparks.slice(0, 20).map(p => [p.e, p.n, p.u, p.life]));
  const a = await where(); await page.waitForTimeout(800); const b = await where();
  assert.deepEqual(a, b, 'nothing moves or fades');
  assert.equal(await page.evaluate(() => window.__iso.moments.shells.length), 0, 'nothing launches');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('by day with no snow the drawing carries no colour filter; at night or under snow it does', async () => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/flights', r => r.fulfill({ json: { now: Date.now(), ac: [] } }));
  await page.goto(URL0);
  await page.waitForFunction(() => window.__iso);
  // the filter eases over 0.6 s: read where it is heading, not where it is
  const filter = () => page.evaluate(() => {
    const el = document.querySelector('.leaflet-tile-pane');
    el.style.transition = 'none';
    const f = getComputedStyle(el).filter;
    el.style.transition = '';
    return f;
  });
  await page.click('#layers-btn');
  await page.check('input[name=time][value=day]');
  await page.check('input[name=wx][value=clear]');
  assert.equal(await filter(), 'none', 'a clear day');
  await page.check('input[name=time][value=night]');
  assert.match(await filter(), /brightness\(0\.45\)/, 'night darkens the drawing');
  await page.check('input[name=time][value=day]');
  assert.equal(await filter(), 'none', 'day again');
  await page.check('input[name=wx][value=snow]');
  assert.match(await filter(), /brightness\(1\.3\)/, 'snow whitens it');
  await page.check('input[name=wx][value=rain]');
  assert.equal(await filter(), 'none', 'rain by day leaves the drawing alone');
  // a trace of snow too thin for the stylesheet to see counts as none; the thinnest it sees does not
  for (const [snow, plain] of [[0.0004, true], [0.0006, false]]) {
    assert.equal(await page.evaluate(s => {
      const I = window.__iso;
      I.state.timeMode = 'day'; I.state.weatherMode = 'live'; I.state.weather = { kind: 'clear', text: 'Clear' };
      I.state.snowDepth = 0.01 + s * 0.09;
      I.applySky();
      return document.body.classList.contains('plain-tiles');
    }, snow), plain, `snow ${snow}`);
    assert.equal(await filter() === 'none', plain, `filter with snow ${snow}`);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('night: lamps, windows and the airfield light up; by day nothing glows or downloads', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 880 } });
  const page = await ctx.newPage();
  const errors = [], reqs = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (/(lights|glow)\.json/.test(r.url())) reqs.push(r.url()); });
  await page.route('**/api/flights', r => r.fulfill({ json: { now: Date.now(), ac: [] } }));
  await page.clock.setFixedTime(new Date('2026-06-15T16:00:00Z'));       // noon in Burlington
  await page.goto(URL0);
  await page.waitForFunction(() => window.__iso);
  // the clock is stopped, so jump instead of flying
  const jump = (lat, lon, z) => page.evaluate(([lat, lon, z]) => { const I = window.__iso; I.goTo(lat, lon, 'x'); I.map.stop(); I.map.setView(I.state.marker.layer.getLatLng(), z, { animate: false }); }, [lat, lon, z]);
  await jump(44.4766, -73.2125, -1);
  await page.waitForTimeout(500);
  assert.equal(reqs.length, 0, 'no night data by day');
  assert.equal(await page.evaluate(() => +document.querySelector('#lights').style.opacity), 0);
  await page.click('#layers-btn');
  await page.check('input[name=time][value=night]');
  await page.waitForFunction(() => window.__iso.lights.count.lamps > 0, null, { timeout: 8000 });
  const n = await page.evaluate(() => window.__iso.lights.count);
  assert.ok(n.lamps >= 20, `${n.lamps} street lamps downtown`);
  assert.ok(n.windows >= 50, `${n.windows} lit windows downtown`);
  assert.equal(await page.evaluate(() => +document.querySelector('#lights').style.opacity), 1);
  // light really lands on the canvas
  const lit = await page.evaluate(() => { const c = document.querySelector('#lights'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) k++; return k; });
  assert.ok(lit > 500, `${lit} lit pixels`);
  assert.match(page.url(), /&t=night$/, 'a forced night travels with the link');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-night-lights.png` });
  // the airport: runway and taxiway lights
  await jump(44.4719, -73.1533, -2);
  await page.waitForFunction(() => window.__iso.lights.count.field > 10, null, { timeout: 5000 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-night-airport.png` });
  await page.check('input[name=time][value=day]');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => +document.querySelector('#lights').style.opacity), 0);
  assert.equal(reqs.length, 1, 'the lights file is downloaded once');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('share copies a link that opens the same view, night included; snapshot saves a picture', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 }, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true });
  await page.evaluate(() => window.__iso.goTo(44.4766, -73.2125, 'Downtown'));
  await page.waitForTimeout(1500);
  await page.click('#rot-right');
  await page.click('#layers-btn');
  await page.check('input[name=time][value=night]');
  await page.click('#layers-btn');
  await page.click('#share-btn');
  await page.waitForSelector('#toast:not([hidden])');
  assert.match(await page.textContent('#toast'), /Link to this view copied/);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(link, page.url());
  assert.match(link, /#a=1&x=-?\d+&y=-?\d+&z=-?[\d.]+&t=night$/);
  const view = () => page.evaluate(() => ({ a: window.__iso.state.angle, c: window.__iso.toPx(window.__iso.map.getCenter()).map(Math.round), z: window.__iso.map.getZoom(), t: window.__iso.state.timeMode }));
  const v0 = await view();
  const page2 = await ctx.newPage();
  await page2.route('**/api/flights', r => r.fulfill({ json: { now: Date.now(), ac: [] } }));
  await page2.goto(link);
  await page2.waitForFunction(() => window.__iso && window.__iso.map._loaded);
  const v1 = await page2.evaluate(() => ({ a: window.__iso.state.angle, c: window.__iso.toPx(window.__iso.map.getCenter()).map(Math.round), z: window.__iso.map.getZoom(), t: window.__iso.state.timeMode }));
  assert.deepEqual(v1, v0);
  assert.equal(await page2.isChecked('input[name=time][value=night]'), true);
  assert.equal(await page2.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--night').trim()), '1.000');
  await page2.close();
  // the picture
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#snap-btn')]);
  assert.match(dl.suggestedFilename(), /^isometric-burlington-\d{4}-\d\d-\d\d\.jpg$/);
  const buf = fs.readFileSync(await dl.path());
  assert.ok(buf[0] === 0xFF && buf[1] === 0xD8, 'a JPEG');
  assert.ok(buf.length > 8000, `picture of ${buf.length} bytes`);
  const ev = await page.evaluate(() => window.__isoEvents.map(e => e.event));
  assert.ok(ev.includes('view_shared') && ev.includes('snapshot_saved'), ev.join(','));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the map still works when the street and lights files cannot be had; a picture with no map in it is not saved', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 880 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/flights', r => r.fulfill({ json: { now: Date.now(), ac: [] } }));
  const refused = [];
  await page.route(/(streets|roads|lights|glow)\.json/, r => { refused.push(r.request().url().split('/').pop()); r.fulfill({ status: 404, body: 'gone' }); });
  await page.goto(URL0);
  await page.waitForFunction(() => window.__iso && window.__iso.map._loaded);
  await page.evaluate(() => window.__iso.goTo(44.4766, -73.2125, 'Downtown'));
  await page.click('#layers-btn');
  await page.check('input[name=time][value=night]');
  await page.click('#layers-btn');
  await page.waitForTimeout(1500);
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--night').trim()), '1.000');
  // both files were asked for and refused, so there are no cars and no lights, and nothing broke
  assert.deepEqual(refused.sort(), ['glow.json', 'roads.json']);
  assert.deepEqual(await page.evaluate(() => [window.__iso.cars.sim, window.__iso.lights.data]), [null, null]);
  await page.click('#rot-right');
  await page.waitForFunction(() => window.__iso.state.angle === 1);
  // a tile that cannot be fetched: no picture rather than an empty one
  const r = await page.evaluate(async () => {
    const { snapshot } = window.__iso;
    const s = await snapshot({ width: 300, height: 200, night: 0, caption: 'x', layers: [], tileUrl: u => u, tiles: [{ src: 'nope/1.webp', x: 0, y: 0, w: 300, h: 200 }] });
    return { drawn: s.drawn, asked: s.asked };
  });
  assert.deepEqual(r, { drawn: 0, asked: 1 });
  assert.deepEqual(errors, []);
  await ctx.close();
});

const snowVar = page => page.evaluate(() => +getComputedStyle(document.documentElement).getPropertyValue('--snow'));

test('snow lying at BTV turns the map white; bare ground leaves it be; the Weather choice wins', async () => {
  {
    const { ctx, page, errors } = await open({ viewport: { width: 1200, height: 800 }, snowDepth: 0.2 });
    // the weather is applied once both BTV's observation and the snow depth are in (or have failed)
    await page.waitForFunction(() => +getComputedStyle(document.documentElement).getPropertyValue('--snow') === 1, null, { timeout: 15000 });
    assert.match(await page.textContent('#status'), /8″ of snow on the ground/);
    await page.waitForFunction(() => +getComputedStyle(document.querySelector('#snowcover')).opacity > 0.28, null, { timeout: 3000 });   // the white wash is up
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/snow-on-ground.png` });
    await page.click('#layers-btn');
    await page.check('input[name=wx][value=clear]');
    assert.equal(await snowVar(page), 0, 'choosing Clear clears the ground');
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open({ viewport: { width: 1200, height: 800 }, snowDepth: 0 });
    await page.waitForFunction(() => window.__iso.state.snowDepth === 0 && getComputedStyle(document.documentElement).getPropertyValue('--snow') !== '');
    await page.waitForTimeout(300);
    assert.equal(await snowVar(page), 0);
    assert.doesNotMatch(await page.textContent('#status'), /snow on the ground/);
    await page.click('#layers-btn');
    await page.check('input[name=wx][value=snow]');
    assert.equal(await snowVar(page), 1, 'choosing Snow whitens it');
    assert.match(await page.textContent('#about'), /Open-Meteo/);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('a fireworks link opens at night with fireworks over the waterfront, and keeps the moment when shared', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 }, hash: '#m=fireworks' });
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--night').trim()), '1.000');
  await page.waitForFunction(() => window.__iso.moments.drawn.fireworks > 20, null, { timeout: 8000 });
  if (SHOTS) { await page.waitForTimeout(1500); await page.screenshot({ path: `${SHOTS}/fireworks.png` }); }
  await page.evaluate(() => window.__iso.map.panBy([10, 0], { animate: false }));
  await page.waitForTimeout(300);
  assert.match(page.url(), /&m=fireworks/);
  // choosing day puts them out and the moment no longer travels with the link
  await page.click('#layers-btn');
  await page.check('input[name=time][value=day]');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__iso.moments.drawn.fireworks), 0);
  assert.doesNotMatch(page.url(), /&m=/);
  await page.check('input[name=time][value=night]');
  await page.click('#layers-btn');
  // switched off, nothing is drawn
  await page.click('#layers-btn');
  await page.uncheck('#show-moments');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.__iso.moments.drawn.fireworks), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('no fireworks on an ordinary evening; holiday lights on Church Street in season', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 } });
  await page.waitForFunction(() => window.__iso.moments.bulbs);
  await page.evaluate(() => {
    const m = window.__iso.moments; m.offsetMs = Date.parse('2026-11-10T23:30:00Z') - Date.now();   // 6:30 pm, before the season
    window.__iso.state.timeMode = 'night'; window.__iso.applySky();
    window.__iso.map.stop(); window.__iso.goTo(44.4785, -73.2127, 'Church Street');
  });
  await page.waitForTimeout(1600);
  await page.evaluate(() => window.__iso.map.setZoom(-1, { animate: false }));
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.__iso.moments.drawn.fireworks), 0);
  assert.equal(await page.evaluate(() => window.__iso.moments.drawn.holiday), 0, 'no lights before the season');
  await page.evaluate(() => { window.__iso.moments.offsetMs = Date.parse('2026-12-12T23:30:00Z') - Date.now(); });
  await page.waitForFunction(() => window.__iso.moments.drawn.holiday > 30, null, { timeout: 4000 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/holiday-lights.png` });
  // by day the season's lights are off
  await page.evaluate(() => { window.__iso.state.timeMode = 'day'; window.__iso.applySky(); });
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__iso.moments.drawn.holiday), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Champ surfaces in the lake and says it is a legend when tapped', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1400, height: 880 }, hash: '#m=champ' });
  await page.waitForFunction(() => window.__iso.moments.champBox, null, { timeout: 8000 });
  if (await page.isVisible('#hint')) await page.click('#hint-ok');
  // bring it to the middle of the screen, clear of the cards
  await page.evaluate(() => {
    const b = window.__iso.moments.champBox, m = window.__iso.map;
    m.panBy([(b.x0 + b.x1) / 2 - innerWidth / 2, (b.y0 + b.y1) / 2 - innerHeight / 2], { animate: false });
  });
  await page.waitForTimeout(300);
  const b = await page.evaluate(() => window.__iso.moments.champBox);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/champ.png`, clip: { x: b.x0 - 150, y: b.y0 - 100, width: b.x1 - b.x0 + 300, height: b.y1 - b.y0 + 200 } });
  await page.mouse.click((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
  await page.waitForSelector('#bus-tip:not([hidden])');
  assert.match(await page.textContent('#bus-tip'), /Champ/);
  assert.match(await page.textContent('#bus-tip'), /legend/);
  // with the buses switched off too, the tip still goes once Champ has dived
  await page.evaluate(() => { window.__iso.buses.on = false; window.__iso.moments.forced = null; window.__iso.moments.offsetMs = 0; });
  await page.evaluate(() => { const m = window.__iso.moments; m.active = () => ({ fireworks: false, holiday: false, champ: null }); });
  await page.waitForSelector('#bus-tip', { state: 'hidden', timeout: 3000 });
  await page.evaluate(() => { delete window.__iso.moments.active; window.__iso.moments.forced = 'champ'; window.__iso.buses.on = true; });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/champ-tip.png` });
  // it turns with the map and is still in the lake
  await page.click('#rot-right');
  await page.waitForFunction(() => window.__iso.moments.champBox, null, { timeout: 4000 });
  assert.deepEqual(errors, []);
  await ctx.close();
});

// a site with tiles, without the real bucket: every tile is one small picture, and the manifest is ours
// inline: the manifest is written into the page, as the build does for the live site; otherwise it is fetched.
// tileDelay holds every tile back that many ms; asked then also lists the site's own data files, in order.
// failFirst: each tile and the names file fail the first time they are asked for, as on a dropped connection.
async function openWithTiles(manifest, search = '', { inline = false, tileDelay = 0, failFirst = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await ctx.newPage();
  const errors = [], asked = [];
  page.on('pageerror', e => errors.push(e.message));
  const html = fs.readFileSync('site/index.html', 'utf8').replace(/tileBase: "[^"]*"/, 'tileBase: "http://tiles.test"')
    .replace(/manifest: .* \};<\/script>/, () => `manifest: ${inline ? JSON.stringify(manifest) : 'null'} };</script>`);
  assert.match(html, /manifest: /, 'the page has a place for the manifest');
  await page.route(u => u.href.startsWith(URL0) && (u.pathname === '/' || u.pathname === '/index.html'), r => r.fulfill({ contentType: 'text/html', body: html }));
  await page.route('**/manifest.json', r => { asked.push('/manifest.json'); r.fulfill({ json: manifest }); });
  if (tileDelay) page.on('request', q => { const u = new URL(q.url()); if (u.href.startsWith(URL0) && /\.json$/.test(u.pathname)) asked.push(u.pathname); });
  await page.route('**/api/flights', r => r.fulfill({ json: { now: Date.now(), ac: [] } }));
  await page.route('**/api.open-meteo.com/**', r => r.fulfill({ json: { current: { snow_depth: 0 } } }));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==', 'base64');
  const seen = new Set();
  const drop = r => { const u = r.request().url(); if (!failFirst || seen.has(u)) return false; seen.add(u); r.abort('internetdisconnected'); return true; };
  if (failFirst) await page.route('**/names.json', r => { if (!drop(r)) r.fallback(); });
  await page.route('http://tiles.test/**', async r => {
    asked.push(new URL(r.request().url()).pathname);
    if (drop(r)) return;
    if (tileDelay) { await new Promise(res => setTimeout(res, tileDelay)); asked.push('tile done'); }
    r.fulfill({ contentType: 'image/png', body: png });
  });
  await page.goto(URL0 + search);
  await page.waitForFunction(() => window.__iso && window.__iso.map._loaded);
  return { ctx, page, errors, asked };
}
const BASE_MAN = { minZoom: -7, maxZoom: 0, angles: ['map-v1', 'map-v1', 'map-v1', 'map-v1'] };

test('turning the map asks only for tiles that end up on screen', async () => {
  const { ctx, page, errors, asked } = await openWithTiles(BASE_MAN, '', { inline: true });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const z of [-2, -3]) {
    await page.evaluate(z => window.__iso.map.setZoom(z, { animate: false }), z);
    for (let turn = 0; turn < 4; turn++) {
      await page.waitForFunction(() => !window.__iso.state.layer.isLoading());
      const before = asked.length;
      await page.click('#rot-right');
      await page.waitForFunction(() => !window.__iso.state.layer.isLoading());
      await page.waitForTimeout(150);
      const fetched = asked.slice(before).filter(p => p.endsWith('.webp'));
      // the tiles of the new side that touch the screen
      const onScreen = await page.evaluate(() => [...document.querySelectorAll('.iso-tiles img.leaflet-tile')].filter(i => {
        const r = i.getBoundingClientRect();
        return r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
      }).map(i => new URL(i.src).pathname));
      // the fourth turn comes back to a side the browser already holds: nothing to fetch
      const on = new Set(onScreen);
      assert.deepEqual(fetched.filter(p => !on.has(p)), [], `zoom ${z}, turn ${turn + 1}: every tile fetched is on screen`);
      if (turn < 3) assert.deepEqual([...new Set(fetched)].sort(), [...on].sort(), `zoom ${z}, turn ${turn + 1}: the whole screen was fetched`);
    }
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('first load: the page carries the manifest, so tiles are asked for without fetching it', async () => {
  const { ctx, page, errors, asked } = await openWithTiles(BASE_MAN, '', { inline: true });
  await page.waitForFunction(() => document.querySelectorAll('.iso-tiles img.leaflet-tile-loaded').length > 0);
  assert.ok(asked.some(p => p.endsWith('.webp')), 'tiles were asked for');
  assert.ok(!asked.includes('/manifest.json'), 'no request for the manifest');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('first load: the drawing comes first, then the names, then buses and the rest', async () => {
  const { ctx, page, errors, asked } = await openWithTiles(BASE_MAN, '', { inline: true, tileDelay: 900 });
  await page.waitForFunction(() => window.__iso.buses.data, null, { timeout: 15000 });
  const at = name => asked.indexOf(name);
  assert.ok(at('tile done') > 0, 'tiles arrived');
  // every tile asked for before the names had also arrived before them: the names waited for the whole screen
  const before = asked.slice(0, at('/names.json'));
  assert.ok(at('/names.json') > 0 && before.filter(p => p.endsWith('.webp')).length === before.filter(p => p === 'tile done').length, `names after the first screen of tiles: ${asked.join(' ')}`);
  assert.ok(at('/timetable.json') > at('/names.json'), `buses after the names: ${asked.join(' ')}`);
  assert.ok(await page.evaluate(() => window.__iso.labels.data != null), 'the names did arrive');
  assert.deepEqual(errors, []);
  await ctx.close();
});

const tilesDrawn = page => page.evaluate(() => { const im = [...document.querySelectorAll('.iso-tiles img.leaflet-tile')]; return [im.filter(i => i.complete && i.naturalWidth === 2).length, im.length]; });

test('dropped connection: tiles that failed are asked for again by themselves, without a zoom', async () => {
  const { ctx, page, asked } = await openWithTiles(BASE_MAN, '', { inline: true, failFirst: true });
  await page.waitForTimeout(1500);
  const [drawn0, n] = await tilesDrawn(page);
  assert.ok(n > 0 && drawn0 === 0, `every tile failed at first: ${drawn0} of ${n}`);
  await page.waitForFunction(() => { const im = [...document.querySelectorAll('.iso-tiles img.leaflet-tile')]; return im.length && im.every(i => i.complete && i.naturalWidth === 2); }, null, { timeout: 8000 });
  const tiles = asked.filter(p => p.endsWith('.webp'));
  assert.equal(tiles.length, 2 * new Set(tiles).size, 'each tile was asked for exactly twice');
  await ctx.close();
});

test('dropped connection: when the browser is back online the tiles and the names come back at once', async () => {
  const { ctx, page } = await openWithTiles(BASE_MAN, '', { inline: true, failFirst: true });
  await page.waitForTimeout(1200);
  assert.equal((await tilesDrawn(page))[0], 0);
  assert.equal(await page.evaluate(() => window.__iso.labels.data != null), false, 'the names failed too');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => { const im = [...document.querySelectorAll('.iso-tiles img.leaflet-tile')]; return im.length && im.every(i => i.complete && i.naturalWidth === 2) && window.__iso.labels.data != null; }, null, { timeout: 2500 });
  assert.ok(await page.evaluate(() => !!window.__iso.buses.data), 'the buses did not wait for the second try at the names');
  await ctx.close();
});

test('dropped connection: after a long outage the blank tiles return as soon as one tile gets through', async () => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 600 } });
  const page = await ctx.newPage();
  const html = fs.readFileSync('site/index.html', 'utf8').replace(/tileBase: "[^"]*"/, 'tileBase: "http://tiles.test"').replace(/manifest: .* \};<\/script>/, () => `manifest: ${JSON.stringify(BASE_MAN)} };</script>`);
  await page.route(u => u.href.startsWith(URL0) && (u.pathname === '/' || u.pathname === '/index.html'), r => r.fulfill({ contentType: 'text/html', body: html }));
  await page.route('**/api/flights', r => r.fulfill({ json: { now: Date.now(), ac: [] } }));
  await page.route('**/api.open-meteo.com/**', r => r.fulfill({ json: { current: { snow_depth: 0 } } }));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==', 'base64');
  let down = true;
  await page.route('http://tiles.test/**', r => (down ? r.abort('internetdisconnected') : r.fulfill({ contentType: 'image/png', body: png })));
  await page.clock.install();
  await page.goto(URL0);
  await page.waitForFunction(() => window.__iso && window.__iso.map._loaded);
  for (let i = 0; i < 4; i++) { await page.clock.fastForward(10000); await page.waitForTimeout(150); }   // 40 s down: out of tries
  assert.equal((await tilesDrawn(page))[0], 0);
  down = false;
  // no "online" event (the router never went away): dragging brings in one new tile, and that wakes the rest
  await page.evaluate(() => window.__iso.map.panBy([700, 0], { animate: false }));
  await page.waitForFunction(() => { const im = [...document.querySelectorAll('.iso-tiles img.leaflet-tile')]; return im.length && im.every(i => i.complete && i.naturalWidth === 2); }, null, { timeout: 5000 });
  await ctx.close();
});

test('dropped connection: a tile that keeps failing is not asked for without end', async () => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 600 } });
  const page = await ctx.newPage();
  const html = fs.readFileSync('site/index.html', 'utf8').replace(/tileBase: "[^"]*"/, 'tileBase: "http://tiles.test"').replace(/manifest: .* \};<\/script>/, () => `manifest: ${JSON.stringify(BASE_MAN)} };</script>`);
  await page.route(u => u.href.startsWith(URL0) && (u.pathname === '/' || u.pathname === '/index.html'), r => r.fulfill({ contentType: 'text/html', body: html }));
  await page.route('**/api/flights', r => r.fulfill({ json: { now: Date.now(), ac: [] } }));
  await page.route('**/api.open-meteo.com/**', r => r.fulfill({ json: { current: { snow_depth: 0 } } }));
  const asked = [];
  await page.route('http://tiles.test/**', r => { asked.push(r.request().url()); r.fulfill({ status: 404, body: 'no' }); });
  await page.clock.install();
  await page.goto(URL0);
  await page.waitForFunction(() => window.__iso && window.__iso.map._loaded);
  for (let i = 0; i < 12; i++) { await page.clock.fastForward(10000); await page.waitForTimeout(150); }   // two minutes
  const n = new Set(asked).size;
  assert.ok(n > 0 && asked.length === 3 * n, `first ask and two more per tile: ${asked.length} for ${n}`);
  await ctx.close();
});

// a tab in the background and back: the page's own idea of being shown, switched by hand
const showPage = (page, shown) => page.evaluate(v => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (v ? 'visible' : 'hidden') });
  document.dispatchEvent(new Event('visibilitychange'));
}, shown);

test('background work: planes are asked for at once when the connection or the page comes back', async () => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 600 } });
  const page = await ctx.newPage();
  await page.route('**/api.open-meteo.com/**', r => r.fulfill({ json: { current: { snow_depth: 0 } } }));
  let asks = 0, down = true, hold = null;
  await page.route('**/api/flights', async r => {
    asks++;
    if (hold) await hold;
    return down ? r.abort('internetdisconnected') : r.fulfill({ json: { now: Date.now(), ac: [] } });
  });
  let freeNames; const namesHeld = new Promise(r => { freeNames = r; });
  await page.route('**/names.json', async r => { await namesHeld; r.continue(); });
  const settle = () => page.waitForTimeout(200);
  await page.clock.install();
  await page.goto(URL0);
  await page.waitForFunction(() => window.__iso);
  // nothing asks for planes before their turn behind the map (the names are held back here), however the
  // page is woken
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.clock.fastForward(3000); await settle();
  assert.equal(asks, 0, 'waking the page does not jump the queue');
  freeNames();
  for (let i = 0; i < 20 && asks < 3; i++) { await page.clock.fastForward(10000); await settle(); }
  assert.ok(asks >= 3, 'a few asks have failed');
  // by now the next ask is 40 s or more away
  await page.clock.fastForward(10500); await settle();
  const failed = asks;
  down = false;
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await settle();
  assert.equal(asks, failed + 1, 'back online: asked at once');
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await settle();
  assert.equal(asks, failed + 1, 'but not twice within ten seconds');
  // hidden: no asks; shown again: one at once, and the usual rhythm after it
  await showPage(page, false);
  for (let i = 0; i < 6; i++) { await page.clock.fastForward(10000); await settle(); }
  assert.equal(asks, failed + 1, 'a hidden page asks for nothing');
  await showPage(page, true);
  await settle();
  assert.equal(asks, failed + 2, 'shown again: asked at once');
  await page.clock.fastForward(10000); await settle();
  assert.equal(asks, failed + 3, 'then every ten seconds as before');
  // an ask still on its way is not doubled, and there is still only one rhythm afterwards
  let release; hold = new Promise(r => { release = r; });
  await page.clock.fastForward(10000); await settle();
  assert.equal(asks, failed + 4);
  await page.clock.fastForward(10500); await settle();
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await settle();
  assert.equal(asks, failed + 4, 'nothing new while one is on its way');
  hold = null; release(); await settle();
  // second by second, so a second rhythm out of step with the first would show
  const at = [];
  for (let i = 0; i < 30; i++) { const b = asks; await page.clock.fastForward(1000); await page.waitForTimeout(60); if (asks > b) at.push(i); }
  assert.equal(asks, failed + 7, `one ask every ten seconds, not two (asked at seconds ${at})`);
  assert.deepEqual([at[1] - at[0], at[2] - at[1]], [10, 10]);
  // a page that was opened hidden gets its planes the moment it is first shown
  const page2 = await ctx.newPage();
  let asks2 = 0;
  await page2.route('**/api/flights', r => { asks2++; r.fulfill({ json: { now: Date.now(), ac: [] } }); });
  await page2.route('**/api.open-meteo.com/**', r => r.fulfill({ json: { current: { snow_depth: 0 } } }));
  await page2.addInitScript(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
  await page2.clock.install();
  await page2.goto(URL0);
  await page2.waitForFunction(() => window.__iso && window.__iso.planes.started, null, { timeout: 8000 });
  await page2.clock.fastForward(3000); await page2.waitForTimeout(200);
  assert.equal(asks2, 0, 'opened hidden: nothing asked');
  await showPage(page2, true);
  await page2.waitForTimeout(200);
  assert.equal(asks2, 1, 'first shown: asked at once');
  await ctx.close();
});

test('background work: a hidden page does not ask for the weather, and asks when it is shown again', async () => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 600 } });
  const page = await ctx.newPage();
  await page.route('**/api/flights', r => r.fulfill({ json: { now: Date.now(), ac: [] } }));
  let wx = 0, snow = 0, wxDown = false;
  await page.route('**/api.weather.gov/**', r => { wx++; if (wxDown) return r.abort('internetdisconnected'); r.fulfill({ contentType: 'application/geo+json', json: { properties: { textDescription: 'Clear', temperature: { value: 5 }, windSpeed: { value: 10 }, windDirection: { value: 300 } } } }); });
  await page.route('**/api.open-meteo.com/**', r => { snow++; r.fulfill({ json: { current: { snow_depth: 0 } } }); });
  const settle = () => page.waitForTimeout(200);
  await page.clock.install();
  await page.goto(URL0);
  await page.waitForFunction(() => window.__iso && window.__iso.state.weather);
  assert.deepEqual([wx, snow], [1, 1], 'asked once on arrival');
  await page.clock.fastForward(10 * 60000); await settle();
  assert.deepEqual([wx, snow], [2, 2], 'and every ten minutes while shown');
  await showPage(page, false);
  for (let i = 0; i < 6; i++) { await page.clock.fastForward(10 * 60000); await settle(); }
  assert.deepEqual([wx, snow], [2, 2], 'an hour hidden: nothing asked');
  await showPage(page, true);
  await settle();
  assert.deepEqual([wx, snow], [3, 3], 'shown again with stale weather: asked at once');
  await showPage(page, false); await showPage(page, true);
  await settle();
  assert.deepEqual([wx, snow], [3, 3], 'fresh weather is not asked for again');
  // the service is down at the next turn: the old weather stays, and coming back online asks again at once
  wxDown = true;
  await page.clock.fastForward(10 * 60000); await settle();
  assert.equal(wx, 4);
  wxDown = false;
  await page.clock.fastForward(60000); await settle();
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await settle();
  assert.equal(wx, 5, 'back online with weather older than ten minutes: asked at once');
  await ctx.close();
});

test('the bus timetable is served packed, and the buses run from it', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1000, height: 700 }, at: '2026-12-22T13:30:00Z' });
  const served = await page.evaluate(() => fetch('timetable.json').then(r => r.json()));
  assert.equal(served.v, 2, 'the served copy is the packed one');
  await page.waitForFunction(() => window.__iso.buses.data, null, { timeout: 8000 });
  const plain = JSON.parse(fs.readFileSync('viewer/transit.json', 'utf8'));
  const train = JSON.parse(fs.readFileSync('viewer/amtrak.json', 'utf8'));
  assert.equal(await page.evaluate(() => window.__iso.buses.data.trips.length), plain.trips.length + train.trips.length);
  // unpacked on the way in: a point of a route is where the plain file says, with its place on the map worked out
  const p0 = await page.evaluate(() => window.__iso.buses.data.shapes[0][0]);
  assert.equal(p0.length, 7);
  assert.deepEqual(p0.slice(0, 4), plain.shapes[0][0]);
  // and there are buses on the road on a weekday morning
  assert.ok(await page.evaluate(() => window.__iso.buses.buses.length) > 5);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the street names are served packed, and the same names are on the map', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1000, height: 700 } });
  const served = await page.evaluate(() => fetch('names.json').then(r => r.json()));
  assert.equal(served.v, 2, 'the served copy is the packed one');
  await page.waitForFunction(() => window.__iso.labels.data != null, null, { timeout: 8000 });
  // (through JSON once more: seven heights in the file are written -0.0, which JSON hands on as plain 0)
  const plain = JSON.parse(JSON.stringify(JSON.parse(fs.readFileSync('viewer/labels.json', 'utf8'))));
  // unpacked on the way in: every street, with its name, rank, points and hidden stretches, as the plain file has it
  const got = await page.evaluate(() => window.__iso.labels.data.streets.map(st => [st[0], st[1], st[2].map(p => p.slice(0, 3)), st[3]]));
  assert.deepEqual(got, plain.streets.map(st => [st[0], st[1], st[2].map(p => p.slice(0, 3)), st[3]]));
  for (const k of Object.keys(plain)) if (k !== 'streets') assert.deepEqual(await page.evaluate(k => window.__iso.labels.data[k], k), plain[k], k);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('first load: a names file that never answers does not hold back the buses for good', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await ctx.newPage();
  await page.route('**/api/flights', r => r.fulfill({ json: { now: Date.now(), ac: [] } }));
  await page.route('**/api.open-meteo.com/**', r => r.fulfill({ json: { current: { snow_depth: 0 } } }));
  await page.route('**/names.json', () => {});   // never answered
  await page.clock.install();
  await page.goto(URL0);
  await page.waitForFunction(() => window.__iso);
  await page.clock.runFor(7000);
  assert.equal(await page.evaluate(() => !!window.__iso.buses.data), false, 'still waiting for the names');
  await page.clock.runFor(2000);
  await page.waitForFunction(() => window.__iso.buses.data, null, { timeout: 5000 });
  await ctx.close();
});

test('first load: with nothing drawn in view there is nothing to wait for, and the names load at once', async () => {
  // only the turned views are drawn here: the opening view has no tile layer at all
  const { ctx, page, errors, asked } = await openWithTiles({ ...BASE_MAN, angles: [null, 'map-v1', 'map-v1', 'map-v1'] }, '', { inline: true, tileDelay: 900 });
  await page.waitForFunction(() => window.__iso.labels.data != null, null, { timeout: 3000 });
  assert.ok(asked.includes('/names.json'));
  assert.deepEqual(errors, []);
  await ctx.close();
});

const X2 = { 0: { kind: 'map-v1', zoom: 1, bounds: [-4096, -2048, 2048, 2048], area: 'downtown' } };
const detailTiles = asked => asked.filter(p => /\/a\d\/1\//.test(p));

test('R10 double detail: an extra zoom level over downtown only, once you zoom past the ordinary drawing', async () => {
  const { ctx, page, errors, asked } = await openWithTiles({ ...BASE_MAN, x2: X2 });
  const view = async (x, y, z) => {
    await page.evaluate(([x, y, z]) => window.__iso.map.setView([-y, x], z, { animate: false }), [x, y, z]);
    await page.waitForTimeout(700);
  };
  await view(-500, 0, 0);                                  // inside the area, at the ordinary drawing's own size
  assert.deepEqual(detailTiles(asked), [], 'no double-detail tiles at zoom 0');
  await view(-500, 0, 1);                                  // zoomed in over downtown
  const got = detailTiles(asked);
  assert.ok(got.length >= 4, `double-detail tiles asked for: ${got.length}`);
  for (const p of got) {
    const [, x, y] = p.match(/\/1\/(-?\d+)\/(-?\d+)\.webp$/).map(Number);
    // level-1 tile (x, y) covers ordinary pixels x*256 .. (x+1)*256: all inside the published bounds
    assert.ok(x * 256 >= -4096 && (x + 1) * 256 <= 2048 && y * 256 >= -2048 && (y + 1) * 256 <= 2048, p);
  }
  assert.ok(got.some(p => p.endsWith('/a0/1/-2/0.webp')), 'the tile under the middle of the screen');
  // R11: the detail tile sits exactly over the ordinary tile it sharpens (same corner, half the size)
  const boxes = await page.evaluate(() => {
    const box = sel => { const i = [...document.querySelectorAll(sel)].find(i => /\/(0\/-1\/0|1\/-2\/0)\.webp$/.test(i.src)); const r = i.getBoundingClientRect(); return [r.left, r.top, r.width]; };
    return { base: box('.iso-tiles:not(.iso-detail) img'), detail: box('.iso-detail img') };
  });
  assert.ok(Math.abs(boxes.base[0] - boxes.detail[0]) < 1 && Math.abs(boxes.base[1] - boxes.detail[1]) < 1, JSON.stringify(boxes));
  assert.ok(Math.abs(boxes.base[2] - 2 * boxes.detail[2]) < 1, JSON.stringify(boxes));
  asked.length = 0;
  await view(20000, 9000, 1);                              // zoomed in somewhere else: the ordinary drawing only
  assert.deepEqual(detailTiles(asked), []);
  asked.length = 0;
  await page.click('#rot-right');                          // another view has no double detail yet
  await view(-500, 0, 1);
  assert.deepEqual(detailTiles(asked), []);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('R10 double detail still being checked shows only to a link that asks for it', async () => {
  // a live one from an older run is there too: the link that asks sees the newer preview
  const man = { ...BASE_MAN, x2: { 0: { ...X2[0], kind: 'x2-old' } }, x2_preview: { 0: { ...X2[0], kind: 'x2-new' } } };
  for (const [search, want] of [['', false], ['?x2', true]]) {
    const { ctx, page, errors, asked } = await openWithTiles(man, search);
    await page.evaluate(() => window.__iso.map.setView([0, -500], 1, { animate: false }));
    await page.waitForTimeout(700);
    assert.ok(detailTiles(asked).length > 0 && detailTiles(asked).every(p => p.startsWith(want ? '/x2-new/' : '/x2-old/')), `link "${search}": ${detailTiles(asked)[0]}`);
    if (want) assert.match(page.url(), /\?x2/, 'the address keeps asking for the preview');
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// ---------- new ground beside the map (Shelburne and beyond) ----------
// grid-lite view 0 ends at x = 40960; the piece below reaches further east and south than the live map
const EXT = { 0: [{ kind: 'ext-shelburne-a0', area: 'shelburne', bounds: [28672, -4096, 57344, 16384] }] };
const extTiles = asked => asked.filter(p => p.startsWith('/ext-'));

test('R10 new ground still being checked shows only to a link that asks for it, and the live map is as before', async () => {
  for (const [search, want] of [['', false], ['?ext', true]]) {
    const { ctx, page, errors, asked } = await openWithTiles({ ...BASE_MAN, ext_preview: EXT }, search);
    await page.evaluate(() => window.__iso.map.setView([-8000, 50000], 0, { animate: false }));   // over the new ground, outside the live map
    await page.waitForTimeout(700);
    const got = extTiles(asked);
    if (want) {
      assert.ok(got.length >= 4, `new ground's tiles asked for: ${got.length}`);
      assert.ok(got.every(p => p.startsWith('/ext-shelburne-a0/a0/')), got[0]);
      // the map lets you go there: its edge is the new ground's edge
      const b = await page.evaluate(() => { const b = window.__iso.map.options.maxBounds; return [b.getEast(), -b.getSouth()]; });
      assert.ok(b[0] >= 57344, `east edge ${b[0]}`);
      assert.match(page.url(), /\?ext/, 'the address keeps asking for the preview');
    } else {
      assert.deepEqual(got, [], 'no new-ground tiles without the link');
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('R14 new ground that is live shows to everyone, in its own view only', async () => {
  const { ctx, page, errors, asked } = await openWithTiles({ ...BASE_MAN, ext: EXT });
  await page.evaluate(() => window.__iso.map.setView([-8000, 50000], 0, { animate: false }));
  await page.waitForTimeout(700);
  assert.ok(extTiles(asked).length >= 4);
  asked.length = 0;
  await page.click('#rot-right');                          // the next view has no new ground yet
  await page.waitForTimeout(700);
  assert.deepEqual(extTiles(asked), []);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('turning to a side where this ground is not drawn yet says so, instead of an empty map with no word', async () => {
  const { ctx, page, errors } = await openWithTiles({ ...BASE_MAN, ext: EXT });
  const toast = () => page.evaluate(() => { const t = document.querySelector('#toast'); return t.hidden ? '' : t.textContent; });
  await page.click('#rot-right');                          // over downtown every side is drawn: nothing to say
  await page.waitForTimeout(300);
  assert.equal(await toast(), '');
  await page.click('#rot-left');
  await page.evaluate(() => window.__iso.map.setView([-8000, 50000], 0, { animate: false }));   // over the new ground
  await page.click('#rot-right');                          // the next view has no new ground yet
  await page.waitForFunction(() => !document.querySelector('#toast').hidden);
  assert.match(await toast(), /not drawn from this side yet/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('R12 R13 names, lights, cars, pins and building taps reach new ground only for a visitor who is shown it', async () => {
  const FARM = [44.39222, -73.25683], CHURCH = [44.4787, -73.21267];   // the Farm Barn (new ground); Church Street (the map's own)
  for (const [search, want] of [['', false], ['?ext', true]]) {
    const { ctx, page, errors } = await openWithTiles({ ...BASE_MAN, ext_preview: EXT }, search);
    await page.waitForFunction(() => window.__iso.places.list.length >= 26);
    const on = (a, [lat, lon]) => page.evaluate(([a, lat, lon]) => window.__iso.onMap(a, ...window.__iso.latLonToPx(a, lat, lon, 30)), [a, lat, lon]);
    assert.equal(await on(0, CHURCH), true, 'the map itself is as before');
    assert.equal(await on(0, FARM), want, 'new ground counts only when it is shown');
    assert.equal(await on(1, FARM), false, 'and only from a side it is drawn from');
    // the same edge is where a pin may stand
    assert.equal(await page.locator('.place-pin[aria-label^="The Farm Barn"]').count(), want ? 1 : 0);
    assert.equal(await page.locator('.place-pin[aria-label^="Battery Park"]').count(), 1);
    // and the ★ list offers only places this visitor can go and see
    await page.click('#places-btn');
    await page.waitForSelector('#places-list:not([hidden])');
    const offered = await page.locator('#places-list li:not([hidden]) button').allTextContents();
    assert.ok(offered.includes('Battery Park'));
    for (const name of ['The Farm Barn, Shelburne Farms', 'The Inn at Shelburne Farms', 'The Coach Barn', 'Shelburne Museum and the Ticonderoga', 'Shelburne Parade Ground', 'Shelburne Vineyard'])
      assert.equal(offered.includes(name), want, `${name} ${want ? 'is' : 'is not'} offered`);
    if (!want) assert.equal(offered.length, 20, 'the public list is the twenty places it had');
    // over Shelburne village at night: street names, lamps and lit windows are there only when the ground is
    await page.keyboard.press('Escape');
    await page.evaluate(() => { const I = window.__iso; const [x, y] = I.latLonToPx(0, 44.3795, -73.2285, 25); I.map.setView([-y, x], 0, { animate: false }); });
    await page.click('#layers-btn');
    await page.check('input[name=time][value=night]');
    await page.waitForFunction(() => window.__iso.lights.data, null, { timeout: 8000 });
    await page.waitForTimeout(1500);
    const seen = await page.evaluate(() => ({ ...window.__iso.lights.count, names: window.__iso.labels.shown }));
    if (want) {
      assert.ok(seen.lamps > 5 && seen.windows > 20, `the village is lit: ${JSON.stringify(seen)}`);
      assert.ok(seen.names.includes('Falls Road') || seen.names.includes('Shelburne Road'), seen.names.join(', '));
    } else {
      assert.deepEqual([seen.lamps, seen.windows, seen.names], [0, 0, []], 'nothing is drawn over ground that is not shown');
    }
    assert.equal(seen.field + seen.beacons, 0, 'no airfield or harbour lights out here');
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('R12 Essex Junction gets names, lamps and lit windows only for a visitor who is shown Essex', async () => {
  const ESSEX = { 0: [{ kind: 'ext-essex-core-a0-1', area: 'essex-core', bounds: [-28672, -32768, 4096, -12288] }] };
  const FIVE = [44.4906, -73.1110];                                     // Five Corners, Essex Junction
  for (const [search, want] of [['', false], ['?ext', true]]) {
    const { ctx, page, errors } = await openWithTiles({ ...BASE_MAN, ext_preview: ESSEX }, search);
    const spot = await page.evaluate(([lat, lon]) => { const I = window.__iso; const [x, y] = I.latLonToPx(0, lat, lon, 100); return { x, y, on: I.onMap(0, x, y), on1: I.onMap(1, x, y) }; }, FIVE);
    const b = ESSEX[0][0].bounds;
    assert.ok(spot.x >= b[0] && spot.x <= b[2] && spot.y >= b[1] && spot.y <= b[3], `Five Corners is inside the piece's box (${spot.x}, ${spot.y})`);
    assert.equal(spot.on, want, 'Essex ground counts only when it is shown');
    assert.equal(spot.on1, false, 'and only from a side it is on the preview from');
    await page.evaluate(([x, y]) => window.__iso.map.setView([-y, x], 0, { animate: false }), [spot.x, spot.y]);
    await page.click('#layers-btn');
    await page.check('input[name=time][value=night]');
    await page.waitForFunction(() => window.__iso.lights.data, null, { timeout: 8000 });
    await page.waitForTimeout(1500);
    const seen = await page.evaluate(() => ({ ...window.__iso.lights.count, names: window.__iso.labels.shown }));
    if (want) {
      assert.ok(seen.lamps > 5 && seen.windows > 20, `the junction is lit: ${JSON.stringify(seen)}`);
      assert.ok(seen.names.some(n => ['Pearl Street', 'Main Street', 'Park Street', 'Maple Street', 'Lincoln Street'].includes(n)), seen.names.join(', '));
    } else {
      assert.deepEqual([seen.lamps, seen.windows, seen.names], [0, 0, []], 'nothing is drawn over ground that is not shown');
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('R12 Charlotte village gets names, lamps and lit windows only for a visitor who is shown Charlotte', async () => {
  const CHAR = { 0: [{ kind: 'ext-charlotte-west-a0-1', area: 'charlotte-west', bounds: [57344, -4096, 106496, 20480] }] };
  const VILLAGE = [44.3110, -73.2500];                                  // Ferry Road, just west of Route 7
  for (const [search, want] of [['', false], ['?ext', true]]) {
    const { ctx, page, errors } = await openWithTiles({ ...BASE_MAN, ext_preview: CHAR }, search);
    const spot = await page.evaluate(([lat, lon]) => { const I = window.__iso; const [x, y] = I.latLonToPx(0, lat, lon, 45); return { x, y, on: I.onMap(0, x, y), on1: I.onMap(1, x, y) }; }, VILLAGE);
    const b = CHAR[0][0].bounds;
    assert.ok(spot.x >= b[0] && spot.x <= b[2] && spot.y >= b[1] && spot.y <= b[3], `the village is inside the piece's box (${spot.x}, ${spot.y})`);
    assert.equal(spot.on, want, 'Charlotte ground counts only when it is shown');
    assert.equal(spot.on1, false, 'and only from a side it is on the preview from');
    await page.evaluate(([x, y]) => window.__iso.map.setView([-y, x], 0, { animate: false }), [spot.x, spot.y]);
    await page.click('#layers-btn');
    await page.check('input[name=time][value=night]');
    await page.waitForFunction(() => window.__iso.lights.data, null, { timeout: 8000 });
    await page.waitForTimeout(1500);
    const seen = await page.evaluate(() => ({ ...window.__iso.lights.count, names: window.__iso.labels.shown }));
    if (want) {
      assert.ok(seen.lamps > 2 && seen.windows > 10, `the village is lit: ${JSON.stringify(seen)}`);
      assert.ok(seen.names.some(n => ['Ferry Road', 'Ethan Allen Highway', 'Greenbush Road', 'Church Hill Road'].includes(n)), seen.names.join(', '));
    } else {
      assert.deepEqual([seen.lamps, seen.windows, seen.names], [0, 0, []], 'nothing is drawn over ground that is not shown');
    }
    assert.equal(seen.field + seen.beacons, 0, 'no airfield or harbour lights out here');
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('R12 a point in a piece\'s box but off its ground (open lake, or land that piece does not cover) gets no names or lights', async () => {
  const { ctx, page, errors } = await openWithTiles({ ...BASE_MAN, ext_preview: EXT }, '?ext');
  // farmland east of the village: inside the tiles' rectangle, outside Shelburne's drawn ground
  const far = await page.evaluate(() => { const [x, y] = window.__iso.latLonToPx(0, 44.385, -73.195, 30); return { x, y, on: window.__iso.onMap(0, x, y) }; });
  const b = EXT[0][0].bounds;
  assert.ok(far.x >= b[0] && far.x <= b[2] && far.y >= b[1] && far.y <= b[3], `the spot is inside the piece's box (${far.x}, ${far.y})`);
  assert.equal(far.on, false);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('R12 only the airport is lit as an airfield, and a radio beacon is not a light', () => {
  const d = JSON.parse(fs.readFileSync('viewer/lights.json', 'utf8'));
  const pts = flat => { const out = []; let x = 0, y = 0; for (let i = 0; i < flat.length; i += 4) { x += flat[i]; y += flat[i + 1]; out.push([d.origin[0] + y / 1e5, d.origin[1] + x / 1e5]); } return out; };
  const km = ([lat, lon], [la, lo]) => Math.hypot((lat - la) * 110.95, (lon - lo) * 111.32 * Math.cos(44.47 * Math.PI / 180));
  const BTV = [44.4719, -73.1533];
  assert.ok(pts(d.field).length > 500);
  assert.ok(pts(d.field).every(p => km(p, BTV) < 3.5), 'every runway and taxiway light is at BTV (not on a grass strip in Shelburne)');
  assert.ok(pts(d.beacons).every(p => km(p, [44.39711, -73.18263]) > 0.3), 'the VOR south of the airport does not flash');
});

test('living world & UX overhaul: hybrid search, exclusive panels, night UI, time scrubber, seasons, compass, tours, Ride-Along and Postcard Studio', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1280, height: 800 } });
  await page.waitForFunction(() => window.__iso.labels.data && window.__iso.places.list.length >= 20);

  // 1. Favicon serves cleanly (no 404)
  assert.equal((await page.request.get(URL0 + 'favicon.ico')).status(), 200, 'favicon.ico returns 200');
  assert.equal((await page.request.get(URL0 + 'favicon.svg')).status(), 200, 'favicon.svg returns 200');

  // 2. Hybrid local-first search: "Church" immediately surfaces Church Street / Church Street Marketplace without waiting on Nominatim
  await page.route('https://nominatim.openstreetmap.org/**', () => {});
  await page.fill('#q', 'Church');
  await page.waitForSelector('#results button', { timeout: 2000 });
  const topHits = await page.locator('#results button b').allTextContents();
  assert.ok(topHits.slice(0, 2).some(t => /Church Street/.test(t)), `instant local hits: ${topHits}`);
  await page.fill('#q', '');

  // 3. Exclusive panel manager: opening Help (?) closes an open Places (★) panel
  await page.click('#places-btn');
  assert.equal(await page.isVisible('#places-list'), true);
  await page.click('#about-btn');
  assert.equal(await page.isVisible('#about'), true);
  assert.equal(await page.isHidden('#places-list'), true, 'opening ? closes ★');
  await page.click('#about-close');

  // 4. Interactive compass jumps straight to North-up (angle 3)
  assert.equal(await page.evaluate(() => window.__iso.state.angle), 0);
  await page.click('#compass');
  assert.equal(await page.evaluate(() => window.__iso.state.angle), 3, 'compass turns North up');
  assert.match(await page.getAttribute('#compass', 'aria-label'), /up/);

  // 5. Night-adaptive UI, time scrubber, and Vermont seasons
  await page.click('#layers-btn');
  await page.check('input[name=time][value=night]');
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('is-night')), true, 'root enters night theme');
  await page.check('input[name=time][value=day]');
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('is-night')), false);

  await page.locator('#time-scrub').evaluate(el => { el.value = '1080'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  assert.equal(await page.textContent('#time-readout'), '6:00 PM');
  assert.equal(await page.isVisible('#time-reset'), true);
  await page.click('#time-reset');
  assert.equal(await page.textContent('#time-readout'), 'Live');

  await page.check('input[name=season][value=foliage]', { force: true });
  assert.equal(await page.evaluate(() => document.body.classList.contains('season-foliage')), true, 'Peak Foliage filter active');
  await page.check('input[name=season][value=summer]', { force: true });
  assert.equal(await page.evaluate(() => document.body.classList.contains('season-foliage')), false);

  // 6. Postcard Studio opens with rendered canvas and switches presets
  await page.click('#studio-open');
  await page.waitForSelector('#studio:not([hidden])');
  await page.waitForFunction(() => document.querySelector('#studio-canvas').width > 100, null, { timeout: 6000 });
  await page.click('.studio-presets button[data-preset="wallpaper"]');
  assert.equal(await page.getAttribute('.studio-presets button[data-preset="wallpaper"]', 'aria-pressed'), 'true');
  await page.click('#studio-close');

  // 7. Guided Tour starts from ★, jumps to stop angle, steps Next, and closes
  await page.click('#places-btn');
  await page.click('#tours-picks button >> nth=0');
  await page.waitForSelector('#tour-bar:not([hidden])');
  assert.equal(await page.textContent('#tour-count'), '1 / 5');
  assert.equal(await page.evaluate(() => window.__iso.state.angle), 3, 'Church St stop uses angle 3');
  await page.click('#tour-next');
  assert.equal(await page.textContent('#tour-count'), '2 / 5');
  await page.click('#tour-close');

  // 8. Ride-Along follow mode on live plane
  await page.evaluate(() => window.__iso.goTo(44.4759, -73.2121, 'Downtown'));
  await page.waitForTimeout(1300);
  await page.evaluate(() => window.__iso.map.setZoom(-3, { animate: false }));
  await page.waitForFunction(() => window.__iso.planes.drawn.length === 1, null, { timeout: 8000 });
  await page.evaluate(() => {
    const d = window.__iso.planes.drawn[0];
    window.__iso.map.panBy([d.x - innerWidth / 2, d.y - innerHeight / 2], { animate: false });
  });
  await page.waitForTimeout(150);
  const p = await page.evaluate(() => { const d = window.__iso.planes.drawn[0]; return [d.x, d.y]; });
  await page.mouse.click(p[0], p[1]);
  await page.waitForSelector('#follow-bar:not([hidden])', { timeout: 3000 });
  assert.equal(await page.textContent('#follow-name'), 'JBU1234');
  await page.click('#follow-stop');
  assert.equal(await page.isHidden('#follow-bar'), true);

  // 9. Living water layer (swells, surf, boats, click splash, winter ice, night reflections) & soundscape toggle
  assert.ok(await page.evaluate(() => window.__iso.water.on), 'living water active');
  await page.evaluate(() => {
    const I = window.__iso;
    const [x, y] = I.latLonToPx(0, 44.4765, -73.231, 0);
    I.map.setView([-y, x], -1.75, { animate: false });
  });
  await page.waitForFunction(() => window.__iso.water.drawn.ripples > 10 && window.__iso.water.drawn.boats >= 1 && window.__iso.water.drawn.surf >= 1, null, { timeout: 4000 });
  // Click open Lake Champlain water -> spawns interactive concentric ripple without opening building card
  const splashOk = await page.evaluate(() => window.__iso.water.splashAt(innerWidth / 2, innerHeight / 2));
  assert.ok(splashOk, 'open water click spawns splash ripple');
  assert.ok(await page.evaluate(() => window.__iso.water.splashes.length >= 1));
  // Winter freezes the harbor & spawns drifting ice floes while tucking boats away
  await page.click('#layers-btn');
  await page.check('input[name=season][value=winter]', { force: true });
  await page.waitForFunction(() => window.__iso.water.drawn.iceFloes > 0 && window.__iso.water.drawn.boats === 0, null, { timeout: 4000 });
  // Night reflects breakwater lighthouses & waterfront lamps on the water
  await page.check('input[name=time][value=night]');
  await page.waitForFunction(() => window.__iso.water.drawn.reflections > 0, null, { timeout: 4000 });
  await page.check('input[name=season][value=summer]', { force: true });
  await page.check('input[name=time][value=day]');
  await page.click('#layers-btn');

  await page.click('#sound-btn');
  assert.equal(await page.getAttribute('#sound-btn', 'aria-pressed'), 'true');
  await page.click('#sound-btn');
  assert.equal(await page.getAttribute('#sound-btn', 'aria-pressed'), 'false');

  // 10. Architectural Era Time-Travel (1800 -> 2026)
  await page.click('#layers-btn');
  await page.check('#show-eras');
  await page.waitForSelector('#era-bar:not([hidden])', { timeout: 4000 });
  await page.evaluate(() => window.__iso.setEraYear(1930));
  assert.equal(await page.textContent('#era-year'), '1930');
  assert.match(await page.textContent('#era-milestone'), /The Flynn/);
  await page.click('#era-close');
  assert.equal(await page.isHidden('#era-bar'), true);

  // 11. Interactive Burlington Scavenger Hunt
  await page.click('#places-btn');
  await page.click('#hunt-start');
  await page.waitForSelector('#hunt-bar:not([hidden])', { timeout: 3000 });
  assert.equal(await page.textContent('#hunt-progress'), '1 / 5');
  await page.click('#hunt-hint');
  assert.equal(await page.isHidden('#hunt-hint-text'), false);
  await page.click('#hunt-skip');
  assert.equal(await page.isHidden('#hunt-next'), false);
  await page.click('#hunt-close');
  assert.equal(await page.isHidden('#hunt-bar'), true);

  assert.deepEqual(errors, []);
  await ctx.close();
});

test('empty blocks inside the bounding box are skipped instead of requesting 404 tiles', async () => {
  const { ctx, page, errors, asked } = await openWithTiles(BASE_MAN, '', { inline: true });
  await page.click('#rot-left');                                  // view 3
  await page.waitForFunction(() => window.__iso.state.angle === 3);
  asked.length = 0;
  // top-right empty corner of view 3's bounding box (24576, -16384): no drawn blocks here
  await page.evaluate(() => window.__iso.map.setView([16384, 24576], -2, { animate: false }));
  await page.waitForTimeout(500);
  const cornerAsked = asked.filter(p => p.startsWith('/map-v1/a3/-2/'));
  assert.deepEqual(cornerAsked, [], `expected 0 tile requests over empty corner, got: ${cornerAsked.join(', ')}`);

  // Lake Champlain gap block [-16384, 0] in view 3: no tile request for tiles strictly inside that missing block
  asked.length = 0;
  await page.evaluate(() => window.__iso.map.setView([-2048, -14336], -1, { animate: false }));
  await page.waitForTimeout(500);
  // at z=-1, block [-16384, 0] is tiles x=-16..-13, y=0..3
  const holeAsked = asked.filter(p => {
    const m = /^\/map-v1\/a3\/-1\/(-?\d+)\/(-?\d+)\.webp$/.exec(p);
    return m && +m[1] >= -16 && +m[1] <= -13 && +m[2] >= 0 && +m[2] <= 3;
  });
  assert.deepEqual(holeAsked, [], `expected 0 tile requests inside missing lake block, got: ${holeAsked.join(', ')}`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Lake Champlain bay gaps are filled with matching lake water under the tiles at every zoom', async () => {
  const { ctx, page, errors } = await openWithTiles(BASE_MAN, '', { inline: true });
  for (const a of [0, 1, 2, 3]) {
    await page.evaluate(a => { while (window.__iso.state.angle !== a) window.__iso.rotate(1); }, a);
    await page.evaluate(() => window.__iso.map.setZoom(-5.75, { animate: false }));
    await page.waitForTimeout(200);
    const fill = await page.evaluate(() => {
      const imgs = [...document.querySelectorAll('.leaflet-tile-pane img.iso-lake-fill')];
      return imgs.map(i => ({ w: i.naturalWidth, h: i.naturalHeight, z: getComputedStyle(i.parentElement).zIndex || getComputedStyle(i).zIndex }));
    });
    assert.ok(fill.length > 0, `view ${a} has lake-gap fill overlay(s) in the tile pane`);
    assert.ok(fill.every(f => f.w > 1 && f.h > 1), `view ${a} lake fill images are valid for snapshots`);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});


// ---------- jump to a town (docs/PLAN-more-towns.md, R6 and R7) ----------
// A map with Shelburne beside it and two far-away towns that touch nothing: each piece's tiles cover the
// 4096 px blocks its outline reaches, as the tiles job writes them.
const EXT_LITE = JSON.parse(fs.readFileSync('viewer/ext-lite.json', 'utf8'));
function pieceBounds(area, a) {
  const xs = EXT_LITE[area][a].map(p => p[0]), ys = EXT_LITE[area][a].map(p => p[1]);
  const down = v => Math.floor(v / 4096) * 4096, up = v => Math.ceil(v / 4096) * 4096;
  return [down(Math.min(...xs)), down(Math.min(...ys)), up(Math.max(...xs)), up(Math.max(...ys))];
}
const piece = (area, a) => ({ area, kind: `ext-${area}`, bounds: pieceBounds(area, a) });
const TOWNS_MAN = { ...BASE_MAN, ext: {
  0: [piece('shelburne', 0), piece('essex-core', 0), piece('waterbury', 0), piece('montpelier', 0)],
  1: [piece('shelburne', 1), piece('montpelier', 1)],
  2: [piece('montpelier', 2)],
  3: [piece('montpelier', 3)],
} };
const centre = page => page.evaluate(() => window.__iso.toPx(window.__iso.map.getCenter()));
const inside = ([x, y], b) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
const town = name => TOWNS.find(t => t.name === name);
const spot = (name, a) => latLonToPx(a, town(name).lat, town(name).lon, town(name).h);
const near = ([x, y], [tx, ty], px = 2) => Math.hypot(x - tx, y - ty) <= px;
const settled = page => page.waitForFunction(() => [window.__iso.state.layer, ...window.__iso.state.ext].every(l => !l.isLoading()));

test('R6: the header lists the towns on the map; picking one goes there and the link reopens there', async () => {
  const { ctx, page, errors, asked } = await openWithTiles(TOWNS_MAN, '', { inline: true });
  assert.equal(await page.textContent('#town-btn'), 'Burlington and 4 more towns');
  assert.equal(await page.isVisible('#town-list'), false, 'the list starts closed');
  await page.click('#town-btn');
  assert.deepEqual(await page.locator('#town-list button').allTextContents(), ['Burlington', 'Shelburne', 'Essex', 'Waterbury', 'Montpelier'], 'only towns with drawing');
  assert.equal(await page.getAttribute('#town-btn', 'aria-expanded'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Burlington', 'the town on screen is marked and focused');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#town-list'), false, 'Escape closes it');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'town-btn', 'and gives the button the focus back');

  await page.click('#town-btn');
  await page.click('#town-list button:text-is("Montpelier")');
  assert.equal(await page.isVisible('#town-list'), false);
  assert.ok(near(await centre(page), spot('Montpelier', 0)), 'the view is on the middle of Montpelier, at its own ground height');
  assert.equal(await page.evaluate(() => window.__iso.map.getZoom()), -3, 'at the zoom that shows a town');
  await settled(page);
  assert.ok(asked.some(p => p.startsWith('/ext-montpelier/a0/')), 'its tiles are asked for');
  await page.waitForFunction(() => document.querySelectorAll('.iso-ext img.leaflet-tile-loaded').length > 0);
  assert.equal(await page.textContent('#town-btn'), 'Montpelier and 4 more towns');
  // zoom is not capped by a jump: all the way in still works
  await page.evaluate(() => window.__iso.map.setZoom(3, { animate: false }));
  assert.equal(await page.evaluate(() => window.__iso.map.getZoom()), 3);
  await page.evaluate(() => window.__iso.map.setZoom(-3, { animate: false }));
  const there = await centre(page);
  assert.match(page.url(), /#a=0&x=\d+&y=-\d+&z=-3/);
  await page.reload();
  await page.waitForFunction(() => window.__iso && window.__iso.map._loaded);
  const again = await centre(page);
  assert.ok(Math.hypot(again[0] - there[0], again[1] - there[1]) <= 1, 'the link reopens on Montpelier');
  assert.equal(await page.textContent('#town-btn'), 'Montpelier and 4 more towns');

  // a town not drawn from the side on screen turns the map to a side it is drawn from
  await page.click('#rot-right');
  assert.equal(await page.evaluate(() => window.__iso.state.angle), 1);
  await page.click('#town-btn');
  await page.click('#town-list button:text-is("Waterbury")');
  assert.equal(await page.evaluate(() => window.__iso.state.angle), 0, 'Waterbury is drawn from side 0 only');
  assert.ok(near(await centre(page), spot('Waterbury', 0)));
  // a town drawn from the side on screen keeps that side
  await page.click('#rot-right');
  await page.click('#town-btn');
  await page.click('#town-list button:text-is("Shelburne")');
  assert.equal(await page.evaluate(() => window.__iso.state.angle), 1);
  assert.ok(near(await centre(page), spot('Shelburne', 1)));
  // the name is the town whose ground is under the middle of the screen, not the nearest town's middle:
  // the airport is Burlington's map, though Five Corners in Essex is nearer than downtown
  await page.evaluate(([x, y]) => window.__iso.map.setView([-y, x], -2, { animate: false }), latLonToPx(1, 44.4720, -73.1533, GROUND_U));
  assert.equal(await page.textContent('#town-btn'), 'Burlington and 4 more towns');
  // leaving the list by keyboard closes it
  await page.click('#town-btn');
  await page.keyboard.press('/');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'q');
  assert.equal(await page.isVisible('#town-list'), false, 'going to the search box closes the list');
  // pressing the map closes the list
  await page.click('#town-btn');
  await page.mouse.click(600, 600);
  assert.equal(await page.isVisible('#town-list'), false);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('R6: with no other town drawn the header just says Burlington; on a phone the list fits the screen', async () => {
  const alone = await openWithTiles(BASE_MAN, '', { inline: true });
  assert.equal(await alone.page.textContent('#town-btn'), 'Burlington');
  assert.equal(await alone.page.isDisabled('#town-btn'), true);
  assert.deepEqual(alone.errors, []);
  await alone.ctx.close();
  const { ctx, page, errors } = await openWithTiles(TOWNS_MAN, '', { inline: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#town-btn');
  for (const sel of ['#town-btn', '#town-list']) {
    const b = await page.locator(sel).boundingBox();
    assert.ok(b && b.x >= 0 && b.y >= 0 && b.x + b.width <= 390 && b.y + b.height <= 844, `${sel} on screen`);
  }
  // the list lies over the search box on a phone: a press goes to the town, not to what is underneath
  await page.click('#town-list button:text-is("Waterbury")');
  assert.equal(await page.textContent('#town-btn'), 'Waterbury and 4 more towns');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('R7: the empty country between two far towns costs no tiles', async () => {
  const { ctx, page, errors, asked } = await openWithTiles(TOWNS_MAN, '', { inline: true });
  await settled(page);
  await page.evaluate(() => window.__iso.jumpToTown(window.__iso.towns.list().find(t => t.name === 'Waterbury')));
  await settled(page);
  asked.length = 0;
  const w = await centre(page);
  await page.evaluate(() => window.__iso.jumpToTown(window.__iso.towns.list().find(t => t.name === 'Montpelier')));
  await settled(page);
  const m = await centre(page);
  const jump = asked.filter(p => p.endsWith('.webp'));
  assert.ok(jump.length > 0 && jump.every(p => p.startsWith('/ext-montpelier/')), `a jump asks only for the town it lands on: ${jump.filter(p => !p.startsWith('/ext-montpelier/')).slice(0, 5)}`);
  // drag across the gap in steps, stopping in the middle
  const wb = pieceBounds('waterbury', 0), mb = pieceBounds('montpelier', 0);
  const gap = ([x, y]) => !inside([x, y], [wb[0] - 6000, wb[1] - 6000, wb[2] + 6000, wb[3] + 6000]) && !inside([x, y], [mb[0] - 6000, mb[1] - 6000, mb[2] + 6000, mb[3] + 6000]);
  let steps = 0;
  for (let i = 1; i < 60; i++) {
    const at = [m[0] + (w[0] - m[0]) * i / 60, m[1] + (w[1] - m[1]) * i / 60];
    if (!gap(at)) continue;
    asked.length = 0; steps++;
    await page.evaluate(([x, y]) => window.__iso.map.setView([-y, x], -3, { animate: false }), at);
    await page.waitForTimeout(120);
    assert.deepEqual(asked.filter(p => p.endsWith('.webp')), [], `no tiles in the gap at ${at.map(Math.round)}`);
  }
  assert.ok(steps >= 5, `the gap was crossed in ${steps} steps`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('far towns: turning stays on the town, and the search finds only drawn ground and pins it at the town\'s height', async () => {
  const { ctx, page, errors } = await openWithTiles(TOWNS_MAN, '', { inline: true });
  await page.evaluate(() => window.__iso.jumpToTown(window.__iso.towns.list().find(t => t.name === 'Montpelier')));
  // Montpelier's ground is 116 m below the map's flat plane: turning about the shared height would land 700 m away
  for (const a of [1, 2, 3, 0]) {
    await page.click('#rot-right');
    assert.equal(await page.evaluate(() => window.__iso.state.angle), a);
    const c = await centre(page), want = spot('Montpelier', a);
    assert.ok(near(c, want, 4), `side ${a} is still on the middle of Montpelier (${c.map(Math.round)} vs ${want.map(Math.round)})`);
    assert.equal(await page.textContent('#town-btn'), 'Montpelier and 4 more towns');
  }
  // the search asks about one box round every town; Stowe is inside it and not drawn, the State House is drawn
  let asked = null;
  await page.route('https://nominatim.openstreetmap.org/**', r => {
    asked = new URL(r.request().url()).searchParams;
    r.fulfill({ json: [
      { display_name: 'State Street, Stowe, Lamoille County, Vermont', lat: '44.4654', lon: '-72.6874' },
      { display_name: 'State Street, Montpelier, Washington County, Vermont', lat: '44.2625', lon: '-72.5806' },
    ], headers: { 'access-control-allow-origin': '*' } });
  });
  await page.click('#q');
  await page.keyboard.type('qqzzxxj');      // nothing the map's own names match: the answer comes from the search service
  await page.waitForFunction(() => document.querySelectorAll('#results button').length > 0);
  assert.deepEqual(await page.locator('#results button span').allTextContents(), ['Montpelier, Washington County, Vermont'], 'only the result on drawn ground is offered');
  assert.equal(asked.get('viewbox'), searchBox(TOWNS.filter(t => ['Burlington', 'Shelburne', 'Essex', 'Waterbury', 'Montpelier'].includes(t.name))));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__iso.state.marker);
  const pin = await page.evaluate(() => { const ll = window.__iso.state.marker.layer.getLatLng(); return [ll.lng, -ll.lat]; });
  assert.ok(near(pin, latLonToPx(0, 44.2625, -72.5806, town('Montpelier').h), 1), 'the pin is placed at Montpelier\'s ground height');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Fly as a Gull bridge tracks exact map center across all 4 angles and close-up street details fade in at high zoom', async () => {
  const { ctx, page, errors } = await open({});
  // At opening overview zoom, closeup street detail stays completely idle (alpha === 0)
  const overviewStats = await page.evaluate(() => window.__iso.closeup.stats);
  assert.equal(overviewStats.alpha, 0, 'closeup detail is off at overview zoom');

  // Jump to downtown Main St & Church St at high zoom (1.5)
  await page.evaluate(() => {
    const [x, y] = window.__iso.latLonToPx(0, 44.47594, -73.21249, 40);
    window.__iso.map.setView([-y, x], 1.5, { animate: false });
  });
  await page.waitForFunction(() => window.__iso.closeup.stats.crosswalks > 0 && window.__iso.closeup.stats.parked > 0, null, { timeout: 10000 });

  for (const a of [0, 1, 2, 3]) {
    if (a > 0) {
      await page.click('#rot-right');
      await page.waitForFunction(want => window.__iso.state.angle === want && window.__iso.closeup.stats.alpha === 1, a, { timeout: 5000 });
    }
    const check = await page.evaluate(() => {
      const link = document.querySelector('#fly-btv');
      return {
        angle: window.__iso.state.angle,
        href: link.href,
        target: link.target,
        rel: link.rel,
        stats: window.__iso.closeup.stats,
      };
    });
    assert.equal(check.target, '_blank');
    assert.match(check.rel, /\bnoopener\b/);
    const u = new URL(check.href);
    assert.equal(u.origin, 'https://flyburlington.com');
    const lat = Number(u.searchParams.get('lat')), lon = Number(u.searchParams.get('lon'));
    assert.ok(Math.abs(lat - 44.4759) < 0.0008, `angle ${a}: lat ${lat} near Main & Church`);
    assert.ok(Math.abs(lon - -73.2125) < 0.0008, `angle ${a}: lon ${lon} near Main & Church`);
    assert.equal(check.stats.alpha, 1, `angle ${a}: full closeup alpha at zoom 1.5`);
    assert.ok(check.stats.crosswalks > 0 && check.stats.edges > 0, `angle ${a}: draws crosswalks and streets (${JSON.stringify(check.stats)})`);
  }

  // Toggle close-up street detail off and back on via Layers panel
  await page.click('#layers-btn');
  await page.uncheck('#show-closeup');
  await page.waitForFunction(() => window.__iso.closeup.stats.edges === 0);
  await page.check('#show-closeup');
  await page.waitForFunction(() => window.__iso.closeup.stats.crosswalks > 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('mega-pack: Eclipse, 1929 Trolley History, Brass Loupe, Peephole Duel, Snowplow Scramble, and Drop a Bottle work cleanly', async () => {
  const { ctx, page, errors } = await open({ viewport: { width: 1360, height: 860 }, hash: '#y=1929' });

  // 1929 Trolley & Disappearing City opens from #y=1929 with archival newspaper pins
  await page.waitForSelector('#history-bar:not([hidden])');
  assert.equal(await page.textContent('#history-year'), '1929');
  await page.waitForFunction(() => window.__iso.state.history.markers.length === 8, null, { timeout: 10000 });
  await page.click('.news-pin >> nth=0');
  await page.waitForSelector('#news-card:not([hidden])');
  await page.click('#news-close');
  await page.click('#history-close');

  // Eclipse 2024 moment & Drop a Bottle modal inside Layers
  await page.click('#layers-btn');
  await page.click('.moment-pills button[data-moment="eclipse"]');
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('Total Eclipse'));
  await page.click('#bottle-open');
  await page.waitForSelector('#bottle-modal:not([hidden])');
  const bottleHref = await page.getAttribute('#bottle-launch', 'href');
  assert.match(bottleHref, /^https:\/\/flyburlington\.com\/\?.*bottle=/);
  await page.click('#bottle-close');

  // Brass Time-Slice Loupe opens directly via the visible toolbar button and switches slice modes
  await page.click('#loupe-btn');
  await page.waitForSelector('#loupe-bar:not([hidden])');
  assert.equal(await page.getAttribute('#loupe-btn', 'aria-pressed'), 'true');
  await page.click('#loupe-bar button[data-loupe="night"]');
  assert.equal(await page.evaluate(() => window.__iso.state.loupe.mode), 'night');
  await page.click('#loupe-close');
  assert.equal(await page.getAttribute('#loupe-btn', 'aria-pressed'), 'false');

  // Peephole Duel opens with 180px circular crop
  await page.evaluate(() => window.__iso.startPeephole('daily'));
  await page.waitForSelector('#peep-bar:not([hidden])');
  const cropBox = await page.locator('#peep-crop').boundingBox();
  assert.ok(cropBox && Math.round(cropBox.width) === 180 && Math.round(cropBox.height) === 180);
  await page.click('#peep-close');

  // Snowplow Scramble loads real OSM street segments
  await page.evaluate(() => window.__iso.startSnowplow('20261231'));
  await page.waitForSelector('#plow-bar:not([hidden])');
  await page.waitForFunction(() => window.__iso.state.plow && window.__iso.state.plow.segments.length >= 12, null, { timeout: 10000 });
  await page.click('#plow-close');

  assert.deepEqual(errors, []);
  await ctx.close();
});



#!/usr/bin/env node
// Automated Robot Playtester & Visual QA for Isometric Burlington.
// Tests desktop (1280x800) and mobile (390x844) layouts, zero console/page errors,
// mobile >= 44px touch targets, footer non-clipping, #layers/#search non-overlap,
// Era overlay daytime pixels + honest parcel source, Daily Challenge, Ride-Along launcher,
// Seasons & Weather, Share link state restore, and Postcard Studio.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium, devices } from 'playwright';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SITE = path.join(ROOT, 'site');
const SHOTS_DIR = process.env.PLAYTEST_SHOTS || '/tmp/iso-playtest-shots';
fs.mkdirSync(SHOTS_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webmanifest': 'application/manifest+json',
};

function startStaticServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/api/flights') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          now: Date.now(),
          ac: [{ id: 'a1b2c3', flight: 'JBU1234', type: 'A320', lat: 44.476, lon: -73.212, altFt: 2800, gs: 175, track: 135, vr: 0, ground: false, age: 0 }],
        }));
        return;
      }
      if (urlPath === '/api/buses') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ live: false, source: 'timetable', vehicles: [] }));
        return;
      }
      const clean = path.normalize(urlPath === '/' ? '/index.html' : urlPath).replace(/^(\.\.(\/|\\|$))+/, '');
      const full = path.join(SITE, clean);
      if (!full.startsWith(SITE) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

async function setupRoutes(page) {
  await page.route('**/api.weather.gov/**', r => r.fulfill({
    contentType: 'application/geo+json',
    json: { properties: { textDescription: 'Partly Cloudy', temperature: { value: 18 }, windSpeed: { value: 12 }, windDirection: { value: 290 } } },
  }));
  await page.route('**/api.open-meteo.com/**', r => r.fulfill({
    contentType: 'application/json',
    json: { current: { snow_depth: 0 } },
  }));
  await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('https://fonts.gstatic.com/**', r => r.fulfill({ status: 200, contentType: 'font/woff2', body: '' }));
}

const { server, url: BASE_URL } = await startStaticServer();
const browser = await chromium.launch({ headless: true });

try {
  // ---------------- DESKTOP 1280x800 ----------------
  console.log('1) Desktop 1280x800 playtest...');
  const dCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await dCtx.newPage();
  const dErrors = [];
  page.on('pageerror', e => dErrors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') dErrors.push(`console.error: ${m.text()}`); });
  await setupRoutes(page);
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__iso && window.__iso.map._loaded && window.__iso.places.list.length > 0, null, { timeout: 15000 });
  if (await page.isVisible('#hint')) await page.click('#hint-ok');

  // Verify coordinate-aware Fly BTV link
  const flyHref = await page.getAttribute('#fly-btv', 'href');
  assert.match(flyHref, /^https:\/\/flyburlington\.com\/\?utm_source=isoburlington&utm_medium=header&lat=44\.\d+&lon=-73\.\d+$/, `Fly BTV href carries coords: ${flyHref}`);

  // Verify Era overlay daytime visibility (normal blend + real colored pixels on #heights)
  await page.click('#layers-btn');
  await page.check('input[name=time][value=day]');
  await page.check('#show-eras');
  await page.waitForSelector('#era-bar:not([hidden])');
  await page.waitForFunction(() => window.__iso.state.eraExact === true, null, { timeout: 10000 });
  await page.waitForTimeout(300);
  const eraInfo = await page.evaluate(() => {
    const cv = document.querySelector('#heights');
    const pane = cv.parentElement;
    const blend = getComputedStyle(pane).mixBlendMode;
    const ctx = cv.getContext('2d');
    const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let colored = 0;
    for (let i = 3; i < data.length; i += 16) if (data[i] > 40) colored++;
    return { blend, colored, src: document.querySelector('#era-source').textContent, count: document.querySelector('#era-count').textContent };
  });
  assert.equal(eraInfo.blend, 'normal', `era pane uses normal blend, not screen (got ${eraInfo.blend})`);
  assert.ok(eraInfo.colored > 200, `era overlay draws vivid daytime pixels (sampled ${eraInfo.colored})`);
  assert.equal(eraInfo.src, 'Burlington assessor parcels + estimated model for surrounding towns');
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-eras.png') });
  await page.click('#era-close');
  console.log(`   Era overlay OK: ${eraInfo.colored} sampled colored px, source="${eraInfo.src}"`);

  // Verify Seasons (Winter lights Church St) & Weather (Fog banks + Storm)
  await page.click('#layers-btn');
  await page.check('input[name=time][value=night]');
  await page.check('input[name=season][value=winter]', { force: true });
  await page.waitForTimeout(250);
  const winterState = await page.evaluate(() => ({
    hasSnow: document.body.classList.contains('has-snow'),
    holidayActive: window.__iso.moments.active().holiday,
  }));
  assert.equal(winterState.hasSnow, true, 'Winter activates snow cover');
  assert.equal(winterState.holidayActive, true, 'Winter activates Church Street holiday lights');
  await page.check('input[name=wx][value=fog]');
  await page.waitForTimeout(150);
  await page.check('input[name=wx][value=storm]');
  await page.waitForTimeout(150);
  await page.check('input[name=season][value=summer]', { force: true });
  await page.check('input[name=wx][value=clear]');
  await page.check('input[name=time][value=day]');
  console.log('   Seasons & Weather OK (Winter holiday lights, Fog, Storm)');

  // Verify Ride-Along launcher (Boat + Plane) + angle rotation
  await page.click('#ride-boat');
  await page.waitForSelector('#follow-bar:not([hidden])', { timeout: 3000 });
  const boatSub = await page.textContent('#follow-sub');
  assert.match(boatSub, /kt · hdg [NSEW]+/, `Boat follow sub shows speed and heading: ${boatSub}`);
  await page.click('#rot-right');
  await page.waitForTimeout(150);
  assert.equal(await page.isHidden('#follow-bar'), false, 'Ride-Along survives map rotation');

  await page.click('#layers-btn');
  await page.waitForFunction(() => window.__iso.planes.list.length > 0, null, { timeout: 10000 });
  await page.click('#ride-plane');
  await page.waitForSelector('#follow-bar:not([hidden])', { timeout: 3000 });
  assert.equal(await page.textContent('#follow-name'), 'JBU1234');
  assert.match(await page.textContent('#follow-sub'), /hdg SE/);
  await page.click('#follow-stop');
  console.log('   Ride-Along launcher OK (Boat + Plane + rotation)');

  // Verify Share link completeness round-trip (sc, se, w)
  await page.click('#layers-btn');
  await page.check('input[name=time][value=live]');
  await page.locator('#time-scrub').fill('1110');
  await page.locator('#time-scrub').dispatchEvent('input');
  await page.check('input[name=season][value=foliage]', { force: true });
  await page.check('input[name=wx][value=rain]');
  const shareUrl = await page.evaluate(() => location.href);
  assert.match(shareUrl, /sc=1110/, `hash carries scrub time: ${shareUrl}`);
  assert.match(shareUrl, /se=foliage/, `hash carries season: ${shareUrl}`);
  assert.match(shareUrl, /w=rain/, `hash carries weather: ${shareUrl}`);

  const p2 = await dCtx.newPage();
  await setupRoutes(p2);
  await p2.goto(shareUrl, { waitUntil: 'domcontentloaded' });
  await p2.waitForFunction(() => window.__iso && window.__iso.map._loaded, null, { timeout: 10000 });
  const restored = await p2.evaluate(() => ({ sc: window.__iso.state.scrubMin, se: window.__iso.state.seasonMode, w: window.__iso.state.weatherMode }));
  assert.deepEqual(restored, { sc: 1110, se: 'foliage', w: 'rain' }, 'Shared URL restores exact scrub time, season, and weather');
  await p2.close();
  console.log('   Share link round-trip OK');

  // Verify Daily Challenge Scavenger Hunt end-to-end
  await page.click('#places-btn');
  await page.click('#hunt-daily');
  await page.waitForSelector('#hunt-bar:not([hidden])');
  assert.equal(await page.textContent('#hunt-label'), 'Daily Challenge');
  for (let i = 0; i < 5; i++) {
    await page.click('#hunt-skip');
    await page.click('#hunt-next');
  }
  await page.waitForSelector('#hunt-done:not([hidden])');
  const statsSummary = await page.textContent('#hunt-stats-summary');
  assert.match(statsSummary, /Daily streak: 1/);
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-hunt.png') });
  await page.click('#hunt-close');
  console.log('   Daily Challenge OK (5 clues + streak persisted)');

  // Verify Postcard Studio
  await page.click('#layers-btn');
  await page.click('#studio-open');
  await page.waitForSelector('#studio:not([hidden])');
  await page.waitForFunction(() => document.querySelector('#studio-busy')?.hidden && document.querySelector('#studio-canvas').width > 300, null, { timeout: 10000 });
  assert.equal(await page.isVisible('#studio-copy-link'), true, 'Postcard Studio has Copy share link button');
  await page.screenshot({ path: path.join(SHOTS_DIR, 'desktop-studio.png') });
  await page.click('#studio-close');
  console.log('   Postcard Studio OK');

  assert.deepEqual(dErrors, [], `Desktop errors: ${dErrors.join('; ')}`);
  await dCtx.close();

  // ---------------- MOBILE 390x844 ----------------
  console.log('2) Mobile 390x844 playtest...');
  const mCtx = await browser.newContext({ ...devices['iPhone 13'] });
  const mPage = await mCtx.newPage();
  const mErrors = [];
  mPage.on('pageerror', e => mErrors.push(`pageerror: ${e.message}`));
  mPage.on('console', m => { if (m.type() === 'error') mErrors.push(`console.error: ${m.text()}`); });
  await setupRoutes(mPage);
  await mPage.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await mPage.waitForFunction(() => window.__iso && window.__iso.map._loaded && window.__iso.places.list.length > 0, null, { timeout: 15000 });
  await mPage.waitForTimeout(250);

  // Horizontal overflow check
  assert.equal(await mPage.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'No horizontal overflow at 390px');

  // Hint compactness check
  const hintBox = await mPage.locator('#hint').boundingBox();
  assert.ok(hintBox && hintBox.height <= 80, `Mobile hint is compact (${JSON.stringify(hintBox)})`);
  await mPage.screenshot({ path: path.join(SHOTS_DIR, 'mobile-home.png') });

  // Footer credit never clips off right edge at 390px
  const creditBox = await mPage.locator('.status .credit-short').boundingBox();
  assert.ok(creditBox && creditBox.x >= 0 && creditBox.x + creditBox.width <= 390.5, `Footer Imagery © Google does not clip (${JSON.stringify(creditBox)})`);

  // Every visible essential control is >= 44x44px and inside 390x844
  for (const sel of ['#compass', '#rot-left', '#rot-right', '#zoom-in', '#zoom-out', '#tools-btn']) {
    const b = await mPage.locator(sel).boundingBox();
    assert.ok(b && b.width >= 44 && b.height >= 44, `Mobile ${sel} >= 44x44px (got ${b?.width}x${b?.height})`);
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= 390 && b.y + b.height <= 844, `Mobile ${sel} inside viewport`);
  }

  // Open tools drawer and check every secondary button >= 44x44px
  await mPage.tap('#tools-btn');
  await mPage.waitForTimeout(100);
  await mPage.screenshot({ path: path.join(SHOTS_DIR, 'mobile-tools.png') });
  for (const sel of ['#share-btn', '#snap-btn', '#sound-btn', '#places-btn', '#layers-btn', '#about-btn']) {
    const b = await mPage.locator(sel).boundingBox();
    assert.ok(b && b.width >= 44 && b.height >= 44, `Mobile drawer ${sel} >= 44x44px (got ${b?.width}x${b?.height})`);
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= 390 && b.y + b.height <= 844, `Mobile drawer ${sel} inside viewport`);
  }

  // Open #layers and verify ZERO overlap with #search
  await mPage.tap('#layers-btn');
  await mPage.waitForSelector('#layers:not([hidden])');
  const searchBox = await mPage.locator('#search').boundingBox();
  const layersBox = await mPage.locator('#layers').boundingBox();
  assert.ok(layersBox.y >= searchBox.y + searchBox.height - 1, `#layers (top ${layersBox.y}) does not overlap #search (bottom ${searchBox.y + searchBox.height})`);
  await mPage.screenshot({ path: path.join(SHOTS_DIR, 'mobile-layers.png') });

  assert.deepEqual(mErrors, [], `Mobile errors: ${mErrors.join('; ')}`);
  await mCtx.close();
  console.log(`ALL PLAYTEST CHECKS PASSED! Screenshots saved to ${SHOTS_DIR}`);
} finally {
  await browser.close();
  server.close();
}

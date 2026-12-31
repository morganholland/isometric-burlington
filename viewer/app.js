import L from 'leaflet';
import { inPoly } from './inpoly.js';
import { unpackNames } from './names.js';
import grid from './grid-lite.json';
import extGrid from './ext-lite.json';
import { latLonToPx, llaToEnu, pxToEnu, enuToPx, enuToLla, GRID, GROUND_U, dampenPoint } from './geo.js';
import { skyState, seasonFor, moonState, eclipseState, auroraIntensity, issPositionAt, fetchVermontLive, minutesToOffsetMs, formatMinutes, fetchWeather, sunset } from './sky.js';
import { FrameLoop } from './loop.js';
import { PanelManager } from './panels.js';
import { buildLocalIndex, searchLocal, mergeSearchResults } from './search.js';
import { WeatherFX } from './fx.js';
import { WaterLayer, isOpenWater } from './water.js';
import { BusLayer, burlingtonClock } from './transit.js';
import { PlaneLayer } from './planes.js';
import { LabelLayer } from './labels.js';
import { CarLayer, buildGraph } from './traffic.js';
import { CloseupLayer } from './closeup.js';
import { unpackStreets } from './packed.js';
import { LightLayer, litShare } from './lights.js';
import { Soundscape } from './audio.js';
import { TOURS, resolveTour } from './tours.js';
import { eraColor, milestoneForYear, resolveBuildingYears, eraSourceLabel } from './eras.js';
import { HUNT_THEMES, pickHuntDeck, dailyDateKey, dailyHuntDeck, evaluateGuess, formatHuntScorecard, loadHuntStats, recordHuntResult } from './hunt.js';
import { correction } from './fix.js';
import { groundU, indexBuildings, hitBuilding, lookupPoint, describeBuilding, prismGeometry } from './buildings.js';
import { encodeList, decodeList, LINK_MAX, LIMITS } from './lists.js';
import {
  viewHash, readViewHash, readList, listAngle, readMoment, readScrub, readSeason, readWeather, readFollow, readHunt,
  readHistoryYear, readPeephole, readStorm, readLoupe, readGullPath,
  flyGullUrlForView, bottleDropUrl, BOTTLE_PRESETS, shareLink, snapshot, deliver,
} from './share.js';
import { captureBaseCanvas, renderFramedCanvas, exportCanvas } from './studio.js';
import { MomentLayer, groundSnow, fetchSnowDepth, FW_SITE, CHAMP_SPOTS, NIGHT_OWL_VIGNETTES, loadNightOwlStamps, stampNightOwl, nightOwlProgress } from './moments.js';
import {
  PEEPHOLE_APERTURES, PEEPHOLE_SPOTS, encodePeephole, decodePeephole,
  dailyPeepholeChallenge, peepholeTargetEnu, evaluatePeepholeGuess, renderPeepholeCrop, formatPeepholeScorecard,
} from './peephole.js';
import {
  stormDateKey, dailyStormSeed, createSnowplowState, plowSweep, stepSnowplow, drawSnowplowOverlay, formatSnowplowScorecard,
} from './snowplow.js';
import { NEWSPAPER_PINS, drawHistoryOverlay, historySummary } from './history.js';
import { drawSunShadows, drawBrassLoupe } from './loupe.js';
import { initTracking, track } from './track.js';
import { afterTiles, afterNames } from './later.js';
import { again, retryTiles } from './retry.js';
import { townsOnMap, sideFor, nearestTown, searchBox, townLabel } from './towns.js';

initTracking(undefined, afterNames);
// neither wait is open-ended: 8 seconds for the first tiles, then 8 more for the names, whatever goes wrong
setTimeout(afterTiles.open, 8000);
afterTiles.then(() => setTimeout(afterNames.open, 8000));

// Offline-ready Service Worker on HTTPS production origins only (keeps local HTTP tests deterministic)
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => {}); });
}

const TILE_BASE = (window.ISO_CONFIG && window.ISO_CONFIG.tileBase) || '';
const $ = s => document.querySelector(s);

const state = {
  angle: 0, manifest: null, layer: null, detail: null, outline: null,
  timeMode: 'live', seasonMode: 'auto', weatherMode: 'live', weather: null,
  vtLive: null, iss: null,
  marker: null, snowDepth: null, moment: null,
  scrubMin: null, timelapse: false,
  follow: null,         // { kind: 'bus' | 'plane' | 'boat', id, trip, si, color, name }
  tour: null,           // { tour, index }
  showHeights: false,
  showShadows: false,
  showEras: false, eraYear: 2026, eraPlaying: false, eraYears: null, eraExact: false,
  history: { on: false, year: 1929, markers: [] },
  loupe: { on: false, mode: 'winter', x: 0, y: 0, r: 108 },
  peep: null,
  plow: null, plowDrag: true, plowDateKey: null,
  gullPath: null,
  hunt: null,           // { deck, index, score, attempts, usedHint, resolved, results, marker }
};

const loop = new FrameLoop();
const panels = new PanelManager();
const audio = new Soundscape();

// ---------- map ----------
const toLL = (x, y) => L.latLng(-y, x);
const toPx = ll => [ll.lng, -ll.lat];

const map = L.map('map', {
  crs: L.CRS.Simple, minZoom: -6.5, maxZoom: 3, zoomSnap: 0.25, zoomDelta: 0.5,
  wheelPxPerZoomLevel: 90, zoomControl: false, attributionControl: false, inertia: true,
  maxBoundsViscosity: 0.8,
});

// the paper grain, golden wash and night tint sit over the drawing, era/height fills in normal blend above them,
// night lights in screen blend above that, names above those, and place pins (Leaflet's marker pane, 600) on top
map.createPane('detail').style.zIndex = 235; // high-zoom crisp vector street details directly over tiles, under snow/tint/cars/names
map.createPane('shadows').style.zIndex = 238; // real solar building cast shadows
map.createPane('snow').style.zIndex = 240;   // snow lying on the ground: lightens the drawing, under the night tint
map.createPane('tint').style.zIndex = 250;
map.createPane('eras').style.zIndex = 280;   // building era and height fills: normal blend so colors stay vivid by day and night
map.createPane('glow').style.zIndex = 300;   // what is lit at night: over the tint, under the names
map.createPane('ink').style.zIndex = 450;
map.getPane('detail').append($('#closeup'));
map.getPane('shadows').append($('#shadows'));
map.getPane('snow').append($('#snowcover'));
map.getPane('tint').append($('#paper'), $('#golden'), $('#night'));
map.getPane('eras').append($('#heights'));
map.getPane('glow').append($('#lights'));
map.getPane('ink').append($('#labels'));
// Leaflet moves its panes while dragging; keep the tint fixed to the screen
function pinTint() {
  const p = map.containerPointToLayerPoint([0, 0]);
  map.getPane('tint').style.transform = map.getPane('snow').style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
}
map.on('move zoomend viewreset resize', pinTint);

// New ground drawn beside the map (Shelburne and beyond) is its own set of tiles laid over the map's
function extFor(a) {
  const m = state.manifest || {};
  const preview = new URLSearchParams(location.search).has('ext');
  const live = (m.ext && m.ext[a]) || [], checking = (preview && m.ext_preview && m.ext_preview[a]) || [];
  return [...live.filter(e => !checking.some(c => c.area === e.area)), ...checking];
}
function mapBounds(a) {
  const g = grid.angles[a];
  return L.latLngBounds(toLL(g.x0, g.y1), toLL(g.x1, g.y0));
}
function angleBounds(a) {
  const g = grid.angles[a];
  let [x0, y0, x1, y1] = [g.x0, g.y0, g.x1, g.y1];
  for (const { bounds: b } of extFor(a)) [x0, y0, x1, y1] = [Math.min(x0, b[0]), Math.min(y0, b[1]), Math.max(x1, b[2]), Math.max(y1, b[3])];
  return L.latLngBounds(toLL(x0, y1), toLL(x1, y0));
}
const pxBounds = ([x0, y0, x1, y1]) => L.latLngBounds(toLL(x0, y1), toLL(x1, y0));
const BLOCK = grid.block;
function hasBlock(a, bx, by) {
  const g = grid.angles[a];
  if (!g.blocks || bx < g.x0 || bx >= g.x1 || by < g.y0 || by >= g.y1) return false;
  const cols = (g.x1 - g.x0) / BLOCK;
  return g.blocks[((by - g.y0) / BLOCK) * cols + (bx - g.x0) / BLOCK] === '1';
}
function hasMainTile(a, c) {
  const g = grid.angles[a];
  if (!g.blocks) return true;
  const span = 512 * (2 ** (-c.z));
  const px0 = c.x * span, py0 = c.y * span, px1 = px0 + span, py1 = py0 + span;
  const cols = (g.x1 - g.x0) / BLOCK, rows = (g.y1 - g.y0) / BLOCK;
  const c0 = Math.max(0, Math.floor((px0 - g.x0) / BLOCK)), c1 = Math.min(cols - 1, Math.floor((px1 - 1 - g.x0) / BLOCK));
  const r0 = Math.max(0, Math.floor((py0 - g.y0) / BLOCK)), r1 = Math.min(rows - 1, Math.floor((py1 - 1 - g.y0) / BLOCK));
  for (let r = r0; r <= r1; r++) for (let col = c0; col <= c1; col++) {
    if (g.blocks[r * cols + col] === '1') return true;
  }
  return false;
}
// Open-water Lake Champlain blocks missed between the mainland's and Juniper Island's 900 m shore buffers:
// every bordering tile is uniform style water rgb(4, 73, 123), so an underlay in tilePane fills the bay
// seamlessly at every zoom level (and picks up the same night/snow filters and snapshot pass).
const LAKE_TILE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR42mNk8axmYGBgYmBgYGBgAAAJEwDMtltvPQAAAABJRU5ErkJggg==';
const LAKE_GAPS = [
  [[0, 8192], [-4096, 12288], [0, 12288]],
  [[12288, -4096]],
  [[-4096, -8192], [-4096, -12288], [-4096, -16384], [0, -16384]],
  [[-16384, 0]],
];
function lakeFillFor(a) {
  const pad = 64;   // overlap slightly under adjacent opaque water tiles to avoid fractional-zoom hairlines
  return (LAKE_GAPS[a] || []).map(([bx, by]) => L.imageOverlay(LAKE_TILE, pxBounds([
    bx - (hasBlock(a, bx - BLOCK, by) ? pad : 0),
    by - (hasBlock(a, bx, by - BLOCK) ? pad : 0),
    bx + BLOCK + (hasBlock(a, bx + BLOCK, by) ? pad : 0),
    by + BLOCK + (hasBlock(a, bx, by + BLOCK) ? pad : 0),
  ]), { pane: 'tilePane', zIndex: 0, interactive: false, className: 'iso-lake-fill' }));
}
function tilesFor(a, kind, bounds, more) {
  const Layer = L.TileLayer.extend({
    getTileUrl(c) { return `${TILE_BASE}/${kind}/a${a}/${c.z}/${c.x}/${c.y}.webp`; },
    _isValidTile(c) {
      if (!L.TileLayer.prototype._isValidTile.call(this, c)) return false;
      return !this.options.hasTile || this.options.hasTile(c);
    },
  });
  const m = state.manifest;
  return retryTiles(new Layer('', {
    tileSize: 512, minZoom: -7, maxZoom: 3, minNativeZoom: m.minZoom, maxNativeZoom: m.maxZoom,
    bounds, noWrap: true, zIndex: 1, errorTileUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', keepBuffer: 3, updateWhenZooming: false, className: 'iso-tiles', ...more,
  }));
}

function detailFor(a) {
  const m = state.manifest || {};
  const preview = new URLSearchParams(location.search).has('x2');
  return (preview && m.x2_preview && m.x2_preview[a]) || (m.x2 && m.x2[a]) || null;
}
const detailLayerFor = (a, d) => tilesFor(a, d.kind, pxBounds(d.bounds), {
  minZoom: 0.5, minNativeZoom: d.zoom, maxNativeZoom: d.zoom, zIndex: 2, keepBuffer: 2, className: 'iso-tiles iso-detail',
});

function showAngle(a, centerPx, zoom) {
  state.angle = a;
  if (state.layer) { map.removeLayer(state.layer); state.layer = null; }
  if (state.detail) { map.removeLayer(state.detail); state.detail = null; }
  for (const l of state.lake || []) map.removeLayer(l);
  state.lake = [];
  for (const l of state.ext || []) map.removeLayer(l);
  state.ext = [];
  if (state.outline) { map.removeLayer(state.outline); state.outline = null; }
  map.setMaxBounds(angleBounds(a).pad(0.6));
  if (centerPx) map.setView(toLL(...centerPx), zoom ?? map.getZoom(), { animate: false });
  const ready = state.manifest && state.manifest.angles && state.manifest.angles[a];
  if (ready) {
    state.lake = lakeFillFor(a).map(l => l.addTo(map));
    state.layer = tilesFor(a, state.manifest.angles[a], mapBounds(a), { hasTile: c => hasMainTile(a, c) }).addTo(map);
    state.layer.once('load', afterTiles.open);
    const d = detailFor(a);
    if (d) state.detail = detailLayerFor(a, d).addTo(map);
    state.ext = extFor(a).map(e => tilesFor(a, e.kind, pxBounds(e.bounds), { className: 'iso-tiles iso-ext' }).addTo(map));
  } else {
    afterTiles.open();
    state.outline = L.polygon(grid.angles[a].region.map(([x, y]) => toLL(x, y)), {
      color: '#e7c48b', weight: 1.5, fillColor: '#e7c48b', fillOpacity: 0.08, interactive: false,
    }).addTo(map);
  }
  $('#compass').style.setProperty('--north', `${-GRID.headings[a]}deg`);
  $('#compass').setAttribute('aria-label', `North is ${['to the left', 'down', 'to the right', 'up'][a]}`);
  if (state.marker) placeMarker(state.marker.lat, state.marker.lon, state.marker.label);
  applySky();
  labels.draw();
  closeup.draw();
  cars.aim();
  drawHeights();
  drawShadows();
  if (places.list.length) drawPlaces();
  drawVisitorPins();
  drawNewspaperPins();
  drawBuildingOutline();
  if (state.follow) state.follow.snapNext = true;
  saveHash();
  updateFlyBtvLink();
  nameTown();
  loop.wake();
}

function rotateTo(a, trackEvent = true, dirLabel = 'right') {
  const [x, y] = toPx(map.getCenter());
  const u = towns.groundAt(state.angle, x, y);      // a far town's ground is well off the shared height
  const [e, n] = pxToEnu(state.angle, x, y, u);
  const next = ((a % 4) + 4) % 4;
  if (trackEvent) track('map_rotated', { angle: next, direction: dirLabel });
  const [nx, ny] = enuToPx(next, e, n, u);
  const was = drawnAt(state.angle, x, y);
  document.body.classList.add('turning');
  setTimeout(() => document.body.classList.remove('turning'), 320);
  showAngle(next, [nx, ny]);
  if (was && !drawnAt(next, nx, ny)) toast('This part is not drawn from this side yet');
}
function rotate(dir) {
  rotateTo(state.angle + dir, true, dir < 0 ? 'left' : 'right');
}
function drawnAt(a, x, y) {
  return inRegion(a, x, y) || extFor(a).some(({ bounds: b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]);
}

// ---------- hash (shareable view) & Lake Effect coordinate bridge ----------
function followHashValue() {
  if (!state.follow) return null;
  if (state.follow.kind === 'bus' && state.follow.isTrain) return 'train';
  return state.follow.kind;
}
function saveHash() {
  if (!map._loaded) return;
  const [x, y] = toPx(map.getCenter());
  history.replaceState(null, '', viewHash({
    angle: state.angle, x, y, zoom: map.getZoom(),
    time: state.timeMode, moment: state.moment, list: vlist.code,
    scrub: state.scrubMin, season: state.seasonMode, weather: state.weatherMode,
    follow: followHashValue(),
    year: state.history.on ? state.history.year : null,
    loupe: state.loupe.on ? state.loupe.mode : null,
  }));
}
function currentPortalExtra() {
  const extra = {};
  if (state.timeMode !== 'live') extra.time = state.timeMode;
  else if (state.scrubMin != null) {
    const hh = String(Math.floor(state.scrubMin / 60)).padStart(2, '0');
    const mm = String(Math.round(state.scrubMin % 60)).padStart(2, '0');
    extra.time = `${hh}:${mm}`;
  }
  if (state.weatherMode !== 'live' && state.weatherMode !== 'clear') extra.mood = state.weatherMode;
  if (state.seasonMode !== 'auto') extra.season = state.seasonMode;
  if (state.moment) extra.moment = state.moment;
  return Object.keys(extra).length ? extra : null;
}
function updateFlyBtvLink() {
  const link = $('#fly-btv');
  if (!link || !map._loaded) return;
  const [x, y] = toPx(map.getCenter());
  const u = towns.groundAt(state.angle, x, y);
  link.href = flyGullUrlForView(state.angle, x, y, u, null, currentPortalExtra());
}
map.on('moveend', () => { if (!state.follow) { saveHash(); updateFlyBtvLink(); } });
for (const ev of ['pointerdown', 'focus', 'click', 'auxclick']) {
  $('#fly-btv')?.addEventListener(ev, e => {
    updateFlyBtvLink();
    if (ev === 'click' || (ev === 'auxclick' && e.button === 1)) track('fly_gull_clicked', { angle: state.angle });
  });
}
// the paper grain shows more the further past the drawing's own resolution (zoom 0) you go
const setPaper = () => document.documentElement.style.setProperty('--paper', Math.min(1, Math.max(0, (map.getZoom() + 0.5) / 2.5)).toFixed(2));
map.on('zoomend', setPaper);

// ---------- hybrid local-first + Nominatim search ----------
let localSearchIndex = [];
let searchCtl, debounce, searchSeq = 0;
function rebuildSearchIndex() {
  const offered = places.list.filter(p => p.offered !== false);
  localSearchIndex = buildLocalIndex(offered, labels.data);
}
const drawnPlace = (lat, lon) => [GROUND_U, towns.groundNear(lat, lon)].some(u => [0, 1, 2, 3].some(a => onMap(a, ...latLonToPx(a, lat, lon, u))));
const localFilter = item => [0, 1, 2, 3].some(a => onMap(a, ...latLonToPx(a, item.lat, item.lon, GROUND_U)));

async function searchRemote(q) {
  searchCtl?.abort(); searchCtl = new AbortController();
  const url = new URL('https://nominatim.openstreetmap.org/search');
  const viewbox = searchBox(towns.list());
  url.search = new URLSearchParams({ q, format: 'jsonv2', limit: '12', viewbox, bounded: '1', addressdetails: '0' });
  const r = await fetch(url, { signal: searchCtl.signal, headers: { 'Accept-Language': 'en' } });
  // the box round every town holds a lot of country with no drawing: keep only what is on the map
  return r.ok ? (await r.json()).filter(h => drawnPlace(+h.lat, +h.lon)) : [];
}

function renderResults(list, allowEmpty = true) {
  const ul = $('#results'); ul.innerHTML = '';
  if (!list.length) {
    if (!allowEmpty) { ul.hidden = true; return; }
    ul.hidden = false;
    ul.innerHTML = '<li class="empty">Nothing found in the area this map covers.</li>';
    return;
  }
  for (const r of list) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `<div class="res-row"><b></b>${r.kind === 'place' ? '<em class="res-tag">★</em>' : ''}</div><span></span>`;
    b.querySelector('b').textContent = r.name;
    b.querySelector('span').textContent = r.sub || '';
    b.addEventListener('click', () => {
      track('place_searched', { via: 'list', found: true });
      ul.hidden = true; $('#q').blur();
      goTo(r.lat, r.lon, r.name);
    });
    li.appendChild(b); ul.appendChild(li);
  }
  ul.hidden = false;
}

$('#q').addEventListener('input', e => {
  clearTimeout(debounce);
  searchCtl?.abort();
  const q = e.target.value.trim();
  const seq = ++searchSeq;
  if (q.length < 2) { $('#results').hidden = true; return; }
  const local = searchLocal(localSearchIndex, q, 6, localFilter);
  if (local.length) renderResults(local, false);
  if (q.length < 3) { if (!local.length) $('#results').hidden = true; return; }
  debounce = setTimeout(() => {
    searchRemote(q).then(remote => {
      if (seq !== searchSeq) return;
      renderResults(mergeSearchResults(local, remote, 6), true);
    }).catch(() => {
      if (seq === searchSeq && local.length) renderResults(local, false);
    });
  }, 350);
});

$('#search').addEventListener('submit', e => {
  e.preventDefault();
  clearTimeout(debounce);
  searchCtl?.abort();
  const seq = ++searchSeq;
  const q = $('#q').value.trim();
  if (!q) return;
  const local = searchLocal(localSearchIndex, q, 6, localFilter);
  if (local.length) {
    track('place_searched', { via: 'enter', found: true });
    $('#results').hidden = true; $('#results').innerHTML = '';
    goTo(local[0].lat, local[0].lon, local[0].name);
    return;
  }
  searchRemote(q).then(l => {
    if (seq !== searchSeq) return;
    track('place_searched', { via: 'enter', found: !!l[0] });
    if (!l[0]) return renderResults([], true);
    $('#results').hidden = true; $('#results').innerHTML = '';
    goTo(+l[0].lat, +l[0].lon, l[0].display_name.split(', ')[0]);
  }).catch(() => {});
});
document.addEventListener('click', e => { if (!e.target.closest('#search')) $('#results').hidden = true; });

function placeMarker(lat, lon, label) {
  if (state.marker?.layer) map.removeLayer(state.marker.layer);
  const [x, y] = latLonToPx(state.angle, lat, lon, towns.groundNear(lat, lon));
  const icon = L.divIcon({ className: 'pin', html: `<span class="pin-dot"></span><span class="pin-label"></span>`, iconSize: [0, 0] });
  const layer = L.marker(toLL(x, y), { icon, interactive: false }).addTo(map);
  layer.getElement().querySelector('.pin-label').textContent = label;
  state.marker = { lat, lon, label, layer };
  return [x, y];
}
function goTo(lat, lon, label) {
  stopFollow();
  const p = placeMarker(lat, lon, label);
  map.flyTo(toLL(...p), Math.max(map.getZoom(), -1), { duration: 1.1 });
}

// ---------- hand-picked places & guided tours ----------
const places = { list: [], markers: [], open: null, opener: null };
const esc = t => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function drawPlaces() {
  const focused = document.activeElement?.closest?.('.place-pin')?.dataset.i;
  for (const m of places.markers) map.removeLayer(m);
  places.markers = [];
  if ($('#show-places').checked) places.list.forEach((p, i) => {
    const [x, y] = latLonToPx(state.angle, p.lat, p.lon, p.h);
    if (!onMap(state.angle, x, y)) return;
    const icon = L.divIcon({ className: 'place', iconSize: [0, 0],
      html: `<button type="button" class="place-pin" data-i="${i}" aria-label="${esc(p.name)}: read the note"><span class="place-mark"></span><span class="place-name">${esc(p.name)}</span></button>` });
    const m = L.marker(toLL(x, y), { icon, keyboard: false, zIndexOffset: 500 }).addTo(map);
    m.on('click', () => openPlace(i, 'pin', m.getElement()?.querySelector('button')));
    m.placeIndex = i;
    places.markers.push(m);
  });
  zoomBand();
  if (focused != null) document.querySelector(`.place-pin[data-i="${focused}"]`)?.focus();
  labels.draw();
}
function openPlace(i, via, opener) {
  panels.closeOthers('place');
  const p = places.list[i];
  places.open = i;
  places.opener = opener || null;
  $('#place h2').textContent = p.name;
  $('#place p').textContent = p.note;
  $('#place').hidden = false;
  $('#place-close').focus();
  track('place_opened', { place: p.name, via });
}
function closePlace(restoreFocus = false) {
  if ($('#place').hidden) return;
  const i = places.open;
  $('#place').hidden = true; places.open = null;
  if (restoreFocus) {
    const back = places.opener?.isConnected ? places.opener : document.querySelector(`.place-pin[data-i="${i}"]`) || $('#places-btn');
    back.focus();
  }
}
function closePlacesList(restoreFocus = false) {
  $('#places-list').hidden = true; $('#places-btn').setAttribute('aria-expanded', 'false');
  if (restoreFocus) $('#places-btn').focus();
}
function closeLayers(restoreFocus = false) {
  $('#layers').hidden = true; $('#layers-btn').setAttribute('aria-expanded', 'false');
  if (restoreFocus) $('#layers-btn').focus();
}
function flyToPlace(i) {
  stopFollow();
  const p = places.list[i];
  let a = state.angle;
  let [x, y] = latLonToPx(a, p.lat, p.lon, p.h);
  if (!onMap(a, x, y)) {
    const alt = [0, 1, 2, 3].find(ang => onMap(ang, ...latLonToPx(ang, p.lat, p.lon, p.h)));
    if (alt !== undefined) {
      a = alt;
      [x, y] = latLonToPx(a, p.lat, p.lon, p.h);
      showAngle(a, [x, y], Math.max(map.getZoom(), -1));
      openPlace(i, 'list', null);
      return;
    }
  }
  map.flyTo(toLL(x, y), Math.max(map.getZoom(), -0.5), { duration: 1.1 });
  openPlace(i, 'list', null);
}
function zoomBand() {
  const z = map.getZoom();
  $('#map').classList.toggle('places-far', z < -3.75);
  $('#map').classList.toggle('places-named', z >= -1.25);
}
map.on('zoomend', zoomBand);

// Screen boxes reserved for pins AND floating UI chrome so street labels never clip under cards/footer
function reservedBoxes() {
  const boxes = [];
  if (!$('#map').classList.contains('places-far')) {
    const named = $('#map').classList.contains('places-named');
    for (const m of places.markers) {
      const c = map.latLngToContainerPoint(m.getLatLng());
      const w = named ? 30 + places.list[m.placeIndex].name.length * 7.4 : 20;
      boxes.push({ x0: c.x - 11, x1: c.x - 11 + w, y0: c.y - 12, y1: c.y + 12 });
    }
  }
  for (const sel of ['.brand', '#search', '.controls', '.status']) {
    const el = $(sel);
    if (!el || el.hidden) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) boxes.push({ x0: r.left - 4, x1: r.right + 4, y0: r.top - 4, y1: r.bottom + 4 });
  }
  return boxes;
}

function offerPlaces() {
  document.querySelectorAll('#places-list ul li').forEach((li, i) => {
    const p = places.list[i];
    p.offered = [0, 1, 2, 3].some(a => onMap(a, ...latLonToPx(a, p.lat, p.lon, p.h)));
    li.hidden = !p.offered;
  });
  rebuildSearchIndex();
}

function renderTourPicks() {
  const host = $('#tours-picks');
  if (!host) return;
  host.textContent = '';
  for (const raw of TOURS) {
    const t = resolveTour(raw, places.list);
    if (!t.stops.length) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `<b></b><span></span>`;
    b.querySelector('b').textContent = `${t.title} (${t.stops.length})`;
    b.querySelector('span').textContent = t.blurb;
    b.addEventListener('click', () => startTour(t));
    host.appendChild(b);
  }
}

function startTour(tour) {
  stopFollow();
  panels.closeOthers('tour');
  state.tour = { tour, index: 0 };
  $('#hint').hidden = true;
  showTourStop(0);
}
function showTourStop(idx) {
  if (!state.tour) return;
  const { tour } = state.tour;
  const n = tour.stops.length;
  const i = ((idx % n) + n) % n;
  state.tour.index = i;
  const stop = tour.stops[i];
  $('#tour-label').textContent = tour.title;
  $('#tour-count').textContent = `${i + 1} / ${n}`;
  $('#tour-stop-title').textContent = stop.name;
  $('#tour-stop-note').textContent = stop.note;
  $('#tour-bar').hidden = false;
  const [x, y] = latLonToPx(stop.angle, stop.lat, stop.lon, stop.h);
  if (stop.angle !== state.angle) {
    showAngle(stop.angle, [x, y], stop.zoom);
  } else {
    map.flyTo(toLL(x, y), stop.zoom, { duration: 1.0 });
  }
  if (!$('#show-places').checked) placeMarker(stop.lat, stop.lon, stop.name);
}
function closeTour(restoreFocus = false) {
  if (!state.tour && $('#tour-bar').hidden) return;
  state.tour = null;
  $('#tour-bar').hidden = true;
  if (restoreFocus) $('#places-btn').focus();
}
$('#tour-prev').addEventListener('click', () => state.tour && showTourStop(state.tour.index - 1));
$('#tour-next').addEventListener('click', () => state.tour && showTourStop(state.tour.index + 1));
$('#tour-close').addEventListener('click', () => closeTour(true));

function setupPlaces(d) {
  places.list = d.places.map(([name, note, lat, lon, h]) => ({ name, note, lat, lon, h }));
  const ul = $('#places-list ul');
  ul.textContent = '';
  places.list.forEach((p, i) => {
    const li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button'; b.textContent = p.name; b.addEventListener('click', () => flyToPlace(i));
    li.appendChild(b); ul.appendChild(li);
  });
  $('#places-btn').hidden = false;
  offerPlaces();
  renderTourPicks();
  drawPlaces();
}
$('#place-close').addEventListener('click', () => closePlace(true));
$('#map').addEventListener('keydown', e => {
  const b = e.target.closest?.('.place-pin');
  if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); openPlace(+b.dataset.i, 'pin', b); }
});
$('#show-places').addEventListener('change', drawPlaces);
$('#places-btn').addEventListener('click', () => {
  const opening = $('#places-list').hidden;
  if (opening) panels.closeOthers('placesList');
  $('#places-list').hidden = !opening;
  $('#places-btn').setAttribute('aria-expanded', String(opening));
  if (opening) $('#places-list ul button, #tours-picks button')?.focus();
});

// ---------- visitors' lists ----------
const vlist = { code: null, list: null, markers: [], on: -1 };
function showVisitorList(code, fit) {
  const l = decodeList(code);
  if (!l) return false;
  vlist.code = code; vlist.list = l; vlist.on = -1;
  $('#vlist-title').textContent = l.title || 'A list';
  $('#vlist .vlist-by').textContent = l.by ? `by ${l.by}` : '';
  $('#vlist .vlist-by').hidden = !l.by;
  const ol = $('#vlist ol'); ol.textContent = '';
  l.items.forEach((it, i) => {
    const li = document.createElement('li'), b = document.createElement('button'), num = document.createElement('span'), name = document.createElement('span');
    b.type = 'button'; b.setAttribute('aria-expanded', 'false');
    num.className = 'vnum'; num.textContent = i + 1; name.className = 'vname'; name.textContent = it.name;
    b.append(num, name); b.addEventListener('click', () => pickVisitorItem(i, true));
    li.appendChild(b);
    if (it.note) { const p = document.createElement('p'); p.className = 'vnote'; p.textContent = it.note; p.hidden = true; li.appendChild(p); }
    ol.appendChild(li);
  });
  $('#vlist').hidden = false;
  $('#hint').hidden = true;
  drawVisitorPins();
  if (fit) {
    const pts = l.items.map(it => toLL(...latLonToPx(state.angle, it.lat, it.lon, GROUND_U)));
    if (pts.length === 1) map.setView(pts[0], -0.5, { animate: false });
    else {
      const r = $('#vlist').getBoundingClientRect(), sheet = matchMedia('(max-width: 640px)').matches;
      const pad = sheet ? { paddingTopLeft: [40, 150], paddingBottomRight: [80, innerHeight - r.top + 30] }
        : { paddingTopLeft: [r.right + 40, 90], paddingBottomRight: [70, 90] };
      map.fitBounds(L.latLngBounds(pts), { ...pad, maxZoom: -0.5, animate: false });
    }
  }
  saveHash();
  return true;
}
function drawVisitorPins() {
  const focused = document.activeElement?.closest?.('.vpin')?.dataset.i;
  for (const m of vlist.markers) map.removeLayer(m);
  vlist.markers = [];
  if (!vlist.list) return;
  vlist.list.items.forEach((it, i) => {
    const [x, y] = latLonToPx(state.angle, it.lat, it.lon, GROUND_U);
    const icon = L.divIcon({ className: 'vpin-wrap', iconSize: [0, 0], html: `<button type="button" class="vpin${i === vlist.on ? ' on' : ''}" data-i="${i}"${i === vlist.on ? ' aria-current="true"' : ''} aria-label="${i + 1}: ${esc(it.name)}">${i + 1}</button>` });
    const m = L.marker(toLL(x, y), { icon, keyboard: false, zIndexOffset: 600 }).addTo(map);
    m.on('click', () => pickVisitorItem(i, false));
    vlist.markers.push(m);
  });
  if (focused != null) document.querySelector(`.vpin[data-i="${focused}"]`)?.focus();
}
function pickVisitorItem(i, fly) {
  vlist.on = i;
  document.querySelectorAll('#vlist li').forEach((li, j) => {
    li.querySelector('button').setAttribute('aria-expanded', String(j === i));
    const n = li.querySelector('.vnote'); if (n) n.hidden = j !== i;
  });
  vlist.markers.forEach((m, j) => {
    const b = m.getElement()?.querySelector('.vpin');
    if (!b) return;
    b.classList.toggle('on', j === i);
    if (j === i) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
  const it = vlist.list.items[i];
  if (fly) map.flyTo(toLL(...latLonToPx(state.angle, it.lat, it.lon, GROUND_U)), Math.max(map.getZoom(), -0.5), { duration: 1.1 });
  else $('#vlist ol').children[i]?.scrollIntoView({ block: 'nearest' });
}
function closeVisitorList() {
  vlist.code = vlist.list = null; vlist.on = -1;
  for (const m of vlist.markers) map.removeLayer(m);
  vlist.markers = [];
  $('#vlist').hidden = true;
  saveHash();
  $('#places-btn').focus();
}
$('#vlist-close').addEventListener('click', closeVisitorList);

// the list maker
const mk = { items: [] };
function showMaker(open, restoreFocus = false) {
  if (!open) {
    $('#mklist').hidden = true;
    if ($('#fix').hidden) $('#fix-aim').hidden = true;
    if (vlist.list) $('#vlist').hidden = false;
    if (restoreFocus) $('#places-btn').focus();
    return;
  }
  panels.closeOthers('mklist');
  $('#vlist').hidden = true;
  $('#hint').hidden = true;
  $('#mklist').hidden = $('#fix-aim').hidden = false;
  suggestSpotName();
  (matchMedia('(pointer: coarse)').matches ? $('#mk-heading') : $('#mk-title')).focus();
  track('list_maker_opened');
}
function suggestSpotName() {
  if ($('#mklist').hidden || $('#mk-spot').value.trim()) return;
  const c = map.latLngToContainerPoint(map.getCenter());
  const near = (lat, lon) => { const p = map.latLngToContainerPoint(toLL(...latLonToPx(state.angle, lat, lon, GROUND_U))); return Math.hypot(p.x - c.x, p.y - c.y) < 40; };
  const hit = (state.marker && near(state.marker.lat, state.marker.lon) && state.marker.label) || places.list.find(p => p.offered && near(p.lat, p.lon))?.name;
  if (hit) $('#mk-spot').value = hit;
}
map.on('moveend', suggestSpotName);
function drawMaker() {
  const ol = $('#mk-items'); ol.textContent = '';
  mk.items.forEach((it, i) => {
    const li = document.createElement('li'), row = document.createElement('div'), name = document.createElement('span'), rm = document.createElement('button'), note = document.createElement('textarea');
    row.className = 'mk-row'; name.className = 'mk-name'; name.textContent = it.name;
    rm.type = 'button'; rm.className = 'mk-remove'; rm.textContent = 'Remove'; rm.setAttribute('aria-label', `Remove ${it.name}`);
    rm.addEventListener('click', () => { mk.items.splice(i, 1); drawMaker(); $('#mk-spot').focus(); });
    note.maxLength = LIMITS.note; note.placeholder = 'A note (optional)'; note.value = it.note; note.setAttribute('aria-label', `Note for ${it.name}`);
    note.addEventListener('input', () => { it.note = note.value; resetLink(); });
    row.append(name, rm); li.append(row, note); ol.appendChild(li);
  });
  $('#mk-add').disabled = mk.items.length >= LIMITS.items;
  resetLink();
}
function resetLink() { $('#mk-link').disabled = !mk.items.length; $('#mk-url').hidden = true; }
$('#mk-open').addEventListener('click', () => showMaker(true));
$('#mk-close').addEventListener('click', () => showMaker(false, true));
$('#mk-title').addEventListener('input', resetLink);
$('#mk-by').addEventListener('input', resetLink);
$('#mk-add-form').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('#mk-spot').value.trim();
  if (!name || mk.items.length >= LIMITS.items) { $('#mk-spot').focus(); return; }
  const [x, y] = toPx(map.getCenter());
  const [lat, lon] = enuToLla(...pxToEnu(state.angle, x, y, GROUND_U));
  mk.items.push({ name, note: '', lat, lon });
  $('#mk-spot').value = '';
  drawMaker();
  $('#mk-spot').focus();
});
$('#mk-link').addEventListener('click', async () => {
  const code = encodeList({ title: $('#mk-title').value, by: $('#mk-by').value, items: mk.items });
  if (code.length > LINK_MAX) { toast('This list is too long for a link: shorten some notes'); return; }
  const url = location.origin + location.pathname + `#a=${state.angle}&l=${code}`;
  const u = $('#mk-url'); u.value = url; u.hidden = false; u.select();
  track('list_shared', { items: decodeList(code)?.items.length || 0 });
  const how = await shareLink(url);
  toast(how === 'copied' ? 'Link copied: anyone with it sees your list' : how === 'shared' ? 'Shared' : 'Copy the link from the box');
});

// ---------- jump to a town ----------
// The header names the town under the middle of the screen; pressing it lists every town with drawing.
const TOWN_ZOOM = -3;      // a town's middle with its streets around it
const townEnu = t => llaToEnu(t.lat, t.lon, t.h);
const towns = {
  // worked out once per manifest: following a bus moves the map every frame
  list() {
    if (towns.of !== state.manifest) { towns.of = state.manifest; towns.all = townsOnMap(a => extFor(a).map(e => e.area)); }
    return towns.all;
  },
  of: undefined, all: null,
  // The ground to use at a spot: the town's own when it is a town beside or beyond the map, else the map's.
  // groundAt: metres above the map's flat plane, for turning a map pixel into a place.
  // groundNear: metres above the ellipsoid, for turning a latitude and longitude into a map pixel.
  groundAt(a, x, y) { const t = towns.at(a, x, y); return t.areas ? townEnu(t)[2] : GROUND_U; },
  groundNear(lat, lon) { const [e, n] = llaToEnu(lat, lon, 0); const t = nearestTown(towns.list(), e, n, townEnu); return t.areas ? t.h : GROUND_U; },
  // the town whose ground this spot is on, else the nearest one
  at(a, x, y) {
    const all = towns.list();
    if (inRegion(a, x, y)) return all[0];
    const piece = extFor(a).find(({ area, bounds: b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && extGrid[area] && inPoly(extGrid[area][a], x, y));
    const own = piece && all.find(t => t.areas && t.areas.includes(piece.area));
    if (own) return own;
    const [e, n] = pxToEnu(a, x, y, GROUND_U);
    return nearestTown(all, e, n, townEnu);
  },
  here: null,
};
function nameTown() {
  if (!map._loaded) return;
  const all = towns.list();
  towns.here = towns.at(state.angle, ...toPx(map.getCenter()));
  const b = $('#town-btn'), label = townLabel(towns.here, all.length);
  if (b.textContent !== label) b.textContent = label;
  if (b.disabled !== all.length < 2) b.disabled = all.length < 2;
  if (b.disabled) closeTowns();
}
function closeTowns(restoreFocus = false) {
  if ($('#town-list').hidden) return;
  $('#town-list').hidden = true;
  $('#town-btn').setAttribute('aria-expanded', 'false');
  if (restoreFocus) $('#town-btn').focus();
}
function openTowns() {
  panels.closeOthers('towns');
  $('#results').hidden = true;
  const ul = $('#town-list');
  ul.innerHTML = '';
  for (const t of towns.list()) {
    const li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button'; b.textContent = t.name;
    if (towns.here && t.name === towns.here.name) b.setAttribute('aria-current', 'true');
    b.addEventListener('click', () => { closeTowns(true); jumpToTown(t); });
    li.appendChild(b); ul.appendChild(li);
  }
  ul.style.top = `${$('.brand').getBoundingClientRect().bottom + 6}px`;
  ul.hidden = false;
  $('#town-btn').setAttribute('aria-expanded', 'true');
  (ul.querySelector('[aria-current]') || ul.querySelector('button')).focus();
}
// No flight: a far town is a long way off, and flying there would ask for every tile on the way.
function jumpToTown(t) {
  stopFollow();
  const a = sideFor(t, state.angle);
  const p = latLonToPx(a, t.lat, t.lon, t.h);
  track('town_jumped', { town: t.name });
  if (a !== state.angle) showAngle(a, p, TOWN_ZOOM);
  else map.setView(toLL(...p), TOWN_ZOOM, { animate: false });
}
$('#town-btn').addEventListener('click', () => ($('#town-list').hidden ? openTowns() : closeTowns(true)));
document.addEventListener('pointerdown', e => { if (!e.target.closest('#town-btn, #town-list')) closeTowns(); });
// leaving the list by keyboard (Tab, or / for the search box) closes it too
$('#town-list').addEventListener('focusout', e => { if (!e.relatedTarget?.closest?.('#town-btn, #town-list')) closeTowns(); });
map.on('moveend', nameTown);

// ---------- animated layers sharing one FrameLoop ----------
function inRegion(a, x, y) {
  const g = grid.angles[a];
  if (x < g.x0 || x > g.x1 || y < g.y0 || y > g.y1) return false;
  return inPoly(g.region, x, y);
}
function onMap(a, x, y) {
  if (inRegion(a, x, y)) return true;
  return extFor(a).some(({ area, bounds: b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && extGrid[area] && inPoly(extGrid[area][a], x, y));
}

const fx = new WeatherFX($('#fx'), loop);
const water = new WaterLayer($('#water'), map, toLL, () => state.angle, (x, y) => onMap(state.angle, x, y), loop);
$('#show-water').checked = water.on;
$('#show-water').addEventListener('change', e => { water.on = e.target.checked; });

const labels = new LabelLayer($('#labels'), map, toLL, () => state.angle, (x, y) => onMap(state.angle, x, y));
labels.reserved = reservedBoxes;

afterTiles.then(() => again(() => fetch('names.json').then(r => r.ok ? r.json() : Promise.reject(new Error(`names ${r.status}`))), { first: afterNames.open })).then(unpackNames).then(d => {
  labels.skip = new Set((d.places || []).map(p => p[0]));
  labels.use(d);
  moments.useStreets(d.streets || []);
  streetPts = (d.streets || []).flatMap(s => s[2]);
  if (d.places) setupPlaces(d);
  rebuildSearchIndex();
}).catch(() => { labels.data = null; }).finally(afterNames.open);

const buses = new BusLayer($('#buses'), map, toLL, () => state.angle, (x, y) => onMap(state.angle, x, y), loop);
afterNames.then(() => again(() => buses.load('timetable.json', 'amtrak.json'))).catch(() => { buses.data = null; });
const planes = new PlaneLayer($('#planes'), map, toLL, () => state.angle, loop);
afterNames.then(() => planes.poll());
let roadGraphPromise = null;
function loadRoadGraph() {
  if (roadGraphPromise) return roadGraphPromise;
  roadGraphPromise = afterNames.then(() => fetch('roads.json')).then(r => {
    if (!r.ok) throw new Error(`streets ${r.status}`);
    return r.json();
  }).then(d => {
    const g = buildGraph(unpackStreets(d));
    closeup.setGraph(g);
    return g;
  }).catch(err => {
    roadGraphPromise = null;
    throw err;
  });
  return roadGraphPromise;
}

const cars = new CarLayer($('#cars'), map, toLL, () => state.angle, (x, y) => onMap(state.angle, x, y), loop);
cars.wait = afterNames;
cars.loadGraph = loadRoadGraph;
const closeup = new CloseupLayer($('#closeup'), map, toLL, () => state.angle, (x, y) => onMap(state.angle, x, y), loadRoadGraph);
$('#show-closeup').checked = closeup.on;
$('#show-closeup').addEventListener('change', e => { closeup.on = e.target.checked; closeup.draw(); });
const moments = new MomentLayer($('#moments'), map, toLL, () => state.angle, (x, y) => inRegion(state.angle, x, y), loop);
const momentsSeen = new Set();
moments.onShown = k => { if (!momentsSeen.has(k)) { momentsSeen.add(k); track('moment_shown', { moment: k, asked: state.moment === k }); } };
moments.onBurst = (e, n, hue) => { audio.playFireworkBurst(); water.addFireworkGlow(e, n, hue); };
const lights = new LightLayer($('#lights'), map, toLL, () => state.angle, (x, y) => onMap(state.angle, x, y));
lights.wait = afterNames;
$('#show-cars').checked = cars.on;

// ---------- Ride-Along camera + 24h Timelapse tick ----------
let tipAt = null, tipBus = null;
function startFollow(kind, hitObj) {
  if (kind === 'bus') {
    const info = buses.describe(hitObj);
    state.follow = { kind: 'bus', isTrain: !!info.isTrain, trip: hitObj.b.trip, si: hitObj.b.si, color: info.color, name: info.name, sub: info.followSub || info.long, snapNext: true };
    buses.followTrip = hitObj.b.trip;
    buses.highlightShape = { si: hitObj.b.si, color: info.color };
    planes.followId = null; water.followId = null;
  } else if (kind === 'plane') {
    const info = planes.describe(hitObj);
    state.follow = { kind: 'plane', id: hitObj.a.id, color: '#8fd0eb', name: info.name, sub: info.followSub || info.long, snapNext: true };
    planes.followId = hitObj.a.id;
    buses.followTrip = null; buses.highlightShape = null; water.followId = null;
  } else if (kind === 'boat') {
    const info = water.describe(hitObj);
    state.follow = { kind: 'boat', id: hitObj.v.id, color: info.color, name: info.name, sub: info.followSub || info.long, snapNext: true };
    water.followId = hitObj.v.id;
    buses.followTrip = null; buses.highlightShape = null; planes.followId = null;
  } else return;
  $('#follow-bar .sw').style.background = state.follow.color;
  $('#follow-name').textContent = state.follow.name;
  $('#follow-sub').textContent = state.follow.sub;
  $('#follow-bar').hidden = false;
  $('#bus-tip').hidden = true;
  if (map.getZoom() < -2.25) map.setZoom(-1.5, { animate: false });
  saveHash();
  updateFlyBtvLink();
  loop.wake();
}
function stopFollow() {
  if (!state.follow) return;
  state.follow = null;
  buses.followTrip = null; buses.highlightShape = null;
  planes.followId = null;
  water.followId = null;
  $('#follow-bar').hidden = true;
  saveHash();
  updateFlyBtvLink();
}
function launchRideAlong(spec, silent = false) {
  const [kind, wantId] = String(spec || '').split(':');
  const [cx, cy] = map._loaded ? toPx(map.getCenter()) : [0, 0];
  const [ce, cn] = pxToEnu(state.angle, cx, cy, GROUND_U);
  if (kind === 'bus' || kind === 'train') {
    if (!buses.on) { buses.on = true; $('#show-buses').checked = true; }
    const hit = buses.nearest(kind, ce, cn);
    if (!hit) {
      if (!silent) toast(kind === 'train' ? 'Amtrak is between runs right now' : 'No buses on the timetable right now');
      return false;
    }
    closeLayers();
    startFollow('bus', hit);
    return true;
  }
  if (kind === 'plane') {
    if (!planes.on) { planes.on = true; $('#show-planes').checked = true; planes.poll(); }
    const hit = planes.nearest(ce, cn, wantId || null);
    if (!hit) {
      if (!silent) toast('No live planes over Burlington right now');
      return false;
    }
    closeLayers();
    startFollow('plane', hit);
    return true;
  }
  if (kind === 'boat') {
    if (!water.on) { water.on = true; $('#show-water').checked = true; }
    const hit = water.nearest(ce, cn, wantId || null);
    if (!hit) {
      if (!silent) toast('Lake boats are docked while snow covers the bay');
      return false;
    }
    closeLayers();
    startFollow('boat', hit);
    return true;
  }
  return false;
}
document.querySelectorAll('.ride-row button[data-ride]').forEach(btn => {
  btn.addEventListener('click', () => launchRideAlong(btn.dataset.ride, false));
});
$('#follow-stop').addEventListener('click', stopFollow);
map.on('dragstart', stopFollow);

// Register lightweight director tick on FrameLoop for Ride-Along tracking + 24h Timelapse + Era Time-Travel
loop.add('director', {
  isActive: () => !!state.follow || state.timelapse || state.eraPlaying,
  frame(t, dt) {
    if (state.timelapse) {
      const cur = state.scrubMin ?? currentBurlingtonMinutes();
      const next = (cur + dt * 60) % 1440;   // 1 simulated hour per real second
      setScrubMinutes(next, false);
    }
    if (state.eraPlaying && state.showEras) {
      const nextY = state.eraYear + dt * 16; // ~16 years/sec -> full 1800..2026 in ~14s
      if (nextY >= 2026) { setEraYear(2026); setEraPlaying(false); }
      else setEraYear(nextY);
    }
    if (state.follow) {
      let pt = null, nextSub = null;
      if (state.follow.kind === 'bus') {
        pt = buses.followPoint();
        if (pt) { const info = buses.describe({ b: pt.b }); nextSub = info.followSub || info.long; }
      } else if (state.follow.kind === 'plane') {
        pt = planes.followPoint(state.follow.id);
        if (pt) { const info = planes.describe(pt); nextSub = info.followSub || info.long; }
      } else if (state.follow.kind === 'boat') {
        pt = water.followPoint(state.follow.id);
        if (pt) { const info = water.describe(pt); nextSub = info.followSub || info.long; }
      }
      if (!pt) { stopFollow(); return; }
      if (nextSub && nextSub !== state.follow.sub) {
        state.follow.sub = nextSub;
        $('#follow-sub').textContent = nextSub;
      }
      const targetPx = enuToPx(state.angle, pt.e, pt.n, pt.u);
      const snap = !!state.follow.snapNext;
      const curPx = snap ? targetPx : (state.follow.camPx || toPx(map.getCenter()));
      const [nx, ny] = dampenPoint(curPx, targetPx, dt, 8, snap);
      state.follow.camPx = [nx, ny];
      const scale = 2 ** map.getZoom();
      const last = state.follow.lastSetPx;
      const movedPx = last ? Math.hypot(nx - last[0], ny - last[1]) * scale : Infinity;
      if (snap || (movedPx >= 0.75 && t - (state.follow.lastSetAt || 0) >= 32)) {
        state.follow.snapNext = false;
        state.follow.lastSetPx = [nx, ny];
        state.follow.lastSetAt = t;
        map.setView(toLL(nx, ny), map.getZoom(), { animate: false });
      }
    }
  },
});

function showTip() {
  const tip = $('#bus-tip');
  let d = tipAt && planes.on && planes.hit(tipAt.x, tipAt.y), layer = planes, key = d && d.a.id;
  if (!d) {
    d = tipAt && (moments.on || moments.gullPath) && moments.hit(tipAt.x, tipAt.y);
    layer = moments;
    key = d && (d.iss ? 'iss' : d.gull ? 'gull' : d.owl ? `owl:${d.owl.id}` : 'champ');
  }
  if (!d) { d = tipAt && buses.on && buses.data && buses.hit(tipAt.x, tipAt.y); layer = buses; key = d && d.b.trip; }
  if (!d) { d = tipAt && water.on && water.hit(tipAt.x, tipAt.y); layer = water; key = d && `boat:${d.v.id}`; }
  if (!d) {
    tip.hidden = true; tipBus = null;
    if (!state.follow) buses.highlightShape = null;
    return false;
  }
  if (layer === buses && !state.follow) {
    const info = layer.describe(d);
    buses.highlightShape = { si: d.b.si, color: info.color };
  }
  if (key !== tipBus) {
    tipBus = key;
    const info = layer.describe(d);
    tip.querySelector('.sw').style.background = info.color;
    tip.querySelector('b').textContent = info.name;
    tip.querySelector('.long').textContent = info.long;
    tip.querySelector('.until').textContent = info.until;
  }
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  const x = tipAt.x + 14 + w > innerWidth - 8 ? tipAt.x - 14 - w : tipAt.x + 14;
  const y = Math.min(Math.max(8, tipAt.y - h / 2), innerHeight - h - 8);
  tip.style.left = `${Math.max(8, x)}px`; tip.style.top = `${y}px`;
  return true;
}
function busTip(e) { tipAt = e.containerPoint; showTip(); }
map.on('click', e => {
  if (state.peep && state.peep.tab === 'play' && !state.peep.done) { handlePeepGuess(e.latlng); return; }
  if (state.hunt && !state.hunt.done && !state.hunt.resolved) { handleHuntGuess(e.latlng); return; }
  const { x, y } = e.containerPoint;
  const mh = (moments.on || moments.gullPath) && moments.hit(x, y);
  if (mh) {
    if (mh.owl) {
      const res = stampNightOwl(mh.owl.id);
      renderNightOwlMenu();
      const prog = nightOwlProgress(res.stamps);
      toast(res.added ? `Night Owl stamped: ${mh.owl.name} (${prog.count}/${prog.total})` : `${mh.owl.name} · already stamped (${prog.count}/${prog.total})`);
      if (res.added) audio.playChime();
    } else if (mh.iss) {
      toast(`${mh.info?.name || 'ISS'} · ${mh.info?.altKm || 420} km · ${mh.info?.live ? 'Live CelesTrak GP' : 'Simulated orbit'}`);
    } else if (mh.gull) {
      toast('Replaying Lake Effect gull flight over Burlington');
    } else {
      track('champ_tapped');
    }
    return;
  }
  const ph = planes.on && planes.hit(x, y);
  if (ph) { startFollow('plane', ph); return; }
  const bh = buses.on && buses.data && buses.hit(x, y);
  if (bh) { startFollow('bus', bh); return; }
  const wh = water.on && water.hit(x, y);
  if (wh) { startFollow('boat', wh); return; }
  if (water.on && !busyElsewhere() && water.splashAt(x, y)) { audio.playWaterPlop(); }
});
buses.onFrame = moments.onFrame = water.onFrame = () => { if (tipAt && !$('#bus-tip').hidden) showTip(); };
map.on('mousemove', busTip);
map.on('click', busTip);

// ---------- tap a building: 3D isometric prism + public record ----------
let streetPts = [];
const bldg = { seq: 0, outline: null, base: null, h: 0, layer: null, prism: null, hover: null, loading: null, index: null, vlistHidden: false, timer: 0 };
function closeBuilding(restoreFocus = false) {
  clearTimeout(bldg.timer); bldg.seq++; bldg.outline = null; bldg.base = null; $('#map').classList.remove('looking');
  if (bldg.layer) { map.removeLayer(bldg.layer); bldg.layer = null; }
  if (bldg.prism) { map.removeLayer(bldg.prism); bldg.prism = null; }
  $('#bldg').hidden = true;
  if (bldg.vlistHidden) { bldg.vlistHidden = false; if (vlist.list && $('#mklist').hidden) $('#vlist').hidden = false; }
  if (restoreFocus) $('#map').focus();
}
function drawBuildingOutline() {
  if (bldg.layer) { map.removeLayer(bldg.layer); bldg.layer = null; }
  if (bldg.prism) { map.removeLayer(bldg.prism); bldg.prism = null; }
  if (!bldg.outline) return;
  const geom = prismGeometry(bldg.outline, bldg.base, bldg.h, state.angle);
  if (geom.base) {
    const group = L.layerGroup().addTo(map);
    L.polygon(geom.base.map(([x, y]) => toLL(x, y)), { className: 'bldg-prism', interactive: false }).addTo(group);
    for (const [p0, p1] of geom.walls) {
      L.polyline([toLL(p0[0], p0[1]), toLL(p1[0], p1[1])], { className: 'bldg-prism', interactive: false }).addTo(group);
    }
    bldg.prism = group;
  }
  bldg.layer = L.polygon(geom.roof.map(([x, y]) => toLL(x, y)), { className: 'bldg-outline', interactive: false }).addTo(map);
}
function buildingIndex() {
  bldg.loading ||= fetch('buildings.json').then(r => r.ok ? r.json() : null).then(d => {
    bldg.index = d ? indexBuildings(d) : null;
    if (bldg.index && !state.eraYears) state.eraYears = resolveBuildingYears(bldg.index.list);
    if (state.showHeights || state.showEras) drawHeights();
    return bldg.index;
  }).catch(() => null);
  return bldg.loading;
}

let erasLoading = null;
function loadParcelEras() {
  if (erasLoading) return erasLoading;
  erasLoading = fetch('eras.json').then(r => r.ok ? r.json() : null).then(d => {
    const total = bldg.index ? bldg.index.list.length : 0;
    const matched = Number(d?.matched) || 0;
    if (d && Array.isArray(d.years) && bldg.index && d.years.length === total && matched > 0) {
      state.eraYears = resolveBuildingYears(bldg.index.list, d.years);
      state.eraExact = true;
      $('#era-source').textContent = eraSourceLabel(matched, total);
      if (state.showEras) drawHeights();
    } else {
      state.eraExact = false;
      $('#era-source').textContent = eraSourceLabel(0, total);
    }
  }).catch(() => {
    state.eraExact = false;
    $('#era-source').textContent = eraSourceLabel(0, 0);
  });
  return erasLoading;
}

// Building overlay canvas: renders either Building Heights map OR Architectural Era Time-Travel (1800 -> 2026)
const heightsCanvas = $('#heights');
const heightsCtx = heightsCanvas.getContext('2d');
function resizeHeights() {
  const d = Math.min(devicePixelRatio || 1, 2);
  heightsCanvas.width = innerWidth * d; heightsCanvas.height = innerHeight * d;
}
resizeHeights();
addEventListener('resize', () => { resizeHeights(); drawHeights(); });
function drawHeights() {
  const d = Math.min(devicePixelRatio || 1, 2);
  heightsCtx.setTransform(1, 0, 0, 1, 0, 0);
  heightsCtx.clearRect(0, 0, heightsCanvas.width, heightsCanvas.height);
  if ((!state.showHeights && !state.showEras) || !bldg.index || !map._loaded) return;
  if (state.showHeights && !state.showEras && map.getZoom() < -3.5) return;
  if (state.showEras && map.getZoom() < -4.5) return;
  const p = map.containerPointToLayerPoint([0, 0]);
  heightsCanvas.style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
  heightsCtx.setTransform(d, 0, 0, d, 0, 0);
  const a = state.angle, s = 2 ** map.getZoom();
  const o = map.latLngToContainerPoint(toLL(0, 0));
  const W = innerWidth, H = innerHeight;
  const E = enuToPx(a, 1, 0, 0), N = enuToPx(a, 0, 1, 0), U = enuToPx(a, 0, 0, 1);
  const P = (e, n, u) => [o.x + s * (E[0] * e + N[0] * n + U[0] * u), o.y + s * (E[1] * e + N[1] * n + U[1] * u)];

  if (state.showEras) {
    if (!state.eraYears) state.eraYears = resolveBuildingYears(bldg.index.list);
    const cutoff = Math.round(state.eraYear);
    let standing = 0;
    for (let idx = 0; idx < bldg.index.list.length; idx++) {
      const yr = state.eraYears[idx];
      if (yr > cutoff) continue;
      standing++;
      const b = bldg.index.list[idx];
      const [sx, sy] = P(b.ring[0][0], b.ring[0][1], b.top);
      if (sx < -80 || sy < -80 || sx > W + 80 || sy > H + 80) continue;
      // Newly built structures within 8 years of the scrubber year stand out more strongly
      const fresh = cutoff - yr <= 8 && cutoff < 2026;
      heightsCtx.fillStyle = eraColor(yr, fresh ? 0.84 : 0.62);
      heightsCtx.beginPath();
      b.ring.forEach(([e, n], i) => {
        const [x, y] = P(e, n, b.top);
        if (i === 0) heightsCtx.moveTo(x, y); else heightsCtx.lineTo(x, y);
      });
      heightsCtx.closePath();
      heightsCtx.fill();
    }
    $('#era-count').textContent = `${standing.toLocaleString()} buildings`;
    return;
  }

  const palette = h => h >= 22 ? 'rgba(235,96,74,0.62)' : h >= 14 ? 'rgba(242,165,65,0.56)' : h >= 9 ? 'rgba(230,214,116,0.50)' : 'rgba(116,185,204,0.42)';
  for (const b of bldg.index.list) {
    const hgt = Math.max(0, b.top - b.base);
    const [sx, sy] = P(b.ring[0][0], b.ring[0][1], b.top);
    if (sx < -80 || sy < -80 || sx > W + 80 || sy > H + 80) continue;
    heightsCtx.fillStyle = palette(hgt);
    heightsCtx.beginPath();
    b.ring.forEach(([e, n], i) => {
      const [x, y] = P(e, n, b.top);
      if (i === 0) heightsCtx.moveTo(x, y); else heightsCtx.lineTo(x, y);
    });
    heightsCtx.closePath();
    heightsCtx.fill();
  }
}
map.on('move zoomend viewreset', drawHeights);

function setEraYear(year) {
  state.eraYear = Math.max(1800, Math.min(2026, year));
  const y = Math.round(state.eraYear);
  $('#era-year').textContent = String(y);
  $('#era-scrub').value = String(y);
  const m = milestoneForYear(y);
  $('#era-milestone').textContent = `${m.year} · ${m.name}`;
  drawHeights();
}
function setEraPlaying(play) {
  state.eraPlaying = !!play;
  $('#era-play').setAttribute('aria-pressed', String(state.eraPlaying));
  $('#era-play').textContent = state.eraPlaying ? '⏸ Pause' : '▶ Play 1800→2026';
  if (state.eraPlaying) {
    if (state.eraYear >= 2025) setEraYear(1800);
    loop.wake();
  }
}
async function setEraMode(on) {
  state.showEras = !!on;
  $('#show-eras').checked = state.showEras;
  if (state.showEras) {
    panels.closeOthers('era');
    state.showHeights = false; $('#show-heights').checked = false;
    $('#era-bar').hidden = false;
    if (!bldg.index) await buildingIndex();
    loadParcelEras();
    if (map.getZoom() < -4.25) map.setZoom(-2.5, { animate: false });
    setEraYear(state.eraYear);
    track('era_mode_opened');
  } else {
    setEraPlaying(false);
    $('#era-bar').hidden = true;
    drawHeights();
  }
}
$('#show-heights').addEventListener('change', async e => {
  state.showHeights = e.target.checked;
  if (state.showHeights && state.showEras) setEraMode(false);
  if (state.showHeights && !bldg.index) await buildingIndex();
  drawHeights();
});
$('#show-eras').addEventListener('change', e => setEraMode(e.target.checked));
$('#era-close').addEventListener('click', () => setEraMode(false));
$('#era-scrub').addEventListener('input', e => { setEraPlaying(false); setEraYear(Number(e.target.value)); });
$('#era-play').addEventListener('click', () => setEraPlaying(!state.eraPlaying));

// ---------- Burlington Scavenger Hunt mini-game ----------
let selectedHuntTheme = 'all';
function renderHuntMenu() {
  const stats = loadHuntStats();
  const today = dailyDateKey();
  const doneToday = stats.dailyDone && stats.dailyDone[today] != null;
  const streakEl = $('#hunt-streak');
  if (streakEl) {
    if (stats.streak > 0 || doneToday) {
      streakEl.hidden = false;
      streakEl.textContent = doneToday
        ? `✓ Today ${stats.dailyDone[today]} · ${stats.streak}d streak`
        : `${stats.streak}d streak`;
    } else {
      streakEl.hidden = true;
    }
  }
  const dailyBtn = $('#hunt-daily');
  if (dailyBtn) {
    dailyBtn.textContent = doneToday ? `✓ Daily Challenge (${stats.dailyDone[today]}/1000)` : '🎯 Daily Challenge (5 clues)';
  }
  document.querySelectorAll('#hunt-themes button').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.theme === selectedHuntTheme));
  });
  const bestEl = $('#hunt-best');
  if (bestEl) {
    const b = stats.best?.[selectedHuntTheme];
    bestEl.textContent = b ? `Best ${b}` : '';
  }
}
document.querySelectorAll('#hunt-themes button').forEach(btn => {
  btn.addEventListener('click', () => {
    selectedHuntTheme = btn.dataset.theme || 'all';
    renderHuntMenu();
  });
});

function clearHuntMarker() {
  if (state.hunt?.marker) { map.removeLayer(state.hunt.marker); state.hunt.marker = null; }
}
function renderHuntClue() {
  const h = state.hunt;
  if (!h) return;
  clearHuntMarker();
  if (h.index >= h.deck.length) {
    h.done = true;
    const stats = recordHuntResult(undefined, { daily: h.daily, theme: h.theme, dateKey: h.dateKey, score: h.score });
    renderHuntMenu();
    $('#hunt-progress').textContent = 'Finished!';
    $('#hunt-score').textContent = `${h.score} / ${h.deck.length * 200}`;
    $('#hunt-clue').textContent = h.score >= 850 ? 'Burlington local legend!' : h.score >= 550 ? 'Sharp eye around Queen City!' : 'Fun tour, try another round!';
    $('#hunt-hint-text').hidden = true;
    $('#hunt-feedback').hidden = true;
    $('#hunt-actions').hidden = true;
    $('#hunt-done').hidden = false;
    $('#hunt-grid').textContent = h.results.map(r => r.badge || '⬜').join(' ');
    const sum = $('#hunt-stats-summary');
    if (sum) {
      const key = h.daily ? 'daily' : h.theme;
      const parts = [];
      if (h.daily && stats.streak > 0) parts.push(`Daily streak: ${stats.streak}`);
      if (stats.best?.[key]) parts.push(`Best: ${stats.best[key]}/${h.deck.length * 200}`);
      sum.textContent = parts.join(' · ');
      sum.hidden = !parts.length;
    }
    return;
  }
  const cur = h.deck[h.index];
  h.attempts = 0; h.usedHint = false; h.resolved = false;
  $('#hunt-progress').textContent = `${h.index + 1} / ${h.deck.length}`;
  $('#hunt-score').textContent = `${h.score} pts`;
  $('#hunt-clue').textContent = cur.clue;
  $('#hunt-hint-text').hidden = true; $('#hunt-hint-text').textContent = '';
  $('#hunt-feedback').hidden = false;
  $('#hunt-feedback').textContent = 'Tap anywhere on the map to make your guess.';
  $('#hunt-actions').hidden = false;
  $('#hunt-hint').disabled = false;
  $('#hunt-skip').hidden = false;
  $('#hunt-next').hidden = true;
  $('#hunt-done').hidden = true;
}
function startHunt(opts = {}) {
  const cfg = typeof opts === 'number' ? { seed: opts, daily: false, theme: 'all' } : (opts || {});
  const daily = !!cfg.daily;
  const theme = daily ? 'all' : (HUNT_THEMES[cfg.theme] ? cfg.theme : selectedHuntTheme);
  const dateKey = dailyDateKey();
  const deck = daily ? dailyHuntDeck() : pickHuntDeck(5, cfg.seed ?? Date.now(), theme);
  panels.closeOthers('hunt');
  closePlacesList();
  clearHuntMarker();
  state.hunt = { deck, daily, theme, dateKey, index: 0, score: 0, attempts: 0, usedHint: false, resolved: false, done: false, results: [], marker: null };
  const lbl = $('#hunt-label');
  if (lbl) lbl.textContent = daily ? 'Daily Challenge' : `Hunt · ${HUNT_THEMES[theme]?.label || 'All Burlington'}`;
  $('#hunt-bar').hidden = false;
  renderHuntClue();
  // Zoom out slightly to overview downtown + waterfront so players can hunt freely
  if (map.getZoom() > -1.75) map.setZoom(theme === 'beyond' ? -3.25 : -2.5, { animate: true });
  track('hunt_started', { daily, theme });
}
function closeHunt(restoreFocus = false) {
  if (!state.hunt) return;
  clearHuntMarker();
  state.hunt = null;
  $('#hunt-bar').hidden = true;
  if (restoreFocus) $('#places-btn').focus();
}
function handleHuntGuess(latlng) {
  const h = state.hunt;
  if (!h || h.done || h.resolved) return;
  const target = h.deck[h.index];
  const [px, py] = toPx(latlng);
  const [ge, gn] = pxToEnu(state.angle, px, py, groundU(state.angle, px, py, streetPts));
  h.attempts++;
  const res = evaluateGuess(target, ge, gn, h.usedHint, h.attempts);
  clearHuntMarker();
  const [mx, my] = res.found ? latLonToPx(state.angle, target.lat, target.lon, 25) : [px, py];
  const label = res.found ? `✓ ${target.name}` : res.message.split(':')[0].trim();
  const icon = L.divIcon({ className: 'pin', html: `<div class="pin-dot"></div><div class="pin-label">${label}</div>`, iconSize: [0, 0] });
  h.marker = L.marker(toLL(mx, my), { icon, interactive: false }).addTo(map);
  $('#hunt-feedback').textContent = res.message;
  if (res.found) {
    h.resolved = true;
    h.score += res.points;
    h.results.push({ name: target.name, badge: res.badge, points: res.points });
    $('#hunt-score').textContent = `${h.score} pts`;
    $('#hunt-hint').disabled = true;
    $('#hunt-skip').hidden = true;
    $('#hunt-next').hidden = false;
    $('#hunt-next').textContent = h.index + 1 >= h.deck.length ? 'See Scorecard →' : 'Next clue →';
    audio.playChime();
  }
}
$('#hunt-daily')?.addEventListener('click', () => startHunt({ daily: true }));
$('#hunt-start').addEventListener('click', () => startHunt({ daily: false, theme: selectedHuntTheme }));
$('#hunt-close').addEventListener('click', () => closeHunt(true));
$('#hunt-hint').addEventListener('click', () => {
  const h = state.hunt;
  if (!h || h.done || h.resolved || h.usedHint) return;
  const cur = h.deck[h.index];
  h.usedHint = true;
  $('#hunt-hint').disabled = true;
  $('#hunt-hint-text').textContent = `Hint: ${cur.hint}`;
  $('#hunt-hint-text').hidden = false;
  if (cur.angle !== state.angle) rotateTo(cur.angle, true, 'hunt');
});
$('#hunt-skip').addEventListener('click', () => {
  const h = state.hunt;
  if (!h || h.done || h.resolved) return;
  const cur = h.deck[h.index];
  h.resolved = true;
  h.results.push({ name: cur.name, badge: '⬜', points: 0 });
  goTo(cur.lat, cur.lon, cur.name, -2.0);
  $('#hunt-feedback').textContent = `Skipped: that was ${cur.name}.`;
  $('#hunt-hint').disabled = true;
  $('#hunt-skip').hidden = true;
  $('#hunt-next').hidden = false;
  $('#hunt-next').textContent = h.index + 1 >= h.deck.length ? 'See Scorecard →' : 'Next clue →';
});
$('#hunt-next').addEventListener('click', () => {
  if (!state.hunt) return;
  state.hunt.index++;
  renderHuntClue();
});
$('#hunt-again').addEventListener('click', () => {
  const was = state.hunt;
  startHunt(was ? { daily: was.daily, theme: was.theme } : { daily: false, theme: selectedHuntTheme });
});
$('#hunt-share').addEventListener('click', async () => {
  if (!state.hunt) return;
  const text = formatHuntScorecard(state.hunt.results, state.hunt.score, location.origin + location.pathname, {
    daily: state.hunt.daily,
    theme: state.hunt.theme,
    dateKey: state.hunt.dateKey,
  });
  const how = await shareLink(text);
  toast(how === 'copied' ? 'Scavenger Hunt scorecard copied!' : 'Scorecard ready to share');
});
renderHuntMenu();

// Subtle hover highlight once building index is loaded
map.on('mousemove', e => {
  if (!bldg.index || map.getZoom() < -1.5 || busyElsewhere() || state.hunt) {
    if (bldg.hover) { map.removeLayer(bldg.hover); bldg.hover = null; }
    return;
  }
  const [x, y] = toPx(e.latlng);
  const hit = hitBuilding(bldg.index, state.angle, x, y, groundU(state.angle, x, y, streetPts));
  if (bldg.hover) { map.removeLayer(bldg.hover); bldg.hover = null; }
  if (hit.building) {
    const roof = hit.building.ring.map(([en, nn]) => toLL(...enuToPx(state.angle, en, nn, hit.building.top)));
    bldg.hover = L.polygon(roof, { className: 'bldg-hover', interactive: false }).addTo(map);
  }
});

const busyElsewhere = () => panels.anyOpen(['place', 'placesList', 'mklist', 'fix', 'about', 'layers', 'studio', 'hunt', 'peep', 'plow', 'bottle', 'news']);
async function openBuilding(cx, cy) {
  if (map.getZoom() < -1.5 || busyElsewhere() || state.hunt || state.peep || state.plow) return;
  const [x, y] = toPx(map.containerPointToLatLng([cx, cy]));
  if (!onMap(state.angle, x, y)) return;
  const seq = ++bldg.seq, angle = state.angle;
  $('#map').classList.add('looking');
  try { await lookUp(seq, angle, x, y); } finally { if (seq === bldg.seq) $('#map').classList.remove('looking'); }
}
async function lookUp(seq, angle, x, y) {
  const index = await buildingIndex();
  if (seq !== bldg.seq) return;
  const hit = hitBuilding(index, angle, x, y, groundU(angle, x, y, streetPts));
  const pts = [lookupPoint(hit.e, hit.n)];
  if (hit.building) { const r = hit.building.ring; pts.push(lookupPoint(r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length)); }
  let r = null, down = false;
  try {
    const res = await fetch(`/api/building?pts=${pts.map(p => p.join(',')).join(';')}`);
    r = await res.json();
    down = !res.ok || !!r.error;
  } catch { down = true; }
  if (seq !== bldg.seq) return;
  const card = describeBuilding(r);
  track('building_tapped', { found: !!card, town: card ? card.town : null, built: !!(card && r.built), building: !!hit.building });
  if (!card) {
    closeBuilding();
    toast(down ? 'Couldn’t reach the public records just now. Try again in a minute.' : hit.building ? 'No public record for that building' : 'No building there');
    return;
  }
  if (busyElsewhere()) { closeBuilding(); return; }
  if (!$('#vlist').hidden && matchMedia('(max-width: 640px)').matches) { $('#vlist').hidden = true; bldg.vlistHidden = true; }
  $('#bldg-title').textContent = card.title;
  $('#bldg .bldg-town').textContent = card.town;
  $('#bldg .bldg-line').textContent = card.line || '';
  $('#bldg .bldg-use').textContent = card.use || '';
  $('#bldg .bldg-src').textContent = `From ${card.source}. Owners and values are left out on purpose.`;
  $('#bldg').hidden = false;
  if (hit.building) { bldg.outline = hit.building.ring; bldg.base = hit.building.base; bldg.h = hit.building.top; }
  else { bldg.outline = r.outline ? r.outline.map(([la, lo]) => llaToEnu(la, lo, 0).slice(0, 2)) : null; bldg.base = null; bldg.h = hit.u; }
  drawBuildingOutline();
  $('#bldg-close').focus({ preventScroll: true });
}
$('#bldg-close').addEventListener('click', () => closeBuilding(true));
map.on('click', e => {
  if (state.hunt || state.peep || state.plow) return;
  const { x, y } = e.containerPoint;
  clearTimeout(bldg.timer);
  if (panels.anyOpen(['place', 'layers', 'placesList'])) {
    panels.close('place'); panels.close('placesList'); panels.close('layers');
    return;
  }
  if (map.getZoom() < -1.5 || !$('#mklist').hidden || !$('#fix').hidden || !$('#studio').hidden || !$('#bottle-modal').hidden || !$('#news-card').hidden) return;
  if ((planes.on && planes.hit(x, y)) || ((moments.on || moments.gullPath) && moments.hit(x, y)) || (buses.on && buses.data && buses.hit(x, y)) || (water.on && water.hit(x, y))) return;
  const lakePt = water.screenToLakeEnu(x, y);
  if (lakePt && isOpenWater(lakePt[0], lakePt[1], 16)) return;
  bldg.timer = setTimeout(() => openBuilding(x, y), 300);
});
map.on('dblclick zoomstart movestart', () => clearTimeout(bldg.timer));
map.on('mouseout', () => { tipAt = null; $('#bus-tip').hidden = true; if (!state.follow) buses.highlightShape = null; });
map.on('movestart zoomstart', () => { tipAt = null; $('#bus-tip').hidden = true; });
$('#show-labels').addEventListener('change', e => { labels.on = e.target.checked; labels.draw(); });
$('#show-buses').addEventListener('change', e => { buses.on = e.target.checked; if (!buses.on) { $('#bus-tip').hidden = true; if (state.follow?.kind === 'bus') stopFollow(); } });
$('#show-planes').addEventListener('change', e => { planes.on = e.target.checked; if (!planes.on) { $('#bus-tip').hidden = true; if (state.follow?.kind === 'plane') stopFollow(); } });
$('#show-moments').checked = moments.on;
$('#show-moments').addEventListener('change', e => { moments.on = e.target.checked; if (!moments.on) { $('#bus-tip').hidden = true; forgetMoment(); } });
function forgetMoment() { if (state.moment) { state.moment = moments.forced = null; saveHash(); } }
$('#show-cars').addEventListener('change', e => { cars.on = e.target.checked; cars.aim(); track('cars_toggled', { on: cars.on }); });

// ---------- sky, time scrubber, seasons & spatial audio ----------
function currentBurlingtonMinutes() {
  const c = burlingtonClock(new Date());
  return Math.round(c.s / 60) % 1440;
}
function syncSliderCss(val) {
  const sl = $('#time-scrub');
  if (!sl) return;
  sl.value = String(Math.round(val));
  sl.style.setProperty('--attr-min', sl.min || '0');
  sl.style.setProperty('--attr-max', sl.max || '1439');
  sl.style.setProperty('--control-value', sl.value);
  sl.setAttribute('aria-valuetext', state.scrubMin == null ? 'Live Burlington time' : formatMinutes(val));
}
function setScrubMinutes(min, stopPlay = true) {
  if (stopPlay) stopTimelapse();
  state.scrubMin = ((min % 1440) + 1440) % 1440;
  state.timeMode = 'live';
  document.querySelector('input[name=time][value=live]').checked = true;
  const off = minutesToOffsetMs(state.scrubMin);
  cars.offsetMs = off; buses.offsetMs = off; moments.offsetMs = off;
  syncSliderCss(state.scrubMin);
  $('#time-readout').textContent = formatMinutes(state.scrubMin);
  $('#time-reset').hidden = false;
  applySky();
  cars.aim();
  if (stopPlay) saveHash();
}
function clearScrub() {
  stopTimelapse();
  if (state.scrubMin == null) return;
  state.scrubMin = null;
  cars.offsetMs = 0; buses.offsetMs = 0; moments.offsetMs = 0;
  $('#time-readout').textContent = 'Live';
  $('#time-reset').hidden = true;
  syncSliderCss(currentBurlingtonMinutes());
  applySky();
  cars.aim();
  saveHash();
}
function stopTimelapse() {
  const was = state.timelapse;
  state.timelapse = false;
  $('#time-play')?.setAttribute('aria-pressed', 'false');
  if ($('#time-play')) $('#time-play').textContent = '▶ Timelapse';
  if (was && state.scrubMin != null) saveHash();
}
$('#time-scrub').addEventListener('input', e => setScrubMinutes(+e.target.value, true));
$('#time-reset').addEventListener('click', clearScrub);
$('#time-play').addEventListener('click', () => {
  state.timelapse = !state.timelapse;
  $('#time-play').setAttribute('aria-pressed', String(state.timelapse));
  $('#time-play').textContent = state.timelapse ? '❚❚ Pause' : '▶ Timelapse';
  if (state.timelapse) {
    if (state.scrubMin == null) setScrubMinutes(currentBurlingtonMinutes(), false);
    loop.wake();
  } else if (state.scrubMin != null) {
    saveHash();
  }
});

document.querySelectorAll('input[name=season]').forEach(i => i.addEventListener('change', () => {
  state.seasonMode = i.value;
  applySky();
  saveHash();
  updateFlyBtvLink();
}));

function updateSpatialAudio() {
  if (!audio.on || !map._loaded) return;
  const [x, y] = toPx(map.getCenter());
  const [e, n] = pxToEnu(state.angle, x, y, GROUND_U);
  const w = state.weatherMode === 'live' ? (state.weather || { kind: 'clear', windMph: 6 }) : { kind: state.weatherMode, windMph: 8 };
  audio.update({
    e, n, zoom: map.getZoom(), angle: state.angle,
    weather: w.kind, windMph: w.windMph,
    snow: +getComputedStyle(document.documentElement).getPropertyValue('--snow') || 0,
    lakeTempC: state.vtLive?.lake?.tempC ?? null,
    night: +getComputedStyle(document.documentElement).getPropertyValue('--night') || 0,
    planesNearby: planes.drawn.length,
  });
}
map.on('moveend zoomend', updateSpatialAudio);
$('#sound-btn').addEventListener('click', () => {
  const on = audio.toggle();
  $('#sound-btn').setAttribute('aria-pressed', String(on));
  if (on) { updateSpatialAudio(); toast('Ambient soundscape on'); }
  else toast('Soundscape muted');
});

function renderVermontLiveCard() {
  const badge = $('#vt-badge');
  const box = $('#vt-metrics');
  const vt = state.vtLive;
  if (!badge || !box || !vt) return;
  const liveLabel = vt.mode === 'live' ? 'Live' : vt.mode === 'partial' ? 'Partial Live' : 'Simulated';
  badge.textContent = liveLabel;
  badge.classList.toggle('live', vt.mode === 'live' || vt.mode === 'partial');
  const parts = [];
  if (vt.aurora?.kp != null) parts.push(`Kp ${vt.aurora.kp}`);
  if (vt.river?.cfs != null) parts.push(`Winooski ${vt.river.cfs.toLocaleString()} cfs`);
  if (vt.reef?.windMph != null) parts.push(`Reef ${Math.round(vt.reef.windMph)} mph`);
  if (vt.lake?.tempF != null) parts.push(`Lake ${vt.lake.tempF}°F`);
  box.textContent = parts.join(' · ') || 'Vermont sensors ready';
}

function applySky() {
  const simDate = state.scrubMin != null ? new Date(Date.now() + minutesToOffsetMs(state.scrubMin)) : new Date();
  const sky = skyState(simDate);
  const moon = moonState(simDate);
  const ecl = eclipseState(state.moment === 'eclipse');
  let night = state.timeMode === 'day' ? 0 : state.timeMode === 'night' ? 1 : sky.night;
  let golden = state.timeMode === 'live' ? sky.golden : 0;
  if (ecl.active) {
    night = Math.max(night, ecl.night);
    golden = ecl.golden;
  }
  document.documentElement.style.setProperty('--night', night.toFixed(3));
  document.documentElement.style.setProperty('--golden', golden.toFixed(3));
  // Place directional sun glow along projected solar azimuth
  const az = ecl.active ? ecl.sunAzDeg : sky.azDeg;
  const relRad = ((az - GRID.headings[state.angle]) * Math.PI) / 180;
  document.documentElement.style.setProperty('--sun-x', `${Math.round(50 + Math.sin(relRad) * 44)}%`);
  document.documentElement.style.setProperty('--sun-y', `${Math.round(50 - Math.cos(relRad) * 40)}%`);

  const isNight = night > 0.5;
  document.documentElement.classList.toggle('is-night', isNight);
  document.body.classList.toggle('is-night', isNight);
  document.body.classList.toggle('has-golden', golden > 0.02);

  buses.night = night; planes.night = night; cars.night = night;
  moments.night = night; moments.golden = golden; moments.seasonMode = state.seasonMode;
  labels.night = night; labels.draw();
  const simHour = burlingtonClock(simDate).s / 3600;
  lights.set(ecl.active ? 0.88 : night, (state.timeMode === 'night' || ecl.active) ? 1 : litShare(simHour));

  const w = state.weatherMode === 'live' ? (state.weather || { kind: 'clear' }) : { kind: state.weatherMode, heavy: false, windMph: 8, windFromDeg: 300 };
  const reefWindMph = state.weatherMode === 'live' && state.vtLive?.reef?.windMph != null ? state.vtLive.reef.windMph : w.windMph;
  const reefWindDeg = state.weatherMode === 'live' && state.vtLive?.reef?.windDeg != null ? state.vtLive.reef.windDeg : w.windFromDeg;

  let snow = groundSnow(state.weatherMode, state.snowDepth, (state.weather?.kind) === 'snow');
  if (state.seasonMode === 'winter') snow = 1;
  else if (state.seasonMode === 'summer' || state.seasonMode === 'foliage') snow = 0;

  const autoFoliage = state.seasonMode === 'auto' && snow === 0 && seasonFor(simDate) === 'foliage';
  const isFoliage = state.seasonMode === 'foliage' || autoFoliage;
  document.body.classList.toggle('season-foliage', isFoliage);

  document.documentElement.style.setProperty('--snow', snow.toFixed(3));
  document.body.classList.toggle('has-snow', snow > 0);
  // by day with no snow and no foliage filter the drawing carries no colour filter
  document.body.classList.toggle('plain-tiles', +night.toFixed(3) === 0 && +snow.toFixed(3) === 0 && !isFoliage);

  fx.set(w.kind, w.heavy, w.windMph, w.windFromDeg, GRID.headings[state.angle]);
  const kp = state.vtLive?.aurora?.kp ?? 2;
  fx.setAlchemy({
    aurora: ecl.active ? 0 : auroraIntensity(kp, night, state.moment === 'aurora'),
    eclipse: ecl.active ? ecl.corona : 0,
    squall: state.moment === 'squall',
    squallSnow: snow > 0.3 || state.seasonMode === 'winter',
  });

  if (state.vtLive?.iss) {
    state.iss = issPositionAt(state.vtLive.iss, simDate);
    moments.setIss(state.iss);
  }

  water.setEnv({
    night, golden, blueHour: sky.blueHour, snow,
    windMph: reefWindMph, windDeg: reefWindDeg,
    sunAzDeg: az, sunAltDeg: ecl.active ? ecl.sunAltDeg : sky.altDeg,
    moonAzDeg: moon.azDeg, moonAltDeg: moon.altDeg, moonFraction: moon.fraction,
    riverFlowScale: state.vtLive?.river?.flowScale ?? 1,
    lakeTempC: state.vtLive?.lake?.tempC ?? null,
    weather: w.kind,
  });
  closeup.setEnv({ night, snow, season: isFoliage ? 'foliage' : state.seasonMode });
  drawShadows(sky.altDeg, sky.azDeg);

  const t = simDate.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
  const ww = state.weather;
  const inches = state.weatherMode === 'live' && state.seasonMode === 'auto' && state.snowDepth != null && state.snowDepth >= 0.01 ? Math.round(state.snowDepth * 39.37) : 0;
  const wxText = ww ? [ww.tempF != null ? `${ww.tempF}°F` : '', (ww.text || '').toLowerCase()].filter(Boolean).join(' ') : '';
  $('#status').textContent = ecl.active
    ? ecl.label
    : `Burlington ${t}` + (wxText ? ` · ${wxText}` : '') + (inches ? ` · ${inches}″ of snow on the ground` : '');
  updateSpatialAudio();
}

let weatherAt = -Infinity, weatherTried = -Infinity;
function refreshVermontLive() {
  if (document.visibilityState === 'hidden') return;
  fetchVermontLive().then(vt => {
    state.vtLive = vt;
    renderVermontLiveCard();
    applySky();
  }).catch(() => {});
}
function refreshWeather() {
  if (document.visibilityState === 'hidden') return;
  weatherTried = performance.now();
  fetchWeather().then(w => { state.weather = w; weatherAt = performance.now(); applySky(); }).catch(() => {});
  fetchSnowDepth().then(d => { state.snowDepth = d; applySky(); }).catch(() => {});
}
setInterval(() => { if (!state.timelapse) applySky(); }, 30000);
setInterval(refreshWeather, 10 * 60000);
setInterval(refreshVermontLive, 10 * 60000);
const weatherWake = () => { if (document.visibilityState !== 'hidden' && performance.now() - weatherAt >= 10 * 60000 && performance.now() - weatherTried >= 10000) { refreshWeather(); refreshVermontLive(); } };
document.addEventListener('visibilitychange', weatherWake); for (const e of ['online', 'pageshow']) addEventListener(e, weatherWake);

// ---------- controls & interactive compass ----------
$('#compass').addEventListener('click', () => {
  // Jump straight to North-up (angle 3), or cycle views if already North-up
  const target = state.angle === 3 ? 0 : 3;
  rotateTo(target, true, 'compass');
});
$('#rot-left').addEventListener('click', () => rotate(-1));
$('#rot-right').addEventListener('click', () => rotate(1));
$('#zoom-in').addEventListener('click', () => map.zoomIn());
$('#zoom-out').addEventListener('click', () => map.zoomOut());
const controlsEl = $('.controls');
function setToolsOpen(open, restoreFocus = false) {
  const isOpen = !!open;
  controlsEl?.classList.toggle('tools-open', isOpen);
  $('#tools-btn')?.setAttribute('aria-expanded', String(isOpen));
  if (!isOpen && restoreFocus) $('#tools-btn')?.focus();
}
$('#tools-btn')?.addEventListener('click', e => {
  e.stopPropagation();
  const opening = !controlsEl.classList.contains('tools-open');
  if (opening) panels.closeOthers('tools');
  setToolsOpen(opening);
});
$('#tools-drawer')?.addEventListener('click', e => {
  if (e.target.closest('button')) setToolsOpen(false);
});
document.addEventListener('click', e => {
  if (controlsEl?.classList.contains('tools-open') && !e.target.closest('.controls')) setToolsOpen(false);
});

$('#layers-btn').addEventListener('click', () => {
  const opening = $('#layers').hidden;
  if (opening) {
    panels.closeOthers('layers');
    if (state.scrubMin == null) syncSliderCss(currentBurlingtonMinutes());
  }
  $('#layers').hidden = !opening;
  $('#layers-btn').setAttribute('aria-expanded', String(opening));
});
document.querySelectorAll('input[name=time]').forEach(i => i.addEventListener('change', () => {
  if (i.value !== 'live') { stopTimelapse(); state.scrubMin = null; cars.offsetMs = buses.offsetMs = moments.offsetMs = 0; $('#time-readout').textContent = i.value === 'day' ? 'Day' : 'Night'; $('#time-reset').hidden = true; }
  else { $('#time-readout').textContent = 'Live'; }
  state.timeMode = i.value; forgetMoment(); applySky(); saveHash(); updateFlyBtvLink();
}));
document.querySelectorAll('input[name=wx]').forEach(i => i.addEventListener('change', () => { state.weatherMode = i.value; applySky(); saveHash(); updateFlyBtvLink(); }));

// ---------- share, quick snapshot & Postcard Studio ----------
let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}
$('#share-btn').addEventListener('click', async () => {
  saveHash();
  const how = await shareLink(location.href);
  track('view_shared', { how });
  if (how === 'copied') toast('Link to this view copied');
  else if (how === 'failed') toast('Copy the address from the bar above to share this view');
});
function tilesOnScreen() {
  return [...document.querySelectorAll('.iso-lake-fill, .iso-tiles img')].filter(i => i.complete && i.naturalWidth > 1).map(i => {
    const r = i.getBoundingClientRect();
    return { src: i.src, img: i, x: r.left, y: r.top, w: r.width, h: r.height, under: i.classList.contains('iso-lake-fill') };
  }).filter(t => t.x < innerWidth && t.y < innerHeight && t.x + t.w > 0 && t.y + t.h > 0);
}
function snapshotOpts(caption = 'isoburlington.com') {
  const night = +getComputedStyle(document.documentElement).getPropertyValue('--night') || 0;
  return {
    width: innerWidth, height: innerHeight, night,
    snow: document.body.classList.contains('has-snow') ? +getComputedStyle(document.documentElement).getPropertyValue('--snow') || 0 : 0,
    caption, tiles: tilesOnScreen(),
    tileUrl: src => (TILE_BASE && src.startsWith(TILE_BASE) ? 'tiles' + src.slice(TILE_BASE.length) : src),
    layers: [
      { canvas: $('#closeup') },
      ...(state.showShadows ? [{ canvas: $('#shadows') }] : []),
      { canvas: $('#water') },
      ...(state.showEras || state.showHeights ? [{ canvas: $('#heights') }] : []),
      { canvas: $('#lights'), blend: 'screen', alpha: +$('#lights').style.opacity || 0 },
      { canvas: $('#labels') }, { canvas: $('#cars') }, { canvas: $('#buses') },
      { canvas: $('#moments') }, { canvas: $('#planes') }, { canvas: $('#fx') },
      ...(state.loupe.on || state.history.on || state.plow ? [{ canvas: $('#toys') }] : []),
    ],
  };
}
let snapping = false;
async function takeSnapshot() {
  if (snapping) return;
  snapping = true; $('#snap-btn').setAttribute('aria-busy', 'true'); $('#snap-btn').disabled = true;
  try {
    const { blob, drawn, asked } = await snapshot(snapshotOpts('isoburlington.com'));
    if (!blob || (asked && !drawn)) throw new Error('no picture');
    const how = await deliver(blob, `isometric-burlington-${new Date().toISOString().slice(0, 10)}.jpg`);
    track('snapshot_saved', { how, tiles: drawn });
    if (how === 'saved') toast('Picture saved');
  } catch {
    toast('Could not make a picture this time');
  } finally { snapping = false; $('#snap-btn').removeAttribute('aria-busy'); $('#snap-btn').disabled = false; }
}
$('#snap-btn').addEventListener('click', takeSnapshot);

// Postcard Studio modal
const studio = { base: null, framed: null, preset: 'postcard' };
async function refreshStudioPreview() {
  if (!studio.base) return;
  const out = await renderFramedCanvas({
    baseCanvas: studio.base,
    preset: studio.preset,
    title: $('#studio-caption').value,
    subtitle: `${$('#status').textContent} · isoburlington.com`,
    northDeg: -GRID.headings[state.angle],
  });
  studio.framed = out;
  const cv = $('#studio-canvas');
  cv.width = out.width; cv.height = out.height;
  cv.getContext('2d').drawImage(out, 0, 0);
}
async function openStudio() {
  panels.closeOthers('studio');
  $('#studio').hidden = false;
  $('#studio-busy').hidden = false;
  $('#studio-close').focus();
  studio.base = await captureBaseCanvas(snapshotOpts(''));
  $('#studio-busy').hidden = true;
  if (!studio.base) { toast('Could not capture map for Postcard Studio'); closeStudio(true); return; }
  await refreshStudioPreview();
}
function closeStudio(restoreFocus = false) {
  if ($('#studio').hidden) return;
  $('#studio').hidden = true;
  studio.base = studio.framed = null;
  if (restoreFocus) $('#layers-btn').focus();
}
$('#studio-open').addEventListener('click', openStudio);
$('#studio-close').addEventListener('click', () => closeStudio(true));
$('#studio-caption').addEventListener('input', refreshStudioPreview);
document.querySelectorAll('.studio-presets button').forEach(btn => btn.addEventListener('click', () => {
  studio.preset = btn.dataset.preset;
  document.querySelectorAll('.studio-presets button').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
  $('#studio-title-wrap').hidden = studio.preset !== 'postcard';
  refreshStudioPreview();
}));
$('#studio-copy-link')?.addEventListener('click', async () => {
  saveHash();
  const how = await shareLink(location.href);
  track('view_shared', { how, via: 'studio' });
  if (how === 'copied') toast('Link to this view copied');
  else if (how === 'failed') toast('Copy the address from the bar above to share this view');
});
$('#studio-save').addEventListener('click', async () => {
  if (!studio.framed) return;
  try {
    const how = await exportCanvas(studio.framed, `isometric-burlington-${studio.preset}-${new Date().toISOString().slice(0, 10)}.jpg`);
    if (how === 'saved') toast('Postcard saved');
    closeStudio(true);
  } catch { toast('Could not export postcard'); }
});

// ---------- tip jar ----------
for (const ev of ['click', 'auxclick']) {
  $('#tip-link').addEventListener(ev, e => { if (ev === 'click' || e.button === 1) track('tip_clicked', { placement: 'about' }); });
  $('.tip-inline').addEventListener(ev, e => { if (ev === 'click' || e.button === 1) track('tip_clicked', { placement: 'footer' }); });
}

// ---------- how to use: a one-time hint, and the ? panel ----------
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
function showAbout(open, restoreFocus = false) {
  if (open) panels.closeOthers('about');
  $('#about').hidden = !open;
  $('#about-btn').setAttribute('aria-expanded', String(open));
  if (open) { hideHint(); $('#about-close').focus(); track('about_opened'); }
  else if (restoreFocus) $('#about-btn').focus();
}
function hideHint() { if (!$('#hint').hidden) { $('#hint').hidden = true; store.set('iso-hint-seen', '1'); } }
if (!store.get('iso-hint-seen')) {
  $('#hint').hidden = false;
  let moves = 0;
  map.on('dragend', () => { if (++moves >= 2) hideHint(); });
}
$('#hint-ok').addEventListener('click', hideHint);
$('#hint-more').addEventListener('click', () => showAbout(true));
$('#about-btn').addEventListener('click', () => showAbout($('#about').hidden));
$('#about-close').addEventListener('click', () => showAbout(false, true));

// ---------- corrections ----------
function hideFix(restoreFocus = false) {
  $('#fix').hidden = true;
  if ($('#mklist').hidden) $('#fix-aim').hidden = true;
  if (restoreFocus) $('#about-btn').focus();
}
function showFix(open) {
  if (!open) { hideFix(); return; }
  panels.closeOthers('fix');
  $('#hint').hidden = true;
  $('#fix').hidden = $('#fix-aim').hidden = false;
  (matchMedia('(pointer: coarse)').matches ? $('#fix-title') : $('#fix-note')).focus();
  track('correction_opened');
}
$('#fix-open').addEventListener('click', () => showFix(true));
$('#fix-close').addEventListener('click', () => hideFix(true));
$('#fix-cancel').addEventListener('click', () => hideFix(true));
$('#fix-note').addEventListener('input', e => { $('#fix-send').disabled = !e.target.value.trim(); });
$('#fix-form').addEventListener('submit', e => {
  e.preventDefault();
  const [x, y] = toPx(map.getCenter());
  const c = correction({ angle: state.angle, x, y, zoom: map.getZoom() }, $('#fix-note').value);
  if (!c) return;
  track('correction_sent', c);
  $('#fix-note').value = ''; $('#fix-send').disabled = true;
  hideFix(true);
  toast("Thanks, it's on its way.");
});

// ---------- Sun-Dial Cast Shadows ----------
const shadowsCanvas = $('#shadows');
const shadowsCtx = shadowsCanvas.getContext('2d');
let lastSunAlt = 35, lastSunAz = 210;
function resizeShadows() {
  const d = Math.min(devicePixelRatio || 1, 2);
  shadowsCanvas.width = innerWidth * d; shadowsCanvas.height = innerHeight * d;
}
resizeShadows();
addEventListener('resize', () => { resizeShadows(); drawShadows(); });
function drawShadows(altDeg = lastSunAlt, azDeg = lastSunAz) {
  if (Number.isFinite(altDeg)) lastSunAlt = altDeg;
  if (Number.isFinite(azDeg)) lastSunAz = azDeg;
  const d = Math.min(devicePixelRatio || 1, 2);
  shadowsCtx.setTransform(1, 0, 0, 1, 0, 0);
  shadowsCtx.clearRect(0, 0, shadowsCanvas.width, shadowsCanvas.height);
  if (!state.showShadows || !bldg.index || !map._loaded || map.getZoom() < -3.5) return;
  const p = map.containerPointToLayerPoint([0, 0]);
  shadowsCanvas.style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
  shadowsCtx.setTransform(d, 0, 0, d, 0, 0);
  const a = state.angle, s = 2 ** map.getZoom();
  const o = map.latLngToContainerPoint(toLL(0, 0));
  const E = enuToPx(a, 1, 0, 0), N = enuToPx(a, 0, 1, 0), U = enuToPx(a, 0, 0, 1);
  const P = (e, n, u) => [o.x + s * (E[0] * e + N[0] * n + U[0] * u), o.y + s * (E[1] * e + N[1] * n + U[1] * u)];
  drawSunShadows(shadowsCtx, { buildings: bldg.index.list, sunAltDeg: lastSunAlt, sunAzDeg: lastSunAz, P, W: innerWidth, H: innerHeight });
}
map.on('move zoomend viewreset', () => drawShadows());
$('#show-shadows')?.addEventListener('change', async e => {
  state.showShadows = e.target.checked;
  if (state.showShadows && !bldg.index) await buildingIndex();
  drawShadows();
});

// ---------- Shared interactive overlay canvas (#toys): History, Snowplow, Brass Loupe ----------
const toysCanvas = $('#toys');
const toysCtx = toysCanvas.getContext('2d');
const toysReduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let toysNeedsClear = false;
function resizeToys() {
  const d = Math.min(devicePixelRatio || 1, 2);
  toysCanvas.width = innerWidth * d; toysCanvas.height = innerHeight * d;
  toysCtx.setTransform(d, 0, 0, d, 0, 0);
  if (state.loupe.on) syncLoupeHandle();
}
resizeToys();
addEventListener('resize', resizeToys);

function screenProjection() {
  const a = state.angle, s = 2 ** map.getZoom(), scale = s / 0.23;
  const o = map.latLngToContainerPoint(toLL(0, 0));
  const E = enuToPx(a, 1, 0, 0), N = enuToPx(a, 0, 1, 0), U = enuToPx(a, 0, 0, 1);
  const P = (e, n, u) => [o.x + s * (E[0] * e + N[0] * n + U[0] * u), o.y + s * (E[1] * e + N[1] * n + U[1] * u)];
  return { P, scale };
}

loop.add('toys', {
  isActive: () => map._loaded && (state.history.on || state.loupe.on || !!state.plow),
  clearIdle() {
    if (!toysNeedsClear) return;
    toysCtx.clearRect(0, 0, innerWidth, innerHeight);
    toysNeedsClear = false;
  },
  frame(t, dt) {
    toysNeedsClear = true;
    const W = innerWidth, H = innerHeight;
    toysCtx.clearRect(0, 0, W, H);
    const { P, scale } = screenProjection();

    if (state.history.on) {
      const info = drawHistoryOverlay(toysCtx, {
        year: state.history.year,
        buildings: bldg.index?.list || null,
        eraYears: state.eraYears,
        P, scale, W, H, t, reduced: toysReduced,
      });
      const sum = $('#history-summary');
      if (sum) sum.textContent = historySummary(state.history.year, info.standing, info.total);
    }

    if (state.plow) {
      stepSnowplow(state.plow, dt);
      drawSnowplowOverlay(toysCtx, state.plow, P, scale, t);
      updatePlowHud();
    }

    if (state.loupe.on) {
      drawBrassLoupe(toysCtx, {
        x: state.loupe.x, y: state.loupe.y, r: state.loupe.r,
        mode: state.loupe.mode, t,
        buildings: bldg.index?.list || null,
        eraYears: state.eraYears,
        P, reduced: toysReduced,
      });
    }
  },
});

// ---------- Draggable Brass Time-Slice Loupe ----------
const loupeHandle = $('#loupe-handle');
function syncLoupeHandle() {
  if (!loupeHandle) return;
  const r = Math.min(108, Math.max(76, Math.round(Math.min(innerWidth, innerHeight) * 0.22)));
  state.loupe.r = r;
  state.loupe.x = Math.max(r + 16, Math.min(innerWidth - r - 16, state.loupe.x || Math.round(innerWidth * 0.52)));
  state.loupe.y = Math.max(r + 74, Math.min(innerHeight - r - 56, state.loupe.y || Math.round(innerHeight * 0.48)));
  loupeHandle.style.width = `${r * 2}px`;
  loupeHandle.style.height = `${r * 2}px`;
  loupeHandle.style.margin = `${-r}px 0 0 ${-r}px`;
  loupeHandle.style.left = `${state.loupe.x}px`;
  loupeHandle.style.top = `${state.loupe.y}px`;
  loupeHandle.hidden = !state.loupe.on;
}
async function setLoupeMode(on, mode = null) {
  state.loupe.on = !!on;
  if (mode) state.loupe.mode = mode;
  if ($('#show-loupe')) $('#show-loupe').checked = state.loupe.on;
  $('#loupe-btn')?.setAttribute('aria-pressed', String(state.loupe.on));
  $('#loupe-bar').hidden = !state.loupe.on;
  document.querySelectorAll('#loupe-bar button[data-loupe]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.loupe === state.loupe.mode));
  });
  if (state.loupe.on) {
    if ($('#hint')) $('#hint').hidden = true;
    if (!state.loupe.x) { state.loupe.x = Math.round(innerWidth * 0.52); state.loupe.y = Math.round(innerHeight * 0.48); }
    syncLoupeHandle();
    if (!bldg.index) { await buildingIndex(); loadParcelEras(); }
    loop.wake();
  } else {
    loupeHandle.hidden = true;
    toysCtx.clearRect(0, 0, innerWidth, innerHeight);
  }
  saveHash();
}
$('#loupe-btn')?.addEventListener('click', () => setLoupeMode(!state.loupe.on));
$('#show-loupe')?.addEventListener('change', e => setLoupeMode(e.target.checked));
$('#loupe-close')?.addEventListener('click', () => setLoupeMode(false));
document.querySelectorAll('#loupe-bar button[data-loupe]').forEach(btn => {
  btn.addEventListener('click', () => setLoupeMode(true, btn.dataset.loupe));
});
if (loupeHandle) {
  let dragging = false, offX = 0, offY = 0;
  loupeHandle.addEventListener('pointerdown', e => {
    dragging = true;
    offX = e.clientX - state.loupe.x;
    offY = e.clientY - state.loupe.y;
    loupeHandle.setPointerCapture(e.pointerId);
    e.stopPropagation();
  });
  loupeHandle.addEventListener('pointermove', e => {
    if (!dragging) return;
    state.loupe.x = e.clientX - offX;
    state.loupe.y = e.clientY - offY;
    syncLoupeHandle();
    loop.wake();
  });
  const endDrag = () => { dragging = false; };
  loupeHandle.addEventListener('pointerup', endDrag);
  loupeHandle.addEventListener('pointercancel', endDrag);
  loupeHandle.addEventListener('keydown', e => {
    const step = e.shiftKey ? 40 : 18;
    if (e.key === 'ArrowLeft') { state.loupe.x -= step; syncLoupeHandle(); loop.wake(); e.preventDefault(); }
    if (e.key === 'ArrowRight') { state.loupe.x += step; syncLoupeHandle(); loop.wake(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { state.loupe.y -= step; syncLoupeHandle(); loop.wake(); e.preventDefault(); }
    if (e.key === 'ArrowDown') { state.loupe.y += step; syncLoupeHandle(); loop.wake(); e.preventDefault(); }
  });
}

// ---------- 1929 Trolley & Disappearing City ----------
function openNewsPin(pin) {
  $('#news-date').textContent = pin.date;
  $('#news-headline').textContent = pin.headline;
  $('#news-body').textContent = pin.body;
  $('#news-card').hidden = false;
  $('#news-close').focus();
}
function closeNewsCard(restoreFocus = false) {
  $('#news-card').hidden = true;
  if (restoreFocus && !$('#history-bar').hidden) $('#history-scrub')?.focus();
}
$('#news-close')?.addEventListener('click', () => closeNewsCard(true));

const NEWS_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><line x1="4.5" y1="5" x2="11.5" y2="5" stroke="currentColor" stroke-width="1.4"/><line x1="4.5" y1="8" x2="8.5" y2="8" stroke="currentColor" stroke-width="1.2"/><line x1="4.5" y1="10.8" x2="11.5" y2="10.8" stroke="currentColor" stroke-width="1.2"/><rect x="9.6" y="7" width="2" height="2" fill="currentColor"/></svg>';

function drawNewspaperPins() {
  for (const m of state.history.markers) map.removeLayer(m);
  state.history.markers = [];
  if (!state.history.on || !map._loaded) return;
  for (const pin of NEWSPAPER_PINS) {
    const [x, y] = latLonToPx(state.angle, pin.lat, pin.lon, pin.h);
    if (!onMap(state.angle, x, y)) continue;
    const icon = L.divIcon({
      className: 'news-pin-wrap', iconSize: [0, 0],
      html: `<button type="button" class="news-pin" title="${esc(pin.headline)}" aria-label="${pin.year}: ${esc(pin.headline)}">${NEWS_SVG}</button>`,
    });
    const m = L.marker(toLL(x, y), { icon, keyboard: false, zIndexOffset: 560 }).addTo(map);
    m.on('click', () => openNewsPin(pin));
    state.history.markers.push(m);
  }
}
function setHistoryYear(year) {
  const y = Math.max(1880, Math.min(2026, Math.round(Number(year) || 1929)));
  state.history.year = y;
  if ($('#history-year')) $('#history-year').textContent = y >= 2026 ? 'Today' : String(y);
  if ($('#history-scrub')) $('#history-scrub').value = String(y);
  document.querySelectorAll('#history-bar .history-presets button').forEach(btn => {
    btn.setAttribute('aria-pressed', String(Number(btn.dataset.year) === y));
  });
  saveHash();
  loop.wake();
}
async function setHistoryMode(on, year = null) {
  state.history.on = !!on;
  if ($('#show-history')) $('#show-history').checked = state.history.on;
  if (state.history.on) {
    panels.closeOthers('history');
    if (state.showEras) setEraMode(false);
    $('#history-bar').hidden = false;
    if (!bldg.index) await buildingIndex();
    loadParcelEras();
    setHistoryYear(year ?? state.history.year);
    drawNewspaperPins();
    if (map.getZoom() < -3.5) map.setZoom(-2.0, { animate: false });
    loop.wake();
  } else {
    $('#history-bar').hidden = true;
    closeNewsCard();
    drawNewspaperPins();
    saveHash();
    if (!state.loupe.on && !state.plow) toysCtx.clearRect(0, 0, innerWidth, innerHeight);
  }
}
$('#show-history')?.addEventListener('change', e => setHistoryMode(e.target.checked));
$('#history-close')?.addEventListener('click', () => setHistoryMode(false));
$('#history-scrub')?.addEventListener('input', e => setHistoryYear(Number(e.target.value)));
document.querySelectorAll('#history-bar .history-presets button').forEach(btn => {
  btn.addEventListener('click', () => setHistoryYear(Number(btn.dataset.year)));
});
$('#history-share')?.addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}#y=${state.history.year}`;
  const how = await shareLink(url);
  toast(how === 'copied' ? `Copied #y=${state.history.year} time machine link` : url);
});

// ---------- Peephole Duel (Daily + Create-a-Crop) ----------
function clearPeepMarker() {
  if (state.peep?.marker) { map.removeLayer(state.peep.marker); state.peep.marker = null; }
}
function setPeepTab(tab) {
  if (!state.peep) return;
  state.peep.tab = tab;
  $('#peep-tab-play').setAttribute('aria-pressed', String(tab === 'play'));
  $('#peep-tab-make').setAttribute('aria-pressed', String(tab === 'make'));
  $('#peep-play-pane').hidden = tab !== 'play';
  $('#peep-make-pane').hidden = tab !== 'make';
  if (tab === 'make') $('#fix-aim').hidden = false;
  else if ($('#mklist').hidden && $('#fix').hidden) $('#fix-aim').hidden = true;
}
async function capturePeepholeSource(ch) {
  const prevCenter = map.getCenter(), prevZoom = map.getZoom(), prevAngle = state.angle;
  const saved = { angle: prevAngle, center: prevCenter, zoom: prevZoom };
  if (ch.a !== state.angle) showAngle(ch.a, [ch.x, ch.y], ch.z);
  else map.setView(toLL(ch.x, ch.y), ch.z, { animate: false });
  await new Promise(r => setTimeout(r, 320));
  let src = null;
  try { src = await captureBaseCanvas(snapshotOpts('')); } catch { src = null; }
  // Fallback architectural vector crop when local server has no /tiles/ CORS proxy
  if (!src) {
    if (!bldg.index) await buildingIndex().catch(() => null);
    const c = document.createElement('canvas');
    c.width = 480; c.height = 480;
    const g = c.getContext('2d');
    const bg = g.createRadialGradient(240, 240, 10, 240, 240, 240);
    bg.addColorStop(0, '#5a7d66'); bg.addColorStop(1, '#2b4757');
    g.fillStyle = bg; g.fillRect(0, 0, 480, 480);
    const { P } = screenProjection();
    const ox = innerWidth / 2 - 240, oy = innerHeight / 2 - 240;
    if (bldg.index) {
      for (const b of bldg.index.list) {
        const [sx, sy] = P(b.ring[0][0], b.ring[0][1], b.top);
        if (sx - ox < -40 || sy - oy < -40 || sx - ox > 520 || sy - oy > 520) continue;
        g.beginPath();
        b.ring.forEach(([e, n], idx) => {
          const [px, py] = P(e, n, b.top);
          if (idx === 0) g.moveTo(px - ox, py - oy); else g.lineTo(px - ox, py - oy);
        });
        g.closePath();
        g.fillStyle = '#d9b589';
        g.fill();
        g.strokeStyle = '#25313a';
        g.lineWidth = 1.2;
        g.stroke();
      }
    }
    src = c;
  }
  // Hide the exact location by jumping out to overview on Angle 0
  if (saved.angle !== state.angle) showAngle(0, latLonToPx(0, 44.4765, -73.214, 32), -2.5);
  else map.setView(toLL(...latLonToPx(state.angle, 44.4765, -73.214, 32)), -2.5, { animate: false });
  return src;
}
async function startPeephole(spec = 'daily') {
  panels.closeOthers('peep');
  closePlacesList();
  clearPeepMarker();
  let ch = null;
  if (spec && typeof spec === 'object') ch = spec;
  else if (spec && spec !== 'daily') ch = decodePeephole(spec);
  if (!ch) ch = dailyPeepholeChallenge();

  state.peep = {
    tab: 'play',
    challenge: ch,
    targetEnu: peepholeTargetEnu(ch),
    tries: 0,
    badges: [],
    done: false,
    won: false,
    source: null,
    marker: null,
  };
  $('#peep-bar').hidden = false;
  setPeepTab('play');
  $('#peep-label').textContent = ch.daily ? `Daily Peephole · ${ch.dateKey}` : 'Custom Peephole Duel';
  $('#peep-tries').textContent = 'Try 1 / 3';
  $('#peep-hint').hidden = !ch.hint;
  $('#peep-hint').textContent = ch.hint ? `Clue: ${ch.hint}` : '';
  $('#peep-feedback').textContent = 'Snapping 180px peephole crop...';
  $('#peep-done').hidden = true;
  renderPeepholeCrop($('#peep-crop'), null, PEEPHOLE_APERTURES[0], ch.hint ? 'Loading crop...' : 'Peephole');

  const src = await capturePeepholeSource(ch);
  if (!state.peep) return;
  state.peep.source = src;
  renderPeepholeCrop($('#peep-crop'), src, PEEPHOLE_APERTURES[0], ch.hint || 'Guess the spot');
  $('#peep-feedback').textContent = 'Tap the map where this 180px circle came from.';
}
function handlePeepGuess(latlng) {
  const p = state.peep;
  if (!p || p.done || p.tab !== 'play') return;
  const [px, py] = toPx(latlng);
  const guessEnu = pxToEnu(state.angle, px, py, groundU(state.angle, px, py, streetPts));
  p.tries++;
  const res = evaluatePeepholeGuess(p.targetEnu, guessEnu, p.tries);
  p.badges.push(res.badge);
  p.lastDist = res.distM;
  clearPeepMarker();
  const [mx, my] = res.done ? [p.challenge.x, p.challenge.y] : [px, py];
  const lbl = res.hit ? `Found (${res.distM}m)` : res.done ? (p.challenge.name || 'Target spot') : `${res.distM}m ${res.dir}`;
  const icon = L.divIcon({ className: 'pin', html: `<span class="pin-dot"></span><span class="pin-label">${esc(lbl)}</span>`, iconSize: [0, 0] });
  p.marker = L.marker(toLL(mx, my), { icon, interactive: false }).addTo(map);
  $('#peep-feedback').textContent = res.message;
  if (res.done) {
    p.done = true;
    p.won = res.hit;
    $('#peep-tries').textContent = res.hit ? 'Solved!' : 'Finished';
    $('#peep-grid').textContent = p.badges.join(' ');
    $('#peep-done').hidden = false;
    renderPeepholeCrop($('#peep-crop'), p.source, PEEPHOLE_APERTURES[2], p.challenge.name || 'Revealed');
    if (res.hit) audio.playChime();
  } else {
    $('#peep-tries').textContent = `Try ${p.tries + 1} / 3`;
    renderPeepholeCrop($('#peep-crop'), p.source, res.nextAperture, p.challenge.hint || 'Widened view');
  }
}
function closePeephole(restoreFocus = false) {
  clearPeepMarker();
  state.peep = null;
  $('#peep-bar').hidden = true;
  if ($('#mklist').hidden && $('#fix').hidden) $('#fix-aim').hidden = true;
  if (restoreFocus) $('#places-btn').focus();
}
$('#peep-open')?.addEventListener('click', () => startPeephole('daily'));
$('#peep-close')?.addEventListener('click', () => closePeephole(true));
$('#peep-tab-play')?.addEventListener('click', () => setPeepTab('play'));
$('#peep-tab-make')?.addEventListener('click', () => setPeepTab('make'));
$('#peep-again')?.addEventListener('click', () => {
  const spot = PEEPHOLE_SPOTS[Math.floor(Math.random() * PEEPHOLE_SPOTS.length)];
  const [x, y] = latLonToPx(spot.angle, spot.lat, spot.lon, spot.h);
  startPeephole({ daily: false, name: spot.name, a: spot.angle, x: Math.round(x), y: Math.round(y), z: spot.zoom, hint: spot.hint });
});
$('#peep-share')?.addEventListener('click', async () => {
  const p = state.peep;
  if (!p) return;
  const code = encodePeephole(p.challenge);
  const shareUrl = `${location.origin}${location.pathname}#peep=${p.challenge.daily ? 'daily' : code}`;
  const text = formatPeepholeScorecard({ daily: p.challenge.daily, dateKey: p.challenge.dateKey, badges: p.badges, won: p.won, distM: p.lastDist || 0, url: shareUrl });
  const how = await shareLink(text);
  toast(how === 'copied' ? 'Peephole scorecard copied!' : 'Scorecard ready');
});
$('#peep-snap-link')?.addEventListener('click', async () => {
  const [x, y] = toPx(map.getCenter());
  const code = encodePeephole({ a: state.angle, x, y, z: map.getZoom(), hint: $('#peep-make-hint').value });
  if (!code) return;
  const url = `${location.origin}${location.pathname}#peep=${code}`;
  $('#peep-url').value = url;
  $('#peep-url').hidden = false;
  const how = await shareLink(url);
  toast(how === 'copied' ? 'Custom Peephole link copied!' : 'Challenge link ready');
});
$('#peep-test-own')?.addEventListener('click', () => {
  const [x, y] = toPx(map.getCenter());
  startPeephole({ daily: false, a: state.angle, x: Math.round(x), y: Math.round(y), z: map.getZoom(), hint: $('#peep-make-hint').value });
});

// ---------- Snowplow Scramble (90s Daily Blizzard Traffic Toy) ----------
function updatePlowHud() {
  const pl = state.plow;
  if (!pl) return;
  $('#plow-timer').textContent = `${Math.ceil(pl.timeLeft)}s`;
  $('#plow-score').textContent = `${pl.score} pts`;
  $('#plow-unstuck').textContent = `${pl.unstuck} unstuck`;
  $('#plow-lanes').textContent = `${pl.lanesCleared} lanes`;
  $('#plow-waves').textContent = `${pl.greenWaveCount} green waves`;
  if (pl.done) {
    $('#plow-status').textContent = `Time's up! Unstuck ${pl.unstuck} commuters (${pl.score} pts).`;
    $('#plow-share').hidden = false;
    setPlowDragActive(false);
  }
}
function setPlowDragActive(on) {
  state.plowDrag = !!on && !!state.plow && !state.plow.done;
  toysCanvas.classList.toggle('plow-drag', state.plowDrag);
  const btn = $('#plow-toggle-drag');
  if (btn) {
    btn.setAttribute('aria-pressed', String(state.plowDrag));
    btn.textContent = state.plowDrag ? 'Plow Active' : 'Pan Map';
  }
}
async function startSnowplow(dateKey = stormDateKey()) {
  panels.closeOthers('plow');
  closePlacesList();
  const key = dateKey === 'daily' ? stormDateKey() : dateKey;
  state.plowDateKey = key;
  $('#plow-bar').hidden = false;
  $('#plow-label').textContent = `Snowplow Scramble · ${key}`;
  $('#plow-status').textContent = 'Loading Burlington street graph...';
  $('#plow-share').hidden = true;
  // Switch into winter snow atmosphere for the blizzard scramble
  const snowRadio = document.querySelector('input[name=wx][value=snow]');
  if (snowRadio) { snowRadio.checked = true; state.weatherMode = 'snow'; applySky(); }
  const [cx, cy] = latLonToPx(state.angle, 44.4772, -73.2132, 34);
  map.setView(toLL(cx, cy), -1.25, { animate: false });
  try {
    const graph = await loadRoadGraph();
    const [ce, cn] = pxToEnu(state.angle, cx, cy, GROUND_U);
    state.plow = createSnowplowState(graph, [ce, cn], dailyStormSeed(key));
    $('#plow-status').textContent = 'Drag across snowdrifts to plow lanes and unstick GMT buses!';
    setPlowDragActive(true);
    updatePlowHud();
    loop.wake();
  } catch {
    toast('Could not load street graph for Snowplow Scramble');
    closeSnowplow();
  }
}
function closeSnowplow(restoreFocus = false) {
  state.plow = null;
  setPlowDragActive(false);
  $('#plow-bar').hidden = true;
  if (!state.loupe.on && !state.history.on) toysCtx.clearRect(0, 0, innerWidth, innerHeight);
  if (restoreFocus) $('#places-btn').focus();
}
$('#plow-open')?.addEventListener('click', () => startSnowplow('daily'));
$('#plow-close')?.addEventListener('click', () => closeSnowplow(true));
$('#plow-restart')?.addEventListener('click', () => startSnowplow(state.plowDateKey || 'daily'));
$('#plow-toggle-drag')?.addEventListener('click', () => setPlowDragActive(!state.plowDrag));
$('#plow-share')?.addEventListener('click', async () => {
  if (!state.plow) return;
  const url = `${location.origin}${location.pathname}#storm=${state.plowDateKey || stormDateKey()}`;
  const text = formatSnowplowScorecard({
    dateKey: state.plowDateKey || stormDateKey(),
    score: state.plow.score,
    unstuck: state.plow.unstuck,
    lanesCleared: state.plow.lanesCleared,
    greenWaveCount: state.plow.greenWaveCount,
    url,
  });
  const how = await shareLink(text);
  toast(how === 'copied' ? 'Snowplow Scramble score copied!' : 'Scorecard ready');
});
{
  let plowing = false;
  const sweepClient = (clientX, clientY) => {
    if (!state.plow || state.plow.done) return;
    const rect = toysCanvas.getBoundingClientRect();
    const ll = map.containerPointToLatLng([clientX - rect.left, clientY - rect.top]);
    const [px, py] = toPx(ll);
    const [e, n] = pxToEnu(state.angle, px, py, GROUND_U);
    const res = plowSweep(state.plow, e, n);
    if (res.greenWave) {
      $('#plow-status').textContent = 'Bus Green Wave! +35 bonus pts!';
      audio.playChime();
    } else if (res.unstuckNow > 0) {
      $('#plow-status').textContent = `Cleared! ${res.unstuckNow} commuter${res.unstuckNow > 1 ? 's' : ''} back on the road.`;
    }
    updatePlowHud();
  };
  toysCanvas.addEventListener('pointerdown', e => {
    if (!state.plowDrag) return;
    plowing = true;
    toysCanvas.setPointerCapture(e.pointerId);
    sweepClient(e.clientX, e.clientY);
  });
  toysCanvas.addEventListener('pointermove', e => { if (plowing && state.plowDrag) sweepClient(e.clientX, e.clientY); });
  const endPlow = () => { plowing = false; };
  toysCanvas.addEventListener('pointerup', endPlow);
  toysCanvas.addEventListener('pointercancel', endPlow);
}

// ---------- Two-Way Living Portal: Drop a Bottle / Crate ----------
let bottleKind = 'bottle';
function buildCurrentBottleUrl() {
  const [x, y] = map._loaded ? toPx(map.getCenter()) : [0, 0];
  const u = map._loaded ? towns.groundAt(state.angle, x, y) : GROUND_U;
  return bottleDropUrl({ angle: state.angle, x, y, u, message: $('#bottle-msg').value, kind: bottleKind, extra: currentPortalExtra() });
}
function syncBottleModal() {
  $('#bottle-kind-bottle').setAttribute('aria-pressed', String(bottleKind === 'bottle'));
  $('#bottle-kind-drop').setAttribute('aria-pressed', String(bottleKind === 'drop'));
  $('#bottle-launch').href = buildCurrentBottleUrl();
}
function openBottleModal() {
  panels.closeOthers('bottle');
  const host = $('#bottle-presets');
  if (host && !host.children.length) {
    for (const msg of BOTTLE_PRESETS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = msg;
      b.addEventListener('click', () => { $('#bottle-msg').value = msg; syncBottleModal(); });
      host.appendChild(b);
    }
  }
  if (!$('#bottle-msg').value.trim()) $('#bottle-msg').value = BOTTLE_PRESETS[0];
  syncBottleModal();
  $('#bottle-modal').hidden = false;
  $('#bottle-close').focus();
}
function closeBottleModal(restoreFocus = false) {
  $('#bottle-modal').hidden = true;
  if (restoreFocus) $('#layers-btn').focus();
}
$('#bottle-open')?.addEventListener('click', openBottleModal);
$('#bottle-close')?.addEventListener('click', () => closeBottleModal(true));
$('#bottle-kind-bottle')?.addEventListener('click', () => { bottleKind = 'bottle'; syncBottleModal(); });
$('#bottle-kind-drop')?.addEventListener('click', () => { bottleKind = 'drop'; syncBottleModal(); });
$('#bottle-msg')?.addEventListener('input', syncBottleModal);
$('#bottle-copy')?.addEventListener('click', async () => {
  const url = buildCurrentBottleUrl();
  const how = await shareLink(url);
  toast(how === 'copied' ? 'Lake Effect drop link copied!' : 'Drop link ready');
});

// ---------- Live Vermont Moment Preview Pills & Night Owl Stamp Card ----------
function setMomentPreview(m) {
  state.moment = moments.forced = m || null;
  if (state.moment && !moments.on) { moments.on = true; $('#show-moments').checked = true; }
  document.querySelectorAll('.moment-pills button[data-moment]').forEach(btn => {
    btn.setAttribute('aria-pressed', String((btn.dataset.moment || null) === state.moment));
  });
  if (state.moment === 'aurora' || state.moment === 'arthop' || state.moment === 'firepits') {
    state.timeMode = 'night';
    const r = document.querySelector('input[name=time][value=night]');
    if (r) r.checked = true;
  } else if (state.moment === 'eclipse' || state.moment === 'squall') {
    state.timeMode = 'live';
    const r = document.querySelector('input[name=time][value=live]');
    if (r) r.checked = true;
  }
  applySky();
  saveHash();
  updateFlyBtvLink();
}
document.querySelectorAll('.moment-pills button[data-moment]').forEach(btn => {
  btn.addEventListener('click', () => setMomentPreview(btn.dataset.moment || null));
});

function renderNightOwlMenu() {
  const stamps = loadNightOwlStamps();
  const prog = nightOwlProgress(stamps);
  const cnt = $('#owl-count');
  if (cnt) cnt.textContent = `${prog.count} / ${prog.total}`;
  const host = $('#owl-picks');
  if (!host) return;
  host.textContent = '';
  const shortLabels = {
    firepits: 'ONE Firepits',
    arthop: 'Art Hop',
    kayaks: 'Lantern Kayaks',
    drums: 'Drum Circle',
  };
  for (const v of NIGHT_OWL_VIGNETTES) {
    const got = stamps.includes(v.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = got ? 'stamped' : '';
    b.textContent = `${got ? '★ ' : '○ '}${shortLabels[v.id] || v.name}`;
    b.title = v.name;
    b.addEventListener('click', () => {
      closePlacesList();
      state.timeMode = 'night';
      const nr = document.querySelector('input[name=time][value=night]');
      if (nr) nr.checked = true;
      if (!moments.on) { moments.on = true; $('#show-moments').checked = true; }
      applySky();
      const [x, y] = latLonToPx(state.angle, v.lat, v.lon, v.h);
      map.flyTo(toLL(x, y), -1.0, { duration: 0.9 });
      const res = stampNightOwl(v.id);
      renderNightOwlMenu();
      const p = nightOwlProgress(res.stamps);
      toast(res.added ? `Night Owl stamped: ${v.name} (${p.count}/${p.total})` : `${v.name} (${p.count}/${p.total})`);
      if (res.added) audio.playChime();
    });
    host.appendChild(b);
  }
}
renderNightOwlMenu();

// Register all exclusive panels with PanelManager (registration order = Escape dismissal priority)
panels.register('news', { isOpen: () => !$('#news-card').hidden, close: r => closeNewsCard(r) });
panels.register('towns', { isOpen: () => !$('#town-list').hidden, close: r => closeTowns(r) });
panels.register('studio', { isOpen: () => !$('#studio').hidden, close: r => closeStudio(r) });
panels.register('bottle', { isOpen: () => !$('#bottle-modal').hidden, close: r => closeBottleModal(r) });
panels.register('place', { isOpen: () => !$('#place').hidden, close: r => closePlace(r) });
panels.register('bldg', { isOpen: () => !$('#bldg').hidden || $('#map').classList.contains('looking'), close: r => closeBuilding(r) });
panels.register('mklist', { isOpen: () => !$('#mklist').hidden, close: r => showMaker(false, r) });
panels.register('fix', { isOpen: () => !$('#fix').hidden, close: r => hideFix(r) });
panels.register('about', { isOpen: () => !$('#about').hidden, close: r => showAbout(false, r) });
panels.register('placesList', { isOpen: () => !$('#places-list').hidden, close: r => closePlacesList(r) });
panels.register('layers', { isOpen: () => !$('#layers').hidden, close: r => closeLayers(r) });
panels.register('tools', { isOpen: () => !!controlsEl?.classList.contains('tools-open'), close: r => setToolsOpen(false, r) });
panels.register('tour', { isOpen: () => !$('#tour-bar').hidden, close: r => closeTour(r) });
panels.register('hunt', { isOpen: () => !$('#hunt-bar').hidden, close: r => closeHunt(r) });
panels.register('peep', { isOpen: () => !$('#peep-bar').hidden, close: r => closePeephole(r) });
panels.register('plow', { isOpen: () => !$('#plow-bar').hidden, close: r => closeSnowplow(r) });
panels.register('history', { isOpen: () => !$('#history-bar').hidden, close: () => setHistoryMode(false), exclusive: false });
panels.register('era', { isOpen: () => !$('#era-bar').hidden, close: () => setEraMode(false), exclusive: false });
panels.register('vlist', { isOpen: () => !$('#vlist').hidden, close: () => closeVisitorList(), exclusive: false });

addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (panels.handleEscape()) return;
    if (state.loupe.on) { setLoupeMode(false); return; }
    if (state.follow) { stopFollow(); return; }
  }
  if (e.target.closest('textarea, select, [contenteditable]') || (e.target.matches('input') && !/^(checkbox|radio|button|submit|range)$/.test(e.target.type))) return;
  if (e.key === '?') { showAbout($('#about').hidden); return; }
  if (e.key === 'r' || e.key === ']') rotate(1);
  if (e.key === 'R' || e.key === '[') rotate(-1);
  if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
});

// ---------- boot ----------
async function loadManifest() {
  if (!TILE_BASE) return null;
  if (window.ISO_CONFIG.manifest) return window.ISO_CONFIG.manifest;
  try { const r = await fetch('manifest.json', { cache: 'no-cache' }); return r.ok ? await r.json() : null; } catch { return null; }
}

(async function boot() {
  const initialHash = location.hash;
  const wantFix = new URLSearchParams(initialHash.slice(1)).has('fix');
  const listCode = readList(initialHash);
  const initScrub = readScrub(initialHash);
  const initSeason = readSeason(initialHash);
  const initWeather = readWeather(initialHash);
  const initFollow = readFollow(initialHash);
  const initHunt = readHunt(initialHash);
  const initHistoryYear = readHistoryYear(initialHash);
  const initPeep = readPeephole(initialHash);
  const initStorm = readStorm(initialHash);
  const initLoupe = readLoupe(initialHash);
  const initGull = readGullPath(initialHash);

  state.manifest = await loadManifest();
  if (places.list.length) offerPlaces();
  const any = state.manifest && state.manifest.angles && state.manifest.angles.some(Boolean);
  $('#drawing').hidden = !!any;
  const h = readViewHash(initialHash);
  if (h && h.t !== 'live') { state.timeMode = h.t; document.querySelector(`input[name=time][value=${h.t}]`).checked = true; }
  state.moment = moments.forced = readMoment(initialHash);
  if (state.moment && !moments.on) { moments.on = true; $('#show-moments').checked = true; }
  const nightMoments = ['fireworks', 'holiday', 'aurora', 'arthop', 'firepits'];
  if (state.moment && nightMoments.includes(state.moment) && !(h && h.t !== 'live')) {
    state.timeMode = 'night';
    $('input[name=time][value=night]').checked = true;
  }
  document.querySelectorAll('.moment-pills button[data-moment]').forEach(btn => {
    btn.setAttribute('aria-pressed', String((btn.dataset.moment || null) === state.moment));
  });
  if (initSeason !== 'auto') {
    state.seasonMode = initSeason;
    const seRadio = document.querySelector(`input[name=season][value=${initSeason}]`);
    if (seRadio) seRadio.checked = true;
  }
  if (initWeather !== 'live') {
    state.weatherMode = initWeather;
    const wxRadio = document.querySelector(`input[name=wx][value=${initWeather}]`);
    if (wxRadio) wxRadio.checked = true;
  }
  if (h) showAngle(h.a, [h.x, h.y], h.z);
  else {
    showAngle(listCode ? listAngle(initialHash) : 0, null);
    if (any) {
      const [lat, lon, u, z] = state.moment === 'fireworks' ? [...FW_SITE, 200, -1.75]
        : state.moment === 'champ' ? [...CHAMP_SPOTS[0], 0, -1.25]
        : state.moment === 'arthop' ? [44.4648, -73.2142, 32, -1.5]
        : state.moment === 'firepits' ? [44.4864, -73.2136, 36, -1.5]
        : [44.4759, -73.2160, 32, -2.5];
      const [x, y] = latLonToPx(state.angle, lat, lon, u);
      map.setView(toLL(x, y), z, { animate: false });
    } else {
      map.fitBounds(L.latLngBounds(grid.angles[state.angle].region.map(([x, y]) => toLL(x, y))), { padding: [40, 40], animate: false });
    }
  }
  if (initGull) {
    state.gullPath = initGull;
    moments.setGullPath(initGull);
    const mid = initGull[Math.floor(initGull.length / 2)];
    if (!h && mid) {
      const [gx, gy] = enuToPx(state.angle, mid.e, mid.n, GROUND_U + mid.alt);
      map.setView(toLL(gx, gy), -1.25, { animate: false });
    }
  }
  if (initScrub != null && state.timeMode === 'live') {
    setScrubMinutes(initScrub, true);
  }
  if (wantFix) { saveHash(); showFix(true); }
  if (listCode && showVisitorList(listCode, !h)) track('list_opened', { items: vlist.list.items.length });
  else if (listCode) toast('This list link looks cut short: ask for it again');
  if (initHistoryYear != null && !wantFix && !listCode) {
    setHistoryMode(true, initHistoryYear);
  }
  if (initLoupe && !wantFix) {
    setLoupeMode(true, initLoupe);
  }
  if (initPeep && !wantFix && !listCode) {
    startPeephole(initPeep);
  } else if (initStorm && !wantFix && !listCode) {
    startSnowplow(initStorm);
  } else if (initHunt && !wantFix && !listCode) {
    if (initHunt === 'daily') startHunt({ daily: true });
    else { selectedHuntTheme = initHunt; renderHuntMenu(); startHunt({ daily: false, theme: initHunt }); }
  }
  if (initFollow && !wantFix && !initHunt && !initPeep && !initStorm) {
    // Try immediately (works for boats right away), and retry briefly while transit/planes load
    let tries = 0;
    const tryFollow = () => {
      if (state.follow || tries++ > 20) return;
      if (!launchRideAlong(initFollow, true)) setTimeout(tryFollow, 400);
    };
    tryFollow();
  }
  if (!state.layer || !state.layer.isLoading()) afterTiles.open();
  setPaper();
  nameTown();
  if (state.scrubMin == null) syncSliderCss(currentBurlingtonMinutes());
  updateFlyBtvLink();
  refreshWeather();
  afterNames.then(refreshVermontLive);
  $('#sun').textContent = `Sunset ${sunset().toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })}`;
  window.__iso = {
    map, state, rotate, goTo, towns, jumpToTown, toPx, onMap, latLonToPx,
    buses, planes, cars, closeup, lights, labels, moments, water, places, audio, loop, panels,
    snapshot, applySky, updateFlyBtvLink, startTour, startHunt, launchRideAlong,
    setEraMode, setEraYear, stopFollow, setHistoryMode, setHistoryYear, setLoupeMode,
    startPeephole, startSnowplow, openBottleModal, setMomentPreview,
  };
})();

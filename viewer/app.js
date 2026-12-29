import L from 'leaflet';
import { inPoly } from './inpoly.js';
import { unpackNames } from './names.js';
import grid from './grid-lite.json';
import extGrid from './ext-lite.json';
import { latLonToPx, llaToEnu, pxToEnu, enuToPx, enuToLla, GRID, GROUND_U } from './geo.js';
import { nightFactor, fetchWeather, sunset } from './sky.js';
import { WeatherFX } from './fx.js';
import { BusLayer, burlingtonClock } from './transit.js';
import { PlaneLayer } from './planes.js';
import { LabelLayer } from './labels.js';
import { CarLayer } from './traffic.js';
import { LightLayer, litShare } from './lights.js';
import { correction } from './fix.js';
import { groundU, indexBuildings, hitBuilding, lookupPoint, describeBuilding } from './buildings.js';
import { encodeList, decodeList, LINK_MAX, LIMITS } from './lists.js';
import { viewHash, readViewHash, readList, listAngle, readMoment, shareLink, snapshot, deliver } from './share.js';
import { MomentLayer, groundSnow, fetchSnowDepth, FW_SITE, CHAMP_SPOTS } from './moments.js';
import { initTracking, track } from './track.js';
import { afterTiles, afterNames } from './later.js';
import { again, retryTiles } from './retry.js';

initTracking(undefined, afterNames);
// neither wait is open-ended: 8 seconds for the first tiles, then 8 more for the names, whatever goes wrong
setTimeout(afterTiles.open, 8000);
afterTiles.then(() => setTimeout(afterNames.open, 8000));

const TILE_BASE = (window.ISO_CONFIG && window.ISO_CONFIG.tileBase) || '';
const $ = s => document.querySelector(s);

const state = {
  angle: 0, manifest: null, layer: null, detail: null, outline: null,
  timeMode: 'live', weatherMode: 'live', weather: null, marker: null, snowDepth: null, moment: null,
};

// ---------- map ----------
const toLL = (x, y) => L.latLng(-y, x);
const toPx = ll => [ll.lng, -ll.lat];

const map = L.map('map', {
  crs: L.CRS.Simple, minZoom: -6.5, maxZoom: 3, zoomSnap: 0.25, zoomDelta: 0.5,
  wheelPxPerZoomLevel: 90, zoomControl: false, attributionControl: false, inertia: true,
  maxBoundsViscosity: 0.8,
});

// the paper grain and night tint sit just over the drawing, the names above them, and the place pins
// (Leaflet's marker pane, 600) on top of all three
map.createPane('snow').style.zIndex = 240;   // snow lying on the ground: lightens the drawing, under the night tint
map.createPane('tint').style.zIndex = 250;
map.createPane('glow').style.zIndex = 300;   // what is lit at night: over the tint, under the names
map.createPane('ink').style.zIndex = 450;
map.getPane('snow').append($('#snowcover'));
map.getPane('tint').append($('#paper'), $('#night'));
map.getPane('glow').append($('#lights'));
map.getPane('ink').append($('#labels'));
// Leaflet moves its panes while dragging; keep the tint fixed to the screen
function pinTint() {
  const p = map.containerPointToLayerPoint([0, 0]);
  map.getPane('tint').style.transform = map.getPane('snow').style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
}
map.on('move zoomend viewreset resize', pinTint);

// New ground drawn beside the map (Shelburne and beyond) is its own set of tiles laid over the map's: the
// manifest lists the published pieces of each view under ext, and ones still being checked under ext_preview,
// which show only to a link with ?ext.
function extFor(a) {
  const m = state.manifest || {};
  const preview = new URLSearchParams(location.search).has('ext');
  const live = (m.ext && m.ext[a]) || [], checking = (preview && m.ext_preview && m.ext_preview[a]) || [];
  return [...live.filter(e => !checking.some(c => c.area === e.area)), ...checking];   // a link that asks sees the newer one
}
function mapBounds(a) {        // the map's own drawing, without new ground: where its own tiles exist
  const g = grid.angles[a];
  return L.latLngBounds(toLL(g.x0, g.y1), toLL(g.x1, g.y0));
}
function angleBounds(a) {
  const g = grid.angles[a];
  let [x0, y0, x1, y1] = [g.x0, g.y0, g.x1, g.y1];
  for (const { bounds: b } of extFor(a)) [x0, y0, x1, y1] = [Math.min(x0, b[0]), Math.min(y0, b[1]), Math.max(x1, b[2]), Math.max(y1, b[3])];
  return L.latLngBounds(toLL(x0, y1), toLL(x1, y0));
}
// One layer of the drawing's tiles: the map's own, a piece of new ground, or an area at double detail.
// `more` holds what that kind of layer does differently.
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

// Areas drawn at double detail are one more zoom level that exists only inside their bounds: a second layer
// over the ordinary one, shown once you are past the ordinary drawing's own size. The manifest lists the
// published ones under x2; ones still being checked are under x2_preview and show only to a link with ?x2.
function detailFor(a) {
  const m = state.manifest || {};
  const preview = new URLSearchParams(location.search).has('x2');
  return (preview && m.x2_preview && m.x2_preview[a]) || (m.x2 && m.x2[a]) || null;   // a link that asks sees the newer one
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
  // aim the map before the new side's tiles are asked for: a layer added first asks for the tiles around the
  // old centre, which in the new side's coordinates is somewhere else, and those downloads are wasted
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
    afterTiles.open();   // a side with nothing drawn: no tiles to wait for
    state.outline = L.polygon(grid.angles[a].region.map(([x, y]) => toLL(x, y)), {
      color: '#e7c48b', weight: 1.5, fillColor: '#e7c48b', fillOpacity: 0.08, interactive: false,
    }).addTo(map);
  }
  $('#compass').style.setProperty('--north', `${-GRID.headings[a]}deg`);
  $('#compass').setAttribute('aria-label', `North is ${['to the left', 'down', 'to the right', 'up'][a]}`);
  if (state.marker) placeMarker(state.marker.lat, state.marker.lon, state.marker.label);
  applySky();
  labels.draw();
  cars.aim();
  if (places.list.length) drawPlaces();
  drawVisitorPins();
  drawBuildingOutline();
  saveHash();
}

function rotate(dir) {
  const [x, y] = toPx(map.getCenter());
  const [e, n] = pxToEnu(state.angle, x, y, GROUND_U);
  const a = (state.angle + dir + 4) % 4;
  track('map_rotated', { angle: a, direction: dir < 0 ? 'left' : 'right' });
  const [nx, ny] = enuToPx(a, e, n, GROUND_U);
  const was = drawnAt(state.angle, x, y);
  document.body.classList.add('turning');
  setTimeout(() => document.body.classList.remove('turning'), 260);
  showAngle(a, [nx, ny]);
  // new ground is drawn one side at a time: turning to a side it has not reached yet shows an empty map,
  // which looks like tiles that failed to load unless the map says what it is
  if (was && !drawnAt(a, nx, ny)) toast('This part is not drawn from this side yet');
}
// is there drawing under this spot in this view: the map's own, or new ground beside it
function drawnAt(a, x, y) {
  return inRegion(a, x, y) || extFor(a).some(({ bounds: b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]);
}

// ---------- hash (shareable view) ----------
function saveHash() {
  if (!map._loaded) return;
  const [x, y] = toPx(map.getCenter());
  history.replaceState(null, '', viewHash({ angle: state.angle, x, y, zoom: map.getZoom(), time: state.timeMode, moment: state.moment, list: vlist.code }));
}
map.on('moveend', saveHash);
// the paper grain shows more the further past the drawing's own resolution (zoom 0) you go
const setPaper = () => document.documentElement.style.setProperty('--paper', Math.min(1, Math.max(0, (map.getZoom() + 0.5) / 2.5)).toFixed(2));
map.on('zoomend', setPaper);

// ---------- search ----------
let searchCtl;
async function search(q) {
  searchCtl?.abort(); searchCtl = new AbortController();
  const url = new URL('https://nominatim.openstreetmap.org/search');
  const hasArea = name => [0, 1, 2, 3].some(a => extFor(a).some(e => e.area === name));
  const viewbox = hasArea('charlotte-west') ? '-73.34,44.55,-73.02,44.25' : hasArea('essex-core') ? '-73.33,44.55,-73.02,44.36' : '-73.33,44.55,-73.10,44.39';
  url.search = new URLSearchParams({ q, format: 'jsonv2', limit: '6', viewbox, bounded: '1', addressdetails: '0' });
  const r = await fetch(url, { signal: searchCtl.signal, headers: { 'Accept-Language': 'en' } });
  return r.ok ? r.json() : [];
}
function renderResults(list) {
  const ul = $('#results'); ul.innerHTML = '';
  if (!list.length) { ul.hidden = false; ul.innerHTML = '<li class="empty">Nothing found in the area this map covers.</li>'; return; }
  for (const r of list) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    const [name, ...rest] = r.display_name.split(', ');
    b.innerHTML = `<b></b><span></span>`; b.querySelector('b').textContent = name; b.querySelector('span').textContent = rest.slice(0, 3).join(', ');
    b.addEventListener('click', () => { track('place_searched', { via: 'list', found: true }); ul.hidden = true; $('#q').blur(); goTo(+r.lat, +r.lon, name); });
    li.appendChild(b); ul.appendChild(li);
  }
  ul.hidden = false;
}
let debounce;
$('#q').addEventListener('input', e => {
  clearTimeout(debounce);
  const q = e.target.value.trim();
  if (q.length < 3) { $('#results').hidden = true; return; }
  debounce = setTimeout(() => search(q).then(renderResults).catch(() => {}), 350);
});
$('#search').addEventListener('submit', e => { e.preventDefault(); clearTimeout(debounce); const q = $('#q').value.trim(); if (q) search(q).then(l => { track('place_searched', { via: 'enter', found: !!l[0] }); return l; }).then(l => { if (!l[0]) return renderResults([]); $('#results').hidden = true; goTo(+l[0].lat, +l[0].lon, l[0].display_name.split(', ')[0]); }).catch(() => {}); });
document.addEventListener('click', e => { if (!e.target.closest('#search')) $('#results').hidden = true; });

function placeMarker(lat, lon, label) {
  if (state.marker?.layer) map.removeLayer(state.marker.layer);
  const [x, y] = latLonToPx(state.angle, lat, lon, GROUND_U);
  const icon = L.divIcon({ className: 'pin', html: `<span class="pin-dot"></span><span class="pin-label"></span>`, iconSize: [0, 0] });
  const layer = L.marker(toLL(x, y), { icon, interactive: false }).addTo(map);
  layer.getElement().querySelector('.pin-label').textContent = label;
  state.marker = { lat, lon, label, layer };
  return [x, y];
}
function goTo(lat, lon, label) {
  const p = placeMarker(lat, lon, label);
  map.flyTo(toLL(...p), Math.max(map.getZoom(), -1), { duration: 1.1 });
}

// ---------- hand-picked places: a pin and a short note each ----------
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
    // Leaflet's own click: it is not fired when the press turns out to be a drag of the map
    m.on('click', () => openPlace(i, 'pin', m.getElement()?.querySelector('button')));
    m.placeIndex = i;
    places.markers.push(m);
  });
  zoomBand();
  // turning the map rebuilds the pins: keep keyboard focus on the same one
  if (focused != null) document.querySelector(`.place-pin[data-i="${focused}"]`)?.focus();
  labels.draw();
}
function openPlace(i, via, opener) {
  hideFix(); closeBuilding();
  const p = places.list[i];
  places.open = i;
  places.opener = opener || null;
  $('#place h2').textContent = p.name;
  $('#place p').textContent = p.note;
  $('#place').hidden = false;
  closePlacesList();
  $('#place-close').focus();
  track('place_opened', { place: p.name, via });
}
function closePlace() {
  if ($('#place').hidden) return;
  const i = places.open;
  $('#place').hidden = true; places.open = null;
  const back = places.opener?.isConnected ? places.opener : document.querySelector(`.place-pin[data-i="${i}"]`) || $('#places-btn');
  back.focus();
}
function closePlacesList() { $('#places-list').hidden = true; $('#places-btn').setAttribute('aria-expanded', 'false'); }
function closeLayers() { $('#layers').hidden = true; $('#layers-btn').setAttribute('aria-expanded', 'false'); }
function flyToPlace(i) {
  const p = places.list[i];
  const [x, y] = latLonToPx(state.angle, p.lat, p.lon, p.h);
  map.flyTo(toLL(x, y), Math.max(map.getZoom(), -0.5), { duration: 1.1 });
  openPlace(i, 'list', null);
}
// pins show from the overview in; their names once you are close enough to read the streets
function zoomBand() {
  const z = map.getZoom();
  $('#map').classList.toggle('places-far', z < -3.75);
  $('#map').classList.toggle('places-named', z >= -1.25);
}
map.on('zoomend', zoomBand);
// the screen space pins (and their names) take, so street names keep clear of them
function placeBoxes() {
  if ($('#map').classList.contains('places-far')) return [];
  const named = $('#map').classList.contains('places-named');
  return places.markers.map(m => {
    const c = map.latLngToContainerPoint(m.getLatLng());
    const w = named ? 30 + places.list[m.placeIndex].name.length * 7.4 : 20;
    return { x0: c.x - 11, x1: c.x - 11 + w, y0: c.y - 12, y1: c.y + 12 };
  });
}
// a place on ground this visitor is not shown from any side is not offered in the list (asked again once the
// manifest has said which new ground there is)
function offerPlaces() {
  document.querySelectorAll('#places-list li').forEach((li, i) => {
    const p = places.list[i];
    p.offered = [0, 1, 2, 3].some(a => onMap(a, ...latLonToPx(a, p.lat, p.lon, p.h)));
    li.hidden = !p.offered;
  });
}
function setupPlaces(d) {
  places.list = d.places.map(([name, note, lat, lon, h]) => ({ name, note, lat, lon, h }));
  const ul = $('#places-list ul');
  places.list.forEach((p, i) => {
    const li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button'; b.textContent = p.name; b.addEventListener('click', () => flyToPlace(i));
    li.appendChild(b); ul.appendChild(li);
  });
  $('#places-btn').hidden = false;
  offerPlaces();
  drawPlaces();
}
$('#place-close').addEventListener('click', closePlace);
// keyboard: Enter or Space on a focused pin (Leaflet only passes on pointer clicks)
$('#map').addEventListener('keydown', e => {
  const b = e.target.closest?.('.place-pin');
  if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); openPlace(+b.dataset.i, 'pin', b); }
});
$('#show-places').addEventListener('change', drawPlaces);
$('#places-btn').addEventListener('click', () => {
  const l = $('#places-list'); l.hidden = !l.hidden; $('#places-btn').setAttribute('aria-expanded', String(!l.hidden));
  if (!l.hidden) { hideFix(); closeBuilding(); closeLayers(); l.querySelector('button')?.focus(); }
});

// ---------- visitors' lists: shown from a link, made in the ★ panel; the list lives only in the link ----------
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
  $('#hint').hidden = true;   // the list is what this visitor came for
  drawVisitorPins();
  if (fit) {
    const pts = l.items.map(it => toLL(...latLonToPx(state.angle, it.lat, it.lon, GROUND_U)));
    if (pts.length === 1) map.setView(pts[0], -0.5, { animate: false });
    else {
      // keep the pins clear of the card: a bottom sheet on phones, a column on the left elsewhere
      const r = $('#vlist').getBoundingClientRect(), sheet = matchMedia('(max-width: 640px)').matches;   // same break as the CSS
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
  // turning the map rebuilds the pins: keep keyboard focus on the same one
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
function showMaker(open) {
  if (!open) { $('#mklist').hidden = true; if ($('#fix').hidden) $('#fix-aim').hidden = true; if (vlist.list) $('#vlist').hidden = false; return; }
  closeBuilding();
  $('#vlist').hidden = true;                    // a list being viewed comes back when the maker closes
  hideFix(); showAbout(false); closePlace(); closePlacesList(); closeLayers();
  $('#hint').hidden = true;
  $('#mklist').hidden = $('#fix-aim').hidden = false;
  suggestSpotName();
  (matchMedia('(pointer: coarse)').matches ? $('#mk-heading') : $('#mk-title')).focus();
  track('list_maker_opened');
}
// a name for the spot under the crosshair: the search result or hand-picked place sitting there, if any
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
$('#mk-close').addEventListener('click', () => { showMaker(false); $('#places-btn').focus(); });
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
  // chat apps and texts cut very long links short
  if (code.length > LINK_MAX) { toast('This list is too long for a link: shorten some notes'); return; }
  // no view in the link, so it opens with the whole list fitted to the visitor's screen
  const url = location.origin + location.pathname + `#a=${state.angle}&l=${code}`;
  const u = $('#mk-url'); u.value = url; u.hidden = false; u.select();
  track('list_shared', { items: decodeList(code)?.items.length || 0 });
  const how = await shareLink(url);
  toast(how === 'copied' ? 'Link copied: anyone with it sees your list' : how === 'shared' ? 'Shared' : 'Copy the link from the box');
});

// ---------- sky: night + weather ----------
const fx = new WeatherFX($('#fx'));

// ---------- buses (GMT timetable) ----------
function inRegion(a, x, y) {           // the map's own drawn ground
  const g = grid.angles[a];
  if (x < g.x0 || x > g.x1 || y < g.y0 || y > g.y1) return false;
  return inPoly(g.region, x, y);
}
// drawn ground this visitor sees in this view: the map's own, or a new piece beside it (ext-lite.json has each
// piece's ground outline). Names, buses, cars, lights, pins and building taps all stop at its edge, so new
// ground still being checked gets them only on a link with ?ext.
function onMap(a, x, y) {
  if (inRegion(a, x, y)) return true;
  return extFor(a).some(({ area, bounds: b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && extGrid[area] && inPoly(extGrid[area][a], x, y));
}
const labels = new LabelLayer($('#labels'), map, toLL, () => state.angle, (x, y) => onMap(state.angle, x, y));
labels.reserved = placeBoxes;
// one download feeds the names and the places
// a failed download is tried again (retry.js); the buses and the rest only wait for the first try
afterTiles.then(() => again(() => fetch('names.json').then(r => r.ok ? r.json() : Promise.reject(new Error(`names ${r.status}`))), { first: afterNames.open })).then(unpackNames).then(d => {
  labels.skip = new Set((d.places || []).map(p => p[0]));
  labels.use(d);
  moments.useStreets(d.streets || []);
  streetPts = (d.streets || []).flatMap(s => s[2]);
  if (d.places) setupPlaces(d);
}).catch(() => { labels.data = null; }).finally(afterNames.open);
const buses = new BusLayer($('#buses'), map, toLL, () => state.angle, (x, y) => onMap(state.angle, x, y));
afterNames.then(() => again(() => buses.load('timetable.json', 'amtrak.json'))).catch(() => { buses.data = null; });
const planes = new PlaneLayer($('#planes'), map, toLL, () => state.angle);
afterNames.then(() => planes.poll());
const cars = new CarLayer($('#cars'), map, toLL, () => state.angle, (x, y) => onMap(state.angle, x, y));
cars.wait = afterNames;
const moments = new MomentLayer($('#moments'), map, toLL, () => state.angle, (x, y) => inRegion(state.angle, x, y));
const momentsSeen = new Set();
moments.onShown = k => { if (!momentsSeen.has(k)) { momentsSeen.add(k); track('moment_shown', { moment: k, asked: state.moment === k }); } };
const lights = new LightLayer($('#lights'), map, toLL, () => state.angle, (x, y) => onMap(state.angle, x, y));
lights.wait = afterNames;
$('#show-cars').checked = cars.on;
let tipAt = null, tipBus = null;
function showTip() {
  const tip = $('#bus-tip');
  let d = tipAt && planes.on && planes.hit(tipAt.x, tipAt.y), layer = planes, key = d && d.a.id;
  if (!d) { d = tipAt && moments.on && moments.hit(tipAt.x, tipAt.y); layer = moments; key = d && 'champ'; }
  if (!d) { d = tipAt && buses.on && buses.data && buses.hit(tipAt.x, tipAt.y); layer = buses; key = d && d.b.trip; }
  if (!d) { tip.hidden = true; tipBus = null; return false; }
  if (key !== tipBus) {                         // rewrite the text only when what is under the pointer changes
    tipBus = key;
    const info = layer.describe(d);
    tip.querySelector('.sw').style.background = info.color;
    tip.querySelector('b').textContent = info.name;
    tip.querySelector('.long').textContent = info.long;
    tip.querySelector('.until').textContent = info.until;
  }
  tip.hidden = false;
  // beside the pointer, kept on screen
  const w = tip.offsetWidth, h = tip.offsetHeight;
  const x = tipAt.x + 14 + w > innerWidth - 8 ? tipAt.x - 14 - w : tipAt.x + 14;
  const y = Math.min(Math.max(8, tipAt.y - h / 2), innerHeight - h - 8);
  tip.style.left = `${Math.max(8, x)}px`; tip.style.top = `${y}px`;
  return true;
}
function busTip(e) { tipAt = e.containerPoint; showTip(); }
map.on('click', e => { if (moments.on && moments.hit(e.containerPoint.x, e.containerPoint.y)) track('champ_tapped'); });
// keep an open tip following what it describes (and gone once that is: Champ dives), whichever layer is on
buses.onFrame = moments.onFrame = () => { if (tipAt && !$('#bus-tip').hidden) showTip(); };
map.on('mousemove', busTip);
map.on('click', busTip);

// ---------- tap a building: its public record (address, use, year built in Burlington; never owners or values) ----------
let streetPts = [];
const bldg = { seq: 0, outline: null, h: 0, layer: null, loading: null, vlistHidden: false, timer: 0 };
function closeBuilding() {
  clearTimeout(bldg.timer); bldg.seq++; bldg.outline = null; $('#map').classList.remove('looking');
  if (bldg.layer) { map.removeLayer(bldg.layer); bldg.layer = null; }
  $('#bldg').hidden = true;
  if (bldg.vlistHidden) { bldg.vlistHidden = false; if (vlist.list && $('#mklist').hidden) $('#vlist').hidden = false; }
}
function drawBuildingOutline() {
  if (bldg.layer) { map.removeLayer(bldg.layer); bldg.layer = null; }
  if (!bldg.outline) return;
  bldg.layer = L.polygon(bldg.outline.map(([e, n]) => toLL(...enuToPx(state.angle, e, n, bldg.h))), { className: 'bldg-outline', interactive: false }).addTo(map);
}
// footprints and heights, fetched the first time someone taps (about 400 KB)
function buildingIndex() {
  bldg.loading ||= fetch('buildings.json').then(r => r.ok ? r.json() : null).then(d => (d ? indexBuildings(d) : null)).catch(() => null);
  return bldg.loading;
}
// anything open that a tap on the map should leave alone
const busyElsewhere = () => ['#place', '#places-list', '#mklist', '#fix', '#about', '#layers'].some(s => !$(s).hidden);
async function openBuilding(cx, cy) {
  if (map.getZoom() < -1.5 || busyElsewhere()) return;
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
  if (seq !== bldg.seq) return;                  // another tap, or closed, while this one was out
  const card = describeBuilding(r);
  track('building_tapped', { found: !!card, town: card ? card.town : null, built: !!(card && r.built), building: !!hit.building });
  if (!card) {
    closeBuilding();
    toast(down ? 'Couldn’t reach the public records just now. Try again in a minute.' : hit.building ? 'No public record for that building' : 'No building there');
    return;
  }
  if (busyElsewhere()) { closeBuilding(); return; }   // something else was opened while this was out
  if (!$('#vlist').hidden && matchMedia('(max-width: 640px)').matches) { $('#vlist').hidden = true; bldg.vlistHidden = true; }   // both sit at the bottom on a phone
  $('#bldg-title').textContent = card.title;
  $('#bldg .bldg-town').textContent = card.town;
  $('#bldg .bldg-line').textContent = card.line || '';
  $('#bldg .bldg-use').textContent = card.use || '';
  $('#bldg .bldg-src').textContent = `From ${card.source}. Owners and values are left out on purpose.`;
  $('#bldg').hidden = false;
  // outline the building's roof where one was hit, else the lot on the ground
  if (hit.building) { bldg.outline = hit.building.ring; bldg.h = hit.building.top; }
  else { bldg.outline = r.outline ? r.outline.map(([la, lo]) => llaToEnu(la, lo, 0).slice(0, 2)) : null; bldg.h = hit.u; }
  drawBuildingOutline();
  $('#bldg-close').focus({ preventScroll: true });
}
$('#bldg-close').addEventListener('click', () => { closeBuilding(); $('#map').focus(); });
map.on('click', e => {
  const { x, y } = e.containerPoint;
  clearTimeout(bldg.timer);
  // a tap that closes something only closes it
  if (!$('#place').hidden || !$('#layers').hidden || !$('#places-list').hidden) {
    closePlace(); closePlacesList(); closeLayers();
    return;
  }
  // only close enough in to tell buildings apart, and not when the tap meant something else
  if (map.getZoom() < -1.5 || !$('#mklist').hidden || !$('#fix').hidden) return;
  if ((planes.on && planes.hit(x, y)) || (moments.on && moments.hit(x, y)) || (buses.on && buses.data && buses.hit(x, y))) return;
  bldg.timer = setTimeout(() => openBuilding(x, y), 300);   // wait: a second tap means zoom in, not this
});
map.on('dblclick zoomstart movestart', () => clearTimeout(bldg.timer));
map.on('mouseout', () => { tipAt = null; $('#bus-tip').hidden = true; });
map.on('movestart zoomstart', () => { tipAt = null; $('#bus-tip').hidden = true; });
$('#show-labels').addEventListener('change', e => { labels.on = e.target.checked; labels.draw(); });
$('#show-buses').addEventListener('change', e => { buses.on = e.target.checked; if (!buses.on) $('#bus-tip').hidden = true; });
$('#show-planes').addEventListener('change', e => { planes.on = e.target.checked; if (!planes.on) $('#bus-tip').hidden = true; });
$('#show-moments').checked = moments.on;
$('#show-moments').addEventListener('change', e => { moments.on = e.target.checked; if (!moments.on) { $('#bus-tip').hidden = true; forgetMoment(); } });
// a moment a link asked for lasts until the visitor changes the time of day or switches moments off
function forgetMoment() { if (state.moment) { state.moment = moments.forced = null; saveHash(); } }
$('#show-cars').addEventListener('change', e => { cars.on = e.target.checked; cars.aim(); track('cars_toggled', { on: cars.on }); });
function applySky() {
  const live = nightFactor();
  const night = state.timeMode === 'day' ? 0 : state.timeMode === 'night' ? 1 : live;
  document.documentElement.style.setProperty('--night', night.toFixed(3));
  document.body.classList.toggle('is-night', night > 0.5);
  buses.night = night; planes.night = night; cars.night = night; moments.night = night; labels.night = night; labels.draw();
  // in the small hours most windows are dark; a forced night is always an evening
  lights.set(night, state.timeMode === 'night' ? 1 : litShare(burlingtonClock().s / 3600));
  const w = state.weatherMode === 'live' ? (state.weather || { kind: 'clear' }) : { kind: state.weatherMode, heavy: false, windMph: 8, windFromDeg: 300 };
  fx.set(w.kind, w.heavy, w.windMph, w.windFromDeg, GRID.headings[state.angle]);
  const snow = groundSnow(state.weatherMode, state.snowDepth, (state.weather?.kind) === 'snow');
  document.documentElement.style.setProperty('--snow', snow.toFixed(3));
  document.body.classList.toggle('has-snow', snow > 0);
  // by day with no snow the map's colour filter changes nothing: drop it, and the browser skips a whole pass
  // over the drawing. The same rounded numbers the stylesheet gets decide it.
  document.body.classList.toggle('plain-tiles', +night.toFixed(3) === 0 && +snow.toFixed(3) === 0);
  const t = new Date().toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
  const ww = state.weather;
  const inches = state.weatherMode === 'live' && state.snowDepth != null && state.snowDepth >= 0.01 ? Math.round(state.snowDepth * 39.37) : 0;
  $('#status').textContent = `Burlington ${t}` + (ww ? ` · ${ww.tempF != null ? ww.tempF + '°F ' : ''}${ww.text.toLowerCase()}` : '')
    + (inches ? ` · ${inches}″ of snow on the ground` : '');
}
let weatherAt = -Infinity, weatherTried = -Infinity;      // the last weather that arrived, the last ask
function refreshWeather() {
  if (document.visibilityState === 'hidden') return;      // nobody is looking: ask when they are
  weatherTried = performance.now();
  // each is shown as soon as it is in: one slow service does not hold up the other
  fetchWeather().then(w => { state.weather = w; weatherAt = performance.now(); applySky(); }).catch(() => { /* keep last */ });
  fetchSnowDepth().then(d => { state.snowDepth = d; applySky(); }).catch(() => { /* keep last */ });
}
setInterval(applySky, 30000);
setInterval(refreshWeather, 10 * 60000);
// back in view or back online with no weather from the last ten minutes: ask now (ten seconds apart at most)
const weatherWake = () => { if (document.visibilityState !== 'hidden' && performance.now() - weatherAt >= 10 * 60000 && performance.now() - weatherTried >= 10000) refreshWeather(); };
document.addEventListener('visibilitychange', weatherWake); for (const e of ['online', 'pageshow']) addEventListener(e, weatherWake);

// ---------- controls ----------
$('#rot-left').addEventListener('click', () => rotate(-1));
$('#rot-right').addEventListener('click', () => rotate(1));
$('#zoom-in').addEventListener('click', () => map.zoomIn());
$('#zoom-out').addEventListener('click', () => map.zoomOut());
$('#layers-btn').addEventListener('click', () => { const p = $('#layers'); p.hidden = !p.hidden; $('#layers-btn').setAttribute('aria-expanded', String(!p.hidden)); if (!p.hidden) { hideFix(); closePlacesList(); } });
document.querySelectorAll('input[name=time]').forEach(i => i.addEventListener('change', () => { state.timeMode = i.value; forgetMoment(); applySky(); saveHash(); }));
document.querySelectorAll('input[name=wx]').forEach(i => i.addEventListener('change', () => { state.weatherMode = i.value; applySky(); }));
// ---------- share a link to this view, save a picture of it ----------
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
// the drawing's tiles on screen now, for the picture
function tilesOnScreen() {
  return [...document.querySelectorAll('.iso-lake-fill, .iso-tiles img')].filter(i => i.complete && i.naturalWidth > 1).map(i => {
    const r = i.getBoundingClientRect();
    return { src: i.src, x: r.left, y: r.top, w: r.width, h: r.height, under: i.classList.contains('iso-lake-fill') };
  }).filter(t => t.x < innerWidth && t.y < innerHeight && t.x + t.w > 0 && t.y + t.h > 0);
}
let snapping = false;
async function takeSnapshot() {
  if (snapping) return;
  snapping = true; $('#snap-btn').setAttribute('aria-busy', 'true'); $('#snap-btn').disabled = true;
  try {
    const night = +getComputedStyle(document.documentElement).getPropertyValue('--night') || 0;
    const { blob, drawn, asked } = await snapshot({
      width: innerWidth, height: innerHeight, night, snow: document.body.classList.contains('has-snow') ? +getComputedStyle(document.documentElement).getPropertyValue('--snow') || 0 : 0, caption: 'isoburlington.com',
      tiles: tilesOnScreen(), tileUrl: src => (TILE_BASE && src.startsWith(TILE_BASE) ? 'tiles' + src.slice(TILE_BASE.length) : src),
      layers: [
        { canvas: $('#lights'), blend: 'screen', alpha: +$('#lights').style.opacity || 0 },
        { canvas: $('#labels') }, { canvas: $('#cars') }, { canvas: $('#buses') }, { canvas: $('#moments') }, { canvas: $('#planes') }, { canvas: $('#fx') },
      ],
    });
    if (!blob || (asked && !drawn)) throw new Error('no picture');   // never save a picture with no map in it
    const how = await deliver(blob, `isometric-burlington-${new Date().toISOString().slice(0, 10)}.jpg`);
    track('snapshot_saved', { how, tiles: drawn });
    if (how === 'saved') toast('Picture saved');
  } catch {
    toast('Could not make a picture this time');
  } finally { snapping = false; $('#snap-btn').removeAttribute('aria-busy'); $('#snap-btn').disabled = false; }
}
$('#snap-btn').addEventListener('click', takeSnapshot);

// ---------- tip jar: the Venmo links are in index.html; this counts the clicks ----------
// auxclick counts a middle-click open too
for (const ev of ['click', 'auxclick']) {
  $('#tip-link').addEventListener(ev, e => { if (ev === 'click' || e.button === 1) track('tip_clicked', { placement: 'about' }); });
  $('.tip-inline').addEventListener(ev, e => { if (ev === 'click' || e.button === 1) track('tip_clicked', { placement: 'footer' }); });
}

// ---------- how to use: a one-time hint, and the ? panel ----------
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
function showAbout(open) {
  $('#about').hidden = !open;
  $('#about-btn').setAttribute('aria-expanded', String(open));
  if (open) { hideFix(); showMaker(false); closeBuilding(); hideHint(); $('#about-close').focus(); track('about_opened'); }
}
function hideHint() { if (!$('#hint').hidden) { $('#hint').hidden = true; store.set('iso-hint-seen', '1'); } }
if (!store.get('iso-hint-seen')) {
  $('#hint').hidden = false;
  // once someone has dragged or zoomed a few times, they've got it
  let moves = 0;
  map.on('dragend', () => { if (++moves >= 2) hideHint(); });
}
$('#hint-ok').addEventListener('click', hideHint);
$('#hint-more').addEventListener('click', () => showAbout(true));
$('#about-btn').addEventListener('click', () => showAbout($('#about').hidden));
$('#about-close').addEventListener('click', () => { showAbout(false); $('#about-btn').focus(); });

// ---------- corrections: a note about the spot under the crosshair ----------
// one card at a time: the note closes the guide, the place card and the panels, and they close it
function hideFix() { $('#fix').hidden = true; if ($('#mklist').hidden) $('#fix-aim').hidden = true; }
function showFix(open) {
  if (!open) { hideFix(); return; }
  showMaker(false); showAbout(false); closePlace(); closePlacesList(); closeBuilding(); closeLayers();
  $('#hint').hidden = true;                 // out of the way for now; it may still show on a later visit
  $('#fix').hidden = $('#fix-aim').hidden = false;
  // on a phone, a focused box raises the keyboard before the map has been moved: focus the card instead
  (matchMedia('(pointer: coarse)').matches ? $('#fix-title') : $('#fix-note')).focus();
  track('correction_opened');
}
$('#fix-open').addEventListener('click', () => showFix(true));
$('#fix-close').addEventListener('click', () => { showFix(false); $('#about-btn').focus(); });
$('#fix-cancel').addEventListener('click', () => { showFix(false); $('#about-btn').focus(); });
$('#fix-note').addEventListener('input', e => { $('#fix-send').disabled = !e.target.value.trim(); });
$('#fix-form').addEventListener('submit', e => {
  e.preventDefault();
  const [x, y] = toPx(map.getCenter());
  const c = correction({ angle: state.angle, x, y, zoom: map.getZoom() }, $('#fix-note').value);
  if (!c) return;
  track('correction_sent', c);
  $('#fix-note').value = ''; $('#fix-send').disabled = true;
  showFix(false); $('#about-btn').focus();
  toast("Thanks, it's on its way.");
});

addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#place').hidden) { closePlace(); return; }
  if (e.key === 'Escape' && !$('#bldg').hidden) { closeBuilding(); $('#map').focus(); return; }
  if (e.key === 'Escape' && $('#map').classList.contains('looking')) { closeBuilding(); return; }   // a lookup still out
  if (e.key === 'Escape' && !$('#mklist').hidden) { showMaker(false); $('#places-btn').focus(); return; }
  if (e.key === 'Escape' && !$('#fix').hidden) { showFix(false); $('#about-btn').focus(); return; }
  if (e.key === 'Escape' && !$('#about').hidden) { showAbout(false); $('#about-btn').focus(); return; }
  if (e.key === 'Escape' && !$('#places-list').hidden) { closePlacesList(); $('#places-btn').focus(); return; }
  if (e.key === 'Escape' && !$('#vlist').hidden) { closeVisitorList(); return; }
  // typing, not a shortcut (any box that takes text; a focused checkbox or radio still lets the keys through)
  if (e.target.closest('textarea, select, [contenteditable]') || (e.target.matches('input') && !/^(checkbox|radio|button|submit|range)$/.test(e.target.type))) return;
  if (e.key === '?') { showAbout($('#about').hidden); return; }
  if (e.key === 'r' || e.key === ']') rotate(1);
  if (e.key === 'R' || e.key === '[') rotate(-1);
  if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
});

// ---------- boot ----------
async function loadManifest() {
  if (!TILE_BASE) return null;
  // the site ships a copy of the tile bucket's manifest (the bucket's public address sends no CORS headers).
  // The build also writes it into the page, so the first tiles do not wait for a second request.
  if (window.ISO_CONFIG.manifest) return window.ISO_CONFIG.manifest;
  try { const r = await fetch('manifest.json', { cache: 'no-cache' }); return r.ok ? await r.json() : null; } catch { return null; }
}

(async function boot() {
  const wantFix = new URLSearchParams(location.hash.slice(1)).has('fix');   // read before anything rewrites the address
  const listCode = readList(location.hash);
  state.manifest = await loadManifest();
  if (places.list.length) offerPlaces();
  const any = state.manifest && state.manifest.angles && state.manifest.angles.some(Boolean);
  $('#drawing').hidden = !!any;
  const h = readViewHash(location.hash);
  if (h && h.t !== 'live') { state.timeMode = h.t; document.querySelector(`input[name=time][value=${h.t}]`).checked = true; }
  // a link can ask for a local moment; fireworks and the holiday lights are night things
  state.moment = moments.forced = readMoment(location.hash);
  if (state.moment && !moments.on) { moments.on = true; $('#show-moments').checked = true; }   // asked for by name: show it, still
  if (state.moment && state.moment !== 'champ' && !(h && h.t !== 'live')) { state.timeMode = 'night'; $('input[name=time][value=night]').checked = true; }
  if (h) showAngle(h.a, [h.x, h.y], h.z);
  else {
    showAngle(listCode ? listAngle(location.hash) : 0, null);
    // open on downtown and the waterfront, or on the moment a link asks for
    if (any) {
      const [lat, lon, u, z] = state.moment === 'fireworks' ? [...FW_SITE, 200, -1.75] : state.moment === 'champ' ? [...CHAMP_SPOTS[0], 0, -1.25] : [44.4759, -73.2160, 32, -2.5];
      const [x, y] = latLonToPx(state.angle, lat, lon, u);
      map.setView(toLL(x, y), z, { animate: false });
    } else {
      map.fitBounds(L.latLngBounds(grid.angles[state.angle].region.map(([x, y]) => toLL(x, y))), { padding: [40, 40], animate: false });
    }
  }
  // the About page's "tell me what's wrong" link opens the note; the link itself is not kept
  if (wantFix) { saveHash(); showFix(true); }
  // a visitor's list in the link: show it, and fit it to the screen unless the link also names a view
  if (listCode && showVisitorList(listCode, !h)) track('list_opened', { items: vlist.list.items.length });
  else if (listCode) toast('This list link looks cut short: ask for it again');
  // the names and the rest wait for this first screen of tiles, or for nothing if no tile is on its way
  // (nothing drawn yet, or a view with none of the main drawing in it)
  if (!state.layer || !state.layer.isLoading()) afterTiles.open();
  setPaper();
  refreshWeather();
  $('#sun').textContent = `Sunset ${sunset().toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })}`;
  window.__iso = { map, state, rotate, goTo, toPx, onMap, latLonToPx, buses, planes, cars, lights, labels, moments, places, snapshot, applySky };
})();

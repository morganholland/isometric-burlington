// Share a link to exactly this view, and save a picture of it.
import { pxToEnu, enuToLla, GROUND_U } from './geo.js';

// The address of a view. `time` is 'live', 'day' or 'night': a forced time of day travels with the link,
// so a night view opens as night. `moment` asks for a local moment or weather/sky preview on any day.
export const MOMENTS = ['fireworks', 'champ', 'holiday', 'aurora', 'eclipse', 'squall', 'arthop', 'firepits'];
export const SEASONS = ['summer', 'foliage', 'winter'];
export const WEATHERS = ['clear', 'rain', 'snow', 'fog', 'storm'];
export const LOUPE_MODES = ['winter', 'night', '1895'];
const FOLLOW_RE = /^(bus|train|plane|boat)(:[A-Za-z0-9_-]{1,40})?$/;
const HUNT_RE = /^(daily|all|waterfront|downtown|beyond)$/;
const STORM_RE = /^(daily|\d{8})$/;
const PEEP_RE = /^[A-Za-z0-9_-]{4,400}$/;
const GULL_RE = /^[A-Za-z0-9_-]{4,6000}$/;
const params = hash => new URLSearchParams(String(hash).replace(/^#/, ''));
const quarter = a => ((a % 4) + 4) % 4;      // any whole number of turns, as view 0..3

function cleanScrub(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1439) return null;
  return Math.round(n);
}

function cleanYear(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 1800 || n > 2026) return null;
  return Math.round(n);
}

export function viewHash({ angle, x, y, zoom, time, moment, list, scrub, season, weather, follow, hunt, year, loupe }) {
  const sc = time === 'day' || time === 'night' ? null : cleanScrub(scrub);
  const yr = cleanYear(year);
  return `#a=${angle}&x=${Math.round(x)}&y=${Math.round(y)}&z=${zoom}`
    + (time === 'day' || time === 'night' ? `&t=${time}` : '')
    + (MOMENTS.includes(moment) ? `&m=${moment}` : '')
    + (list && /^[A-Za-z0-9_-]+$/.test(list) ? `&l=${list}` : '')
    + (sc != null ? `&sc=${sc}` : '')
    + (SEASONS.includes(season) ? `&se=${season}` : '')
    + (WEATHERS.includes(weather) ? `&w=${weather}` : '')
    + (typeof follow === 'string' && FOLLOW_RE.test(follow) ? `&f=${follow}` : '')
    + (typeof hunt === 'string' && HUNT_RE.test(hunt) ? `&h=${hunt}` : '')
    + (yr != null && yr < 2026 ? `&yr=${yr}` : '')
    + (LOUPE_MODES.includes(loupe) ? `&loupe=${loupe}` : '');
}
// a visitor's list (see lists.js) travels in the link as `l`
export function readList(hash) {
  return params(hash).get('l') || null;
}
// the angle a list link without a view asks for
export function listAngle(hash) {
  const a = Math.round(Number(params(hash).get('a')));
  return Number.isFinite(a) ? quarter(a) : 0;
}
// the moment a link asks for, with or without a view in it
export function readMoment(hash) {
  const m = params(hash).get('m');
  return MOMENTS.includes(m) ? m : null;
}
export function readScrub(hash) {
  return cleanScrub(params(hash).get('sc'));
}
export function readSeason(hash) {
  const s = params(hash).get('se');
  return SEASONS.includes(s) ? s : 'auto';
}
export function readWeather(hash) {
  const w = params(hash).get('w');
  return WEATHERS.includes(w) ? w : 'live';
}
export function readFollow(hash) {
  const f = params(hash).get('f');
  return f && FOLLOW_RE.test(f) ? f : null;
}
export function readHunt(hash) {
  const h = params(hash).get('h');
  return h && HUNT_RE.test(h) ? h : null;
}
// Reads historic era year from `#y=1929` (when no map pixel `x` is present) or `&yr=1929` (alongside a view)
export function readHistoryYear(hash) {
  const p = params(hash);
  const yr = cleanYear(p.get('yr'));
  if (yr != null) return yr;
  if (!p.has('x')) return cleanYear(p.get('y'));
  return null;
}
export function readPeephole(hash) {
  const v = params(hash).get('peep');
  if (v === 'daily') return 'daily';
  return v && PEEP_RE.test(v) ? v : null;
}
export function readStorm(hash) {
  const v = params(hash).get('storm');
  return v && STORM_RE.test(v) ? v : null;
}
export function readLoupe(hash) {
  const v = params(hash).get('loupe');
  return LOUPE_MODES.includes(v) ? v : null;
}
export function readGullRaw(hash) {
  const v = params(hash).get('gull');
  return v && GULL_RE.test(v) ? v : null;
}
export function readViewHash(hash) {
  const p = params(hash);
  if (!p.has('x')) return null;
  const n = k => { const v = Number(p.get(k)); return Number.isFinite(v) ? v : 0; };
  const t = p.get('t');
  const time = t === 'day' || t === 'night' ? t : 'live';
  const out = { a: quarter(Math.round(n('a'))), x: n('x'), y: n('y'), z: Math.min(3, Math.max(-6.5, n('z'))), t: time };
  const sc = time === 'live' ? readScrub(hash) : null;
  const se = readSeason(hash);
  const w = readWeather(hash);
  const f = readFollow(hash);
  const h = readHunt(hash);
  const yr = cleanYear(p.get('yr'));
  const lp = readLoupe(hash);
  if (sc != null) out.sc = sc;
  if (se !== 'auto') out.se = se;
  if (w !== 'live') out.w = w;
  if (f) out.f = f;
  if (h) out.h = h;
  if (yr != null && yr < 2026) out.yr = yr;
  if (lp) out.loupe = lp;
  return out;
}

// URL-safe base64 helpers (works in both Node and Browser)
function toB64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64Url(b64) {
  const norm = String(b64).replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 ? '='.repeat(4 - (norm.length % 4)) : '';
  const bin = atob(norm + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

// Compact delta-encoded codec for a 30s Lake Effect gull flight ribbon: [{ e, n, alt }, ...]
// Precision: 0.5 m in ENU and altitude, capped at 240 samples so URLs stay short and shareable.
export function encodeGullPath(points) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const clean = [];
  for (const pt of points.slice(0, 240)) {
    const e = Array.isArray(pt) ? Number(pt[0]) : Number(pt?.e);
    const n = Array.isArray(pt) ? Number(pt[1]) : Number(pt?.n);
    const alt = Array.isArray(pt) ? Number(pt[2]) : Number(pt?.alt ?? pt?.u ?? 35);
    if (![e, n, alt].every(Number.isFinite)) continue;
    clean.push([Math.round(e * 2), Math.round(n * 2), Math.round(Math.max(2, Math.min(800, alt)) * 2)]);
  }
  if (clean.length < 2) return null;
  const o = clean[0];
  const d = [];
  for (let i = 1; i < clean.length; i++) {
    d.push(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1], clean[i][2] - clean[i - 1][2]);
  }
  return toB64Url(JSON.stringify({ v: 1, o, d }));
}

export function decodeGullPath(b64) {
  if (!b64 || typeof b64 !== 'string' || !GULL_RE.test(b64)) return null;
  try {
    const raw = JSON.parse(fromB64Url(b64));
    // Compact delta format { v: 1, o: [e2, n2, a2], d: [de, dn, da, ...] }
    if (raw && Array.isArray(raw.o) && raw.o.length === 3 && Array.isArray(raw.d) && raw.d.length % 3 === 0) {
      let [e2, n2, a2] = raw.o.map(Number);
      if (![e2, n2, a2].every(Number.isFinite)) return null;
      const pts = [{ e: e2 / 2, n: n2 / 2, alt: Math.max(2, a2 / 2) }];
      for (let i = 0; i < raw.d.length && pts.length < 240; i += 3) {
        const de = Number(raw.d[i]), dn = Number(raw.d[i + 1]), da = Number(raw.d[i + 2]);
        if (![de, dn, da].every(Number.isFinite)) return null;
        e2 += de; n2 += dn; a2 += da;
        pts.push({ e: e2 / 2, n: n2 / 2, alt: Math.max(2, a2 / 2) });
      }
      return pts.length >= 2 ? pts : null;
    }
    // Direct array fallback [[e, n, alt], ...] or { pts: [...] }
    const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.pts) ? raw.pts : null;
    if (!arr || arr.length < 2) return null;
    const pts = [];
    for (const pt of arr.slice(0, 240)) {
      const e = Array.isArray(pt) ? Number(pt[0]) : Number(pt?.e);
      const n = Array.isArray(pt) ? Number(pt[1]) : Number(pt?.n);
      const alt = Array.isArray(pt) ? Number(pt[2]) : Number(pt?.alt ?? pt?.u ?? 35);
      if (![e, n, alt].every(Number.isFinite)) return null;
      pts.push({ e, n, alt: Math.max(2, Math.min(800, alt)) });
    }
    return pts.length >= 2 ? pts : null;
  } catch {
    return null;
  }
}

export function readGullPath(hash) {
  const raw = readGullRaw(hash);
  return raw ? decodeGullPath(raw) : null;
}

export const BOTTLE_PRESETS = [
  'Maple creemee waiting on Church Street',
  'Watch for Champ off Oakledge Park',
  'Meet at Battery Park for Lake Champlain sunset',
  'Warm cider and gallery lights on Pine Street',
  'Look up: gull feather dropped over Winooski Falls',
];

// Coordinate-aware link to Lake Effect (flyburlington.com), preserving clean base URL if coords unavailable.
// Optional `extra` carries time/mood/season/moment/bottle/drop for the Two-Way Living Portal.
export function flyBtvUrl(lat, lon, medium = 'header', extra = null) {
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lon);
  const q = new URLSearchParams();
  if (medium) {
    q.set('utm_source', 'isoburlington');
    q.set('utm_medium', medium);
  }
  if (hasCoords) {
    q.set('lat', String(+lat.toFixed(4)));
    q.set('lon', String(+lon.toFixed(4)));
  }
  if (extra && typeof extra === 'object') {
    if (extra.time && extra.time !== 'live') q.set('time', String(extra.time));
    if (extra.mood && extra.mood !== 'clear' && extra.mood !== 'live') q.set('mood', String(extra.mood));
    if (extra.season && extra.season !== 'auto') q.set('season', String(extra.season));
    if (extra.moment && MOMENTS.includes(extra.moment)) q.set('moment', extra.moment);
    if (extra.bottle) q.set('bottle', String(extra.bottle).trim().slice(0, 100));
    if (extra.drop) q.set('drop', String(extra.drop).trim().slice(0, 100));
  }
  const qs = q.toString();
  return qs ? `https://flyburlington.com/?${qs}` : 'https://flyburlington.com/';
}

// Convert the current isometric map view center (angle, x, y, ground height u) into a WGS84 Lake Effect URL.
export function flyGullUrlForView(angle, x, y, u = GROUND_U, medium = null, extra = null) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return flyBtvUrl(NaN, NaN, medium, extra);
  const a = quarter(Math.round(Number(angle) || 0));
  const [lat, lon] = enuToLla(...pxToEnu(a, x, y, Number.isFinite(u) ? u : GROUND_U));
  return flyBtvUrl(lat, lon, medium, extra);
}

// Build a Lake Effect "Drop a Bottle / Crate" launch link at the current map center.
export function bottleDropUrl({ angle = 0, x, y, u = GROUND_U, message = '', kind = 'bottle', extra = null }) {
  const clean = String(message || '').trim().slice(0, 100) || BOTTLE_PRESETS[0];
  const payload = { ...(extra || {}) };
  if (kind === 'drop' || kind === 'crate') payload.drop = clean;
  else payload.bottle = clean;
  return flyGullUrlForView(angle, x, y, u, null, payload);
}

// Hand the link to the phone's share sheet where there is one, else copy it. Resolves to how it went:
// 'shared', 'copied', 'cancelled' or 'failed'.
export async function shareLink(url, nav = navigator) {
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (touch && nav.share) {
    try { await nav.share({ title: 'Isometric Burlington', text: 'Burlington, Vermont as a city-builder map', url }); return 'shared'; }
    catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  }
  try { await nav.clipboard.writeText(url); return 'copied'; } catch { /* older browsers below */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = url; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove();
    return ok ? 'copied' : 'failed';
  } catch { return 'failed'; }
}

const lerp = (a, b, t) => Math.round(a + (b - a) * t);

// A picture of the map as it looks now: the drawing, the night, and everything moving on it, without the
// buttons. `tiles` are the drawing's tiles on screen ({src, x, y, w, h} in CSS pixels); they are fetched
// through `tileUrl(src)`, which must give a same-site address (a canvas cannot be saved once it holds an
// image from another site). `layers` are the map's canvases, bottom first: [{canvas, blend}].
export async function snapshot({ width, height, tiles, tileUrl, night, snow = 0, layers, caption, scale = Math.min(2, devicePixelRatio || 1) }) {
  const c = document.createElement('canvas');
  c.width = Math.round(width * scale); c.height = Math.round(height * scale);
  const ctx = c.getContext('2d');
  ctx.scale(scale, scale);
  const bg = ctx.createRadialGradient(width / 2, height * 0.4, 0, width / 2, height * 0.4, Math.max(width, height) * 0.9);
  bg.addColorStop(0, '#3c5a6c'); bg.addColorStop(1, '#1d2c36');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, width, height);
  const bmps = await Promise.all(tiles.map(async t => {
    // Fast zero-copy path when tile images carry CORS headers (drops snapshots from ~5.5s to ~1.5s)
    if (t.img && t.img.complete && t.img.naturalWidth > 0 && t.img.crossOrigin === 'anonymous') {
      return t.img;
    }
    try {
      const r = await fetch(tileUrl(t.src));
      return r.ok ? await createImageBitmap(await r.blob()) : null;
    } catch { return null; /* a missing tile leaves the background */ }
  }));
  let drawn = 0;
  tiles.map((t, i) => [t, bmps[i]]).filter(p => p[1]).sort((p, q) => (q[0].under ? 1 : 0) - (p[0].under ? 1 : 0) || q[0].w - p[0].w)     // underlay and coarser tiles underneath
    .forEach(([t, bmp]) => { ctx.drawImage(bmp, t.x, t.y, t.w, t.h); drawn++; });
  if (snow > 0.01) {
    // snow lying on the ground, as the page does it (style.css): the drawing brightened, flattened and
    // drained of colour, then a cold white screened over it
    const copy = document.createElement('canvas'); copy.width = c.width; copy.height = c.height;
    copy.getContext('2d').drawImage(c, 0, 0);
    ctx.filter = `brightness(${1 + snow * 0.3}) contrast(${1 - snow * 0.2}) saturate(${1 - snow * 0.6})`;   // ignored where unsupported
    ctx.drawImage(copy, 0, 0, width, height);
    ctx.filter = 'none';
    ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = snow * 0.3;
    ctx.fillStyle = '#b9cad8'; ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  }
  if (night > 0.01) {
    // the same dimming the page does with CSS: darker, then a blue tint multiplied over
    ctx.globalCompositeOperation = 'multiply';
    const v = Math.round(255 * (1 - night * 0.55));
    ctx.fillStyle = `rgb(${v},${v},${v})`; ctx.fillRect(0, 0, width, height);
    const k = night * 0.55;
    ctx.fillStyle = `rgb(${lerp(255, 0x14, k)},${lerp(255, 0x23, k)},${lerp(255, 0x4a, k)})`; ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  }
  for (const l of layers) {
    if (!l.canvas || !l.canvas.width) continue;
    ctx.globalCompositeOperation = l.blend || 'source-over';
    ctx.globalAlpha = l.alpha ?? 1;
    ctx.drawImage(l.canvas, 0, 0, width, height);
  }
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  if (caption) {
    // a small caption, bottom right
    const size = Math.max(12, Math.min(16, width / 60));
    ctx.font = `600 ${size}px "IBM Plex Sans", system-ui, sans-serif`;
    const tw = ctx.measureText(caption).width, padX = size * 0.75, bh = size * 2, bx = width - tw - padX * 2 - 12, by = height - bh - 12;
    ctx.fillStyle = 'rgba(17,26,33,0.82)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(bx, by, tw + padX * 2, bh, 7); else ctx.rect(bx, by, tw + padX * 2, bh);
    ctx.fill();
    ctx.fillStyle = '#f2f5f6'; ctx.textBaseline = 'middle';
    ctx.fillText(caption, bx + padX, by + bh / 2 + 0.5);
  }
  const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.92));
  return { blob, drawn, asked: tiles.length };
}

// Give the picture to the person: the share sheet on a phone, a download elsewhere.
export async function deliver(blob, name, nav = navigator) {
  const file = new File([blob], name, { type: blob.type });
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (touch && nav.canShare && nav.canShare({ files: [file] })) {
    try { await nav.share({ files: [file], title: 'Isometric Burlington' }); return 'shared'; }
    catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  return 'saved';
}

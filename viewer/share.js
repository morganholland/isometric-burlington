// Share a link to exactly this view, and save a picture of it.
import { pxToEnu, enuToLla, GROUND_U } from './geo.js';

// The address of a view. `time` is 'live', 'day' or 'night': a forced time of day travels with the link,
// so a night view opens as night. `moment` ('fireworks', 'champ' or 'holiday') asks for a local moment on any day.
export const MOMENTS = ['fireworks', 'champ', 'holiday'];
export const SEASONS = ['summer', 'foliage', 'winter'];
export const WEATHERS = ['clear', 'rain', 'snow', 'fog', 'storm'];
const FOLLOW_RE = /^(bus|train|plane|boat)(:[A-Za-z0-9_-]{1,40})?$/;
const HUNT_RE = /^(daily|all|waterfront|downtown|beyond)$/;
const params = hash => new URLSearchParams(String(hash).replace(/^#/, ''));
const quarter = a => ((a % 4) + 4) % 4;      // any whole number of turns, as view 0..3

function cleanScrub(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1439) return null;
  return Math.round(n);
}

export function viewHash({ angle, x, y, zoom, time, moment, list, scrub, season, weather, follow, hunt }) {
  const sc = time === 'day' || time === 'night' ? null : cleanScrub(scrub);
  return `#a=${angle}&x=${Math.round(x)}&y=${Math.round(y)}&z=${zoom}`
    + (time === 'day' || time === 'night' ? `&t=${time}` : '')
    + (MOMENTS.includes(moment) ? `&m=${moment}` : '')
    + (list && /^[A-Za-z0-9_-]+$/.test(list) ? `&l=${list}` : '')
    + (sc != null ? `&sc=${sc}` : '')
    + (SEASONS.includes(season) ? `&se=${season}` : '')
    + (WEATHERS.includes(weather) ? `&w=${weather}` : '')
    + (typeof follow === 'string' && FOLLOW_RE.test(follow) ? `&f=${follow}` : '')
    + (typeof hunt === 'string' && HUNT_RE.test(hunt) ? `&h=${hunt}` : '');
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
  if (sc != null) out.sc = sc;
  if (se !== 'auto') out.se = se;
  if (w !== 'live') out.w = w;
  if (f) out.f = f;
  if (h) out.h = h;
  return out;
}

// Coordinate-aware link to Lake Effect (flyburlington.com), preserving clean base URL if coords unavailable
export function flyBtvUrl(lat, lon, medium = 'header') {
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lon);
  if (!medium) {
    return hasCoords ? `https://flyburlington.com/?lat=${+lat.toFixed(4)}&lon=${+lon.toFixed(4)}` : 'https://flyburlington.com/';
  }
  const base = `https://flyburlington.com/?utm_source=isoburlington&utm_medium=${encodeURIComponent(medium)}`;
  if (!hasCoords) return base;
  return `${base}&lat=${+lat.toFixed(4)}&lon=${+lon.toFixed(4)}`;
}

// Convert the current isometric map view center (angle, x, y, ground height u) into a WGS84 Lake Effect URL.
export function flyGullUrlForView(angle, x, y, u = GROUND_U, medium = null) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return flyBtvUrl(NaN, NaN, medium);
  const a = quarter(Math.round(Number(angle) || 0));
  const [lat, lon] = enuToLla(...pxToEnu(a, x, y, Number.isFinite(u) ? u : GROUND_U));
  return flyBtvUrl(lat, lon, medium);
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

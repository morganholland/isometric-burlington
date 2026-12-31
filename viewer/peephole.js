// Peephole Duel: Daily Peephole & Create-a-Crop (#peep=<b64>).
// Snaps a tight 180px circular crop from the map at any angle/zoom, hides the location,
// and gives friends 3 guesses (widening the aperture on each miss) with a shareable emoji scorecard.
import { latLonToPx, pxToEnu, GROUND_U } from './geo.js';

export const PEEPHOLE_MAX_TRIES = 3;
export const PEEPHOLE_HIT_RADIUS_M = 135;
export const PEEPHOLE_CROP_PX = 180;
// Source sample diameter widens on each miss (tight peek -> medium peek -> wide peek)
export const PEEPHOLE_APERTURES = [180, 290, 420];

export const PEEPHOLE_SPOTS = [
  { name: 'Church Street Marketplace', lat: 44.4785, lon: -73.2127, h: 34, angle: 3, zoom: 0.5, hint: 'Brick pedestrian mall downtown' },
  { name: 'Burlington Boathouse', lat: 44.4789, lon: -73.2225, h: 2, angle: 0, zoom: 0.5, hint: 'Right on the marina waterfront' },
  { name: 'UVM Old Mill', lat: 44.47775, lon: -73.19675, h: 98, angle: 0, zoom: 0.25, hint: 'Historic brick hall facing University Green' },
  { name: 'Winooski Rotary', lat: 44.4914, lon: -73.1862, h: 48, angle: 0, zoom: 0, hint: 'Circle north of the Winooski River' },
  { name: 'Battery Park Overlook', lat: 44.4807, lon: -73.2202, h: 42, angle: 1, zoom: 0.25, hint: 'Bluff park looking out over the bay' },
  { name: 'The Flynn Theatre', lat: 44.47547, lon: -73.21304, h: 31, angle: 0, zoom: 0.75, hint: 'Art Deco marquee on Main Street' },
  { name: 'Union Station', lat: 44.47578, lon: -73.21951, h: 12, angle: 0, zoom: 0.5, hint: 'Amtrak stops beside the lake here' },
  { name: 'City Hall Park', lat: 44.47635, lon: -73.21345, h: 32, angle: 2, zoom: 0.5, hint: 'Fountain square beside Main and St. Paul' },
  { name: 'ECHO Leahy Center', lat: 44.47656, lon: -73.22102, h: 8, angle: 3, zoom: 0.25, hint: 'Science center right by the bike path' },
  { name: 'Pine Street Soda Plant', lat: 44.4654, lon: -73.2143, h: 32, angle: 0, zoom: 0.25, hint: 'South End arts corridor' },
  { name: 'First Unitarian Church', lat: 44.48066, lon: -73.21275, h: 44, angle: 3, zoom: 0.5, hint: 'White steeple crowning the north end of Church Street' },
  { name: 'Oakledge Park Cove', lat: 44.4557, lon: -73.2248, h: 4, angle: 0, zoom: 0, hint: 'South End lakeside park and treehouse' },
];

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

export function encodePeephole({ a = 0, x, y, z = 0.25, hint = '' }) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const payload = {
    v: 1,
    a: ((Math.round(Number(a) || 0) % 4) + 4) % 4,
    x: Math.round(x),
    y: Math.round(y),
    z: +Math.min(2.5, Math.max(-3.5, Number.isFinite(z) ? z : 0.25)).toFixed(2),
  };
  const h = String(hint || '').trim().slice(0, 60);
  if (h) payload.h = h;
  return toB64Url(JSON.stringify(payload));
}

export function decodePeephole(b64) {
  if (!b64 || typeof b64 !== 'string' || !/^[A-Za-z0-9_-]{4,400}$/.test(b64)) return null;
  try {
    const raw = JSON.parse(fromB64Url(b64));
    if (!raw || typeof raw !== 'object') return null;
    const x = Number(raw.x), y = Number(raw.y), a = Number(raw.a), z = Number(raw.z);
    if (![x, y, a, z].every(Number.isFinite)) return null;
    return {
      a: ((Math.round(a) % 4) + 4) % 4,
      x, y,
      z: Math.min(2.5, Math.max(-3.5, z)),
      hint: typeof raw.h === 'string' ? raw.h.slice(0, 60) : '',
    };
  } catch {
    return null;
  }
}

export function peepholeDateKey(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map(p => [p.type, p.value]));
  return `${parts.year}${parts.month}${parts.day}`;
}

export function dailyPeepholeChallenge(dateKey = peepholeDateKey()) {
  let h = 2166136261;
  for (let i = 0; i < dateKey.length; i++) {
    h ^= dateKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const idx = (h >>> 0) % PEEPHOLE_SPOTS.length;
  const spot = PEEPHOLE_SPOTS[idx];
  const [x, y] = latLonToPx(spot.angle, spot.lat, spot.lon, spot.h);
  return {
    daily: true,
    dateKey,
    name: spot.name,
    a: spot.angle,
    x: Math.round(x),
    y: Math.round(y),
    z: spot.zoom,
    hint: spot.hint,
  };
}

export function peepholeTargetEnu(challenge) {
  return pxToEnu(challenge.a, challenge.x, challenge.y, GROUND_U);
}

function compassDir(de, dn) {
  const deg = ((Math.atan2(de, dn) * 180 / Math.PI) + 360) % 360;
  const dirs = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return dirs[Math.round(deg / 45) % 8];
}

export function evaluatePeepholeGuess(targetEnu, guessEnu, attempt = 1) {
  const de = targetEnu[0] - guessEnu[0];
  const dn = targetEnu[1] - guessEnu[1];
  const distM = Math.round(Math.hypot(de, dn));
  const hit = distM <= PEEPHOLE_HIT_RADIUS_M;
  const triesUsed = Math.max(1, Math.min(PEEPHOLE_MAX_TRIES, attempt));
  const done = hit || triesUsed >= PEEPHOLE_MAX_TRIES;
  const badge = hit ? '🟢' : distM < 420 ? '🟡' : '🔴';
  const dir = compassDir(de, dn);
  const nextAperture = PEEPHOLE_APERTURES[Math.min(PEEPHOLE_APERTURES.length - 1, triesUsed)];
  let message;
  if (hit) {
    message = `Spot on! ${distM} m away in ${triesUsed}/${PEEPHOLE_MAX_TRIES} ${triesUsed === 1 ? 'try' : 'tries'}.`;
  } else if (done) {
    message = `Out of tries: ${distM} m away (look ${dir}).`;
  } else {
    message = `${distM} m off: look ${dir}. Aperture widened!`;
  }
  return { hit, distM, dir, badge, message, done, nextAperture };
}

export function renderPeepholeCrop(targetCanvas, sourceCanvas, aperturePx = PEEPHOLE_APERTURES[0], label = '') {
  const size = PEEPHOLE_CROP_PX;
  const dpr = typeof devicePixelRatio === 'number' ? Math.min(2, devicePixelRatio) : 1;
  targetCanvas.width = size * dpr;
  targetCanvas.height = size * dpr;
  targetCanvas.style.width = `${size}px`;
  targetCanvas.style.height = `${size}px`;
  const ctx = targetCanvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);

  const r = size / 2 - 4;
  ctx.save();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, r, 0, 6.283);
  ctx.clip();

  if (sourceCanvas && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
    const sw = sourceCanvas.width, sh = sourceCanvas.height;
    const sample = Math.min(sw, sh, Math.max(120, Math.round(aperturePx * (sw / Math.max(1, innerWidth || sw)))));
    const sx = Math.round((sw - sample) / 2);
    const sy = Math.round((sh - sample) / 2);
    ctx.drawImage(sourceCanvas, sx, sy, sample, sample, 4, 4, size - 8, size - 8);
  } else {
    // Graceful stylized fallback when map tiles are unavailable (offline/test mode)
    const g = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, r);
    g.addColorStop(0, '#3a5869');
    g.addColorStop(1, '#1c2b35');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(244,232,198,0.28)';
    ctx.lineWidth = 1;
    for (let k = 24; k < size; k += 24) {
      ctx.beginPath(); ctx.moveTo(k, 0); ctx.lineTo(k, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k); ctx.lineTo(size, k); ctx.stroke();
    }
    ctx.fillStyle = '#f2e8cf';
    ctx.font = '600 12px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(label || 'Peephole Crop', size / 2, size / 2);
  }

  // Subtle dark vignette around peephole inner edge
  const vig = ctx.createRadialGradient(size / 2, size / 2, r * 0.65, size / 2, size / 2, r);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(10,16,22,0.45)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  // Crisp brass-and-ink aperture bezel
  ctx.strokeStyle = '#c99b4a';
  ctx.lineWidth = 3.5;
  ctx.beginPath(); ctx.arc(size / 2, size / 2, r + 1.5, 0, 6.283); ctx.stroke();
  ctx.strokeStyle = 'rgba(18,28,36,0.65)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(size / 2, size / 2, r - 0.5, 0, 6.283); ctx.stroke();
}

export function formatPeepholeScorecard({ daily = false, dateKey = '', badges = [], won = false, distM = 0, url = 'https://isoburlington.com/' }) {
  const head = daily ? `Isometric Burlington Daily Peephole ${dateKey}` : 'Isometric Burlington Peephole Duel';
  const row = badges.join('') || '🔴';
  const summary = won
    ? `Solved in ${badges.length}/${PEEPHOLE_MAX_TRIES} (${distM}m)`
    : `Missed (${distM}m off)`;
  return `${head}\n🔍 ${row} · ${summary}\n${url}`;
}

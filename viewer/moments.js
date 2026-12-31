// Local moments: snow lying on the ground, fireworks over the waterfront on July 3 and New Year's Eve,
// Champ surfacing in the lake now and then, and holiday lights on the Church Street Marketplace.
// They follow Burlington's calendar and clock; a link can ask for one (#...&m=fireworks) on any day.
import { llaToEnu, enuToPx, GROUND_U } from './geo.js';
import { burlingtonClock } from './transit.js';
import { MOMENTS } from './share.js';

const LAKE_U = -0.9;                                     // the lake's surface (m, ENU up)
export const FW_SITE = [44.4790, -73.2262];              // the barge off Waterfront Park
// open water inside the drawn area in all four views, nearest the waterfront first
export const CHAMP_SPOTS = [[44.4772, -73.2275], [44.4850, -73.2330], [44.4700, -73.2280], [44.4740, -73.2320], [44.4620, -73.2320], [44.4900, -73.2440]];
const CHAMP_EVERY = 300, CHAMP_FOR = 40;                 // seconds: a chance to surface every 5 minutes, for 40 s
const MARKET = [44.4762, 44.4806];                       // Church Street Marketplace: Main Street to Pearl Street
const BULBS = ['#ff5a4e', '#ffd25a', '#5ad16a', '#5aa8ff', '#ff8ae0', '#fff3c4'];
const hash = i => ((Math.imul(i | 0, 2654435761) >>> 0) / 4294967296);

// ---------- Midnight Burlington Night Owl vignettes & localStorage stamp card ----------
export const NIGHT_OWL_KEY = 'iso-night-owl-v1';
export const NIGHT_OWL_VIGNETTES = [
  {
    id: 'firepits',
    name: 'Old North End Firepits',
    lat: 44.4864, lon: -73.2136, h: 36,
    color: '#ff9642',
    blurb: 'Backyard maple-wood firepits glowing across the Old North End after dark.',
    spots: [
      [44.4864, -73.2148], [44.4852, -73.2116], [44.4876, -73.2130],
      [44.4846, -73.2164], [44.4882, -73.2102],
    ],
  },
  {
    id: 'arthop',
    name: 'South End Art Hop Parade',
    lat: 44.4648, lon: -73.2142, h: 32,
    color: '#e65cff',
    blurb: 'Gallery string lights and glowing lantern floats pulsing down Pine Street.',
    route: [
      [44.4682, -73.2142], [44.4660, -73.2142], [44.4638, -73.2142], [44.4614, -73.2142],
    ],
  },
  {
    id: 'kayaks',
    name: 'Breakwater Lantern Kayaks',
    lat: 44.4748, lon: -73.2242, h: 0,
    color: '#4de2c8',
    blurb: 'Nighttime paddlers gliding behind the stone breakwater with glowing bow lanterns.',
    spots: [
      [44.4770, -73.2244], [44.4745, -73.2241], [44.4721, -73.2239],
    ],
  },
  {
    id: 'drums',
    name: 'Battery Park Drum Circle',
    lat: 44.4807, lon: -73.2202, h: 42,
    color: '#ffcf54',
    blurb: 'Sunset and twilight acoustic drum circle overlooking Lake Champlain from Battery Park.',
    spots: [[44.4807, -73.2202]],
  },
];

const VIGNETTES_ENU = NIGHT_OWL_VIGNETTES.map(v => {
  const [e, n, u] = llaToEnu(v.lat, v.lon, v.h);
  const spotsEnu = (v.spots || []).map(([la, lo]) => llaToEnu(la, lo, v.h));
  const routeEnu = (v.route || []).map(([la, lo]) => llaToEnu(la, lo, v.h));
  return { ...v, e, n, u, spotsEnu, routeEnu };
});

export function loadNightOwlStamps(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try {
    const raw = storage?.getItem?.(NIGHT_OWL_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    const valid = new Set(NIGHT_OWL_VIGNETTES.map(v => v.id));
    return Array.isArray(arr) ? arr.filter(id => valid.has(id)) : [];
  } catch {
    return [];
  }
}

export function stampNightOwl(id, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const valid = NIGHT_OWL_VIGNETTES.some(v => v.id === id);
  const cur = loadNightOwlStamps(storage);
  if (!valid || cur.includes(id)) return { stamps: cur, added: false };
  const next = [...cur, id];
  try { storage?.setItem?.(NIGHT_OWL_KEY, JSON.stringify(next)); } catch {}
  return { stamps: next, added: true };
}

export function nightOwlProgress(stamps = []) {
  const total = NIGHT_OWL_VIGNETTES.length;
  const count = new Set(stamps).size;
  return { count, total, complete: count >= total };
}

// Sample a decoded gull flight path [{ e, n, alt }, ...] at normalized loop progress tNorm in [0, 1).
export function sampleGullPath(pts, tNorm) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  const n = pts.length;
  const u = (((tNorm % 1) + 1) % 1) * (n - 1);
  const i = Math.min(n - 2, Math.floor(u));
  const f = u - i;
  const a = pts[i], b = pts[i + 1];
  const de = b.e - a.e, dn = b.n - a.n;
  return {
    e: a.e + de * f,
    n: a.n + dn * f,
    alt: a.alt + (b.alt - a.alt) * f,
    de, dn,
  };
}

// ---------- snow on the ground ----------
// 0 with less than a centimetre lying, 1 from ten centimetres
export function snowCover(depthM) {
  if (depthM == null || !Number.isFinite(depthM)) return 0;
  return Math.max(0, Math.min(1, (depthM - 0.01) / 0.09));
}
// how white the map is: a chosen weather decides it; live, the measured depth does (or, without one,
// a little while it is snowing)
export function groundSnow(mode, depthM, falling) {
  if (mode === 'snow') return 1;
  if (mode !== 'live') return 0;
  if (depthM != null && Number.isFinite(depthM)) return snowCover(depthM);
  return falling ? 0.4 : 0;
}
export async function fetchSnowDepth() {
  const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=44.47&longitude=-73.15&current=snow_depth');
  if (!r.ok) throw new Error(`open-meteo ${r.status}`);
  const d = (await r.json())?.current?.snow_depth;
  if (typeof d !== 'number') throw new Error('no snow depth');
  return d;
}

// ---------- the calendar ----------
// which moments are on at this instant, by Burlington's clock
export function momentsAt(date = new Date(), opts = {}) {
  const { ymd, s } = burlingtonClock(date);
  const md = ymd.slice(4), h = s / 3600;
  const fireworks = (md === '0703' && h >= 21.25 && h < 22.25) ||       // Independence Day, over the lake
    (md === '1231' && h >= 23.75) || (md === '0101' && h < 0.33);       // New Year
  const holiday = opts.seasonMode === 'winter' || md >= '1120' || md === '0101'; // late November to New Year's Day, or illustrative Winter preview
  return { fireworks, holiday, champ: champAt(date.getTime() / 1000) };
}
// Champ: every five minutes there is a chance it surfaces, at one of the lake spots, for 40 seconds.
// Gives { spot, t } with t running 0..1 while it is up, or null.
export function champAt(epochS) {
  const k = Math.floor(epochS / CHAMP_EVERY), into = epochS - k * CHAMP_EVERY;
  if (into >= CHAMP_FOR || hash(k + 7) >= 0.45) return null;
  return { spot: Math.floor(hash(k + 101) * CHAMP_SPOTS.length), t: into / CHAMP_FOR };
}

// ---------- drawing ----------
export class MomentLayer {
  constructor(canvas, map, toLL, getAngle, inRegion, loop = null) {
    Object.assign(this, { c: canvas, ctx: canvas.getContext('2d'), map, toLL, getAngle, inRegion, loop });
    // like the cars, these start switched off for people who ask for less motion
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.on = !this.reduced; this.forced = null; this.seasonMode = 'auto'; this.night = 0; this.golden = 0; this.offsetMs = 0; this.zooming = false; this.needsClear = false;
    this.shells = []; this.sparks = []; this.nextShell = 0; this.bulbs = null; this.champBox = null;
    this.issInfo = null; this.issBox = null;
    this.gullPath = null; this.gullBox = null;
    this.owlBoxes = [];
    this.drawn = { fireworks: 0, champ: false, holiday: 0, nightOwls: 0, iss: false, gull: false };
    this.onShown = () => {}; this.onFrame = () => {}; this.onBurst = () => {};
    this.last = performance.now();
    this.resize(); addEventListener('resize', () => this.resize());
    map.on('zoomstart', () => { this.zooming = true; this.clearIdle(); });
    map.on('zoomend', () => { this.zooming = false; this.loop?.wake(); });
    map.on('move', () => this.loop?.wake());
    if (loop) loop.add('moments', this);
    else {
      const step = t => { requestAnimationFrame(step); if (this.isActive()) this.frame(t); else if (this.needsClear) this.clearIdle(); };
      requestAnimationFrame(step);
    }
  }
  setIss(info) {
    this.issInfo = info || null;
    this.loop?.wake();
  }
  setGullPath(pts) {
    this.gullPath = Array.isArray(pts) && pts.length >= 2 ? pts : null;
    if (this.gullPath && !this.on) this.on = true;
    this.loop?.wake();
  }
  isActive() {
    return (this.on || !!this.gullPath) && this.map._loaded && !this.zooming;
  }
  clearIdle() {
    this.ctx.clearRect(0, 0, innerWidth, innerHeight);
    this.drawn = { fireworks: 0, champ: false, holiday: 0, nightOwls: 0, iss: false, gull: false };
    this.champBox = null;
    this.issBox = null;
    this.gullBox = null;
    this.owlBoxes = [];
    this.shells.length = 0; this.sparks.length = 0;
    this.needsClear = false;
  }
  resize() {
    const d = Math.min(devicePixelRatio || 1, 2);
    this.c.width = innerWidth * d; this.c.height = innerHeight * d; this.ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  // the Marketplace's stretch of Church Street, from labels.json: bulbs every 2.5 m on both sides
  useStreets(streets) {
    const bulbs = [];
    for (const [name, , pts, hidden] of streets) {
      if (name !== 'Church Street') continue;
      const enu = pts.map(([la, lo, h]) => llaToEnu(la, lo, h));
      for (let i = 0; i + 1 < pts.length; i++) {
        const [e0, n0, u0] = enu[i], [e1, n1, u1] = enu[i + 1];
        const len = Math.hypot(e1 - e0, n1 - n0); if (!len) continue;
        const px = -(n1 - n0) / len, py = (e1 - e0) / len;
        for (let d = 0; d < len; d += 2.5) {
          const t = d / len, lat = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t;
          if (lat < MARKET[0] || lat > MARKET[1]) continue;
          for (const side of [-1, 1]) {
            const k = bulbs.length;
            bulbs.push({ e: e0 + (e1 - e0) * t + px * 5 * side, n: n0 + (n1 - n0) * t + py * 5 * side, u: u0 + (u1 - u0) * t + 3 + hash(k) * 2.5,
              p: i + t, hidden, color: BULBS[Math.floor(hash(k + 3) * BULBS.length)], ph: hash(k + 9) * 6.283 });
          }
        }
      }
    }
    this.bulbs = bulbs;
  }
  now() { return new Date(Date.now() + this.offsetMs); }
  active() {
    // a moment a link asks for comes on top of whatever Burlington's calendar has on
    const on = momentsAt(this.now(), { seasonMode: this.seasonMode });
    if (this.forced === 'fireworks') on.fireworks = true;
    if (this.forced === 'holiday') on.holiday = true;
    if (this.forced === 'champ') on.champ = { spot: 0, t: this.reduced ? 0.5 : ((Date.now() / 1000) % CHAMP_FOR) / CHAMP_FOR * 0.7 + 0.15 };
    if (this.forced === 'arthop') on.arthop = true;
    if (this.forced === 'firepits') on.firepits = true;
    return on;
  }
  // screen = origin + E*e + N*n + U*u (the projection is linear): worked out once a frame
  basis() {
    const a = this.getAngle();
    const p = (e, n, u) => { const [x, y] = enuToPx(a, e, n, u); return this.map.latLngToContainerPoint(this.toLL(x, y)); };
    // Leaflet rounds screen points to whole pixels, so measure each axis over a kilometre
    const K = 1000, o = p(0, 0, 0), E = p(K, 0, 0), N = p(0, K, 0), U = p(0, 0, K);
    const B = { ox: o.x, oy: o.y, ex: (E.x - o.x) / K, ey: (E.y - o.y) / K, nx: (N.x - o.x) / K, ny: (N.y - o.y) / K, ux: (U.x - o.x) / K, uy: (U.y - o.y) / K };
    B.at = (e, n, u) => [B.ox + B.ex * e + B.nx * n + B.ux * u, B.oy + B.ey * e + B.ny * n + B.uy * u];
    B.mpx = Math.max(Math.hypot(B.ex, B.ey), Math.hypot(B.nx, B.ny));   // screen px per metre across the screen
    return B;
  }
  frame(t) {
    this.needsClear = true;
    const dt = Math.min(0.05, (t - this.last) / 1000); this.last = t;
    const { ctx } = this;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    this.drawn = { fireworks: 0, champ: false, holiday: 0, nightOwls: 0, iss: false, gull: false };
    this.champBox = null; this.issBox = null; this.gullBox = null; this.owlBoxes = [];
    if ((!this.on && !this.gullPath) || !this.map._loaded || this.zooming) { this.shells.length = 0; this.sparks.length = 0; return; }
    const on = this.active();
    const B = this.basis(), a = this.getAngle();
    const near = ([x, y], m = 1) => x > -innerWidth * m && y > -innerHeight * m && x < innerWidth * (1 + m) && y < innerHeight * (1 + m);
    // lights and fireworks are night things, even when a link asks for them: choosing day puts them out
    const dark = this.night > 0.35;
    if (this.on) {
      if (on.holiday && dark && this.bulbs && this.map.getZoom() >= -3.25) this.holiday(B, a, t);
      if (!dark) { this.shells.length = 0; this.sparks.length = 0; }
      else if (on.fireworks || this.sparks.length) {
        const [fe, fn] = llaToEnu(FW_SITE[0], FW_SITE[1], 0);
        if (near(B.at(fe, fn, 150), 0.5)) this.fireworks(B, dt, on.fireworks, fe, fn);
        else { this.shells.length = 0; this.sparks.length = 0; }
      }
      if (on.champ) this.champ(B, on.champ, t);
      if (dark || this.golden > 0.25 || on.arthop || on.firepits) this.drawNightOwls(B, t, dark, on);
      if ((dark || this.golden > 0.2 || this.issInfo?.overhead) && this.issInfo) this.drawIssDot(t);
    }
    if (this.gullPath) this.drawGullRibbon(B, t);
    for (const k of MOMENTS) if (k === 'champ' ? this.drawn.champ : (this.drawn[k] > 0)) this.onShown(k);
    this.onFrame();
  }
  drawNightOwls(B, t, dark, on) {
    const { ctx } = this;
    const sec = this.reduced ? 0 : t / 1000;
    const z = this.map.getZoom();
    if (z < -4.25) return;
    ctx.save();
    for (const v of VIGNETTES_ENU) {
      const activeV = v.id === 'drums'
        ? (dark || this.golden > 0.25)
        : (dark || (v.id === 'arthop' && on.arthop) || (v.id === 'firepits' && on.firepits));
      if (!activeV) continue;

      const [cx, cy] = B.at(v.e, v.n, v.u);
      if (cx < -160 || cy < -160 || cx > innerWidth + 160 || cy > innerHeight + 160) continue;

      if (v.id === 'firepits') {
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < v.spotsEnu.length; i++) {
          const [e, n, u] = v.spotsEnu[i];
          const [x, y] = B.at(e, n, u + 2);
          const flick = 0.72 + 0.28 * Math.sin(sec * (5.2 + i * 1.1) + i * 2.3);
          const r = Math.max(8, Math.min(24, B.mpx * 12));
          const g = ctx.createRadialGradient(x, y, 0, x, y, r);
          g.addColorStop(0, `rgba(255,214,120,${(0.75 * flick).toFixed(3)})`);
          g.addColorStop(0.45, `rgba(255,118,46,${(0.42 * flick).toFixed(3)})`);
          g.addColorStop(1, 'rgba(255,90,30,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
          // Tiny rising embers
          for (let em = 0; em < 2; em++) {
            const ep = (sec * 0.75 + i * 0.37 + em * 0.5) % 1;
            const ex = x + Math.sin(sec * 3 + i + em * 4) * 3.5;
            const ey = y - ep * r * 1.25;
            ctx.fillStyle = `rgba(255,220,140,${((1 - ep) * 0.85).toFixed(3)})`;
            ctx.beginPath(); ctx.arc(ex, ey, 1.3, 0, 6.283); ctx.fill();
          }
        }
        ctx.globalCompositeOperation = 'source-over';
      } else if (v.id === 'arthop') {
        ctx.globalCompositeOperation = 'lighter';
        const cols = ['#ff5ce8', '#4ee8ff', '#ffd652', '#ff7a52'];
        for (let i = 0; i + 1 < v.routeEnu.length; i++) {
          const [e0, n0, u0] = v.routeEnu[i], [e1, n1, u1] = v.routeEnu[i + 1];
          for (let k = 0; k < 5; k++) {
            const f = (k / 5 + sec * 0.08) % 1;
            const [x, y] = B.at(e0 + (e1 - e0) * f, n0 + (n1 - n0) * f, u0 + (u1 - u0) * f + 4);
            const pulse = 0.65 + 0.35 * Math.sin(sec * 3.4 + i * 2 + k * 1.4);
            const r = Math.max(7, Math.min(20, B.mpx * 10));
            const col = cols[(i * 5 + k) % cols.length];
            ctx.fillStyle = col;
            ctx.globalAlpha = 0.25 * pulse;
            ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
            ctx.globalAlpha = 0.9 * pulse;
            ctx.beginPath(); ctx.arc(x, y, Math.max(2, r * 0.28), 0, 6.283); ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      } else if (v.id === 'kayaks') {
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < v.spotsEnu.length; i++) {
          const [e0, n0] = v.spotsEnu[i];
          const e = e0 + Math.sin(sec * 0.25 + i * 2.1) * 18;
          const n = n0 + Math.cos(sec * 0.22 + i * 1.7) * 34;
          const [x, y] = B.at(e, n, LAKE_U + 0.5);
          const r = Math.max(8, Math.min(22, B.mpx * 11));
          const g = ctx.createRadialGradient(x, y, 0, x, y, r);
          g.addColorStop(0, i % 2 === 0 ? 'rgba(255,226,130,0.85)' : 'rgba(92,244,218,0.85)');
          g.addColorStop(0.5, i % 2 === 0 ? 'rgba(255,168,72,0.32)' : 'rgba(52,208,196,0.30)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
        }
        ctx.globalCompositeOperation = 'source-over';
      } else if (v.id === 'drums') {
        const [e, n, u] = v.spotsEnu[0];
        const [x, y] = B.at(e, n, u + 2);
        const beat = (sec * 1.15) % 1;
        const r = Math.max(10, Math.min(34, (10 + beat * 24) * Math.max(0.7, B.mpx * 0.7)));
        ctx.strokeStyle = `rgba(255,212,102,${((1 - beat) * 0.72).toFixed(3)})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.55, 0, 0, 6.283); ctx.stroke();
        ctx.fillStyle = 'rgba(255,186,84,0.85)';
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * 6.283 + sec * 0.15;
          ctx.beginPath(); ctx.arc(x + Math.cos(ang) * 7, y + Math.sin(ang) * 4, 2, 0, 6.283); ctx.fill();
        }
      }

      this.owlBoxes.push({ v, x0: cx - 28, x1: cx + 28, y0: cy - 28, y1: cy + 28 });
      this.drawn.nightOwls++;
    }
    ctx.restore();
  }
  drawIssDot(t) {
    const { ctx } = this;
    const sec = this.reduced ? 0 : t / 1000;
    const W = innerWidth, H = innerHeight;
    // Smooth orbital arc sweeping across upper sky (live elevation tweaks height)
    const phase = ((sec / 55) + 0.18) % 1;
    const x = W * (0.12 + phase * 0.76);
    const arcY = Math.min(H * 0.22, 150) - Math.sin(phase * Math.PI) * 38;
    ctx.save();
    // Subtle orbital trail
    ctx.strokeStyle = 'rgba(220,238,255,0.28)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(Math.max(20, x - 64), arcY + 12);
    ctx.lineTo(x, arcY);
    ctx.stroke();
    ctx.setLineDash([]);
    // Glowing ISS dot
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(x, arcY, 0, x, arcY, 13);
    g.addColorStop(0, 'rgba(255,252,232,0.95)');
    g.addColorStop(0.35, 'rgba(160,218,255,0.55)');
    g.addColorStop(1, 'rgba(160,218,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, arcY, 13, 0, 6.283); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(x, arcY, 2.6, 0, 6.283); ctx.fill();
    ctx.restore();
    this.issBox = { x0: x - 18, x1: x + 18, y0: arcY - 18, y1: arcY + 18 };
    this.drawn.iss = true;
  }
  drawGullRibbon(B, t) {
    const pts = this.gullPath;
    if (!pts || pts.length < 2) return;
    const { ctx } = this;
    const sec = this.reduced ? 0 : t / 1000;
    const tNorm = (sec % 30) / 30;
    const cur = sampleGullPath(pts, tNorm);
    if (!cur) return;

    ctx.save();
    // Dashed sky ribbon over the isometric roofs
    ctx.strokeStyle = this.night > 0.5 ? 'rgba(255,222,140,0.65)' : 'rgba(184,70,45,0.58)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const [x, y] = B.at(p.e, p.n, GROUND_U + p.alt);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    // Ground shadow projected at GROUND_U
    const [sx, sy] = B.at(cur.e, cur.n, GROUND_U);
    ctx.fillStyle = 'rgba(12,20,28,0.34)';
    ctx.beginPath();
    ctx.ellipse(sx, sy, 8, 3.8, 0, 0, 6.283);
    ctx.fill();

    // Illustrated flapping gull at GROUND_U + alt
    const [gx, gy] = B.at(cur.e, cur.n, GROUND_U + cur.alt);
    const [ax, ay] = B.at(cur.e + cur.de, cur.n + cur.dn, GROUND_U + cur.alt);
    const dir = ax >= gx ? 1 : -1;
    const flap = Math.sin(sec * 7.5) * 4.2;
    ctx.save();
    ctx.translate(gx, gy);
    ctx.scale(dir, 1);
    ctx.strokeStyle = '#18242e';
    ctx.fillStyle = '#fbfaf6';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Body + wings
    ctx.beginPath();
    ctx.moveTo(-11, -2 - flap);
    ctx.quadraticCurveTo(-4, -8 - flap * 0.4, 0, -1);
    ctx.quadraticCurveTo(4, -8 - flap * 0.4, 11, -2 - flap);
    ctx.quadraticCurveTo(5, 1, 0, 2);
    ctx.quadraticCurveTo(-5, 1, -11, -2 - flap);
    ctx.fill();
    ctx.stroke();
    // Warm amber beak
    ctx.fillStyle = '#e89b32';
    ctx.beginPath(); ctx.moveTo(7, -1); ctx.lineTo(11, 0); ctx.lineTo(7, 1.4); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.restore();

    this.gullBox = { x0: gx - 20, x1: gx + 20, y0: gy - 18, y1: gy + 14, alt: Math.round(cur.alt) };
    this.drawn.gull = true;
  }
  holiday(B, a, t) {
    const { ctx } = this;
    const r = Math.max(1.5, Math.min(3.5, B.mpx * 0.5));
    ctx.globalCompositeOperation = 'lighter';
    for (const b of this.bulbs) {
      const h = b.hidden[a];
      let hid = false; for (let i = 0; i < h.length; i += 2) if (b.p >= h[i] && b.p <= h[i + 1]) { hid = true; break; }
      if (hid) continue;
      const [x, y] = B.at(b.e, b.n, b.u);
      if (x < -10 || y < -10 || x > innerWidth + 10 || y > innerHeight + 10) continue;
      const tw = this.reduced ? 0.85 : 0.65 + 0.35 * Math.sin(t / 420 + b.ph);
      ctx.globalAlpha = 0.35 * tw; ctx.fillStyle = b.color;
      ctx.beginPath(); ctx.arc(x, y, r * 2.6, 0, 6.283); ctx.fill();
      ctx.globalAlpha = tw;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
      this.drawn.holiday++;
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  fireworks(B, dt, launching, fe, fn) {
    const { ctx } = this;
    const now = performance.now() / 1000;
    if (this.reduced) {
      // less motion: three bursts held still in the sky, nothing launching or flashing
      if (launching && !this.sparks.length) for (const [de, dn, top, hue] of [[-40, 10, 230, 350], [30, -20, 270, 45], [5, 35, 200, 200]]) {
        const n = 48;
        for (let i = 0; i < n; i++) {
          const z = 1 - 2 * (i + 0.5) / n, rr = Math.sqrt(1 - z * z), ph = i * 2.39996, d = 45;
          this.sparks.push({ ce: fe + de, cn: fn + dn, cu: top, e: Math.cos(ph) * rr * d, n: Math.sin(ph) * rr * d, u: z * d, ve: 0, vn: 0, vu: 0, life: 0.4, max: 1e9, hue, drag: 0 });
        }
      }
      if (!launching) this.sparks.length = 0;
    } else if (launching && now >= this.nextShell) {
      this.shells.push({ e: fe + (Math.random() - 0.5) * 60, n: fn + (Math.random() - 0.5) * 60, top: 200 + Math.random() * 110, t: 0, rise: 1.2 + Math.random() * 0.5,
        hue: Math.floor(Math.random() * 360), kind: Math.random() < 0.3 ? 'willow' : 'peony' });
      this.nextShell = now + 0.3 + Math.random() * 0.7;
    }
    const g = 9.8 * 0.55;
    ctx.globalCompositeOperation = 'lighter';
    // rising shells: a short climbing streak
    for (const s of this.shells) {
      s.t += dt;
      const k = Math.min(1, s.t / s.rise), u = LAKE_U + (s.top - LAKE_U) * (1 - (1 - k) * (1 - k));
      const [x, y] = B.at(s.e, s.n, u), [x0, y0] = B.at(s.e, s.n, Math.max(LAKE_U, u - 14));
      ctx.strokeStyle = 'rgba(255,220,170,0.8)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x, y); ctx.stroke();
      if (k >= 1) {
        s.done = true;
        this.onBurst(s.e, s.n, s.hue);
        const n = 70, speed = s.kind === 'willow' ? 38 : 58;
        for (let i = 0; i < n; i++) {
          // an even spread over a sphere
          const z = 1 - 2 * (i + 0.5) / n, rr = Math.sqrt(1 - z * z), ph = i * 2.39996;
          const v = speed * (0.85 + Math.random() * 0.3);
          this.sparks.push({ ce: s.e, cn: s.n, cu: s.top, e: 0, n: 0, u: 0, ve: Math.cos(ph) * rr * v, vn: Math.sin(ph) * rr * v, vu: z * v, life: 0,
            max: (s.kind === 'willow' ? 2.6 : 1.7) + Math.random() * 0.4, hue: s.hue + (Math.random() - 0.5) * 30, drag: s.kind === 'willow' ? 1.6 : 1.1 });
        }
      }
    }
    this.shells = this.shells.filter(s => !s.done);
    const r = Math.max(1.4, Math.min(3, B.mpx * 0.6));
    // zoomed out, a real-size burst is a speck: draw each burst at least ~70 px across, about its centre
    const k = Math.max(1, 70 / (60 * B.mpx));
    const at = p => { const [cx, cy] = B.at(p.ce, p.cn, p.cu); return [cx + (B.ex * p.e + B.nx * p.n + B.ux * p.u) * k, cy + (B.ey * p.e + B.ny * p.n + B.uy * p.u) * k]; };
    for (const p of this.sparks) {
      const [x0, y0] = at(p);
      if (!this.reduced) {
        p.e += p.ve * dt; p.n += p.vn * dt; p.u += p.vu * dt;
        const d = Math.exp(-p.drag * dt); p.ve *= d; p.vn *= d; p.vu = p.vu * d - g * dt;
        p.life += dt;
      }
      const [x, y] = at(p);
      const fade = Math.max(0, 1 - p.life / p.max);
      ctx.strokeStyle = ctx.fillStyle = `hsla(${p.hue},100%,${55 + 20 * fade}%,${fade})`;
      ctx.lineWidth = r; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x + (x - x0) * 0.5, y + (y - y0) * 0.5); ctx.stroke();
      if (fade > 0.8) { ctx.globalAlpha = (fade - 0.8) * 0.6; ctx.beginPath(); ctx.arc(x, y, r * 2.2, 0, 6.283); ctx.fill(); ctx.globalAlpha = 1; }
      this.drawn.fireworks++;
    }
    this.sparks = this.sparks.filter(p => p.life < p.max && p.cu + p.u * k > LAKE_U);
    ctx.globalCompositeOperation = 'source-over';
  }
  // three humps and a head, in the drawing's ink, rising out of the water and sinking back
  champ(B, c, t) {
    const [la, lo] = CHAMP_SPOTS[c.spot];
    const [e, n] = llaToEnu(la, lo, 0);
    const [x, y] = B.at(e, n, LAKE_U);
    if (x < -80 || y < -80 || x > innerWidth + 80 || y > innerHeight + 80) return;
    const { ctx } = this;
    const s = Math.max(1.1, Math.min(5, B.mpx));               // body ~60 m long, never too small to spot
    const up = this.reduced ? 1 : Math.min(1, c.t / 0.15, (1 - c.t) / 0.15);      // surfacing and diving (or simply there)
    const bob = this.reduced ? 0 : Math.sin(t / 600) * 1.2 * s;
    const dir = Math.sign(B.ex) || 1;                          // swim the same way on screen in every view
    const ink = '#14201a', body = this.night > 0.5 ? '#4f7a62' : '#5e9a6e', belly = this.night > 0.5 ? '#6f9a80' : '#9cc79f';
    ctx.save(); ctx.translate(x, y); ctx.scale(dir, 1);
    // ripples
    ctx.strokeStyle = `rgba(240,248,250,${0.8 * up})`; ctx.lineWidth = Math.max(1.2, s * 0.8);
    for (const [hx, w] of [[-26, 9], [-12, 8], [2, 8], [16, 6]]) { ctx.beginPath(); ctx.ellipse(hx * s, 1.5 * s, w * s, 2 * s, 0, 0, 6.283); ctx.stroke(); }
    // clip at the waterline so it comes up out of the lake
    ctx.beginPath(); ctx.rect(-60 * s, -60 * s, 120 * s, 61 * s); ctx.clip();
    ctx.translate(0, (1 - up) * 22 * s + bob);
    ctx.lineWidth = Math.max(1, 1.1 * s); ctx.strokeStyle = ink; ctx.lineJoin = 'round';
    const hump = (cx, w, h) => {
      ctx.beginPath(); ctx.moveTo(cx - w, 0); ctx.bezierCurveTo(cx - w, -h * 1.3, cx + w, -h * 1.3, cx + w, 0); ctx.closePath();
      ctx.fillStyle = body; ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - w * 0.6, -1); ctx.bezierCurveTo(cx - w * 0.5, -h * 0.5, cx + w * 0.5, -h * 0.5, cx + w * 0.6, -1);
      ctx.fillStyle = belly; ctx.fill();
    };
    hump(-26 * s, 6 * s, 5 * s); hump(-12 * s, 6.5 * s, 7 * s); hump(2 * s, 6 * s, 6 * s);
    // neck and head
    ctx.beginPath();
    ctx.moveTo(10 * s, 0); ctx.bezierCurveTo(12 * s, -10 * s, 14 * s, -18 * s, 20 * s, -19 * s);
    ctx.quadraticCurveTo(26 * s, -19.5 * s, 27 * s, -16.5 * s); ctx.quadraticCurveTo(23 * s, -15 * s, 19 * s, -14.5 * s);
    ctx.bezierCurveTo(17 * s, -10 * s, 17 * s, -4 * s, 18 * s, 0); ctx.closePath();
    ctx.fillStyle = body; ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#f4f0dc'; ctx.beginPath(); ctx.arc(21.5 * s, -17.6 * s, 1.1 * s, 0, 6.283); ctx.fill();
    ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(21.8 * s, -17.6 * s, 0.55 * s, 0, 6.283); ctx.fill();
    ctx.restore();
    if (up > 0.3) {
      const x0 = dir > 0 ? x - 34 * s : x - 28 * s, x1 = dir > 0 ? x + 28 * s : x + 34 * s;
      this.champBox = { x0: Math.min(x0, x1) - 6, x1: Math.max(x0, x1) + 6, y0: y - 22 * s - 6, y1: y + 6 };
      this.drawn.champ = true;
    }
  }
  hit(x, y) {
    if (this.issBox && x >= this.issBox.x0 && x <= this.issBox.x1 && y >= this.issBox.y0 && y <= this.issBox.y1) {
      return { iss: true, info: this.issInfo };
    }
    if (this.gullBox && x >= this.gullBox.x0 && x <= this.gullBox.x1 && y >= this.gullBox.y0 && y <= this.gullBox.y1) {
      return { gull: true, alt: this.gullBox.alt };
    }
    for (const box of this.owlBoxes) {
      if (x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1) return { owl: box.v };
    }
    const b = this.champBox;
    return b && x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 ? { champ: true } : null;
  }
  describe(hit) {
    if (hit?.iss) {
      const info = hit.info || this.issInfo || {};
      const badge = info.live ? 'Live CelesTrak GP' : 'Simulated orbit';
      return {
        name: info.name || 'ISS (ZARYA)',
        long: `Altitude ${info.altKm || 420} km · ${info.speedMph || 17500} mph · ${info.distKm != null ? `${info.distKm.toLocaleString()} km from BTV` : 'Low Earth orbit'}`,
        until: badge,
        color: '#8ec8ff',
      };
    }
    if (hit?.gull) {
      return {
        name: 'Lake Effect Gull Flight',
        long: `Replaying a 30s gull flight ribbon at ${hit.alt} m above Burlington roofs.`,
        until: 'Shared from flyburlington.com',
        color: '#b8462d',
      };
    }
    if (hit?.owl) {
      return {
        name: hit.owl.name,
        long: hit.owl.blurb,
        until: 'Tap to stamp your Night Owl card',
        color: hit.owl.color,
      };
    }
    return { name: 'Champ', long: "Lake Champlain's monster. People have reported sightings since the 1800s; the best-known photo was taken in 1977.", until: 'A legend, drawn here for fun', color: '#4f7d5f' };
  }
}

// Living water layer: wind-steered Lake Champlain ripples, golden-hour & moonlight water shimmer,
// summer sailboats tacking in Burlington Bay, and animated white-water cascade at Winooski Falls.
import { llaToEnu, enuToPx } from './geo.js';
import { inPoly } from './inpoly.js';

const LAKE_U = -0.9;
const WINOOSKI_FALLS = [44.48914, -73.18382, 26];

// Safe open-water polygon in Lake Champlain (eroded ~75m inside the shoreline from data/nom_lake.json)
const LAKE_RING_LL = [
  [44.4895, -73.2502], [44.48736, -73.24926], [44.48758, -73.24752], [44.48975, -73.24507],
  [44.49173, -73.24461], [44.49018, -73.23634], [44.48833, -73.23206], [44.48677, -73.23035],
  [44.48559, -73.23027], [44.48547, -73.22843], [44.48446, -73.22846], [44.48241, -73.22542],
  [44.48058, -73.22526], [44.47967, -73.22338], [44.47825, -73.22226], [44.47683, -73.2229],
  [44.47312, -73.2223], [44.47256, -73.22131], [44.47067, -73.2219], [44.46858, -73.21966],
  [44.46618, -73.21966], [44.46016, -73.2227], [44.45938, -73.2244], [44.45718, -73.22532],
  [44.45713, -73.22671], [44.45526, -73.22921], [44.454, -73.23227], [44.45076, -73.23329],
  [44.44964, -73.23284], [44.44956, -73.23175], [44.44903, -73.23171], [44.44638, -73.2325],
  [44.44404, -73.23426], [44.443, -73.23363], [44.4421, -73.23137], [44.442, -73.22405],
  [44.44158, -73.22205], [44.4407, -73.22162], [44.4407, -73.24669], [44.44203, -73.2473],
  [44.44334, -73.25036], [44.44218, -73.25366], [44.4407, -73.25408], [44.4407, -73.2793],
  [44.5193, -73.2793], [44.5193, -73.27015], [44.51563, -73.26987], [44.51509, -73.27121],
  [44.51315, -73.27165], [44.51238, -73.2738], [44.50831, -73.27551], [44.50636, -73.27773],
  [44.50454, -73.27701], [44.50385, -73.27586], [44.50276, -73.27581], [44.50103, -73.27355],
  [44.49948, -73.27435], [44.49666, -73.27454], [44.49654, -73.27362], [44.49835, -73.27186],
  [44.50033, -73.27095], [44.50261, -73.27124], [44.50344, -73.27002], [44.50276, -73.26038],
  [44.50035, -73.2515], [44.49825, -73.24761], [44.49629, -73.24861], [44.49515, -73.24799],
  [44.49307, -73.24961],
];

const LAKE_ENU = LAKE_RING_LL.map(([la, lo]) => llaToEnu(la, lo, LAKE_U).slice(0, 2));
const FALLS_ENU = llaToEnu(...WINOOSKI_FALLS);
const hash = i => ((Math.imul(i | 0, 2654435761) >>> 0) / 4294967296);

// Curated gentle sailing tracks strictly inside open Burlington Bay water (clear of the breakwater)
const BOAT_LOOPS = [
  { c: [44.4778, -73.2375], rx: 280, ry: 220, speed: 0.022, ph: 0.2, hull: '#f4f1ea', sail: '#fffaf0', stripe: '#b8462d', size: 1.0 },
  { c: [44.4835, -73.2410], rx: 360, ry: 250, speed: -0.017, ph: 2.1, hull: '#26466d', sail: '#f8fafc', stripe: '#2a6f97', size: 1.15 },
  { c: [44.4712, -73.2355], rx: 260, ry: 240, speed: 0.019, ph: 4.0, hull: '#8d3b2b', sail: '#fff7e6', stripe: '#d97706', size: 0.95 },
  { c: [44.4645, -73.2390], rx: 380, ry: 240, speed: -0.015, ph: 1.3, hull: '#e9ecef', sail: '#ffffff', stripe: '#1d4f73', size: 1.05 },
  { c: [44.4875, -73.2460], rx: 320, ry: 200, speed: 0.021, ph: 5.1, hull: '#2d5a47', sail: '#fdfbf7', stripe: '#2d5a47', size: 0.9 },
  { c: [44.4755, -73.2445], rx: 440, ry: 280, speed: 0.014, ph: 3.3, hull: '#f5efe6', sail: '#fffdf8', stripe: '#c8472f', size: 1.2 },
].map(b => {
  const [e, n] = llaToEnu(b.c[0], b.c[1], LAKE_U);
  return { ...b, ce: e, cn: n };
});

// Pre-generate deterministic ripple anchor points strictly inside LAKE_ENU
const RIPPLES = (() => {
  const out = [];
  let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity;
  for (const [e, n] of LAKE_ENU) {
    if (e < e0) e0 = e; if (e > e1) e1 = e;
    if (n < n0) n0 = n; if (n > n1) n1 = n;
  }
  for (let i = 0; i < 420; i++) {
    const e = e0 + hash(i * 3 + 1) * (e1 - e0);
    const n = n0 + hash(i * 3 + 2) * (n1 - n0);
    if (!inPoly(LAKE_ENU, e, n)) continue;
    out.push({ e, n, len: 18 + hash(i * 3 + 3) * 34, ph: hash(i * 5 + 7) * 6.283, sp: 0.7 + hash(i * 7 + 11) * 0.8 });
  }
  return out;
})();

export class WaterLayer {
  constructor(canvas, map, toLL, getAngle, inRegion, loop = null) {
    Object.assign(this, { c: canvas, ctx: canvas.getContext('2d'), map, toLL, getAngle, inRegion, loop });
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.on = !this.reduced;
    this.night = 0;
    this.golden = 0;
    this.snow = 0;
    this.windMph = 6;
    this.windDeg = 270;
    this.zooming = false;
    this.needsClear = false;
    this.drawn = { ripples: 0, boats: 0, falls: false };
    this.resize();
    addEventListener('resize', () => this.resize());
    map.on('zoomstart', () => { this.zooming = true; this.clearIdle(); });
    map.on('zoomend', () => { this.zooming = false; this.loop?.wake(); });
    map.on('move', () => this.loop?.wake());
    if (loop) loop.add('water', this);
    else {
      const step = t => { requestAnimationFrame(step); if (this.isActive()) this.frame(t); else if (this.needsClear) this.clearIdle(); };
      requestAnimationFrame(step);
    }
  }
  resize() {
    const d = Math.min(devicePixelRatio || 1, 2);
    this.c.width = innerWidth * d; this.c.height = innerHeight * d;
    this.ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  setEnv({ night = 0, golden = 0, snow = 0, windMph = 6, windDeg = 270 }) {
    this.night = night; this.golden = golden; this.snow = snow;
    this.windMph = windMph; this.windDeg = windDeg;
    this.loop?.wake();
  }
  isActive() {
    return this.on && this.map._loaded && !this.zooming;
  }
  clearIdle() {
    this.ctx.clearRect(0, 0, innerWidth, innerHeight);
    this.drawn = { ripples: 0, boats: 0, falls: false };
    this.needsClear = false;
  }
  frame(t) {
    this.needsClear = true;
    const { ctx, map } = this;
    const W = innerWidth, H = innerHeight;
    ctx.clearRect(0, 0, W, H);
    this.drawn = { ripples: 0, boats: 0, falls: false };
    if (!this.on || !map._loaded || this.zooming) return;

    const a = this.getAngle(), z = map.getZoom(), s = 2 ** z, scale = s / 0.23;
    const o = map.latLngToContainerPoint(this.toLL(0, 0));
    const E = enuToPx(a, 1, 0, 0), N = enuToPx(a, 0, 1, 0), U = enuToPx(a, 0, 0, 1);
    const P = (e, n, u) => [o.x + s * (E[0] * e + N[0] * n + U[0] * u), o.y + s * (E[1] * e + N[1] * n + U[1] * u)];
    const sec = this.reduced ? 0 : t / 1000;

    // 1. Lake Champlain wind-steered ripples & solar/lunar shimmer
    const windSpeed = Math.min(18, Math.max(2, this.windMph || 5)) * 0.45;
    const toRad = (this.windDeg + 180) * Math.PI / 180;
    const driftE = Math.sin(toRad) * windSpeed, driftN = Math.cos(toRad) * windSpeed;

    const rippleColor = this.golden > 0.25
      ? `rgba(255,214,158,${(0.22 + this.golden * 0.28).toFixed(2)})`
      : this.night > 0.5
        ? `rgba(176,208,244,${(0.14 + (1 - this.snow * 0.5) * 0.1).toFixed(2)})`
        : this.snow > 0.5
          ? 'rgba(225,238,248,0.22)'
          : 'rgba(218,240,250,0.24)';

    ctx.strokeStyle = rippleColor;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1, Math.min(2.2, scale * 0.7));
    ctx.beginPath();
    for (const r of RIPPLES) {
      const sway = Math.sin(sec * r.sp + r.ph);
      const e = r.e + sway * 10 + (driftE * Math.sin(sec * 0.15 + r.ph));
      const n = r.n + Math.cos(sec * r.sp * 0.7 + r.ph) * 5 + (driftN * Math.sin(sec * 0.15 + r.ph));
      const [sx, sy] = P(e, n, LAKE_U);
      if (sx < -40 || sy < -20 || sx > W + 40 || sy > H + 20) continue;
      if (!this.inRegion((sx - o.x) / s, (sy - o.y) / s)) continue;
      const half = Math.max(4, Math.min(24, r.len * scale * (0.7 + 0.3 * Math.abs(sway))));
      ctx.moveTo(sx - half, sy);
      ctx.quadraticCurveTo(sx, sy - Math.max(1, half * 0.12) * Math.sign(sway || 1), sx + half, sy);
      this.drawn.ripples++;
    }
    ctx.stroke();

    // 2. Summer sailboats tacking inside Burlington Bay (tucked away when snow/winter)
    if (this.snow < 0.25 && z >= -4.5) {
      const boatScale = Math.max(0.75, Math.min(2.4, scale * 1.15));
      for (const b of BOAT_LOOPS) {
        const ang = b.ph + sec * b.speed;
        const e = b.ce + Math.cos(ang) * b.rx;
        const n = b.cn + Math.sin(ang) * b.ry;
        if (!inPoly(LAKE_ENU, e, n)) continue;
        const [sx, sy] = P(e, n, LAKE_U);
        if (sx < -40 || sy < -40 || sx > W + 40 || sy > H + 40) continue;
        if (!this.inRegion((sx - o.x) / s, (sy - o.y) / s)) continue;
        const de = -Math.sin(ang) * b.rx * b.speed, dn = Math.cos(ang) * b.ry * b.speed;
        const [ax, ay] = P(e + de * 4, n + dn * 4, LAKE_U);
        const dir = ax >= sx ? 1 : -1;
        this.drawSailboat(sx, sy, dir, boatScale * b.size, b, sec + b.ph);
        this.drawn.boats++;
      }
    }

    // 3. Winooski Falls whitewater cascade & spray
    if (z >= -3.5) {
      const [fx, fy] = P(FALLS_ENU[0], FALLS_ENU[1], FALLS_ENU[2]);
      if (fx > -60 && fy > -60 && fx < W + 60 && fy < H + 60 && this.inRegion((fx - o.x) / s, (fy - o.y) / s)) {
        this.drawn.falls = true;
        const r = Math.max(4, Math.min(22, 18 * scale));
        ctx.save();
        for (let i = 0; i < 8; i++) {
          const p = (sec * 1.4 + i / 8) % 1;
          const ox = (hash(i + 19) - 0.5) * r * 1.6;
          const oy = (p - 0.35) * r * 1.1;
          const alpha = Math.sin(p * Math.PI) * (this.night > 0.5 ? 0.32 : 0.65);
          ctx.fillStyle = `rgba(242,249,255,${alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.ellipse(fx + ox, fy + oy, Math.max(1.5, r * 0.28 * (1 - p * 0.3)), Math.max(1, r * 0.14), 0, 0, 6.283);
          ctx.fill();
        }
        ctx.restore();
      }
    }
  }
  drawSailboat(x, y, dir, k, b, phase) {
    const { ctx } = this;
    const dim = this.night > 0.5 ? 0.58 : 1;
    const bob = this.reduced ? 0 : Math.sin(phase * 2.2) * 0.8 * k;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.scale(dir, 1);

    // Subtle V-shaped wake trailing behind the hull
    ctx.strokeStyle = `rgba(225,244,252,${(0.32 * dim).toFixed(2)})`;
    ctx.lineWidth = Math.max(0.8, 0.7 * k);
    ctx.beginPath();
    ctx.moveTo(-4 * k, 0.6 * k); ctx.lineTo(-14 * k, -2.2 * k);
    ctx.moveTo(-4 * k, 1.4 * k); ctx.lineTo(-14 * k, 3.4 * k);
    ctx.stroke();

    // Hull shadow + hull
    ctx.fillStyle = 'rgba(8,22,36,0.35)';
    ctx.beginPath();
    ctx.ellipse(0, 1.8 * k, 5.2 * k, 1.7 * k, 0, 0, 6.283);
    ctx.fill();

    ctx.fillStyle = this.night > 0.5 ? '#8ca0b3' : b.hull;
    ctx.strokeStyle = 'rgba(18,28,36,0.75)';
    ctx.lineWidth = Math.max(0.8, 0.75 * k);
    ctx.beginPath();
    ctx.moveTo(-5 * k, 0.5 * k);
    ctx.lineTo(5.6 * k, 0.5 * k);
    ctx.quadraticCurveTo(3.5 * k, 2.5 * k, -4.2 * k, 2.1 * k);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Mainsail + jib in warm crisp ink
    ctx.fillStyle = this.night > 0.5 ? '#c8d4e0' : b.sail;
    ctx.beginPath();
    ctx.moveTo(0, -10.5 * k);
    ctx.quadraticCurveTo(-2.5 * k, -5 * k, -4.4 * k, -0.3 * k);
    ctx.lineTo(0, -0.3 * k);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0.4 * k, -9.2 * k);
    ctx.lineTo(4.6 * k, -0.3 * k);
    ctx.lineTo(0.4 * k, -0.3 * k);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Accent sail stripe
    ctx.strokeStyle = b.stripe;
    ctx.lineWidth = Math.max(0.8, 0.9 * k);
    ctx.beginPath();
    ctx.moveTo(-3.2 * k, -2.8 * k); ctx.lineTo(-0.3 * k, -2.8 * k);
    ctx.stroke();

    // Masthead night running light
    if (this.night > 0.45) {
      ctx.fillStyle = 'rgba(255,240,180,0.9)';
      ctx.beginPath();
      ctx.arc(0, -10.8 * k, Math.max(1.1, 0.8 * k), 0, 6.283);
      ctx.fill();
    }
    ctx.restore();
  }
}

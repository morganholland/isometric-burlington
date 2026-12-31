// Living Lake Champlain & Winooski Falls water engine:
// - Dense Halton 2D blue-noise isometric wind-driven swells, ripples & whitecaps, strictly masked
//   against shore, both Burlington Breakwaters, Burlington Harbor Marina, and Juniper Island
// - Luminous Adirondack golden-hour sunset reflection wash & solar/lunar specular glitter path
// - Velvety nighttime light pillars reflecting Breakwater Lighthouses, Waterfront lamps, & fireworks
// - Breakwater & rocky-headland surf foam
// - Winter inner-harbor ice shelf, clustered natural pancake/brash ice floes, & arctic sea smoke
// - Concentric raindrop impact rings & interactive click-to-ripple splashes
// - Authentic Burlington Bay fleet (Spirit of Ethan Allen III, 6 wind-aware sailboats, inner-harbor kayaks)
//   with curved wake trails, water reflections, hover tooltips, and Ride-Along camera tracking
import { llaToEnu, enuToPx, compassBearing } from './geo.js';
import { inPoly } from './inpoly.js';

const LAKE_U = -0.9;
const WINOOSKI_FALLS = [44.48914, -73.18382, 26];
const RAD = Math.PI / 180;

// Safe open-water polygon in Lake Champlain (eroded inside data/nom_lake.json shoreline)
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

// Calibrated stone breakwater segments from live tiles & OSM beacons (North & Main Breakwater)
const BREAKWATERS_LL = [
  [[44.48055, -73.22978], [44.47968, -73.22921]],
  [[44.47907, -73.22880], [44.47795, -73.22675], [44.47580, -73.22543], [44.47410, -73.22555], [44.47240, -73.22505], [44.47002, -73.22569]],
];

// Burlington Harbor Marina & Boathouse slip area (excluded from swells & cruising boats)
const MARINA_RING_LL = [
  [44.4820, -73.2250], [44.4811, -73.2270], [44.4797, -73.2268],
  [44.4789, -73.2251], [44.4789, -73.2224], [44.4805, -73.2229],
];

// Juniper Island (Hole 50 from data/nom_lake.json, padded ~35m)
const JUNIPER_RING_LL = [
  [44.4519, -73.2788], [44.4508, -73.2748], [44.4496, -73.2736],
  [44.4489, -73.2777], [44.4505, -73.2788],
];

// Sheltered inner Burlington Harbor water polygon (hugs the inside of the breakwater & stays clear of docks)
const INNER_HARBOR_LL = [
  [44.48045, -73.22965], [44.47965, -73.22910], [44.47905, -73.22868],
  [44.47795, -73.22668], [44.47580, -73.22536], [44.47410, -73.22548],
  [44.47240, -73.22498], [44.47010, -73.22555], [44.47065, -73.22230],
  [44.47305, -73.22255], [44.47435, -73.22265], [44.47560, -73.22285],
  [44.47675, -73.22310], [44.47815, -73.22295], [44.47895, -73.22485],
  [44.47965, -73.22675], [44.48095, -73.22720], [44.48165, -73.22825],
];

// Real maritime beacons (from lights.json) & waterfront lamps for nighttime water reflection pillars
const NIGHT_REFLECTORS_LL = [
  // Breakwater & lake beacons (color, glow, blink period s, duty)
  { ll: [44.48055, -73.22978], color: '#ff6452', glow: '#ff9e8e', period: 4.0, duty: 0.55, str: 1.15, len: 58 }, // North Breakwater Red Light
  { ll: [44.47968, -73.22921], color: '#5ef296', glow: '#a9f8c6', period: 3.6, duty: 0.6, str: 1.0, len: 48 },   // Breakwater Gap Green Light
  { ll: [44.47002, -73.22569], color: '#ffe082', glow: '#fff3c4', period: 5.0, duty: 0.6, str: 1.15, len: 60 },  // South Breakwater Light
  { ll: [44.47916, -73.22298], color: '#ffd078', glow: '#ffe8b8', period: 0, duty: 1, str: 1.05, len: 46 },      // Burlington Boathouse
  { ll: [44.44996, -73.27611], color: '#ffefb8', glow: '#fff6da', period: 6.0, duty: 0.45, str: 1.0, len: 52 },  // Juniper Island Light
  // Waterfront Park, Boathouse, ECHO & Perkins Pier illuminated waterline reflectors
  { ll: [44.4792, -73.2228], color: '#ffd078', glow: '#ffe8b8', period: 0, duty: 1, str: 0.9, len: 38 },
  { ll: [44.4780, -73.2219], color: '#ffc668', glow: '#ffe3ad', period: 0, duty: 1, str: 0.82, len: 36 },
  { ll: [44.4767, -73.2220], color: '#ffd98c', glow: '#ffebc2', period: 0, duty: 1, str: 0.85, len: 38 },
  { ll: [44.4754, -73.2219], color: '#ffc86c', glow: '#ffe4b0', period: 0, duty: 1, str: 0.78, len: 34 },
  { ll: [44.4743, -73.2219], color: '#ffd686', glow: '#ffeac0', period: 0, duty: 1, str: 0.82, len: 36 },
  { ll: [44.4728, -73.2216], color: '#ffc568', glow: '#ffe1a8', period: 0, duty: 1, str: 0.72, len: 32 },
];

const toEnu2 = ll => llaToEnu(ll[0], ll[1], LAKE_U).slice(0, 2);
const LAKE_ENU = LAKE_RING_LL.map(toEnu2);
const BREAKWATERS_ENU = BREAKWATERS_LL.map(seg => seg.map(toEnu2));
const MARINA_ENU = MARINA_RING_LL.map(toEnu2);
const JUNIPER_ENU = JUNIPER_RING_LL.map(toEnu2);
const INNER_HARBOR_ENU = INNER_HARBOR_LL.map(toEnu2);
const FALLS_ENU = llaToEnu(...WINOOSKI_FALLS);
const NIGHT_REFLECTORS = NIGHT_REFLECTORS_LL.map(r => {
  const [e, n] = toEnu2(r.ll);
  return { ...r, e, n };
});

// Independent SplitMix32 hash (zero linear correlation between adjacent indices)
function mix(i) {
  let z = (i | 0) + 0x9e3779b9;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
}

// Low-discrepancy Halton sequence in [0, 1) for natural blue-noise water distribution
export function halton(index, base) {
  let f = 1, r = 0, i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

function distToSegmentSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (!lenSq) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + dx * t, cy = ay + dy * t;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

export function distToBreakwater(e, n) {
  let minSq = Infinity;
  for (const poly of BREAKWATERS_ENU) {
    for (let i = 0; i + 1 < poly.length; i++) {
      const d2 = distToSegmentSq(e, n, poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1]);
      if (d2 < minSq) minSq = d2;
    }
  }
  return Math.sqrt(minSq);
}

// Strictly true only on unobstructed Lake Champlain water (clear of shore, breakwaters, marina & Juniper Island)
export function isOpenWater(e, n, bwClearance = 24) {
  if (!inPoly(LAKE_ENU, e, n)) return false;
  if (inPoly(MARINA_ENU, e, n)) return false;
  if (inPoly(JUNIPER_ENU, e, n)) return false;
  if (distToBreakwater(e, n) < bwClearance) return false;
  return true;
}

export function isShelteredHarbor(e, n) {
  return inPoly(INNER_HARBOR_ENU, e, n) && !inPoly(MARINA_ENU, e, n);
}

// Point of sail & realistic speed factor from vessel heading (compass deg) and wind-from compass deg
export function pointOfSail(headingDeg, windFromDeg) {
  const rel = Math.abs((((headingDeg - windFromDeg) % 360) + 540) % 360 - 180);
  if (rel < 38) return { label: 'Pinching into wind', speedFactor: 0.65, heel: 0.45 };
  if (rel < 68) return { label: 'Close-hauled', speedFactor: 0.88, heel: 0.95 };
  if (rel < 115) return { label: 'Beam reach', speedFactor: 1.15, heel: 0.85 };
  if (rel < 155) return { label: 'Broad reach', speedFactor: 1.05, heel: 0.55 };
  return { label: 'Running downwind', speedFactor: 0.82, heel: 0.25 };
}

const LAKE_BOUNDS = (() => {
  let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity;
  for (const [e, n] of LAKE_ENU) {
    if (e < e0) e0 = e; if (e > e1) e1 = e;
    if (n < n0) n0 = n; if (n > n1) n1 = n;
  }
  return { e0, n0, e1, n1 };
})();

// Two-tier Halton blue-noise open-water wavelet field:
// Tier A: rich dense detail across Burlington Bay & waterfront (high visual richness when zoomed in)
// Tier B: broad Lake Champlain coverage out to the horizon
const WAVELETS = (() => {
  const out = [];
  const pushRegion = (e0, e1, n0, n1, count, offset, minClear) => {
    const spanE = e1 - e0, spanN = n1 - n0;
    for (let i = 1; i <= count; i++) {
      const idx = i + offset;
      const u = (halton(i, 2) + (mix(idx * 11 + 1) - 0.5) * 0.015 + 1) % 1;
      const v = (halton(i, 3) + (mix(idx * 17 + 3) - 0.5) * 0.015 + 1) % 1;
      const e = e0 + u * spanE;
      const n = n0 + v * spanN;
      if (!isOpenWater(e, n, minClear)) continue;
      const sheltered = isShelteredHarbor(e, n);
      out.push({
        e, n, sheltered,
        len: (sheltered ? 14 : 22) + mix(idx * 23 + 5) * (sheltered ? 16 : 30),
        ph: mix(idx * 29 + 7) * 6.283,
        sp: 0.55 + mix(idx * 31 + 11) * 0.65,
        tier: mix(idx * 37 + 13),
      });
    }
  };
  // Dense Burlington Bay & waterfront band
  const [be0, bn0] = toEnu2([44.452, -73.258]);
  const [be1, bn1] = toEnu2([44.496, -73.219]);
  pushRegion(be0, be1, bn0, bn1, 1850, 0, 22);
  // Broad outer Lake Champlain coverage
  pushRegion(LAKE_BOUNDS.e0, LAKE_BOUNDS.e1, LAKE_BOUNDS.n0, LAKE_BOUNDS.n1, 1300, 3000, 26);
  return out;
})();

// Breakwater outer-face wave-lap surf anchors (strictly on the windward western face of the stones)
const BREAKWATER_SURF = (() => {
  const out = [];
  for (const poly of BREAKWATERS_ENU) {
    for (let i = 0; i + 1 < poly.length; i++) {
      const [e0, n0] = poly[i], [e1, n1] = poly[i + 1];
      const len = Math.hypot(e1 - e0, n1 - n0);
      const steps = Math.max(2, Math.round(len / 30));
      const te = (e1 - e0) / len, tn = (n1 - n0) / len;
      let we = -tn, wn = te;
      if (we > 0) { we = -we; wn = -wn; }
      for (let k = 0; k < steps; k++) {
        const f = (k + 0.5) / steps;
        out.push({
          e: e0 + (e1 - e0) * f + we * 10,
          n: n0 + (n1 - n0) * f + wn * 10,
          te, tn, we, wn,
          len: 13 + mix(out.length * 13 + 7) * 14,
          ph: mix(out.length * 19 + 3) * 6.283,
        });
      }
    }
  }
  return out;
})();

// Natural winter pancake & brash-ice floe clusters drifting outside the breakwater & along the ice edge
const ICE_FLOES = (() => {
  const out = [];
  const clusters = [
    [44.4812, -73.2314], [44.4794, -73.2305], [44.4776, -73.2286], [44.4758, -73.2273],
    [44.4738, -73.2273], [44.4716, -73.2272], [44.4694, -73.2275], [44.4785, -73.2340],
    [44.4748, -73.2328], [44.4712, -73.2320], [44.4828, -73.2355], [44.4670, -73.2312],
  ];
  let idx = 0;
  for (const [cla, clo] of clusters) {
    const [ce, cn] = toEnu2([cla, clo]);
    // 1 main irregular ice pan + 3–4 satellite brash chunks per cluster for organic broken-ice realism
    const pieces = 4 + Math.floor(mix(++idx * 7) * 2);
    for (let p = 0; p < pieces; p++) {
      const k = idx * 17 + p * 31;
      const spread = p === 0 ? 0 : (16 + mix(k + 1) * 58);
      const ang = mix(k + 2) * 6.283;
      const e = ce + Math.cos(ang) * spread;
      const n = cn + Math.sin(ang) * spread;
      if (!isOpenWater(e, n, 20) || isShelteredHarbor(e, n)) continue;
      const rad = p === 0 ? (11 + mix(k + 3) * 10) : (4.5 + mix(k + 3) * 7.5);
      const sides = 7 + Math.floor(mix(k + 4) * 3);
      const pts = [];
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * 6.283 + (mix(k + 10 + s) - 0.5) * 0.32;
        const r = rad * (0.72 + mix(k + 20 + s) * 0.42);
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      out.push({
        e, n, pts, rad,
        ph: mix(k + 5) * 6.283,
        rotSp: (mix(k + 6) - 0.5) * 0.035,
        frost: 0.45 + mix(k + 7) * 0.32,
      });
    }
  }
  return out;
})();

// Lake-effect arctic sea smoke wisps drifting off cold dark open water in winter
const SEA_SMOKE = (() => {
  const out = [];
  const [be0, bn0] = toEnu2([44.456, -73.254]);
  const [be1, bn1] = toEnu2([44.492, -73.224]);
  for (let i = 1; i <= 48; i++) {
    const e = be0 + halton(i + 40, 2) * (be1 - be0);
    const n = bn0 + halton(i + 40, 3) * (bn1 - bn0);
    if (!isOpenWater(e, n, 30) || isShelteredHarbor(e, n)) continue;
    out.push({ e, n, rad: 44 + mix(i * 13) * 58, ph: mix(i * 29) * 6.283, sp: 0.25 + mix(i * 17) * 0.25 });
  }
  return out;
})();

// Closed smooth Catmull-Rom path sampler for the Spirit of Ethan Allen III cruise loop
function buildClosedRoute(lls) {
  const pts = lls.map(toEnu2);
  const segs = [];
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push({ a, b, len, start: total });
    total += len;
  }
  return { pts, segs, total };
}

function sampleClosedRoute(route, dist) {
  const d = ((dist % route.total) + route.total) % route.total;
  const n = route.pts.length;
  for (let i = 0; i < n; i++) {
    const s = route.segs[i];
    if (d <= s.start + s.len || i === n - 1) {
      const t = s.len ? (d - s.start) / s.len : 0;
      const p0 = route.pts[(i - 1 + n) % n];
      const p1 = route.pts[i];
      const p2 = route.pts[(i + 1) % n];
      const p3 = route.pts[(i + 2) % n];
      const t2 = t * t, t3 = t2 * t;
      const cat = (v0, v1, v2, v3) => 0.5 * (
        2 * v1 + (-v0 + v2) * t + (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 + (-v0 + 3 * v1 - 3 * v2 + v3) * t3
      );
      const dcat = (v0, v1, v2, v3) => 0.5 * (
        (-v0 + v2) + 2 * (2 * v0 - 5 * v1 + 4 * v2 - v3) * t + 3 * (-v0 + 3 * v1 - 3 * v2 + v3) * t2
      );
      const e = cat(p0[0], p1[0], p2[0], p3[0]);
      const nn = cat(p0[1], p1[1], p2[1], p3[1]);
      const de = dcat(p0[0], p1[0], p2[0], p3[0]);
      const dn = dcat(p0[1], p1[1], p2[1], p3[1]);
      return { e, n: nn, de, dn };
    }
  }
  return { e: route.pts[0][0], n: route.pts[0][1], de: 0, dn: 1 };
}

// Spirit of Ethan Allen III scenic harbor & broad-lake cruise loop (cleanly clears breakwaters & docks)
const SPIRIT_ROUTE = buildClosedRoute([
  [44.4776, -73.2242],   // off Waterfront Park / Boathouse
  [44.4744, -73.2239],   // passing King St & ECHO inside harbor
  [44.4706, -73.2237],   // approaching south harbor mouth
  [44.4678, -73.2266],   // rounding South Breakwater Light
  [44.4695, -73.2328],   // sweeping out into Burlington Bay
  [44.4755, -73.2355],   // broad lake Adirondack sunset view
  [44.4818, -73.2345],   // passing North Breakwater Light
  [44.4836, -73.2306],   // rounding north harbor entrance
  [44.4808, -73.2279],   // gliding back inside the breakwater
]);

// Named Burlington Bay sailing fleet strictly inside open water (clear of breakwaters & marina)
const SAILBOATS = [
  { id: 'sail-1', name: 'Champlain Rose', c: [44.4772, -73.2342], rx: 220, ry: 210, speed: 0.022, ph: 0.4, hull: '#f4f1ea', sail: '#fffaf0', stripe: '#b8462d', size: 1.05 },
  { id: 'sail-2', name: 'Adirondack Wind', c: [44.4728, -73.2325], rx: 210, ry: 190, speed: -0.019, ph: 2.4, hull: '#26466d', sail: '#f8fafc', stripe: '#2a6f97', size: 1.15 },
  { id: 'sail-3', name: 'Green Mountain', c: [44.4824, -73.2378], rx: 270, ry: 220, speed: 0.018, ph: 4.1, hull: '#8d3b2b', sail: '#fff7e6', stripe: '#d97706', size: 0.98 },
  { id: 'sail-4', name: 'Otter Creek', c: [44.4652, -73.2368], rx: 340, ry: 230, speed: -0.015, ph: 1.3, hull: '#e9ecef', sail: '#ffffff', stripe: '#1d4f73', size: 1.08 },
  { id: 'sail-5', name: 'Shelburne Belle', c: [44.4882, -73.2448], rx: 300, ry: 195, speed: 0.021, ph: 5.1, hull: '#2d5a47', sail: '#fdfbf7', stripe: '#2d5a47', size: 0.94 },
  { id: 'sail-6', name: 'Winooski', c: [44.4765, -73.2435], rx: 380, ry: 255, speed: 0.014, ph: 3.3, hull: '#f5efe6', sail: '#fffdf8', stripe: '#c8472f', size: 1.2 },
].map(b => {
  const [e, n] = toEnu2(b.c);
  return { ...b, ce: e, cn: n, kind: 'sail' };
});

// Sheltered inner-harbor kayaks gliding peacefully behind the breakwater on calm summer days
const KAYAKS = [
  { id: 'kayak-1', c: [44.4766, -73.2242], rx: 40, ry: 72, speed: 0.036, ph: 0.6, color: '#e85d2a' },
  { id: 'kayak-2', c: [44.4728, -73.2238], rx: 36, ry: 66, speed: -0.032, ph: 2.7, color: '#f2b705' },
  { id: 'kayak-3', c: [44.4785, -73.2266], rx: 44, ry: 52, speed: 0.029, ph: 4.5, color: '#2ea89b' },
].map(k => {
  const [e, n] = toEnu2(k.c);
  return { ...k, ce: e, cn: n };
});

export class WaterLayer {
  constructor(canvas, map, toLL, getAngle, inRegion, loop = null) {
    Object.assign(this, { c: canvas, ctx: canvas.getContext('2d'), map, toLL, getAngle, inRegion, loop });
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.on = !this.reduced;
    this.night = 0;
    this.golden = 0;
    this.blueHour = 0;
    this.snow = 0;
    this.windMph = 7;
    this.windDeg = 270;
    this.sunAzDeg = 250;
    this.sunAltDeg = 30;
    this.moonAzDeg = 180;
    this.moonAltDeg = -10;
    this.moonFraction = 0.5;
    this.riverFlowScale = 1;
    this.lakeTempC = null;
    this.weather = 'clear';
    this.zooming = false;
    this.needsClear = false;
    this.followId = null;
    this.splashes = [];
    this.fwGlows = [];
    this.vesselBoxes = [];
    this.onFrame = () => {};
    this.drawn = { ripples: 0, swells: 0, glints: 0, boats: 0, kayaks: 0, surf: 0, iceFloes: 0, rainRings: 0, reflections: 0, falls: false };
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
  setEnv({
    night = 0, golden = 0, blueHour = 0, snow = 0,
    windMph = 7, windDeg = 270, sunAzDeg = 250, sunAltDeg = 30,
    moonAzDeg = 180, moonAltDeg = -10, moonFraction = 0.5,
    riverFlowScale = 1, lakeTempC = null, weather = 'clear',
  }) {
    this.night = night;
    this.golden = golden;
    this.blueHour = blueHour;
    this.snow = snow;
    this.windMph = windMph || 5;
    this.windDeg = windDeg ?? 270;
    this.sunAzDeg = sunAzDeg ?? 250;
    this.sunAltDeg = sunAltDeg ?? 30;
    this.moonAzDeg = moonAzDeg ?? 180;
    this.moonAltDeg = moonAltDeg ?? -10;
    this.moonFraction = moonFraction ?? 0.5;
    this.riverFlowScale = Math.max(0.55, Math.min(2.4, Number(riverFlowScale) || 1));
    this.lakeTempC = lakeTempC == null || !Number.isFinite(lakeTempC) ? null : lakeTempC;
    this.weather = weather || 'clear';
    this.loop?.wake();
  }
  addFireworkGlow(e, n, hue) {
    this.fwGlows.push({ e, n, hue, born: performance.now() / 1000 });
    if (this.fwGlows.length > 16) this.fwGlows.shift();
    this.loop?.wake();
  }
  // Convert screen point (sx, sy) to ENU on the lake plane (u = LAKE_U)
  screenToLakeEnu(sx, sy) {
    if (!this.map._loaded) return null;
    const a = this.getAngle(), s = 2 ** this.map.getZoom();
    const o = this.map.latLngToContainerPoint(this.toLL(0, 0));
    const E = enuToPx(a, 1, 0, 0), N = enuToPx(a, 0, 1, 0), U = enuToPx(a, 0, 0, 1);
    const ox = o.x + s * U[0] * LAKE_U, oy = o.y + s * U[1] * LAKE_U;
    const ex = s * E[0], ey = s * E[1], nx = s * N[0], ny = s * N[1];
    const det = ex * ny - ey * nx;
    if (Math.abs(det) < 1e-9) return null;
    const dx = sx - ox, dy = sy - oy;
    const e = (dx * ny - dy * nx) / det;
    const n = (ex * dy - ey * dx) / det;
    return [e, n];
  }
  splashAt(sx, sy) {
    if (!this.on || !this.map._loaded) return false;
    const pt = this.screenToLakeEnu(sx, sy);
    if (!pt) return false;
    const [e, n] = pt;
    if (!isOpenWater(e, n, 18)) return false;
    if (this.snow > 0.5 && isShelteredHarbor(e, n)) return false;
    this.splashes.push({ e, n, born: performance.now() / 1000 });
    if (this.splashes.length > 12) this.splashes.shift();
    this.loop?.wake();
    return true;
  }
  vesselState(v, sec) {
    if (v.kind === 'cruise') {
      const speedMps = 5.4;
      const dist = (sec * speedMps) % SPIRIT_ROUTE.total;
      const cur = sampleClosedRoute(SPIRIT_ROUTE, dist);
      const len = Math.hypot(cur.de, cur.dn) || 1;
      const headingDeg = ((Math.atan2(cur.de, cur.dn) * 180 / Math.PI) + 360) % 360;
      const trail = [];
      for (let k = 1; k <= 8; k++) trail.push(sampleClosedRoute(SPIRIT_ROUTE, dist - k * 14));
      return { e: cur.e, n: cur.n, ue: cur.de / len, un: cur.dn / len, headingDeg, knots: 9, sailInfo: null, trail };
    }
    const ang = v.ph + sec * v.speed;
    const e = v.ce + Math.cos(ang) * v.rx;
    const n = v.cn + Math.sin(ang) * v.ry;
    const de = -Math.sin(ang) * v.rx * v.speed;
    const dn = Math.cos(ang) * v.ry * v.speed;
    const len = Math.hypot(de, dn) || 1;
    const headingDeg = ((Math.atan2(de, dn) * 180 / Math.PI) + 360) % 360;
    const sailInfo = pointOfSail(headingDeg, this.windDeg);
    const knots = Math.max(3, Math.round((3.5 + Math.min(12, this.windMph) * 0.35) * sailInfo.speedFactor));
    const trail = [];
    for (let k = 1; k <= 7; k++) {
      const ta = ang - v.speed * k * 1.45;
      trail.push({ e: v.ce + Math.cos(ta) * v.rx, n: v.cn + Math.sin(ta) * v.ry });
    }
    return { e, n, ue: de / len, un: dn / len, headingDeg, knots, sailInfo, trail };
  }
  allVessels() {
    return [{ id: 'spirit', name: 'Spirit of Ethan Allen III', kind: 'cruise', color: '#c84232' }, ...SAILBOATS];
  }
  hit(x, y) {
    if (!this.on || this.snow >= 0.35) return null;
    let best = null, bestD = 22;
    for (const box of this.vesselBoxes) {
      const d = Math.hypot(x - box.x, y - box.y);
      if (d < bestD) { bestD = d; best = box; }
    }
    return best;
  }
  nearest(e = 0, n = 0, wantId = null) {
    if (this.snow >= 0.35) return null;
    const sec = this.reduced ? 0 : performance.now() / 1000;
    const list = this.allVessels();
    if (wantId) {
      const v = list.find(x => x.id === wantId);
      if (v) return { v, st: this.vesselState(v, sec) };
    }
    let best = null, bd = Infinity;
    for (const v of list) {
      const st = this.vesselState(v, sec);
      const dd = Math.hypot(st.e - e, st.n - n);
      if (dd < bd) { bd = dd; best = { v, st }; }
    }
    return best;
  }
  describe(hit) {
    const v = hit.v;
    const st = hit.st || this.vesselState(v, this.reduced ? 0 : performance.now() / 1000);
    const hdg = compassBearing(st.headingDeg);
    if (v.kind === 'cruise') {
      return {
        name: v.name,
        long: `Lake Champlain sightseeing cruise · ${st.knots} kt`,
        followSub: `Burlington Bay cruise · ${st.knots} kt · hdg ${hdg}`,
        until: 'Click to ride along · Burlington Bay',
        color: '#c84232',
      };
    }
    return {
      name: v.name,
      long: `${st.sailInfo.label} · ${st.knots} kt`,
      followSub: `${st.sailInfo.label} · ${st.knots} kt · hdg ${hdg}`,
      until: 'Click to ride along · Sailboat',
      color: v.stripe,
    };
  }
  followPoint(id) {
    if (!this.on || this.snow >= 0.35) return null;
    const v = this.allVessels().find(x => x.id === id);
    if (!v) return null;
    const st = this.vesselState(v, this.reduced ? 0 : performance.now() / 1000);
    return { e: st.e, n: st.n, u: LAKE_U, v, st };
  }
  isActive() {
    return this.on && this.map._loaded && !this.zooming;
  }
  clearIdle() {
    this.ctx.clearRect(0, 0, innerWidth, innerHeight);
    this.vesselBoxes.length = 0;
    this.drawn = { ripples: 0, swells: 0, glints: 0, boats: 0, kayaks: 0, surf: 0, iceFloes: 0, rainRings: 0, reflections: 0, falls: false };
    this.needsClear = false;
  }
  frame(t) {
    this.needsClear = true;
    const { ctx, map } = this;
    const W = innerWidth, H = innerHeight;
    ctx.clearRect(0, 0, W, H);
    this.vesselBoxes.length = 0;
    this.drawn = { ripples: 0, swells: 0, glints: 0, boats: 0, kayaks: 0, surf: 0, iceFloes: 0, rainRings: 0, reflections: 0, falls: false };
    if (!this.on || !map._loaded || this.zooming) return;

    const a = this.getAngle(), z = map.getZoom(), s = 2 ** z, scale = s / 0.23;
    const o = map.latLngToContainerPoint(this.toLL(0, 0));
    const E = enuToPx(a, 1, 0, 0), N = enuToPx(a, 0, 1, 0), U = enuToPx(a, 0, 0, 1);
    const P = (e, n, u) => [o.x + s * (E[0] * e + N[0] * n + U[0] * u), o.y + s * (E[1] * e + N[1] * n + U[1] * u)];
    const sec = this.reduced ? 0 : t / 1000;
    const nowSec = performance.now() / 1000;
    const onVisMap = (sx, sy) => this.inRegion((sx - o.x) / s, (sy - o.y) / s);

    // Wind vector (blowing FROM windDeg -> TO windDeg + 180) in ENU
    const toRad = (this.windDeg + 180) * RAD;
    const windE = Math.sin(toRad), windN = Math.cos(toRad);
    const crestE = -windN, crestN = windE;
    const windFactor = Math.min(2.0, Math.max(0.35, (this.windMph || 6) / 10));

    // Sun / moon azimuth unit vector in ENU (uses real Moon azimuth at night when visible!)
    const useMoon = this.night > 0.45 && this.moonAltDeg > 2 && this.moonFraction > 0.12;
    const specRad = (useMoon ? this.moonAzDeg : this.sunAzDeg) * RAD;
    const sunE = Math.sin(specRad), sunN = Math.cos(specRad);
    const iceFromTemp = this.lakeTempC != null && this.lakeTempC <= 2.5 ? Math.min(0.65, (2.5 - this.lakeTempC) / 3.5) : 0;
    const harborIce = Math.max(this.snow > 0.35 ? Math.min(1, (this.snow - 0.35) / 0.5) : 0, iceFromTemp);

    // -------------------------------------------------------------------------
    // 1. GOLDEN-HOUR / MOONLIT LAKE SURFACE SHEEN (clipped strictly to Lake Champlain)
    // -------------------------------------------------------------------------
    if ((this.golden > 0.12 || (this.night > 0.45 && (useMoon || this.night > 0.55))) && this.snow < 0.65) {
      this.drawLakeSurfaceSheen(ctx, P, W, H, sunE, sunN, useMoon ? this.moonFraction : 0);
    }

    // -------------------------------------------------------------------------
    // 2. WINTER INNER HARBOR ICE SHELF (tucked behind the breakwater when snow > 0.35 or lake near freezing)
    // -------------------------------------------------------------------------
    if (harborIce > 0.05) {
      this.drawInnerHarborIce(ctx, P, harborIce, scale);
    }

    // -------------------------------------------------------------------------
    // 3. ISOMETRIC WIND-DRIVEN WAVE SWELLS, WHITECAPS, GLITTER & RAINDROP RINGS
    // -------------------------------------------------------------------------
    const crestColor = this.golden > 0.18
      ? [255, 214, 150]
      : this.blueHour > 0.25 && this.night < 0.7
        ? [178, 202, 240]
        : this.night > 0.5
          ? [156, 198, 240]
          : this.snow > 0.4
            ? [194, 222, 244]
            : [198, 236, 252];
    const troughAlpha = this.night > 0.5 ? 0.11 : this.golden > 0.2 ? 0.09 : 0.10;
    const baseCrestAlpha = this.golden > 0.18 ? 0.20 + this.golden * 0.18
      : this.night > 0.5 ? 0.13 : 0.17;

    const centerEnu = this.screenToLakeEnu(W * 0.5, H * 0.5) || [-1600, 0];
    const showGlitter = (this.weather === 'clear' || this.weather === 'partly') && this.snow < 0.65;
    const glitterStrength = showGlitter
      ? Math.max(this.golden * 1.35, this.night > 0.35 ? 0.52 : 0.48)
      : 0;
    const showWhitecaps = this.snow < 0.45 && (this.windMph >= 11 || this.weather === 'storm');
    const showRain = (this.weather === 'rain' || this.weather === 'storm') && this.snow < 0.45 && z >= -3.5;
    const rainDensity = this.weather === 'storm' ? 0.45 : 0.28;

    ctx.lineCap = 'round';
    for (const w of WAVELETS) {
      if (w.sheltered && this.snow > 0.55) continue;

      const cycle = ((sec * w.sp * (0.28 + 0.14 * windFactor) + w.ph) % 6.283) / 6.283;
      const env = Math.sin(cycle * Math.PI);
      const amp = env * env;

      const travel = (cycle - 0.5) * (w.sheltered ? 12 : 28) * windFactor;
      const e = w.e + windE * travel;
      const n = w.n + windN * travel;
      const [sx, sy] = P(e, n, LAKE_U);
      if (sx < -60 || sy < -30 || sx > W + 60 || sy > H + 30) continue;
      if (!onVisMap(sx, sy)) continue;

      // Raindrop concentric impact rings directly on visible Lake Champlain water
      if (showRain && w.tier < rainDensity) {
        const rLife = ((sec * 1.1 + w.ph * 0.65) % 1);
        const rx = (2 + rLife * 13) * Math.max(0.65, Math.min(1.85, scale * 0.92));
        const ra = (1 - rLife) * (1 - rLife) * (this.night > 0.5 ? 0.26 : 0.42);
        ctx.strokeStyle = `rgba(218,242,255,${ra.toFixed(3)})`;
        ctx.lineWidth = Math.max(0.85, Math.min(1.5, scale * 0.55));
        ctx.beginPath();
        ctx.ellipse(sx, sy, rx, rx * 0.52, 0, 0, 6.283);
        ctx.stroke();
        this.drawn.rainRings++;
      }

      if (amp < 0.05) continue;

      const halfM = w.len * 0.5 * (0.65 + 0.35 * amp);
      const [x0, y0] = P(e - crestE * halfM, n - crestN * halfM, LAKE_U);
      const [x1, y1] = P(e + crestE * halfM, n + crestN * halfM, LAKE_U);
      const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5;
      const segPx = Math.hypot(x1 - x0, y1 - y0);
      if (segPx < 3) continue;

      const calm = w.sheltered ? 0.55 : 1;
      const bend = Math.min(4.8, segPx * 0.095) * (w.tier > 0.5 ? 1 : -1);
      const nxS = -(y1 - y0) / segPx, nyS = (x1 - x0) / segPx;

      // Broad soft wave trough shadow just leeward of crest
      if (w.tier < 0.66) {
        ctx.strokeStyle = `rgba(4,20,38,${(troughAlpha * amp * calm).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.6, Math.min(4.8, scale * 1.6));
        ctx.beginPath();
        ctx.moveTo(x0 + nxS * 2.1, y0 + nyS * 2.1);
        ctx.quadraticCurveTo(mx + nxS * (2.1 + bend), my + nyS * (2.1 + bend), x1 + nxS * 2.1, y1 + nyS * 2.1);
        ctx.stroke();
        this.drawn.swells++;
      }

      // Luminous isometric wave crest
      const ca = baseCrestAlpha * amp * calm * (0.65 + 0.55 * w.tier);
      ctx.strokeStyle = `rgba(${crestColor[0]},${crestColor[1]},${crestColor[2]},${ca.toFixed(3)})`;
      ctx.lineWidth = Math.max(1.0, Math.min(2.8, scale * 0.9));
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(mx + nxS * bend, my + nyS * bend, x1, y1);
      ctx.stroke();
      this.drawn.ripples++;

      // Wind-driven whitecaps in open broad lake
      if (showWhitecaps && !w.sheltered && w.tier > 0.78 && amp > 0.52) {
        const wa = (amp - 0.52) * 1.55 * (this.night > 0.5 ? 0.42 : 0.78);
        ctx.strokeStyle = `rgba(244,251,255,${wa.toFixed(3)})`;
        ctx.lineWidth = Math.max(1.3, Math.min(2.8, scale * 0.95));
        ctx.beginPath();
        ctx.moveTo(mx - (x1 - x0) * 0.25, my - (y1 - y0) * 0.25);
        ctx.quadraticCurveTo(mx + nxS * bend * 1.2, my + nyS * bend * 1.2, mx + (x1 - x0) * 0.25, my + (y1 - y0) * 0.25);
        ctx.stroke();
      }

      // Solar / lunar specular glitter glints dancing along the sun/moon reflection corridor
      if (glitterStrength > 0.05 && w.tier > 0.28) {
        const de = e - centerEnu[0], dn = n - centerEnu[1];
        const perpDist = Math.abs(de * (-sunN) + dn * sunE);
        const corridor = Math.exp(-(perpDist * perpDist) / (2 * 640 * 640));
        const twinkle = Math.max(0, Math.sin(sec * (2.2 + w.sp * 1.9) + w.ph * 3.1));
        const spark = twinkle * twinkle * amp * (0.28 + 0.72 * corridor) * glitterStrength;
        if (spark > 0.14) {
          const r = Math.max(1.3, Math.min(4.2, scale * (1.0 + spark * 0.85)));
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          const gc = this.golden > 0.18
            ? `rgba(255,212,138,${(spark * 0.78).toFixed(3)})`
            : this.night > 0.4
              ? `rgba(195,224,255,${(spark * 0.62).toFixed(3)})`
              : `rgba(242,252,255,${(spark * 0.65).toFixed(3)})`;
          ctx.fillStyle = gc;
          ctx.beginPath();
          ctx.ellipse(mx, my, r * 2.5, r * 0.56, Math.atan2(y1 - y0, x1 - x0), 0, 6.283);
          ctx.fill();
          if (spark > 0.35 && this.golden > 0.15) {
            // Crisp 4-point sunset diamond sparkle
            ctx.strokeStyle = `rgba(255,244,208,${(spark * 0.82).toFixed(3)})`;
            ctx.lineWidth = 0.95;
            ctx.beginPath();
            ctx.moveTo(mx - r * 1.8, my); ctx.lineTo(mx + r * 1.8, my);
            ctx.moveTo(mx, my - r * 1.3); ctx.lineTo(mx, my + r * 1.3);
            ctx.stroke();
          }
          ctx.restore();
          this.drawn.glints++;
        }
      }
    }

    // -------------------------------------------------------------------------
    // 4. BREAKWATER SURF FOAM (gently lapping against the windward stone wall)
    // -------------------------------------------------------------------------
    if (this.snow < 0.45 && z >= -3.8) {
      ctx.save();
      ctx.lineCap = 'round';
      for (const sf of BREAKWATER_SURF) {
        const wave = 0.5 + 0.5 * Math.sin(sec * 1.45 + sf.ph);
        const push = (1 - wave) * 6;
        const e = sf.e + sf.we * push, n = sf.n + sf.wn * push;
        const [sx, sy] = P(e, n, LAKE_U);
        if (sx < -40 || sy < -40 || sx > W + 40 || sy > H + 40 || !onVisMap(sx, sy)) continue;
        const [x0, y0] = P(e - sf.te * sf.len * 0.5, n - sf.tn * sf.len * 0.5, LAKE_U);
        const [x1, y1] = P(e + sf.te * sf.len * 0.5, n + sf.tn * sf.len * 0.5, LAKE_U);
        const alpha = (0.14 + wave * 0.28 * Math.min(1.4, windFactor)) * (this.night > 0.5 ? 0.48 : 1);
        ctx.strokeStyle = this.golden > 0.25
          ? `rgba(255,230,192,${alpha.toFixed(3)})`
          : `rgba(234,248,255,${alpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(1.2, Math.min(3.4, scale * 1.1));
        ctx.beginPath();
        ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
        ctx.stroke();
        this.drawn.surf++;
      }
      ctx.restore();
    }

    // -------------------------------------------------------------------------
    // 5. NIGHTTIME WATERFRONT, LIGHTHOUSE & FIREWORK WATER REFLECTIONS
    // -------------------------------------------------------------------------
    if (this.night > 0.14 || this.fwGlows.length) {
      this.drawNightReflections(ctx, P, W, H, scale, sec, nowSec, onVisMap);
    }

    // -------------------------------------------------------------------------
    // 6. WINTER CLUSTERED ICE FLOES & LAKE-EFFECT ARCTIC SEA SMOKE
    // -------------------------------------------------------------------------
    if (this.snow > 0.35) {
      const ice = Math.min(1, (this.snow - 0.35) / 0.5);
      this.drawIceFloes(ctx, P, W, H, scale, sec, ice, onVisMap);
      this.drawSeaSmoke(ctx, P, W, H, scale, sec, ice, windE, windN, windFactor, onVisMap);
    } else if (this.weather === 'fog') {
      this.drawSeaSmoke(ctx, P, W, H, scale, sec, 0.55, windE, windN, windFactor, onVisMap);
    }

    // -------------------------------------------------------------------------
    // 7. INTERACTIVE CLICK-TO-RIPPLE SPLASHES
    // -------------------------------------------------------------------------
    if (this.splashes.length) {
      this.drawSplashes(ctx, P, scale, nowSec);
    }

    // -------------------------------------------------------------------------
    // 8. AUTHENTIC LAKE CHAMPLAIN MARITIME FLEET (Summer / Autumn / Spring)
    // -------------------------------------------------------------------------
    if (this.snow < 0.35 && z >= -4.5) {
      const boatScale = Math.max(0.78, Math.min(2.5, scale * 1.18));

      // 8a. Sheltered inner-harbor kayaks
      if (z >= -2.75 && this.night < 0.55 && this.weather !== 'storm') {
        for (const k of KAYAKS) {
          const ang = k.ph + sec * k.speed;
          const e = k.ce + Math.cos(ang) * k.rx;
          const n = k.cn + Math.sin(ang) * k.ry;
          if (!isOpenWater(e, n, 16)) continue;
          const [sx, sy] = P(e, n, LAKE_U);
          if (sx < -30 || sy < -30 || sx > W + 30 || sy > H + 30 || !onVisMap(sx, sy)) continue;
          const de = -Math.sin(ang) * k.rx * k.speed, dn = Math.cos(ang) * k.ry * k.speed;
          const [ax, ay] = P(e + de * 4, n + dn * 4, LAKE_U);
          this.drawKayak(ctx, sx, sy, Math.atan2(ay - sy, ax - sx), boatScale, k.color, sec + k.ph);
          this.drawn.kayaks++;
        }
      }

      // 8b. Spirit of Ethan Allen III sightseeing cruise ship
      const spirit = { id: 'spirit', name: 'Spirit of Ethan Allen III', kind: 'cruise', color: '#c84232' };
      const stS = this.vesselState(spirit, sec);
      const [ex, ey] = P(stS.e, stS.n, LAKE_U);
      if (ex > -80 && ey > -80 && ex < W + 80 && ey < H + 80 && onVisMap(ex, ey)) {
        const [ax, ay] = P(stS.e + stS.ue * 10, stS.n + stS.un * 10, LAKE_U);
        const dir = ax >= ex ? 1 : -1;
        this.drawCurvedWake(ctx, P, stS.e, stS.n, stS.trail, boatScale * 1.5, true);
        this.drawCruiseShip(ctx, ex, ey, dir, boatScale * 1.15, sec, this.followId === 'spirit');
        this.vesselBoxes.push({ v: spirit, st: stS, x: ex, y: ey - 5 * boatScale });
        this.drawn.boats++;
      }

      // 8c. Named Burlington Bay sailboats with curved wakes & water reflections
      for (const b of SAILBOATS) {
        const st = this.vesselState(b, sec);
        if (!isOpenWater(st.e, st.n, 22)) continue;
        const [sx, sy] = P(st.e, st.n, LAKE_U);
        if (sx < -60 || sy < -60 || sx > W + 60 || sy > H + 60 || !onVisMap(sx, sy)) continue;
        const [ax, ay] = P(st.e + st.ue * 8, st.n + st.un * 8, LAKE_U);
        const dir = ax >= sx ? 1 : -1;
        this.drawCurvedWake(ctx, P, st.e, st.n, st.trail, boatScale * b.size * 0.85, false);
        this.drawSailboat(ctx, sx, sy, dir, boatScale * b.size, b, sec + b.ph, st.sailInfo.heel, this.followId === b.id);
        this.vesselBoxes.push({ v: b, st, x: sx, y: sy - 5 * boatScale * b.size });
        this.drawn.boats++;
      }
    }

    // -------------------------------------------------------------------------
    // 9. WINOOSKI FALLS TERRACED WHITEWATER CASCADE & MIST
    // -------------------------------------------------------------------------
    if (z >= -3.5) {
      const [fx, fy] = P(FALLS_ENU[0], FALLS_ENU[1], FALLS_ENU[2]);
      if (fx > -80 && fy > -80 && fx < W + 80 && fy < H + 80 && onVisMap(fx, fy)) {
        this.drawWinooskiFalls(ctx, fx, fy, scale, sec, windE, windN);
        this.drawn.falls = true;
      }
    }

    this.onFrame();
  }

  // Luminous golden-hour Adirondack reflection wash or SunCalc Moon-Path reflection strictly inside LAKE_ENU
  drawLakeSurfaceSheen(ctx, P, W, H, sunE, sunN, moonFraction = 0) {
    ctx.save();
    ctx.beginPath();
    LAKE_ENU.forEach(([e, n], idx) => {
      const [x, y] = P(e, n, LAKE_U);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.clip();

    // Project sun/moon direction in screen space to orient the water reflection glow
    const c0 = P(-1500, 0, LAKE_U);
    const c1 = P(-1500 + sunE * 1000, sunN * 1000, LAKE_U);
    const dx = c1[0] - c0[0], dy = c1[1] - c0[1];
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const gx = W * 0.5 + ux * W * 0.36;
    const gy = H * 0.5 + uy * H * 0.36;

    ctx.globalCompositeOperation = 'lighter';
    const r = Math.hypot(W, H) * 0.72;
    const g = ctx.createRadialGradient(gx, gy, r * 0.04, gx, gy, r);
    if (this.golden > 0.12) {
      const a = Math.min(0.28, this.golden * 0.25);
      g.addColorStop(0, `rgba(255,184,104,${a.toFixed(3)})`);
      g.addColorStop(0.45, `rgba(235,126,92,${(a * 0.48).toFixed(3)})`);
      g.addColorStop(1, 'rgba(180,90,90,0)');
    } else {
      const moonBoost = moonFraction > 0.12 ? (0.7 + moonFraction * 0.85) : 0.7;
      const a = Math.min(0.18, (this.night - 0.4) * 0.18 * moonBoost);
      g.addColorStop(0, `rgba(180,214,252,${a.toFixed(3)})`);
      g.addColorStop(0.5, `rgba(110,162,220,${(a * 0.42).toFixed(3)})`);
      g.addColorStop(1, 'rgba(40,70,120,0)');
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // Distinct silvery Moon-Path glitter corridor oriented along the real Moon azimuth
    if (moonFraction > 0.12 && this.night > 0.45 && this.golden < 0.25) {
      const ma = Math.min(0.24, moonFraction * (this.night - 0.35) * 0.32);
      const ang = Math.atan2(uy, ux);
      ctx.save();
      ctx.translate(W * 0.5, H * 0.5);
      ctx.rotate(ang);
      const beam = ctx.createLinearGradient(-W * 0.6, 0, W * 0.6, 0);
      beam.addColorStop(0, 'rgba(186,220,255,0)');
      beam.addColorStop(0.45, `rgba(210,234,255,${(ma * 0.85).toFixed(3)})`);
      beam.addColorStop(0.85, `rgba(232,244,255,${ma.toFixed(3)})`);
      beam.addColorStop(1, 'rgba(186,220,255,0)');
      ctx.fillStyle = beam;
      ctx.fillRect(-W * 0.6, -42, W * 1.2, 84);
      ctx.restore();
    }
    ctx.restore();
  }

  drawInnerHarborIce(ctx, P, ice, scale) {
    ctx.save();
    ctx.beginPath();
    INNER_HARBOR_ENU.forEach(([e, n], idx) => {
      const [x, y] = P(e, n, LAKE_U);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
    const dim = this.night > 0.5 ? 0.55 : 1;
    ctx.fillStyle = `rgba(210,230,245,${(0.28 * ice * dim).toFixed(3)})`;
    ctx.fill();

    // Soft wind-scoured snow drifts & subtle crystalline pressure cracks clipped to inner harbor
    ctx.clip();
    for (let i = 0; i < 6; i++) {
      const ll = [44.4718 + i * 0.0014, -73.2248 + (i % 2 ? 0.001 : -0.0005)];
      const [e, n] = toEnu2(ll);
      const [x, y] = P(e, n, LAKE_U);
      const r = Math.max(24, Math.min(90, 58 * scale));
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(244,250,255,${(0.22 * ice * dim).toFixed(3)})`);
      g.addColorStop(1, 'rgba(244,250,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    ctx.strokeStyle = `rgba(244,251,255,${(0.26 * ice * dim).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.75, Math.min(1.4, scale * 0.42));
    ctx.beginPath();
    const cracks = [
      [[44.4782, -73.2266], [44.4768, -73.2248], [44.4754, -73.2236]],
      [[44.4756, -73.2252], [44.4741, -73.2238], [44.4722, -73.2231]],
      [[44.4730, -73.2250], [44.4715, -73.2237]],
    ];
    for (const line of cracks) {
      line.forEach((ll, j) => {
        const [e, n] = toEnu2(ll);
        const [x, y] = P(e, n, LAKE_U);
        if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
    }
    ctx.stroke();
    ctx.restore();
  }

  drawIceFloes(ctx, P, W, H, scale, sec, ice, onVisMap) {
    const dim = this.night > 0.5 ? 0.52 : 1;
    ctx.save();
    for (const f of ICE_FLOES) {
      const e = f.e + Math.sin(sec * 0.14 + f.ph) * 5;
      const n = f.n + Math.cos(sec * 0.11 + f.ph) * 4;
      const [sx, sy] = P(e, n, LAKE_U);
      if (sx < -50 || sy < -50 || sx > W + 50 || sy > H + 50 || !onVisMap(sx, sy)) continue;
      const ang = sec * f.rotSp + f.ph;
      const ca = Math.cos(ang), sa = Math.sin(ang);

      // Subtle dark underwater ice shelf shadow (gives crisp 3D thickness!)
      ctx.beginPath();
      f.pts.forEach(([pe, pn], j) => {
        const re = pe * ca - pn * sa, rn = pe * sa + pn * ca;
        const [x, y] = P(e + re, n + rn, LAKE_U);
        if (j === 0) ctx.moveTo(x, y + 1.6); else ctx.lineTo(x, y + 1.6);
      });
      ctx.closePath();
      ctx.fillStyle = `rgba(38,68,94,${(0.32 * ice * dim).toFixed(3)})`;
      ctx.fill();

      // Frosted top ice plate
      ctx.beginPath();
      f.pts.forEach(([pe, pn], j) => {
        const re = pe * ca - pn * sa, rn = pe * sa + pn * ca;
        const [x, y] = P(e + re, n + rn, LAKE_U);
        if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fillStyle = `rgba(226,240,250,${(f.frost * ice * dim).toFixed(3)})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(248,252,255,${(0.45 * ice * dim).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.7, Math.min(1.4, scale * 0.4));
      ctx.stroke();
      this.drawn.iceFloes++;
    }
    ctx.restore();
  }

  drawSeaSmoke(ctx, P, W, H, scale, sec, strength, windE, windN, windFactor, onVisMap) {
    const dim = this.night > 0.5 ? 0.55 : 1;
    ctx.save();
    for (const sm of SEA_SMOKE) {
      const cyc = ((sec * sm.sp * 0.22 * windFactor + sm.ph) % 6.283) / 6.283;
      const env = Math.sin(cyc * Math.PI);
      if (env < 0.05) continue;
      const drift = (cyc - 0.5) * 85 * windFactor;
      const [sx, sy] = P(sm.e + windE * drift, sm.n + windN * drift, LAKE_U + 2);
      const r = Math.max(16, Math.min(95, sm.rad * scale));
      if (sx < -r || sy < -r || sx > W + r || sy > H + r || !onVisMap(sx, sy)) continue;
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
      const a = 0.13 * strength * env * dim;
      g.addColorStop(0, `rgba(224,238,250,${a.toFixed(3)})`);
      g.addColorStop(1, 'rgba(224,238,250,0)');
      ctx.fillStyle = g;
      ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
    }
    ctx.restore();
  }

  drawNightReflections(ctx, P, W, H, scale, sec, nowSec, onVisMap) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const nAlpha = Math.min(1, Math.max(0, (this.night - 0.14) / 0.45));

    if (nAlpha > 0) {
      for (let ri = 0; ri < NIGHT_REFLECTORS.length; ri++) {
        const r = NIGHT_REFLECTORS[ri];
        if (r.period > 0 && ((sec % r.period) / r.period) > r.duty) continue;
        const [sx, sy] = P(r.e, r.n, LAKE_U);
        if (sx < -80 || sy < -100 || sx > W + 80 || sy > H + 100 || !onVisMap(sx, sy)) continue;
        const hPx = Math.max(14, Math.min(72, r.len * scale * 0.92));
        const wPx = Math.max(4, Math.min(15, 9 * scale));

        // 1. Soft tapered water-glow wash hugging the light source at the waterline
        ctx.save();
        ctx.translate(sx, sy + hPx * 0.28);
        ctx.scale(wPx / (hPx * 0.48), 1);
        const gr = hPx * 0.48;
        const grad = ctx.createRadialGradient(0, -gr * 0.25, 0, 0, 0, gr);
        ctx.globalAlpha = 0.22 * r.str * nAlpha;
        grad.addColorStop(0, r.glow);
        grad.addColorStop(0.45, r.color);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.arc(0, 0, gr, 0, 6.283); ctx.fill();
        ctx.restore();

        // 2. Non-uniform organic shimmering wave-facet slivers (dense near lamp, breaking up downward)
        const slices = 11;
        for (let i = 1; i <= slices; i++) {
          const u = i / slices;
          const f = u * u * 0.65 + u * 0.35; // quadratic spacing: tight at waterline, scattered below
          const jitter = (mix(ri * 31 + i * 17) - 0.5) * 0.6;
          const pulse = 0.55 + 0.45 * Math.sin(sec * (2.4 + mix(ri * 13 + i) * 2.2) + i * 1.9 + ri);
          const sway = Math.sin(sec * 2.8 + i * 1.7 + r.e * 0.03) * (1.2 + f * 3.8) + jitter * 4;
          const halfW = Math.max(1.2, (1.8 + (1 - f * 0.65) * 4.4) * (0.65 + 0.55 * pulse) * Math.min(1.4, scale * 0.78));
          const yy = sy + 2 + f * hPx;
          const a = (1 - f * 0.78) * 0.46 * pulse * r.str * nAlpha;
          ctx.strokeStyle = i <= 3 ? r.glow : r.color;
          ctx.globalAlpha = a;
          ctx.lineWidth = Math.max(1.0, Math.min(2.2, (1.1 - f * 0.45) * scale * 0.85));
          ctx.beginPath();
          ctx.moveTo(sx + sway - halfW, yy);
          ctx.lineTo(sx + sway + halfW, yy);
          ctx.stroke();
        }
        this.drawn.reflections++;
      }
    }

    // Firework burst reflections blooming across Lake Champlain below the barge
    this.fwGlows = this.fwGlows.filter(g => nowSec - g.born < 2.2);
    for (const fg of this.fwGlows) {
      const age = (nowSec - fg.born) / 2.2;
      const env = Math.sin(Math.min(1, age * 3.2) * Math.PI * 0.5) * (1 - age);
      const [sx, sy] = P(fg.e, fg.n, LAKE_U);
      if (sx < -120 || sy < -120 || sx > W + 120 || sy > H + 120) continue;
      const rad = Math.max(22, Math.min(125, (36 + age * 68) * scale));
      ctx.globalAlpha = 1;
      const grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, rad);
      grad.addColorStop(0, `hsla(${fg.hue},95%,68%,${(env * 0.42).toFixed(3)})`);
      grad.addColorStop(1, `hsla(${fg.hue},95%,55%,0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(sx, sy, rad * 1.25, rad * 0.58, 0, 0, 6.283);
      ctx.fill();
      for (let i = -3; i <= 3; i++) {
        const yy = sy + i * rad * 0.14;
        const w = rad * (0.65 - Math.abs(i) * 0.14);
        const sway = Math.sin(sec * 5 + i * 2.1 + fg.born) * 4;
        ctx.strokeStyle = `hsla(${fg.hue},100%,76%,${(env * 0.5).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.2, scale * 0.8);
        ctx.beginPath();
        ctx.moveTo(sx + sway - w, yy); ctx.lineTo(sx + sway + w, yy);
        ctx.stroke();
      }
      this.drawn.reflections++;
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  drawSplashes(ctx, P, scale, nowSec) {
    this.splashes = this.splashes.filter(sp => nowSec - sp.born < 2.6);
    if (!this.splashes.length) return;
    ctx.save();
    for (const sp of this.splashes) {
      const age = (nowSec - sp.born) / 2.6;
      const [sx, sy] = P(sp.e, sp.n, LAKE_U);
      for (let ring = 0; ring < 3; ring++) {
        const ra = age - ring * 0.14;
        if (ra <= 0 || ra >= 1) continue;
        const ease = 1 - (1 - ra) * (1 - ra);
        const rx = (4 + ease * 44) * Math.max(0.7, Math.min(2.0, scale * 1.0));
        const alpha = (1 - ra) * (1 - ra) * (0.64 - ring * 0.14);
        ctx.strokeStyle = this.golden > 0.25
          ? `rgba(255,232,190,${alpha.toFixed(3)})`
          : `rgba(232,248,255,${alpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(1.0, (2.0 - ra * 1.2) * Math.min(1.5, scale * 0.8));
        ctx.beginPath();
        ctx.ellipse(sx, sy, rx, rx * 0.52, 0, 0, 6.283);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawCurvedWake(ctx, P, e, n, trail, k, wide) {
    if (!trail.length) return;
    const dim = this.night > 0.5 ? 0.55 : 1;
    ctx.save();
    ctx.lineCap = 'round';
    let prev = P(e, n, LAKE_U);
    for (let i = 0; i < trail.length; i++) {
      const cur = P(trail[i].e, trail[i].n, LAKE_U);
      const frac = 1 - (i + 1) / (trail.length + 1);
      const dx = cur[0] - prev[0], dy = cur[1] - prev[1];
      const len = Math.hypot(dx, dy) || 1;
      const px = -dy / len, py = dx / len;
      const spread = (wide ? 3.2 : 1.5) * k * (0.4 + (1 - frac) * 1.9);

      ctx.strokeStyle = `rgba(225,244,255,${(frac * (wide ? 0.28 : 0.20) * dim).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.9, (wide ? 2.6 : 1.2) * k * (0.6 + (1 - frac) * 0.8));
      ctx.beginPath();
      ctx.moveTo(prev[0], prev[1]); ctx.lineTo(cur[0], cur[1]);
      ctx.stroke();

      ctx.strokeStyle = `rgba(238,250,255,${(frac * (wide ? 0.36 : 0.28) * dim).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.75, 0.75 * k);
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(prev[0] + px * spread * 0.65 * side, prev[1] + py * spread * 0.65 * side);
        ctx.lineTo(cur[0] + px * spread * side, cur[1] + py * spread * side);
        ctx.stroke();
      }
      prev = cur;
    }
    ctx.restore();
  }

  drawCruiseShip(ctx, x, y, dir, k, sec, followed) {
    const bob = this.reduced ? 0 : Math.sin(sec * 1.9) * 0.65 * k;
    ctx.save();
    ctx.translate(x, y + bob);
    if (followed) {
      ctx.strokeStyle = 'rgba(255,216,120,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 1.5 * k, 15 * k, 6 * k, 0, 0, 6.283);
      ctx.stroke();
    }
    ctx.scale(dir, 1);

    ctx.fillStyle = this.night > 0.5 ? 'rgba(255,212,135,0.20)' : 'rgba(240,248,255,0.18)';
    ctx.beginPath();
    ctx.ellipse(0, 4.4 * k, 11.5 * k, 2.8 * k, 0, 0, 6.283);
    ctx.fill();

    ctx.fillStyle = 'rgba(8,22,36,0.42)';
    ctx.beginPath();
    ctx.ellipse(0, 2.2 * k, 12.2 * k, 2.7 * k, 0, 0, 6.283);
    ctx.fill();

    ctx.fillStyle = this.night > 0.5 ? '#8b9cad' : '#f8f6f0';
    ctx.strokeStyle = 'rgba(18,28,36,0.82)';
    ctx.lineWidth = Math.max(0.85, 0.8 * k);
    ctx.beginPath();
    ctx.moveTo(-11.2 * k, 0.2 * k);
    ctx.lineTo(12.6 * k, -0.4 * k);
    ctx.quadraticCurveTo(10.5 * k, 2.9 * k, -9.8 * k, 2.6 * k);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = this.night > 0.5 ? '#8e382e' : '#c84232';
    ctx.lineWidth = Math.max(1.1, 1.25 * k);
    ctx.beginPath();
    ctx.moveTo(-9.8 * k, 1.3 * k); ctx.lineTo(10.8 * k, 0.9 * k);
    ctx.stroke();

    ctx.fillStyle = this.night > 0.5 ? '#96a7b8' : '#ffffff';
    ctx.strokeStyle = 'rgba(20,30,40,0.75)';
    ctx.lineWidth = Math.max(0.75, 0.7 * k);
    ctx.fillRect(-8.5 * k, -3.6 * k, 16.5 * k, 3.6 * k);
    ctx.strokeRect(-8.5 * k, -3.6 * k, 16.5 * k, 3.6 * k);

    ctx.fillStyle = this.night > 0.5 ? '#7c3228' : '#b83c2d';
    ctx.fillRect(-7.2 * k, -5.8 * k, 12.2 * k, 2.1 * k);
    ctx.fillStyle = this.night > 0.5 ? '#a4b4c4' : '#fbfaf7';
    ctx.fillRect(1.5 * k, -7.8 * k, 4.4 * k, 2.2 * k);
    ctx.strokeRect(1.5 * k, -7.8 * k, 4.4 * k, 2.2 * k);

    ctx.fillStyle = this.night > 0.25 ? '#ffd984' : 'rgba(32,58,82,0.75)';
    for (let i = -7; i <= 5.5; i += 2.6) {
      ctx.fillRect(i * k, -2.5 * k, 1.5 * k, 1.4 * k);
    }

    if (this.night > 0.35) {
      ctx.fillStyle = 'rgba(255,242,190,0.95)';
      ctx.beginPath(); ctx.arc(3.8 * k, -9.2 * k, Math.max(1.2, 0.9 * k), 0, 6.283); ctx.fill();
      ctx.fillStyle = 'rgba(92,240,148,0.9)';
      ctx.beginPath(); ctx.arc(10.5 * k, -0.8 * k, Math.max(1.0, 0.7 * k), 0, 6.283); ctx.fill();
    }
    ctx.restore();
  }

  drawSailboat(ctx, x, y, dir, k, b, phase, heel, followed) {
    const bob = this.reduced ? 0 : Math.sin(phase * 2.2) * 0.75 * k;
    ctx.save();
    ctx.translate(x, y + bob);
    if (followed) {
      ctx.strokeStyle = 'rgba(255,216,120,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 1 * k, 9 * k, 4.2 * k, 0, 0, 6.283);
      ctx.stroke();
    }
    ctx.scale(dir, 1);

    ctx.fillStyle = this.night > 0.5 ? 'rgba(180,206,232,0.12)' : 'rgba(255,252,244,0.18)';
    ctx.beginPath();
    ctx.moveTo(-4 * k, 2.4 * k);
    ctx.lineTo(4.2 * k, 2.4 * k);
    ctx.lineTo(0.2 * k, 8.6 * k);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(8,22,36,0.38)';
    ctx.beginPath();
    ctx.ellipse(0, 1.8 * k, 5.4 * k, 1.7 * k, 0, 0, 6.283);
    ctx.fill();

    ctx.fillStyle = this.night > 0.5 ? '#8ca0b3' : b.hull;
    ctx.strokeStyle = 'rgba(18,28,36,0.78)';
    ctx.lineWidth = Math.max(0.8, 0.75 * k);
    ctx.beginPath();
    ctx.moveTo(-5.2 * k, 0.5 * k);
    ctx.lineTo(5.8 * k, 0.4 * k);
    ctx.quadraticCurveTo(3.6 * k, 2.5 * k, -4.3 * k, 2.1 * k);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const windHeel = heel * Math.min(1.85, Math.max(0.55, 0.55 + (this.windMph || 7) / 15));
    const lean = -windHeel * 1.15 * k;
    ctx.fillStyle = this.night > 0.5 ? '#c8d4e0' : b.sail;
    ctx.beginPath();
    ctx.moveTo(lean, -10.8 * k);
    ctx.quadraticCurveTo((-2.8 - windHeel * 0.95) * k, -5 * k, -4.4 * k, -0.3 * k);
    ctx.lineTo(0, -0.3 * k);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(lean + 0.4 * k, -9.4 * k);
    ctx.quadraticCurveTo(2.8 * k, -4.4 * k, 4.7 * k, -0.3 * k);
    ctx.lineTo(0.4 * k, -0.3 * k);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = b.stripe;
    ctx.lineWidth = Math.max(0.8, 0.9 * k);
    ctx.beginPath();
    ctx.moveTo(-3.3 * k, -2.9 * k); ctx.lineTo(-0.3 * k, -2.9 * k);
    ctx.stroke();

    if (this.night > 0.4) {
      ctx.fillStyle = 'rgba(255,240,180,0.92)';
      ctx.beginPath();
      ctx.arc(lean, -11.1 * k, Math.max(1.1, 0.8 * k), 0, 6.283);
      ctx.fill();
    }
    ctx.restore();
  }

  drawKayak(ctx, x, y, rot, k, color, phase) {
    ctx.save();
    ctx.translate(x, y);
    const stroke = (phase * 1.1) % 1;
    const side = Math.floor(phase * 1.1) % 2 === 0 ? 1 : -1;
    const pr = (1.5 + stroke * 5.5) * k;
    ctx.strokeStyle = `rgba(230,248,255,${((1 - stroke) * 0.34).toFixed(3)})`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(Math.cos(rot + 1.57 * side) * 2.5 * k, Math.sin(rot + 1.57 * side) * 1.5 * k, pr, pr * 0.55, 0, 0, 6.283);
    ctx.stroke();

    ctx.rotate(rot);
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(18,28,36,0.72)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.ellipse(0, 0, 3.6 * k, 1.05 * k, 0, 0, 6.283);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#24303a';
    ctx.beginPath();
    ctx.arc(0, -0.3 * k, 0.9 * k, 0, 6.283);
    ctx.fill();
    ctx.restore();
  }

  drawWinooskiFalls(ctx, fx, fy, scale, sec, windE, windN) {
    const flow = this.riverFlowScale || 1;
    const r = Math.max(5, Math.min(34, 22 * scale * (0.75 + 0.25 * flow)));
    const dim = this.night > 0.5 ? 0.45 : 0.85;
    const drops = Math.min(24, Math.max(8, Math.round(12 * flow)));
    const mists = Math.min(8, Math.max(3, Math.round(4 * flow)));
    ctx.save();
    for (let i = 0; i < drops; i++) {
      const p = (sec * (1.3 + 0.35 * flow) + i / drops) % 1;
      const ox = (mix(i + 19) - 0.5) * r * 1.85;
      const oy = (p - 0.35) * r * 1.25;
      const alpha = Math.sin(p * Math.PI) * Math.min(0.88, 0.62 * flow) * dim;
      ctx.fillStyle = `rgba(242,250,255,${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(fx + ox, fy + oy, Math.max(1.8, r * 0.32 * (1 - p * 0.25)), Math.max(1.1, r * 0.14), 0, 0, 6.283);
      ctx.fill();
    }
    for (let i = 0; i < mists; i++) {
      const p = (sec * (0.45 + 0.15 * flow) + i / mists) % 1;
      const mx = fx + (mix(i + 71) - 0.5) * r * 1.15 + windE * p * r * 0.7;
      const my = fy - p * r * (0.5 + 0.2 * flow) - windN * p * r * 0.2;
      const mr = r * (0.45 + p * 0.6 * Math.min(1.5, flow));
      const g = ctx.createRadialGradient(mx, my, 0, mx, my, mr);
      g.addColorStop(0, `rgba(240,249,255,${(Math.sin(p * Math.PI) * Math.min(0.34, 0.20 * flow) * dim).toFixed(3)})`);
      g.addColorStop(1, 'rgba(240,249,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
    }
    ctx.restore();
  }
}

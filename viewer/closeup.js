// High-zoom crisp vector street details (crosswalks, dashed centerlines, curb edges, illustrated parked cars
// and sidewalk street planters). Uses the already-loaded OpenStreetMap road graph (roads.json) with zero extra
// GPU tile rendering: smoothly fades in as the visitor zooms past native tile resolution, aligns across all 4
// isometric angles via ENU projection, respects per-view building occlusion, and blends with day/night/winter.
import { enuToPx, pxToEnu } from './geo.js';
import { laneAt, isHidden } from './traffic.js';

// Native map tiles are 1:1 at zoom 0 (23 cm/px) and soften as you zoom toward maxZoom 3.
// Fade in smoothly from -0.25 to 1.25 so overview zooms stay pure painted tiles while close-ups turn crisp.
export const CLOSEUP_MIN_ZOOM = -0.25;
export const CLOSEUP_FULL_ZOOM = 1.25;

// Half-width of roadway curb-to-curb in metres by OSM street class: [motorway, primary, secondary, tertiary, residential, slip]
// Calibrated against Burlington aerial tiles (Main St ~13.2m curb-to-curb, College/St Paul ~11.6m, side streets ~9.2-10m)
export const ROAD_HALF_WIDTH = [5.6, 6.6, 5.8, 5.0, 4.6, 3.4];

// Subdued Burlington parked-car palette matching CarLayer's illustrated city-builder look
const PARKED_PAINT = [
  '#eceee9', '#dce2e6', '#46525e', '#616d78', '#8c96a0', '#bcc2c8',
  '#9e382e', '#31578a', '#356953', '#768d9e', '#cbbd97', '#4b5f73',
];

const PLANTER_GREEN = ['#437645', '#51874f', '#3a6a3f', '#5d9354'];
const PLANTER_FOLIAGE = ['#c8682b', '#d49a31', '#a93a2b', '#bc7a2c'];
const PLANTER_WINTER = ['#4a6657', '#587564', '#3f5a4e', '#627d6e'];

const CELL_M = 250;

export function closeupAlpha(zoom) {
  if (!Number.isFinite(zoom) || zoom <= CLOSEUP_MIN_ZOOM) return 0;
  const t = Math.min(1, (zoom - CLOSEUP_MIN_ZOOM) / (CLOSEUP_FULL_ZOOM - CLOSEUP_MIN_ZOOM));
  return t * t * (3 - 2 * t);
}

// Pure deterministic 32-bit hash in [0, 1) keyed by stable edge/slot ids (never a running counter)
export function detRand(a, b = 0, c = 0) {
  let h = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 17, 0x85ebca6b) ^ Math.imul((c | 0) + 31, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function closeupPalette({ night = 0, snow = 0, season = 'auto' } = {}) {
  const n = Math.max(0, Math.min(1, Number(night) || 0));
  const sn = Math.max(0, Math.min(1, Number(snow) || 0));
  const dim = 1 - n * 0.48;
  const paintFade = 1 - sn * 0.42;
  const c = (r, g, b, a) => `rgba(${Math.round(r * dim)},${Math.round(g * dim)},${Math.round(b * dim)},${+a.toFixed(3)})`;
  return {
    dim,
    snow: sn,
    night: n,
    season,
    zebraFill: c(248, 246, 237, 0.80 * paintFade),
    zebraInk: c(24, 30, 36, 0.30 * paintFade),
    stopBar: c(248, 246, 237, 0.72 * paintFade),
    centerYellow: c(234, 188, 66, 0.78 * paintFade),
    centerWhite: c(242, 244, 240, 0.66 * paintFade),
    centerInk: c(22, 28, 34, 0.22 * paintFade),
    curbDark: c(34, 42, 50, 0.28 * (1 - sn * 0.3)),
    curbLight: c(235, 230, 218, 0.36 * (1 - sn * 0.25)),
    carInk: `rgba(18,22,28,${+(0.78 - n * 0.24).toFixed(3)})`,
    carGlass: n > 0.5 ? 'rgb(20,27,36)' : 'rgb(34,49,64)',
    carGlint: n > 0.5 ? 'rgba(180,205,225,0.16)' : 'rgba(232,244,252,0.34)',
    planterPalette: sn > 0.35 || season === 'winter' ? PLANTER_WINTER : season === 'foliage' ? PLANTER_FOLIAGE : PLANTER_GREEN,
  };
}

// Compute ENU world-space stripe quads (each 4 [e, n, u] corners) and stop-bar quad for a crosswalk approach.
export function crosswalkQuads(cw) {
  const [fe, fn] = cw.dir;           // unit tangent pointing away from the intersection into the street
  const se = fn, sn = -fe;           // unit perpendicular across the street
  const halfLen = (cw.depth || 2.5) / 2;
  // Crosswalk spans the active travel lanes (inset slightly inside curb parking bays on wide arterials)
  const span = Math.max(2.2, Math.min(cw.halfW - 0.85, 5.2));
  const pitch = 0.94;
  const stripeHalfW = 0.23;
  const count = Math.max(4, Math.floor((span * 2) / pitch));
  const start = -((count - 1) * pitch) / 2;
  const pt = (along, across) => [cw.e + fe * along + se * across, cw.n + fn * along + sn * across, cw.u + 0.04];

  const stripes = [];
  for (let i = 0; i < count; i++) {
    const a0 = start + i * pitch - stripeHalfW;
    const a1 = start + i * pitch + stripeHalfW;
    stripes.push([pt(-halfLen, a0), pt(halfLen, a0), pt(halfLen, a1), pt(-halfLen, a1)]);
  }

  // Stop bar on the right-hand approach side (1.35 m behind the crosswalk)
  const barAlong = halfLen + 1.35;
  const barHalf = 0.2;
  const b0 = cw.oneway ? -span : 0.35;
  const b1 = span;
  const stopBar = [pt(barAlong - barHalf, b0), pt(barAlong + barHalf, b0), pt(barAlong + barHalf, b1), pt(barAlong - barHalf, b1)];
  return { stripes, stopBar };
}

// Build a spatial index of unique street edges, intersection crosswalks, and deterministic curb props
// (illustrated parked cars & sidewalk planters) from a Traffic road graph (buildGraph output).
export function buildCloseupIndex(graph) {
  const edges = [];
  const seenEdge = new Set();
  const nodeInc = new Map();

  for (const lane of graph.lanes) {
    if (seenEdge.has(lane.edge)) continue;
    seenEdge.add(lane.edge);
    const halfW = ROAD_HALF_WIDTH[lane.cls] ?? 4.6;
    const item = { lane, edge: lane.edge, cls: lane.cls, oneway: lane.off === 0, halfW, len: lane.len, bb: lane.bb };
    edges.push(item);

    // Record both endpoints for intersection degree & crosswalk setback calculation
    const addInc = (nodeId, atEnd) => {
      let arr = nodeInc.get(nodeId);
      if (!arr) nodeInc.set(nodeId, arr = []);
      arr.push({ item, atEnd });
    };
    addInc(lane.from, false);
    addInc(lane.to, true);
  }

  const crosswalks = [];
  for (const [nodeId, inc] of nodeInc.entries()) {
    const isSignal = graph.signals.has(nodeId);
    const minCls = inc.reduce((m, x) => Math.min(m, x.item.cls), 9);
    // Draw zebra crosswalks at every traffic-signal intersection AND major multi-way downtown junctions
    const majorJunction = inc.length >= 3 && minCls <= 2;
    if (!isSignal && !majorJunction) continue;
    const crossMaxHalfW = inc.reduce((m, x) => Math.max(m, x.item.halfW), 4.6);
    const setback = Math.min(7.8, crossMaxHalfW + 1.35);

    for (const { item, atEnd } of inc) {
      if (item.cls === 0 || item.cls === 5) continue;      // skip interstate/ramps
      if (item.len < setback * 2 + 4) continue;
      const s = atEnd ? item.len - setback : setback;
      const p = laneAt(item.lane, s);
      // dir points away from the intersection into the street leg
      const dir = atEnd ? [-p.dir[0], -p.dir[1]] : [p.dir[0], p.dir[1]];
      crosswalks.push({
        nodeId,
        edge: item.edge,
        lane: item.lane,
        s,
        e: p.e,
        n: p.n,
        u: p.u,
        dir,
        halfW: item.halfW,
        depth: isSignal ? 2.6 : 2.25,
        oneway: item.oneway,
        isSignal,
      });
    }
  }

  const props = [];
  for (const item of edges) {
    if (item.cls === 0 || item.cls === 5 || item.len < 30) continue;
    const margin = Math.max(13, item.halfW + 7.5);
    if (item.len < margin * 2 + 6) continue;

    // 1. Curbside parked cars aligned strictly to street bearing inside the curb parking lane
    const sides = item.cls === 4 ? [detRand(item.edge, 1) < 0.5 ? 1 : -1] : [1, -1];
    const parkChance = item.cls <= 2 ? 0.52 : item.cls === 3 ? 0.42 : 0.28;
    // Sit neatly 1.05 m inside the curb line, leaving generous clearance from moving traffic lanes
    const parkOff = Math.max(3.45, item.halfW - 1.05);

    for (const side of sides) {
      let s = margin + detRand(item.edge, 11, side + 2) * 7;
      let slot = 0;
      while (s < item.len - margin) {
        slot++;
        const roll = detRand(item.edge, 100 + slot, side + 5);
        if (roll < parkChance) {
          const p = laneAt(item.lane, s);
          const pA = laneAt(item.lane, Math.max(0, s - 3));
          const pB = laneAt(item.lane, Math.min(item.len, s + 3));
          const straight = pA.dir[0] * pB.dir[0] + pA.dir[1] * pB.dir[1];
          if (straight > 0.985) {
            const [fe, fn] = p.dir;
            const se = fn * side, sn = -fe * side;
            // Face the natural direction of travel for that curb side
            const face = (item.oneway || side > 0) ? 1 : -1;
            const van = detRand(item.edge, 300 + slot, side + 9) < 0.12;
            const len = van ? 5.2 : 4.05 + detRand(item.edge, 400 + slot, side + 13) * 0.5;
            const paintIdx = Math.floor(detRand(item.edge, 500 + slot, side + 17) * PARKED_PAINT.length);
            props.push({
              kind: 'car',
              edge: item.edge,
              lane: item.lane,
              s,
              e: p.e + se * parkOff,
              n: p.n + sn * parkOff,
              u: p.u,
              dir: [fe * face, fn * face],
              len,
              van,
              paint: van && detRand(item.edge, 600 + slot, side) < 0.55 ? '#ecece7' : PARKED_PAINT[paintIdx],
            });
          }
          s += 7.8 + detRand(item.edge, 200 + slot, side + 7) * 9.5;
        } else {
          s += 11 + detRand(item.edge, 200 + slot, side + 7) * 11;
        }
      }
    }

    // 2. Sidewalk street planters along urban primary/secondary/tertiary streets (strictly outside the curb)
    if (item.cls >= 1 && item.cls <= 3 && item.len >= 34) {
      const planterOff = item.halfW + 1.45;
      const spacing = item.cls === 1 ? 24 : item.cls === 2 ? 28 : 33;
      for (const side of [1, -1]) {
        let s = margin + 3 + detRand(item.edge, 700, side + 3) * 9;
        let slot = 0;
        while (s < item.len - margin - 2) {
          slot++;
          if (detRand(item.edge, 750 + slot, side + 11) < (item.cls <= 2 ? 0.65 : 0.45)) {
            const p = laneAt(item.lane, s);
            const [fe, fn] = p.dir;
            const se = fn * side, sn = -fe * side;
            props.push({
              kind: 'planter',
              edge: item.edge,
              lane: item.lane,
              s,
              e: p.e + se * planterOff,
              n: p.n + sn * planterOff,
              u: p.u,
              dir: [fe, fn],
              variant: Math.floor(detRand(item.edge, 850 + slot, side + 19) * 4),
              round: detRand(item.edge, 900 + slot, side + 23) < 0.35,
            });
          }
          s += spacing + detRand(item.edge, 800 + slot, side + 29) * 8;
        }
      }
    }
  }

  // Spatial 250 m grid cells for edges, crosswalks, and props
  const edgeCells = new Map();
  const cwCells = new Map();
  const propCells = new Map();
  const putPoint = (map, e, n, obj) => {
    const k = `${Math.floor(e / CELL_M)},${Math.floor(n / CELL_M)}`;
    let arr = map.get(k);
    if (!arr) map.set(k, arr = []);
    arr.push(obj);
  };
  for (const item of edges) {
    for (let cx = Math.floor(item.bb[0] / CELL_M); cx <= Math.floor(item.bb[2] / CELL_M); cx++) {
      for (let cy = Math.floor(item.bb[1] / CELL_M); cy <= Math.floor(item.bb[3] / CELL_M); cy++) {
        const k = `${cx},${cy}`;
        let arr = edgeCells.get(k);
        if (!arr) edgeCells.set(k, arr = []);
        arr.push(item);
      }
    }
  }
  for (const cw of crosswalks) putPoint(cwCells, cw.e, cw.n, cw);
  for (const pr of props) putPoint(propCells, pr.e, pr.n, pr);

  return { edges, crosswalks, props, edgeCells, cwCells, propCells };
}

// Compute a 2D convex hull of screen points (same helper pattern as CarLayer)
function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

export class CloseupLayer {
  constructor(canvas, map, toLL, getAngle, inRegion, loadGraph = null) {
    Object.assign(this, { c: canvas, ctx: canvas.getContext('2d'), map, toLL, getAngle, inRegion, loadGraph });
    this.on = true;
    this.night = 0;
    this.snow = 0;
    this.seasonMode = 'auto';
    this.index = null;
    this.loading = false;
    this.zooming = false;
    this.pending = false;
    this.dpr = 1;
    this.shades = new Map();
    this.shadeDim = -1;
    this.stats = { alpha: 0, edges: 0, crosswalks: 0, parked: 0, planters: 0 };

    this.resize();
    addEventListener('resize', () => { this.resize(); this.draw(); });
    map.on('zoomstart', () => { this.zooming = true; this.clear(); });
    map.on('zoomend', () => { this.zooming = false; this.draw(); });
    map.on('move viewreset', () => this.draw());
  }

  resize() {
    const d = Math.min(devicePixelRatio || 1, 2);
    this.dpr = d;
    this.c.width = innerWidth * d;
    this.c.height = innerHeight * d;
  }

  active() {
    return this.on && this.map._loaded && closeupAlpha(this.map.getZoom()) > 0;
  }

  setGraph(graph) {
    if (!graph) return;
    this.index = buildCloseupIndex(graph);
    this.draw();
  }

  setEnv({ night = this.night, snow = this.snow, season = this.seasonMode } = {}) {
    this.night = night;
    this.snow = snow;
    this.seasonMode = season;
    this.draw();
  }

  async ensureLoaded() {
    if (this.index || this.loading || !this.loadGraph) return;
    this.loading = true;
    try {
      const g = await this.loadGraph();
      if (g && !this.index) this.setGraph(g);
    } catch {
      this.loading = false;
    }
  }

  pin() {
    const p = this.map.containerPointToLayerPoint([0, 0]);
    this.c.style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
  }

  clear() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.c.width, this.c.height);
    this.stats = { alpha: 0, edges: 0, crosswalks: 0, parked: 0, planters: 0 };
  }

  draw() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.render(); });
  }

  shade(hex, k, dim) {
    if (this.shadeDim !== dim) { this.shadeDim = dim; this.shades = new Map(); }
    let byK = this.shades.get(hex);
    if (!byK) this.shades.set(hex, byK = new Map());
    let out = byK.get(k);
    if (out === undefined) {
      const v = parseInt(hex.slice(1), 16);
      const f = x => Math.round(Math.min(255, x * k * dim));
      out = `rgb(${f((v >> 16) & 255)},${f((v >> 8) & 255)},${f(v & 255)})`;
      byK.set(k, out);
    }
    return out;
  }

  render() {
    this.clear();
    if (!this.on || !this.map._loaded || this.zooming) return;
    const z = this.map.getZoom();
    const alpha = closeupAlpha(z);
    if (alpha <= 0) return;
    if (!this.index) { this.ensureLoaded(); return; }

    this.pin();
    const { ctx, map } = this;
    const a = this.getAngle();
    const s = 2 ** z;
    const scale = s / 0.23; // screen px per metre
    const W = innerWidth, H = innerHeight;
    const o = map.latLngToContainerPoint(this.toLL(0, 0));
    const E = enuToPx(a, 1, 0, 0), N = enuToPx(a, 0, 1, 0), U = enuToPx(a, 0, 0, 1);
    const P = (e, n, u) => [o.x + s * (E[0] * e + N[0] * n + U[0] * u), o.y + s * (E[1] * e + N[1] * n + U[1] * u)];
    const onScreen = (x, y, pad = 40) => x >= -pad && y >= -pad && x <= W + pad && y <= H + pad;
    const inside = (x, y) => this.inRegion((x - o.x) / s, (y - o.y) / s);

    // Viewport ENU bounding box (including elevation range 0..110 m, matching CarLayer)
    const es = [], ns = [];
    for (const [cx, cy] of [[0, 0], [W, 0], [0, H], [W, H]]) {
      const ll = map.containerPointToLatLng([cx, cy]);
      for (const u of [0, 110]) {
        const [e, n] = pxToEnu(a, ll.lng, -ll.lat, u);
        es.push(e); ns.push(n);
      }
    }
    const e0 = Math.min(...es) - 25, n0 = Math.min(...ns) - 25;
    const e1 = Math.max(...es) + 25, n1 = Math.max(...ns) + 25;
    const cx0 = Math.floor(e0 / CELL_M), cx1 = Math.floor(e1 / CELL_M);
    const cy0 = Math.floor(n0 / CELL_M), cy1 = Math.floor(n1 / CELL_M);

    const pal = closeupPalette({ night: this.night, snow: this.snow, season: this.seasonMode });
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';

    const poly = pts => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
    };

    // Collect visible edges from spatial grid
    const visEdges = new Set();
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (const item of this.index.edgeCells.get(`${cx},${cy}`) || []) {
          if (item.bb[2] >= e0 && item.bb[0] <= e1 && item.bb[3] >= n0 && item.bb[1] <= n1) visEdges.add(item);
        }
      }
    }

    // Pass 1 & 2: Crisp curb edges & street centerlines
    let drawnEdges = 0;
    const trimEnd = item => Math.min(item.len * 0.3, item.halfW + 1.8);
    ctx.globalAlpha = alpha;

    for (const item of visEdges) {
      const { lane, halfW, cls, oneway, len } = item;
      const trim = trimEnd(item);
      if (len <= trim * 2 + 2) continue;
      drawnEdges++;

      // Curb lines along both edges (step in world metres so curves and occlusion breaks stay crisp)
      const step = 4.0;
      const drawOffsetPolyline = (off, strokeStyle, lineWidth, dashLen = 0, gapLen = 0) => {
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth;
        if (dashLen > 0) {
          const cycle = dashLen + gapLen;
          for (let d = trim; d + 1.2 < len - trim; d += cycle) {
            const dEnd = Math.min(len - trim, d + dashLen);
            if (isHidden(lane, a, d) || isHidden(lane, a, dEnd)) continue;
            const p0 = laneAt(lane, d), p1 = laneAt(lane, dEnd);
            const q0 = P(p0.e + p0.dir[1] * off, p0.n - p0.dir[0] * off, p0.u + 0.03);
            const q1 = P(p1.e + p1.dir[1] * off, p1.n - p1.dir[0] * off, p1.u + 0.03);
            if ((!onScreen(q0[0], q0[1], 30) && !onScreen(q1[0], q1[1], 30)) || !inside(q0[0], q0[1])) continue;
            ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); ctx.stroke();
          }
          return;
        }
        ctx.beginPath();
        let pen = false;
        for (let d = trim; d <= len - trim + 0.01; d += step) {
          const sPos = Math.min(len - trim, d);
          if (isHidden(lane, a, sPos)) { pen = false; continue; }
          const p = laneAt(lane, sPos);
          const q = P(p.e + p.dir[1] * off, p.n - p.dir[0] * off, p.u + 0.03);
          if (!onScreen(q[0], q[1], 60) || !inside(q[0], q[1])) { pen = false; continue; }
          if (!pen) { ctx.moveTo(q[0], q[1]); pen = true; } else ctx.lineTo(q[0], q[1]);
        }
        ctx.stroke();
      };

      // Subtle dark curb line + pale sidewalk edge lip
      const curbW = Math.max(0.9, Math.min(2.2, scale * 0.16));
      if (cls >= 1 && cls <= 4) {
        drawOffsetPolyline(halfW, pal.curbDark, curbW);
        drawOffsetPolyline(-halfW, pal.curbDark, curbW);
        drawOffsetPolyline(halfW + 0.22, pal.curbLight, curbW * 0.85);
        drawOffsetPolyline(-(halfW + 0.22), pal.curbLight, curbW * 0.85);
      } else if (cls === 0) {
        drawOffsetPolyline(halfW - 0.35, pal.centerWhite, curbW);
        drawOffsetPolyline(-(halfW - 0.35), pal.centerWhite, curbW);
      }

      // Street centerlines / lane markings
      const lineW = Math.max(0.9, Math.min(2.4, scale * 0.15));
      if (cls === 1 && !oneway) {
        // Double yellow centerline on primary arterials (Main St, Pearl St, Shelburne Rd)
        drawOffsetPolyline(0.16, pal.centerYellow, lineW);
        drawOffsetPolyline(-0.16, pal.centerYellow, lineW);
      } else if ((cls === 2 || cls === 3) && !oneway) {
        // Dashed yellow centerline on secondary & tertiary two-way streets
        drawOffsetPolyline(0, pal.centerYellow, lineW, 2.9, 3.6);
      } else if ((cls === 0 || (oneway && cls <= 2))) {
        // Dashed white lane divider on highways and multi-lane one-ways
        drawOffsetPolyline(0, pal.centerWhite, lineW, 2.6, 3.9);
      }
    }

    // Pass 3: Crisp painted zebra crosswalks & stop bars at signalized & major intersections
    let drawnCw = 0;
    const inkW = Math.max(0.65, Math.min(1.4, scale * 0.08));
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (const cw of this.index.cwCells.get(`${cx},${cy}`) || []) {
          if (cw.e < e0 || cw.e > e1 || cw.n < n0 || cw.n > n1) continue;
          if (isHidden(cw.lane, a, cw.s)) continue;
          const [sx, sy] = P(cw.e, cw.n, cw.u);
          if (!onScreen(sx, sy, 80) || !inside(sx, sy)) continue;
          const { stripes, stopBar } = crosswalkQuads(cw);
          ctx.fillStyle = pal.zebraFill;
          ctx.strokeStyle = pal.zebraInk;
          ctx.lineWidth = inkW;
          for (const q of stripes) {
            poly(q.map(([e, n, u]) => P(e, n, u)));
            ctx.fill();
            ctx.stroke();
          }
          // Stop bar on approach
          ctx.fillStyle = pal.stopBar;
          poly(stopBar.map(([e, n, u]) => P(e, n, u)));
          ctx.fill();
          drawnCw++;
        }
      }
    }

    // Pass 4: Depth-sorted crisp illustrated parked cars & sidewalk street planters
    const todo = [];
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (const pr of this.index.propCells.get(`${cx},${cy}`) || []) {
          if (pr.e < e0 || pr.e > e1 || pr.n < n0 || pr.n > n1) continue;
          const halfCheck = pr.kind === 'car' ? pr.len * 0.55 : 0.8;
          if (isHidden(pr.lane, a, Math.max(0, pr.s - halfCheck)) || isHidden(pr.lane, a, Math.min(pr.lane.len, pr.s + halfCheck))) continue;
          const [sx, sy] = P(pr.e, pr.n, pr.u);
          if (!onScreen(sx, sy, 60) || !inside(sx, sy)) continue;
          todo.push({ pr, sx, sy });
        }
      }
    }
    todo.sort((p, q) => p.sy - q.sy);

    let drawnParked = 0, drawnPlanters = 0;
    for (const { pr } of todo) {
      if (pr.kind === 'car') {
        this.drawParkedCar(pr, P, scale, pal, alpha);
        drawnParked++;
      } else {
        this.drawPlanter(pr, P, scale, pal, alpha);
        drawnPlanters++;
      }
    }

    ctx.globalAlpha = 1;
    this.stats = { alpha, edges: drawnEdges, crosswalks: drawnCw, parked: drawnParked, planters: drawnPlanters };
  }

  drawParkedCar(car, P, scale, pal, alpha) {
    const { ctx } = this;
    const [fe, fn] = car.dir;
    const se = fn, sn = -fe;
    const L = car.len / 2;
    const W = car.van ? 0.94 : 0.86;
    const top = car.van ? 1.92 : 0.88;
    const px = car.len * scale;
    if (px < 8) return;

    const ring = (f0, f1, w, h, r = 0.28) => {
      const c = Math.min(r, w * 0.6);
      return [[f1, w - c], [f1 - c, w], [f0 + c, w], [f0, w - c], [f0, c - w], [f0 + c, -w], [f1 - c, -w], [f1, c - w]]
        .map(([f, sd]) => P(car.e + fe * f + se * sd, car.n + fn * f + sn * sd, car.u + h));
    };
    const path = pts => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
    };

    ctx.globalAlpha = alpha * 0.92;
    const low = ring(-L, L, W, 0.14);
    const deck = ring(-L, L, W, top);

    // Soft ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.26)';
    path(low.map(([x, y]) => [x + 1.5, y + 1.1]));
    ctx.fill();

    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(0.85, Math.min(1.9, px * 0.032));
    ctx.strokeStyle = pal.carInk;
    ctx.fillStyle = this.shade(car.paint, 0.68, pal.dim);
    path(hull([...low, ...deck]));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = this.shade(car.paint, 0.98, pal.dim);
    path(deck);
    ctx.fill();

    if (!car.van) {
      const belt = ring(-L * 0.7, L * 0.34, W * 0.88, top, 0.22);
      const roof = ring(-L * 0.5, L * 0.08, W * 0.72, 1.42, 0.22);
      ctx.fillStyle = pal.carGlass;
      path(hull([...belt, ...roof]));
      ctx.fill();
      ctx.stroke();
      // Crisp sunlit windshield glint across the front glass
      const g0 = P(car.e + fe * (L * 0.22) + se * (W * 0.52), car.n + fn * (L * 0.22) + sn * (W * 0.52), car.u + top + 0.26);
      const g1 = P(car.e + fe * (L * 0.22) - se * (W * 0.52), car.n + fn * (L * 0.22) - sn * (W * 0.52), car.u + top + 0.26);
      ctx.strokeStyle = pal.carGlint;
      ctx.lineWidth = Math.max(0.8, Math.min(1.8, px * 0.025));
      ctx.beginPath(); ctx.moveTo(g0[0], g0[1]); ctx.lineTo(g1[0], g1[1]); ctx.stroke();
      ctx.strokeStyle = pal.carInk;
      ctx.fillStyle = pal.snow > 0.4 ? this.shade('#e9f0f5', 0.96, pal.dim) : this.shade(car.paint, 1.12, pal.dim);
      path(roof);
      ctx.fill();
    } else {
      ctx.fillStyle = pal.carGlass;
      path(hull([...ring(L * 0.62, L - 0.05, W - 0.05, top, 0.18), ...ring(L * 0.7, L, W, 1.24, 0.18)]));
      ctx.fill();
      ctx.strokeStyle = 'rgba(18,22,28,0.25)';
      path(ring(-L + 0.25, L * 0.55, W - 0.18, top, 0.18));
      ctx.stroke();
      if (pal.snow > 0.4) {
        ctx.fillStyle = this.shade('#e9f0f5', 0.96, pal.dim);
        path(ring(-L + 0.15, L * 0.58, W - 0.14, top + 0.03, 0.18));
        ctx.fill();
      }
    }
  }

  drawPlanter(pr, P, scale, pal, alpha) {
    const { ctx } = this;
    const [fe, fn] = pr.dir;
    const se = fn, sn = -fe;
    const r = 0.62;
    const hBox = 0.72;
    const px = r * 2 * scale;
    if (px < 4.5) return;

    const pt = (f, sd, h) => P(pr.e + fe * f + se * sd, pr.n + fn * f + sn * sd, pr.u + h);
    const boxRing = h => [pt(r, r, h), pt(-r, r, h), pt(-r, -r, h), pt(r, -r, h)];
    const path = pts => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
    };

    ctx.globalAlpha = alpha * 0.92;
    const base = boxRing(0.04);
    const rim = boxRing(hBox);

    // Soft cast shadow on sidewalk
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    path(base.map(([x, y]) => [x + 1.4, y + 1.0]));
    ctx.fill();

    // Granite / brick planter body + sunlit rim
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(0.8, Math.min(1.6, px * 0.09));
    ctx.strokeStyle = pal.carInk;
    ctx.fillStyle = this.shade(pr.round ? '#9e6248' : '#8d887e', 0.76, pal.dim);
    path(hull([...base, ...rim]));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = this.shade(pr.round ? '#b87659' : '#b7b1a5', 1.02, pal.dim);
    path(rim);
    ctx.fill();

    // Layered illustrated foliage tuft on top of the planter
    const leafHex = pal.planterPalette[pr.variant % pal.planterPalette.length];
    const crown = pt(0, 0, hBox + 0.52);
    const rad = Math.max(2.4, Math.min(15, scale * 0.76));
    const puffs = [
      [-rad * 0.34, rad * 0.14, rad * 0.62, 0.80],
      [rad * 0.32, rad * 0.12, rad * 0.60, 0.86],
      [0, -rad * 0.16, rad * 0.72, 1.02],
    ];
    for (const [ox, oy, rr, k] of puffs) {
      ctx.beginPath();
      ctx.arc(crown[0] + ox, crown[1] + oy, rr, 0, Math.PI * 2);
      ctx.fillStyle = this.shade(leafHex, k, pal.dim);
      ctx.fill();
      ctx.stroke();
    }
    if (pal.snow > 0.35) {
      ctx.beginPath();
      ctx.arc(crown[0], crown[1] - rad * 0.24, rad * 0.44, 0, Math.PI * 2);
      ctx.fillStyle = this.shade('#eef4f8', 0.96, pal.dim);
      ctx.fill();
    }
  }
}

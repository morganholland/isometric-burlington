// Snowplow Scramble: opt-in 90-second daily blizzard traffic toy (#storm=YYYYMMDD).
// Uses the real OpenStreetMap street graph (roads.json) to pile snowdrifts that stall cars
// and GMT buses; dragging your pointer or finger drives a glowing rotary snowplow that clears
// lanes, triggers bus green-wave speed bursts, and scores commuters unstuck.
import { enuToPx, GROUND_U } from './geo.js';
import { laneAt } from './traffic.js';

export const STORM_DURATION_S = 90;

export function stormDateKey(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map(p => [p.type, p.value]));
  return `${parts.year}${parts.month}${parts.day}`;
}

export function dailyStormSeed(dateKey = stormDateKey()) {
  let h = 2166136261;
  const s = String(dateKey || '20261231');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeRng(seed) {
  let x = (seed >>> 0) || 1234567;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

export function createSnowplowState(graph, centerEnu = [0, 0], seed = dailyStormSeed()) {
  const rng = makeRng(seed);
  const [ce, cn] = centerEnu;
  const candidates = (graph?.lanes || []).filter(l => {
    if (!l || l.len < 30 || l.cls > 4) return false;
    const mid = laneAt(l, l.len * 0.5);
    const d = Math.hypot(mid.e - ce, mid.n - cn);
    return d <= 720;
  });
  // Sort deterministically by priority (arteries first) + seeded tie-breaker
  const scored = candidates.map(l => ({
    lane: l,
    score: (l.cls <= 2 ? 0 : l.cls === 3 ? 1 : 2) + rng() * 1.4,
  })).sort((a, b) => a.score - b.score);

  const seenEdges = new Set();
  const segments = [];
  for (const item of scored) {
    if (segments.length >= 22) break;
    if (seenEdges.has(item.lane.edge)) continue;
    seenEdges.add(item.lane.edge);
    const l = item.lane;
    const mid = laneAt(l, l.len * 0.5);
    const isBus = segments.length % 4 === 0;
    const vehicles = [];
    const count = isBus ? 2 : (l.len > 90 ? 2 : 1);
    for (let k = 0; k < count; k++) {
      const s = l.len * (0.28 + k * 0.36);
      const pos = laneAt(l, s);
      vehicles.push({
        id: `${l.id}:${k}`,
        s,
        e: pos.e, n: pos.n, u: pos.u,
        dir: pos.dir,
        bus: isBus && k === 0,
        stalled: true,
        boost: 0,
        cleared: false,
      });
    }
    segments.push({
      id: l.id,
      lane: l,
      mid,
      busLane: isBus,
      drift: 0.75 + rng() * 0.25,
      cooldown: 0,
      vehicles,
    });
  }

  return {
    seed,
    timeLeft: STORM_DURATION_S,
    score: 0,
    unstuck: 0,
    lanesCleared: 0,
    greenWaveCount: 0,
    combo: 0,
    done: false,
    segments,
    greenWaves: [],
    sprays: [],
    plow: { e: ce, n: cn, u: GROUND_U, de: 1, dn: 0, active: false },
  };
}

export function plowSweep(state, e, n, radiusM = 58) {
  if (!state || state.done) return { clearedNow: 0, unstuckNow: 0, greenWave: false };
  const prevE = state.plow.e, prevN = state.plow.n;
  const dx = e - prevE, dy = n - prevN;
  const moved = Math.hypot(dx, dy);
  if (moved > 0.5) {
    state.plow.de = dx / moved;
    state.plow.dn = dy / moved;
  }
  state.plow.e = e;
  state.plow.n = n;
  state.plow.active = true;

  let clearedNow = 0;
  let unstuckNow = 0;
  let greenWave = false;

  for (const seg of state.segments) {
    const dMid = Math.hypot(seg.mid.e - e, seg.mid.n - n);
    let near = dMid <= radiusM;
    if (!near) {
      for (const v of seg.vehicles) {
        if (Math.hypot(v.e - e, v.n - n) <= radiusM) { near = true; break; }
      }
    }
    if (!near || seg.drift <= 0) continue;

    seg.drift = Math.max(0, seg.drift - 0.55);
    if (seg.drift <= 0.12) {
      seg.drift = 0;
      seg.cooldown = 16;
      clearedNow++;
      state.lanesCleared++;
      state.combo++;
      let segUnstuck = 0;
      for (const v of seg.vehicles) {
        if (v.stalled) {
          v.stalled = false;
          v.boost = seg.busLane ? 4.5 : 2.2;
          segUnstuck++;
          unstuckNow++;
          state.unstuck++;
        }
      }
      state.score += 10 + segUnstuck * 15;
      if (seg.busLane) {
        greenWave = true;
        state.greenWaveCount++;
        state.score += 35;
        state.greenWaves.push({ e: seg.mid.e, n: seg.mid.n, u: seg.mid.u, age: 0 });
        // Green wave boosts all nearby unstuck vehicles!
        for (const other of state.segments) {
          if (Math.hypot(other.mid.e - seg.mid.e, other.mid.n - seg.mid.n) <= 220) {
            for (const ov of other.vehicles) {
              if (!ov.stalled) ov.boost = Math.max(ov.boost, 3.5);
            }
          }
        }
      }
    }
  }

  if (moved > 1.5 && state.sprays.length < 48) {
    const perpE = -state.plow.dn, perpN = state.plow.de;
    for (const side of [-1, 1]) {
      state.sprays.push({
        e: e + perpE * side * 6,
        n: n + perpN * side * 6,
        ve: perpE * side * 18 - state.plow.de * 6,
        vn: perpN * side * 18 - state.plow.dn * 6,
        age: 0,
      });
    }
  }

  return { clearedNow, unstuckNow, greenWave };
}

export function stepSnowplow(state, dt) {
  if (!state || state.done) return state;
  const step = Math.min(0.1, Math.max(0, dt));
  state.timeLeft = Math.max(0, state.timeLeft - step);
  if (state.timeLeft <= 0) {
    state.done = true;
    return state;
  }

  for (const seg of state.segments) {
    if (seg.drift === 0) {
      seg.cooldown -= step;
      if (seg.cooldown <= 0) {
        // Blizzard slowly re-drifts cleared lanes so the player keeps scrambling
        seg.drift = 0.72;
        for (const v of seg.vehicles) v.stalled = true;
      }
    }
    for (const v of seg.vehicles) {
      if (v.stalled) continue;
      if (v.boost > 0) v.boost = Math.max(0, v.boost - step);
      const speed = (v.bus ? 13 : 16) * (v.boost > 0 ? 1.85 : 1);
      v.s = (v.s + speed * step) % seg.lane.len;
      const pos = laneAt(seg.lane, v.s);
      v.e = pos.e; v.n = pos.n; v.u = pos.u; v.dir = pos.dir;
    }
  }

  state.greenWaves = state.greenWaves.filter(gw => {
    gw.age += step;
    return gw.age < 1.8;
  });
  state.sprays = state.sprays.filter(sp => {
    sp.age += step;
    sp.e += sp.ve * step;
    sp.n += sp.vn * step;
    return sp.age < 0.7;
  });
  return state;
}

export function formatSnowplowScorecard({ dateKey, score, unstuck, lanesCleared, greenWaveCount, url }) {
  return `Isometric Burlington Snowplow Scramble ${dateKey}\n🚜 ${unstuck} commuters unstuck · ${lanesCleared} lanes · ${greenWaveCount} bus green waves · ${score} pts\n${url}`;
}

export function drawSnowplowOverlay(ctx, state, P, scale, t) {
  if (!state) return;
  const sec = t / 1000;
  ctx.save();

  // 1. Snowdrifts on stalled OSM street segments
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const seg of state.segments) {
    if (seg.drift <= 0.05) continue;
    const pts = seg.lane.pts;
    ctx.strokeStyle = seg.busLane
      ? `rgba(176, 236, 255, ${(0.52 * seg.drift).toFixed(3)})`
      : `rgba(232, 244, 255, ${(0.48 * seg.drift).toFixed(3)})`;
    ctx.lineWidth = Math.max(4, Math.min(14, 7 * scale * seg.drift));
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const [x, y] = P(p[0], p[1], p[2] + 0.4);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Crisp drift highlight ridge
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.72 * seg.drift).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.5, Math.min(5, 2.2 * scale));
    ctx.stroke();
  }

  // 2. Green-wave speed burst rings when GMT bus lanes are cleared
  for (const gw of state.greenWaves) {
    const p = gw.age / 1.8;
    const [gx, gy] = P(gw.e, gw.n, gw.u + 1);
    const r = (18 + p * 95) * Math.max(0.7, scale * 0.65);
    ctx.strokeStyle = `rgba(62, 238, 152, ${((1 - p) * 0.85).toFixed(3)})`;
    ctx.lineWidth = Math.max(2, (1 - p) * 5);
    ctx.beginPath();
    ctx.ellipse(gx, gy, r, r * 0.56, 0, 0, 6.283);
    ctx.stroke();
  }

  // 3. Stalled & unstuck vehicles
  const blink = Math.sin(sec * 9) > 0;
  for (const seg of state.segments) {
    for (const v of seg.vehicles) {
      const [x, y] = P(v.e, v.n, v.u + 1);
      const sz = Math.max(3.6, Math.min(9, (v.bus ? 6.8 : 4.6) * scale * 0.65));
      ctx.fillStyle = v.bus ? '#2b8a5c' : v.stalled ? '#d9533f' : '#4fa8e8';
      ctx.strokeStyle = '#14202a';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x - sz, y - sz * 0.62, sz * 2, sz * 1.24, 3) : ctx.rect(x - sz, y - sz * 0.62, sz * 2, sz * 1.24);
      ctx.fill();
      ctx.stroke();
      if (v.stalled && blink) {
        ctx.fillStyle = '#ffcb47';
        ctx.beginPath(); ctx.arc(x - sz * 0.65, y - sz * 0.55, 2.2, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.arc(x + sz * 0.65, y - sz * 0.55, 2.2, 0, 6.283); ctx.fill();
      } else if (v.boost > 0) {
        ctx.strokeStyle = 'rgba(72, 245, 160, 0.85)';
        ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.arc(x, y, sz * 1.45, 0, 6.283); ctx.stroke();
      }
    }
  }

  // 4. Snow spray plume & glowing rotary snowplow
  for (const sp of state.sprays) {
    const [sx, sy] = P(sp.e, sp.n, GROUND_U + 2);
    const a = Math.max(0, 1 - sp.age / 0.7) * 0.78;
    ctx.fillStyle = `rgba(242, 250, 255, ${a.toFixed(3)})`;
    ctx.beginPath(); ctx.arc(sx, sy, 2.5 + sp.age * 4, 0, 6.283); ctx.fill();
  }

  const [px, py] = P(state.plow.e, state.plow.n, state.plow.u + 2);
  // Warm amber beacon glow
  const glow = ctx.createRadialGradient(px, py, 2, px, py, 34);
  glow.addColorStop(0, 'rgba(255, 178, 48, 0.65)');
  glow.addColorStop(1, 'rgba(255, 178, 48, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(px, py, 34, 0, 6.283); ctx.fill();

  // Plow truck body + angled steel blade
  ctx.save();
  ctx.translate(px, py);
  const [ax, ay] = P(state.plow.e + state.plow.de * 10, state.plow.n + state.plow.dn * 10, state.plow.u + 2);
  ctx.rotate(Math.atan2(ay - py, ax - px));
  ctx.fillStyle = '#f59e0b';
  ctx.strokeStyle = '#1d242b';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(-10, -6.5, 18, 13, 3); else ctx.rect(-10, -6.5, 18, 13);
  ctx.fill();
  ctx.stroke();
  // Curved front snowplow blade
  ctx.fillStyle = '#e5eef5';
  ctx.beginPath();
  ctx.moveTo(8, -10); ctx.quadraticCurveTo(14, 0, 8, 10); ctx.lineTo(11, 10); ctx.quadraticCurveTo(17, 0, 11, -10); ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Flashing roof beacon
  ctx.fillStyle = blink ? '#fff08a' : '#ff6b2b';
  ctx.beginPath(); ctx.arc(-1, 0, 3.2, 0, 6.283); ctx.fill();
  ctx.restore();
  ctx.restore();
}

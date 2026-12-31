// Sun-Dial Cast Shadows + Draggable Brass Time-Slice Loupe (ctx.clip()).
// Projects real directional solar shadows from building footprints and heights,
// and provides a draggable circular Brass Magnifying Glass to peek at Winter Snow,
// Night Lights, or 1895 Historic Burlington inside the live map without switching modes.

export const LOUPE_PRESETS = [
  { id: 'winter', label: 'Winter', badge: 'Winter Peek' },
  { id: 'night', label: 'Night', badge: 'Night Peek' },
  { id: '1895', label: '1895', badge: '1895 Peek' },
];

// Solar shadow throw vector (metres of ground shadow per metre of building height) in ENU.
export function solarShadowVector(sunAltDeg, sunAzDeg) {
  if (!Number.isFinite(sunAltDeg) || !Number.isFinite(sunAzDeg) || sunAltDeg <= 1) {
    return { se: 0, sn: 0, alpha: 0 };
  }
  const oppRad = ((sunAzDeg + 180) * Math.PI) / 180;
  const clampedAlt = Math.max(10, Math.min(78, sunAltDeg));
  const lenPerM = Math.min(2.8, 1 / Math.tan((clampedAlt * Math.PI) / 180));
  const fade = Math.min(1, (sunAltDeg - 1) / 11);
  return {
    se: Math.sin(oppRad) * lenPerM,
    sn: Math.cos(oppRad) * lenPerM,
    alpha: +(0.24 * fade).toFixed(3),
  };
}

// 2D convex hull (Andrew's monotone chain) for clean extruded ground-shadow footprints.
function convexHull2D(pts) {
  if (pts.length <= 3) return pts;
  const sorted = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

// Project a building's directional solar shadow polygon onto the ground plane (in ENU).
export function projectBuildingShadow(ring, base, top, sunAltDeg, sunAzDeg) {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const h = Math.max(0, (top ?? 0) - (base ?? 0));
  if (h < 2) return null;
  const vec = solarShadowVector(sunAltDeg, sunAzDeg);
  if (vec.alpha <= 0.005) return null;
  const de = vec.se * h, dn = vec.sn * h;
  const all = [];
  for (const [e, n] of ring) {
    all.push([e, n], [e + de, n + dn]);
  }
  return { poly: convexHull2D(all), alpha: vec.alpha, de, dn };
}

export function drawSunShadows(ctx, { buildings, sunAltDeg, sunAzDeg, P, W, H }) {
  if (!buildings || !buildings.length) return 0;
  const vec = solarShadowVector(sunAltDeg, sunAzDeg);
  if (vec.alpha <= 0.005) return 0;
  ctx.save();
  ctx.fillStyle = `rgba(14, 24, 42, ${vec.alpha.toFixed(3)})`;
  let count = 0;
  for (const b of buildings) {
    const h = Math.max(0, b.top - b.base);
    if (h < 2.5) continue;
    const [sx, sy] = P(b.ring[0][0], b.ring[0][1], b.base);
    if (sx < -120 || sy < -120 || sx > W + 120 || sy > H + 120) continue;
    const sh = projectBuildingShadow(b.ring, b.base, b.top, sunAltDeg, sunAzDeg);
    if (!sh || sh.poly.length < 3) continue;
    ctx.beginPath();
    sh.poly.forEach(([e, n], idx) => {
      const [x, y] = P(e, n, b.base);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fill();
    count++;
  }
  ctx.restore();
  return count;
}

function hash01(i) {
  let z = (i | 0) + 0x9e3779b9;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
}

// Draw the draggable circular Brass Time-Slice Loupe using ctx.clip().
export function drawBrassLoupe(ctx, { x, y, r = 108, mode = 'winter', t = 0, buildings = null, eraYears = null, P = null, reduced = false }) {
  const sec = reduced ? 0 : t / 1000;
  ctx.save();

  // Outer drop shadow beneath the brass lens
  ctx.shadowColor = 'rgba(10, 16, 24, 0.42)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  ctx.beginPath();
  ctx.arc(x, y, r + 8, 0, 6.283);
  ctx.fillStyle = 'rgba(20, 24, 30, 0.01)';
  ctx.fill();
  ctx.shadowColor = 'transparent';

  // ---------- 1. Clipped Time-Slice Interior ----------
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 6.283);
  ctx.clip();

  if (mode === 'winter') {
    // Crisp frosted winter snow cover veil inside the lens
    ctx.fillStyle = 'rgba(224, 239, 252, 0.42)';
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    const frost = ctx.createRadialGradient(x, y, r * 0.45, x, y, r);
    frost.addColorStop(0, 'rgba(244, 250, 255, 0.06)');
    frost.addColorStop(1, 'rgba(186, 214, 238, 0.36)');
    ctx.fillStyle = frost;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    // Drifting snow flakes inside the brass lens
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    for (let i = 0; i < 34; i++) {
      const fx = x - r + ((hash01(i * 11 + 3) * r * 2 + sec * (18 + hash01(i * 7) * 24)) % (r * 2));
      const fy = y - r + ((hash01(i * 17 + 9) * r * 2 + sec * (28 + hash01(i * 13) * 32)) % (r * 2));
      const sz = 1.2 + hash01(i * 23) * 1.9;
      ctx.beginPath(); ctx.arc(fx, fy, sz, 0, 6.283); ctx.fill();
    }
  } else if (mode === 'night') {
    // Deep indigo midnight veil inside the lens
    ctx.fillStyle = 'rgba(14, 24, 52, 0.62)';
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    // Warm amber lit windows & street lamps inside the lens from real buildings
    ctx.globalCompositeOperation = 'lighter';
    if (buildings && P) {
      let lit = 0;
      for (let i = 0; i < buildings.length && lit < 160; i++) {
        const b = buildings[i];
        const [bx, by] = P(b.ring[0][0], b.ring[0][1], (b.base + b.top) * 0.5);
        if ((bx - x) ** 2 + (by - y) ** 2 > (r + 18) ** 2) continue;
        const glow = 0.55 + 0.45 * hash01(i * 29 + 5);
        const rad = 5 + hash01(i * 31) * 7;
        const g = ctx.createRadialGradient(bx, by, 0, bx, by, rad);
        g.addColorStop(0, `rgba(255, 224, 132, ${(0.88 * glow).toFixed(3)})`);
        g.addColorStop(0.5, `rgba(255, 168, 68, ${(0.34 * glow).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 140, 40, 0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(bx, by, rad, 0, 6.283); ctx.fill();
        lit++;
      }
    } else {
      for (let i = 0; i < 24; i++) {
        const lx = x + (hash01(i * 19) - 0.5) * r * 1.65;
        const ly = y + (hash01(i * 23) - 0.5) * r * 1.65;
        const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, 9);
        g.addColorStop(0, 'rgba(255, 224, 138, 0.85)');
        g.addColorStop(1, 'rgba(255, 150, 48, 0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(lx, ly, 9, 0, 6.283); ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  } else {
    // 1895 Sepia Archival Time-Slice
    ctx.fillStyle = 'rgba(138, 98, 52, 0.28)';
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    if (buildings && eraYears && P) {
      for (let i = 0; i < buildings.length; i++) {
        const b = buildings[i];
        const [bx, by] = P(b.ring[0][0], b.ring[0][1], b.top);
        if ((bx - x) ** 2 + (by - y) ** 2 > (r + 36) ** 2) continue;
        ctx.beginPath();
        b.ring.forEach(([e, n], idx) => {
          const [px, py] = P(e, n, b.top);
          if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.closePath();
        if (eraYears[i] <= 1895) {
          ctx.fillStyle = 'rgba(184, 76, 44, 0.45)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(64, 34, 18, 0.72)';
          ctx.lineWidth = 1.1;
          ctx.stroke();
        } else {
          ctx.fillStyle = 'rgba(242, 232, 208, 0.65)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(116, 86, 56, 0.5)';
          ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
  }

  // Subtle curved magnifying glass specular glint across top-left arc
  const spec = ctx.createLinearGradient(x - r, y - r, x + r * 0.6, y + r * 0.4);
  spec.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
  spec.addColorStop(0.28, 'rgba(255, 255, 255, 0.05)');
  spec.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = spec;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();

  // ---------- 2. Ornate Brass Handle (bottom-right collar) ----------
  const hAng = Math.PI * 0.25;
  const hx0 = x + Math.cos(hAng) * (r + 5);
  const hy0 = y + Math.sin(hAng) * (r + 5);
  const hx1 = x + Math.cos(hAng) * (r + 42);
  const hy1 = y + Math.sin(hAng) * (r + 42);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#3d2814';
  ctx.lineWidth = 13;
  ctx.beginPath(); ctx.moveTo(hx0, hy0); ctx.lineTo(hx1, hy1); ctx.stroke();
  ctx.strokeStyle = '#c89a46';
  ctx.lineWidth = 9;
  ctx.beginPath(); ctx.moveTo(hx0, hy0); ctx.lineTo(hx1, hy1); ctx.stroke();
  ctx.strokeStyle = '#f3d88e';
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(hx0 + 2, hy0 - 2); ctx.lineTo(hx1 - 2, hy1 - 4); ctx.stroke();

  // ---------- 3. Machined Brass Bezel Ring + Rivets ----------
  const bezel = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
  bezel.addColorStop(0, '#f4dc95');
  bezel.addColorStop(0.28, '#be8c3a');
  bezel.addColorStop(0.52, '#f7e5aa');
  bezel.addColorStop(0.78, '#8d6122');
  bezel.addColorStop(1, '#d8ac55');
  ctx.strokeStyle = bezel;
  ctx.lineWidth = 9;
  ctx.beginPath(); ctx.arc(x, y, r + 4.5, 0, 6.283); ctx.stroke();

  ctx.strokeStyle = 'rgba(46, 28, 10, 0.72)';
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(x, y, r + 9, 0, 6.283); ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.stroke();

  // 4 machined brass collar rivets at compass quarters
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const rx = x + Math.cos(a) * (r + 4.5), ry = y + Math.sin(a) * (r + 4.5);
    ctx.fillStyle = '#523414';
    ctx.beginPath(); ctx.arc(rx, ry, 2.2, 0, 6.283); ctx.fill();
    ctx.fillStyle = '#fae8b2';
    ctx.beginPath(); ctx.arc(rx - 0.6, ry - 0.6, 1.0, 0, 6.283); ctx.fill();
  }

  // Mode badge engraved along top brass arc
  const label = (LOUPE_PRESETS.find(p => p.id === mode) || LOUPE_PRESETS[0]).badge;
  ctx.font = '600 10.5px "IBM Plex Mono", monospace';
  const tw = ctx.measureText(label).width;
  const bw = tw + 16, bh = 20, bx = x - bw / 2, by = y - r - 18;
  ctx.fillStyle = 'rgba(26, 20, 14, 0.88)';
  ctx.strokeStyle = '#d6a952';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, 10); else ctx.rect(bx, by, bw, bh);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#f6e7be';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, by + bh / 2 + 0.5);

  ctx.restore();
}

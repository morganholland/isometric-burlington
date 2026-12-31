// Screen-space weather: rain, snow, fog and drifting cloud shadows, drawn on one canvas.

// Deterministic subtle lightning flash envelope (0..0.32) for storm mode, strictly 0 under reduced motion.
export function stormFlashLevel(tSec, reduced = false) {
  if (reduced || !Number.isFinite(tSec)) return 0;
  const period = 9.5;
  const cycle = Math.floor(tSec / period);
  const into = tSec - cycle * period;
  const h = ((Math.imul((cycle + 17) | 0, 2654435761) >>> 0) / 4294967296);
  const start = 1.8 + h * 5.2;
  const d = into - start;
  if (d < 0 || d > 0.42) return 0;
  // Soft primary pulse plus a faint double-flicker echo
  const p1 = d < 0.16 ? Math.sin((d / 0.16) * Math.PI) * 0.26 : 0;
  const p2 = d > 0.20 && d < 0.40 ? Math.sin(((d - 0.20) / 0.20) * Math.PI) * 0.14 : 0;
  return Math.min(0.32, p1 + p2);
}

// Deterministic UTC-synced advancing Lake-Effect Squall Wall front (cycles smoothly every 90s).
// Splits the viewport into sunny ahead vs. dark rain/snow squall behind the moving front line.
export function squallFrontState(epochMs = Date.now()) {
  const periodMs = 90000;
  const phase = (((epochMs % periodMs) + periodMs) % periodMs) / periodMs; // 0..1
  // Front sweeps cleanly from west (0.08) across Burlington to east (0.92), then resets smoothly
  const progress = 0.08 + phase * 0.84;
  const lightning = stormFlashLevel(epochMs / 1000, false);
  return {
    phase: +phase.toFixed(4),
    progress: +progress.toFixed(4),
    tilt: 0.24,
    lightning,
  };
}

export class WeatherFX {
  constructor(canvas, loop = null) {
    this.c = canvas; this.ctx = canvas.getContext('2d'); this.loop = loop;
    this.kind = 'clear'; this.heavy = false; this.wind = { x: 0.4, y: 0 }; this.parts = []; this.clouds = []; this.fogBanks = [];
    this.aurora = 0; this.eclipse = 0; this.squall = false; this.squallSnow = false; this.squallDrops = [];
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.last = performance.now();
    this.needsClear = false;
    this.resize(); addEventListener('resize', () => this.resize());
    if (loop) loop.add('fx', this);
    else requestAnimationFrame(t => this._solo(t));
  }
  _solo(t) {
    if (this.isActive()) this.frame(t);
    else if (this.needsClear) this.clearIdle();
    requestAnimationFrame(tt => this._solo(tt));
  }
  isActive() {
    if (this.aurora > 0.02 || this.eclipse > 0.02 || this.squall) return true;
    return this.kind !== 'clear' && (this.clouds.length > 0 || this.parts.length > 0 || this.kind === 'fog');
  }
  clearIdle() {
    this.ctx.clearRect(0, 0, this.w, this.h);
    this.needsClear = false;
  }
  resize() {
    const d = Math.min(devicePixelRatio || 1, 2);
    this.w = innerWidth; this.h = innerHeight;
    this.c.width = this.w * d; this.c.height = this.h * d; this.ctx.setTransform(d, 0, 0, d, 0, 0);
    this.reseed();
  }
  setAlchemy({ aurora = 0, eclipse = 0, squall = false, squallSnow = false } = {}) {
    const changed = this.squall !== !!squall;
    this.aurora = Math.max(0, Math.min(1, Number(aurora) || 0));
    this.eclipse = Math.max(0, Math.min(1, Number(eclipse) || 0));
    this.squall = !!squall;
    this.squallSnow = !!squallSnow;
    if (changed) this.reseedSquall();
    if (this.isActive()) this.loop?.wake();
    else if (this.needsClear) this.clearIdle();
  }
  reseedSquall() {
    if (!this.squall) { this.squallDrops = []; return; }
    const count = Math.round((this.w * this.h / 1e4) * (this.reduced ? 1.2 : 3.2));
    this.squallDrops = Array.from({ length: Math.min(420, count) }, () => this.spawn(true));
  }
  set(kind, heavy, windMph = 5, windFromDeg = 270, screenRotDeg = 0) {
    // wind blows FROM windFromDeg; screen rotation turns compass into screen space
    const to = (windFromDeg + 180 - screenRotDeg) * Math.PI / 180;
    const s = Math.min(1.5, 0.15 + windMph / 15);
    this.wind = { x: Math.sin(to) * s, y: -Math.cos(to) * s * 0.5 };
    // Lake-effect snow squall intensifies when wind blows onshore off Lake Champlain (190..340 deg)
    const normDeg = ((windFromDeg % 360) + 360) % 360;
    this.lakeEffect = kind === 'snow' && normDeg >= 190 && normDeg <= 345 && windMph >= 6;
    const changed = kind !== this.kind || heavy !== this.heavy;
    this.kind = kind; this.heavy = heavy;
    if (changed) this.reseed();
    if (this.isActive()) this.loop?.wake();
    else if (this.needsClear) this.clearIdle();
  }
  reseed() {
    const area = this.w * this.h / 1e4;
    const n = this.kind === 'rain' || this.kind === 'storm' ? area * (this.heavy ? 5 : 2.6)
      : this.kind === 'snow' ? area * (this.heavy ? 3.5 : 1.9) : 0;
    this.parts = Array.from({ length: Math.round(this.reduced ? n * 0.3 : n) }, () => this.spawn(true));
    const nc = { cloudy: 9, partly: 5, rain: 8, storm: 10, snow: 8, fog: 4 }[this.kind] || 0;
    this.clouds = Array.from({ length: nc }, () => ({ x: Math.random() * this.w * 1.4 - this.w * 0.2, y: Math.random() * this.h, r: 160 + Math.random() * 320 }));
    this.fogBanks = this.kind === 'fog'
      ? Array.from({ length: 7 }, (_, i) => ({
        x: (i / 7) * this.w * 1.3 - this.w * 0.15,
        y: this.h * (0.28 + (i % 4) * 0.18 + Math.random() * 0.08),
        rx: Math.max(200, this.w * (0.24 + Math.random() * 0.18)),
        ry: Math.max(55, this.h * (0.08 + Math.random() * 0.07)),
        speed: 9 + Math.random() * 11,
        alpha: 0.18 + Math.random() * 0.14,
        ph: Math.random() * 6.283,
      }))
      : [];
    this.squalls = this.kind === 'snow'
      ? Array.from({ length: 6 }, (_, i) => ({ x: Math.random() * this.w, y: (i + 0.5) * (this.h / 6), len: 180 + Math.random() * 240, ph: Math.random() * 6.28 }))
      : [];
    this.reseedSquall();
  }
  spawn(anywhere) {
    return { x: Math.random() * this.w, y: anywhere ? Math.random() * this.h : -10, z: 0.4 + Math.random() * 0.6, p: Math.random() * 6.28 };
  }
  drawAurora(ctx, w, h, t) {
    const sec = this.reduced ? 0 : t / 1000;
    const strength = this.aurora;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    if ('filter' in ctx) ctx.filter = 'blur(14px)';
    const bands = [
      { yFrac: 0.04, hFrac: 0.24, amp: 24, freq: 1.8, speed: 0.28, top: [148, 84, 255], mid: [48, 232, 164], alpha: 0.34 },
      { yFrac: 0.11, hFrac: 0.22, amp: 30, freq: 2.3, speed: -0.22, top: [120, 74, 236], mid: [44, 214, 182], alpha: 0.26 },
      { yFrac: 0.18, hFrac: 0.19, amp: 20, freq: 3.1, speed: 0.19, top: [88, 198, 240], mid: [62, 238, 152], alpha: 0.20 },
    ];
    const steps = 28;
    for (let b = 0; b < bands.length; b++) {
      const cfg = bands[b];
      const topPts = [];
      const botPts = [];
      const baseY = h * cfg.yFrac;
      const curH = h * cfg.hFrac;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const x = -20 + u * (w + 40);
        const wave = Math.sin(u * Math.PI * cfg.freq + sec * cfg.speed + b * 1.7) * cfg.amp
          + Math.sin(u * Math.PI * (cfg.freq * 2.1) - sec * cfg.speed * 0.7 + b) * (cfg.amp * 0.35);
        const heightMod = 0.78 + 0.32 * Math.sin(u * Math.PI * 3.2 + sec * 0.35 + b * 2.2);
        topPts.push([x, baseY + wave]);
        botPts.push([x, baseY + wave + curH * heightMod]);
      }
      ctx.beginPath();
      ctx.moveTo(topPts[0][0], topPts[0][1]);
      for (let i = 1; i < topPts.length; i++) {
        const xc = (topPts[i - 1][0] + topPts[i][0]) * 0.5;
        const yc = (topPts[i - 1][1] + topPts[i][1]) * 0.5;
        ctx.quadraticCurveTo(topPts[i - 1][0], topPts[i - 1][1], xc, yc);
      }
      ctx.lineTo(topPts[steps][0], topPts[steps][1]);
      for (let i = steps; i >= 0; i--) {
        if (i === steps) ctx.lineTo(botPts[i][0], botPts[i][1]);
        else {
          const xc = (botPts[i + 1][0] + botPts[i][0]) * 0.5;
          const yc = (botPts[i + 1][1] + botPts[i][1]) * 0.5;
          ctx.quadraticCurveTo(botPts[i + 1][0], botPts[i + 1][1], xc, yc);
        }
      }
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, baseY - cfg.amp, 0, baseY + curH + cfg.amp);
      const a = strength * cfg.alpha;
      grad.addColorStop(0, `rgba(${cfg.top[0]},${cfg.top[1]},${cfg.top[2]},0)`);
      grad.addColorStop(0.22, `rgba(${cfg.top[0]},${cfg.top[1]},${cfg.top[2]},${(a * 0.65).toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(${cfg.mid[0]},${cfg.mid[1]},${cfg.mid[2]},${a.toFixed(3)})`);
      grad.addColorStop(0.85, `rgba(${cfg.mid[0]},${cfg.mid[1]},${cfg.mid[2]},${(a * 0.35).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${cfg.mid[0]},${cfg.mid[1]},${cfg.mid[2]},0)`);
      ctx.fillStyle = grad;
      ctx.fill();
    }
    ctx.restore();
  }
  drawEclipse(ctx, w, h, t) {
    const sec = this.reduced ? 0 : t / 1000;
    const e = this.eclipse;
    ctx.save();
    // 360-degree twilight horizon ring around the entire viewport edge
    const rx = w * 0.5, ry = h * 0.5, R = Math.hypot(rx, ry);
    const ring = ctx.createRadialGradient(rx, ry, R * 0.36, rx, ry, R * 1.04);
    ring.addColorStop(0, 'rgba(18, 24, 54, 0)');
    ring.addColorStop(0.66, `rgba(190, 92, 58, ${(0.20 * e).toFixed(3)})`);
    ring.addColorStop(0.88, `rgba(255, 146, 78, ${(0.42 * e).toFixed(3)})`);
    ring.addColorStop(1, `rgba(255, 184, 114, ${(0.52 * e).toFixed(3)})`);
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = ring;
    ctx.fillRect(0, 0, w, h);

    // Subtle solar corona halo in the upper sky (clear of brand and search bar)
    const cx = w * 0.5, cy = Math.min(h * 0.16, 128);
    const pulse = 1 + 0.04 * Math.sin(sec * 1.8);
    const cr = 22 * pulse;
    const halo = ctx.createRadialGradient(cx, cy, cr * 0.55, cx, cy, cr * 4.4);
    halo.addColorStop(0, `rgba(255, 250, 236, ${(0.88 * e).toFixed(3)})`);
    halo.addColorStop(0.22, `rgba(218, 234, 255, ${(0.46 * e).toFixed(3)})`);
    halo.addColorStop(0.55, `rgba(130, 168, 230, ${(0.16 * e).toFixed(3)})`);
    halo.addColorStop(1, 'rgba(80, 110, 180, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(cx, cy, cr * 4.4, 0, 6.283); ctx.fill();

    // Diamond-ring shimmer and dark lunar disc
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `rgba(10, 14, 28, ${(0.94 * e).toFixed(3)})`;
    ctx.beginPath(); ctx.arc(cx, cy, cr * 0.68, 0, 6.283); ctx.fill();
    ctx.strokeStyle = `rgba(255, 246, 224, ${(0.85 * e).toFixed(3)})`;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Subtle diamond-ring glint on upper-left limb
    const gx = cx - cr * 0.48, gy = cy - cr * 0.48;
    const dg = ctx.createRadialGradient(gx, gy, 0, gx, gy, cr * 0.7);
    dg.addColorStop(0, `rgba(255, 255, 255, ${(0.95 * e).toFixed(3)})`);
    dg.addColorStop(1, 'rgba(255, 240, 200, 0)');
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = dg;
    ctx.beginPath(); ctx.arc(gx, gy, cr * 0.7, 0, 6.283); ctx.fill();
    ctx.restore();
  }
  drawSquallWall(ctx, w, h, dt) {
    const sq = squallFrontState(Date.now());
    const frontX = sq.progress * w;
    const tiltPx = h * sq.tilt;
    const xTop = frontX + tiltPx * 0.5;
    const xBot = frontX - tiltPx * 0.5;

    // 1. Warm crisp sunlight ahead of the advancing squall front
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(xTop, 0); ctx.lineTo(w, 0); ctx.lineTo(w, h); ctx.lineTo(xBot, h);
    ctx.closePath();
    ctx.clip();
    const sunGrad = ctx.createLinearGradient(frontX, 0, w, 0);
    sunGrad.addColorStop(0, 'rgba(255, 224, 156, 0.14)');
    sunGrad.addColorStop(0.35, 'rgba(255, 232, 178, 0.06)');
    sunGrad.addColorStop(1, 'rgba(255, 232, 178, 0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // 2. Dark squall bank + slanting precipitation + distant lightning behind the front
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(xTop, 0); ctx.lineTo(xBot, h); ctx.lineTo(0, h);
    ctx.closePath();
    ctx.clip();

    const stormGrad = ctx.createLinearGradient(0, 0, frontX + 40, 0);
    stormGrad.addColorStop(0, 'rgba(18, 28, 44, 0.44)');
    stormGrad.addColorStop(0.75, 'rgba(24, 38, 58, 0.34)');
    stormGrad.addColorStop(1, 'rgba(38, 56, 78, 0.18)');
    ctx.fillStyle = stormGrad;
    ctx.fillRect(0, 0, w, h);

    if (!this.reduced && sq.lightning > 0.01) {
      const lg = ctx.createRadialGradient(frontX * 0.45, h * 0.25, 0, frontX * 0.45, h * 0.25, Math.max(w, h) * 0.65);
      lg.addColorStop(0, `rgba(220, 236, 255, ${(sq.lightning * 0.95).toFixed(3)})`);
      lg.addColorStop(1, 'rgba(180, 206, 242, 0)');
      ctx.fillStyle = lg;
      ctx.fillRect(0, 0, w, h);
    }

    if (this.squallSnow) {
      ctx.fillStyle = 'rgba(245, 251, 255, 0.88)';
      for (const p of this.squallDrops) {
        if (!this.reduced) { p.x += 120 * p.z * dt; p.y += 85 * p.z * dt; }
        if (p.y > h || p.x > w) Object.assign(p, this.spawn(false), { x: Math.random() * frontX });
        ctx.beginPath(); ctx.arc(p.x, p.y, 1.1 + p.z * 1.6, 0, 6.283); ctx.fill();
      }
    } else {
      ctx.strokeStyle = 'rgba(196, 222, 246, 0.62)';
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      for (const p of this.squallDrops) {
        const vx = 180, vy = 680 * p.z;
        if (!this.reduced) { p.x += vx * dt; p.y += vy * dt; }
        if (p.y > h || p.x > w + 20) Object.assign(p, this.spawn(false), { x: Math.random() * Math.max(80, frontX) });
        ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - vx * 0.022, p.y - vy * 0.022);
      }
      ctx.stroke();
    }
    ctx.restore();

    // 3. Soft turbulent shelf-cloud edge along the moving squall line
    ctx.save();
    const shelf = ctx.createLinearGradient(frontX - 38, 0, frontX + 26, 0);
    shelf.addColorStop(0, 'rgba(28, 42, 62, 0)');
    shelf.addColorStop(0.55, 'rgba(220, 234, 248, 0.28)');
    shelf.addColorStop(1, 'rgba(255, 242, 210, 0)');
    ctx.strokeStyle = shelf;
    ctx.lineWidth = 44;
    ctx.beginPath();
    ctx.moveTo(xTop, -20); ctx.lineTo(xBot, h + 20);
    ctx.stroke();
    ctx.restore();
  }
  frame(t) {
    this.needsClear = true;
    const dt = Math.min(0.05, (t - this.last) / 1000); this.last = t;
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    if (this.aurora > 0.02) this.drawAurora(ctx, w, h, t);
    if (this.eclipse > 0.02) this.drawEclipse(ctx, w, h, t);
    if (this.squall) this.drawSquallWall(ctx, w, h, dt);
    // cloud shadows drift with the wind
    if (this.clouds.length) {
      const dark = { cloudy: 0.10, rain: 0.12, storm: 0.16, snow: 0.08, partly: 0.08, fog: 0.04 }[this.kind] || 0;
      for (const c of this.clouds) {
        if (!this.reduced) { c.x += this.wind.x * 14 * dt; c.y += this.wind.y * 14 * dt; }
        if (c.x - c.r > w) c.x = -c.r; if (c.x + c.r < 0) c.x = w + c.r;
        if (c.y - c.r > h) c.y = -c.r; if (c.y + c.r < 0) c.y = h + c.r;
        const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.r);
        g.addColorStop(0, `rgba(20,28,40,${dark})`); g.addColorStop(1, 'rgba(20,28,40,0)');
        ctx.fillStyle = g; ctx.fillRect(c.x - c.r, c.y - c.r, c.r * 2, c.r * 2);
      }
    }
    if (this.kind === 'fog') {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(214,222,228,0.44)'); g.addColorStop(1, 'rgba(214,222,228,0.22)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      // Drifting translucent lake-hugging fog banks (held still under prefers-reduced-motion)
      const dirX = Math.abs(this.wind.x) > 0.12 ? this.wind.x : 0.45;
      for (const fb of this.fogBanks) {
        if (!this.reduced) {
          fb.x += dirX * fb.speed * dt;
          fb.y += this.wind.y * fb.speed * 0.25 * dt;
          if (fb.x - fb.rx > w) fb.x = -fb.rx;
          if (fb.x + fb.rx < 0) fb.x = w + fb.rx;
          if (fb.y - fb.ry > h) fb.y = h * 0.25;
          if (fb.y + fb.ry < 0) fb.y = h * 0.85;
        }
        const breath = this.reduced ? 1 : 0.88 + 0.12 * Math.sin(t / 2800 + fb.ph);
        ctx.save();
        ctx.translate(fb.x, fb.y);
        ctx.scale(1, fb.ry / fb.rx);
        const fg = ctx.createRadialGradient(0, 0, 0, 0, 0, fb.rx);
        fg.addColorStop(0, `rgba(228,236,242,${(fb.alpha * breath).toFixed(3)})`);
        fg.addColorStop(0.55, `rgba(216,226,234,${(fb.alpha * 0.55 * breath).toFixed(3)})`);
        fg.addColorStop(1, 'rgba(216,226,234,0)');
        ctx.fillStyle = fg;
        ctx.beginPath(); ctx.arc(0, 0, fb.rx, 0, 6.283); ctx.fill();
        ctx.restore();
      }
    }
    if (this.kind === 'rain' || this.kind === 'storm') {
      if (this.kind === 'storm') {
        const flash = stormFlashLevel(t / 1000, this.reduced);
        if (flash > 0.005) {
          const lg = ctx.createRadialGradient(w * 0.35, h * 0.2, 0, w * 0.35, h * 0.2, Math.max(w, h) * 0.9);
          lg.addColorStop(0, `rgba(228,238,255,${flash.toFixed(3)})`);
          lg.addColorStop(1, `rgba(180,206,242,${(flash * 0.35).toFixed(3)})`);
          ctx.fillStyle = lg;
          ctx.fillRect(0, 0, w, h);
        }
      }
      ctx.strokeStyle = 'rgba(190,210,230,0.55)'; ctx.lineWidth = 1;
      ctx.beginPath();
      for (const p of this.parts) {
        const vx = this.wind.x * 120, vy = 700 * p.z;
        if (!this.reduced) { p.x += vx * dt; p.y += vy * dt; }
        if (p.y > h || p.x < -20 || p.x > w + 20) Object.assign(p, this.spawn(false), { x: Math.random() * w });
        ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - vx * 0.02, p.y - vy * 0.02);
      }
      ctx.stroke();
    } else if (this.kind === 'snow') {
      const gust = this.lakeEffect ? 1 + 0.35 * Math.sin(t / 1900) : 1;
      // Subtle feathered lake-effect blowing snow mist veils
      if (this.lakeEffect && this.squalls?.length && !this.reduced) {
        ctx.save();
        for (const sq of this.squalls) {
          sq.x += this.wind.x * 85 * gust * dt;
          sq.y += (14 + this.wind.y * 40) * dt;
          if (sq.x > w + sq.len) sq.x = -sq.len;
          if (sq.x < -sq.len) sq.x = w + sq.len;
          if (sq.y > h + 80) sq.y = -80;
          const a = 0.045 + 0.03 * Math.sin(t / 1400 + sq.ph);
          const ang = Math.atan2(18 + this.wind.y * 25, this.wind.x * 95 || 1);
          ctx.save();
          ctx.translate(sq.x, sq.y);
          ctx.rotate(ang);
          ctx.scale(1, 0.24);
          const r = sq.len * 0.75;
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
          g.addColorStop(0, `rgba(242,249,255,${a.toFixed(3)})`);
          g.addColorStop(1, 'rgba(242,249,255,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.283); ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      for (const p of this.parts) {
        p.p += dt * (this.lakeEffect ? 2.1 : 1.5);
        if (!this.reduced) {
          p.x += (this.wind.x * (this.lakeEffect ? 65 * gust : 40) + Math.sin(p.p) * 14) * dt;
          p.y += (this.lakeEffect ? 52 : 45) * p.z * dt;
        }
        if (p.y > h) Object.assign(p, this.spawn(false));
        if (p.x > w) p.x -= w; if (p.x < 0) p.x += w;
        ctx.beginPath(); ctx.arc(p.x, p.y, 1 + p.z * 1.6, 0, 6.283); ctx.fill();
      }
    }
  }
}

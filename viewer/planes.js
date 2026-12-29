// Live aircraft over the map (adsb.lol, or adsb.fi as a fallback, via /api/flights), drawn at their
// altitude with a shadow on the ground, type-aware silhouettes (airliner, prop, helicopter, VT ANG
// fighter), subtle flight trails, and smooth dead reckoning compensating for CDN cache age.
import { llaToEnu, enuToPx, compassBearing } from './geo.js';

const FT = 0.3048, KT = 0.514444;
const GEOID = -29.3;            // sea level -> ellipsoid height here
const SHADOW_U = 45;            // typical ground height (m, ENU up) for the shadow

// Classify ICAO aircraft type code into silhouette family
export function aircraftKind(type) {
  const t = String(type || '').toUpperCase();
  if (/^(F35|F16|F15|F18|F22|T38|A10|E3TF)/.test(t)) return 'fighter';
  if (/^(R22|R44|R66|B06|B206|B407|B412|B429|EC\d|AS3\d|AS5\d|H\d{2}|UH60|S76|S92|AW1\d|MD5\d)/.test(t)) return 'heli';
  if (/^(C1\d{2}|C2\d{2}|PA\d{2}|SR2\d|DA\d{2}|BE\d{2}|M20|RV\d|P28|PC12|TBM\d|C208|B350|BE20|DHC|C402|C414)/.test(t)) return 'prop';
  return 'jet';
}

// where an aircraft is `dt` seconds after its report, by dead reckoning
export function extrapolate(a, dt) {
  const t = Math.max(0, Math.min(dt, 60));           // never guess more than a minute ahead
  const d = a.ground && a.gs < 3 ? 0 : (a.gs || 0) * KT * t;
  const tr = (a.track ?? 0) * Math.PI / 180;
  const dn = d * Math.cos(tr), de = d * Math.sin(tr);
  const lat = a.lat + dn / 111132;
  const lon = a.lon + de / (111320 * Math.cos(a.lat * Math.PI / 180));
  const altFt = a.ground ? 0 : Math.max(0, (a.altFt ?? 0) + (a.vr || 0) * t / 60);
  return { lat, lon, altFt };
}

export class PlaneLayer {
  constructor(canvas, map, toLL, getAngle, loop = null) {
    Object.assign(this, { c: canvas, ctx: canvas.getContext('2d'), map, toLL, getAngle, loop });
    this.on = true; this.night = 0; this.list = []; this.fetchedAt = 0; this.cdnAge = 0;
    this.drawn = []; this.zooming = false; this.failures = 0; this.needsClear = false;
    this.trails = new Map();
    this.followId = null;
    this.resize(); addEventListener('resize', () => this.resize());
    map.on('zoomstart', () => { this.zooming = true; this.clearIdle(); });
    map.on('zoomend', () => { this.zooming = false; this.loop?.wake(); });
    map.on('move', () => this.loop?.wake());
    document.addEventListener('visibilitychange', () => this.wake()); for (const e of ['online', 'pageshow']) addEventListener(e, () => this.wake());
    if (loop) loop.add('planes', this);
    else {
      const step = t => { requestAnimationFrame(step); if (this.isActive()) this.frame(t); else if (this.needsClear) this.clearIdle(); };
      requestAnimationFrame(step);
    }
  }
  isActive() {
    return this.on && this.list.length > 0 && this.map._loaded && !this.zooming;
  }
  clearIdle() {
    this.ctx.clearRect(0, 0, innerWidth, innerHeight);
    this.drawn = [];
    this.needsClear = false;
  }
  resize() {
    const d = Math.min(devicePixelRatio || 1, 2);
    this.c.width = innerWidth * d; this.c.height = innerHeight * d; this.ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  async poll() {
    clearTimeout(this.timer); this.started = true;
    if (this.busy) return;               // an answer is on its way: it sets the next ask itself
    if (this.on && document.visibilityState !== 'hidden') {
      this.busy = true; this.polledAt = performance.now();
      try {
        // an ask that never answers must not stop the asking for good
        const r = await fetch('api/flights', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
        const j = await r.json();
        this.list = j.ac || [];
        this.fetchedAt = performance.now();
        // Compensate for Vercel CDN cache age (s-maxage=5) when server timestamp is valid
        this.cdnAge = typeof j.now === 'number' ? Math.max(0, Math.min(20, (Date.now() - j.now) / 1000)) : 0;
        this.failures = 0;
        this._recordTrails();
        this.loop?.wake();
      } catch { this.failures++; }
      this.busy = false;
    }
    // back off when the service is unreachable
    this.timer = setTimeout(() => this.poll(), Math.min(120000, 10000 * 2 ** Math.min(this.failures, 4)));
  }
  _recordTrails() {
    const active = new Set();
    for (const a of this.list) {
      active.add(a.id);
      if (a.ground) continue;
      let pts = this.trails.get(a.id);
      if (!pts) this.trails.set(a.id, pts = []);
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(last[0] - a.lat, last[1] - a.lon) > 0.0004) {
        pts.push([a.lat, a.lon, a.altFt ?? 0]);
        if (pts.length > 14) pts.shift();
      }
    }
    for (const id of this.trails.keys()) if (!active.has(id)) this.trails.delete(id);
  }
  // back in view or back online: ask now, not at the next tick (up to 10 s away, or two minutes after
  // failures). Not before the first ask, which waits its turn behind the map, and never more often than
  // the usual ten seconds.
  wake() {
    if (!this.started || document.visibilityState === 'hidden' || performance.now() - (this.polledAt ?? -Infinity) < 10000) return;
    this.failures = 0; this.poll();
  }
  screen(lat, lon, u) {
    const [e, n] = llaToEnu(lat, lon, 0);
    const [x, y] = enuToPx(this.getAngle(), e, n, u);
    return this.map.latLngToContainerPoint(this.toLL(x, y));
  }
  // Current dead-reckoned world position for an aircraft id (for Ride-Along camera following)
  followPoint(id) {
    const a = this.list.find(x => x.id === id);
    if (!a) return null;
    const since = (performance.now() - this.fetchedAt) / 1000 + this.cdnAge;
    const p = extrapolate(a, since + (a.age || 0));
    const u = Math.max(p.altFt * FT + GEOID, SHADOW_U);
    const [e, n] = llaToEnu(p.lat, p.lon, 0);
    return { e, n, u, a, altFt: p.altFt };
  }
  frame(t = performance.now()) {
    this.needsClear = true;
    const { ctx } = this;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    this.drawn = [];
    if (!this.on || !this.list.length || !this.map._loaded || this.zooming) return;
    const since = (performance.now() - this.fetchedAt) / 1000 + this.cdnAge;
    const size = Math.max(14, Math.min(40, 36 * 2 ** this.map.getZoom()));
    for (const a of this.list) {
      const p = extrapolate(a, since + (a.age || 0));
      const u = p.altFt * FT + GEOID;
      const airU = Math.max(u, SHADOW_U);
      const air = this.screen(p.lat, p.lon, airU);
      const gnd = this.screen(p.lat, p.lon, SHADOW_U);
      const tr = (a.track ?? 0) * Math.PI / 180;
      const ahead = this.screen(p.lat + Math.cos(tr) * 0.001, p.lon + Math.sin(tr) * 0.0014, airU);
      const rot = Math.atan2(ahead.y - air.y, ahead.x - air.x) + Math.PI / 2;     // nose up = 0
      const onScreen = q => q.x > -60 && q.y > -60 && q.x < innerWidth + 60 && q.y < innerHeight + 60;
      if (!onScreen(air) && !onScreen(gnd)) continue;

      const followed = this.followId === a.id;
      // Subtle fading contrail/track behind airborne aircraft
      if (!a.ground && onScreen(air)) {
        const trail = this.trails.get(a.id) || [];
        const altHue = Math.max(195, Math.min(265, 200 + (p.altFt / 30000) * 60));
        if (trail.length >= 1) {
          ctx.save();
          ctx.lineCap = 'round';
          for (let i = 0; i < trail.length; i++) {
            const p0 = this.screen(trail[i][0], trail[i][1], Math.max(trail[i][2] * FT + GEOID, SHADOW_U));
            const p1 = i + 1 < trail.length
              ? this.screen(trail[i + 1][0], trail[i + 1][1], Math.max(trail[i + 1][2] * FT + GEOID, SHADOW_U))
              : air;
            const frac = (i + 1) / (trail.length + 1);
            ctx.strokeStyle = followed
              ? `rgba(255,216,120,${(frac * 0.78).toFixed(2)})`
              : `hsla(${altHue},80%,${this.night > 0.5 ? 78 : 96}%,${(frac * 0.42).toFixed(2)})`;
            ctx.lineWidth = followed ? 2.6 : 1.5;
            ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
          }
          ctx.restore();
        }
      }

      const kind = aircraftKind(a.type);
      if (onScreen(gnd)) this.silhouette(gnd.x, gnd.y, rot, size * 0.9, 'rgba(10,20,30,0.28)', null, kind, t);
      if (!a.ground && onScreen(air) && onScreen(gnd)) {
        ctx.strokeStyle = followed ? 'rgba(255,216,120,0.65)' : 'rgba(255,255,255,0.35)';
        ctx.setLineDash([3, 4]); ctx.lineWidth = followed ? 1.5 : 1;
        ctx.beginPath(); ctx.moveTo(gnd.x, gnd.y); ctx.lineTo(air.x, air.y); ctx.stroke(); ctx.setLineDash([]);
      }
      if (onScreen(air)) {
        if (followed) {
          ctx.strokeStyle = 'rgba(255,216,120,0.9)'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(air.x, air.y, size * 0.72, 0, 6.283); ctx.stroke();
        }
        const fill = kind === 'fighter' ? (this.night > 0.5 ? '#c6d1dc' : '#7b8b9c') : (this.night > 0.5 ? '#f3f6fa' : '#ffffff');
        this.silhouette(air.x, air.y, rot, size, fill, 'rgba(20,32,44,0.6)', kind, t);
        if (this.night > 0.3) {                         // strobe + nav beacon
          ctx.fillStyle = `rgba(255,70,60,${0.5 + 0.5 * Math.sin(performance.now() / 180)})`;
          ctx.beginPath(); ctx.arc(air.x, air.y, 2, 0, 6.283); ctx.fill();
        }
        this.drawn.push({ x: air.x, y: air.y, r: size * 0.7, a, altFt: p.altFt });
      }
    }
  }
  silhouette(x, y, rot, s, fill, stroke, kind = 'jet', t = 0) {
    const { ctx } = this;
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s / 24, s / 24);
    ctx.beginPath();
    if (kind === 'fighter') {
      // Swept delta fighter (VT ANG F-35)
      ctx.moveTo(0, -12.5); ctx.lineTo(1.8, -5); ctx.lineTo(9.5, 2.5); ctx.lineTo(9.5, 5.5);
      ctx.lineTo(2.4, 5.5); ctx.lineTo(4.2, 10.5); ctx.lineTo(1.8, 11.5); ctx.lineTo(0, 9.5);
      ctx.lineTo(-1.8, 11.5); ctx.lineTo(-4.2, 10.5); ctx.lineTo(-2.4, 5.5); ctx.lineTo(-9.5, 5.5);
      ctx.lineTo(-9.5, 2.5); ctx.lineTo(-1.8, -5); ctx.closePath();
    } else if (kind === 'prop') {
      // Straight-wing general aviation single/twin
      ctx.moveTo(0, -10.5); ctx.quadraticCurveTo(1.5, -8.5, 1.5, -3);
      ctx.lineTo(10.5, -2.2); ctx.lineTo(10.5, 0.8); ctx.lineTo(1.4, 1.2);
      ctx.lineTo(1.0, 8.5); ctx.lineTo(4.2, 9.8); ctx.lineTo(4.2, 11.2); ctx.lineTo(0, 10.4);
      ctx.lineTo(-4.2, 11.2); ctx.lineTo(-4.2, 9.8); ctx.lineTo(-1.0, 8.5); ctx.lineTo(-1.4, 1.2);
      ctx.lineTo(-10.5, 0.8); ctx.lineTo(-10.5, -2.2); ctx.lineTo(-1.5, -3);
      ctx.quadraticCurveTo(-1.5, -8.5, 0, -10.5); ctx.closePath();
    } else if (kind === 'heli') {
      // Helicopter fuselage + tail boom
      ctx.moveTo(0, -7); ctx.quadraticCurveTo(3.2, -6, 3.0, 0);
      ctx.quadraticCurveTo(2.5, 3, 0.9, 4); ctx.lineTo(0.8, 11); ctx.lineTo(2.6, 11.5);
      ctx.lineTo(2.6, 12.6); ctx.lineTo(-0.8, 12); ctx.lineTo(-0.9, 4);
      ctx.quadraticCurveTo(-2.5, 3, -3.0, 0); ctx.quadraticCurveTo(-3.2, -6, 0, -7); ctx.closePath();
    } else {
      // Airliner, nose up, 24 units long
      ctx.moveTo(0, -12); ctx.quadraticCurveTo(1.6, -10, 1.6, -6);
      ctx.lineTo(1.6, -2); ctx.lineTo(11, 3); ctx.lineTo(11, 5); ctx.lineTo(1.6, 2.5);
      ctx.lineTo(1.4, 8); ctx.lineTo(4.5, 10.5); ctx.lineTo(4.5, 12); ctx.lineTo(0, 11);
      ctx.lineTo(-4.5, 12); ctx.lineTo(-4.5, 10.5); ctx.lineTo(-1.4, 8); ctx.lineTo(-1.6, 2.5);
      ctx.lineTo(-11, 5); ctx.lineTo(-11, 3); ctx.lineTo(-1.6, -2); ctx.lineTo(-1.6, -6);
      ctx.quadraticCurveTo(-1.6, -10, 0, -12); ctx.closePath();
    }
    ctx.fillStyle = fill; ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.2 * 24 / s; ctx.stroke(); }
    if (kind === 'heli' && stroke) {
      // Spinning main rotor
      const a = (t / 70) % Math.PI;
      ctx.strokeStyle = 'rgba(20,32,44,0.5)'; ctx.lineWidth = 1.2;
      for (const off of [0, Math.PI / 2]) {
        const dx = Math.cos(a + off) * 9.5, dy = Math.sin(a + off) * 9.5;
        ctx.beginPath(); ctx.moveTo(-dx, -1.5 - dy); ctx.lineTo(dx, -1.5 + dy); ctx.stroke();
      }
    }
    ctx.restore();
  }
  hit(x, y) {
    let best = null, bd = Infinity;
    for (const d of this.drawn) { const dd = Math.hypot(d.x - x, d.y - y); if (dd < Math.max(12, d.r) && dd < bd) { bd = dd; best = d; } }
    return best;
  }
  nearest(e = 0, n = 0, wantId = null) {
    if (!this.list.length) return null;
    const since = (performance.now() - this.fetchedAt) / 1000 + this.cdnAge;
    if (wantId) {
      const a = this.list.find(x => x.id === wantId);
      if (a) {
        const p = extrapolate(a, since + (a.age || 0));
        return { a, altFt: p.altFt };
      }
    }
    let best = null, bd = Infinity;
    for (const a of this.list) {
      const p = extrapolate(a, since + (a.age || 0));
      const [ae, an] = llaToEnu(p.lat, p.lon, 0);
      const dd = Math.hypot(ae - e, an - n);
      if (dd < bd) { bd = dd; best = { a, altFt: p.altFt }; }
    }
    return best;
  }
  describe(d) {
    const a = d.a;
    const alt = a.ground ? 'on the ground' : `${Math.round(d.altFt / 100) * 100 > 0 ? (Math.round(d.altFt / 100) * 100).toLocaleString('en-US') + ' ft' : 'low'}`;
    const long = [a.type, alt, a.gs ? `${Math.round(a.gs)} kt` : ''].filter(Boolean).join(' · ');
    const hdg = Number.isFinite(a.track) ? `hdg ${compassBearing(a.track)}` : '';
    return {
      name: a.flight || a.id.toUpperCase(),
      long,
      followSub: [long, hdg].filter(Boolean).join(' · '),
      until: 'Live position (ADS-B) · tap to follow',
      color: '#ffffff',
    };
  }
}

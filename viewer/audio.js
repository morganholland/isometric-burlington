// Opt-in procedural spatial soundscape using pure Web Audio synthesis (zero audio files).
// Strictly off by default; AudioContext is only created when the visitor explicitly toggles sound on.
// Reacts gently to viewport location (Lake Champlain, Winooski Falls, Church St), zoom, weather,
// live planes overhead, and firework bursts.
import { llaToEnu, GRID } from './geo.js';

const WATERFRONT = llaToEnu(44.4775, -73.2255, 0);
const FALLS = llaToEnu(44.48914, -73.18382, 0);
const CHURCH_ST = llaToEnu(44.4785, -73.2127, 0);

// Warm D-major pentatonic frequencies for gentle downtown acoustic folk plucks
const FOLK_SCALE = [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25, 880.0];

export function folkNoteFreq(step = 0) {
  const idx = ((Math.floor(Number(step) || 0) % FOLK_SCALE.length) + FOLK_SCALE.length) % FOLK_SCALE.length;
  return FOLK_SCALE[idx];
}

// Compute stereo pan (-0.85..+0.85) of a landmark relative to camera ENU and isometric view angle.
export function panForLandmark(camE, camN, lmE, lmN, angle = 0) {
  const a = ((Math.round(Number(angle) || 0) % 4) + 4) % 4;
  // Camera looks along GRID.headings[a] (0 = N, 90 = E); screen-right is heading + 90 deg
  const rightRad = ((GRID.headings[a] + 90) * Math.PI) / 180;
  const rx = Math.sin(rightRad), ry = Math.cos(rightRad);
  const proj = (lmE - camE) * rx + (lmN - camN) * ry;
  return +Math.max(-0.85, Math.min(0.85, proj / 1400)).toFixed(3);
}

export function shouldTriggerIceChirp({ snow = 0, lakeTempC = null, dLake = 9999 } = {}) {
  const cold = snow >= 0.45 || (lakeTempC != null && Number.isFinite(lakeTempC) && lakeTempC <= 2.5);
  return cold && dLake <= 2400;
}

function makeNoiseBuffer(ctx, kind = 'pink', seconds = 3) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const out = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'brown') {
      last = (last + 0.02 * w) / 1.02;
      out[i] = last * 3.2;
    } else {
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.055;
      b6 = w * 0.115926;
    }
  }
  return buf;
}

export class Soundscape {
  constructor() {
    this.on = false;
    this.ctx = null;
    this.nodes = null;
    this.lastBurst = 0;
    this.lastIceChirp = 0;
    this.lastFolkPluck = 0;
    this.folkStep = 0;
  }
  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    const pink = makeNoiseBuffer(ctx, 'pink', 4);
    const brown = makeNoiseBuffer(ctx, 'brown', 4);

    const makeChannel = (buf, filterType, freq, q = 0.8, stereo = false) => {
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType; filter.frequency.value = freq; filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const panner = stereo && typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      if (panner) src.connect(filter).connect(gain).connect(panner).connect(master);
      else src.connect(filter).connect(gain).connect(master);
      src.start();
      return { src, filter, gain, panner };
    };

    const wind = makeChannel(pink, 'bandpass', 360, 0.9, false);
    const waves = makeChannel(brown, 'lowpass', 320, 0.7, true);
    const falls = makeChannel(pink, 'bandpass', 900, 0.55, true);
    const rain = makeChannel(pink, 'highpass', 1800, 0.6, false);
    const city = makeChannel(brown, 'bandpass', 180, 1.1, true);

    // Subtle slow wave swell LFO modulating lake waves gain
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.16;
    lfoGain.gain.value = 0.04;
    lfo.connect(lfoGain).connect(waves.gain.gain);
    lfo.start();

    this.ctx = ctx;
    this.nodes = { master, wind, waves, falls, rain, city };
  }
  toggle(force) {
    const next = force == null ? !this.on : !!force;
    if (next && !this.ctx) this.init();
    if (!this.ctx) return false;
    this.on = next;
    const t = this.ctx.currentTime;
    if (this.on) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      this.nodes.master.gain.cancelScheduledValues(t);
      this.nodes.master.gain.setTargetAtTime(0.32, t, 0.35);
    } else {
      this.nodes.master.gain.cancelScheduledValues(t);
      this.nodes.master.gain.setTargetAtTime(0, t, 0.25);
    }
    return this.on;
  }
  // Update spatial stereo mix based on camera ENU, angle, zoom, weather, lake temp, and nearby aircraft
  update({ e, n, zoom, angle = 0, weather = 'clear', windMph = 6, snow = 0, lakeTempC = null, night = 0, planesNearby = 0 }) {
    if (!this.on || !this.ctx || !this.nodes) return;
    const t = this.ctx.currentTime;
    const now = performance.now();
    const zFactor = Math.min(1, Math.max(0.25, (zoom + 5) / 5));

    const dLake = Math.hypot(e - WATERFRONT[0], n - WATERFRONT[1]);
    const dFalls = Math.hypot(e - FALLS[0], n - FALLS[1]);
    const dCity = Math.hypot(e - CHURCH_ST[0], n - CHURCH_ST[1]);

    // Lake waves soften in deep snow/ice and fade with distance from shore
    const lakeProx = Math.max(0, 1 - dLake / 2600) * (1 - snow * 0.65);
    const fallsProx = Math.max(0, 1 - dFalls / 950) * zFactor;
    const cityProx = Math.max(0, 1 - dCity / 1800) * zFactor * (1 - night * 0.55);

    const windAmt = Math.min(0.22, (0.04 + (windMph || 4) / 85) * (1.2 - zFactor * 0.4));
    const rainAmt = weather === 'storm' ? 0.24 : weather === 'rain' ? 0.16 : 0;
    const jetBump = planesNearby > 0 ? Math.min(0.12, planesNearby * 0.06) : 0;

    this.nodes.wind.gain.gain.setTargetAtTime(windAmt, t, 0.4);
    this.nodes.wind.filter.frequency.setTargetAtTime(280 + Math.min(320, (windMph || 5) * 14), t, 0.4);
    this.nodes.waves.gain.gain.setTargetAtTime(lakeProx * 0.22, t, 0.4);
    this.nodes.falls.gain.gain.setTargetAtTime(fallsProx * 0.19, t, 0.35);
    this.nodes.rain.gain.gain.setTargetAtTime(rainAmt, t, 0.45);
    this.nodes.city.gain.gain.setTargetAtTime(cityProx * 0.08 + jetBump, t, 0.4);

    // Stereo-panned landmark ambience
    const lakePan = panForLandmark(e, n, WATERFRONT[0], WATERFRONT[1], angle);
    const fallsPan = panForLandmark(e, n, FALLS[0], FALLS[1], angle);
    const cityPan = panForLandmark(e, n, CHURCH_ST[0], CHURCH_ST[1], angle);
    this.nodes.waves.panner?.pan.setTargetAtTime(lakePan, t, 0.35);
    this.nodes.falls.panner?.pan.setTargetAtTime(fallsPan, t, 0.35);
    this.nodes.city.panner?.pan.setTargetAtTime(cityPan, t, 0.35);

    // Singing winter lake ice chirps when Lake Champlain is icy/cold
    if (shouldTriggerIceChirp({ snow, lakeTempC, dLake }) && now - this.lastIceChirp > 6500) {
      this.lastIceChirp = now;
      this.playIceChirp(lakePan);
    }

    // Gentle downtown acoustic folk string plucks at close zoom near Church Street
    if (zoom >= -1.2 && dCity <= 850 && weather !== 'storm' && now - this.lastFolkPluck > 4200) {
      this.lastFolkPluck = now;
      this.playFolkPluck(cityPan);
    }
  }
  _routeToMaster(node, pan = 0) {
    if (this.ctx && typeof this.ctx.createStereoPanner === 'function') {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-0.9, Math.min(0.9, pan));
      node.connect(p).connect(this.nodes.master);
    } else {
      node.connect(this.nodes.master);
    }
  }
  // Procedural singing Lake Champlain winter ice chirp (glassy downward harmonic sweep)
  playIceChirp(pan = 0) {
    if (!this.on || !this.ctx || !this.nodes) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    const fStart = 1480 + Math.random() * 620;
    osc.frequency.setValueAtTime(fStart, t);
    osc.frequency.exponentialRampToValueAtTime(420 + Math.random() * 140, t + 0.65);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.045, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.72);
    osc.connect(g);
    this._routeToMaster(g, pan);
    osc.start(t); osc.stop(t + 0.75);
  }
  // Gentle downtown acoustic folk guitar pluck (warm lowpass-filtered triangle harmonic)
  playFolkPluck(pan = 0) {
    if (!this.on || !this.ctx || !this.nodes) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const freq = folkNoteFreq(this.folkStep++);
    const osc = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(freq * 4.5, t);
    filt.frequency.exponentialRampToValueAtTime(freq * 1.2, t + 0.9);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.055, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 1.15);
    osc.connect(filt).connect(g);
    this._routeToMaster(g, pan);
    osc.start(t); osc.stop(t + 1.2);
  }
  // Soft distant thump + sparkle when a firework bursts on screen
  playFireworkBurst() {
    if (!this.on || !this.ctx || !this.nodes) return;
    const now = performance.now();
    if (now - this.lastBurst < 220) return;
    this.lastBurst = now;
    const ctx = this.ctx, t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115 + Math.random() * 35, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + 0.24);
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    osc.connect(g).connect(this.nodes.master);
    osc.start(t); osc.stop(t + 0.3);
  }
  // Gentle acoustic water-drop plop when splashing open Lake Champlain water
  playWaterPlop() {
    if (!this.on || !this.ctx || !this.nodes) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    const f0 = 310 + Math.random() * 90;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f0 * 1.65, t + 0.085);
    g.gain.setValueAtTime(0.08, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    osc.connect(g).connect(this.nodes.master);
    osc.start(t); osc.stop(t + 0.13);
  }
  // Warm major-triad bell chime when discovering a Scavenger Hunt landmark
  playChime() {
    if (!this.on || !this.ctx || !this.nodes) return;
    const ctx = this.ctx, t = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t + i * 0.065);
      g.gain.setValueAtTime(0.001, t + i * 0.065);
      g.gain.linearRampToValueAtTime(0.09, t + i * 0.065 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.065 + 0.36);
      osc.connect(g).connect(this.nodes.master);
      osc.start(t + i * 0.065); osc.stop(t + i * 0.065 + 0.38);
    });
  }
}

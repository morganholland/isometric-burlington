// Burlington Architectural Era Heatmap & Time-Travel (1800 -> 2026).
// Uses exact parcel YearBuilt from viewer/eras.json when baked via scripts/fetch-eras.mjs,
// and falls back seamlessly to a historically grounded Burlington landmark & district era model.
import { llaToEnu } from './geo.js';

export const ERA_BANDS = [
  { id: 'pre1900', label: 'Pre-1900', max: 1899, fill: [204, 82, 58] },
  { id: 'early20', label: '1900–49', max: 1949, fill: [232, 168, 62] },
  { id: 'mid20', label: '1950–89', max: 1989, fill: [58, 166, 142] },
  { id: 'modern', label: '1990+', max: 2099, fill: [78, 142, 224] },
];

export const HISTORIC_MILESTONES = [
  { year: 1787, name: 'Ethan Allen Homestead', lat: 44.50620, lon: -73.22957, rad: 90 },
  { year: 1816, name: 'First Unitarian Church', lat: 44.48066, lon: -73.21275, rad: 45 },
  { year: 1825, name: 'UVM Old Mill', lat: 44.47775, lon: -73.19675, rad: 85 },
  { year: 1840, name: 'Follett House', lat: 44.47545, lon: -73.21790, rad: 45 },
  { year: 1865, name: 'Winooski Woolen Mills', lat: 44.48980, lon: -73.18460, rad: 110 },
  { year: 1879, name: 'Howard Opera House', lat: 44.47690, lon: -73.21270, rad: 40 },
  { year: 1916, name: 'Union Station', lat: 44.47578, lon: -73.21951, rad: 65 },
  { year: 1926, name: 'UVM Ira Allen Chapel', lat: 44.47984, lon: -73.19909, rad: 65 },
  { year: 1927, name: 'Memorial Auditorium', lat: 44.47605, lon: -73.20895, rad: 55 },
  { year: 1928, name: 'Burlington City Hall', lat: 44.47655, lon: -73.21285, rad: 50 },
  { year: 1930, name: 'The Flynn', lat: 44.47547, lon: -73.21304, rad: 45 },
  { year: 1954, name: 'Moran Generating Station', lat: 44.48275, lon: -73.22440, rad: 65 },
  { year: 1978, name: "Ben & Jerry's First Scoop Shop", lat: 44.47703, lon: -73.21410, rad: 35 },
  { year: 1981, name: 'Church Street Marketplace', lat: 44.47870, lon: -73.21267, rad: 55 },
  { year: 2003, name: 'ECHO Leahy Center', lat: 44.47656, lon: -73.22102, rad: 65 },
  { year: 2018, name: 'South End & Waterfront Revival', lat: 44.46300, lon: -73.21430, rad: 60 },
];

const MILESTONES_ENU = HISTORIC_MILESTONES.map(m => {
  const [e, n] = llaToEnu(m.lat, m.lon, 0);
  return { ...m, e, n };
});

// Historic neighborhood development centers in ENU (center year, spread years, radius m)
const DISTRICTS_ENU = [
  { name: 'Downtown & Church St', ll: [44.4776, -73.2130], year: 1892, spread: 42, rad: 520 },
  { name: 'Hill Section & UVM', ll: [44.4760, -73.2005], year: 1896, spread: 48, rad: 780 },
  { name: 'Old North End', ll: [44.4855, -73.2155], year: 1898, spread: 36, rad: 760 },
  { name: 'Winooski Mills', ll: [44.4915, -73.1860], year: 1906, spread: 45, rad: 680 },
  { name: 'Five Sisters & South End', ll: [44.4620, -73.2145], year: 1932, spread: 44, rad: 950 },
  { name: 'Waterfront Redevelopment', ll: [44.4775, -73.2212], year: 1998, spread: 24, rad: 220 },
  { name: 'New North End', ll: [44.5070, -73.2490], year: 1966, spread: 26, rad: 1600 },
  { name: 'South Burlington', ll: [44.4660, -73.1750], year: 1978, spread: 30, rad: 2400 },
].map(d => {
  const [e, n] = llaToEnu(d.ll[0], d.ll[1], 0);
  return { ...d, e, n };
});

function hash01(i) {
  let z = (i | 0) + 0x9e3779b9;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
}

export function eraColor(year, alpha = 0.54) {
  const band = ERA_BANDS.find(b => year <= b.max) || ERA_BANDS[ERA_BANDS.length - 1];
  return `rgba(${band.fill[0]},${band.fill[1]},${band.fill[2]},${alpha})`;
}

export function milestoneForYear(year) {
  let latest = HISTORIC_MILESTONES[0];
  for (const m of HISTORIC_MILESTONES) {
    if (m.year <= year) latest = m;
    else break;
  }
  return latest;
}

export function eraSourceLabel(matched, total = 0) {
  const m = Number(matched) || 0;
  const t = Number(total) || 0;
  if (m <= 0) return 'Estimated historic district model (not parcel records)';
  if (t > 0 && m < t) return 'Burlington assessor parcels + estimated model for surrounding towns';
  return 'City of Burlington assessor parcels';
}

// Compute a year array (Uint16Array) aligned 1:1 with `index.list` from buildings.json.
// When `parcelYears` (from viewer/eras.json) supplies a real assessor YearBuilt (> 1700), use it directly.
export function resolveBuildingYears(buildings, parcelYears = null) {
  const years = new Uint16Array(buildings.length);
  for (let i = 0; i < buildings.length; i++) {
    const exact = parcelYears && parcelYears[i];
    if (exact && exact > 1700 && exact <= 2030) {
      years[i] = exact;
      continue;
    }
    const b = buildings[i];
    const ring = b.ring;
    let ce = 0, cn = 0;
    for (let j = 0; j < ring.length; j++) { ce += ring[j][0]; cn += ring[j][1]; }
    ce /= ring.length; cn /= ring.length;

    // 1. Direct match to a verified historic landmark footprint
    let landmarkYear = 0;
    for (const m of MILESTONES_ENU) {
      if (Math.hypot(ce - m.e, cn - m.n) <= m.rad) { landmarkYear = m.year; break; }
    }
    if (landmarkYear) {
      years[i] = landmarkYear;
      continue;
    }

    // 2. Inverse-distance weighted blend of Burlington's historic neighborhood growth eras
    let wSum = 0, ySum = 0, sSum = 0;
    for (const d of DISTRICTS_ENU) {
      const dist = Math.hypot(ce - d.e, cn - d.n);
      const w = Math.exp(-(dist * dist) / (2 * d.rad * d.rad));
      wSum += w; ySum += w * d.year; sSum += w * d.spread;
    }
    const baseYear = wSum > 0.01 ? ySum / wSum : 1972;
    const spread = wSum > 0.01 ? sSum / wSum : 34;
    // Taller modern commercial structures lean newer than single-story infill
    const heightBias = (b.top - b.base) > 18 ? 16 : 0;
    const jitter = (hash01(i * 19 + 7) + hash01(i * 37 + 13) - 1) * spread;
    years[i] = Math.max(1787, Math.min(2026, Math.round(baseYear + jitter + heightBias)));
  }
  return years;
}

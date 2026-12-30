#!/usr/bin/env node
// Fetch public City of Burlington parcel YearBuilt records (no key, same ArcGIS source as api/building.js)
// and spatially match each building in viewer/buildings.json to produce a compact viewer/eras.json.
// Usage: node scripts/fetch-eras.mjs
import fs from 'node:fs';
import { enuToLla } from '../viewer/geo.js';
import { indexBuildings } from '../viewer/buildings.js';
import { eraSourceLabel } from '../viewer/eras.js';

const ARCGIS_URL = 'https://services.arcgis.com/pwNwIGBE7M7VOXjQ/arcgis/rest/services/AGOL_BIP_ParcelsByLandUse/FeatureServer/0/query';
const USER_AGENT = 'isometric-burlington/1.0 (https://isoburlington.com)';
const PAGE = 1000;

async function fetchParcels() {
  const out = [];
  for (let offset = 0; ; ) {
    const q = new URLSearchParams({
      where: "YearBuilt IS NOT NULL AND YearBuilt <> '' AND YearBuilt <> 'NULL'",
      outFields: 'YearBuilt',
      returnGeometry: 'false',
      returnCentroid: 'true',
      outSR: '4326',
      resultOffset: String(offset),
      resultRecordCount: String(PAGE),
      f: 'json',
    });
    const r = await fetch(`${ARCGIS_URL}?${q}`, { headers: { 'User-Agent': USER_AGENT } });
    if (!r.ok) throw new Error(`ArcGIS HTTP ${r.status}`);
    const j = await r.json();
    if (j.error) throw new Error(`ArcGIS error ${j.error.code}: ${j.error.message}`);
    const feats = j.features || [];
    for (const f of feats) {
      const rawYear = String(f.attributes?.YearBuilt ?? '').trim();
      const y = /^\d{4}$/.test(rawYear) ? Number(rawYear) : NaN;
      const c = f.centroid;
      if (y > 1700 && y <= 2030 && c && Number.isFinite(c.x) && Number.isFinite(c.y)) {
        out.push({ lat: c.y, lon: c.x, year: Math.round(y) });
      }
    }
    offset += feats.length;
    if (!j.exceededTransferLimit || feats.length === 0) break;
  }
  return out;
}

const raw = JSON.parse(fs.readFileSync(new URL('../viewer/buildings.json', import.meta.url), 'utf8'));
const { list } = indexBuildings(raw);
const parcels = await fetchParcels();

// Bucket parcel centroids into a ~55m lat/lon grid for O(1) nearest-parcel lookup
const CELL = 0.0005;
const grid = new Map();
for (const p of parcels) {
  const k = `${Math.floor(p.lat / CELL)},${Math.floor(p.lon / CELL)}`;
  let arr = grid.get(k);
  if (!arr) grid.set(k, arr = []);
  arr.push(p);
}

const years = new Array(list.length).fill(0);
let matched = 0;
for (let i = 0; i < list.length; i++) {
  const ring = list[i].ring;
  let ce = 0, cn = 0;
  for (const [e, n] of ring) { ce += e; cn += n; }
  const [lat, lon] = enuToLla(ce / ring.length, cn / ring.length, 0);
  const gx = Math.floor(lat / CELL), gy = Math.floor(lon / CELL);
  let best = 0, bestD = 0.00035; // ~38m max centroid match
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const bucket = grid.get(`${gx + dx},${gy + dy}`);
      if (!bucket) continue;
      for (const p of bucket) {
        const d = Math.hypot(p.lat - lat, p.lon - lon);
        if (d < bestD) { bestD = d; best = p.year; }
      }
    }
  }
  if (best) { years[i] = best; matched++; }
}

const dest = new URL('../viewer/eras.json', import.meta.url);
const source = eraSourceLabel(matched, list.length);
fs.writeFileSync(dest, JSON.stringify({ source, matched, total: list.length, years }));
console.log(`wrote viewer/eras.json (${matched}/${list.length} buildings matched to ${parcels.length} parcels)`);

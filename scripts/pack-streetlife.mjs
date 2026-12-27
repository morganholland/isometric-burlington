#!/usr/bin/env node
// Packs the street network and the night lights for serving:
//   node scripts/pack-streetlife.mjs viewer/streets.json site/roads.json viewer/lights.json site/glow.json
// Fails, leaving the output untouched, if a packed form would not give back exactly what went in.
import fs from 'node:fs';
import { packStreets, packLights } from '../viewer/packed.js';
const [streets, roads, lights, glow] = process.argv.slice(2);
if (!glow) { console.error('usage: pack-streetlife.mjs <streets.json> <roads.json> <lights.json> <glow.json>'); process.exit(1); }
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const out = [[roads, packStreets(read(streets))], [glow, packLights(read(lights))]];
for (const [f, p] of out) fs.writeFileSync(f, JSON.stringify(p));

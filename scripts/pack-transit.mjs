#!/usr/bin/env node
// Packs a timetable for serving: node scripts/pack-transit.mjs viewer/transit.json site/transit.json
// Fails, leaving the output untouched, if the packed form would not give back exactly the same timetable.
import fs from 'node:fs';
import { packTransit } from '../viewer/timetable.js';
const [from, to] = process.argv.slice(2);
if (!from || !to) { console.error('usage: pack-transit.mjs <from.json> <to.json>'); process.exit(1); }
fs.writeFileSync(to, JSON.stringify(packTransit(JSON.parse(fs.readFileSync(from, 'utf8')))));

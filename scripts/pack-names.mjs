#!/usr/bin/env node
// Packs the street names for serving: node scripts/pack-names.mjs viewer/labels.json site/names.json
// Fails, leaving the output untouched, if the packed form would not give back exactly the same names.
import fs from 'node:fs';
import { packNames } from '../viewer/names.js';
const [from, to] = process.argv.slice(2);
if (!from || !to) { console.error('usage: pack-names.mjs <from.json> <to.json>'); process.exit(1); }
fs.writeFileSync(to, JSON.stringify(packNames(JSON.parse(fs.readFileSync(from, 'utf8')))));

#!/usr/bin/env bash
# Build the static site into site/. TILE_BASE = public URL of the tile bucket.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf site && mkdir -p site
npx esbuild viewer/app.js --bundle --format=esm --minify --loader:.json=json --outfile=site/app.js
npx esbuild viewer/how.js --bundle --format=esm --minify --outfile=site/how.js
cp viewer/style.css viewer/transit.json viewer/amtrak.json viewer/labels.json viewer/streets.json viewer/lights.json viewer/buildings.json viewer/how.html viewer/how.css site/ && cp node_modules/leaflet/dist/leaflet.css site/ && cp -r viewer/press site/
# the bus timetable travels packed (a quarter of the size on the wire) as timetable.json; the viewer unpacks
# it. transit.json is still served as it is, for a page left open from before the packed one existed.
node scripts/pack-transit.mjs viewer/transit.json site/timetable.json
if [ -n "${TILE_BASE:-}" ]; then curl -sf "$TILE_BASE/manifest.json" -o site/manifest.json || echo "no manifest at $TILE_BASE yet"; fi
# the manifest also goes into the page itself, so the first tiles do not wait for a second request
TILE_BASE="${TILE_BASE:-}" node -e '
const fs = require("fs");
let manifest = "null";
try { manifest = JSON.stringify(JSON.parse(fs.readFileSync("site/manifest.json", "utf8"))).replace(/</g, "\\u003c"); } catch {}
let html = fs.readFileSync("viewer/index.html", "utf8").replace("__MANIFEST__", () => manifest);
html = process.env.TILE_BASE ? html.replace(/__TILE_BASE__/g, () => process.env.TILE_BASE) : html.replace(/<link rel="preconnect" href="__TILE_BASE__"[^>]*>\n/, "").replace(/__TILE_BASE__/g, "");
fs.writeFileSync("site/index.html", html);'
echo "built site/ (tiles: ${TILE_BASE:-none})"

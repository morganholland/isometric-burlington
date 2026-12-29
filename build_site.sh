#!/usr/bin/env bash
# Build the static site into site/. TILE_BASE = public URL of the tile bucket.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf site && mkdir -p site
npx esbuild viewer/app.js --bundle --format=esm --minify --loader:.json=json --outfile=site/app.js
npx esbuild viewer/how.js --bundle --format=esm --minify --outfile=site/how.js
cp viewer/style.css viewer/transit.json viewer/amtrak.json viewer/labels.json viewer/streets.json viewer/lights.json viewer/buildings.json viewer/eras.json viewer/how.html viewer/how.css viewer/favicon.svg viewer/favicon.ico viewer/manifest.webmanifest viewer/sw.js site/ && cp node_modules/leaflet/dist/leaflet.css site/ && cp -r viewer/press site/
# the bus timetable travels packed (a quarter of the size on the wire) as timetable.json; the viewer unpacks
# it. transit.json is still served as it is, for a page left open from before the packed one existed.
node scripts/pack-transit.mjs viewer/transit.json site/timetable.json
# the street names travel packed too (names.json, 40% smaller on the wire); labels.json is still served as it
# is, for a page left open from before.
node scripts/pack-names.mjs viewer/labels.json site/names.json
# the street network and the night lights travel packed too (roads.json, glow.json); streets.json and
# lights.json are still served as they are, for a page left open from before.
node scripts/pack-streetlife.mjs viewer/streets.json site/roads.json viewer/lights.json site/glow.json
if [ -n "${TILE_BASE:-}" ]; then scripts/fetch-manifest.sh "$TILE_BASE" site/manifest.json; fi
# the manifest also goes into the page itself, so the first tiles do not wait for a second request
source scripts/tile-url.sh
CLIENT_TILE_BASE="$(tile_client_base "${TILE_BASE:-}")"
TILE_BASE="$CLIENT_TILE_BASE" node -e '
const fs = require("fs");
let manifest = "null";
try { manifest = JSON.stringify(JSON.parse(fs.readFileSync("site/manifest.json", "utf8"))).replace(/</g, "\\u003c"); } catch {}
let html = fs.readFileSync("viewer/index.html", "utf8").replace("__MANIFEST__", () => manifest);
const base = process.env.TILE_BASE || "";
html = /^https?:\/\//.test(base) ? html.replace(/__TILE_BASE__/g, () => base) : html.replace(/<link rel="preconnect" href="__TILE_BASE__"[^>]*>\n/, "").replace(/__TILE_BASE__/g, () => base);
fs.writeFileSync("site/index.html", html);'
echo "built site/ (tiles: ${CLIENT_TILE_BASE:-none})"

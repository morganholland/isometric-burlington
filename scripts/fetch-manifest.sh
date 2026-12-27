#!/usr/bin/env bash
# Fetch the tile index for the build: fetch-manifest.sh <tile base URL> <output file>.
# A bucket with no index yet (404) is fine for a preview: the site builds without tiles. Anything else that
# is not a clean answer fails the build, and so does a 404 on a production build (VERCEL_ENV=production),
# so the live site never deploys with the index silently missing.
set -uo pipefail
base="${1%/}"; out="$2"
code=$(curl -sS --retry 3 --max-time 30 -o "$out" -w '%{http_code}' "$base/manifest.json") || code="000"
case "$code" in
  200) node -e 'if (!Array.isArray(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))?.angles)) process.exit(1)' "$out" || { echo "the answer at $base/manifest.json is not a tile index" >&2; rm -f "$out"; exit 1; } ;;
  404) rm -f "$out"
       if [ "${VERCEL_ENV:-}" = "production" ]; then echo "no tile index at $base: refusing to build the live site without tiles" >&2; exit 1; fi
       echo "no manifest at $base yet" ;;
  *) rm -f "$out"; echo "could not read the tile index at $base (HTTP $code)" >&2; exit 1 ;;
esac

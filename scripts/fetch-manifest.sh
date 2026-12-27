#!/usr/bin/env bash
# Fetch the tile index for the build: fetch-manifest.sh <tile base URL> <output file>.
# A bucket with no index yet (404) is fine: the site builds without tiles. Anything else that is not a
# clean answer fails the build, so a deploy never goes live with the index silently missing.
set -uo pipefail
base="$1"; out="$2"
code=$(curl -s --retry 3 --max-time 30 -o "$out" -w '%{http_code}' "$base/manifest.json") || code="000"
case "$code" in
  200) node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$out" || { echo "the tile index at $base is not valid JSON" >&2; rm -f "$out"; exit 1; } ;;
  404) rm -f "$out"; echo "no manifest at $base yet" ;;
  *) rm -f "$out"; echo "could not read the tile index at $base (HTTP $code)" >&2; exit 1 ;;
esac

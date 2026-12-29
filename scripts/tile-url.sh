#!/usr/bin/env bash
# Pick the browser's tile base URL for the build.
# On Vercel, Cloudflare's r2.dev development URL is HTTP/1.1-only, uncached, and rate-limited,
# so route tiles through our same-origin /tiles rewrite (HTTP/2 + Vercel CDN edge cache).
# Local builds (no VERCEL env) and custom tile domains keep TILE_BASE as-is.
tile_client_base() {
  local base="${1:-}"
  if [ -n "${VERCEL:-}" ] && [[ "$base" =~ ^https?://[^/]+\.r2\.dev(/.*)?$ ]]; then
    printf '/tiles'
  else
    printf '%s' "$base"
  fi
}

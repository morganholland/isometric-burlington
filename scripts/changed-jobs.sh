#!/usr/bin/env bash
# List the job files a push added or changed, as a JSON array: changed-jobs.sh <before sha> <after sha>.
# Covers every commit of the push, not only the last. A first push or a rewritten history has no usable
# "before", so it falls back to the last commit alone.
set -euo pipefail
before="$1"; after="$2"
if ! git cat-file -e "$before^{commit}" 2>/dev/null; then before="$after~1"; fi
git diff --name-only --diff-filter=AMR "$before" "$after" -- 'jobs/*.json' | jq -R . | jq -sc .

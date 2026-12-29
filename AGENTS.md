# Agent Instructions — Isometric Burlington

## Always update the changelog
Whenever a user-facing change ships to `isoburlington.com` (new features, new towns/areas, visual or performance improvements, or bug fixes visitors would notice), **always add a new entry** before merging:
1. **Site changelog ([`viewer/how.html`](viewer/how.html) → `#changes`)**: prepend a new `<li>` at the top of `<ol class="log">` with a `<time datetime="YYYY-MM-DD">`, concise plain-English copy, clickable map link(s) pointing inside drawn ground, and a matching 1x/2x WebP thumbnail (`240×150` / `480×300`, under 500 KB) added to [`scripts/cut_about_pictures.py`](scripts/cut_about_pictures.py) and saved under `viewer/press/`.
2. **Repo changelog ([`CHANGELOG.md`](CHANGELOG.md))**: prepend a matching bullet under the date heading at the top of `CHANGELOG.md`.

Run `npm test` (which includes `tests/about.test.mjs`, validating every changelog thumbnail, dimension, size, and map link) before merging.

## Learnings
Before editing a subsystem, check the matching file in [`docs/learnings/`](docs/learnings/README.md).

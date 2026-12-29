# Isometric Burlington

Burlington, South Burlington and Winooski, Vermont, drawn as an isometric city map you can turn,
with the real sunset and live weather. Method from Isometric Toronto (iso.sloptoronto.ca/how) and
Tiny London; imagery Google Photorealistic 3D Tiles via Cesium ion; drawn with Qwen-Image-2.1-Turbo.

## Pipeline
1. `pipeline/geo.py` – camera grid: one ENU frame at Church St, ortho camera 30° down, 0.23 m/px,
   headings 90/180/270/0 (angle 0 looks east, lake at the bottom). 458 blocks of 4096 px over 4 angles.
2. `pipeline/render/` – headless Chromium + three.js + 3d-tiles-renderer renders pixel-registered
   colour + height frames. A frame is dropped if any tile failed to load.
3. Teacher set (GPT Image) with automatic checks → ~400 pairs.
4. LoRA on Qwen-Image-2.1-Turbo (edit mode) with ostris' turbo training adapter, trained once on a
   rented H100 in 2026-11. The trained LoRA is in the bucket; the training code was removed in 2026-12
   (git history has it: `pipeline/vast.py`, `pipeline/remote/train.sh`).
5. Joint sampling per angle with pinned blocks, on Google Colab (`notebooks/colab_extend.ipynb`,
   `pipeline/remote/colab_run.py`). No GPUs are rented. A keyless Colab test of the same drawing is in
   `notebooks/colab_draw_test.ipynb`; plan and status: `docs/PLAN-colab-draw.md`.
6. `pipeline/tiles.py` – WebP pyramid (absolute tile indices) → R2 bucket `iso-burlington`.
7. `viewer/` – Leaflet CRS.Simple viewer, 4-angle rotate, search, night + NWS weather.
8. `pipeline/labels.py` – street and place names (OpenStreetMap) -> `viewer/labels.json`.
9. `pipeline/streetlife.py` – the streets cars drive and what glows at night (OpenStreetMap) ->
   `viewer/streets.json`, `viewer/lights.json`. Cars are simulated in the browser (`viewer/traffic.js`),
   night lights drawn by `viewer/lights.js`; share link and snapshot in `viewer/share.js`.
   Plan and limits: `docs/PLAN-street-life.md`. Things learned along the way: `docs/learnings/`.

## Tests
`npm test` – grid/renderer/viewer registration + desktop and phone browser checks. The browser checks run as two shares side by side (`VIEWER_SHARDS=1 npm test` for one piece); see [docs/learnings/tests-and-checks.md](docs/learnings/tests-and-checks.md).

## Changelog
Always append every user-facing change to both the `#changes` section of `viewer/how.html` (with a 1x/2x WebP thumbnail via `scripts/cut_about_pictures.py`, verified by `tests/about.test.mjs`) and [`CHANGELOG.md`](CHANGELOG.md).

Licences: Google 3D Tiles and Qwen-Image-2.1 (research licence) – non-commercial hobby project.

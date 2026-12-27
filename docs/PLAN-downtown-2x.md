# Plan: downtown at double detail, drawn on Colab

## Status (2026-12-18)
- **Drawn.** Morgan said yes to all four decisions (2026-12-16) and put the R2 key in Colab Secrets (2026-12-17).
- **Colab run `x2-downtown-1` finished 2026-12-17:** 6 blocks on an L4, about 23.5 minutes each, 2.33 hours of drawing, whole-block decode fit in 22 GB. Checked by eye: sharp, no visible seams where four blocks meet, lake and marina drawn as water. A few small blue patches sit among trees in the north-east block.
- **All code merged** (PRs 13 and 14): `pipeline/x2.py`, `render_blocks` and `tiles` jobs with `"area"`, `pipeline/remote/blockdraw.py` (used by `colab_run.py`), `pipeline/remote/colab_run.py`, `notebooks/colab_run.ipynb`, viewer layer in `viewer/app.js`.
- **How it is shown:** the tiles job cuts zoom-1 tiles to `<kind>/a0/1/` (kind = the run's name, so a redraw never meets cached tiles) and records the area in `manifest.json` under `x2_preview` (`x2` once the job says `"live": true`). The viewer shows `x2` to everyone and `x2_preview` only at an address with `?x2`. The site copies the manifest at build time, so a deploy must follow the tiles job.
- **Live since 2026-12-18.** Morgan chose "Make it live"; job `tiles-x2-downtown-a0-live` moved the manifest entry from `x2_preview` to `x2`, so every visitor who zooms past the old limit over downtown sees it.
- **Known flaw:** the small blue patches among trees in the north-east block are still there.
- `draw.py` (rented GPUs) was removed on 2026-12-26 with the rest of the rented-GPU path. The other three views are not drawn at double detail.
- **Stubbed:** nothing.

## What it is
The downtown core redrawn at 11.5 cm per pixel (today: 23 cm) in the default view (angle 0), shown as one more
zoom level that exists only over downtown. Outside it the map stays as it is.

## Decisions (Morgan accepted all four on 2026-12-16)
1. Area: Battery St to South Union St, Pearl St to Maple St, including the waterfront edge. Measured: 6 double-detail blocks (3 by 2), about 2 hours on an L4, not the 16 to 20 first guessed.
2. A preview link first; live only when Morgan says so.
3. Stop and ask if the run will pass 10 L4 hours.
4. A visible step in sharpness at the area's edge when fully zoomed in is accepted for now.

## How it fits the existing pipeline
The "2x world" is the same camera with `pixel_m = 0.115`: every 2x pixel coordinate is twice the 23 cm one. A
4096 px 2x block covers a quarter of the ground of a normal block. Tiles cut from 2x blocks in 2x coordinates are
exactly Leaflet zoom level 1 of the existing pyramid, so they go to `map-v1/a0/1/{x}/{y}.webp` (preview:
`preview/map-v1/...`) and nothing existing is overwritten.

R2 layout, all new keys: `x2/renders/a0/{bx}_{by}.png` (+ `.h.png`), `x2/latents/<run>/a0/`, `x2/drawn/<run>/a0/`,
`runs/<run>/` for logs. Grid of 2x blocks: `data/grid_x2.json`.

## Slices and requirements
Each requirement has a test at the boundary named.

### Slice 1: 2x renders (GitHub Actions, free)
- R1 The 2x block list for a lat/lon rectangle covers it fully, is aligned to 4096 px in 2x coordinates, and each
  2x block lies inside the ground of the existing map. `tests/test_x2.py`
- R2 A `render_blocks_x2` job renders only blocks missing from R2 and never writes outside `x2/`. `tests/test_x2.py`

### Slice 2: the Colab run
- R3 Blocks are drawn in raster order, skipping blocks whose latents are already saved, so a dropped session
  resumes where it stopped. `tests/test_colab_run.py` (stand-in model, in-memory storage)
- R4 A block is pinned to finished neighbours exactly as in the earlier rented-GPU drawing, since removed (same sampler, margin and strip).
- R5 Open lake is pinned at 2x: `water.py` given the pixel size returns the same lake mask for the same ground at
  both scales. `tests/test_water.py`
- R6 Keys come only from Colab Secrets; the notebook and logs never print them. `tests/test_colab_run.py`
- R7 On a GPU under 48 GB the model parts are used one at a time (as in the test), per block.
- R8 Progress and per-block timings are written to `runs/<run>/` after every block.

### Slice 3: tiles and viewer
- R9 2x blocks cut into zoom 1 tiles with the same cutter; the manifest gains the 2x area's bounds per angle.
- R10 The viewer shows zoom 1 tiles only inside those bounds and only when zoomed past native; everywhere else
  and at lower zooms it behaves as today. Playwright check on the preview.
- R11 Snapshot/share and labels still line up over the sharp area. Playwright check.

### Slice 4: run and check
- R12 The run finishes or stops at the 10 hour mark; the preview is checked in a real browser; Morgan looks.

## Shared files this touches
`pipeline/job.py` (new job types), `pipeline/remote/water.py` (pixel size argument), `pipeline/remote/draw.py` (since removed)
(parameters for prefix and scale, behaviour unchanged at 1x), `pipeline/tiles.py`, `viewer/app.js`, manifest.

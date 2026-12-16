# Plan: downtown at double detail, drawn on Colab

## Status (2026-12-16)
- **Started.** Morgan chose "Downtown, one view first" after the Colab test worked (docs/PLAN-colab-draw.md).
- **Waiting on Morgan:** a Cloudflare R2 key in Colab Secrets (OWED.md), and his yes to the four decisions below.
- **Slice 1 built:** `pipeline/x2.py`, `render_blocks` with `"area"`, job `jobs/render-x2-downtown-a0.json` (runs when merged).
- **Slice 2 built, not yet run on a GPU:** `pipeline/remote/blockdraw.py` (one block's drawing, shared by the rented-GPU `draw.py` and Colab), `pipeline/remote/colab_run.py`, `notebooks/colab_run.ipynb`, `data/grid_x2.json`. `draw.py` now delegates to `blockdraw.py`; that refactor is covered by tests with a fake model only.
- **Next:** merge so the render job runs, then slice 3 (tiles and viewer).
- **Stubbed:** nothing yet.

## What it is
The downtown core redrawn at 11.5 cm per pixel (today: 23 cm) in the default view (angle 0), shown as one more
zoom level that exists only over downtown. Outside it the map stays as it is.

## Decisions (asked 2026-12-16, recommended answers shown; update when Morgan answers)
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
- R4 A block is pinned to finished neighbours exactly as in `draw.py` (same sampler, margin and strip).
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
`pipeline/job.py` (new job types), `pipeline/remote/water.py` (pixel size argument), `pipeline/remote/draw.py`
(parameters for prefix and scale, behaviour unchanged at 1x), `pipeline/tiles.py`, `viewer/app.js`, manifest.

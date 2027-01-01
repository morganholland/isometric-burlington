# Plan: add Shelburne village, Shelburne Farms and the Museum

## Status (2026-12-18)
- **Chosen by Morgan 2026-12-18** ("Shelburne village and Farms first").
- **Coverage test passed.** Job `render-test-shelburne`: Google's 3D model is full photogrammetry at the village
  green, the Museum (the Ticonderoga and the Round Barn are there), the Inn, the Farm Barn and open farmland.
  17 of 20 frames rendered; the 3 that did not were renderer quirks, not coverage (see learnings).
- **Slice 1 merged and running:** `pipeline/ext.py`, `data/grid_ext.json`, render jobs `render-shelburne-a<0-3>-s<0-1>`
  (GitHub Actions, free) for all four views.
- **Measured size: 116 new blocks** (30, 28, 30, 28 per view), about 45 hours on a Colab L4 at 23.5 minutes a
  block, about 85 Colab units. The first estimate (97 blocks, 38 hours) used circles around the landmarks; the
  real outline of Shelburne Farms and the strip joining it to South Burlington is bigger.
- **Slice 2 merged:** `colab_run.py --grid ext` and `notebooks/colab_extend.ipynb`. An independent review found no
  way to overwrite a live block and six silent-failure risks; all fixed with tests except the lake check (R8),
  which is a free dry run over the renders before any GPU hour: still to do.
- **Morgan answered 2026-12-18:** yes to area, default view first, preview first and the six places; no unit count.
  He was told the real size (116 blocks, default view about 12 hours) and said "That's fine". The notebook still
  pauses at 10 hours.
- **Coverage tests passed for the other pieces (2026-12-19):** `render-test-essex`, `render-test-charlotte`,
  `render-test-shelburne2`: full 3D at Essex Junction centre, the Essex shopping centre, Charlotte fields, woods and
  lake shore, Shelburne Point side and south Shelburne. No empty frames.
- **Render jobs started for every piece:** `render-shelburne-point-a<0,2>`, `render-essex-core-a<0-3>-s<0-1>`,
  `render-charlotte-west-a<0-3>-s<0-3>` (about 17 blocks a shard, well inside the 355 minute job limit).
- **All Shelburne and Shelburne Point renders finished** (116 and 7 blocks, no failures).
- **Lake dry run (R8) passed for the default view:** the lake is masked along the whole Shelburne Farms shore and
  the bay; fields, lawns and farm ponds are not. Pale sandy shallows are left unmasked, so the model draws them.
  Views 1 to 3: passed too (2026-12-19), looked at ten or more shore blocks in each.
- **Essex core fully rendered (137 blocks). Charlotte lake side fully rendered (266 blocks; southern edge rendered again 2026-12-20 and checked by file size).**
  Cause found 2026-12-20: the render camera stood 20 km back and saw 40 km deep, so ground more than about 23 km
  north or south of Church Street was cut off in views 1 and 3. Charlotte's southern edge is 25 km south. View 1
  never finished those blocks; view 3 saved them mostly empty. Fixed in `pipeline/render/page.js` (camera 60 km
  back, a test guards every block's depth); the affected blocks are rendered again (`render-charlotte-west-a1-redo`,
  `-a3-redo-s<0-1>`, and view 1's shards 0 to 2). Views 0 and 2 were never affected.
- **Morgan chose 2026-12-20:** "Town centres and lake side first" (`essex-core` and `charlotte-west`).
- **Drawing:** Shelburne default view started in Colab 2026-12-21 about 8:00 AM Eastern (run `shelburne-a0`, 30 blocks, pauses itself at 10 hours). Colab's "Grant access" for the keys must be pressed by Morgan himself; its prompts time out in a few minutes, so he needs to be at the tab about 5 minutes after Run all.
- **Default view drawn 2026-12-21:** `shelburne-a0` finished, 30 of 30 blocks in 9.25 hours; looked at, clean.
  View 1 (`shelburne-a1`, 28 blocks) started the same evening; Colab did not ask for the keys again.
- **Preview (slice 3) changed shape:** a piece's tiles are cut on their own (`"ext": "<piece>"` on a tiles job,
  kind `ext-<piece>-a<view>-<n>`) and the viewer lays them over the map's tiles. The manifest lists them under
  `ext_preview` (shown only to a link with `?ext`) until the job says `"live": true`, then under `ext`. The live
  map's tiles and `data/grid.json` are not touched, so nothing is cut twice and R11 costs only the new tiles.
  After a tiles job the site must be deployed again: it ships a copy of the manifest.
  Known limits of the layered preview (independent review, 2026-12-21): a faint 2 px seam can show along the
  old/new edge when zoomed far out (zoom -4 and beyond); names, buses, cars, lights and clicks stop at the old
  edge until slice 4; land one view's tiles job per commit (jobs in one commit run side by side and both rewrite
  the manifest); a full re-cut at go-live must also drop the piece from `ext`.
- **Preview is up since 2026-12-21:** https://isoburlington.com/?ext#a=0&x=44000&y=5000&z=-2&t=day (checked in a
  real browser on the live site; without `?ext` nothing changed). View 1 finished 2026-12-22 (28 blocks, 8.53 hours)
  and its tiles job `tiles-ext-shelburne-a1` ran the same day (1792 native tiles, none missing), so the preview link
  shows view 1 too after one turn of the map. View 2 finished 2026-12-22
  (30 blocks, 9.26 hours); tiles job `tiles-ext-shelburne-a2` ran (1920 native tiles, none missing). View 3 finished 2026-12-23 (28 blocks,
  8.57 hours); tiles job `tiles-ext-shelburne-a3`. All four Shelburne views are drawn (116 blocks, 35.6 hours).
  The view 3 tiles job ran (1792 native tiles, none missing).
  Shelburne Point view 0 drawn 2026-12-23 (3 blocks, 0.42 hours, mostly lake); tiles job
  `tiles-ext-shelburne-point-a0`. Its view 2 (4 blocks, 0.66 hours) is drawn too; tiles job
  `tiles-ext-shelburne-point-a2`. Shelburne Point has only views 0 and 2. Essex core view 0 (32 blocks)
  started drawing 2026-12-23 about 5:20 AM Eastern.
- **The 10 hour limit is per view, across sessions** (found 2026-12-23): `essex-core` view 0 stopped at 25 of 32
  blocks, and pressing Run all again draws nothing more. Finishing it means raising `MAX_HOURS` in the notebook,
  which is Morgan's call (card posted 2026-12-23). Every Essex and Charlotte view is bigger than 10 hours.
  View 1 (`essex-core-a1`) started 2026-12-23 6:53 PM Eastern inside its own 10 hours.
- **Morgan chose 2026-12-24:** "All Essex and Charlotte sides" may run past 10 hours (notebook `MAX_HOURS = 30`).
  Essex core view 2 is drawn (32 blocks, 12.7 hours), tiles job `tiles-ext-essex-core-a2`. View 0 is drawn too
  (32 blocks, 12.65 hours), tiles job `tiles-ext-essex-core-a0`. View 1 is drawn (36 blocks, 14.47 hours), tiles job
  `tiles-ext-essex-core-a1`. View 3 is drawn (37 blocks, 14.79 hours), tiles job `tiles-ext-essex-core-a3`:
  all four Essex core views are drawn (137 blocks, 54.6 hours). `charlotte-west` view 0 drawn 2026-12-28
  (68 blocks, 22.05 hours; tiles job `tiles-ext-charlotte-west-a0`); view 1 drawn 2026-12-29 (67 blocks, 22.88 hours;
  `tiles-ext-charlotte-west-a1`); view 2 started that afternoon, then view 3.
  View 2 drawn 2026-12-30 (67 blocks, 21.92 hours, with the marsh fix; `tiles-ext-charlotte-west-a2`, live via
  `promote-ext-charlotte-west-a2`). Morgan 2026-12-30: "when these are done just push directly to the live site".
  New flaw seen in view 2: a bare ploughed field with a blurred blue patch (block `-90112_-12288`), most likely the
  inland pin again (flat, smooth, dull ground); goes on the redraw list with the old pond blocks.
  View 3: the queue's run of 2026-12-30 died with nothing drawn; restarted in Chrome 4:57 PM Eastern with both
  lake-pin fixes on main and drawn 2026-12-31 (64 blocks, 22.01 hours; `tiles-ext-charlotte-west-a3`, live via
  `promote-ext-charlotte-west-a3`). **All four charlotte-west views are drawn and live (266 blocks).**
  **Redraw tool built 2026-12-31 (R15), not yet used:** the flawed blocks wait for a free Colab session.
  **Charlotte overlays live 2026-12-31:** names, lamps, lit windows, cars and building taps (`charlotte-west` in
  `ext.WITH_OVERLAYS`, data boxes widened south to 44.25, viewer test R12 for Charlotte village), two places
  (village crossroads, ferry dock) in `data/places.json`.
  **Essex places live 2026-12-31 (R16):** Five Corners, the station, the fairgrounds, GlobalFoundries, Memorial Hall and
  the Essex Experience in `data/places.json`. **Buses live 2026-12-31 (R17):** `viewer/transit.json` rebuilt from GMT's feed of
  29 Dec 2026 and measured by job `transit-h3`: route 6 to Shelburne village, route 4 on to Essex Center
  (route 2 already reached Five Corners). No bus in that feed reaches Charlotte (the Middlebury link is not in it).
  New flaw in view 3: roughly 10 to 15 blocks show a smooth dark green field as a pond (worst: `0_36864`,
  `-16384_45056`, `-20480_36864`). The lake pin pins nothing there, so this one is the drawing model itself;
  see learnings. Still to do for Charlotte: redraw the flawed blocks on all views (no tool yet to redo named
  blocks).
  **Flaw in Charlotte (found 2026-12-28):** the drawing turns small marsh ponds and wet ground into large blue
  lakes (compare render `renders/a0/77824_4096.png` with its tiles). Morgan was asked (keep drawing and fix later,
  recommended / pause and test a fix / leave as is); drawing continues meanwhile. Cause found 2026-12-29: the lake pin
  mistook flat marsh for an inland lake; fixed in `water.py` (`INLAND_SD`). Blocks drawn before the fix keep their
  false ponds until redrawn.
  **2026-12-29 Morgan said "yes go" to getting Shelburne and Essex ready to go live before Charlotte is done;**
  That was overtaken: everything drawn was made live the same morning by `jobs/promote-ext-live.json` (commit 11e6865,
  PR 71, under Morgan's account, outside this thread). **Later that day Morgan chose "Every side as it finishes":
  each remaining Charlotte view goes live once drawn and checked** (tiles job, then a `promote_ext` job naming
  `charlotte-west`, redeploy, browser check, changelog entry). Anything else new still waits on his word.
  Colab tabs hang after a long run: open the notebook in a new tab and set AREA, ANGLE and MAX_HOURS again.
- **Slice 4 built for Shelburne and Shelburne Point (2026-12-23), on the preview only:** street names, cars, night
  lights, building taps and six places (`data/places.json`). `labels.py` and `buildings.py` reach south to 44.36;
  `streetlife.py` keeps streets and lights on the map's ground plus the pieces in `ext.WITH_OVERLAYS`. The viewer
  shows all of these only on ground the visitor is shown (`onMap` in `viewer/app.js`, outlines in
  `viewer/ext-lite.json`, written by `pipeline/ext.py`), so without `?ext` the map and its places list are as before.
  **Essex core added 2026-12-25** the same way (`WITH_OVERLAYS`, `BBOX` east to -73.02 in `labels.py` and
  `buildings.py`, three scripts rerun). East of each script's old edge (`OLD_EAST`) only names and buildings on the
  map or on new ground are kept. Side effect on the public map: its east edge past -73.13 and its north tip
  (Colchester Point, past 44.54) gained the street names, lamps and lit windows they never had, so the About page
  now says 973 streets and 7,983 lamps. Street ranks are counted apart inside and outside the old box, so an Essex
  main road does not promote a Burlington street of the same name. No hand-picked places for Essex yet.
  For Charlotte: add `charlotte-west` to `WITH_OVERLAYS`, move `BBOX` south and west as needed, rerun.
- **Waiting on Morgan:** his look at the preview; the 10 hour card; Chrome awake for the Colab runs.
- **Not started:** slice 5 (go live). Site wording that names Shelburne waits for go-live.
- **Stubbed:** buses. `viewer/transit.json` was not rebuilt, so buses on Shelburne Road still vanish at 44.39,
  about 1 km north of the village. Rebuilding needs the GMT timetable download (`pipeline/transit.py`). The About
  page's street and lamp counts now count only what stands on the public map's own ground (920 streets, 7,741
  lamps; before they counted the whole data box, and the lamp count was four times too high). Update them at go-live.

## More pieces (asked 2026-12-18, late)
Morgan said yes to the four questions (area, default view first, preview first, six places) and then: "Let's go
ahead and do Essex and Charlotte as well. You can include Shelburne Point too." Pieces are listed in drawing
order in `pipeline/ext.py`; each one's blocks exclude the live map and every earlier piece, and those are its
neighbours when it is drawn (`"after"` in `data/grid_ext.json`).

| Piece | New blocks per view | All views | L4 hours |
|---|---|---|---|
| `shelburne` | 30, 28, 30, 28 | 116 | 45 |
| `shelburne-point` | 3, 0, 4, 0 | 7 | 3 (most of the point already lies in blocks the map has) |
| `essex-core` (Essex Junction, Route 15 to the town centre and Essex Center) | 32, 36, 32, 37 | 137 | 54 |
| `charlotte-west` (lake side: villages, ferry, Mount Philo) | 68, 67, 67, 64 | 266 | 104 |

Whole Essex would be 337 blocks and whole Charlotte 390. Whether to draw the cores or the whole towns is Morgan's
call (asked on a decision card); the cores are subsets, so their renders and drawing are not wasted either way.
Coverage tests for these: jobs `render-test-essex`, `render-test-charlotte`, `render-test-shelburne2`.

## Colchester (measured 2026-12-29; renders started the same day, not yet drawn)

- **Photographed and water-checked 2026-12-29.** All 181 renders exist (jobs `render-colchester-a<0-3>-s<0-2>`).
  CPU lake check (`blockdraw.water_plan` over every block, all four views): Malletts Bay, the open lake round
  the causeway and Colchester Pond are pinned as lake; the Malletts Creek marsh, the bog and the fields are
  not. Two things to look at after the first drawn side: a dark patch in the bay's north arm that is left
  unpinned (the model draws it), and the east end of Colchester Pond, also unpinned.
- **Queued:** `queue/draw-queue.json` holds colchester views 0 to 3, 30 hours each. They sit after
  Charlotte's last two sides, so view 0 starts by itself when Charlotte is drawn (Morgan's order).
Morgan first asked only for a measurement and a coverage check, then said (2026-12-29, after seeing the outline
with the causeway): "Start now in this order. Do the rest of Charlotte, then Colchester, then the other nine
towns, then Montreal on its own map." It is piece `colchester` in `pipeline/ext.py`; render jobs
`render-colchester-a<0-3>-s<0-2>`. Drawing waits for Colab to be free of Charlotte.

- **Outline measured:** Colchester's boundary (Nominatim relation "Colchester, Chittenden County, Vermont") cut to
  three boxes (south, west, north, east), `lake_buffer_m=500`:
  `(44.480, -73.300, 44.578, -73.185)` the Malletts Bay shore, Malletts Head and the north shore;
  `(44.480, -73.185, 44.560, -73.136)` Severance Corners and the village;
  `(44.552, -73.320, 44.582, -73.298)` the causeway out to the cut.
- **Size: 181 new blocks** (44, 45, 45, 47 per view). Without the causeway 158 (38, 39, 40, 41); the causeway is
  about 20 blocks, nearly all lake. At the real rates so far (18 to 24 minutes a block on a Colab L4) that is
  about 55 to 72 hours, about 100 to 135 Colab units.
- **Already on the live map:** the south of town (Airport Park, Porters Point, Exit 16, Fort Ethan Allen, St
  Michael's) lies in live blocks, so it adds nothing. The whole town would be 317 blocks; a plain box to
  44.585 N and 73.125 W is 197.
- **Coverage test passed:** job `render-test-colchester` (11 spots plus Church St): 12 of 12 frames rendered, no
  empty pixels, full photogrammetry at the village, Severance Corners, the bay's south, west and north shores,
  Malletts Head and on the causeway itself. No gaps found.
- **Risk to check before drawing:** the bay is a large stretch of open water further north than the map has drawn
  (R8, lake pinning), and the marsh at the Winooski delta and Colchester Bog is the kind of ground the model
  turned into oversized ponds in Charlotte.

## What it is
The map grows south along the lake to take in Shelburne village, Shelburne Farms and Shelburne Museum, at
today's normal detail (23 cm per pixel), in all four views. The rest of Shelburne is a later piece.

## How it fits the existing pipeline
An extension (`pipeline/ext.py`) is part of a town cut to a few lat/lon boxes, plus a 500 m band of lake. Its
blocks are the blocks that ground needs and `data/grid.json` does not have. The origin and camera do not move, so
no existing block changes. New blocks are rendered to the same `renders/a<angle>/` and drawn into the live run
`map2`, so they pin to the finished blocks at the old edge exactly as neighbours always have.
`data/grid.json` (the live map: outline, bounds, tiles job) is only changed at go-live (slice 5).

## Slices and requirements
### Slice 1: the new blocks and their renders (free)
- R1 New blocks are on the 4096 px grid, in raster order, and none repeats a live block. `tests/test_ext.py`
- R2 The village green, the Museum, the Inn, the Farm Barn, the Coach Barn and Route 7 north of the village fall
  in a drawn block in every view, at ground and roof height. `tests/test_ext.py`
- R3 Every new block is reachable from the live map through side-by-side neighbours (no island). `tests/test_ext.py`
- R4 `data/grid_ext.json` matches the code and is in the shape `colab_run.py` reads. `tests/test_ext.py`
- R5 A `render_blocks` job with `"ext"` renders only missing new blocks, at normal pixel size, to `renders/`,
  and shards split them. `tests/test_ext.py`

### Slice 2: drawing on Colab at normal detail
- R6 `colab_run.py --grid ext --area shelburne` draws the new blocks into run `map2`, with the live map's
  blocks counted as neighbours for render margins and pinning, and never redraws a live block. Blocks are drawn
  outward from the old edge. A finished neighbour that cannot be read stops the run. `tests/test_colab_run.py`
- R7 Hours are counted per extension run (its own log, `runs/<area>-a<angle>/`), not against `map2`'s old log;
  the run stops at `--max-hours` (notebook default 10); a second session on the same view is refused.
  `tests/test_colab_run.py`
- R8 Lake pinning along the new shore is right: the new blocks reach 14.7 km from the origin, further than the
  live map (12.1 km), and `water.fit_level` only corrects a limited sag. Check by running `blockdraw.water_plan`
  on CPU over the rendered blocks and looking at the masks (no model, no GPU) before drawing.

### Slice 3: tiles as a preview
- R9 A tiles job cuts the view (old and new blocks) under a new tile kind to the preview root, so no cached
  live tile is reused and the live site is unchanged.
- R10 The preview site shows the larger outline and bounds; the live site does not.
- R11 The bucket stays inside Cloudflare's free storage after the new kind is added (measure with an `ls` job).

### Slice 4: names, cars, lights, buildings, places
- R12 `labels.py`, `streetlife.py`, `buildings.py` rerun for the larger area; overlays line up in a browser check.
- R13 About six hand-picked places with notes; site wording names Shelburne.

### Slice 5: go live (on Morgan's word)
- R14 `data/grid.json` gains the new blocks and outline; tiles job with the new kind; deploy; real-browser check.
- R15 A block of new ground whose drawing came out wrong can be drawn again in place: `colab_run.py --redo x_y,x_y`
  under a run name of its own (the notebook's `REDO` line adds `-redo<round>`; a second try at a view takes the next `REDO_ROUND`). Only blocks of the area, never the live
  map; each block's first picture and latents are copied to `redo-backup/` before they are overwritten; a block
  still waiting its turn does not pin the one being drawn; a second session carries on from `redo-a<view>.json`.
  Afterwards cut the tiles under a new kind (`...-2`), because tiles are cached for a year.
- R18 A redo mends ponds the model invented on dry ground: before a block is drawn again, cells its first and latest
  drawings show as water where the render is not blue, nothing is pinned and the ground slopes or is textured
  (`water.false_water`, `blockdraw.false_ponds`) are shown to the model as plain meadow (`water.as_field`). Real
  ponds (level and smooth), pinned lake and its shore, and anything under 60 cells are left alone. An ordinary run
  repaints nothing. (`tests/test_water.py`, `tests/test_colab_run.py`.)
  **Tried on a GPU 2027-01-01 (two blocks): four of six ponds became meadow, two were drawn as ponds again.** Not
  reliable enough, so the ponds are mended in the picture instead: `scripts/mend_masks.py` lists every drawn pond
  the USGS water map (NHD) and the wetland inventory (NWI, marsh included) do not know, under `data/mend/<area>/a<view>/`, and a tiles job with
  `"mend": "data/mend/<area>"` paints those as meadow while cutting (`pipeline/mend.py`); `"from_backup"` cuts named
  blocks from their first drawing. No GPU. (`tests/test_mend.py`, `tests/test_mend_masks.py`.)
  Charlotte's four views recut as kind `-2` and promoted 2027-01-01 (`promote-ext-charlotte-west-v2`). Left over:
  water the model drew along stream hollows up to four cells wide (some houses stand in it) is not mended.
  **Second pass 2027-01-01:** the recount after `-2` showed the model's favourite place for a pond is mapped marsh
  (wet meadow, wooded swamp) with no water in it, which the first pass left blue. Rule added: a drawn pond with under
  a tenth of its cells on mapped water is invented whole (`LONE`); marsh still counts as wet in a pond that has
  mapped water in it (creek mouths, bay reeds). Recut as kind `-4` (with the lily patches painted, `mend._pads`; `-3` was never promoted) and promoted 2027-01-01 (`promote-ext-charlotte-west-v4`). No lake-edge block needs a GPU redraw after this.
- R16 Essex has six hand-picked places, each on drawn ground and in `viewer/labels.json` (`tests/test_ext.py`).
- R17 Buses run on the new ground: the timetable builder covers it, stops the feed gives no time get one by distance
  (`tests/test_transit.py`), and bus heights there are measured from the new blocks' own height renders.

## Shared files this touches
Slice 1: `pipeline/job.py` (one option on `render_blocks`), new `pipeline/ext.py`, `data/grid_ext.json`,
`data/nom_Shelburne.json`. Later: `pipeline/remote/colab_run.py`, `notebooks/colab_run.ipynb`, `data/grid.json`,
`pipeline/tiles.py`, `viewer/app.js`, `data/places.json`, viewer label, street, light and building data, `README.md`.

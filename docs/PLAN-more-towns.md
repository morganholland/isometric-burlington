# Plan: Colchester's neighbours and the far-away towns

## Status (2026-12-30)
- **Asked for by Morgan 2026-12-29:** "Start now in this order. Do the rest of Charlotte, then Colchester, then
  the other nine towns, then Montreal on its own map." Each town goes public once all four sides are drawn and
  checked, with no further ask. Drawing runs through the queue (`docs/PLAN-colab-draw.md`), with no check-in at
  10 hours; the queue stops itself below 300 Colab units.
- **Colchester** is piece `colchester` in `pipeline/ext.py`; its plan and risks are in `docs/PLAN-shelburne.md`.
- **Coverage tested for 18 towns** (jobs `render-test-<town>`, judged by the height pictures; see
  `docs/learnings/map-data.md`):
  - Full 3D: Williston, Richmond, Waterbury, Montpelier, South Hero, Milton, Hinesburg, Jericho, St. Albans,
    Barre, Grand Isle.
  - Flat photo over terrain, no building or tree shapes: Vergennes, Stowe, Middlebury, Bristol, Morrisville,
    Ferrisburgh, Waterbury Center and the road toward Stowe. The drawing method needs shapes, so these wait.
- **Answered 2026-12-30 ("do them all"):** St. Albans, Barre and Hinesburg stand in for Stowe, Middlebury and
  Vergennes, which wait until Google has 3D shapes there. All three are islands, added after `montpelier`:
  `hinesburg` (72 blocks: 18, 15, 24, 15; the village on Route 116, ground 41 to 210 m above the plane),
  `st-albans` (60: 15, 14, 15, 16; the whole city, -49 to 104 m) and `barre` (83: 22, 19, 23, 19; the city east
  of -72.520, -179 to 4 m inside the box). Barre's west strip along the Montpelier road is left out: with it,
  Barre's blocks touched Montpelier's in views 1 and 3, and two islands that touch would need their edges
  pinned to each other. Render jobs `render-<piece>-a<0-3>-s<0-1>`. All 72, 60 and 83 photographs exist (2026-12-30). Height steps over
  2 m cover 3.3 to 11.7% of every block in every view (real 3D to the edges), and the CPU water check pins
  nothing in any view. All three are on the drawing list after `montpelier`, views 0 to 3.
- **Slice 1 started 2026-12-29:** Williston (piece `williston`, 111 blocks: 29, 26, 30, 26) and South Hero
  (piece `south-hero`, 166 blocks: 40, 44, 38, 44) are in `pipeline/ext.py` after `colchester`, both joined to
  the map with no gap. South Hero's outline reaches down to the island end of the causeway so it meets
  Colchester's causeway. Render jobs `render-williston-a<0-3>-s<0-1>` and `render-south-hero-a<0-3>-s<0-2>`
  finished: all 111 and 166 renders exist.
- **Water check passed for both (2026-12-29, every block, all four views).** South Hero: the lake is pinned all
  round the island and at the causeway, fields and the central swamp are not; one dark shadow on the water
  beside a small island off the shore is left unpinned (the model draws it). Williston: nothing is pinned, as
  expected (no lake; the Winooski along the north edge is left to the model).
- **Williston has two seasons in Google's imagery.** West of a north-south line near I-89's bend the photos are
  early spring (brown, leaves off); east of it they are summer green. The line is sharp. Look at the first drawn
  side at zoom -4 before spending hours on the other three.
- **Queued 2026-12-29** after Colchester: williston views 0 to 3, then south-hero views 0 to 3, 30 hours each.
- **Richmond and Milton join the map after all (2026-12-29).** Richmond reaches Williston along Route 2 and
  I-89 (piece `richmond`, 127 blocks: 30, 34, 29, 34; it was 96 as an island). Milton reaches Colchester up
  Route 7 through Checkerberry (piece `milton`, 200 blocks: 49, 50, 50, 51; it was 138 as an island). The extra
  81 blocks, about 27 hours, buy one unbroken map and no new code for either town. Render jobs
  `render-richmond-a<0-3>-s<0-1>` and `render-milton-a<0-3>-s<0-2>` all finished 2026-12-30, 0 renders missing.
- **Water check 2026-12-30, both passed** (CPU run of `blockdraw.water_plan` over every block, all four views).
  Milton: the lake pin falls only on real water, never on marsh or fields, but it covers only patches of
  Arrowhead Mountain Lake (4 to 6 blocks a view); the rest of the lake and the Lamoille are left to the
  model. Look at the lake for a seam between pinned and unpinned water after the first drawn side. Richmond:
  nothing pinned (the Winooski is not at lake level, as expected). Two things to look at after Richmond's
  first side: the floodplain fields south of the village are dark teal in Google's photos and may come out
  as ponds, and the far north-east edge has autumn colour against summer green.
- **Queued 2026-12-30** after South Hero: richmond views 0 to 3, then milton views 0 to 3, 30 hours each.
- **True islands left:** Waterbury and Montpelier, plus Barre and St. Albans if Morgan takes the swap.
- **Drawing is still done from Morgan's Chrome** (2026-12-30): the queue cannot get a machine
  (`docs/PLAN-laptop-off-runs.md`). The list in `queue/draw-queue.json` is kept in order anyway. The thread
  that draws Charlotte hands the Colab tab over when Charlotte's last side is done.
- **Slices 2 and 3 built 2026-12-30 (R1 to R5).** A piece may give `ground_m` (lowest and highest ground above
  the flat plane) and `island=True` in `pipeline/ext.py`; its blocks are its outline swept between those
  heights plus 40 m of roofs and trees. `colab_run.outward` starts an island at the block nearest its middle.
  `data/grid_ext.json` lists the islands. Pieces without `ground_m` are measured exactly as before.
- **Waterbury is the first island** (piece `waterbury`, 81 blocks: 17, 22, 20, 22; ground -40 to +210 m,
  measured from the AWS terrain tiles). Render jobs `render-waterbury-a<0-3>-s<0-1>` started. Not yet done:
  check the photographs are real 3D to the edges (Route 100 north of the interstate is near where Google's 3D
  ends), water check, draw view 0, tiles, look at it in a browser (slice 4).
- **Montpelier is the second island** (piece `montpelier`, 90 blocks: 24, 21, 24, 21; ground -140 to +135 m:
  downtown, the State House, Hubbard Park, the college hill). Render jobs `render-montpelier-a<0-3>-s<0-1>`
  started 2026-12-30. Same steps left as Waterbury; it is drawn only after Waterbury's first side has shown
  that an island's first block draws well.
- **Waterbury and Montpelier photographed and checked 2026-12-30.** All 81 and 90 renders exist. The height
  pictures show real 3D in every block of view 0 (6.8 to 15.6% of pixels step more than 2 m at Waterbury, 8.1
  to 13.8% at Montpelier), including Waterbury's north edge along Route 100. The water check pins nothing in
  either town in any view, as expected: the Winooski and the North Branch are left to the model. Both towns'
  photos are leaf-off (brown woods, green fields), unlike the summer green of the lake towns; Waterbury has a
  summer patch at its north-west corner. Look at how that draws on the first side.
- **Queued 2026-12-30** after Milton: waterbury views 0 to 3, then montpelier views 0 to 3, 30 hours each.
  Draw Waterbury view 0 and look at it before any other island side.
- **Slice 5 built 2026-12-30 (R6, R7).** The line under the title names the town under the middle of the
  screen and opens a list of every town with drawing (`viewer/towns.js`: name, where a jump lands, ground
  height, pieces, search box). A jump moves there with no flight and turns the map when the town is not drawn
  from the side on screen. A town appears in the list by itself once its tiles are in the manifest (on `?ext`
  while it is a preview). The place search asks about every town on the map. R7 needed no new code: each
  piece's tile layer is limited to its own box, and the test proves the gap between Waterbury and Montpelier
  asks for nothing. Inside one piece's box, tiles with no drawing are still asked for (and answer 404); that
  could be saved later with a block list per piece, as the main map has.
- **Colchester view 0 drawn 2027-01-01** by the laptop-free queue (44 blocks, 12.46 hours); tiles job
  `tiles-ext-colchester-a0` (preview, shown with `?ext`, until all four views are drawn and checked).
  View 1 drawn 2027-01-02 (45 blocks, 12.24 hours), tiles job `tiles-ext-colchester-a1`.
- **Not built yet:** slice 6 (names, cars, lights and building taps per town).

## The towns
Order as Morgan gave it, with the flat ones replaced if he says yes. Block counts are first rough boxes around
each centre, all four views; final outlines are set when each piece is added.

| Town | Blocks (rough) | Joins the map? | Ground vs the map's flat plane |
|---|---|---|---|
| Williston | 111 | yes, at South Burlington | about +100 m |
| Richmond | 127 | yes, through Williston | about +40 m |
| Waterbury | 81 | island | -40 to +210 m |
| Montpelier | 90 | island | -140 to +135 m |
| South Hero | 166 | yes, by the Colchester causeway | about 0 m |
| Milton | 200 | yes, up Route 7 from Colchester | about +50 m |
| Hinesburg (stand-in) | to measure | close to Charlotte and Shelburne | about +52 m |
| St. Albans (stand-in) | to measure | island | about -18 m |
| Barre (stand-in) | to measure | island; could join Montpelier | -130 to -167 m |

"Ground vs the flat plane" is the height in the map's single flat frame at Church Street. Far towns sit below
it because the Earth curves away (Montpelier's 160 m of real altitude reads as about -90 m).

## What is different about an island
A piece that touches drawn ground works today exactly as Shelburne did. An island breaks four assumptions:

1. **Where its blocks are.** `ext.region_px` projects the outline at height 0 and `_blocks` pads 600 px on the
   uphill side only. Ground 100 m above or 150 m below the plane lands up to about 560 px away from where the
   outline says, in either direction, so blocks can be missed.
2. **The join test.** `tests/test_ext.py` R3 requires every new block to be reached from the existing map.
3. **Drawing order.** `colab_run.outward` falls back to raster order for an island, so its first block is drawn
   with no finished neighbour. That is how downtown's first block was drawn, but it has not been tried at the
   edge of an extension run.
4. **Finding it.** The viewer opens on Burlington; an island tens of kilometres away is a long empty drag.
   Names, cars and night lights are built for one bounding box.

## Requirements
- **R1** Each piece may give a ground height. Its blocks are those the ground at that height, plus or minus the
  town's real relief, falls in. Test: for hand-picked spots in each town, at the town's lowest and highest
  ground, the block under the spot is in the piece, in all four views.
- **R2** Giving no height changes nothing: every existing piece keeps exactly its blocks. Test: totals
  `[116, 7, 137, 266, 181]` and the saved grid are unchanged.
- **R3** A piece is either joined or declared an island. A joined piece must still be reached from the map with
  no gap. An island must be one connected group of blocks in each view, and must not touch any other ground
  (otherwise it should have been joined). Test: property test over all pieces and views.
- **R4** Drawing an island starts from the block nearest its centre and works outward, so every block after
  the first has a finished side-neighbour. Test: for any connected island, every block in the order after the
  first touches an earlier one (property test with random connected shapes).
- **R5** A town's blocks never overwrite live blocks. Already tested for joined pieces; the same test runs for
  islands.
- **R6** The viewer has a "jump to" list of the towns on the map; picking one moves the view there and the
  link in the address bar reopens there. Zoom is not capped. Browser test: pick a town, see its tiles, reload.
- **R7** Empty space between islands costs nothing: no tiles are requested where no ground is drawn. Test:
  count tile requests while flying between two islands.
- **R8** Names, cars, night lights and building taps are built per town, not for one box that spans every
  town. Test: the built files hold streets for each town with overlays and none for the gaps between.
- **R9** Before any GPU hour on a town: its coverage test shows real 3D, all its photographs exist, and the
  water check (`blockdraw.water_plan` on CPU) shows lakes, rivers and marsh handled. Checked by hand per town
  and recorded in the Status block.

## Slices
1. **Joined towns first, no new code:** Williston and South Hero as ordinary pieces (outline, tests, render
   jobs), queued behind Colchester. Hinesburg too if Morgan says yes and it reaches Charlotte or Shelburne.
2. **Island outlines:** R1, R2, R3 in `ext.py` and `tests/test_ext.py`. Shared files, lands alone.
3. **Island drawing order:** R4, R5 in `colab_run.py`. Tell the queue thread if the notebook's arguments change.
4. **First island on the preview:** Waterbury, the nearest true island. Photograph, water check, draw view 0, build tiles,
   look at it in a real browser. This is the test of whether an island's first block draws well.
5. **Jump-to control and tile cost:** R6, R7 in the viewer, with the changelog entry.
6. **Overlays per town:** R8.
7. **The remaining islands** in Morgan's order, each going public when all four sides are drawn and checked.

## Shared files this plan touches
`pipeline/ext.py`, `tests/test_ext.py`, `data/grid_ext.json`, `viewer/ext-lite.json`,
`pipeline/remote/colab_run.py`, `viewer/app.js`, `queue/draw-queue.json`, `jobs/`.

## Risks
- **Drawing with no neighbour** may give an island a slightly different palette from the main map. Slice 4
  exists to see this on one view before spending hours on the rest.
- **Rivers at the far towns** (the Winooski at Richmond, Waterbury and Montpelier) are not at lake level, so
  they go through the inland-water path fixed in PR 81; check each on CPU first (R9).
- **Render distance.** The camera sees about 59 km along the view. Every town above is inside that; anything
  farther (Rutland, St. Johnsbury) is not.
- **Units.** Roughly 650 blocks for the six confirmed towns is about 215 hours and 390 units; the three
  stand-ins are not measured yet. Morgan's balance was 1,900 on 2026-12-29 and units expire after 90 days.

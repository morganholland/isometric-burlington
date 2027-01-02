# Tile drawing (the GPU step) and running it outside Vast.ai

- The whole R2 bucket is publicly readable at the r2.dev address (renders, LoRA, run logs, live tiles). Anything
  that only reads needs no keys. Only writes need the R2 keys.
- Past run logs in R2 answer most "how long / how much" questions: `runs/<job>/draw-a<angle>.json` has seconds and
  model calls per block (340 calls, about 290 s on an RTX PRO 6000), `runs/train-*/run.log` has the ai-toolkit commit.
- ai-toolkit is not on PyPI and its GitHub repo is outside this project's GitHub scope, so the build container
  cannot clone it. Its exact source and package versions can be read from the public Docker image
  (`ostris/aitoolkit:<tag>`) through the registry API: the layer after `COPY requirements*.txt` holds the
  requirements, the `git clone` layer holds the source, the `pip install` layer's `*.dist-info` names are the freeze.
- ai-toolkit imports `torchaudio` at import time (`toolkit/config_modules.py`) though its requirements do not list
  it: install torch, torchvision and torchaudio together.
- Its requirements pin `scipy==1.12.0`, which drags numpy back to 1.26. Never install them into an environment
  you share (Colab's own): build a separate one with `uv venv`, and pass the torch versions as a constraints file
  so the resolver keeps the torch you chose.
- On someone else's GPU runtime, install the same torch version and CUDA build the runtime already ships: that is
  the one build known to match its driver. PyPI's default torch wheel is CUDA 13 and needs a recent driver.
- `draw.py` (the rented-GPU drawing script, removed 2026-12) could not be imported off its rented machine (it opened an R2 client and read /root files at import). Code
  two runners share belongs in a module with no import-time side effects (`pipeline/remote/qwen.py`).
- A function default like `def f(get=fetch)` captures the function at definition time, so a test that patches
  `fetch` silently hits the real network. Default to `None` and look the helper up inside.
- The November OpenAI high-res trial drew 12 pictures and only 1 passed the automatic "nothing moved" check.
- Colab silently gives a smaller GPU when the one you picked is not free (a small notice says "connected to a L4").
  Print the GPU name first and design for the small one. Changing the runtime type does not replace a session
  that is already running: use Runtime > Disconnect and delete runtime first.
- The Qwen-Image 2.1 stack holds 20.8 GB with transformer, text encoder and VAE all loaded, so a 22 GB card fails
  on the first VAE call. One part at a time fits easily: text encoder + VAE 9.6 GB, transformer 7.1 GB, peak 9.2 GB
  while drawing. `.to("cpu")` and back works on the int8 modules. The conditioning for every window can be
  computed before sampling because the window positions are known up front. 53 GB of ordinary memory was enough.
- Speed on an L4: 3.7 s per 1024 px window call, so about 21 minutes per 4096 px block (an RTX PRO 6000 took 5).
- When a failure trace is truncated, keep its start: the last 2,500 characters of an out-of-memory trace were all
  torch internals and did not say whether encode or decode failed.
- Browser automation of a long Colab run: do not sit in wait loops (calls time out at 60 s); schedule a check and
  read the page text when it fires.

## Double detail on Colab (downtown, 2026-12-17)
- A full 4096 px block takes 23.5 minutes on an L4 with model parts staged one at a time, and the whole-block
  decode fits in 22 GB (peak was fine without the tiled fallback). Six blocks: 2 hours 20 minutes of drawing.
- An area's bounding box in the drawing's pixel grid is much bigger than the area looks on a street map (the view
  is sheared), yet it still came to far fewer blocks than a guess from "it is downtown": measure with
  `x2.blocks()` before quoting hours.
- Double detail is "the same camera at half the metres per pixel": 2x pixel coordinates are twice the ordinary
  ones, and tiles cut from them are simply the map's zoom level 1. No resampling, and they line up by construction.
- Tiles are cached for a year, so a redraw must never reuse a tile path: the tile kind is the run's name.
- The site ships its own copy of the bucket's manifest, taken at build time. Anything a job writes to the
  manifest is invisible until the next deploy.
- Colab Secrets switches are per notebook but did carry over to a second tab of the same GitHub notebook.
  Colab cannot tell us when it is done: `runs/<run>/progress.json` in the public bucket is what to watch.
- A reviewer subagent found real problems both times (a crash that would leave the progress file saying
  "drawing", storage key values able to appear in error text, a preview hidden behind a live entry). Worth its cost.
- Seen in the result: a few small blue, water-like patches among trees away from the lake. Not yet understood.

## Adding ground to the map (Shelburne, 2026-12-18)
- Google's 3D model is full photogrammetry well outside the city: Shelburne village, the Museum and Shelburne
  Farms (fields and woods included) all rendered in 3D. A `render` job with a few `centers` answers "is this town
  covered" for free in minutes; no public coverage list names towns this small.
- A `render` job's results only reach the bucket when the whole job ends, and one frame that never settles costs
  4 minutes twice. Three of 20 frames did that: the very first frame of the session (nothing loaded yet) and two
  late frames where the tile cache was full ("refused" never reached zero) after jumping between far-apart spots.
  `render_blocks` starts a fresh browser per block and retries, so block renders do not suffer from either.
- Quoting hours from circles around landmarks undershot by a fifth. Cut the town's real boundary to boxes and
  count blocks with the grid rule (`ext.blocks`) before giving a number.
- The live run's latents are all in the bucket (`latents/map2/`), so new ground can be drawn into the same run
  and pinned to the old edge: no second run, no seam handling.

- **A render runner can sit on one block for an hour and lose the whole shard (2026-12-19).** Charlotte, view 1:
  three runners each hung on their first block and the job's one-hour limit on the renderer raised, so none of
  their other blocks rendered and the log was empty. `run_render_blocks` now stops a block at 30 minutes, tries it
  once more, then skips it and reports it at the end. To start a failed job again, change its file (for example
  `"try": 2`): only changed job files run, and finished blocks are skipped.

- **The render camera has a depth range, and far ground falls out of it (2026-12-20).** `cameraFor` in
  `pipeline/render/page.js` puts the camera `dist` back along the view direction and sees `2 * dist` deep. Ground
  `s` metres north or south of the origin sits `0.866 * s` from the middle of that range in views 1 and 3 (east
  or west in views 0 and 2). At `dist = 20000` everything past 23 km was cut off: one view never settled
  ("this view uses no tiles"), the opposite view saved empty blocks without complaint. A much smaller file than
  its neighbours (6 MB against 30) is the sign of an empty block. `dist` is now 60000 and
  `test_r5d` checks every block of every piece.

## New ground as its own tile layer (2026-12-21)

- Showing a newly drawn piece did not need the whole view cut again. Cutting only the piece's blocks into
  their own pyramid and laying that layer over the map's tiles took 3 minutes for 30 blocks and joins without a
  visible line at the zooms checked in a browser (0, -2, -4). Blocks are 8 tiles wide, so at full size no tile
  is shared between old and new ground; only the smaller zoom levels overlap, and there both layers are
  partly see-through along the edge.
- The site ships its own copy of the bucket's manifest, taken when the site is built. A tiles job that changes
  the manifest shows nothing until the site is deployed again, so plan a deploy after the job, not with it.
- Colab asks for each secret once per notebook and the prompt gives up after a few minutes. Start the run only
  when the person can be at the tab five minutes later; after the first grant, later runs in the same notebook
  did not ask again.
- A drawn block is worth opening before spending more units: `drawn/<run>/a<view>/<bx>_<by>.png` is public.

## Wet ground becomes lakes (Charlotte, 2026-12-28; cause found 2026-12-29)
- Not the model's doing. The lake pin (`pipeline/remote/water.py`, `inland_water`) took a level valley floor of
  marsh for an inland lake: flat, bigger than 8 ha, dark. The texture veto (`water_like`) cleared most of it, and
  the leftover patches, where the scrub was teal rather than green, were pinned to flat style water. The giveaway
  in the drawing is a blue shape with 16 px stair-step edges.
- Fix: an inland surface must also be smooth (`INLAND_SD`: the median cell's brightness varies by less than 6;
  marsh is about 10, water 1 to 3). Surfaces within 3.5 m of the lake's level skip the test, so choppy
  Champlain carried high by a tile is still pinned. The test is per surface, not per cell: a pond joined to a
  larger marsh at the same level loses its pin with it, and the model then draws the pond itself.
- You can check any block for this without a GPU: `blockdraw.water_plan` needs only the block's colour and height
  renders from the public bucket. Overlay its weight on the render before drawing a rural piece.
- Catch it early: after the first view of a rural piece, look at the whole piece zoomed out (zoom -4) before
  drawing the other three views.
- Second false pin, same step (found 2026-12-30, Charlotte view 2, block `-90112_-12288`): smooth dull fields
  (ploughed, mown) on a gentle slope. The step looks for one 1 m height band that is big enough; ground that
  falls under a metre across several fields has such a band, and the fields pass the smooth and dark tests
  (median cell spread 5.9 against the limit 6). The drawn result is a blurred blue patch in the middle of a
  field, not a pond shape, because only the part of the field inside the band was pinned.
- Height cannot tell such fields from water. Two height tests were tried and thrown out the same day (spread
  under 0.15 m; share inside the fullest 0.2 m): both removed the pins of Arrowhead Mountain Lake and the
  Lamoille in Milton (a0 `-86016_-20480`, `-98304_-20480`), which the tiles carry over more than a metre, in
  steps, exactly like a sloping field. Measure a real lake before trusting a rule made from one false one.
- What does differ is look: lake cell spread 1.1 to 1.4 and blue (56, 69, 103); riffled river about 4, blue;
  fields 5.9, green-grey (69, 87, 79); marsh about 10. Rule now: spread under 3, or under 6 and blue.
- How to check a side for this without a GPU: run `blockdraw.water_plan` on the public renders with the test
  switched off and on, and compare the pinned cells per block (takes about 20 minutes for 67 blocks on CPU).
  Do it before drawing farmland, not after.

## Drawing with no laptop (Colab's command-line tool, proven 2026-12-29)
- A Colab session started with `colab new` + `colab exec` keeps running after the tool disconnects, for as long as
  its code is busy. Proof: 20 one-minute heartbeats, 18 of them after the GitHub job had ended, beside a live GPU
  run on the same account. Plan and rules: `docs/PLAN-laptop-off-runs.md`.
- On a GitHub runner the tool has no keyring. It reads the sign-in from `~/.config/colab-cli/token.json` and prints
  two keyring warnings on every command. They are noise; commands still return 0.
- `colab exec --timeout` ending the wait returns 124 and leaves the code running. Do not read 124 as a failure:
  check that the session printed its first line instead.
- Session names live only on the machine that made them. A later job must stop a session by its endpoint.
- This cloud container cannot reach GitHub's Actions API. Start the queue's workflow by merging a change under
  `queue/`, and read what it did from `runs/draw-queue/last.json` in the public bucket (with curl; Python's default
  client gets a 403).
- The tool gets an L4 only some of the time (2026-12, version 0.8.1): `colab new --gpu L4` answered "HTTP 503
  while allocating L4" three times over two days and then worked on the fourth try, half an hour after the third,
  while the browser got one in 30 seconds throughout. Treat a refusal as "try again later", not as broken, and
  never judge it from two tries in one evening. Prove a GPU start before building on it: our proof was CPU only.
- A start that takes is not a run that lasts: the queue's first L4 run reported "block 1" six minutes in and then
  vanished within 25 minutes, machine and all, with nothing in the bucket to say why. Say "it is drawing" only once
  a block has landed, and have an unattended run write its own state (`remote/tell.py`: `alive.json`, `ended.json`).
- Colab reclaims a machine about 20 minutes after the last client detaches, busy or not (two L4 runs, 2026-12:
  healthy minute reports, then silence at minute 20, no session left). A 20-minute proof cannot see a 20-minute
  limit: make a proof run longer than any limit you might be under. The tool only knows sessions made on the same
  computer; `drawqueue.adopt` rebuilds one from the account's list so a later job can attach.
  Proven 2027-01-01: with a job attached to a second idle kernel between checks, Colchester view 0 drew all 44
  blocks in 12.5 hours with no laptop.
- A new Colab machine can take more than two minutes to run its first line. Give a start five minutes before
  calling it failed, and do not make a failed start that was given back wait out the loading grace.
- GitHub's `schedule` trigger may simply not fire (it did not for four hours here). A workflow that must tick
  should ask for its own next run.
- Run names use the view number: Charlotte's third side is `charlotte-west-a2`, its fourth `charlotte-west-a3`.

## The model also paints smooth dark fields as water (2026-12-31)

- Charlotte view 3 was drawn with both lake-pin fixes, and roughly 10 to 15 of its 64 blocks still show a field
  as a pond. Checked three of the worst offline (`blockdraw.water_plan` from the public renders): no water plan at
  all, so the pin is innocent there. The drawing model itself turns a large, very smooth, dark green field into
  water, crisp ripples and all. Earlier "false pond" counts on views 0 to 2 therefore mix two causes.
- How to tell them apart: a pinned patch is blurred flat blue; a model pond has drawn ripples and a clean shore.
- Quick count without a GPU: compare each block's tiles (zoom -4) with its render shrunk to the same size and
  count pixels that are blue in the tiles but not in the render. Noisy near the real shore, good enough to rank.
- Measured later the same day on eight of the worst blocks: it is not only smooth dark green. The invented ponds
  sit on dull olive, brown and grey-green fields and even a brown lawn (cell brightness spread 2 to 16, so not
  smooth either), each bounded by a hedge or a track. No colour or smoothness rule on the render catches more
  than half of them without also catching fields that came out fine, so a pre-pass that "lifts dark fields"
  would have missed half and repainted thousands of good cells.
- The drawing is deterministic (noise is seeded by position), so drawing the same render again gives the same pond.
- What does separate them, after the fact: blue in the drawing, not blue in the render, not pinned lake or its
  shore, and either sloping (heights span over 1.5 m) or textured. `water.false_water` finds them from a finished
  drawing; `blockdraw.false_ponds` is the block-level call. A redo run now shows the model those cells repainted
  as plain meadow (`water.as_field`), from the first drawing and the latest. One tile at zoom -3 is exactly one
  block at 8 map pixels a tile pixel, so the same check runs over the public tiles without the big pictures.
- **Tried on a GPU 2027-01-01, two blocks, six ponds: four became meadow, two came back as ponds** exactly where
  the meadow green was painted. A flat patch of any colour reads as water to the model, so repainting the render
  cannot be trusted. Converted ones also came out flat or teal.
- What works instead needs no GPU: paint the pond over in the finished picture when tiles are cut
  (`pipeline/mend.py`, tiles job option `"mend"`). Water-blue and teal pixels of listed cells become the style's
  meadow green and keep the water's ripples as grass texture; trees and banks are not blue and roofs have red in them, so they stay. Paint only one cell past the listed ones: a wider reach ate real water next door.
- **Judging ponds by eye from the drawing is wrong about half the time, in both directions.** Ponds with banks,
  twin ponds, a cove beside the real lake: all looked real and all were fields in the render. And the render-based
  detector (`water.false_water`) missed about 40% (a sloping field is over its level limit). The reference that
  settles it is the USGS National Hydrography Dataset (free, `hydro.nationalmap.gov`, layer 12 waterbodies and 9
  river areas): place each drawn-water cell on the ground (pixel plus render height gives east and north) and look
  it up. Every spot check of "drawn water not in NHD" against the render was a field. `scripts/mend_masks.py`.
- Do not let mapped streams excuse a pond: the model floods stream hollows. Instead leave water four cells wide or
  less alone, and count the wetland inventory's marsh as wet (`fwspublicservices.wim.usgs.gov`, also has ponds the
  NHD lacks): without it the reedy mouth of Lewis Creek was painted green. OpenStreetMap is too thin for this (60 ponds in Charlotte against NHD's 495).
  But marsh is wet only where it joins mapped water. A pond drawn on marsh with no mapped water in it (under a
  tenth of its cells) is invented: wet meadow and wooded swamp look flat and dull in the render, which is exactly
  what the model turns into ponds. The first pass kept all of those and about 17 000 cells of false pond stayed.
- The model dots its ponds with lily pads: grey-green patches one to a few latent cells big, not blue, so painting
  only blue pixels leaves grey squares standing in the new meadow. `mend._pads` paints a grey patch only when every
  cell round it is painted pond and it is olive grey (green leads, blue trails): a road or bank runs out of the pond,
  a slate or plain grey roof is not olive, a tree is not grey, so those stay. Look at a
  mended pond at full zoom, not only at the block-sized tile, before promoting: the squares do not show at zoom -3.
- A merge to main builds the site before the jobs it carries have run. After a promote job, redeploy production
  or the live page keeps the tile index from before the promotion.
- Heights matter for placing a cell: 50 m of height moves it 190 map pixels up the picture. Use the `.h.png`.
- The detector's weak spot is real water nobody pins (rivers, small ponds, coves): the model draws its own shoreline
  over the bank, so a pond is judged by its middle (two cells in), lake pinned in the margin protects the shore inside
  the block, and missing heights mean "leave it". The level (1.5 m) and smooth (6) limits sit close to real rivers
  (a river that falls 2 m across a block, or choppy water, would be repainted), so a redo saves what it repainted to
  `runs/<run>/fields-a<view>/<x>_<y>.png`: look at it, and at the new drawing, before cutting tiles. The first
  drawing stays in `redo-backup/`. A pond search that throws is logged and the block is drawn unrepainted.

## Drawing a flawed block again (2026-12-31)
- `draw_block` already had a `skip` argument ("a neighbour waiting to be redrawn is bad"), so redrawing was a
  change to the run loop only: which blocks, in which order, and what counts as finished.
- "Finished" cannot be "its latents exist" for a redo, since they always do. The redo's own log is the record,
  and that is also what lets a second session carry on.
- A redo overwrites live pictures, so the first drawing is copied aside before the model touches the block, and
  never replaced by a later redo. Restoring is copying `redo-backup/<run>/a<view>/x_y.{png,pt}` back.
- A good neighbour that is not on the list still pins its edge strip, so a pond that crosses into a block you
  did not list stays at that edge. List whole clusters.
- Redo under a new run name and cut tiles under a new kind: hours and logs stay apart, and a year-long tile
  cache never shows the old picture.
- Most blocks have a negative x, and argparse reads `--redo -4096_0` as an unknown option. Pass `--redo=-4096_0`.
  The first test only tried a positive block; the reviewer found it.
- One redo name finishes a block once, for good. Trying the same view again needs a new round number.
- Drawing with no laptop, 2027-01-02: a session someone else opens on the account (here a T4 that kept returning under
  new names) stops the queue from starting the next side, silently, for hours. `runs/draw-queue/last.json` now lists
  the open machines under `"open"`; look there first when a side does not start. Ending such a machine needs the
  person's yes each time (`"end"` / `"end_hardware_once"` in the queue file, see queue/README.md).

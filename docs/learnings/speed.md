# Speed: measuring and speeding up the viewer

What was learned in the December 2026 speed hunt (plan and numbers: `docs/PLAN-speed.md`).

## Measuring
- The cloud container's headless Chromium has no graphics chip. Frame times and frames per second from it
  overstate a real device several times over (a "9 fps on a phone" reading was this, not the site). For
  drawing work use counts that do not depend on the chip: render passes and quads from a trace, frames
  drawn while idle, JavaScript time per frame from a CPU profile with the processor slowed.
- Loading is measurable: slow the network and processor through the DevTools protocol
  (`Network.emulateNetworkConditions`, `Emulation.setCPUThrottlingRate`), use a cold browser for every visit,
  serve the before and after builds side by side and interleave the runs. Serve them over HTTP/2 with brotli
  at quality 3, which is what Vercel does for the site's files; a plain local server flatters big files.
- Build with `TILE_BASE=https://pub-9c551c98dab048f484c2c7e896e92cc0.r2.dev ./build_site.sh` to measure with
  real tiles. A pull request's Vercel preview is built the same way and is the quickest real-browser check.
- Playwright is at `/opt/node-tools/node_modules/playwright`; link it into `node_modules/` (never
  `playwright install`). A script outside the repo cannot import it: run scripts from a folder that has the link.
- To cut the connection in a test, wait until the map exists first (`.leaflet-pane`); cutting at "commit"
  loads nothing in either build and proves nothing.
- The preview's `/api/flights` can answer "upstream 429" when several test browsers share the container's
  address. That is the plane services' rate limit, not a bug in the branch.

## What moved the numbers, and what did not
- Order beat size. Asking for tiles first and everything else after (gates in `viewer/later.js`) cut the first
  full screen of map on a slow phone from 7.2 s to 4.4 s. Preloading tiles from the page head, and long cache
  lifetimes for the site's files, measured within noise.
- A second agent told to disprove each idea removed about half of them, and corrected numbers on the rest.
  Ideas that "obviously" help (cloud shadows at quarter size) changed three quarters of the pixels for no gain.
- Leaflet asks for tiles the moment a layer is added, around wherever the map is looking then. `showAngle()`
  added the new side's layer before moving the view, so every turn fetched tiles for the wrong place (a third
  of the download on a phone). Move the view first, then add layers.
- A filter that changes nothing still costs a pass: the tile pane's day-time filter was the identity. Check
  computed styles for `filter`, `opacity` and `transform` that work out to "nothing".
- `new Intl.DateTimeFormat(...)` costs six times what using one does. Make formatters once.
- Background work should follow `visibilitychange`, `online` and `pageshow`: stop when hidden, ask at once on
  return, and guard against two asks at a time and two timers.
- `viewer/transit.json` is read by four pipeline scripts, so its shape must not change. To shrink what is
  served, pack a copy in `build_site.sh` (`scripts/pack-transit.mjs`) under a new name and have the packer
  refuse anything it cannot give back exactly.
- Renaming or reshaping a served data file strands pages left open on the old script (the retry code will
  fetch the new file with old code). Give the new form a new name and keep serving the old one.

## Tests
- For anything with timers use `page.clock.install()` and `fastForward`; `runFor` fires every timer on the way
  and made one test take three minutes. Step second by second when the claim is "one rhythm, not two".
- Hide and show a page in a test by redefining `document.visibilityState` and dispatching
  `visibilitychange`; for "opened hidden" do it in `addInitScript`.
- A test that waits for a gate must hold the thing the gate waits for (route the request and answer it
  later), or it passes for the wrong reason.
- Two branches that each add a test before the same line conflict on cherry-pick, and joining both sides by
  hand can drop the closing lines of one test: run `node --check` on the test file after resolving.
- Merging a pull request into main deploys production on Vercel by itself, about half a minute later.

## Per-frame work (round 2)
- Profile before guessing: the biggest single cost per frame was not drawing at all but a point-in-outline
  test walking a 200-point outline for every car. Sorting the outline's edges into bands once made it 14x
  quicker with the same answers. Look for "small" helpers that are called once per moving thing per frame.
- A proposer's numbers depend on the hour it measured at (more cars at rush hour). The second agent, at a
  quieter hour, saw half the gain. Quote the range and say what the scene was.
- A speedup that keeps a copy of something (a spare canvas, a cache) needs a rule for when the copy is thrown
  away, and a test that breaks the rule on purpose. The night-lights copy was parked for that reason.
- To prove "same pixels" without the old build in the test suite, record what the layer asks the canvas to do
  (wrap its context in a Proxy) and compare with the values worked out from scratch.
- Run a new random (fast-check) test many times before trusting it: the banded region test passed 8 million
  hand-picked points from two agents, then the committed property test found a crash on its second full run
  (an outline 5e-324 tall made the band arithmetic give NaN). Not reachable with real outlines, but the
  red test was right.

## Round 3
- The delta-packing recipe (viewer/timetable.js, viewer/names.js) is the cheapest reliable win for any JSON of
  coordinates: whole-number steps, each kind of number in its own list, exact round trip enforced at build,
  served under a new file name so pages left open keep the old one. streets.json is the next candidate
  (estimated 158 to 95 KB, not built).
- Splitting a file into pieces fetched on demand trades bytes for pop-in. The proposer's own test edit ("one
  test needed a longer wait") was the tell: with the original wait the test was red, because windows arrived
  after the lamps. Treat any test edit in a speed patch as a claim to attack first.
- Pieces that depend on an index from another file (offsets, running totals) break for a page left open across
  a deploy. Each piece must stand alone.

## Rounds 4 and 5
- Packing numbers as text characters (viewer/packed.js) beats digits-and-commas JSON on the wire by a third to
  a half after the server's compression, but it moves cost to the phone's processor: unpacking took 40% longer
  than JSON.parse. It only pays on files fetched on the way to something visible on a slow connection. A file
  fetched on a tap (buildings.json) got slower end to end on a fast connection and was left as it is.
- A decoder for a packed file must refuse rubbish. The first version turned a stray character into numbers and
  would have drawn lights from them; the second agent found it by cutting a list in half. Test with a damaged
  file, not only with a missing one.
- Python writes `-0.0` for small negative heights; a packer that insists on whole numbers must treat it as 0.
- A hot loop that returns a fresh `[x, y]` list per point is worth rewriting to write into a typed array:
  placing 194,674 night lights went from 728 ms to 414 ms of script on a slowed phone, same bits. Keep the old
  plain functions and test the quick ones against them bit for bit (`Object.is`), and test the class that calls
  them too: a reviewer's deliberate fault in the caller passed every test until the caller itself was checked.
- When to stop: each round's best win was about a tenth of the one before (seconds, then tenths, then
  hundredths). That shrinking, not an empty round, was the signal that the hunt was done.
- Merging from a thread works with `gh api -X PUT .../pulls/N/merge -f merge_method=squash -f sha=<head>` after
  `.../pulls/N/ccr/ready_for_review`; production deploys by itself about a minute later.

# Drawing on top of the map

- **Each view looks straight down a compass direction** (headings 90/180/270/0, 30 degrees down), and Burlington's
  streets run close to the compass. So a wall either faces the camera flat-on or is edge-on: a lit window can be
  a plain upright rectangle, and a car on a street is seen from the side or from above its nose or tail.
- **The projection is linear.** screen = origin + scale * (E*e + N*n + U*u), with E, N, U from `enuToPx` of the
  unit vectors. Work those out once a frame instead of calling Leaflet per point.
- **`inRegion` is expensive** (the drawn region's outline has ~800 corners). Ask once per static point and keep
  the answer (see `Points.inRegion` in `viewer/lights.js`). Asking for 12,000 windows a frame cost 10 ms.
- **Stacking.** Leaflet's map pane is one stacking context at z-index 400. A canvas that must sit under the street
  names goes in its own pane inside the map (tint 250, glow 300, ink 450) and is pinned to the screen in `pin()`.
  Canvases fixed at z-index 401 (cars, buses, planes) sit above every pane, names included.
- **Match the drawing's cars.** Plain boxes looked wrong next to the painted cars. A rounded outline, a dark ink
  line and a darker cabin made the moving cars read as part of the drawing.
- **Hide what is behind a building.** The pipeline works out, per street piece and view, the stretches a building
  stands in front of; check the car's nose and tail, not its middle, or half a van shows on a roof.
- **A canvas with another site's image cannot be saved.** The tile bucket sends no CORS headers, so the snapshot
  fetches tiles again through `/tiles/` on our own address (a Vercel rewrite). The local test server has no such
  path: there a snapshot has no drawing in it, only the layers.
- **Sorted points stored as differences compress to half the size** (lights.json: 756 KB -> 367 KB gzipped).

## Tests
- Playwright's `page.clock.setFixedTime` stops `Date`, and Leaflet's `flyTo` never finishes with a stopped clock.
  Jump with `map.stop(); map.setView(..., { animate: false })` in such a test.
- Simulated things take the hour from `offsetMs` (cars and buses), so a test can pick rush hour or 3 am.
- A seeded random source in the test (see `tests/traffic.test.mjs`) found two real spacing bugs in the cars that
  hand-picked cases would not have.
- The local environment needs `ln -s /opt/node-tools/node_modules/playwright node_modules/playwright` and
  `pip install shapely pyproj` before `npm test`.

## Things that move in world units (fireworks, Champ, holiday lights)
- **Leaflet rounds screen points to whole pixels.** Working out the screen size of one metre from two points a
  metre apart gives 0 or 1. Measure each axis over a kilometre and divide (`basis()` in `viewer/moments.js`).
- **Real sizes vanish when zoomed out.** A 60 m firework burst is a few pixels at the opening zoom. Draw such
  things at a minimum screen size around their centre, and say in the code that it is deliberate.
- **Height pushes things over the land.** In this 30-degree view a point 200 m up is drawn well above the shore,
  so fireworks launched on the lake burst over Battery Park. That is correct for the camera, not a bug.
- **A canvas change applies after both feeds answer if they share one `await`.** Apply each weather feed as it
  arrives, or a slow NWS answer holds up the snow.
- **CSS transitions make computed opacity lag.** A test reading an element's opacity right after a change sees
  the start of the fade; wait for the value.
- **A layer near the bottom of the screen can sit under the first-visit hint card.** Tests that click on the
  map should dismiss the hint and pan the target to the middle first.

## Testing with the real drawing
- Building with `TILE_BASE=https://pub-9c551c98dab048f484c2c7e896e92cc0.r2.dev ./build_site.sh` puts the real
  tiles in local screenshots, which is the only way to judge how an overlay looks. Two existing tests (cars at
  rush hour, snapshot) fail in that mode on main too; CI builds without tiles, so run the suite that way.
- Open-Meteo's free API is limited per address per day and the cloud container's address is often over it.
  Tests answer for it with `page.route`.

## The About page's before-and-after picture
- The raw Google renders are public on the tile bucket at `renders/a<angle>/<bx>_<by>.png` (4096 px blocks),
  and level-0 tiles `map-v1/a<angle>/0/<tx>/<ty>.webp` are 512 px, so tile (bx/512 + i, by/512 + j) is the same
  pixels drawn. A pair lines up exactly with no warping: crop both the same, scale both the same.
- An invisible `<input type=range>` stretched over a picture is not a touch slider: iOS only moves a range by
  its thumb, and Chrome snaps the value to wherever a finger lands, so scrolling past moves the cut. Keep the
  range for keyboard and screen readers (`pointer-events:none`), drive dragging with Pointer Events on the frame,
  `touch-action: pan-y`, and start a touch drag only once sideways movement wins.
- Real touch in a Playwright test: `ctx.newCDPSession(page)` and `Input.dispatchTouchEvent` start/move/end in
  an iPhone device context; this produces both pointer events and native page scrolling.
- Test the cut by what is drawn (computed `clip-path`, knob position), not the CSS variable the script writes.
- Numbers on a page drift from the data: test them by recomputing from the same files the map uses.

## Turning a map pixel back into a place
- A map pixel is a ray, not a point: at 30° down, guessing the ground 40 m too low puts the spot ~70 m off
  (u·cot 30°). Use the one shared `GROUND_U` from `viewer/geo.js` everywhere a pixel becomes lat/lon (turning,
  search pins, corrections), and test against a known place at that height, not a round trip at u = 0.
- Analytics strips the map position from every URL; an event that is *about* a place (a correction) has to be
  let through on purpose (`stripHash` keeps only that event's `link`). `window.__isoEvents` records props before
  PostHog's `before_send`, so only the unit test in `tests/track.test.mjs` covers the stripping.
- Cards that float over the map should be one at a time; Escape order breaks as soon as two are open.
- On phones don't focus a text box when a card opens if the person first has to move the map: the keyboard
  comes up and covers it. Text boxes need 16px text or iOS zooms the page on focus.

## Links that carry data (visitor lists, 2026-11-23)
- Global keyboard shortcuts must skip every text-taking element, not just `input[type=text]`: an `<input>` with no type attribute slipped past and typing "r" turned the map. Test typing with `keyboard.type`, never `page.fill` (fill sends no keydown events).
- A link meant to show a set of things should not also carry a view (`x/y/z`); otherwise it opens wherever its maker was looking. Boot fits to the things only when the link names no view.
- When fitting the map around pins, pad on the side the card covers. Decide "phone sheet vs side column" with the same `matchMedia` width the CSS uses; guessing from the card's measured width failed because the phone sheet stops short of the controls column.
- Cap the encoded length of anything stored in a link (~8 KB) and say so when a link fails to decode: chat apps and texts truncate long links silently.

## The Amtrak train (2026-11-23)
- Amtrak's GTFS has no `shape_dist_traveled`: measure the shape yourself and project each station onto it.
  The shape is sparse (27 points inside the map) but its points sit on the curves, so it follows the track well.
- Amtrak's shape has a 2 km straight chord past Red Rocks that put the train 40-65 px off the drawn rails.
  Overpass (OSM) is blocked from the container, but the US DOT "North American Rail Network Lines" ArcGIS
  service is reachable: filter to Amtrak trackage rights, sample the shape every 10 m and snap it on.
  That data stops ~200 m short of Union Station's platform; Amtrak's own shape covers the last stretch.
- The map's street heights in `viewer/labels.json` are the same ellipsoid heights the bus shapes use, but
  take one only when the street is within ~40 m and interpolate between: the nearest street can be 300 m away.
- Park an overnight train where and how the morning train starts (on the departing shape, facing out), or it
  jumps and swaps ends at departure time.
- A train at the very start of its track would hang its coaches off the end: move the whole consist up the
  track until it fits, which also leaves it standing at the platform.
- Constant speed between stations puts the evening train on the map only from about 9:14 pm (Ferrisburgh is
  well south of the drawn area); tests pick times from that, not from the station times alone.

## Tapping a building (2026-11-23)
- A tap on a drawn roof is not over the building's lot: the lot under the tap's ground point is
  1.73 × (height) metres behind. Guessing a few fixed roof heights and taking the first lot that answers fails
  downtown, where lots touch: the Hilton's roof gave the parking garage behind it. What works is real footprints
  with heights, walked down the line of sight from the top, first footprint tall enough wins
  (`viewer/buildings.js` `hitBuilding`). Test it on known tall buildings from all four sides, not just on
  "the points fall under the pixel".
- Overpass is unreachable from the cloud VM, but the same OpenStreetMap buildings (with `height` and
  `building_levels`) are on ArcGIS Online as "OpenStreetMap Buildings for North America" (services6, owner
  smoore_osm), paged 2,000 at a time. Footprints delta-encoded in half-metres are 1.1 MB raw, 380 KB gzipped:
  fine to fetch on the first tap, not on page load. Official heights (VCGI HEIGHTFT, FEMA USA Structures) are
  mostly empty here.
- VCGI parcels stack one identical polygon per condo unit, so `features[0]` is one arbitrary person's unit:
  strip the unit and name the building.
- `.catch(() => null)` on each upstream turned an ArcGIS outage into "nothing here" cached for a week. Let a
  source failure throw its own error type and give it a one-minute cache.
- Leaflet fires `click` for each half of a double-click: delay the tap action ~300 ms and cancel it on
  `dblclick`/`zoomstart`. A tap that closes an open panel should only close it.
- A function keyed by exact coordinates can be called with endless near-duplicates that miss the CDN cache;
  refuse more than 5 decimals so the client's rounding is the only form.
- Once a tap waits (a delay, a first-time download, a lookup), everything that used to happen at tap time has to
  be re-checked when the answer lands: the person may have opened another card, pressed Escape or zoomed out
  meanwhile. Cancel the timer and bump the sequence number in the one close function, and drop the answer if
  anything else is open by then.

## The About page redo (2026-11-23)
- **`srcset` with `1x, 2x` divides `naturalWidth` by the density.** When a 2x screen picks a `1440px` `2x` file,
  the browser reports `img.naturalWidth === 720` (CSS pixels), not `1440`. Check `img.currentSrc` to prove a
  retina browser actually loaded the 2x candidate.
- **In-page anchor jumps break a `history.back()` "Back to the map" shortcut.** Clicking `#story` or `#support`
  pushes hash entries onto browser history, so `history.back()` only steps to the previous section instead of
  returning to the map. Only intercept `a[href="./"]` with `history.back()` when no `hashchange` happened on the
  page and `location.hash` is empty; otherwise follow `./` normally.
- **Pick the angle that looks down the street.** In angle 0 (looking east), buildings along the west side of
  Church Street partially hide the brick pedestrian mall and a nearby construction lot sneaks into frame; angle 3
  (looking north) looks straight up Church Street Marketplace toward the Unitarian Church.

## "The tiles did not load" reports
- **Check the compass in the screenshot before hunting a loading fault.** New ground is drawn one view at a time,
  so turning from it to a view it has not reached shows an empty map, or the stepped edge of the old map, which
  looks exactly like tiles that failed. The compass arrow names the view (north left, down, right, up = 0 to 3);
  compare it with the manifest's `ext` and `ext_preview` keys. `rotate()` now says so with a note.
- A random run of turns, zooms and drags against the real tiles, asking each Leaflet layer whether every tile it
  wants in view is `loaded`, left none stuck. Tiles outside the drawn outline answer 404 by design.

## Overlays on new ground beside the map
- **One question decides where every overlay may show:** `onMap(a, x, y)` in `viewer/app.js` (the map's own
  ground, or a piece this visitor is shown in this view). A piece's tile box is a rectangle and much bigger than
  its ground, so the test uses the piece's ground outline (`viewer/ext-lite.json`), not the box.
- **The places list is not view-bound**, so it needs its own rule (offered if the place is on shown ground from
  any side), and it must be asked again after the manifest arrives: `labels.json` can load first.
- **The data scripts each had their own edge.** `labels.py` has a lat/lon box, `buildings.py` another,
  `streetlife.py` keeps only what is near the drawn region, and `transit.py` a fourth box. Widening one box did
  nothing visible until all were found. `ext.WITH_OVERLAYS` now names the pieces the region check adds.
- **Rerunning the scripts months later barely moved the old ground** (9 of 1,180 street lines changed), so a
  full rerun is safe; compare old and new files before committing to see it.
- **Overpass mirrors come and go.** On 2026-12-23 mail.ru answered 504 and overpass-api.de did not connect from
  the cloud container; `overpass.openstreetmap.fr` worked and is now first in the list.
- **Check a place's coordinates against OpenStreetMap by name, not from memory**: a one-line Overpass name query
  returned all six Shelburne places, two of them 400 m from where I would have put them.
- **An independent review caught what the tests did not:** airfield lights and beacons had no ground test at all,
  so widening the data box lit a grass airstrip and a radio beacon for every visitor. When a data box grows, list
  every kind of thing the file holds and ask of each one where its edge is.
- **Anything seeded on a running count reshuffles when data is added.** Lamp positions were seeded on the number
  of street pieces so far; adding Shelburne moved nearly every lamp in Burlington. Seed on the thing's own id.


## Widening the data box again (Essex, 2026-12-25)
- `runs/labels-cache/*.json` holds the Overpass answers by name, not by box. After changing `BBOX`, delete those
  files or the rerun silently reuses the old area (the street count not moving is the tell).
- The old boxes were tighter than the map: `labels.BBOX` stopped at -73.13 and 44.54 while the public ground
  runs to about -73.123 and 44.548, so streets wholly east of that line had no names or lamps. Widening the box for new ground fixes that on
  the public map too, and the About numbers test catches it. Update the page to the new count; do not narrow the
  data to keep an old number.
- Keep each widened file lean with an old-edge rule (`OLD_EAST`): beyond the old edge keep only what touches the
  map or a piece in `WITH_OVERLAYS`. Without it labels.json grew by 200 KB of names nobody is shown.
- A street's rank was the best way of that name anywhere in the box, so a wider box changes ranks on the old
  map (Essex Junction's Maple Street made Burlington's a main road). Ranks are now counted apart inside and
  outside the old box; after any widening, diff the ranks of unchanged lines against main and expect zero.
- Key anything that widens for new ground (the search box) on that piece being shown, not on "any piece shown".

## Widening the data box south (Charlotte, 2026-12-31)
- The old-edge rule is now a whole box (`OLD_BOX` in `labels.py` and `buildings.py`), not one edge: outside it
  keep only what touches the map or a piece in `WITH_OVERLAYS`. A new town in any direction only moves `BBOX`.
  Proof it changed nothing: with the old cache and old box the rewritten rule gave the same streets and areas.
- `streetlife.ORIGIN` was `BBOX`'s corner, so moving the box south would have shifted every packed lamp and
  road. It is now a fixed point. Anything packed as offsets needs an origin that does not follow the box.
- Rebuilding fetches today's OpenStreetMap, so old ground changes a little each time (here: 13 street lines
  redrawn, about 20 with different hidden stretches, 1 more lamp on the About page). To tell real change from
  noise, compare by name and points. `43` against `43.0` is noise: a file someone rewrote with JavaScript drops
  the `.0`, and 700 lines looked changed for that reason alone.
- Places belong in `data/places.json`. Two Charlotte places had been typed straight into `viewer/labels.json`
  and would have vanished on this rebuild. One had the ferry dock 2 km north of the real slip: check a place
  against a named street end before trusting it.
- An area's label sits in the middle of its bounds. For the whole of Lake Champlain that is a field in
  Charlotte, and it only showed up once the box reached it. Areas taller than half a degree are now skipped.
- Every box has to move together. The reviewer found `viewer/lists.js` still had the old one, so a shared list
  of Charlotte spots opened as no list. Search for the old numbers (`44.35`, `-73.05`) across `viewer/` and `api/`.
- A far rank must count only ways that are kept. A Commerce Street in Hinesburg, never shown, made Williston's a
  main road until the rank loop moved below the keep rule.
- Pick the changelog thumbnail by looking at it: the first choice (the village, view 0) showed the false ponds.

## Lists that drop down from a card (jump to a town, 2026-12-30)
- A card inside a card loses its frosted backing: `backdrop-filter` on the child only sees the parent, so the
  map shows straight through. Make the list its own fixed card beside the header, not a child of it.
- A jump to a far town must not fly: `flyTo` zooms out and asks for tiles all the way. `setView` with
  `animate: false` asks only for the town it lands on.
- **Two different heights, easy to mix up.** `latLonToPx(a, lat, lon, h)` takes metres above the ellipsoid
  (altitude less 29 m). `pxToEnu` and `enuToPx` take metres above the map's flat plane. Near Burlington the
  two are the same number; at Montpelier they are 131 and -116, because the Earth curves away. A town keeps
  `h` in `viewer/towns.js`, and the plane height comes from `llaToEnu(lat, lon, h)[2]`. The first version of
  the jump mixed them and still passed a test that only asked "inside the town's outline": test the exact
  pixel, and test a full turn at the farthest town.
- With the shared `GROUND_U` a turn at Montpelier lands about 700 m away and a search pin about 140 m off.

## Rebuilding the bus timetable for new ground (2026-12-31)
- The feed changes shape between releases: GMT's feed of 29 Dec 2026 gives arrival times only at timepoints
  (4,683 of 30,860 stop rows). `transit.py` dropped every untimed stop, so the output looked right (same trip
  count) but was a sixth of the size. Compare the count of timeline values with the file being replaced, not
  only trips and routes.
- Open-Meteo's elevation API answers 429 after a few hundred points from the cloud. `transit.py` now takes its
  first-guess heights from the terrain tiles `labels.py` caches (`labels.elev`), which is also a closer first
  guess (median 1.2 m from the measured road, was 3.2 m).
- Build in two steps so the live map never shows unmeasured heights: write the draft to `data/`, merge a
  `transit_heights` job with `"input": "data/<draft>.json"`, then copy `runs/<job>/transit.json` from the
  bucket over `viewer/transit.json` in a second PR. The job reads new-ground blocks named in `ext.WITH_OVERLAYS`.
- `labels.py`, `streetlife.py` and `buildings.py` set their height offset from the median of bus-route points,
  so a new timetable can move every name, lamp and window height on their next rebuild. This time the median
  moved 4 cm (-1.15 to -1.11 m); check it again when routes change a lot. Route points off the map keep the terrain
  guess, so each adds a zero to that median (101 of 1,242 here, about 10 cm of bias): measured-only would be better.
- To see a bus where you want it in a browser test, set `__iso.buses.offsetMs` so the bus clock lands on a time
  a trip passes that point (work it out from the trip's timeline and the shape's distances).

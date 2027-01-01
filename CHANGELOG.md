# Changelog

All notable user-facing changes to [Isometric Burlington](https://isoburlington.com/) are recorded here and in the **Changes** section of [`viewer/how.html`](viewer/how.html) (newest first).

## 2027-01-01

- **Charlotte's ponds on marsh are meadow again**: second pass of the pond mending. A drawn pond on mapped marsh (wet meadow, wooded swamp) with under a tenth of its cells on mapped water is now listed as invented too (`scripts/mend_masks.py`, `LONE`); about 17 000 more cells, mostly in view 1. The grey lily patches the model dots its ponds with are painted too (`mend._pads`). Tiles kind `ext-charlotte-west-a<view>-4`.
- **Charlotte's invented ponds are fields again**: the drawing model turned some fields into ponds. `scripts/mend_masks.py` lists every drawn pond the USGS National Hydrography Dataset and the US wetland inventory do not know (131 of 266 blocks), and the tiles are recut with those painted as meadow (`pipeline/mend.py`, tiles kind `ext-charlotte-west-a<view>-2`), in all four views.

## 2026-12-31

- **Buses to Shelburne village and Essex**: `viewer/transit.json` rebuilt from GMT's feed of 29 Dec 2026 with the box widened to the new ground (`pipeline/transit.py`); route 6 now runs to Shelburne village and route 4 on from Five Corners to Essex Center (five weekday trips), at road heights measured from the new blocks (job `transit-h3`). Stops the feed gives no time are timed by distance.
- **Six places in Essex**: Five Corners, Essex Junction Station, the Champlain Valley Exposition, GlobalFoundries Fab 9, Memorial Hall in Essex Center and the Essex Experience join the hand-picked places (`data/places.json`, rebuilt into `viewer/labels.json`).
- **Names and night lights in Charlotte**: Street names, street lamps, lit windows, simulated cars and building taps now cover the Charlotte lake side (data boxes in `pipeline/labels.py`, `buildings.py` and `api/building.js` widened south to 44.25; `charlotte-west` added to `ext.WITH_OVERLAYS`). The two Charlotte places moved into `data/places.json`, the ferry dock pin moved to the end of Ferry Road, and a stray "Lake Champlain" label on land is dropped.
- **Charlotte from all four sides**: Charlotte lake side view 3 (64 blocks) promoted from the `?ext` preview to the live map; the lake side is now drawn in every view.
- **Live Vermont sky & water alchemy, 1929 Trolley History, Brass Loupe, Peephole Duel, Snowplow Scramble, Night Owl stamps & Two-Way Lake Effect Portal**: Added the edge-cached `/api/vermont-live` endpoint aggregating NOAA SWPC Kp aurora curtains, USGS Winooski River discharge and Lake Champlain temperature/level, NOAA NDBC Colchester Reef mid-lake wind, and CelesTrak ISS orbital flyovers with honest Live vs Simulated badges, plus SunCalc Moon-Path reflections, the April 8, 2024 Total Solar Eclipse (`#m=eclipse`), and a UTC-synced Marching Lake-Effect Squall Wall (`#m=squall`). Added two-way Lake Effect portal upgrades (time/mood/season/moment passthrough, Drop a Bottle/Crate link builder, and incoming `&gull=<b64>` 30s looping gull flight ribbons), Peephole Duel (`#peep=<b64>` Daily + Create-a-Crop), Snowplow Scramble (`#storm=YYYYMMDD` 90s OSM-graph blizzard plow toy), 1929 Trolley & Disappearing City (`#y=1929` archival time machine with vintage yellow streetcars and 8 clickable sepia newspaper pins), Midnight Burlington Night Owl vignettes & `localStorage` stamp card (`#m=arthop`, `#m=firepits`), real Sun-Dial cast shadows plus a draggable circular Brass Time-Slice Loupe (Winter, Night, 1895), and stereo-panned Web Audio winter lake ice chirps and close-zoom downtown folk plucks.

## 2026-12-30

- **Fly as a Gull bridge & close-up street sharpness**: Upgraded the header Fly as a Gull control (with 44px+ mobile touch targets and zero overlap) to open Lake Effect (`flyburlington.com`) at the exact WGS84 lat/lon of the current map center across all four angles, and added a crisp high-zoom vector street detail overlay (`viewer/closeup.js`, toggleable in the Layers panel) that fades in smoothly when zoomed close to render painted zebra crosswalks, stop bars, lane centerlines, curb edges, illustrated parked cars, and sidewalk planters aligned to OpenStreetMap street geometry with building occlusion and day/night/winter lighting.
- **Charlotte from a third side**: Charlotte lake side view 2 (67 blocks, drawn with the marsh fix) promoted from the `?ext` preview to the live map; view 3 follows.
- **Architectural Era map, Daily Challenge hunts, mobile polish & Ride-Along upgrades**: Moved the Historic Era and height overlays into a normal-blended pane for daytime clarity and loaded 10,259 matched City of Burlington assessor parcel build years (with honest labeling for surrounding towns); added a mobile thumb-friendly tools drawer with 44px controls and non-clipping footer; added Daily Challenge and themed Scavenger Hunts with local streaks and best scores; added a one-click Ride-Along launcher (bus, train, plane, boat) with smooth camera damping across all four angles; extended shareable links and Postcard Studio to carry scrubbed time, season, weather, and Ride-Along; added Winter holiday lights on Church Street, drifting fog banks, and reduced-motion-safe storm lightning; added coordinate-aware `Fly BTV` links and `/api/buses` prep behind `SWIFTLY_API_KEY`.
- **Jump to a town**: The line under the title names the town under the middle of the screen; pressing it lists every town with drawing (Burlington, Shelburne, Essex, Charlotte today) and picking one moves the map there, turning it if the town is not drawn from the side on screen. The list grows by itself as towns go public, and the place search now covers every town on the map.

## 2026-12-29

- **Charlotte from a second side**: Charlotte lake side view 1 promoted from the `?ext` preview to the live map; views 2 and 3 follow as each is drawn.
- **Living world, time & season controls, Ride-Along, soundscape, guided tours & Postcard Studio**: Added an interactive time-of-day scrubber and seasonal atmosphere presets (including live-sky, golden hour, foliage, and winter snow), Ride-Along tracking for GMT buses, Amtrak, and BTV planes, an optional procedural Burlington ambient soundscape, guided walking/sightseeing tours, a Postcard Studio frame/caption exporter, faster local-first search, smoother tile harmonization, and a header link to sister game Lake Effect (`flyburlington.com`).
- **Shelburne, Shelburne Point, Essex & Charlotte go live**: Promoted Shelburne (all 4 views), Shelburne Point (views 0 and 2), Essex Junction / Essex Center (all 4 views), and Charlotte lake side (view 0; views 1–3 still drawing) from `?ext` preview to the live map, with street names, simulated cars, night lights, building records, and Shelburne landmarks. Extended place search bounds to cover Charlotte.
- **Faster, more reliable tile loading & Lake Champlain bay gap filled**: Routed `r2.dev` tiles on Vercel through the same-origin `/tiles` HTTP/2 CDN edge cache (`public, max-age=31536000, s-maxage=31536000, immutable`), fixed the `retryTiles` timer-cancellation bug and staggered batch retries, shipped a per-angle block bitmask so empty border tiles are skipped instead of requesting `404`s, and filled the open-water Lake Champlain bay gaps seamlessly beneath the tiles.

## 2026-12-27

- **Eleven speed and reliability upgrades**: Load map tiles before street names, buses, cars, and night lights; delta- and text-pack bus timetables, street names, road networks, and night lights; fetch only on-screen tiles when rotating; recover tiles and data automatically after dropped connections; drop identity day-time CSS filters; cache clock formatters; optimize per-frame car/region checks and night-light projection; pause weather/plane polling while the tab is hidden.

## 2026-12-18

- **Downtown Burlington at double detail**: Redrew the downtown core (Battery St to South Union St, Pearl St to Maple St) at 11.5 cm/px (zoom level 1) in the default view.

## 2026-11-23

- **Amtrak, building records, visitor lists & corrections**: Added Amtrak's Ethan Allen Express on its timetable at Union Station, tap-a-building public records (address, use, year built—never owners or values), shareable visitor lists under ★, and the "Something wrong here?" correction pin.
- **Seasonal & local moments**: Live snow depth turns the map white; July 3 & New Year's Eve waterfront fireworks; Church Street holiday lights; and Champ surfacing in Lake Champlain.

## 2026-11-13

- **Street life, night lights & sharing**: Simulated cars driving OpenStreetMap streets, street lamps and lit building windows at night, plus share-view links and downloadable map snapshots.

## 2026-11-11

- **Crisp names, paper grain & landmarks**: OpenStreetMap street, neighbourhood, park, and water labels drawn crisp at any zoom, zoom-responsive paper grain, and hand-picked places (★).

## 2026-11-10

- **Launch at isoburlington.com**: Full Burlington, South Burlington, and Winooski drawn from four isometric views with real sunset lighting, live NWS weather, GMT buses on timetable, and live ADS-B planes.

## 2026-11-09

- **First test renders**: Initial test pictures of downtown Burlington, UVM, and Winooski from Google 3D Tiles.

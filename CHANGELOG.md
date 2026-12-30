# Changelog

All notable user-facing changes to [Isometric Burlington](https://isoburlington.com/) are recorded here and in the **Changes** section of [`viewer/how.html`](viewer/how.html) (newest first).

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

# Isometric Burlington: Next Elevate Improvements

## Status
- State: Complete (verified via 182/182 npm test + desktop/mobile Playwright robot playtester)
- Branch: `feat/next-elevate` (base: `feat/elevate-site`)
- Scope: Phase A quick fixes, Core loop depth, Living world upgrades, and automated Playwright visual/robot QA

## Requirements

1. **Era overlay daytime visibility and honest source labeling**
   - Move `#heights` out of `.leaflet-glow-pane` (`mix-blend-mode: screen`) into a normal-blended pane below `#labels` so architectural era tints and height tints show clearly in daytime and nighttime.
   - Populate `viewer/eras.json` from Burlington's public ArcGIS parcel records if reachable (`scripts/fetch-eras.mjs`), or keep the model fallback and make `#era-source` and `#about` plainly distinguish real City of Burlington parcel years from estimated district years in neighboring towns (or plainly state "Estimated historic district model, not parcel records" when unmatched).
2. **Mobile polish (`390x844`)**
   - On narrow viewports (`<= 640px`), collapse the tall right-hand utility stack into a single thumb-reachable `Tools` toggle menu while keeping essential map controls (zoom, rotate/compass, Tools) always reachable and at least `44x44px`.
   - Shorten the first-visit `#hint` so the map remains clearly visible on phones.
   - Prevent the bottom status/credit bar from clipping `Imagery © Google` off the right edge at `390px` width, and eliminate any overlap between `#layers` and `#search`.
3. **Share link completeness and Postcard Studio / OG card**
   - Preserve backwards compatibility for all existing hash parameters (`a, x, y, z, t, m, l`).
   - Add optional URL hash state for scrubbed time (`sc`), season (`se`), weather (`w`), and active Ride-Along (`f`) so shared links and postcards open to the exact view, angle, time, season, weather, or ride-along.
   - Update `viewer/index.html` and `api/og.js` cleanly so Postcard Studio share links carry full state and `/api/og` stays valid and tested.
4. **Daily Challenge and Themed Scavenger Hunts**
   - Add a date-seeded Daily Challenge mode (`dailySeedForDate`) in `viewer/hunt.js` so every visitor on a given Burlington date gets the same 5-clue challenge, with completion state and streak stored in `localStorage` (no accounts).
   - Expand `HUNT_CLUES` with themed hunt decks (All Burlington, Waterfront & Lake, Downtown & Hilltop, Winooski & Beyond including Shelburne/Essex/Charlotte landmarks), best score tracking in `localStorage`, and a shareable result scorecard that includes a direct challenge URL.
5. **Ride-Along polish**
   - Add a one-click Ride-Along launcher inside the Layers/Tools menu or bar so visitors can immediately ride an active bus, Amtrak train, live plane, or Lake Champlain boat without hunting tiny moving dots on canvas.
   - Smooth Ride-Along camera motion across all four map angles and display route/line name plus next stop or heading details in `#follow-bar`.
   - Allow shared links (`f=...`) to launch straight into a Ride-Along.
6. **Seasons as systems and weather drama**
   - Make `Winter` season mode also light Church Street holiday strings (with a clear "illustrative" note in Layers and About).
   - Enhance `viewer/fx.js` with drifting lake-hugging fog banks in fog mode and occasional soft lightning flashes in storm mode, strictly respecting `prefers-reduced-motion`.
7. **Live buses code path behind `SWIFTLY_API_KEY` flag**
   - Add `api/buses.js` reading `process.env.SWIFTLY_API_KEY` only (never hardcoded). When unset or unavailable, return `{ live: false }` cleanly and keep GMT timetable buses plus the honest "timetable, not live GPS" label active.
8. **Coordinate-aware Bridge to Lake Effect**
   - Update the `Fly BTV` link so it passes the current map center latitude/longitude when clicked, staying safe if Lake Effect ignores unknown query params.
9. **Automated Robot Playtester and Visual QA**
   - Add a Playwright robot playtester test/script verifying desktop (`1280x800`) and mobile (`390x844`) zero console errors, no UI overlaps, `>= 44px` mobile controls, and full interaction across Era overlay, Daily Challenge, Ride-Along, Postcard Studio, and Seasons.
   - All existing and new tests in `npm test` must pass without weakening or skipping any test.

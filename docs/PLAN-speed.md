# Plan: a faster map

## Status (2026-12-27)
Finished: eleven speed-ups, the last one (11) merging. Three agents measured the live site (first load, drawing, background work and cost), two more
tried to disprove every idea, and only the survivors are built, one small PR each with before and after numbers.
Nothing here costs money or needs an account.

How the numbers are taken: a headless Chromium with the network and processor slowed through the DevTools
protocol, a cold browser for every visit, before and after builds served side by side over HTTP/2 with the
same compression Vercel uses, real tiles from the bucket, runs interleaved, median [range]. "Slow phone" is
1.6 Mbit/s, 150 ms, processor slowed 4x, 390 x 844 screen. The test browser has no graphics chip, so frame
times from it overstate a real device: for drawing, counts that do not depend on the chip (render passes,
frames drawn) are the evidence.

| Win | State | Before | After |
|---|---|---|---|
| 1. The drawing first | live (PR 51) | slow phone: whole first screen of map 7.2 s, names 6.8 s | 4.4 s, 5.7 s |
| 2. Recover after a dropped connection | live (PR 52) | 10 s without a connection: 12 of 12 tiles still blank 20 s after it is back, names and buses gone until a reload | 0 of 12 blank, names and buses back |
| 3. No filter pass over the map by day | live (PR 53) | 28 render passes | 27, same pixels |
| 4. One clock formatter, not one per call | live (PR 54) | 75 µs a call in Chromium (50 in Node), 2.5 calls a frame | 12 µs (4 in Node) |
| 5. Planes and weather wake with the tab | live (PR 55) | planes up to 70 s late after an outage (120 s at worst); 12 weather requests an hour from every hidden tab | at once; none |
| 6. Smaller bus timetable file | live (PR 56) | 119 KB on the wire (556 KB to read) | 32 KB (334 KB), the same timetable |
| 7. A turn fetches only what ends up on screen (round 2) | live (PR 57) | slow phone, one turn: 11 tiles, 1137 KB, 3 of them off screen; screen complete in 7.2 s | 8 tiles, 769 KB, 5.1 s (live: 11 tiles, 1106 KB to 8 tiles, 749 KB) |
| 8. Less work every frame: cars, the region test, the clock (round 2) | live (PR 61) | script time a frame, map at rest, processor at full speed: day 1.72 ms, night 2.26 to 2.58 ms (slowed 4x: day 5.5 to 7.8, night 8.9 to 13.8) | day 1.26 to 1.41 ms, night 1.71 to 1.94 ms (slowed 4x: 4.1 to 5.5, 6.3 to 7.3); same pixels |
| 9. Smaller street names file (round 3) | live (PR 63) | 158 KB on the wire; slow phone: names shown at 6.50 s [6.47 to 6.57] | 93 KB; 6.23 s [6.05 to 6.25], the same names |
| 10. Night lights placed without a throwaway list per light (round 5) | live (PR 64) | phone, processor slowed 4x, first night view: 701 ms of script [559 to 765], the two longest stalls 375 and 319 ms; first turn at night, longest stall 361 ms | 394 ms [344 to 398], stalls 213 and 175 ms; 182 ms; the same pixels |
| 11. Streets and night lights travel packed (round 4) | PR 65 open | on the wire: streets 157.6 KB, night lights 613.6 KB; slow phone: lights on at night after 10.10 s, first car by day about 0.4 s later than after | 79.1 KB, 452.6 KB; 8.98 s (6 runs each, no overlap); the same streets and lights. Costs: unpacking takes longer on the phone's processor (streets 31 to 46 ms, lights 103 to 144 ms, slowed 4x), and nothing is gained on a fast connection |

Dropped after checking: cloud shadows at quarter size (changes 74% of pixels, no gain), preloading tiles from
the page head (no gain, later first paint), long cache lifetimes for the site's files (within noise), skipping
bus redraws (only helps in a state few visitors are in). Round 2 also measured and dropped: serving the site's files compressed harder (Vercel compresses them itself), loading fonts later (a visible flash), taking the `?ext` outline out of the script (0.07 s). Survived checking but not built: cutting buildings.json into small squares so the first building tap answers 2 s sooner; about 9 of 117 visits a month tap a building, and it adds 240 files to every deploy. The patch is described in the round 2 notes of the thread. Also survived but not built: keeping the still night lights on a spare canvas so a blinking beacon does not repaint them all (saves about 0.4% of one processor core at night, costs 5 to 21 MB of memory and a cache that can go stale). Round 2 found no memory leak (11 minutes and 552 moves: 22.9 MB to 23.0 MB). Round 3 (a fresh look at the hidden tab, dragging, taps, first load after PR 51, bad connections, tile requests and the plane service) found nothing big left in drawing or background work: a hidden tab does 1.6 ms of work a minute and asks for nothing, 48 turns leave memory flat, no tile is asked for that does not exist. It found the names file above, and one idea that survived only with changes and is not built: fetching the night window lights in strips (lights at night 3 s sooner on a slow phone, 11.7 s to 8.5 s, but no fewer bytes, 39 more files a deploy, and a turn at the instant the lights first appear shows lamps without windows for 1 to 2 s, which is a visible change). The corrected patch is described in the thread. Also measured and dropped in round 3: the lights canvas riding the map during a night drag (not the same pixels), re-ordering lights.json (614 to 505 KB at best). Left for Morgan: saving a picture downloads every tile on screen a second time (5.5 s, 733 KB); reading them from the page instead (1.5 s, nothing downloaded) needs a setting on the tile bucket at Cloudflare. Round 4 (loading and bytes again) proposed packing the streets, the night lights and the building outlines as text. The second agent kept the streets and the lights (win 11) and threw out the buildings: the file is smaller (but only asked for on a building tap) and the tap answer got slower on a fast connection (1.04 s to 1.39 s). It also made the unpacking refuse a damaged file instead of drawing from it. Round 4 also weighed loading the visit counter after the buses, cars and lights: quicker first screen, but more short visits go uncounted, so it is left for Morgan. Round 5 (taps, memory, bad conditions) found win 10 and nothing else worth a PR: 15 minutes of use left memory flat (37.2 MB to 38.3 MB), there are no retry storms on a dead connection, a hidden tab is idle, taps cost 60 to 160 ms of script. Two small patches (first building tap, names while dragging) were below the bar and are not built. Stopping rule: rounds 4 and 5 each returned one small win and no big one, wins were shrinking by an order of size each round, so the hunt stops here rather than after two strictly empty rounds. Left for Morgan: the tile address (r2.dev is the
bucket's development address, with no cache and a rate limit; a proper one needs the domain's DNS at
Cloudflare), and whether planes should be drawn where they are now rather than up to 15 s behind.

## Requirements
The drawing first (PR 1)
1. The page carries the tile manifest, so the first tiles are asked for without a request for it.
2. The names file is asked for only once the first screen of tiles has arrived; buses, the train, cars,
   lights, planes and the visit counter only once the names have arrived (or failed).
3. A view with no tile on its way (nothing drawn, or none of the main drawing in view) waits for nothing.
   Nothing waits longer than 8 seconds for tiles, or 8 more for the names.
4. What happens before the visit counter starts is sent when it does, with the time it happened. A visit that
   ends before then is not counted.
5. The surveys add-on of the visit counter (54 KB, unused) is not downloaded.

Recovery after a dropped connection (PR 2)
6. A tile that fails is asked for again after 4 and 15 seconds while it is still on the map, once more when
   another tile gets through, and once each time the browser is back online or the page is shown again. A
   tile that keeps failing is asked for three times by the clock, not without end.
7. The names and the bus timetable are tried again after a failure (5, 10, 20, 40 seconds, then only when
   the connection is back or the page is shown again). The buses wait only for the first try at the names.

No filter pass by day (PR 3)
8. With no night and no snow (as the stylesheet sees them, to three decimals) the drawing carries no colour
   filter; with any, it carries the same filter as before.

One clock formatter (PR 4)
9. The Burlington clock gives the same date, weekday and second as one worked out from scratch, for any
   run of times, the hours around clock changes included.

Planes and weather wake with the tab (PR 5)
10. When the page is shown again or the connection is back, planes are asked for at once: not before
    their first turn behind the map, not within ten seconds of the last ask, never two asks at a time. A
    page opened hidden asks when it is first shown. An ask with no answer in 15 seconds counts as failed.
11. A hidden page asks for neither planes nor weather. Shown again, or back online, with no weather from the
    last ten minutes, it asks at once (ten seconds apart at most).

Smaller bus timetable (PR 6)
12. The served timetable (site/timetable.json, packed by build_site.sh) unpacks to exactly
    viewer/transit.json, which stays as it is for the pipeline and is still served under its old name for
    pages left open from before. The viewer reads either form.
13. A timetable the packed form cannot hold exactly (a sixth decimal, half a second, a new field in a trip)
    fails the build instead of being rounded.

A turn fetches only what is on screen (PR 7)
14. Turning the map asks for exactly the tiles of the new side that touch the screen: none around the place
    the old side was looking at.

Less work every frame (PR 61)
15. The test for "is this point on the drawn ground" (`viewer/inpoly.js`) gives the same answer as a plain
    walk round the outline for every point and every outline, corners and edges included.
16. The Burlington clock gives the same answer as a fresh reading of the time zone for any instant, asked in
    any order, at the turn of the hour, across clock changes and before railway time.
17. Every car body is painted in the shade for the light it is in: by day, after dark and back again, each
    paint on the canvas is the one worked out from scratch for that light.

Smaller street names file (PR 63)
18. The served names (site/names.json, packed by build_site.sh) unpack to exactly viewer/labels.json, which
    stays as it is for the pipeline and is still served under its old name for pages left open from before.
    The viewer reads either form. Names the packed form cannot hold exactly fail the build.

Night lights placed quickly (PR 64)
19. The quick projection of a run of points (`llaToEnuInto`, `pxProjector` in viewer/geo.js) gives the same
    numbers to the last bit as `llaToEnu` and `enuToPx`, in all four views, and the lights' own list of points
    (`Points` in viewer/lights.js) holds exactly what the plain functions give for the real lights file.


Streets and night lights travel packed (PR 65)
20. The served street network and night lights (site/roads.json and site/glow.json, packed by build_site.sh)
    unpack to exactly viewer/streets.json and viewer/lights.json, which stay as they are for the pipeline and
    are still served under their old names for pages left open from before. The viewer reads either form.
21. Numbers or shapes the packed form cannot hold exactly fail the build. A packed file that is cut short or holds a character or number
    that cannot be ours stops the unpacking: no cars or no lights, and the rest of the map carries on. (A
    changed character that is still a valid one is not detected, as a changed digit in the old files was not.)
22. The build still serves streets.json and lights.json unchanged beside the packed files.

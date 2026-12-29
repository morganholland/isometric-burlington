# Getting OpenStreetMap data from the cloud container

- Of the public Overpass servers only `maps.mail.ru/osm/tools/overpass` answers from the container
  (overpass-api.de resets the connection, the others are blocked). It is often overloaded: most requests come
  back `504` within a second, and about one in five gets through. Keep asking every few seconds for 10 to 20
  minutes; do not give up after a handful of tries. Ask for buildings in four quarters.
- Everything fetched is kept in `runs/labels-cache/` (not in git), shared by `pipeline/labels.py` and
  `pipeline/streetlife.py`, so a rerun needs no network.
- OpenStreetMap has almost no street lamps mapped here and few building heights. Lamps are placed along streets
  by street class; heights are guessed from the footprint (`building_height` in `pipeline/labels.py`).
- Heights in the pipeline's `enu()` are a flat approximation good for hiding tests only. Files for the viewer
  carry latitude, longitude and height, and the viewer converts them exactly (`llaToEnu`).

# Does Google have real 3D for a town? Measure it, do not eyeball it

Found 2026-12-29 while testing towns for `docs/PLAN-more-towns.md`.

- A coverage job (`{"type":"render", ...}`) reporting "rendered, nothing empty" does not prove 3D. Outside the
  Burlington area and the I-89 corridor, Google serves a flat aerial photo draped over terrain. It renders fine
  and looks plausible at a glance, but there are no building or tree shapes, and the drawing method needs them.
- The test: each frame has a height picture `frames/<x>_<y>.h.png`, height = (R<<16 | G<<8 | B) / 100 - 200 m.
  Count pixels whose height differs by more than 2 m from the pixel 4 to the right or below. Real 3D on land
  gives 5 to 15% of pixels; a flat photo gives about 0%.
- Water and open fields also give about 0%, so test at least two spots with buildings or woods per town and
  judge them together.
- Results that day. Real 3D: Colchester, Williston, Richmond, Waterbury, Montpelier, South Hero, Milton,
  Hinesburg, Jericho, St. Albans, Barre, Grand Isle. Flat: Vergennes, Stowe, Middlebury, Bristol, Morrisville,
  Ferrisburgh, Waterbury Center and the road toward Stowe.
- What would make the next thread faster: run the coverage test and this count before measuring or quoting a
  town. Three of the first nine towns Morgan was offered turned out to be flat.

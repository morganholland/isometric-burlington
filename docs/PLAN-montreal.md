# Plan: add Montreal (later)

## Status (2026-12-29)
- **Morgan decided 2026-12-29:** Montreal goes in the drawing order "on its own map", after the rest of Charlotte,
  Colchester and the other nine towns. That answers decision 1. Nothing is built, rendered or drawn yet.
- **Working defaults until Morgan says otherwise:** decisions 2 to 5 below, at their recommended answers. He has
  not spoken to them. A new domain is still new money and still needs its own yes.
- **When:** last in the order, probably some weeks away. The towns use Colab and the shared map files until then,
  so slice 0 waits for a gap between drawing runs and go-lives (see "Order against other work").
- **Background drawing:** Morgan also asked for drawing to run without his laptop staying on. That is being worked
  out for the towns; Montreal uses whatever that becomes, and "What only Morgan can do" below changes with it.
- **Not yet measured:** every block count below is a rough figure from ground area. Slice 1 replaces them with
  real counts before any hour is quoted as firm.

## The short version
Montreal should be **its own map, built by the same code, not a piece joined to the Burlington map.** Start with
the centre (Old Montreal, downtown, Mount Royal, the Plateau), which is about the size of the Shelburne job:
roughly 120 blocks, 47 Colab hours, 90 Colab units, no new money. The real cost is not drawing time. It is a
one-time piece of engineering (teaching the code that there can be two cities) and one honest unknown: whether a
drawing model taught on Burlington draws glass towers well. A free test answers that before anything is committed.

## Why it cannot simply be joined on
Shelburne, Essex and Charlotte were added by growing the existing map outward. That does not work here:

1. **Distance.** Montreal is about 117 km north-north-west of Church Street. Drawing the land in between would be
   thousands of blocks of farmland (the whole of Charlotte's lake side is 266).
2. **The map is flat and the earth is not.** The whole map hangs off one flat sheet pinned at Church Street
   (`ORIGIN` in `pipeline/geo.py`). At 117 km the real ground has curved away about 1 km below that sheet, so
   buildings would be drawn in the wrong place and at a tilt. The furthest ground drawn so far is under 25 km out.
3. **The render camera.** It was already moved back once (to 60 km) so Charlotte's southern edge at 25 km would
   not be cut off. Montreal is far outside it.
4. **Street grid.** Montreal's streets run about 55 degrees off true north. With Burlington's four views every
   Montreal street would sit on an awkward diagonal. A map of its own can turn its views to match its streets,
   so the default view looks from the river up to the mountain.

So Montreal gets its own flat sheet pinned in Montreal, its own four views, its own blocks, tiles and overlays.

## Decisions for Morgan
Numbered so they can be answered by number. "Yes" takes the recommended answer.

1. **Own map or joined?** Decided 2026-12-29: its own map. Same code and same site design.
2. **Where does it live?** Recommended: at `isoburlington.com/montreal` while it is a preview, and decide the
   final address at go-live. A new domain (for example an "iso Montreal" name) is the only thing in this whole
   plan that costs new money, about 15 dollars a year, so it needs a separate yes.
3. **What ground first?** Recommended: "Centre" in the table below. It holds what people look for first and is
   the same size as a job already done.
4. **Views.** Recommended: default view first (river at the bottom, Mount Royal at the top), look at it, then
   the other three. Same as Shelburne.
5. **Language.** Recommended: street and place names in French, as they are signed; the site's own buttons and
   notes stay English for now, with a French switch as a later slice.

## Size and cost (rough, to be measured)
One block covers about 0.94 km by 1.88 km of ground. Counts below are ground area divided by that, plus a third
for ragged edges (the Shelburne estimate from circles came in a fifth low; this allows for that). Hours use the
measured 23.5 minutes a block on a Colab L4; units use Shelburne's real rate (about 1.9 an hour).

| Piece | What is in it | Blocks, one view | All four views | L4 hours | Colab units |
|---|---|---|---|---|---|
| **Centre** (recommended first) | Old Montreal and the Old Port, downtown, Mount Royal park, the Plateau and Mile End, Griffintown, Parc Jean-Drapeau, about 40 km² | 30 | 120 | 47 | 90 |
| **Central boroughs** | adds Westmount, Outremont, Côte-des-Neiges, the Sud-Ouest, Verdun, Rosemont, Hochelaga and the Olympic Park, about 130 km² in all | 100 | 400 | 155 | 300 |
| **Whole island** (not recommended) | all 500 km² plus a band of river | 450 | 1,800 | 710 | 1,350 |

For scale: Shelburne was 116 blocks and 35.6 hours of drawing; Essex core was 137 and 54.6.
In calendar time the Centre is about a week of the Mac staying awake, as with Shelburne.

**Money:** none, under the standing rule (no spend beyond the Claude subscription; Colab units Morgan already has
are allowed). Renders run free on GitHub Actions (the repo is public), tiles sit in the free Cloudflare bucket,
the site is on the existing Vercel project. The only possible spend is a domain name (decision 2).

## What is known and what is not
| Question | Answer today | How sure |
|---|---|---|
| Does Google's 3D model cover Montreal? | Expected yes for the whole island; it is a major city. | Not tested. A free render test settles it in minutes (slice 1). |
| Will the Burlington-trained drawing model draw Montreal well? | Unknown. It has never seen 200 m glass towers, a stadium, big bridges or rows of triplexes with outdoor stairs. | The main risk. Tested for about one Colab hour in slice 2, before any real run. |
| Water | The lake code fits one flat lake level. The St. Lawrence slopes, has rapids at Lachine, and the canal has locks. The model already turns small ponds into big lakes in Charlotte. | Needs work; size unknown until the dry run. |
| Storage | The free bucket allows 10 GB. A render is about 30 MB a block, so 120 blocks of renders alone is about 3.6 GB. Today's use has not been measured. | Measure first (slice 1). If tight: delete renders once drawn, or use a second free bucket. |
| Licences | Google's 3D tiles and the drawing model's research licence both keep this a non-commercial hobby project. | Same as today. A bigger city means more eyes on it; that does not change the rule. |

## Slices and requirements
Each slice ends in something Morgan can look at or a number he can trust. Tests first, as for Shelburne.

### Slice 0: two cities in one codebase (engineering, no drawing, free)
- R1 A city is a named set of settings (centre point, four view headings, outline, lake or river, tile root):
  `burlington` is today's values exactly, `montreal` is new. No pipeline or viewer file hard-codes Church Street.
- R2 Every existing Burlington test passes unchanged and the live site's files are byte-for-byte the same. This
  slice must be invisible to visitors.
- R3 The viewer opens a city from the address (`/montreal`), with its own tiles, names and bounds.
- R4 Montreal's centre point and view headings are chosen so the default view looks along the street grid from
  the river to the mountain (about 305 degrees; measure from Saint-Laurent Boulevard).

This is the cross-cutting change. It lands alone, before anything builds on it.

### Slice 1: outline, coverage test, real numbers (free)
- R5 Coverage test: a render job with about 20 centres across the island (downtown towers, Old Port, the
  mountain, the Olympic stadium, a bridge, a triplex street, the river) shows full 3D with no empty frames.
- R6 The Centre is cut to real boundaries and its blocks counted with the grid rule, per view. The table above
  is replaced by measured numbers, and Morgan is told them before slice 3.
- R7 The bucket's current size is measured and the Centre's renders, drawn blocks and tiles are shown to fit in
  the free 10 GB, or the plan says what gets deleted to make room.
- R8 A 200 m tower is drawn whole: a block's margins and the camera depth cover it at ground and roof height.

### Slice 2: does it draw well? (about one Colab hour)
- R9 Two blocks are drawn as a test and looked at by Morgan: one downtown (towers), one on the Plateau (rowhouses
  and trees). Kept out of the live bucket paths.
- R10 The river dry run (no GPU) masks the St. Lawrence, the canal and the Old Port basins and leaves parks,
  pools and the mountain's lake as they should be.
- **Stop point.** If towers come out badly, the choices are: accept it, draw downtown at double detail, or teach
  the model again on Montreal pictures. Teaching again used a rented GPU last time, so it breaks the no-spend
  rule unless it fits on Colab. That is Morgan's call and its own decision card.

### Slice 3: draw the Centre, default view (about 12 Colab hours)
- R11 Drawn on Colab into a new run for Montreal, started from the centre outward, with the existing 10 hour
  pause; going past it needs Morgan's yes, as before.
- R12 Tiles are cut to a preview address only. A real-browser check shows the map turning, zooming and loading.

### Slice 4: the other three views (about 35 Colab hours)
- R13 Each view drawn, cut and checked in turn; the map turns through all four without gaps.

### Slice 5: make it feel like Montreal
- R14 Street and place names in French from OpenStreetMap; building taps; cars; night lights.
- R15 About ten hand-picked places with notes, drafted for Morgan to edit: for example Notre-Dame Basilica, the
  Mount Royal cross and the Kondiaronk lookout, Habitat 67, the Olympic stadium, the Jacques-Cartier bridge,
  the Farine Five Roses sign, Jean-Talon Market, Schwartz's, the Biosphère.
- R16 Live weather from Environment Canada (free, no key) instead of the US weather service; planes around
  Montreal's airport from the same free source as today.
- R17 Transit: STM buses on the timetable first (open data). Live bus positions need a free STM developer key
  that only Morgan can request; the metro is underground, so it shows as stations, not trains. The REM, which
  runs above ground, is a later extra.
- R18 Local moments, later: the summer fireworks at La Ronde, the bridge lights, the lit cross.

### Slice 6: go live (on Morgan's word)
- R19 Final address decided (decision 2), About page and changelog entry, link between the two maps, analytics
  separate per city, real-browser check on a phone and a desktop.

## What only Morgan can do (when it starts)
- Say go, and answer the five decisions.
- Keep the Mac awake with Chrome open for the Colab runs, and press Colab's "Grant access" for the keys if it asks.
- Look at the two test blocks (slice 2) and the preview before it goes live.
- Later and optional: request a free STM developer key for live buses; buy a domain if he wants one.

## Shared files this will touch
Slice 0: `pipeline/geo.py`, `viewer/geo.js`, `pipeline/render/page.js`, `pipeline/job.py`, `pipeline/tiles.py`,
`pipeline/ext.py`, `pipeline/remote/colab_run.py`, `viewer/app.js`, `build_site.sh`, `vercel.json`. Later:
`pipeline/labels.py`, `streetlife.py`, `buildings.py`, `transit.py`, `viewer/sky.js`, `viewer/planes.js`,
`api/flights.js`, `data/places.json` (or one per city), `viewer/how.html`, `README.md`.

## Order against other work
Finish what is in flight first: Charlotte's remaining views, Shelburne and Essex going live, and the next towns
Morgan picks. Slice 0 changes the same files those jobs use, so it should start only when no drawing run or
go-live is mid-way.

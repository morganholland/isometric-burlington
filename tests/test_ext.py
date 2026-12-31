"""Extensions: new ground added to the map at normal detail (docs/PLAN-shelburne.md)."""
import hashlib, io, json, sys, types
from pathlib import Path

import pytest
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
import geo, ext  # noqa: E402

B = geo.BLOCK
BASE = [{tuple(b) for b in a["blocks"]} for a in json.load(open(ROOT / "data" / "grid.json"))["angles"]]
# places each piece exists for: lat, lon
SPOTS = {
    "shelburne": {"village green": (44.3806, -73.2276), "Shelburne Museum": (44.3745, -73.2305), "the Inn": (44.3936, -73.2716),
                  "Farm Barn": (44.3952, -73.2585), "Coach Barn": (44.3860, -73.2680), "Route 7 north of the village": (44.4050, -73.2180)},
    "shelburne-point": {"Shelburne Point": (44.4280, -73.2430), "Shelburne Shipyard": (44.4380, -73.2440)},
    "essex-core": {"Five Corners": (44.4906, -73.1110), "the fairgrounds": (44.4936, -73.1260), "Essex town centre": (44.5075, -73.0790),
                   "Essex Center": (44.5120, -73.0590)},
    "charlotte-west": {"the ferry landing": (44.2807, -73.2920), "Charlotte village": (44.3098, -73.2610), "Mount Philo": (44.2783, -73.2160)},
    "colchester": {"Bayside Park": (44.5460, -73.2165), "Colchester village": (44.5437, -73.1480), "Severance Corners": (44.5270, -73.1850),
                   "Malletts Head": (44.5660, -73.2300), "the bay's north shore": (44.5770, -73.2150),
                   "the causeway": (44.5670, -73.3090)},
    "williston": {"Taft Corners": (44.4480, -73.1120), "Maple Tree Place": (44.4455, -73.1050), "Williston village": (44.4375, -73.0685),
                  "Route 2 between them": (44.4420, -73.0880)},
    "south-hero": {"South Hero village": (44.6455, -73.3040), "Keeler Bay": (44.6550, -73.2950), "the island end of the causeway": (44.5870, -73.3330),
                   "the west shore": (44.6300, -73.3350)},
    "richmond": {"Richmond village": (44.4040, -72.9940), "the Round Church": (44.3990, -72.9990), "the I-89 exit": (44.4170, -73.0040),
                 "Route 2 toward Williston": (44.4150, -73.0400)},
    "milton": {"Milton village": (44.6390, -73.1100), "Checkerberry": (44.5990, -73.1370), "Route 7 north of it": (44.6220, -73.1250),
               "the north end of the village": (44.6600, -73.1150)},
    "waterbury": {"Main Street": (44.3378, -72.7562), "the railway station": (44.3352, -72.7528), "the state offices": (44.3330, -72.7590),
                  "the I-89 exit": (44.3420, -72.7480), "Route 100 north of the interstate": (44.3528, -72.7402)},
    "montpelier": {"the State House": (44.2625, -72.5806), "State and Main": (44.2601, -72.5754), "the college green": (44.2560, -72.5700),
                   "National Life": (44.2550, -72.5870), "the Hubbard Park tower": (44.2690, -72.5830)},
    "hinesburg": {"the village on Route 116": (44.3290, -73.1105), "the high school": (44.3420, -73.1170),
                  "Commerce Street": (44.3370, -73.1110), "Lantman's corner": (44.3262, -73.1108)},
    "st-albans": {"Taylor Park": (44.8109, -73.0832), "the railway station": (44.8115, -73.0865), "the hospital": (44.8040, -73.0760),
                  "the high school": (44.8180, -73.0780), "Main Street south": (44.7990, -73.0850)},
    "barre": {"City Hall Park": (44.1970, -72.5020), "the Old Labor Hall": (44.2005, -72.5060), "the auditorium": (44.2010, -72.4950),
              "North Main Street": (44.2080, -72.5150), "South Main Street": (44.1880, -72.4960)},
}
ISLANDS = [n for n, x in ext.EXTENSIONS.items() if x.get("island")]
NAMES = list(ext.EXTENSIONS)
WATERBURY = [17, 22, 20, 22]
NINE = "983bc8ca3bd0d04e"
MONTPELIER = [24, 21, 24, 21]
STAND_INS = {"hinesburg": [18, 15, 24, 15], "st-albans": [15, 14, 15, 16], "barre": [22, 19, 23, 19]}


def before(name, a):
    """Blocks that exist before this piece is drawn: the live map and every piece listed ahead of it."""
    have = set(BASE[a])
    for n in NAMES[:NAMES.index(name)]:
        have |= {tuple(b) for b in ext.blocks(n, a)}
    return have


def test_the_pieces_are_the_ones_morgan_asked_for_in_drawing_order():
    assert NAMES == ["shelburne", "shelburne-point", "essex-core", "charlotte-west", "colchester", "williston", "south-hero", "richmond", "milton", "waterbury", "montpelier",
                     "hinesburg", "st-albans", "barre"]
    assert ISLANDS == ["waterbury", "montpelier", "hinesburg", "st-albans", "barre"]
    assert set(SPOTS) == set(NAMES)


def test_r1_new_blocks_are_on_the_block_grid_in_raster_order_and_never_repeat_the_map_or_an_earlier_piece():
    for name in NAMES:
        for a in range(4):
            blocks = ext.blocks(name, a)
            assert all(bx % B == 0 and by % B == 0 for bx, by in blocks)
            assert blocks == sorted(blocks, key=lambda b: (b[1], b[0])) and len({tuple(b) for b in blocks}) == len(blocks)
            assert not ({tuple(b) for b in blocks} & before(name, a)), (name, a)
        assert any(ext.blocks(name, a) for a in range(4)), name


def test_r1_adding_pieces_did_not_change_the_first_one():
    """Shelburne's renders were started from this list: it must stay exactly as measured."""
    assert [len(ext.blocks("shelburne", a)) for a in range(4)] == [30, 28, 30, 28]
    listed = json.dumps([[list(b) for b in ext.blocks("shelburne", a)] for a in range(4)]).encode()
    assert hashlib.sha256(listed).hexdigest()[:16] == "b6ec6f0bc0c8c8e2"      # the very blocks, not only how many


def test_r1_colchester_is_the_size_morgan_was_quoted_and_left_the_earlier_pieces_alone():
    """Morgan said yes to 181 blocks with the causeway (2026-12-29). The earlier pieces' renders and drawing exist."""
    assert [len(ext.blocks("colchester", a)) for a in range(4)] == [44, 45, 45, 47]
    assert [sum(len(ext.blocks(n, a)) for a in range(4)) for n in NAMES[:4]] == [116, 7, 137, 266]


def test_r1_williston_and_south_hero_are_as_measured_and_left_colchester_alone():
    """The two towns of Morgan's nine that join the map (docs/PLAN-more-towns.md). Colchester's renders exist."""
    assert [len(ext.blocks("williston", a)) for a in range(4)] == [29, 26, 30, 26]
    assert [len(ext.blocks("south-hero", a)) for a in range(4)] == [40, 44, 38, 44]
    assert [sum(len(ext.blocks(n, a)) for a in range(4)) for n in NAMES[:5]] == [116, 7, 137, 266, 181]


def test_r1_richmond_and_milton_are_as_measured_and_left_the_pieces_before_them_alone():
    """Both reach the map through a neighbour (Williston, Colchester), so neither is an island (docs/PLAN-more-towns.md)."""
    assert [len(ext.blocks("richmond", a)) for a in range(4)] == [30, 34, 29, 34]
    assert [len(ext.blocks("milton", a)) for a in range(4)] == [49, 50, 50, 51]
    assert [sum(len(ext.blocks(n, a)) for a in range(4)) for n in NAMES[:7]] == [116, 7, 137, 266, 181, 111, 166]


def test_r2_every_named_spot_is_drawn_in_every_view_at_ground_and_roof_height():
    for name in NAMES:
        for a in range(4):
            have = {tuple(b) for b in ext.blocks(name, a)} | before(name, a)
            for spot, (lat, lon) in SPOTS[name].items():
                if "ground_m" in ext.EXTENSIONS[name]:     # heights above the map's flat plane, not above sea level
                    lo, hi = ext.EXTENSIONS[name]["ground_m"]
                    e, n, _ = geo.lla_to_enu(lat, lon)
                    for u in (lo, (lo + hi) / 2, hi + ext.ROOFS_M):
                        x, y = geo.enu_to_px(a, float(e), float(n), u)
                        assert (x // B * B, y // B * B) in have, (name, a, spot, u)
                    continue
                for h in (0.0, 70.0):
                    e, n, u = geo.lla_to_enu(lat, lon, h)
                    x, y = geo.enu_to_px(a, float(e), float(n), float(u))
                    assert (x // B * B, y // B * B) in have, (name, a, spot, h)


def test_far_r1_an_island_takes_the_blocks_its_ground_falls_in_at_its_real_height():
    """Waterbury's ground runs from 40 m below the map's flat plane (the Earth curves away) to 210 m above it.
    Projected at height 0, as a town beside the lake is, its outline would miss where the ground is drawn."""
    lo, hi = ext.EXTENSIONS["waterbury"]["ground_m"]
    assert (lo, hi) == (-40.0, 210.0)
    for a in range(4):
        got = {tuple(b) for b in ext.blocks("waterbury", a)}
        pp = ext.region_px("waterbury", a)
        for h in (lo, (lo + hi) / 2, hi, hi + ext.ROOFS_M):
            for x, y in ext.outline_px("waterbury", a, h).exterior.coords:
                assert h > hi or pp.buffer(1).contains(ext.Point(x, y))
                assert (x // B * B, y // B * B) in got, (a, h, x, y)
    assert [len(ext.blocks("waterbury", a)) for a in range(4)] == WATERBURY


def test_far_r1_montpelier_is_as_measured_and_left_waterbury_alone():
    """Montpelier is 55 km away: its river is 137 m below the map's flat plane and its hilltops 130 m above."""
    assert ext.EXTENSIONS["montpelier"]["ground_m"] == (-140.0, 135.0)
    assert [len(ext.blocks("montpelier", a)) for a in range(4)] == MONTPELIER
    for a in range(4):
        got = {tuple(b) for b in ext.blocks("montpelier", a)}
        for h in (-140.0, 0.0, 135.0 + ext.ROOFS_M):
            for x, y in ext.outline_px("montpelier", a, h).exterior.coords:
                assert (x // B * B, y // B * B) in got, (a, h, x, y)


def test_far_r1_the_three_stand_in_towns_are_as_measured_and_left_the_islands_before_them_alone():
    """Hinesburg, St. Albans and Barre stand in for Stowe, Middlebury and Vergennes, where Google has no 3D
    shapes (Morgan, 2026-12-30: "do them all"). Heights are the ground inside each outline, from the terrain
    tiles: Hinesburg 41 to 210 m above the flat plane, St. Albans -49 to 104, Barre -178 to 55."""
    assert [ext.EXTENSIONS[n]["ground_m"] for n in STAND_INS] == [(35.0, 215.0), (-55.0, 110.0), (-185.0, 60.0)]
    assert [len(ext.blocks("waterbury", a)) for a in range(4)] == WATERBURY
    assert [len(ext.blocks("montpelier", a)) for a in range(4)] == MONTPELIER
    for name, sizes in STAND_INS.items():
        assert [len(ext.blocks(name, a)) for a in range(4)] == sizes
        lo, hi = ext.EXTENSIONS[name]["ground_m"]
        for a in range(4):
            got = {tuple(b) for b in ext.blocks(name, a)}
            for h in (lo, (lo + hi) / 2, hi + ext.ROOFS_M):
                for x, y in ext.outline_px(name, a, h).exterior.coords:
                    assert (x // B * B, y // B * B) in got, (name, a, h, x, y)


def test_far_r2_a_piece_with_no_height_is_measured_exactly_as_before():
    assert [sum(len(ext.blocks(n, a)) for a in range(4)) for n in NAMES[:9]] == [116, 7, 137, 266, 181, 111, 166, 127, 200]
    listed = json.dumps([[[list(b) for b in ext.blocks(n, a)] for a in range(4)] for n in NAMES[:9]]).encode()
    assert hashlib.sha256(listed).hexdigest()[:16] == NINE      # the very blocks of every view, as photographed
    for n in NAMES[:9]:
        assert "ground_m" not in ext.EXTENSIONS[n] and not ext.EXTENSIONS[n].get("island")


def _groups(blocks):
    left, n = set(blocks), 0
    while left:
        n += 1; frontier = {left.pop()}
        while frontier:
            frontier = {(x + dx, y + dy) for x, y in frontier for dx, dy in ((B, 0), (-B, 0), (0, B), (0, -B))} & left
            left -= frontier
    return n


def test_far_r3_an_island_is_one_group_of_blocks_and_touches_no_other_ground():
    """An island that touched the map should have been a joined piece: its edge would need pinning to its neighbour."""
    for name in ISLANDS:
        for a in range(4):
            new = {tuple(b) for b in ext.blocks(name, a)}
            assert _groups(new) == 1, (name, a)
            around = {(x + dx, y + dy) for x, y in new for dx in (-B, 0, B) for dy in (-B, 0, B)}
            assert not (around & before(name, a)), (name, a)


def test_r3_each_piece_joins_what_is_already_there_with_no_gap():
    """Starting from the map as it is before the piece, every new block is reached through side-by-side neighbours."""
    for name in [n for n in NAMES if n not in ISLANDS]:
        for a in range(4):
            new = {tuple(b) for b in ext.blocks(name, a)}
            reached, frontier = set(), before(name, a)
            while frontier:
                nxt = {(x + dx, y + dy) for x, y in frontier for dx, dy in ((B, 0), (-B, 0), (0, B), (0, -B))} & (new - reached)
                reached |= nxt; frontier = nxt
            assert reached == new, (name, a, sorted(new - reached))


def test_r4_the_saved_grid_matches_the_code_and_leaves_the_live_grid_alone():
    g = json.load(open(ROOT / "data" / "grid_ext.json"))
    assert g["prefix"] == "" and g["pixel_m"] == geo.PIXEL_M and g["base"] is True
    assert list(g["areas"]) == NAMES
    for i, name in enumerate(NAMES):
        for a in range(4):
            assert g["areas"][name][str(a)] == ext.blocks(name, a)
            assert len(g["regions"][name][str(a)]) >= 4
        assert g["runs"][name] == "map2"       # drawn into the live map's run, so new blocks pin to the old edge
        assert g["after"][name] == NAMES[:i]   # the pieces that must be finished first: they are its neighbours too
    assert g["islands"] == ISLANDS
    # the viewer's copy of each piece's ground outline (where names, lights and pins may show) is the same outline
    lite = json.load(open(ROOT / "viewer" / "ext-lite.json"))
    assert lite == {name: [g["regions"][name][str(a)] for a in range(4)] for name in NAMES}


def test_r5_render_job_renders_only_missing_new_blocks_at_normal_pixel_size(monkeypatch, tmp_path):
    import job
    blocks = ext.blocks("shelburne", 0)
    done_already = tuple(blocks[0])
    uploads, calls = [], []

    class Client:
        def head_object(self, Bucket, Key):
            if Key != f"renders/a0/{done_already[0]}_{done_already[1]}.png":
                raise RuntimeError("404")

        def upload_file(self, path, bucket, key, ExtraArgs=None):
            uploads.append(key)
    monkeypatch.setattr(job, "r2", types.SimpleNamespace(client=lambda: Client(), BUCKET="b"))

    def fake_run(cmd, **kw):
        if cmd[0] == "node":
            calls.append(cmd)
            out = Path(cmd[cmd.index("--out") + 1])
            for x, y in json.loads(Path(cmd[cmd.index("--frames") + 1]).read_text()):
                Image.new("RGBA", (8, 8)).save(out / f"{x}_{y}.png"); Image.new("RGBA", (8, 8)).save(out / f"{x}_{y}.h.png")
        return types.SimpleNamespace(stdout="", stderr="", returncode=0)
    monkeypatch.setattr(job.subprocess, "run", fake_run)
    monkeypatch.setattr(job.geo, "BLOCK", 32); monkeypatch.setattr(job.geo, "FRAME", 8)
    res = job.run_render_blocks({"type": "render_blocks", "name": "t", "angle": 0, "ext": "shelburne"}, tmp_path, io.StringIO())
    assert res == {"blocks": len(blocks), "done": len(blocks)}
    drawn = {tuple(map(int, Path(c[c.index("--out") + 1]).name[1:].split("_"))) for c in calls}
    assert len(calls) == len(blocks) - 1 and done_already not in drawn and drawn <= {tuple(b) for b in blocks}
    assert all("--pixelM" not in c for c in calls)
    assert len(uploads) == 2 * (len(blocks) - 1) and all(k.startswith("renders/a0/") for k in uploads)


def test_r5b_shards_split_the_new_blocks_between_runners(monkeypatch, tmp_path):
    import job
    blocks = ext.blocks("shelburne", 0)
    seen = []

    class Client:
        def head_object(self, Bucket, Key):
            seen.append(Key)
    monkeypatch.setattr(job, "r2", types.SimpleNamespace(client=lambda: Client(), BUCKET="b"))
    for s in range(3):
        job.run_render_blocks({"type": "render_blocks", "name": "t", "angle": 0, "ext": "shelburne", "shard": s, "shards": 3}, tmp_path, io.StringIO())
    assert sorted(seen) == sorted(f"renders/a0/{x}_{y}.png" for x, y in blocks)


def test_r5c_a_block_whose_renderer_hangs_does_not_stop_the_blocks_after_it(monkeypatch, tmp_path):
    """Charlotte, view 1: the first block of three runners sat for an hour and took every later block down with it."""
    import job, subprocess
    blocks = [tuple(b) for b in ext.blocks("shelburne", 0)]
    uploads = []

    class Client:
        def head_object(self, Bucket, Key):
            raise RuntimeError("404")

        def upload_file(self, path, bucket, key, ExtraArgs=None):
            uploads.append(key)
    monkeypatch.setattr(job, "r2", types.SimpleNamespace(client=lambda: Client(), BUCKET="b"))

    def fake_run(cmd, **kw):
        if cmd[0] == "node":
            out = Path(cmd[cmd.index("--out") + 1])
            if out.name == f"b{blocks[0][0]}_{blocks[0][1]}":
                raise subprocess.TimeoutExpired(cmd, kw.get("timeout", 0))
            for x, y in json.loads(Path(cmd[cmd.index("--frames") + 1]).read_text()):
                Image.new("RGBA", (8, 8)).save(out / f"{x}_{y}.png"); Image.new("RGBA", (8, 8)).save(out / f"{x}_{y}.h.png")
        return types.SimpleNamespace(stdout="", stderr="", returncode=0)
    monkeypatch.setattr(job.subprocess, "run", fake_run)
    monkeypatch.setattr(job.geo, "BLOCK", 32); monkeypatch.setattr(job.geo, "FRAME", 8)
    monkeypatch.setattr(job.time, "sleep", lambda s: None)
    log = io.StringIO()
    with pytest.raises(RuntimeError, match="1 blocks had frames that never fully loaded"):
        job.run_render_blocks({"type": "render_blocks", "name": "t", "angle": 0, "ext": "shelburne"}, tmp_path, log)
    assert len(uploads) == 2 * (len(blocks) - 1)
    assert f"renders/a0/{blocks[0][0]}_{blocks[0][1]}.png" not in uploads and "took too long" in log.getvalue()


def test_r5d_every_block_lies_inside_the_render_cameras_depth_range():
    """Charlotte's southern edge is 25 km from the origin. The camera sat 20 km back and saw 40 km deep, which
    cut off ground more than 23 km north or south of Church Street: view 1 never finished there and view 3
    rendered empty blocks."""
    import math, re
    src = (ROOT / "pipeline" / "render" / "page.js").read_text()
    dist = float(re.search(r"const dist = (\d+);", src).group(1))
    assert re.search(r"OrthographicCamera\([^)]*, 1, dist \* 2\)", src)       # near 1 m, far 2 x dist
    el, P = math.radians(geo.ELEV_DEG), geo.PIXEL_M
    worst = 0.0
    for a in range(4):
        blocks = list(BASE[a]) + [tuple(b) for n in NAMES for b in ext.blocks(n, a)]
        for bx, by in blocks:
            for y in (by, by + B):
                for h in (-150.0, 600.0):                                    # lake bed sag to hilltops, metres up
                    s = (-y * P - h * math.cos(el)) / math.sin(el)           # metres along the view heading
                    worst = max(worst, abs(s * math.cos(el) - h * math.sin(el)))
    assert worst + 1000 < dist, f"ground {worst:.0f} m from the camera's middle plane, camera reaches {dist:.0f} m"


ESSEX_PLACES = ("Five Corners", "Essex Junction Station", "Champlain Valley Exposition", "GlobalFoundries Fab 9",
                "Memorial Hall, Essex Center", "Essex Experience")


def test_r16_essex_has_six_hand_picked_places_each_on_drawn_ground_and_in_the_viewers_names():
    import geo
    places = {p["name"]: p for p in json.loads((ROOT / "data/places.json").read_text())}
    built = {p[0]: p for p in json.loads((ROOT / "viewer/labels.json").read_text())["places"]}
    drawn = {tuple(b) for b in ext.blocks("essex-core", 0)} | BASE[0]      # the old map already reached the fairgrounds
    for name in ESSEX_PLACES:
        p = places[name]
        assert 20 < len(p["note"]) < 260
        e, n, _ = geo.lla_to_enu(p["lat"], p["lon"], 100.0)
        x, y = geo.enu_to_px(0, e, n, 100.0)
        assert (int(x // geo.BLOCK * geo.BLOCK), int(y // geo.BLOCK * geo.BLOCK)) in drawn, name
        assert built[name][1] == p["note"] and abs(built[name][2] - p["lat"]) < 1e-4

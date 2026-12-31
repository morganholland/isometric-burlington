"""The resumable Colab run (docs/PLAN-downtown-2x.md) with a stand-in model and in-memory storage."""
import io, json, sys
from pathlib import Path

import numpy as np
import pytest
import torch
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline" / "remote"))
sys.path.insert(0, str(ROOT / "pipeline"))
import blockdraw as BD  # noqa: E402
import colab_draw as CD  # noqa: E402
import colab_run as CR  # noqa: E402
import water as W  # noqa: E402

B = 1024
GRID = {"prefix": "x2/", "pixel_m": 0.115, "areas": {"t": {"0": [[0, 0], [B, 0], [0, B], [B, B]]}}}


class Store(dict):
    def get(self, key):
        return dict.get(self, key)

    def put(self, key, data, content_type):
        self.setdefault("_order", []).append(key)
        self[key] = data


def png(im):
    b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()


def blocky(seed):
    rng = np.random.default_rng(seed)
    return Image.fromarray(rng.integers(0, 256, (B // 16, B // 16, 3), dtype=np.uint8).repeat(16, 0).repeat(16, 1), "RGB")


class Windows:
    """Stand-in for qwen.WindowModel: the exact velocity toward the canvas's own 16 px averages."""
    seen = []

    def __init__(self, model, canvas, caption):
        self.f, self.ready = CD.fake_denoise(canvas), set()
        Windows.seen.append(caption)

    def cond(self, pos):
        self.ready.add(pos)

    def __call__(self, xw, s, pos):
        return self.f(xw, s, pos)


@pytest.fixture
def world(monkeypatch):
    monkeypatch.setattr(BD, "BLOCK", B)
    store = Store()
    for i, (bx, by) in enumerate(GRID["areas"]["t"]["0"]):
        store[f"x2/renders/a0/{bx}_{by}.png"] = png(blocky(i).convert("RGBA"))
    loads = []

    def go(**kw):
        return CR.run(store, lambda: loads.append(1) or CD.FakeModel(), "t", "r1", grid=GRID,
                      window_model=Windows, pin_water=lambda *a, **k: None, **kw)
    return store, loads, go


def test_r3_draws_in_raster_order_and_resumes_where_it_stopped(world):
    store, loads, go = world
    first = go(limit=1)
    assert first["state"] == "paused" and first["drawn_now"] == 1
    assert "x2/latents/r1/a0/0_0.pt" in store and "x2/latents/r1/a0/1024_0.pt" not in store
    second = go()
    assert second["state"] == "done" and second["drawn_before"] == 1 and second["drawn_now"] == 3
    drawn = [k for k in store["_order"] if k.startswith("x2/drawn/")]
    assert drawn == [f"x2/drawn/r1/a0/{x}_{y}.png" for x, y in ((0, 0), (B, 0), (0, B), (B, B))]
    third = go()
    assert third["drawn_now"] == 0 and len(loads) == 2          # nothing left: the model is not even loaded
    # each block is its own render, drawn in place (the stand-in reproduces 16 px averages exactly)
    for i, (bx, by) in enumerate(GRID["areas"]["t"]["0"]):
        got = np.asarray(Image.open(io.BytesIO(store[f"x2/drawn/r1/a0/{bx}_{by}.png"])), dtype=int)
        assert np.abs(got - np.asarray(blocky(i), dtype=int)).max() <= 2


def test_r4_blocks_are_pinned_to_finished_neighbours_as_in_the_rented_gpu_run(world):
    store, _, go = world
    go()
    log = {tuple(r["block"]): r for r in json.loads(store["runs/r1/draw-a0.json"])}
    assert log[(0, 0)]["pinned"] == []
    assert log[(B, 0)]["pinned"] == ["w"]
    assert sorted(log[(B, B)]["pinned"]) == ["n", "nw", "w"]
    assert all(r["evals"] > 0 for r in log.values())                # every block was really drawn


def test_r5_lake_level_is_the_same_for_the_same_ground_at_both_scales():
    one = W.lake_level_cells(0, -40000, 9000, 8, 8)
    two = W.lake_level_cells(0, -80000, 18000, 16, 16, pixel_m=W.PIXEL_M / 2)
    assert np.allclose(two.reshape(8, 2, 8, 2).mean(axis=(1, 3)), one, atol=1e-3)
    assert abs(one.mean() - W.LAKE_ENU_M) > 0.5                 # far enough out that curvature matters


def test_r7_small_gpu_stages_run_in_order_for_every_block(world):
    store, _, go = world
    calls = []
    go(limit=2, stage=lambda model: calls.append)
    assert calls == [("text", "vae"), ("transformer",), ("vae",)] * 2


def test_r8_progress_is_saved_after_every_block_and_the_hour_limit_stops_the_run(world):
    store, _, go = world
    go(limit=1)
    p = json.loads(store["runs/r1/progress.json"])
    assert p["state"] == "paused" and p["drawn_now"] == 1 and "3 blocks left" in p["detail"]
    log = json.loads(store["runs/r1/draw-a0.json"])
    log[0]["seconds"] = 3600 * 6                                # pretend the first block took six hours
    store["runs/r1/draw-a0.json"] = json.dumps(log).encode()
    res = go(max_hours=10)
    assert res["state"] == "paused" and res["drawn_now"] == 0
    assert "10 hours" in json.loads(store["runs/r1/progress.json"])["detail"]


def test_a_block_without_a_render_stops_the_run_before_anything_is_drawn(world):
    store, loads, go = world
    del store[f"x2/renders/a0/{B}_{B}.png"]
    with pytest.raises(RuntimeError, match="no render"):
        go()
    assert not loads and not any(k.startswith("x2/drawn/") for k in store)


def test_r6_notebook_takes_keys_only_from_colab_secrets_and_never_shows_them():
    nb = json.loads((ROOT / "notebooks" / "colab_run.ipynb").read_text())
    src = "\n".join("".join(c["source"]) for c in nb["cells"] if c["cell_type"] == "code")
    assert "userdata.get" in src and "colab_run.py" in src and "colab_setup.sh" in src
    for name in ("R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"):
        assert name in src
    assert "print(os.environ" not in src and "echo $R2" not in src and "r2.cloudflarestorage.com" not in src
    assert all(not c.get("outputs") for c in nb["cells"] if c["cell_type"] == "code")


def test_grid_file_matches_the_area_definition():
    import x2
    g = json.loads((ROOT / "data" / "grid_x2.json").read_text())
    assert g["prefix"] == x2.PREFIX and g["pixel_m"] == x2.PIXEL_M
    assert g["areas"]["downtown"]["0"] == x2.blocks("downtown", 0)


def test_error_text_never_carries_the_storage_keys():
    env = {"R2_ENDPOINT": "https://abc123.r2.cloudflarestorage.com", "R2_ACCESS_KEY_ID": "AKIDVALUE", "R2_SECRET_ACCESS_KEY": "s3cr3tvalue"}
    msg = 'Could not connect to the endpoint URL: "https://abc123.r2.cloudflarestorage.com/iso/x" AKIDVALUE s3cr3tvalue abc123.r2.cloudflarestorage.com'
    out = CR.scrub(msg, env)
    assert not any(v in out for v in ("abc123", "AKIDVALUE", "s3cr3tvalue"))


def test_a_run_past_its_hours_pauses_without_loading_the_model(world):
    store, loads, go = world
    store["runs/r1/draw-a0.json"] = json.dumps([{"seconds": 7200}]).encode()
    res = go(max_hours=1.0)
    assert res["state"] == "paused" and not loads


# --- extensions: new ground at normal detail, drawn into the live map's run (docs/PLAN-shelburne.md) ---
EXT = {"prefix": "", "pixel_m": 0.23, "base": True, "areas": {"s": {"0": [[B, 0], [2 * B, 0]]}}, "runs": {"s": "map2"}}


@pytest.fixture
def edge(monkeypatch):
    """The live map is one finished block at (0,0); the extension adds two blocks to its east."""
    monkeypatch.setattr(BD, "BLOCK", B)
    store = Store()
    for i, (bx, by) in enumerate([(0, 0), (B, 0), (2 * B, 0)]):
        store[f"renders/a0/{bx}_{by}.png"] = png(blocky(i).convert("RGBA"))
    lat = io.BytesIO(); torch.save(torch.zeros(3, B // 16, B // 16, dtype=torch.float16), lat)   # the stand-in model has 3 channels
    store["latents/map2/a0/0_0.pt"] = lat.getvalue()
    store["drawn/map2/a0/0_0.png"] = b"the live block"
    store["runs/map2/draw-a0.json"] = json.dumps([{"seconds": 3600 * 40}]).encode()   # the live map's own old log
    loads = []

    def go(**kw):
        kw = {"draw_run": "map2", "base": {(0, 0)}, **kw}
        return CR.run(store, lambda: loads.append(1) or CD.FakeModel(), "s", "shel-a0", grid=EXT,
                      window_model=Windows, pin_water=lambda *a, **k: None, **kw)
    return store, loads, go


def test_r6_new_ground_is_drawn_into_the_live_run_and_pinned_to_the_old_edge(edge):
    store, _, go = edge
    res = go()
    assert res["state"] == "done" and res["drawn_now"] == 2
    assert "drawn/map2/a0/1024_0.png" in store and "latents/map2/a0/2048_0.pt" in store
    log = {tuple(r["block"]): r for r in json.loads(store["runs/shel-a0/draw-a0.json"])}
    assert log[(B, 0)]["pinned"] == ["w"]                       # the live block next door, though this run never drew it
    assert store["drawn/map2/a0/0_0.png"] == b"the live block"  # and it is left exactly as it was
    assert not any(k.endswith("/0_0.png") or k.endswith("/0_0.pt") for k in store["_order"])


def test_r6_a_live_block_listed_as_new_ground_stops_the_run(edge):
    store, loads, go = edge
    del store["latents/map2/a0/0_0.pt"]                         # even if its latents were lost, never redraw the live map
    with pytest.raises(RuntimeError, match="already part of the map"):
        CR.run(store, lambda: loads.append(1), "s", "shel-a0", grid={**EXT, "areas": {"s": {"0": [[0, 0], [B, 0]]}}},
               draw_run="map2", base={(0, 0)})
    assert not loads


def test_r7_hours_are_counted_in_the_extension_runs_own_log(edge):
    store, loads, go = edge
    res = go(max_hours=10)                                      # the live map's 40 hour log does not count
    assert res["state"] == "done" and loads
    assert json.loads(store["runs/map2/draw-a0.json"]) == [{"seconds": 3600 * 40}]
    store["runs/shel-a0/draw-a0.json"] = json.dumps([{"seconds": 3600 * 11}]).encode()
    del store["latents/map2/a0/2048_0.pt"]
    assert go(max_hours=10)["state"] == "paused"


def test_r6_settings_for_an_extension_come_from_its_grid_file():
    g, draw_run, base = CR.settings("ext", "shelburne", 0)
    import ext
    assert g["areas"]["shelburne"]["0"] == ext.blocks("shelburne", 0) and g["prefix"] == "" and draw_run == "map2"
    live = {tuple(b) for b in json.loads((ROOT / "data" / "grid.json").read_text())["angles"][0]["blocks"]}
    assert base == live
    # a later piece also has every earlier piece around it
    g3, _, base3 = CR.settings("ext", "charlotte-west", 0)
    assert base3 == live | {tuple(b) for n in ("shelburne", "shelburne-point", "essex-core") for b in ext.blocks(n, 0)}
    assert not base3 & {tuple(b) for b in g3["areas"]["charlotte-west"]["0"]}
    g2, draw_run2, base2 = CR.settings("x2", "downtown", 0)
    assert g2["prefix"] == "x2/" and draw_run2 is None and base2 == set()


def test_r6_extension_notebook_takes_keys_only_from_colab_secrets_and_draws_shelburne_from_main():
    nb = json.loads((ROOT / "notebooks" / "colab_extend.ipynb").read_text())
    src = "\n".join("".join(c["source"]) for c in nb["cells"] if c["cell_type"] == "code")
    assert "userdata.get" in src and "colab_run.py" in src and "colab_setup.sh" in src
    assert "'--grid', 'ext'" in src and "'--area', AREA" in src and "AREA = 'shelburne'" in src
    assert "-b claude/" not in src                              # main only: no thread branch to go stale
    assert "print(os.environ" not in src and "echo $R2" not in src and "r2.cloudflarestorage.com" not in src
    assert all(not c.get("outputs") for c in nb["cells"] if c["cell_type"] == "code")


def test_r6_a_live_neighbour_whose_latents_or_render_cannot_be_read_stops_the_run_before_any_drawing(edge):
    store, loads, go = edge
    lat = store.pop("latents/map2/a0/0_0.pt")
    with pytest.raises(RuntimeError, match="neighbour.*draw that piece in view 0 first"):   # also the case of an earlier piece not drawn yet
        go()
    store["latents/map2/a0/0_0.pt"] = lat
    del store["renders/a0/0_0.png"]
    with pytest.raises(RuntimeError, match="neighbour"):
        go()
    assert not loads and not any(k.startswith("drawn/") for k in dict.get(store, "_order", []))


def test_r6_live_blocks_count_as_neighbours_for_the_render_margins(edge, monkeypatch):
    store, _, go = edge
    seen = []
    real = BD.draw_block
    monkeypatch.setattr(BD, "draw_block", lambda model, st, run, angle, bx, by, have, *a, **k: seen.append((run, set(have))) or real(model, st, run, angle, bx, by, have, *a, **k))
    go(limit=1)
    assert seen == [("map2", {(0, 0), (B, 0), (2 * B, 0)})]


def test_r6_blocks_are_drawn_outward_from_the_old_edge_and_pin_to_it_from_the_south_and_east(monkeypatch):
    """The live block lies to the south-east: the block touching it is drawn first, whatever raster order says."""
    monkeypatch.setattr(BD, "BLOCK", B)
    store = Store()
    for i, (bx, by) in enumerate([(0, 0), (B, 0), (B, B), (2 * B, 0)]):
        store[f"renders/a0/{bx}_{by}.png"] = png(blocky(i).convert("RGBA"))
    for bx, by in ((B, B), (2 * B, 0)):                         # two live blocks: south of (B,0), east of (B,0)
        lat = io.BytesIO(); torch.save(torch.zeros(3, B // 16, B // 16, dtype=torch.float16), lat)
        store[f"latents/map2/a0/{bx}_{by}.pt"] = lat.getvalue()
    g = {**EXT, "areas": {"s": {"0": [[0, 0], [B, 0]]}}}
    CR.run(store, CD.FakeModel, "s", "shel-a0", grid=g, draw_run="map2", base={(B, B), (2 * B, 0)},
           window_model=Windows, pin_water=lambda *a, **k: None)
    log = json.loads(store["runs/shel-a0/draw-a0.json"])
    assert [tuple(r["block"]) for r in log] == [(B, 0), (0, 0)]
    assert sorted(log[0]["pinned"]) == ["e", "s"] and sorted(log[1]["pinned"]) == ["e", "se"]


def test_outward_order_keeps_raster_order_when_nothing_is_around():
    blocks = [(0, 0), (B, 0), (0, B), (B, B)]
    assert CR.outward(blocks, set(), B) == blocks
    # live map to the south: bottom row first, then the row above it
    assert CR.outward(blocks, {(0, 2 * B), (B, 2 * B)}, B) == [(0, B), (B, B), (0, 0), (B, 0)]


def test_far_r4_an_island_is_drawn_from_its_middle_outward():
    """A far-away town touches no drawn ground. Its first block is the one nearest its middle and every block
    after it lies beside one already drawn, so only the first is drawn with no finished neighbour."""
    live = {(-9 * B, 0)}                                         # the map, far to the west
    row = [(x * B, 0) for x in range(5)]
    assert CR.outward(row, live, B) == [(2 * B, 0), (B, 0), (3 * B, 0), (0, 0), (4 * B, 0)]


def test_far_r4_every_island_block_after_the_first_touches_an_earlier_one():
    from hypothesis import given, settings, strategies as st

    @settings(max_examples=200, deadline=None)
    @given(st.lists(st.sampled_from([(1, 0), (-1, 0), (0, 1), (0, -1)]), min_size=0, max_size=60), st.randoms())
    def check(steps, rnd):
        at, shape = (0, 0), {(0, 0)}
        for dx, dy in steps:                                     # a random walk: always one connected group
            if rnd.random() < 0.3:
                at = rnd.choice(sorted(shape))
            at = (at[0] + dx * B, at[1] + dy * B); shape.add(at)
        blocks = sorted(shape, key=lambda b: (b[1], b[0]))
        order = CR.outward(blocks, {(1000 * B, 1000 * B)}, B)
        assert sorted(order) == sorted(blocks) and len(set(order)) == len(order)
        for i, (x, y) in enumerate(order[1:], 1):
            assert {(x + B, y), (x - B, y), (x, y + B), (x, y - B)} & set(order[:i]), (order, i)
    check()


def test_far_r4_an_island_in_two_groups_starts_each_from_its_own_block():
    live = {(-9 * B, 0)}
    two = [(0, 0), (B, 0), (2 * B, 0), (8 * B, 0), (9 * B, 0)]
    order = CR.outward(two, live, B)
    assert sorted(order) == sorted(two)
    lonely = [b for i, b in enumerate(order) if not {(b[0] + B, b[1]), (b[0] - B, b[1])} & set(order[:i])]
    assert len(lonely) == 2                                      # one block with no finished neighbour per group


def test_a_second_session_does_not_draw_the_same_view_at_the_same_time(edge, monkeypatch):
    store, loads, go = edge
    monkeypatch.setattr(CR.time, "time", lambda: 1_000_000.0)
    store["runs/shel-a0/progress.json"] = json.dumps({"state": "drawing", "t": 1_000_000.0 - 600}).encode()
    with pytest.raises(RuntimeError, match="already drawing"):
        go()
    assert not loads
    store["runs/shel-a0/progress.json"] = json.dumps({"state": "drawing", "t": 1_000_000.0 - 3 * 3600}).encode()
    assert go()["state"] == "done"                              # a session that died hours ago does not block a restart


def test_a_block_another_session_finished_meanwhile_is_not_drawn_again(edge, monkeypatch):
    store, _, go = edge
    real = BD.draw_block

    def draw(model, st, run, angle, bx, by, *a, **k):
        r = real(model, st, run, angle, bx, by, *a, **k)
        if (bx, by) == (B, 0):                                  # while we drew the first block, someone finished the second
            st["latents/map2/a0/2048_0.pt"] = st["latents/map2/a0/1024_0.pt"]
        return r
    monkeypatch.setattr(BD, "draw_block", draw)
    res = go()
    assert res["drawn_now"] == 1 and "drawn/map2/a0/2048_0.png" not in store


def test_the_command_line_draws_an_extension_into_the_run_its_grid_names(edge, monkeypatch):
    store, _, _ = edge
    monkeypatch.setattr(CR, "settings", lambda kind, area, angle: (EXT, "map2", {(0, 0)}) if (kind, area, angle) == ("ext", "s", 0) else None)
    a = CR.parse(["--grid", "ext", "--area", "s", "--run", "shel-a0", "--max-hours", "10"])
    res = CR.draw(a, store, CD.FakeModel, None, window_model=Windows, pin_water=lambda *x, **k: None)
    assert res["state"] == "done" and "latents/map2/a0/1024_0.pt" in store and "latents/shel-a0/a0/1024_0.pt" not in store
    log = json.loads(store["runs/shel-a0/draw-a0.json"])
    assert log[0]["pinned"] == ["w"]


def test_an_extension_without_a_named_run_or_logging_into_the_live_run_is_refused(edge, monkeypatch, tmp_path):
    store, loads, go = edge
    with pytest.raises(RuntimeError, match="its own name"):
        CR.run(store, lambda: loads.append(1), "s", "map2", grid=EXT, draw_run="map2", base={(0, 0)})
    bad = tmp_path / "g.json"; bad.write_text(json.dumps({**EXT, "runs": {}}))
    monkeypatch.setitem(CR.GRIDS, "ext", bad)
    with pytest.raises(RuntimeError, match="no run named"):
        CR.settings("ext", "s", 0)


def test_a_dropped_read_is_retried_and_only_a_real_404_means_missing(monkeypatch):
    monkeypatch.setattr(CR.time, "sleep", lambda s: None)

    class Missing(Exception):
        response = {"Error": {"Code": "NoSuchKey"}, "ResponseMetadata": {"HTTPStatusCode": 404}}

    class S3:
        def __init__(self, errors):
            self.errors, self.calls = list(errors), 0

        def get_object(self, Bucket, Key):
            self.calls += 1
            if self.errors:
                raise self.errors.pop(0)
            return {"Body": io.BytesIO(b"data")}
    st = object.__new__(CR.R2Store)
    st.s3 = S3([Exception("IncompleteRead(1404 bytes read, 404 more expected)")])
    assert st.get("k") == b"data" and st.s3.calls == 2          # "404" in the text of a dropped read is not "missing"
    st.s3 = S3([Missing("An error occurred (NoSuchKey)")])
    assert st.get("k") is None and st.s3.calls == 1


def test_the_extension_notebook_stops_at_the_owners_ten_hour_mark_and_names_its_run_by_view():
    nb = json.loads((ROOT / "notebooks" / "colab_extend.ipynb").read_text())
    src = "\n".join("".join(c["source"]) for c in nb["cells"] if c["cell_type"] == "code")
    assert "MAX_HOURS = 10 " in src and "'--max-hours', str(MAX_HOURS)" in src
    assert "'--run', f'{AREA}-a{ANGLE}'" in src and "'--angle', str(ANGLE)" in src


def test_progress_carries_the_hour_limit_and_a_crash_keeps_the_counts_for_the_queue(world, monkeypatch):
    """docs/PLAN-laptop-off-runs.md R6 and R8: the drawing queue reads both from progress.json."""
    store, _, go = world
    go(limit=1, max_hours=7)
    p = json.loads(store["runs/r1/progress.json"])
    assert p["max_hours"] == 7 and p["drawn_now"] == 1
    monkeypatch.setattr(CR.torch.cuda, "is_available", lambda: True)
    monkeypatch.setattr(CR, "gpu_facts", lambda: {"gpu": "test", "gpu_gb": 22.0})
    monkeypatch.setattr(CR, "R2Store", lambda: type("S", (), {"get": lambda self, k: store.get(k),
                                                              "put": lambda self, k, d, c: store.put(k, d, c)})())
    for k in CR.SECRETS:
        monkeypatch.setenv(k, "x" * 8)
    monkeypatch.setitem(sys.modules, "qwen", None)              # the model code is missing: the session crashes
    with pytest.raises(SystemExit):
        CR.main(["--area", "t", "--run", "r1"])
    after = json.loads(store["runs/r1/progress.json"])
    assert after["state"] == "failed" and after["drawn_now"] == 1 and after["max_hours"] == 7 and after["blocks"] == p["blocks"]


# --- redrawing named blocks of new ground whose drawing came out wrong (docs/PLAN-shelburne.md, R15) ---
def test_r15_a_named_block_is_redrawn_in_place_and_its_first_drawing_is_kept_aside(edge):
    store, _, go = edge
    go()
    old_png, old_lat, other = store["drawn/map2/a0/1024_0.png"], store["latents/map2/a0/1024_0.pt"], store["drawn/map2/a0/2048_0.png"]
    store["renders/a0/1024_0.png"] = png(blocky(9).convert("RGBA"))            # stands in for "the fix": the block now comes out different
    n = len(store["_order"])
    res = CR.run(store, lambda: CD.FakeModel(), "s", "shel-a0-redo", grid=EXT, draw_run="map2", base={(0, 0)}, redo=[(B, 0)],
                 window_model=Windows, pin_water=lambda *a, **k: None)
    assert res["state"] == "done" and res["drawn_now"] == 1 and res["blocks"] == 1
    assert store["drawn/map2/a0/1024_0.png"] != old_png
    assert store["redo-backup/map2/a0/1024_0.png"] == old_png and store["redo-backup/map2/a0/1024_0.pt"] == old_lat
    assert store["drawn/map2/a0/2048_0.png"] == other and store["drawn/map2/a0/0_0.png"] == b"the live block"
    wrote = store["_order"][n:]
    assert wrote.index("redo-backup/map2/a0/1024_0.pt") < wrote.index("drawn/map2/a0/1024_0.png")   # set aside before it is overwritten
    log = json.loads(store["runs/shel-a0-redo/redo-a0.json"])
    assert [r["block"] for r in log] == [[B, 0]] and sorted(log[0]["pinned"]) == ["e", "w"]             # joined to both finished sides
    assert json.loads(store["runs/shel-a0/draw-a0.json"])[0]["block"] == [B, 0] and len(json.loads(store["runs/shel-a0/draw-a0.json"])) == 2   # the first run's own log is untouched


def test_r15_blocks_waiting_to_be_redrawn_do_not_pin_each_other_and_a_second_session_carries_on(edge):
    store, loads, go = edge
    go()
    redo = lambda **kw: CR.run(store, lambda: loads.append(1) or CD.FakeModel(), "s", "shel-a0-redo", grid=EXT, draw_run="map2", base={(0, 0)},
                               redo=[(B, 0), (2 * B, 0)], window_model=Windows, pin_water=lambda *a, **k: None, **kw)
    first = redo(limit=1)
    assert first["state"] == "paused" and first["drawn_now"] == 1
    kept = store["redo-backup/map2/a0/1024_0.png"]
    second = redo()
    assert second["state"] == "done" and second["drawn_before"] == 1 and second["drawn_now"] == 1
    log = {tuple(r["block"]): r for r in json.loads(store["runs/shel-a0-redo/redo-a0.json"])}
    assert log[(B, 0)]["pinned"] == ["w"]            # its east neighbour was still the flawed drawing: not pinned to
    assert log[(2 * B, 0)]["pinned"] == ["w"]        # by then (B, 0) was the new drawing
    assert store["redo-backup/map2/a0/1024_0.png"] == kept
    n = len(loads)
    assert redo()["drawn_now"] == 0 and len(loads) == n       # nothing left: the model is not loaded
    redo_again = CR.run(store, lambda: CD.FakeModel(), "s", "shel-a0-redo2", grid=EXT, draw_run="map2", base={(0, 0)}, redo=[(B, 0)],
                        window_model=Windows, pin_water=lambda *a, **k: None)
    assert redo_again["drawn_now"] == 1 and store["redo-backup/map2/a0/1024_0.png"] == kept   # the very first drawing stays the backup


def test_r15_only_drawn_blocks_of_the_area_can_be_redrawn_and_never_the_live_map(edge):
    store, loads, go = edge
    redo = lambda blocks: CR.run(store, lambda: loads.append(1) or CD.FakeModel(), "s", "shel-a0-redo", grid=EXT, draw_run="map2", base={(0, 0)},
                                 redo=blocks, window_model=Windows, pin_water=lambda *a, **k: None)
    with pytest.raises(RuntimeError, match="not blocks of"):
        redo([(0, 0)])                                # the live map
    with pytest.raises(RuntimeError, match="not blocks of"):
        redo([(5 * B, 0)])
    with pytest.raises(RuntimeError, match="never drawn"):
        redo([(B, 0)])                                # nothing to redraw yet
    go()
    with pytest.raises(RuntimeError, match="its own name"):
        CR.run(store, lambda: CD.FakeModel(), "s", "shel-a0", grid=EXT, draw_run="map2", base={(0, 0)}, redo=[(B, 0)],
               window_model=Windows, pin_water=lambda *a, **k: None)   # the first run's name: its hours and log would mix
    assert loads == [1] and "redo-backup/map2/a0/1024_0.png" not in store


def test_r15_the_command_line_takes_the_blocks_to_redraw():
    a = CR.parse(["--area", "s", "--run", "s-a0-redo", "--grid", "ext", "--redo", "4096_-8192, -4096_0"])
    assert a.redo == [(4096, -8192), (-4096, 0)]
    assert CR.parse(["--area", "s", "--run", "r"]).redo == []
    with pytest.raises(SystemExit):
        CR.parse(["--area", "s", "--run", "r", "--redo", "4096"])
    assert CR.parse(["--area", "s", "--run", "r", "--redo=-4096_0,4096_0"]).redo == [(-4096, 0), (4096, 0)]   # most blocks have a negative x
    for blank in (" ", ","):
        with pytest.raises(SystemExit):
            CR.parse(["--area", "s", "--run", "r", "--redo=" + blank])     # nothing named must not turn into an ordinary run


def test_r15_the_notebook_names_each_redo_round_and_passes_blocks_that_start_with_a_minus():
    nb = json.loads((ROOT / "notebooks" / "colab_extend.ipynb").read_text())
    src = "".join("".join(c["source"]) for c in nb["cells"])
    assert "REDO = ''  " in src and "REDO = REDO.strip()" in src and "['--redo=' + REDO] if REDO else []" in src
    assert "f'-redo{REDO_ROUND}' if REDO else ''" in src
    for c in nb["cells"]:
        if c["cell_type"] == "code":
            compile("".join(l for l in "".join(c["source"]).splitlines(keepends=True) if not l.startswith("!")), "cell", "exec")


def test_r15_a_block_named_twice_is_drawn_once_and_a_later_piece_next_door_counts_as_a_neighbour(edge, monkeypatch):
    store, _, go = edge
    go()
    two = {**EXT, "areas": {**EXT["areas"], "later": {"0": [[3 * B, 0]]}}}
    store["renders/a0/3072_0.png"] = png(blocky(5).convert("RGBA"))
    seen = []
    real = BD.draw_block
    monkeypatch.setattr(BD, "draw_block", lambda m, st, run, a, bx, by, have, *r, **k: seen.append(set(have)) or real(m, st, run, a, bx, by, have, *r, **k))
    res = CR.run(store, lambda: CD.FakeModel(), "s", "shel-a0-redo1", grid=two, draw_run="map2", base={(0, 0)}, redo=[(2 * B, 0), (2 * B, 0)],
                 window_model=Windows, pin_water=lambda *a, **k: None)
    assert res["drawn_now"] == 1 and res["blocks"] == 1
    assert (3 * B, 0) in seen[0]                                 # its render fills the margin instead of a mirror


def test_r18_a_redo_repaints_what_the_old_drawings_showed_as_water_on_dry_ground(edge):
    store, _, go = edge
    go()
    key = "drawn/map2/a0/1024_0.png"
    first, seen = store[key], []

    def ponds(store_, prefix, angle, bx, by, have, drawn_png, pixel_m):
        seen.append(drawn_png)
        m = np.zeros((B // 16, B // 16), bool)
        m[(slice(0, 8), slice(0, 8)) if drawn_png == first else (slice(20, 24), slice(20, 24))] = True
        return m
    redo = lambda name: CR.run(store, lambda: CD.FakeModel(), "s", name, grid=EXT, draw_run="map2", base={(0, 0)}, redo=[(B, 0)],
                               window_model=Windows, pin_water=lambda *a, **k: None, false_ponds=ponds)
    redo("shel-a0-redo")
    assert seen == [first]
    assert json.loads(store["runs/shel-a0-redo/redo-a0.json"])[0]["fields"] == 64
    second = store[key]
    im = np.asarray(Image.open(io.BytesIO(second)).convert("RGB")).astype(float)
    r, g, b = im[16:112, 16:112].reshape(-1, 3).mean(axis=0)
    assert g > r + 30 and g > b + 50                              # drawn from a render that says meadow there
    # a second round mends what the first drawing invented as well as what the latest one shows, or the first pond comes back
    redo("shel-a0-redo2")
    assert seen == [first, second, first] or seen == [first, first, second]
    assert json.loads(store["runs/shel-a0-redo2/redo-a0.json"])[0]["fields"] == 80


def test_r18_a_redo_whose_pond_search_fails_still_draws_the_block_without_repainting(edge):
    store, _, go = edge
    go()

    def broken(*a, **k):
        raise ValueError("a drawing of the wrong size")
    res = CR.run(store, lambda: CD.FakeModel(), "s", "shel-a0-redo", grid=EXT, draw_run="map2", base={(0, 0)}, redo=[(B, 0)],
                 window_model=Windows, pin_water=lambda *a, **k: None, false_ponds=broken)
    assert res["drawn_now"] == 1
    assert "fields" not in json.loads(store["runs/shel-a0-redo/redo-a0.json"])[0]


def test_r18_the_cells_a_redo_repainted_are_kept_as_a_picture_to_look_at(edge):
    store, _, go = edge
    go()
    m = np.zeros((B // 16, B // 16), bool); m[2:6, 3:9] = True
    CR.run(store, lambda: CD.FakeModel(), "s", "shel-a0-redo", grid=EXT, draw_run="map2", base={(0, 0)}, redo=[(B, 0)],
           window_model=Windows, pin_water=lambda *a, **k: None, false_ponds=lambda *a, **k: m)
    got = np.asarray(Image.open(io.BytesIO(store["runs/shel-a0-redo/fields-a0/1024_0.png"]))) > 0
    assert (got == m).all()


def test_r18_an_ordinary_run_repaints_nothing(edge):
    store, _, go = edge
    go(false_ponds=lambda *a, **k: pytest.fail("only a redo looks for invented ponds"))
    assert all("fields" not in r for r in json.loads(store["runs/shel-a0/draw-a0.json"]))


def test_r18_invented_ponds_are_found_from_the_block_s_render_heights_and_lake_plan(monkeypatch):
    monkeypatch.setattr(BD, "BLOCK", B)
    rng = np.random.default_rng(3)
    store = Store()
    olive = np.clip(np.array((85, 93, 69), np.float32) + rng.normal(0, 9, (B, B, 1)), 0, 255).astype(np.uint8)
    store["renders/a0/0_0.png"] = png(Image.fromarray(olive).convert("RGBA"))
    v = ((60 + np.linspace(0, -6, B)[None].repeat(B, 0) + 200) * 100).astype(np.int64)        # dry ground 60 m up, sloping
    hp = np.stack([v >> 16, (v >> 8) & 255, v & 255, np.full_like(v, 255)], axis=-1).astype(np.uint8)
    store["renders/a0/0_0.h.png"] = png(Image.fromarray(hp, "RGBA"))
    drawn = np.full((B, B, 3), (110, 180, 50), np.uint8)
    drawn[160:480, 320:640] = (5, 74, 125)
    got = BD.false_ponds(store, "", 0, 0, 0, {(0, 0)}, png(Image.fromarray(drawn)))
    assert got.shape == (B // 16, B // 16) and got[10:30, 20:40].all() and got.sum() == 400


def test_r18_lake_pinned_just_outside_the_block_still_protects_its_shore_inside(monkeypatch):
    monkeypatch.setattr(BD, "BLOCK", B)
    rng = np.random.default_rng(3)
    store = Store()
    olive = np.clip(np.array((85, 93, 69), np.float32) + rng.normal(0, 9, (B, B, 1)), 0, 255).astype(np.uint8)
    store["renders/a0/0_0.png"] = png(Image.fromarray(olive).convert("RGBA"))
    v = ((60 + np.linspace(0, -6, B)[None].repeat(B, 0) + 200) * 100).astype(np.int64)
    hp = np.stack([v >> 16, (v >> 8) & 255, v & 255, np.full_like(v, 255)], axis=-1).astype(np.uint8)
    store["renders/a0/0_0.h.png"] = png(Image.fromarray(hp, "RGBA"))
    n, c = B // 16, BD.MARGIN
    w = np.zeros((n + 2 * c, n + 2 * c), np.float32); w[:, :c] = 1.0          # the lake fills the west margin only
    monkeypatch.setattr(BD, "water_plan", lambda *a, **k: (None, BD.torch.from_numpy(w)))
    drawn = np.full((B, B, 3), (110, 180, 50), np.uint8)
    drawn[:, :8 * 16] = (5, 74, 125)                                          # the model's shore, eight cells into the block
    assert not BD.false_ponds(store, "", 0, 0, 0, {(0, 0)}, png(Image.fromarray(drawn))).any()

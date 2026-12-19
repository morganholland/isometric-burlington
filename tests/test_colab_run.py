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
    # a pinned neighbour means fewer windows to draw than a block drawn alone would need
    assert all(r["evals"] > 0 for r in log.values())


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

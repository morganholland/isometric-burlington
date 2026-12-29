"""The tiles job: drawn blocks + render alpha -> pyramid on R2 + manifest."""
import io, json, sys, types
from pathlib import Path
import pytest
from botocore.exceptions import ClientError
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))


def png(im):
    b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()


def setup(monkeypatch, tmp_path, blocks, drawn_missing=()):
    import job
    B = 4096
    store, puts = {}, {}
    for bx, by in blocks:
        r = Image.new("RGBA", (B, B), (10, 20, 30, 255))
        r.paste((0, 0, 0, 0), (0, 0, B, 1024))                      # top quarter outside the map
        store[f"renders/a1/{bx}_{by}.png"] = png(r)
        if (bx, by) not in drawn_missing:
            store[f"drawn/map/a1/{bx}_{by}.png"] = png(Image.new("RGB", (B, B), (200, 100, 50)))

    def get(k):
        if k not in store:
            raise ClientError({"Error": {"Code": "NoSuchKey", "Message": "The specified key does not exist."}}, "GetObject")
        return store[k]

    def put_dir(local, prefix, cache="no-cache"):
        n = 0
        for p in Path(local).rglob("*.webp"):
            puts[f"{prefix}/{p.relative_to(local).as_posix()}"] = cache; n += 1
        return n
    monkeypatch.setattr(job, "r2", types.SimpleNamespace(get_bytes=get, put_dir=put_dir,
                                                       put_bytes=lambda k, d, ct=None, cache=None: store.__setitem__(k, d)))
    real = json.load(open(ROOT / "data" / "grid.json"))
    real["angles"][1]["blocks"] = [list(b) for b in blocks]
    monkeypatch.setattr(job.json, "load", lambda f: real)
    return job, store, puts


def test_tiles_cut_masked_and_manifest_updated(monkeypatch, tmp_path):
    job, store, puts = setup(monkeypatch, tmp_path, [(0, 0), (4096, 0)])
    store["manifest.json"] = json.dumps({"minZoom": -2, "maxZoom": 0, "angles": ["map-v1", None, None, None]}).encode()
    r = job.run_tiles({"angle": 1, "kind": "map-v1", "min_zoom": -2}, tmp_path, open(tmp_path / "log", "w"))
    assert r["native_tiles"] == 2 * 8 * 6                      # top 2 of 8 tile rows are clear: skipped
    assert "map-v1/a1/0/0/2.webp" in puts and "map-v1/a1/0/0/0.webp" not in puts
    assert "map-v1/a1/-2/0/0.webp" in puts and all("immutable" in c for c in puts.values())
    assert json.loads(store["manifest.json"])["angles"] == ["map-v1", "map-v1", None, None]
    assert not (tmp_path / "tiles").exists()


def test_tiles_refuse_a_half_drawn_angle(monkeypatch, tmp_path):
    job, store, puts = setup(monkeypatch, tmp_path, [(0, 0), (4096, 0)], drawn_missing=[(4096, 0)])
    with pytest.raises(RuntimeError, match="1 drawn blocks missing"):
        job.run_tiles({"angle": 1, "kind": "map-v1", "min_zoom": -1}, tmp_path, open(tmp_path / "log", "w"))
    assert "manifest.json" not in store


def test_r9_double_detail_blocks_become_zoom_1_tiles_and_a_preview_entry(monkeypatch, tmp_path):
    job, store, puts = setup(monkeypatch, tmp_path, [])
    B = 4096
    for bx, by in [(-4096, 0), (0, 0)]:
        store[f"x2/renders/a0/{bx}_{by}.png"] = png(Image.new("RGBA", (B, B), (1, 2, 3, 255)))
        store[f"x2/drawn/r/a0/{bx}_{by}.png"] = png(Image.new("RGB", (B, B), (200, 100, 50)))
    monkeypatch.setattr(job.json, "load", lambda f: {"areas": {"t": {"0": [[-4096, 0], [0, 0]]}}})
    before = {"minZoom": -7, "maxZoom": 0, "angles": ["map-v1"] * 4}
    store["manifest.json"] = json.dumps(before).encode()
    j = {"angle": 0, "kind": "map-v1", "area": "t", "run": "r"}
    r = job.run_tiles(j, tmp_path, open(tmp_path / "log", "w"))
    assert r["tiles"] == 2 * 64 and set(puts) == {f"map-v1/a0/1/{x}/{y}.webp" for x in range(-8, 8) for y in range(8)}
    man = json.loads(store["manifest.json"])
    # bounds are in ordinary map pixels: half the double-detail ones; nothing the live map reads has changed
    assert man["x2_preview"] == {"0": {"kind": "map-v1", "zoom": 1, "bounds": [-2048, 0, 2048, 2048], "area": "t"}}
    assert {k: man[k] for k in before} == before and "x2" not in man
    job.run_tiles({**j, "live": True}, tmp_path, open(tmp_path / "log", "w"))
    man = json.loads(store["manifest.json"])
    assert man["x2"]["0"]["bounds"] == [-2048, 0, 2048, 2048] and man["x2_preview"] == {}


def test_r9_redrawing_a_view_drops_the_double_detail_cut_from_the_old_drawing(monkeypatch, tmp_path):
    job, store, puts = setup(monkeypatch, tmp_path, [(0, 0)])
    x2 = {"1": {"kind": "x2-a", "zoom": 1, "bounds": [0, 0, 1, 1]}, "0": {"kind": "x2-b", "zoom": 1, "bounds": [0, 0, 1, 1]}}
    store["manifest.json"] = json.dumps({"minZoom": -1, "maxZoom": 0, "angles": ["map-v1", "map-v1", None, None], "x2": x2}).encode()
    job.run_tiles({"angle": 1, "kind": "map-v1", "min_zoom": -1}, tmp_path, open(tmp_path / "log", "w"))
    assert json.loads(store["manifest.json"])["x2"] == x2               # same drawing published again: kept
    job.run_tiles({"angle": 1, "kind": "map-v2", "min_zoom": -1}, tmp_path, open(tmp_path / "log", "w"))
    assert json.loads(store["manifest.json"])["x2"] == {"0": x2["0"]}


def test_r9_a_half_drawn_area_is_not_published(monkeypatch, tmp_path):
    job, store, puts = setup(monkeypatch, tmp_path, [])
    store["x2/renders/a0/0_0.png"] = png(Image.new("RGBA", (4096, 4096), (1, 2, 3, 255)))
    monkeypatch.setattr(job.json, "load", lambda f: {"areas": {"t": {"0": [[0, 0]]}}})
    store["manifest.json"] = b'{"angles": []}'
    with pytest.raises(RuntimeError, match="1 double-detail blocks missing"):
        job.run_tiles({"angle": 0, "kind": "map-v1", "area": "t", "run": "r"}, tmp_path, open(tmp_path / "log", "w"))
    assert not puts and store["manifest.json"] == b'{"angles": []}'


def setup_ext(monkeypatch, tmp_path, blocks, drawn_missing=()):
    """A piece of new ground ("newtown") whose blocks sit beside the live map's, drawn into the live run."""
    job, store, puts = setup(monkeypatch, tmp_path, [(0, 0)])
    import ext
    for bx, by in blocks:
        store[f"renders/a1/{bx}_{by}.png"] = png(Image.new("RGBA", (4096, 4096), (10, 20, 30, 255)))
        if (bx, by) not in drawn_missing:
            store[f"drawn/map2/a1/{bx}_{by}.png"] = png(Image.new("RGB", (4096, 4096), (200, 100, 50)))
    monkeypatch.setattr(ext, "blocks", lambda name, angle=0: [list(b) for b in blocks] if name == "newtown" else [])
    store["manifest.json"] = json.dumps({"minZoom": -2, "maxZoom": 0, "angles": ["map-v1"] * 4}).encode()
    return job, store, puts


def test_r9_new_ground_is_cut_as_its_own_preview_layer_and_the_live_map_is_untouched(monkeypatch, tmp_path):
    job, store, puts = setup_ext(monkeypatch, tmp_path, [(4096, 0), (8192, 0)])
    r = job.run_tiles({"angle": 1, "kind": "ext-newtown-1", "ext": "newtown", "run": "map2", "min_zoom": -2},
                      tmp_path, open(tmp_path / "log", "w"))
    assert r["native_tiles"] == 2 * 8 * 8
    assert all(k.startswith("ext-newtown-1/a1/") for k in puts), "nothing written under the live map's tiles"
    assert "ext-newtown-1/a1/0/8/0.webp" in puts and "ext-newtown-1/a1/0/0/0.webp" not in puts   # only the new blocks
    assert "ext-newtown-1/a1/-2/2/0.webp" in puts                # and its own smaller zoom levels
    man = json.loads(store["manifest.json"])
    assert man["angles"] == ["map-v1"] * 4                       # the live views are as they were
    assert "ext" not in man
    assert man["ext_preview"]["1"] == [{"kind": "ext-newtown-1", "bounds": [4096, 0, 12288, 4096], "area": "newtown"}]


def test_r9_a_second_piece_joins_the_first_and_a_redraw_replaces_its_own_entry(monkeypatch, tmp_path):
    job, store, puts = setup_ext(monkeypatch, tmp_path, [(4096, 0)])
    log = open(tmp_path / "log", "w")
    store["manifest.json"] = json.dumps({"minZoom": -2, "maxZoom": 0, "angles": ["map-v1"] * 4, "ext_preview": {
        "1": [{"kind": "ext-other-1", "bounds": [0, 4096, 4096, 8192], "area": "other"},
              {"kind": "ext-newtown-0", "bounds": [0, 0, 1, 1], "area": "newtown"}]}}).encode()
    job.run_tiles({"angle": 1, "kind": "ext-newtown-1", "ext": "newtown", "run": "map2", "min_zoom": -2}, tmp_path, log)
    got = json.loads(store["manifest.json"])["ext_preview"]["1"]
    assert [e["kind"] for e in got] == ["ext-other-1", "ext-newtown-1"]


def test_r14_going_live_moves_the_piece_from_preview_to_everyone(monkeypatch, tmp_path):
    job, store, puts = setup_ext(monkeypatch, tmp_path, [(4096, 0)])
    log = open(tmp_path / "log", "w")
    job.run_tiles({"angle": 1, "kind": "ext-newtown-1", "ext": "newtown", "run": "map2", "min_zoom": -2}, tmp_path, log)
    job.run_tiles({"angle": 1, "kind": "ext-newtown-1", "ext": "newtown", "run": "map2", "min_zoom": -2, "live": True}, tmp_path, log)
    man = json.loads(store["manifest.json"])
    assert [e["kind"] for e in man["ext"]["1"]] == ["ext-newtown-1"]
    assert man["ext_preview"].get("1", []) == []


def test_r9_new_ground_with_an_undrawn_block_is_refused(monkeypatch, tmp_path):
    job, store, puts = setup_ext(monkeypatch, tmp_path, [(4096, 0), (8192, 0)], drawn_missing=[(8192, 0)])
    before = store["manifest.json"]
    with pytest.raises(RuntimeError, match="1 drawn blocks missing"):
        job.run_tiles({"angle": 1, "kind": "ext-newtown-1", "ext": "newtown", "run": "map2", "min_zoom": -2},
                      tmp_path, open(tmp_path / "log", "w"))
    assert store["manifest.json"] == before


def test_r9_new_ground_never_writes_over_tiles_that_belong_to_something_else(monkeypatch, tmp_path):
    job, store, puts = setup_ext(monkeypatch, tmp_path, [(4096, 0)])
    store["manifest.json"] = json.dumps({"minZoom": -2, "maxZoom": 0, "angles": ["map-v1"] * 4,
                                         "x2": {"0": {"kind": "x2-downtown-1", "zoom": 1, "bounds": [0, 0, 1, 1], "area": "downtown"}},
                                         "ext": {"1": [{"kind": "ext-other-1", "bounds": [0, 0, 1, 1], "area": "other"}]}}).encode()
    for kind in ("map-v1", "x2-downtown-1", "ext-other-1"):
        with pytest.raises(RuntimeError, match="its own kind"):
            job.run_tiles({"angle": 1, "kind": kind, "ext": "newtown", "run": "map2", "min_zoom": -2},
                          tmp_path, open(tmp_path / "log", "w"))
    assert puts == {}


def test_a_failed_read_of_the_tile_index_stops_the_job_and_leaves_it_alone(monkeypatch, tmp_path):
    job, store, puts = setup(monkeypatch, tmp_path, [(0, 0), (4096, 0)])
    before = json.dumps({"minZoom": -2, "maxZoom": 0, "angles": ["map-v1", "map-v1", "map-v1", "map-v1"]}).encode()
    store["manifest.json"] = before
    real_get = job.r2.get_bytes

    def flaky(k):
        if k == "manifest.json":
            raise RuntimeError('Connect timeout on endpoint URL: "https://0404NoSuchKey.r2.example/bucket/manifest.json"')
        return real_get(k)
    job.r2.get_bytes = flaky
    with pytest.raises(RuntimeError, match="Connect timeout"):
        job.run_tiles({"angle": 1, "kind": "map-v2", "min_zoom": -1}, tmp_path, open(tmp_path / "log", "w"))
    assert store["manifest.json"] == before


def test_harmonize_seam_reduces_brightness_jump_and_preserves_interior():
    import numpy as np
    import tiles

    neighbor = Image.new("RGBA", (128, 128), (120, 140, 160, 255))
    block = Image.new("RGBA", (128, 128), (180, 140, 160, 255))
    out = tiles.harmonize_seam(block, neighbor, side="left", band=32, strength=0.8)
    arr = np.asarray(out)
    # Seam column moved strongly toward neighbor's R=120; interior past band stays R=180
    assert abs(int(arr[64, 0, 0]) - 132) <= 2
    assert int(arr[64, 64, 0]) == 180


def test_normalize_water_shifts_only_masked_water_pixels():
    import numpy as np
    import tiles

    block = Image.new("RGBA", (64, 64), (40, 100, 150, 255))
    mask = np.zeros((64, 64), dtype=bool)
    mask[:, :32] = True
    out = tiles.normalize_water(block, mask, target_rgb=(20, 80, 130), blend=0.5)
    arr = np.asarray(out)
    assert tuple(arr[10, 10, :3]) == (30, 90, 140)   # water shifted halfway toward target
    assert tuple(arr[10, 48, :3]) == (40, 100, 150)  # land untouched


def test_harmonize_grid_blends_adjacent_blocks():
    import numpy as np
    import tiles

    blocks = {
        (0, 0): Image.new("RGBA", (64, 64), (100, 100, 100, 255)),
        (1, 0): Image.new("RGBA", (64, 64), (160, 100, 100, 255)),
    }
    out = tiles.harmonize_grid(blocks, band=16, strength=0.5)
    assert set(out.keys()) == {(0, 0), (1, 0)}
    seam_r = int(np.asarray(out[(1, 0)])[32, 0, 0])
    assert abs(seam_r - 130) <= 2


def test_promote_ext_moves_preview_entries_to_live_without_recutting(monkeypatch, tmp_path):
    job, store, puts = setup(monkeypatch, tmp_path, [])
    store["manifest.json"] = json.dumps({
        "minZoom": -7, "maxZoom": 0, "angles": ["map-v1"] * 4,
        "x2": {"0": {"kind": "x2-downtown-1", "zoom": 1, "bounds": [0, 0, 1, 1], "area": "downtown"}},
        "ext": {"0": [{"kind": "ext-shelburne-old", "area": "shelburne", "bounds": [0, 0, 1, 1]}]},
        "ext_preview": {
            "0": [
                {"kind": "ext-shelburne-a0-1", "area": "shelburne", "bounds": [1, 1, 2, 2]},
                {"kind": "ext-keep-preview", "area": "future", "bounds": [3, 3, 4, 4]},
            ],
            "1": [{"kind": "ext-essex-a1-1", "area": "essex-core", "bounds": [5, 5, 6, 6]}],
        },
    }).encode()
    res = job.run_promote_ext({"type": "promote_ext", "name": "promote-test", "areas": ["shelburne", "essex-core"]},
                              tmp_path, open(tmp_path / "log", "w"))
    man = json.loads(store["manifest.json"])
    assert res["promoted"] == 2 and puts == {}
    assert man["x2"]["0"]["kind"] == "x2-downtown-1"
    assert man["ext"]["0"] == [{"kind": "ext-shelburne-a0-1", "area": "shelburne", "bounds": [1, 1, 2, 2]}]
    assert man["ext"]["1"] == [{"kind": "ext-essex-a1-1", "area": "essex-core", "bounds": [5, 5, 6, 6]}]
    assert man["ext_preview"] == {"0": [{"kind": "ext-keep-preview", "area": "future", "bounds": [3, 3, 4, 4]}]}
    with pytest.raises(RuntimeError, match="no matching"):
        job.run_promote_ext({"type": "promote_ext", "name": "promote-none", "areas": ["missing"]},
                            tmp_path, open(tmp_path / "log", "w"))


"""The tiles job: drawn blocks + render alpha -> pyramid on R2 + manifest."""
import io, json, sys, types
from pathlib import Path
import pytest
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))


def png(im):
    b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()


def setup(monkeypatch, tmp_path, blocks, drawn_missing=()):
    import job, tiles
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
            raise RuntimeError("An error occurred (NoSuchKey)")
        return store[k]

    def put_dir(local, prefix, cache="no-cache"):
        n = 0
        for p in Path(local).rglob("*.webp"):
            puts[f"{prefix}/{p.relative_to(local).as_posix()}"] = cache; n += 1
        return n
    monkeypatch.setattr(job, "r2", types.SimpleNamespace(get_bytes=get, put_dir=put_dir,
                                                       put_bytes=lambda k, d, ct=None, cache=None: store.__setitem__(k, d)))
    monkeypatch.setattr(tiles, "set_cors", lambda: None)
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

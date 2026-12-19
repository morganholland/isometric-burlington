"""Extensions: new ground added to the map at normal detail (docs/PLAN-shelburne.md)."""
import io, json, sys, types
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
import geo, ext  # noqa: E402

B = geo.BLOCK
BASE = [{tuple(b) for b in a["blocks"]} for a in json.load(open(ROOT / "data" / "grid.json"))["angles"]]
# places the Shelburne piece exists for: lat, lon
SPOTS = {"village green": (44.3806, -73.2276), "Shelburne Museum": (44.3745, -73.2305), "the Inn": (44.3936, -73.2716),
         "Farm Barn": (44.3952, -73.2585), "Coach Barn": (44.3860, -73.2680), "Route 7 north of the village": (44.4050, -73.2180)}


def test_r1_new_blocks_are_on_the_block_grid_in_raster_order_and_never_repeat_the_map():
    for a in range(4):
        blocks = ext.blocks("shelburne", a)
        assert blocks and all(bx % B == 0 and by % B == 0 for bx, by in blocks)
        assert blocks == sorted(blocks, key=lambda b: (b[1], b[0])) and len({tuple(b) for b in blocks}) == len(blocks)
        assert not ({tuple(b) for b in blocks} & BASE[a])


def test_r2_every_named_spot_is_drawn_in_every_view_at_ground_and_roof_height():
    for a in range(4):
        have = {tuple(b) for b in ext.blocks("shelburne", a)} | BASE[a]
        for name, (lat, lon) in SPOTS.items():
            for h in (0.0, 70.0):
                e, n, u = geo.lla_to_enu(lat, lon, h)
                x, y = geo.enu_to_px(a, float(e), float(n), float(u))
                assert (x // B * B, y // B * B) in have, (a, name, h)


def test_r3_the_new_ground_joins_the_map_with_no_gap():
    """Starting from the old map, every new block can be reached through side-by-side neighbours."""
    for a in range(4):
        new = {tuple(b) for b in ext.blocks("shelburne", a)}
        reached, frontier = set(), set(BASE[a])
        while frontier:
            nxt = {(x + dx, y + dy) for x, y in frontier for dx, dy in ((B, 0), (-B, 0), (0, B), (0, -B))} & (new - reached)
            reached |= nxt; frontier = nxt
        assert reached == new, (a, sorted(new - reached))


def test_r4_the_saved_grid_matches_the_code_and_leaves_the_live_grid_alone():
    g = json.load(open(ROOT / "data" / "grid_ext.json"))
    assert g["prefix"] == "" and g["pixel_m"] == geo.PIXEL_M and g["base"] is True
    for a in range(4):
        assert g["areas"]["shelburne"][str(a)] == ext.blocks("shelburne", a)
        assert len(g["regions"]["shelburne"][str(a)]) >= 4
    assert g["runs"]["shelburne"] == "map2"       # drawn into the live map's run, so new blocks pin to the old edge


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

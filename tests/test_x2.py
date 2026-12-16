"""The double-detail ("2x") block grid and its render job (docs/PLAN-downtown-2x.md)."""
import io, json, sys, types
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
import geo, x2  # noqa: E402


def test_r1_downtown_blocks_cover_the_area_on_the_block_grid_inside_the_map():
    blocks = x2.blocks("downtown")
    B = geo.BLOCK
    assert blocks and all(bx % B == 0 and by % B == 0 for bx, by in blocks)
    assert blocks == sorted(blocks, key=lambda b: (b[1], b[0])) and len({tuple(b) for b in blocks}) == len(blocks)
    a = x2.AREAS["downtown"]
    # every corner of the area, at street level and at roof height, falls in one of the blocks
    for lat in (a["s"], a["n"]):
        for lon in (a["w"], a["e"]):
            for h in a["h"]:
                x, y = x2.to_px(0, lat, lon, h)
                assert any(bx <= x < bx + B and by <= y < by + B for bx, by in blocks), (lat, lon, h)
    # Church Street, where the test patch was drawn, is inside
    x, y = x2.to_px(0, 44.4780, -73.2127, 35)
    assert any(bx <= x < bx + B and by <= y < by + B for bx, by in blocks)
    # a 2x block's ground lies in a block the normal map has
    have = {tuple(b) for b in json.load(open(ROOT / "data" / "grid.json"))["angles"][0]["blocks"]}
    assert all(((bx // 2) // B * B, (by // 2) // B * B) in have for bx, by in blocks)


def test_r2_render_job_renders_only_missing_blocks_at_half_pixel_size_under_x2(monkeypatch, tmp_path):
    import job
    blocks = x2.blocks("downtown")
    done_already = tuple(blocks[0])
    uploads, calls = [], []

    class Client:
        def head_object(self, Bucket, Key):
            if Key != f"x2/renders/a0/{done_already[0]}_{done_already[1]}.png":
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
    monkeypatch.setattr(job.geo, "BLOCK", 32); monkeypatch.setattr(job.geo, "FRAME", 8)   # tiny pictures, same layout
    monkeypatch.setattr(x2, "blocks", lambda area, angle=0: blocks)
    res = job.run_render_blocks({"type": "render_blocks", "name": "t", "angle": 0, "area": "downtown"}, tmp_path, io.StringIO())
    assert res == {"blocks": len(blocks), "done": len(blocks)}
    assert len(calls) == len(blocks) - 1 and done_already not in {tuple(map(int, Path(c[c.index('--out') + 1]).name[1:].split('_'))) for c in calls}                       # the block already in R2 was skipped
    assert all(c[c.index("--pixelM") + 1] == str(x2.PIXEL_M) for c in calls)
    assert len(uploads) == 2 * (len(blocks) - 1) and all(k.startswith("x2/renders/a0/") for k in uploads)

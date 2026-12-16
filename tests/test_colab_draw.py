"""CPU tests of the Colab drawing path (docs/PLAN-colab-draw.md) with a stand-in model: no GPU, no network."""
import io, json, sys
from pathlib import Path

import numpy as np
import pytest
import torch
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline" / "remote"))
import colab_draw as CD  # noqa: E402


def png(im):
    b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()


def blocky(size, seed=0):
    """A random picture that is constant inside every 16 px cell, so the stand-in model can reproduce it exactly."""
    rng = np.random.default_rng(seed)
    a = rng.integers(0, 256, (size // 16, size // 16, 3), dtype=np.uint8).repeat(16, 0).repeat(16, 1)
    return Image.fromarray(a, "RGB")


def test_r1_draws_the_patch_registered_to_its_render():
    # R1: the drawing covers exactly the render's pixels (same size, nothing shifted by the margin)
    render = blocky(1024).convert("RGBA")
    canvas = CD.patch_canvas(render)
    assert canvas.size == (1024 + 2 * 256, 1024 + 2 * 256)
    img, facts = CD.draw_patch(CD.FakeModel(), CD.fake_denoise(canvas), [-3072, -1088], 1024)
    assert img.size == (1024, 1024) and facts["evals"] > 0
    diff = np.abs(np.asarray(img, dtype=int) - np.asarray(render.convert("RGB"), dtype=int))
    assert diff.max() <= 2


def test_r2_out_of_memory_falls_back_to_tiles_with_the_same_picture():
    # R2: a GPU too small to decode the patch at once still produces the same picture
    lat = torch.rand(3, 72, 72)
    whole, how = CD.decode(CD.FakeModel(), lat)
    assert how == "whole"

    class Small(CD.FakeModel):
        def decode_to_images(self, x):
            if x.shape[-1] > 40:
                raise torch.OutOfMemoryError("too big")
            return super().decode_to_images(x)
    tiled, how = CD.decode(Small(), lat, tile=32, ctx=4)
    assert how == "tiled" and np.array_equal(np.asarray(tiled), np.asarray(whole))


def test_r3_live_map_crop_covers_the_same_ground():
    # R3: the "live map today" panel is cut from the live tiles under the patch, at half its pixel size
    asked = []

    def get(url):
        asked.append(url)
        tx, ty = (int(v) for v in url.rsplit(".", 1)[0].split("/")[-2:])
        return png(Image.new("RGB", (512, 512), (tx % 256, ty % 256, 7)))
    im = CD.live_crop(0, [-3072, -1088], 2048, 2.0, get)
    assert im.size == (2048, 2048)
    # live pixels x -1536..-512 (tiles -3,-2), y -544..480 (tiles -2..0)
    assert sorted(asked) == sorted(f"{CD.PUBLIC}/map-v1/a0/0/{tx}/{ty}.webp" for tx in (-3, -2) for ty in (-2, -1, 0))
    assert im.getpixel((0, 0)) == (253, 254, 7) and im.getpixel((2047, 2047)) == (254, 0, 7)
    assert CD.live_crop(0, [0, 0], 1024, 2.0, lambda url: None) is None


def test_r4_whole_run_writes_picture_comparison_and_result(tmp_path, monkeypatch, capsys):
    # R4: one command leaves drawn.png, compare.jpg and result.json, and prints one RESULT line
    render = blocky(1024, 3).convert("RGBA")
    monkeypatch.setattr(CD, "fetch", lambda url, tries=5: png(render) if url.endswith("render.png") else None)
    CD.main(["--out", str(tmp_path), "--fake", "--render", "render.png", "--other", ""])
    res = json.loads((tmp_path / "result.json").read_text())
    assert res["state"] == "done" and res["evals"] > 0 and "block_minutes_estimate" in res
    assert Image.open(tmp_path / "drawn.png").size == (1024, 1024)
    assert Image.open(tmp_path / "compare.jpg").size[0] == 900 * 2      # render + drawing; no live tiles, no other
    assert capsys.readouterr().out.count("RESULT ") == 1


def test_r5_failure_is_reported_not_hidden(tmp_path, monkeypatch, capsys):
    # R5: a render with holes is refused, and the failure lands in result.json and the RESULT line
    holed = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    monkeypatch.setattr(CD, "fetch", lambda url, tries=5: png(holed))
    with pytest.raises(SystemExit):
        CD.main(["--out", str(tmp_path), "--fake"])
    res = json.loads((tmp_path / "result.json").read_text())
    assert res["state"] == "failed" and "holes" in res["error"]
    assert '"state": "failed"' in capsys.readouterr().out


def test_r2b_other_errors_are_not_swallowed_and_cudnn_out_of_memory_is_handled():
    class Broken(CD.FakeModel):
        def decode_to_images(self, x):
            raise RuntimeError("shape mismatch")
    with pytest.raises(RuntimeError, match="shape mismatch"):
        CD.decode(Broken(), torch.rand(3, 72, 72))

    class Cudnn(CD.FakeModel):
        def decode_to_images(self, x):
            if x.shape[-1] > 40:
                raise RuntimeError("cuDNN error: CUDNN_STATUS_ALLOC_FAILED: CUDA out of memory")
            return super().decode_to_images(x)
    assert CD.decode(Cudnn(), torch.rand(3, 72, 72), tile=32)[1] == "tiled"


def test_r6_block_estimate_counts_the_windows_a_real_block_takes():
    # R6: the per-block time estimate uses the 340 model calls a real 4096 px block took in production logs
    assert CD.block_calls(48) == 340
    assert CD.block_calls(32) > CD.block_calls(48)      # a tighter stride means more windows


def test_r7_notebook_runs_files_that_exist_and_holds_no_secrets():
    # R7: the notebook is valid, calls scripts that are in the repo, and asks for no key
    nb = json.loads((ROOT / "notebooks" / "colab_draw_test.ipynb").read_text())
    src = "\n".join("".join(c["source"]) for c in nb["cells"])
    assert nb["nbformat"] == 4 and nb["metadata"]["accelerator"] == "GPU"
    for path in ("pipeline/remote/colab_setup.sh", "pipeline/remote/colab_draw.py"):
        assert f"/content/iso/{path}" in src and (ROOT / path).exists()
    setup = (ROOT / "pipeline" / "remote" / "colab_setup.sh").read_text()
    assert "/content/isovenv/bin/python" in src and "VENV=$ROOT/isovenv" in setup
    assert "AITK=/content/ai-toolkit" in src and "AITK=$ROOT/ai-toolkit" in setup
    assert "rm -rf /content/out" in src                 # a rerun can never show an earlier run's result
    assert not any(w in src for w in ("userdata", "getpass", "API_KEY", "SECRET", "HF_TOKEN"))


def test_r8_same_caption_everywhere():
    # R8: Colab draws with the caption the model was trained with
    sys.path.insert(0, str(ROOT / "pipeline"))
    import caption
    assert CD.CAPTION == caption.CAPTION and "Burlington city-builder style" in caption.CAPTION
    import job
    assert job.CAPTION == caption.CAPTION


def test_r9_small_gpu_plan_names_every_window_before_drawing_starts():
    # R9: on a small GPU each window's picture is read before the drawing model is loaded back, so the list
    # made up front must be exactly the windows the sampler asks for, and the part swap happens before decoding
    render = blocky(2048, 3).convert("RGBA")
    canvas = CD.patch_canvas(render)
    inner, asked, order = CD.fake_denoise(canvas), [], []

    def denoise(xw, s, pos):
        asked.append(pos); order.append("draw")
        return inner(xw, s, pos)

    class Model(CD.FakeModel):
        def decode_to_images(self, lat):
            order.append("decode")
            return super().decode_to_images(lat)

    img, facts = CD.draw_patch(Model(), denoise, [-3072, -1088], 2048, before_decode=lambda: order.append("swap"))
    side = 2048 // 16 + 2 * CD.MARGIN
    planned = CD.S.positions(torch.zeros(side, side))
    assert set(planned) == set(asked) and len(planned) == len(set(planned))
    assert order.index("swap") == facts["evals"] and order[-1] == "decode"

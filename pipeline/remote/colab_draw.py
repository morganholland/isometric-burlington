"""Draw one patch of the map on a Google Colab GPU, with no keys at all.

Everything it reads is public (the 3D render and our trained LoRA in the public R2 bucket, the model
on Hugging Face). Everything it writes stays in the output folder, for the notebook to show and
download. Same model, caption, sampler and seed as pipeline/remote/draw.py; a patch is drawn alone
(no finished neighbours to pin to, its margin mirrored) and has no lake pinning, so pick a spot
without open water.

    python3 colab_draw.py --out /content/out            # Church Street at twice today's detail
    python3 colab_draw.py --out out --fake              # CPU dry run with a stand-in model
"""
import argparse, io, json, math, os, sys, time, traceback, urllib.request
from pathlib import Path

import numpy as np
import torch
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import sampler as S  # noqa: E402
import canvas as Cv  # noqa: E402
from caption import CAPTION  # noqa: E402

PUBLIC = "https://pub-9c551c98dab048f484c2c7e896e92cc0.r2.dev"
LORA_KEY = "runs/train-lora3/out/train-lora3/train-lora3.safetensors"
# The Church Street render of the high-res trial: 2048 px at 11.5 cm/px (today's map is 23 cm/px).
DEFAULT = {"render": "runs/hires-trial-1/renders/-3072_-1088.png", "frame": [-3072, -1088], "scale": 2.0, "angle": 0,
           "other": "runs/hires-trial-1/web/church-st_2880x2880.webp"}
LAT, MARGIN, SEED, TILE = 16, 16, 20261109, 512
PAPER = (243, 245, 244)


def fetch(url, tries=5):
    """Bytes of a public URL, None on 404. Other failures are retried, then raised."""
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "iso-burlington-colab"})
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            err = e
        except Exception as e:  # noqa: BLE001
            err = e
        time.sleep(2 + 3 * i)
    raise RuntimeError(f"could not download {url}: {err}")


def fetch_to(url, path):
    data = fetch(url)
    if data is None:
        raise RuntimeError(f"{url} does not exist")
    Path(path).write_bytes(data)
    return path


def live_crop(angle, frame, size, scale, get=None):
    """Today's live map over the same ground as a patch (frame and size in patch pixels), resized to the
    patch's size. None when no live tile covers it."""
    get = get or fetch
    x0, y0, w = frame[0] / scale, frame[1] / scale, size / scale
    tx0, tx1 = math.floor(x0 / TILE), math.floor((x0 + w - 1) / TILE)
    ty0, ty1 = math.floor(y0 / TILE), math.floor((y0 + w - 1) / TILE)
    sheet = Image.new("RGB", ((tx1 - tx0 + 1) * TILE, (ty1 - ty0 + 1) * TILE), PAPER)
    got = False
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            raw = get(f"{PUBLIC}/map-v1/a{angle}/0/{tx}/{ty}.webp")
            if raw:
                sheet.paste(Image.open(io.BytesIO(raw)).convert("RGB"), ((tx - tx0) * TILE, (ty - ty0) * TILE))
                got = True
    if not got:
        return None
    ox, oy = int(round(x0 - tx0 * TILE)), int(round(y0 - ty0 * TILE))
    return sheet.crop((ox, oy, ox + int(round(w)), oy + int(round(w)))).resize((size, size), Image.LANCZOS)


def patch_canvas(render_rgba):
    """The patch plus a mirrored MARGIN on every side, clear pixels filled: what the model is shown."""
    size = render_rgba.size[0]
    m = MARGIN * LAT
    canvas = Image.new("RGBA", (size + 2 * m, size + 2 * m))
    canvas.paste(render_rgba, (m, m))
    arr = Cv.mirror_missing(np.asarray(canvas), {}, m, size)
    return Image.fromarray(Cv.pushpull_fill(arr[..., :3], arr[..., 3]), "RGB")


def decode(model, lat, tile=64, ctx=4):
    """Latents (C, H, W) -> PIL image. Whole at once when the GPU has room; if it runs out of memory,
    in tiles that each see `ctx` cells of their surroundings and keep only their own middle."""
    try:
        with torch.no_grad():
            return model.decode_to_images(lat[None].to(model.device_torch, model.torch_dtype))[0], "whole"
    except RuntimeError as e:      # torch.OutOfMemoryError is one; cuDNN reports a plain RuntimeError
        if not isinstance(e, torch.OutOfMemoryError) and "out of memory" not in str(e).lower():
            raise
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    C, H, W = lat.shape
    out = Image.new("RGB", (W * LAT, H * LAT))
    for y in range(0, H, tile):
        for x in range(0, W, tile):
            y0, x0, y1, x1 = max(y - ctx, 0), max(x - ctx, 0), min(y + tile + ctx, H), min(x + tile + ctx, W)
            with torch.no_grad():
                im = model.decode_to_images(lat[None, :, y0:y1, x0:x1].to(model.device_torch, model.torch_dtype))[0]
            h, w = min(tile, H - y), min(tile, W - x)
            cy, cx = (y - y0) * LAT, (x - x0) * LAT
            out.paste(im.convert("RGB").crop((cx, cy, cx + w * LAT, cy + h * LAT)), (x * LAT, y * LAT))
    return out, "tiled"


def window_positions(side, stride=48):
    """Every (y, x) the sampler calls the model at on a square canvas with nothing pinned, in first-use order."""
    pos = []
    for k in range(len(S.TURBO_SIGMAS) - 1):
        st = S.window_starts(side, S.WIN, stride, stride // 2 if k % 2 else 0)
        pos += [(y, x) for y in st for x in st if (y, x) not in pos]
    return pos


def draw_patch(model, denoise, frame, size, angle=0, stride=48, before_decode=None):
    """Joint-sample one square patch. `denoise(x_win, sigma, (y, x)) -> velocity` over the patch's canvas.
    `before_decode()` runs between sampling and decoding (a small GPU swaps model parts there).
    Returns (image of the patch, facts about the run)."""
    assert size % LAT == 0 and size >= S.WIN * LAT, "patch must be a multiple of 16 px and at least 1024 px"
    dev = model.device_torch
    C = model.model.config.in_channels
    H = W = size // LAT + 2 * MARGIN
    y0, x0 = math.floor(frame[1] / LAT) - MARGIN, math.floor(frame[0] / LAT) - MARGIN
    noise = S.global_noise(C, y0, x0, H, W, SEED + angle, dev)
    free = torch.zeros(H, W, device=dev)          # nothing pinned: no finished neighbours, no lake
    t0 = time.time()
    x, evals = S.sample_canvas(denoise, noise, torch.zeros(C, H, W, device=dev), free, stride=stride, shift=stride // 2)
    t1 = time.time()
    if before_decode:
        before_decode()
    ctx = 4
    img, how = decode(model, x[:, MARGIN - ctx:H - MARGIN + ctx, MARGIN - ctx:W - MARGIN + ctx])
    img = img.convert("RGB").crop((ctx * LAT, ctx * LAT, ctx * LAT + size, ctx * LAT + size))
    return img, {"evals": evals, "sample_seconds": round(t1 - t0, 1), "decode_seconds": round(time.time() - t1, 1), "decode": how}


class FakeModel:
    """CPU stand-in with the real model's surface: its 'latent' is the picture averaged over 16 px cells."""
    device_torch = torch.device("cpu")
    torch_dtype = torch.float32

    class _M:
        class config:
            in_channels = 3
    model = _M()

    def decode_to_images(self, lat):
        a = lat[0].float().clamp(0, 1).repeat_interleave(LAT, 1).repeat_interleave(LAT, 2)
        return [Image.fromarray((a.permute(1, 2, 0).numpy() * 255).round().astype(np.uint8), "RGB")]


def fake_denoise(canvas):
    """The exact flow velocity toward the canvas's own 16 px averages, so the 'drawing' is the render, blocky."""
    a = torch.from_numpy(np.asarray(canvas, dtype=np.float32) / 255).permute(2, 0, 1)
    clean = torch.nn.functional.avg_pool2d(a[None], LAT)[0]

    def f(xw, s, pos):
        y, x = pos
        return (xw - clean[:, y:y + xw.shape[1], x:x + xw.shape[2]]) / max(float(s), 1e-6)
    return f


def block_calls(stride=48, block=4096):
    """Model calls one full map block takes in draw.py: every window of its canvas, on each of the 8 steps."""
    side = block // LAT + 2 * MARGIN
    return sum(len(S.window_starts(side, S.WIN, stride, stride // 2 if k % 2 else 0)) ** 2 for k in range(len(S.TURBO_SIGMAS) - 1))


def compare_sheet(panels, crop_frac=0.25):
    """Side-by-side picture: each panel whole on top, and the same middle part of each (a quarter of its
    width), enlarged, below."""
    side = 900
    panels = [(t, im) for t, im in panels if im is not None]
    sheet = Image.new("RGB", (side * len(panels), side * 2 + 60), "white")
    from PIL import ImageDraw
    d = ImageDraw.Draw(sheet)
    for i, (title, im) in enumerate(panels):
        w, h = im.size
        cw = int(w * crop_frac)
        mid = im.crop(((w - cw) // 2, (h - cw) // 2, (w + cw) // 2, (h + cw) // 2))
        sheet.paste(im.resize((side, side), Image.LANCZOS), (i * side, 60))
        sheet.paste(mid.resize((side, side), Image.LANCZOS), (i * side, 60 + side))
        d.text((i * side + 16, 20), title, fill="black", font_size=26)
    return sheet


def gpu_facts():
    if not torch.cuda.is_available():
        return {"gpu": None}
    p = torch.cuda.get_device_properties(0)
    ram = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2**30
    return {"gpu": p.name, "gpu_gb": round(p.total_memory / 2**30, 1), "ram_gb": round(ram, 1), "torch": torch.__version__}


def run(a):
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    res = {"state": "running", "render": a.render, "scale": a.scale, "stride": a.stride, **gpu_facts()}
    t_start = time.time()
    if not 16 <= a.stride <= 56 or a.stride % 8:
        raise ValueError("stride must be 16..56 and a multiple of 8 so windows overlap")
    raw = fetch(f"{PUBLIC}/{a.render}")
    if raw is None:
        raise RuntimeError(f"the render {a.render} does not exist in the public bucket")
    render = Image.open(io.BytesIO(raw)).convert("RGBA")
    if a.size:
        render = render.crop((0, 0, a.size, a.size))
    size = render.size[0]
    assert render.size == (size, size), "the render must be square"
    hole = float((np.asarray(render.getchannel("A")) == 0).mean())
    if hole > 0.02:
        raise RuntimeError(f"the render has holes ({hole:.1%} clear); not drawing it")
    canvas = patch_canvas(render)
    before_decode = None
    if a.fake:
        model, denoise = FakeModel(), fake_denoise(canvas)
    else:
        if not torch.cuda.is_available():
            raise RuntimeError("no GPU: in Colab choose Runtime > Change runtime type > A100 GPU (or L4), then Run all again")
        sys.path.insert(0, os.environ.get("AITK", "/content/ai-toolkit"))
        from qwen import load_model, WindowModel, place
        lora = fetch_to(f"{PUBLIC}/{LORA_KEY}", out / "lora.safetensors")
        t0 = time.time()
        model = load_model(str(lora))
        res["load_seconds"] = round(time.time() - t0, 1)
        denoise = WindowModel(model, canvas, CAPTION)
        # The three parts together hold about 21 GB before doing any work. On anything short of a 48 GB card,
        # use them one stage at a time: read every window's picture first, then draw, then decode.
        res["lowmem"] = lowmem = a.lowmem == "on" or (a.lowmem == "auto" and res["gpu_gb"] < 48)
        if lowmem:
            t0 = time.time()
            place(model, ("text", "vae"))
            for pos in window_positions(size // LAT + 2 * MARGIN, a.stride):
                denoise.cond(pos)
            place(model, ("transformer",))
            before_decode = lambda: place(model, ("vae",))  # noqa: E731
            res["prepare_seconds"] = round(time.time() - t0, 1)
        torch.cuda.reset_peak_memory_stats()
    img, facts = draw_patch(model, denoise, a.frame, size, a.angle, a.stride, before_decode)
    res.update(facts)
    if not a.fake:
        res["peak_gpu_gb"] = round(torch.cuda.max_memory_allocated() / 2**30, 1)
    img.save(out / "drawn.png")
    # what a full 4096 px map block would take on this GPU, by window count (the sampler's own cost unit)
    res["block_minutes_estimate"] = round(facts["sample_seconds"] / max(facts["evals"], 1) * block_calls(a.stride) / 60, 1)
    flat = Image.new("RGB", render.size, (0, 0, 0)); flat.paste(render, mask=render.getchannel("A"))
    other = fetch(f"{PUBLIC}/{a.other}") if a.other else None
    sheet = compare_sheet([
        ("3D imagery (what the model is shown)", flat),
        ("Live map today, enlarged", live_crop(a.angle, a.frame, size, a.scale)),
        (f"New: drawn on Colab at {a.scale:g}x detail", img),
        ("Earlier trial of the same spot", Image.open(io.BytesIO(other)).convert("RGB") if other else None)])
    sheet.save(out / "compare.jpg", quality=90)
    res.update(state="done", total_seconds=round(time.time() - t_start, 1))
    return res


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--render", default=DEFAULT["render"])
    ap.add_argument("--frame", type=int, nargs=2, default=DEFAULT["frame"], help="patch origin in its own pixels")
    ap.add_argument("--scale", type=float, default=DEFAULT["scale"], help="patch pixels per live-map pixel")
    ap.add_argument("--angle", type=int, default=DEFAULT["angle"])
    ap.add_argument("--other", default=DEFAULT["other"], help="an earlier drawing of the same patch to show beside it")
    ap.add_argument("--size", type=int, default=0, help="draw only the top-left SIZE px of the render")
    ap.add_argument("--stride", type=int, default=48)
    ap.add_argument("--lowmem", choices=["auto", "on", "off"], default="auto", help="one model part on the GPU at a time")
    ap.add_argument("--fake", action="store_true")
    a = ap.parse_args(argv)
    try:
        res = run(a)
    except Exception as e:  # noqa: BLE001
        res = {"state": "failed", "error": f"{type(e).__name__}: {e}", "trace": traceback.format_exc()[-6000:], **gpu_facts()}
    Path(a.out).mkdir(parents=True, exist_ok=True)
    (Path(a.out) / "result.json").write_text(json.dumps(res, indent=1))
    print("RESULT " + json.dumps({k: v for k, v in res.items() if k != "trace"}))
    if res["state"] != "done":
        print(res.get("trace", ""))
        sys.exit(1)


if __name__ == "__main__":
    main()

"""Draw one block of the map: its render canvas, pinning to finished neighbours and to open lake, joint
sampling, decoding, saving. Used by colab_run.py (Google Colab).

`store` is anything with get(key) -> bytes or None and put(key, bytes, content_type). `prefix` goes in
front of every key ("x2/" for double-detail blocks) and `pixel_m` is the size of a map pixel on the
ground, so the same code draws both scales. No side effects at import.
"""
import io, time

import numpy as np
import torch
from PIL import Image

import sampler as S
import water as Wt
import canvas as Cv

BLOCK, LAT = 4096, 16
MARGIN = 16      # latent cells of neighbour context on each side (256 px)
SEED = 20261109


def render_canvas(store, prefix, angle, bx, by, have, suffix=".png", mode="RGB"):
    """Block render plus a MARGIN of neighbouring renders. Where the map ends (no neighbour block) the
    block is mirrored into the margin; colour renders also get any clear pixels filled (canvas.py),
    height renders keep them clear (= unknown)."""
    m = MARGIN * LAT
    canvas = Image.new("RGBA", (BLOCK + 2 * m, BLOCK + 2 * m))
    present = {}
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            nb = (bx + dx * BLOCK, by + dy * BLOCK)
            raw = store.get(f"{prefix}renders/a{angle}/{nb[0]}_{nb[1]}{suffix}") if nb in have else None
            present[(dx, dy)] = raw is not None
            if raw is None:
                continue
            im = Image.open(io.BytesIO(raw)).convert("RGBA")
            # paste so that canvas (0,0) = (bx - m, by - m)
            canvas.paste(im, (nb[0] - bx + m, nb[1] - by + m))
    arr = Cv.mirror_missing(np.asarray(canvas), present, m, BLOCK)
    if mode == "RGBA":
        return Image.fromarray(arr, "RGBA")
    return Image.fromarray(Cv.pushpull_fill(arr[..., :3], arr[..., 3]), "RGB")


def water_plan(store, prefix, angle, bx, by, have, canvas, pixel_m=Wt.PIXEL_M):
    """Where this block's canvas is open lake: (render recoloured to the style's water, per-cell pin
    weight), or None when there is none. No model needed."""
    H = W = BLOCK // LAT + 2 * MARGIN
    hpng = np.asarray(render_canvas(store, prefix, angle, bx, by, have, ".h.png", "RGBA"))
    level = Wt.lake_level_cells(angle, bx - MARGIN * LAT, by - MARGIN * LAT, H, W, pixel_m)
    h = Wt.heights_from_png(hpng)
    level = Wt.fit_level(h, level)
    rgb = np.asarray(canvas)
    inland = Wt.inland_water(h, rgb, level)
    wl = Wt.water_like(rgb)
    wpx = (Wt.water_pixels(h, level) | inland | Wt.smooth_water(h, level, rgb)) & wl
    # where a thin non-flat line may still be lake (imagery seams): low, and dark like water
    low = (Wt.lake_band(h, level) | inland | Wt.near_water_level(h, wpx)) & Wt.dark(rgb) & wl
    weight, fill = Wt.plan(wpx, np.isnan(h), low)
    if float(weight.max()) <= 0:
        return None
    return Wt.recolour(rgb, wpx, fill), weight


def water_pin(model, store, prefix, angle, bx, by, have, canvas, pixel_m=Wt.PIXEL_M):
    """Open lake cells pinned to the recoloured render (see water.py). Returns (clean, weight) or None."""
    plan = water_plan(store, prefix, angle, bx, by, have, canvas, pixel_m)
    if plan is None:
        return None
    img, weight = plan
    dev, dt = model.device_torch, model.torch_dtype

    def enc(t):
        """encode_images with the posterior mode, not a sample: the same water encodes the same in every block."""
        with torch.no_grad():
            x = (t.to(dev, dt) * 2 - 1)[None]
            x = torch.cat([x, torch.ones_like(x[:, :1])], dim=1).unsqueeze(2)     # opaque alpha, frame dim
            lat = model.vae.encode(x).latent_dist.mode()
            mean, std = model._latent_stats(lat.device, lat.dtype)
            return ((lat - mean) / std).squeeze(2)[0]
    clean = Wt.encode_tiles(enc, img, weight)
    return clean.to(dev), weight.to(dev)


def false_ponds(store, prefix, angle, bx, by, have, drawn_png, pixel_m=Wt.PIXEL_M):
    """Cells of the block (BLOCK/LAT square, bool) that `drawn_png`, a finished drawing of it, shows as water
    where the render, its heights and the lake plan say dry ground (water.false_water). No model needed."""
    m, c = MARGIN * LAT, MARGIN
    canvas = render_canvas(store, prefix, angle, bx, by, have)
    rgb = np.asarray(canvas)[m:-m, m:-m]
    h = Wt.heights_from_png(np.asarray(render_canvas(store, prefix, angle, bx, by, have, ".h.png", "RGBA")))[m:-m, m:-m]
    plan = water_plan(store, prefix, angle, bx, by, have, canvas, pixel_m)
    n = BLOCK // LAT
    # the lake's shore is grown on the whole canvas first, so lake pinned just outside the block still counts
    pinned = np.zeros((n, n), bool) if plan is None else Wt._grow(plan[1].numpy() > 0, Wt.FIELD_SHORE)[c:-c, c:-c]
    drawn = np.asarray(Image.open(io.BytesIO(drawn_png)).convert("RGB"))
    return Wt.false_water(drawn, rgb, h, pinned, shore=0)


def neighbour_latents(store, prefix, run, angle, bx, by, C, dev, skip=frozenset()):
    H = W = BLOCK // LAT + 2 * MARGIN
    m = MARGIN
    clean = torch.zeros(C, H, W, device=dev)
    done = {}
    dirs = {"nw": (-1, -1), "n": (0, -1), "ne": (1, -1), "w": (-1, 0), "e": (1, 0), "sw": (-1, 1), "s": (0, 1), "se": (1, 1)}
    bl = BLOCK // LAT
    for d, (dx, dy) in dirs.items():
        nb = (bx + dx * BLOCK, by + dy * BLOCK)
        # a neighbour waiting to be redrawn is bad: draw against nothing there rather than pin to it
        raw = None if nb in skip else store.get(f"{prefix}latents/{run}/a{angle}/{nb[0]}_{nb[1]}.pt")
        done[d] = raw is not None
        if raw is None:
            continue
        lat = torch.load(io.BytesIO(raw), map_location=dev).float()   # (C, bl, bl)
        # neighbour's cells that fall inside our canvas
        ys = slice(bl - m, bl) if dy == -1 else (slice(0, m) if dy == 1 else slice(0, bl))
        xs = slice(bl - m, bl) if dx == -1 else (slice(0, m) if dx == 1 else slice(0, bl))
        cy = slice(0, m) if dy == -1 else (slice(H - m, H) if dy == 1 else slice(m, H - m))
        cx = slice(0, m) if dx == -1 else (slice(W - m, W) if dx == 1 else slice(m, W - m))
        clean[:, cy, cx] = lat[:, ys, xs]
    return clean, done


def _window_model(model, canvas, caption):
    from qwen import WindowModel
    return WindowModel(model, canvas, caption)


def draw_block(model, store, run, angle, bx, by, have, caption, skip=frozenset(), prefix="", pixel_m=Wt.PIXEL_M,
               stride=48, stage=None, window_model=_window_model, pin_water=water_pin, fields=None):
    """Draw block (bx, by) and save its picture and latents. `stage(names)`, when given, is called before
    each stage with the model parts that stage needs on the GPU ('text', 'vae', 'transformer'): a small GPU
    holds one stage's parts at a time, and every window's conditioning is then computed before sampling.
    `fields`: cells of the block (BLOCK/LAT square, bool) the model is shown as plain meadow, because an earlier
    drawing invented a pond there (false_ponds); the lake plan still reads the render as it is."""
    t0 = time.time()
    if store.get(f"{prefix}renders/a{angle}/{bx}_{by}.png") is None:
        # never draw (and pin neighbours to) a block from black
        raise RuntimeError(f"render block a{angle} {bx},{by} is missing; render it first")
    dev = model.device_torch
    C = model.model.config.in_channels
    H = W = BLOCK // LAT + 2 * MARGIN
    canvas = render_canvas(store, prefix, angle, bx, by, have)
    clean, done = neighbour_latents(store, prefix, run, angle, bx, by, C, dev, skip)
    pw = S.pin_map(H, W, MARGIN, done, strip=8, device=dev)
    if stage:
        stage(("text", "vae"))
    wp = pin_water(model, store, prefix, angle, bx, by, have, canvas, pixel_m)
    water_share = 0.0
    if wp is not None:
        wclean, ww = wp
        # a finished neighbour stays the target wherever it is pinned (its latents already hold its own water)
        clean = torch.where((pw > 0)[None], clean, wclean)
        pw = torch.maximum(pw, ww)
        water_share = round(float((ww[MARGIN:H - MARGIN, MARGIN:W - MARGIN] >= 0.999).float().mean()), 3)
    y0, x0 = by // LAT - MARGIN, bx // LAT - MARGIN
    noise = S.global_noise(C, y0, x0, H, W, SEED + angle, dev)
    shown = canvas
    if fields is not None and fields.any():
        cells = np.zeros((H, W), bool)
        cells[MARGIN:H - MARGIN, MARGIN:W - MARGIN] = fields
        shown = Image.fromarray(Wt.as_field(np.asarray(canvas), cells))
    wm = window_model(model, shown, caption)
    if stage:
        for pos in S.positions(pw, stride=stride, shift=stride // 2):
            wm.cond(pos)
        stage(("transformer",))
    x, evals = S.sample_canvas(wm, noise, clean, pw, stride=stride, shift=stride // 2)
    block_lat = x[:, MARGIN:H - MARGIN, MARGIN:W - MARGIN].contiguous()
    if stage:
        del wm
        stage(("vae",))
    # decode the block with a little latent context on each side, then crop, so the VAE sees its edges
    ctx = 4
    dec = x[:, MARGIN - ctx:H - MARGIN + ctx, MARGIN - ctx:W - MARGIN + ctx]
    img, how = S.decode(model, dec)   # in tiles if the GPU cannot hold the whole block
    img = img.crop((ctx * LAT, ctx * LAT, ctx * LAT + BLOCK, ctx * LAT + BLOCK))
    buf = io.BytesIO(); img.save(buf, "PNG")
    store.put(f"{prefix}drawn/{run}/a{angle}/{bx}_{by}.png", buf.getvalue(), "image/png")
    lb = io.BytesIO(); torch.save(block_lat.to(torch.float16).cpu(), lb)
    store.put(f"{prefix}latents/{run}/a{angle}/{bx}_{by}.pt", lb.getvalue(), "application/octet-stream")
    res = {"block": [bx, by], "evals": evals, "seconds": round(time.time() - t0, 1), "pinned": [d for d, v in done.items() if v], "water": water_share, "decode": how}
    if fields is not None:
        res["fields"] = int(fields.sum())
    return res

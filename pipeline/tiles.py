"""Cut finished blocks into a zoomable WebP tile pyramid (job.py run_tiles uploads it).

Blocks are BLOCKxBLOCK PNGs named {bx}_{by}.png in absolute map pixels (see geo.py).
Tiles are 512 px, indexed in absolute map pixels so the viewer needs no offsets:
  level 0  : tile (tx, ty) covers map px [tx*512, (tx+1)*512) x [ty*512, ...)
  level -k : tile covers 512*2^k map px, downsampled 2^k times.
Output: {out}/{kind}/a{angle}/{z}/{x}/{y}.webp
"""
import math
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

T = 512
Image.MAX_IMAGE_PIXELS = None


def cut_block(im, bx, by, out_dir, quality):
    """Cut one RGBA block at map pixel (bx, by) into level-0 tiles; returns the tiles written."""
    tiles = set()
    for j in range(im.height // T):
        for i in range(im.width // T):
            t = im.crop((i * T, j * T, (i + 1) * T, (j + 1) * T))
            if t.getextrema()[3][1] == 0:   # fully transparent
                continue
            tx, ty = bx // T + i, by // T + j
            p = out_dir / "0" / str(tx) / f"{ty}.webp"
            p.parent.mkdir(parents=True, exist_ok=True)
            save(t, p, quality)
            tiles.add((tx, ty))
    return tiles


def with_render_alpha(drawn, render):
    """The drawn block, clear wherever the render was clear (outside the map's region)."""
    d = drawn.convert("RGB").resize(render.size, Image.LANCZOS) if drawn.size != render.size else drawn.convert("RGB")
    out = d.convert("RGBA")
    out.putalpha(render.getchannel("A") if render.mode == "RGBA" else Image.new("L", render.size, 255))
    return out


def save(im, path, quality):
    alpha = im.getchannel("A")
    if alpha.getextrema()[0] == 255:
        im.convert("RGB").save(path, "WEBP", quality=quality, method=5)
    else:
        im.save(path, "WEBP", quality=quality, method=5)


def build_parent(z_dir_child, z_dir, tx, ty, quality):
    canvas = Image.new("RGBA", (T * 2, T * 2), (0, 0, 0, 0))
    any_ = False
    for dy in (0, 1):
        for dx in (0, 1):
            p = z_dir_child / str(tx * 2 + dx) / f"{ty * 2 + dy}.webp"
            if p.exists():
                canvas.paste(Image.open(p).convert("RGBA"), (dx * T, dy * T))
                any_ = True
    if not any_:
        return False
    out = z_dir / str(tx) / f"{ty}.webp"
    out.parent.mkdir(parents=True, exist_ok=True)
    save(canvas.resize((T, T), Image.LANCZOS), out, quality)
    return True


def pyramid(angle_dir, tiles0, min_zoom, quality):
    tiles = tiles0
    for z in range(-1, min_zoom - 1, -1):
        parents = {(math.floor(x / 2), math.floor(y / 2)) for x, y in tiles}
        child, cur = angle_dir / str(z + 1), angle_dir / str(z)
        with ThreadPoolExecutor(8) as ex:
            list(ex.map(lambda xy: build_parent(child, cur, xy[0], xy[1], quality), parents))
        tiles = parents
        print(f"  z={z}: {len(parents)} tiles")
    return tiles


def harmonize_seam(block, neighbor, side, band=64, strength=0.7):
    """Feather per-channel brightness/hue drift along a shared block border (`left`, `right`, `top`, `bottom`).

    Measures the mean RGB delta over opaque pixels in a narrow strip along the seam and smoothly
    ramps a corrective offset into `block` over `band` pixels using a raised-cosine falloff so
    adjacent AI-drawn blocks meet without visible rectangular exposure steps.
    """
    import numpy as np

    a = np.asarray(block.convert("RGBA"), dtype=np.float32).copy()
    b = np.asarray(neighbor.convert("RGBA"), dtype=np.float32)
    h, w, _ = a.shape
    band = max(2, min(int(band), w if side in ("left", "right") else h))
    probe = min(12, band)

    if side == "left":
        sa, sb = a[:, :probe, :], b[:, -probe:, :]
    elif side == "right":
        sa, sb = a[:, -probe:, :], b[:, :probe, :]
    elif side == "top":
        sa, sb = a[:probe, :, :], b[-probe:, :, :]
    elif side == "bottom":
        sa, sb = a[-probe:, :, :], b[:probe, :, :]
    else:
        raise ValueError(f"side must be left/right/top/bottom, got {side!r}")

    mask = (sa[..., 3] > 200) & (sb[..., 3] > 200)
    if not np.any(mask):
        return block.copy()

    delta = (sb[..., :3][mask].mean(axis=0) - sa[..., :3][mask].mean(axis=0)) * float(strength)
    t = np.linspace(0.0, 1.0, band, dtype=np.float32)
    weight = 0.5 * (1.0 + np.cos(np.pi * t))   # 1.0 at the seam, 0.0 at `band` pixels inward

    if side == "left":
        a[:, :band, :3] += weight[None, :, None] * delta[None, None, :]
    elif side == "right":
        a[:, -band:, :3] += weight[None, ::-1, None] * delta[None, None, :]
    elif side == "top":
        a[:band, :, :3] += weight[:, None, None] * delta[None, None, :]
    elif side == "bottom":
        a[-band:, :, :3] += weight[::-1, None, None] * delta[None, None, :]

    a[..., :3] = np.clip(a[..., :3], 0, 255)
    return Image.fromarray(a.astype(np.uint8), mode="RGBA")


def normalize_water(block, water_mask, target_rgb=(18, 82, 130), blend=0.35):
    """Gently harmonize open-water pixels toward a uniform Lake Champlain hue to remove water tile seams."""
    import numpy as np

    a = np.asarray(block.convert("RGBA"), dtype=np.float32).copy()
    m = np.asarray(water_mask, dtype=bool)
    if m.shape != a.shape[:2]:
        raise ValueError(f"water_mask shape {m.shape} does not match block {a.shape[:2]}")
    valid = m & (a[..., 3] > 200)
    if not np.any(valid):
        return block.copy()
    target = np.asarray(target_rgb, dtype=np.float32)
    mean_rgb = a[..., :3][valid].mean(axis=0)
    shift = (target - mean_rgb) * float(blend)
    a[..., :3][valid] = np.clip(a[..., :3][valid] + shift, 0, 255)
    return Image.fromarray(a.astype(np.uint8), mode="RGBA")


def harmonize_grid(blocks, band=64, strength=0.5):
    """Apply left/top seam harmonization across an (ix, iy) -> Image dict in raster order."""
    out = {}
    for (ix, iy) in sorted(blocks.keys()):
        im = blocks[(ix, iy)]
        if (ix - 1, iy) in out:
            im = harmonize_seam(im, out[(ix - 1, iy)], side="left", band=band, strength=strength)
        if (ix, iy - 1) in out:
            im = harmonize_seam(im, out[(ix, iy - 1)], side="top", band=band, strength=strength)
        out[(ix, iy)] = im
    return out



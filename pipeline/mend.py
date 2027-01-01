"""Ponds the drawing model invented on dry ground, painted over as meadow when tiles are cut (R18).

The model turns some dull fields into ponds, and showing it a greener render does not reliably stop it (it drew
two of six again, reading the flat green patch as water too). So the fix is in the picture, not the model: the
water-blue pixels of the cells a checked list names become the style's meadow green, and the water's ripples stay
as the grass's texture. The lists are pictures under data/mend/<area>/a<view>/<x>_<y>.png, one pixel a latent cell
(16 map pixels), white where an invented pond is: found with pipeline/remote/water.false_water and looked at by
eye at first, now written by scripts/mend_masks.py from the USGS water map, so a real pond is never on one. Plain numpy and Pillow: this runs in the tiles job."""
import numpy as np
from PIL import Image, ImageFilter

LAT = 16
MEADOW = np.array([112.0, 160.0, 52.0])        # the drawings' own meadow green
LUM = np.array([0.299, 0.587, 0.114])
REACH = 1                                      # cells past the listed ones where the same pond's shore may lie


def _mottle(h, w, origin, step, amp):
    """Grass is never one flat green: gentle unevenness, the same at a map pixel whichever block it is cut with."""
    gy = (origin[1] // step + np.arange(h // step + 3)).astype(np.int64)[:, None]
    gx = (origin[0] // step + np.arange(w // step + 3)).astype(np.int64)[None, :]
    v = (((gx * 73856093) ^ (gy * 19349663)) * 2654435761 >> 8 & 0xFFFF) / 65535.0 - 0.5
    big = Image.fromarray(v.astype(np.float32)).resize((v.shape[1] * step, v.shape[0] * step), Image.BICUBIC)
    oy, ox = origin[1] % step + step // 2, origin[0] % step + step // 2
    return np.asarray(big)[oy:oy + h, ox:ox + w] * 2 * amp


def ponds(drawn_rgb, cells, origin=(0, 0)):
    """`drawn_rgb` (H, W, 3 uint8) with the water in `cells` (H/16, W/16 bool) and up to REACH cells beyond
    painted as meadow. Only water-blue and teal pixels change: trees, banks, roofs and everything outside stay. `origin` is
    the block's top-left map pixel, so the grass's unevenness runs on across block edges."""
    if not cells.any():
        return drawn_rgb
    img = drawn_rgb.astype(np.float32)
    near = Image.fromarray((cells * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(2 * REACH + 1))
    near = np.asarray(near.resize((drawn_rgb.shape[1], drawn_rgb.shape[0]), Image.NEAREST)) > 0
    r, g, b = img[..., 0], img[..., 1], img[..., 2]
    # how much of a pixel is water: all of it where it is blue, part where water fades into a field or a bank
    # (teal counts: the model fades a pond into a field through blue-green; a tree's dark green does not)
    # and the style's water has almost no red, which a slate roof or a grey road has
    wet = np.clip((b - r - 15) / 35, 0, 1) * np.clip((b - g + 70) / 25, 0, 1) * np.clip((95 - r) / 20, 0, 1) * near
    soft = np.asarray(Image.fromarray((wet * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2))).astype(np.float32) / 255
    m = np.maximum(soft * near * (b > r) * np.clip((95 - r) / 20, 0, 1), wet)[..., None]                 # and a soft rim, never onto what is not bluish
    lum = img @ LUM
    base = np.asarray(Image.fromarray(lum.clip(0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(24))).astype(np.float32)
    ripple = np.clip(lum - base, -25, 25) * 0.8
    h, w = lum.shape
    ripple = ripple + _mottle(h, w, origin, 96, 7) + _mottle(h, w, origin, 14, 4)
    green = MEADOW[None, None] + ripple[..., None] * np.array([1.0, 1.0, 0.5])
    out = np.clip(img * (1 - m) + green * m, 0, 255).round().astype(np.uint8)
    return np.where(m > 0, out, drawn_rgb)


def mask(path):
    """The listed cells of one block, or None when the block has no list."""
    try:
        return np.asarray(Image.open(path).convert("L")) > 0
    except FileNotFoundError:
        return None

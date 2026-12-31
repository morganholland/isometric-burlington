"""Open lake water for the drawing step.

The style model saw little open water in training (the teacher set capped it), and a window of
nothing but lake gives it no structure to follow: it invents a city there. So open lake cells are
pinned, like a finished neighbour, to the latents of the render recoloured to the style's water.
A band next to every shore stays free, so the model still draws the shoreline itself.

Pure numpy/torch; the camera constants mirror pipeline/geo.py (checked by tests/test_water.py).
"""
import math
import numpy as np
import torch
import torch.nn.functional as F

LAT = 16
PIXEL_M = 0.23
ELEV_DEG = 30.0
HEADINGS = [90.0, 180.0, 270.0, 0.0]
LAKE_ENU_M = -0.3             # Lake Champlain in the tiles' heights at the origin (teacher.LAKE_ENU_M)

# style water, measured on block a0 0_0 (Burlington harbour) as drawn by the model: median colour
WATER_TO = np.array([5.0, 74.0, 125.0])
BOAT = 40                     # water pixels this much brighter than their surroundings are kept (boats, wakes)
CELL_WET = 0.5                # a latent cell counts as water when this share of its pixels is
SPECK = 12                    # dry patches smaller than this many cells (boats, buoys, wave glints) are lake
SHORE_FREE = 3                # cells next to land that the model always draws, free of any pin (48 px)
RAMP = 3                      # cells beyond that over which the pin fades in
# (a wider free band let the model grow invented island towns around real islands and boats)
SEAM_WIDTH = 2                # imagery seams at lake level up to ~4 cells wide are lake
FILL_REACH = 16               # missing cells this close to pinned lake become plain lake (= canvas margin)
LUM = np.array([0.3, 0.59, 0.11], np.float32)    # brightness of an RGB pixel


def heights_from_png(rgba):
    """(H, W, 4) uint8 height image -> metres, nan where the render had nothing."""
    a = rgba.astype(np.int64)
    h = ((a[..., 0] << 16) + (a[..., 1] << 8) + a[..., 2]) / 100.0 - 200.0
    h[a[..., 3] == 0] = np.nan
    return h


def ground_en(angle, px, py, pixel_m=PIXEL_M):
    """Map pixel -> (east, north) metres of the point at about lake level (good enough for curvature)."""
    el, hd = math.radians(ELEV_DEG), math.radians(HEADINGS[angle])
    r = px * pixel_m
    f = -py * pixel_m / math.sin(el)
    return r * math.cos(hd) + f * math.sin(hd), -r * math.sin(hd) + f * math.cos(hd)


def lake_level_cells(angle, x0, y0, H, W, pixel_m=PIXEL_M):
    """Lake level per latent cell of a canvas whose top-left map pixel is (x0, y0). pixel_m is the size
    of a map pixel in metres (half the default for double-detail blocks)."""
    px = x0 + (np.arange(W) + 0.5) * LAT
    py = y0 + (np.arange(H) + 0.5) * LAT
    PX, PY = np.meshgrid(px, py)
    e, n = ground_en(angle, PX, PY, pixel_m)
    return LAKE_ENU_M - (e * e + n * n) / (2 * 6371000.0)


def _up(cells):
    """(H, W) per-cell values -> (H*LAT, W*LAT) per-pixel."""
    return np.repeat(np.repeat(cells, LAT, 0), LAT, 1)


def _flat(h):
    """Pixels where the height hardly changes from one pixel to the next: water, lots, flat roofs."""
    gy, gx = np.gradient(np.nan_to_num(h))
    return np.hypot(gx, gy) < 0.05


def fit_level(h, level_cells):
    """The predicted lake level, moved onto the lake actually in this canvas. Far from the origin the
    tiles' lake sits up to ~1.5 m below the prediction (geoid). The shift is the commonest height
    offset of flat pixels near the prediction, used only when there is plenty of such surface and
    the shift is plausible for lake (so a flat lot above the lake can never become the level)."""
    r = h - _up(level_cells)
    sel = np.isfinite(r) & (np.abs(r) < 4) & _flat(h)
    if sel.mean() < 0.05:
        return level_cells
    hist, edges = np.histogram(r[sel], bins=80, range=(-4, 4))
    mode = float(edges[hist.argmax()] + 0.05)
    # only ever lower the level: where the lake is near the prediction its surface is not one plane
    # (the harbour spans -1.4..0 m) and the original band already holds it
    if not (-2.5 <= mode < -1.0) or hist.max() < 0.05 * r.size:
        return level_cells
    return level_cells + (mode + 0.35)        # centre the (-1.5, +0.8) band on the lake


def lake_band(h, level_cells):
    """Pixels at or below lake level (up to 0.8 m above it). Nothing on land sits below the lake, and
    far out the tiles' lake surface sags several metres and is not one plane, so there is no floor."""
    return h < _up(level_cells) + 0.8


def water_pixels(h, level_cells):
    """Open water: within a metre or so of lake level, and flat (teacher.water_mask, per-cell level)."""
    return lake_band(h, level_cells) & _flat(h)


INLAND_CELLS = 3000            # an inland water surface must be this big (~8 ha) to be pinned
INLAND_LUM = 110              # ... and as dark as water in the render (roofs and lots are brighter)
INLAND_SD = 3                 # ... and smooth: the typical cell's brightness varies less than this (lake ~1.4, marsh ~10)
INLAND_SD_BLUE = 6            # ... or less than this if it is also blue (a river with riffles ~4; a mown field ~6, green)
INLAND_BLUE = 10              # blue: its mean blue is this far above its green and its red


def _components(mask):
    """8-connected components of a (H, W) bool array -> list of index arrays (ys, xs)."""
    H, W = mask.shape
    seen = np.zeros_like(mask)
    comps = []
    for y0, x0 in zip(*np.nonzero(mask)):
        if seen[y0, x0]:
            continue
        stack, ys, xs = [(y0, x0)], [], []
        seen[y0, x0] = True
        while stack:
            y, x = stack.pop()
            ys.append(y); xs.append(x)
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    yy, xx = y + dy, x + dx
                    if 0 <= yy < H and 0 <= xx < W and mask[yy, xx] and not seen[yy, xx]:
                        seen[yy, xx] = True
                        stack.append((yy, xx))
        comps.append((np.array(ys), np.array(xs)))
    return comps


def inland_water(h, rgb, level_cells=None):
    """Big flat dark smooth water surfaces at any height (ponds and lakes other than Champlain): pixels.
    In the tiles a lake is a level surface; a city has nothing that flat, that big and that dark. Farmland
    has: a marsh or wet meadow on a level valley floor (textured, where water is smooth), and smooth dull fields
    on a gentle slope (one height band of them is as big as a lake; they are green or brown and less smooth)."""
    Hc, Wc = h.shape[0] // LAT, h.shape[1] // LAT
    flat = _flat(h) & np.isfinite(h)
    out = np.zeros(h.shape, bool)
    if flat.sum() < INLAND_CELLS * LAT * LAT * 0.5:
        return out
    v = h[flat]
    edges = np.arange(np.floor(v.min()), np.ceil(v.max()) + 0.4, 0.2)
    hist, edges = np.histogram(v, bins=edges)
    lum = rgb.astype(np.float32) @ LUM
    cell_sd = lum.reshape(Hc, LAT, Wc, LAT).std(axis=(1, 3))
    done = []
    for i in np.argsort(hist)[::-1]:
        if hist[i] < INLAND_CELLS * LAT * LAT * 0.25:
            break
        pk = edges[i] + 0.1
        if any(abs(pk - d) < 1.0 for d in done):
            continue
        done.append(pk)
        m = flat & (np.abs(h - pk) < 0.5)
        cells = m.reshape(Hc, LAT, Wc, LAT).mean(axis=(1, 3)) >= CELL_WET
        for ys, xs in _components(cells):
            if len(ys) < INLAND_CELLS:
                continue
            keep = np.zeros((Hc, Wc), bool); keep[ys, xs] = True
            px = m & _up(keep)
            # a level valley floor of marsh or wet meadow is as flat, big and dark as a lake, but textured
            # (within SMOOTH_ABOVE of the lake's level it may be choppy Champlain carried high: no texture test)
            by_lake = level_cells is not None and pk < float(np.median(level_cells[ys, xs])) + SMOOTH_ABOVE
            # smooth dull fields (ploughed, mown) on a gentle slope have a height band as big and dark as a lake
            # and nearly as smooth. Height cannot tell them apart (the tiles carry real lakes over a metre too),
            # look can: water is very smooth, or fairly smooth and blue
            sd = np.median(cell_sd[ys, xs])
            r, g, b = rgb[px].mean(axis=0)
            blue = b > g + INLAND_BLUE and b > r + INLAND_BLUE
            if lum[px].mean() < INLAND_LUM and (by_lake or sd < INLAND_SD or (blue and sd < INLAND_SD_BLUE)):
                out |= px
    return out


def near_water_level(h, water_px, reach=8, above=0.15):
    """Pixels no higher than the water surface nearby (within `reach` cells), give or take `above` m:
    the ramps between lake surfaces at different levels, never a breakwater or pier standing above."""
    H, W = h.shape[0] // LAT, h.shape[1] // LAT
    hw = np.where(water_px, np.nan_to_num(h, nan=-1e9), -1e9).reshape(H, LAT, W, LAT).max(axis=(1, 3))
    t = torch.from_numpy(hw.astype(np.float32))[None, None]
    k = 2 * reach + 1
    top = F.max_pool2d(F.pad(t, (reach,) * 4, value=-1e9), k, stride=1)[0, 0].numpy()
    lim = _up(top) + above
    return np.isfinite(h) & (top.max() > -1e8) & (h <= lim)


SMOOTH_ABOVE = 3.5            # lake surface a tile shows this far above the fitted level, if it looks like water


def smooth_water(h, level_cells, rgb):
    """Lake that the tiles put above the fitted level (up to SMOOTH_ABOVE m): far out, and around islands,
    some tiles carry the lake surface 1-3 m high, which left open water free and an invented town on it.
    Such a cell is lake if it is flat, dark and smooth like water in the render; land this low by the
    lake is never that dark and uniform (dark roofs stand higher)."""
    H, W = h.shape[0] // LAT, h.shape[1] // LAT
    c = rgb.astype(np.float32).reshape(H, LAT, W, LAT, 3)
    lum = c @ LUM
    ok = (lum.std(axis=(1, 3)) < 3) & (lum.mean(axis=(1, 3)) < 100)
    return _up(ok) & (h < _up(level_cells) + SMOOTH_ABOVE) & _flat(h)


def water_like(rgb):
    """Pixels whose 16-px cell could be water by its look in the render. Water in the tiles is smooth
    (a cell's brightness varies by ~1, at most ~10 on choppy far lake), whatever its colour: navy, grey,
    green shallows or a brown sediment plume. Fields, meadows and wetland scrub are textured (~9-25) and
    green or warm, and a flat one near a water level was otherwise pinned as a pond. So only cells that
    are both textured and not blue-grey are vetoed (beaches and docks too, which is harmless)."""
    H, W = rgb.shape[0] // LAT, rgb.shape[1] // LAT
    c = rgb.astype(np.float32).reshape(H, LAT, W, LAT, 3)
    m = c.mean(axis=(1, 3))
    sd = (c @ LUM).std(axis=(1, 3))
    r, g, b = m[..., 0], m[..., 1], m[..., 2]
    veto = (sd > 6) & ((g > b + 15) | (r > b + 10))
    return _up(~veto)


def dark(rgb, lum=110):
    """Pixels as dark as lake water in the render (rocks, docks and boats are brighter)."""
    return rgb.astype(np.float32) @ LUM < lum


def _thin(mask, r):
    """Cells of mask that a morphological opening of radius r removes: lines at most ~2r cells wide."""
    t = torch.from_numpy(mask.astype(np.float32))[None, None]
    k = 2 * r + 1
    eroded = 1 - F.max_pool2d(F.pad(1 - t, (r,) * 4, value=1.0), k, stride=1)
    opened = F.max_pool2d(F.pad(eroded, (r,) * 4, value=0.0), k, stride=1)
    return mask & ~(opened[0, 0].numpy() > 0)


def _drop_specks(dry, min_cells):
    """dry (H, W) bool -> the same with 8-connected dry patches smaller than min_cells removed."""
    out = dry.copy()
    for ys, xs in _components(dry):
        if len(ys) < min_cells:
            out[ys, xs] = False
    return out


def plan(water_px, missing_px=None, band_px=None):
    """Per-cell pin weight, and the cells painted plain lake in the pin target.

    0 on land and for SHORE_FREE cells off any shore, fading in to 1 over RAMP. Cells with no render
    (the margin where the map ends, holes far out in the lake) are neutral: they are not shore, they
    are never pinned to their (black) render, and those touching pinned lake are pinned to plain
    style water so the map's edge in the lake is not drawn from black.
    band_px: pixels at lake level (flat or not). Far out, the lake's tiles have seams where the surface
    ramps by up to a metre: thin lines of cells that are at lake level but not flat are lake too
    (a breakwater or pier stands above lake level, so it is never one of them)."""
    H, W = water_px.shape[0] // LAT, water_px.shape[1] // LAT
    cell = lambda a: a.reshape(H, LAT, W, LAT).mean(axis=(1, 3))
    missing = cell(missing_px) >= CELL_WET if missing_px is not None else np.zeros((H, W), bool)
    dry = (cell(water_px) < CELL_WET) & ~missing
    seam = np.zeros((H, W), bool)
    if band_px is not None:
        seam = _thin(dry & (cell(band_px) >= 0.9), SEAM_WIDTH)
        dry &= ~seam
    dry = _drop_specks(dry, SPECK)
    wet = torch.from_numpy((~dry).astype(np.float32))[None, None]
    # core: no land within SHORE_FREE + RAMP cells (outside the canvas and missing cells count as water)
    r = SHORE_FREE + RAMP
    core = 1 - F.max_pool2d(F.pad(1 - wet, (r,) * 4, value=0.0), 2 * r + 1, stride=1)
    w = core.clone()
    for d in range(1, RAMP + 1):
        grown = F.max_pool2d(F.pad(core, (d,) * 4, value=0.0), 2 * d + 1, stride=1)
        w = torch.maximum(w, grown * (1 - d / (RAMP + 1)))
    w = (w * wet)[0, 0]
    miss = torch.from_numpy(missing)
    w[miss] = 0
    # missing cells next to fully pinned lake: plain lake (reach covers a whole canvas margin)
    full = (w >= 0.999).float()[None, None]
    near = F.max_pool2d(F.pad(full, (FILL_REACH,) * 4, value=0.0), 2 * FILL_REACH + 1, stride=1)[0, 0] > 0
    fill = miss & near
    w[fill] = 1.0
    # paint a cell either side of a seam too: its ramp spills into the neighbouring (wet) cells
    if seam.any():
        sd = F.max_pool2d(torch.from_numpy(seam.astype(np.float32))[None, None], 3, stride=1, padding=1)[0, 0].numpy() > 0
        seam = sd & ~dry
    return w, fill.numpy() | seam


def recolour(render_rgb, water_px, fill_cells=None, blur=24):
    """The render with its water pixels in plain style water, keeping only what stands out bright from
    its surroundings (boats, wakes). The render's lake tone (haze, glare, imagery seams) is dropped.
    fill_cells (H, W) bool: cells painted plain style water whole (no render, imagery seams)."""
    from PIL import Image, ImageFilter
    img = render_rgb.astype(np.float32)
    local = np.asarray(Image.fromarray(render_rgb.astype(np.uint8)).filter(ImageFilter.BoxBlur(blur))).astype(np.float32)
    out = img.copy()
    boat = water_px & ((img @ LUM - local @ LUM) > BOAT)
    out[water_px & ~boat] = WATER_TO
    if fill_cells is not None and fill_cells.any():
        out[_up(fill_cells)] = WATER_TO
    return out.astype(np.uint8)


def encode_tiles(encode, img, weight, core=64, ctx=16):
    """VAE-encode `img` (H*LAT, W*LAT, 3 uint8) in overlapping tiles, only where weight > 0.
    encode(tensor (3, h, w) in [0, 1]) -> (C, h/LAT, w/LAT). Returns (C, H, W) or None."""
    H, W = weight.shape
    out = None
    starts = lambda n: sorted({min(s, max(n - core, 0)) for s in range(0, n, core)})
    for cy in starts(H):
        for cx in starts(W):
            if float(weight[cy:cy + core, cx:cx + core].max()) <= 0:
                continue
            y0, x0 = max(cy - ctx, 0), max(cx - ctx, 0)
            y1, x1 = min(cy + core + ctx, H), min(cx + core + ctx, W)
            t = torch.from_numpy(img[y0 * LAT:y1 * LAT, x0 * LAT:x1 * LAT]).permute(2, 0, 1).float() / 255.0
            lat = encode(t).float()
            if out is None:
                out = torch.zeros(lat.shape[0], H, W, device=lat.device)
            hh, ww = min(core, H - cy), min(core, W - cx)
            out[:, cy:cy + hh, cx:cx + ww] = lat[:, cy - y0:cy - y0 + hh, cx - x0:cx - x0 + ww]
    return out


# ---- ponds the model invents on dry ground (found after the fact, mended when the block is drawn again) ----
FIELD_MIN = 60                # an invented pond smaller than this many cells (a pool, a blue roof) is left alone
FIELD_SHORE = 8               # cells next to pinned lake where the model's own water is the real shore
FIELD_LEVEL_M = 1.5           # real water is level: its heights span less than this ...
FIELD_SMOOTH = 6              # ... and smooth: its typical cell's brightness varies less than this
FIELD_CORE = 2                # a pond is judged this many cells in from its drawn edge, clear of the bank
FIELD_TO = np.array([92.0, 150.0, 62.0])     # the render green the model always draws as a meadow


def _cell_stats(rgb):
    H, W = rgb.shape[0] // LAT, rgb.shape[1] // LAT
    c = rgb[:H * LAT, :W * LAT].reshape(H, LAT, W, LAT, 3)
    return c.mean(axis=(1, 3)), (c.astype(np.float32) @ LUM).std(axis=(1, 3))


def _grow(cells, r):
    out = cells.copy()
    for axis in (0, 1):
        src = out.copy()
        for d in range(1, r + 1):
            for s in (d, -d):
                sh = np.roll(src, s, axis)
                edge = [slice(None)] * 2
                edge[axis] = slice(0, s) if s > 0 else slice(s, None)
                sh[tuple(edge)] = False
                out |= sh
    return out


def false_water(drawn_rgb, render_rgb, h, pinned_cells, shore=FIELD_SHORE):
    """Cells (H, W bool) that a drawing shows as water where there is none: the model turns some dull fields
    (olive, brown, dark green; smooth or not) into ponds with ripples and a clean shore. Such a cell is blue in
    the drawing, not blue in the render, and not pinned lake or its shore. Real ponds the render shows grey or
    green stay: they are level and smooth, and an invented pond's ground slopes or is textured like a field.
    A pond is judged by its middle (FIELD_CORE cells in from its edge) because the model draws its own shoreline,
    over the bank and its trees. Where the heights are missing nothing is called false. `shore` is how far from
    `pinned_cells` the model's water is left alone; pass 0 when they are already grown."""
    dm, _ = _cell_stats(drawn_rgb)
    rm, sd = _cell_stats(render_rgb)
    blue_drawn = (dm[..., 2] > dm[..., 1] + 25) & (dm[..., 2] > dm[..., 0] + 60)
    blue_render = (rm[..., 2] > rm[..., 1] + 10) & (rm[..., 2] > rm[..., 0] + 10)
    cand = blue_drawn & ~blue_render & ~_grow(pinned_cells.astype(bool), shore)
    H, W = cand.shape
    with np.errstate(invalid="ignore"):
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            hc = np.nanmean(h[:H * LAT, :W * LAT].reshape(H, LAT, W, LAT), axis=(1, 3))
    out = np.zeros_like(cand)
    for ys, xs in _components(cand):
        if len(ys) < FIELD_MIN:
            continue
        comp = np.zeros_like(cand); comp[ys, xs] = True
        core = ~_grow(~comp, FIELD_CORE)
        cy, cx = np.nonzero(core) if core.sum() >= FIELD_MIN // 4 else (ys, xs)
        hh = hc[cy, cx]; hh = hh[np.isfinite(hh)]
        if hh.size == 0:
            continue                                   # no heights to judge by: leave the drawing alone
        level = float(np.percentile(hh, 95) - np.percentile(hh, 5)) < FIELD_LEVEL_M
        if level and float(np.median(sd[cy, cx])) < FIELD_SMOOTH:
            continue                                   # level and smooth: a real pond in an odd colour
        out[ys, xs] = True
    return out


def as_field(render_rgb, cells, feather=8):
    """The render with these cells (H, W bool) repainted as plain meadow green, each pixel keeping how far it
    stands from its cell's average (furrows, tracks, a lone tree's shadow), so the model reads grass, not water."""
    if not cells.any():
        return render_rgb
    from PIL import Image, ImageFilter
    img = render_rgb.astype(np.float32)
    mean, _ = _cell_stats(render_rgb)
    lum = img @ LUM
    detail = lum - _up(mean @ LUM)
    field = np.clip(FIELD_TO[None, None] + detail[..., None], 0, 255)
    m = np.asarray(Image.fromarray((_up(cells) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(feather))).astype(np.float32) / 255
    m = np.where(_up(_grow(cells, 2)), m, 0.0)[..., None]         # the soft edge never reaches further than two cells
    return np.where(m > 0, img * (1 - m) + field * m, img).round().astype(np.uint8)

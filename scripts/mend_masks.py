"""Find the ponds the drawing model invented in an extension, and write them as lists for pipeline/mend.py (R18).

    python3 scripts/mend_masks.py <area> <view> <tiles kind> <cache dir> [--sheets <dir>]

Every cell the drawing shows as water is placed on the ground (its pixel and the render's height give east and
north) and looked up in the USGS National Hydrography Dataset (waterbodies and river areas) and the US Fish and
Wildlife wetland inventory (its ponds, lakes, rivers and marsh).
Water drawn more than FAR_M from any of those is invented. A drawn pond that is mostly invented is listed whole,
so no half pond is left. Mapped streams are no excuse (the model likes to flood a stream's hollow), but water
up to four cells wide is left alone: that is a stream drawn as a stream. Mapped marsh excuses water only in a
pond that has mapped water in it (a tenth of its cells or more): a pond on marsh alone is invented. Known limits
of that: a real creek wider than four cells that neither map has as an area, and a real marsh pool joined to the
lake only by a neck of four cells or less, would be painted. The lists land in data/mend/<area>/a<view>/<x>_<y>.png, one pixel a
latent cell, white where the pond is. Needs shapely 2 and the public bucket; nothing here runs in a job.
"""
import io
import json
import math
import os
import sys
import urllib.parse
import urllib.request
import warnings
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
sys.path.insert(0, str(ROOT / "pipeline" / "remote"))
import ext  # noqa: E402
import geo  # noqa: E402
import mend  # noqa: E402
import water as Wt  # noqa: E402

PUB = "https://pub-9c551c98dab048f484c2c7e896e92cc0.r2.dev/"
NHD = "https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/%d/query?"
NWI = "https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer/0/query?"
BLOCK, LAT, N = 4096, 16, 256
FAR_M = 30.0            # water drawn this far from any mapped water is not that water drawn a little wide
THIN = 2                # water up to twice this many cells wide is a drawn stream or ditch: left alone
MOSTLY = 0.6            # a drawn pond with this share of invented cells is listed whole
SMALL = 6               # fewer cells than this is a pool or a blue roof, not a pond
LONE = 0.1              # a drawn pond with less than this share of its cells on mapped water has no water in it


def fetch(cache, key, url=None):
    p = Path(cache) / key.replace("/", "_")
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(url or PUB + key, headers={"User-Agent": "curl/8"})
        p.write_bytes(urllib.request.urlopen(req, timeout=180).read())
    return p.read_bytes()


def _features(cache, name, url, box, fields):
    """Every feature of an ArcGIS layer inside a lat/lon box (west, south, east, north), a page at a time."""
    out, off = [], 0
    while True:
        q = dict(where="1=1", geometry=",".join(map(str, box)), geometryType="esriGeometryEnvelope", inSR=4326,
                 spatialRel="esriSpatialRelIntersects", outFields=fields, outSR=4326, f="geojson", resultOffset=off)
        d = json.loads(fetch(cache, f"{name}_{off}.json", url + urllib.parse.urlencode(q)))
        if "features" not in d:
            raise SystemExit(f"{name}: no answer ({str(d)[:200]})")
        out += [f for f in d["features"] if f.get("geometry")]
        if not d.get("exceededTransferLimit") and not d.get("properties", {}).get("exceededTransferLimit"):
            return out
        off += len(d["features"])


def mapped_water(cache, area):
    """(water, marsh) round the area, each one shape in the map's east/north metres, grown by FAR_M. Water is the
    NHD's waterbodies and river areas plus the wetland inventory's ponds, lakes and rivers; marsh is the rest of
    the inventory (wooded swamp, wet meadow, reeds)."""
    import shapely
    from shapely.geometry import shape
    from shapely.ops import transform, unary_union
    boxes = [b or geo.load_poly(t).bounds[1::-1] + geo.load_poly(t).bounds[:1:-1] for t, b in ext.EXTENSIONS[area]["parts"]]
    box = (min(b[1] for b in boxes) - 0.03, min(b[0] for b in boxes) - 0.03, max(b[3] for b in boxes) + 0.03, max(b[2] for b in boxes) + 0.03)
    enu = lambda f: transform(lambda lon, lat, z=None: geo.lla_to_enu(lat, lon)[:2], shape(f["geometry"])).buffer(0)
    water = [enu(f) for layer in (12, 9) for f in _features(cache, f"nhd{layer}_{area}", NHD % layer, box, "FCODE")]
    marsh = []
    for f in _features(cache, f"nwi_{area}", NWI, box, "WETLAND_TYPE"):
        (water if f["properties"].get("WETLAND_TYPE") in ("Freshwater Pond", "Lake", "Riverine") else marsh).append(enu(f))
    water, marsh = unary_union(water).buffer(FAR_M), unary_union(marsh).buffer(FAR_M)
    shapely.prepare(water); shapely.prepare(marsh)
    return water, marsh


def drawn_water(tile_rgb):
    """(256, 256) bool: the cells of a block's zoom -3 tile that are the drawings' water blue."""
    t = np.asarray(tile_rgb.resize((N * 2, N * 2), Image.BILINEAR), dtype=np.float32).reshape(N, 2, N, 2, 3).mean(axis=(1, 3))
    return (t[..., 2] > t[..., 0] + 40) & (t[..., 2] > t[..., 1] - 60)      # blue to teal, as mend.ponds reads it


def ground(angle, bx, by, heights):
    """East and north (metres) of every cell of a block, from its pixel and the render's height there."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        u = np.nanmedian(heights.reshape(N, LAT, N, LAT), axis=(1, 3))
    u = np.where(np.isnan(u), np.nanmedian(u) if np.isfinite(u).any() else 0.0, u)
    px = bx + (np.arange(N) + 0.5)[None, :] * LAT
    py = by + (np.arange(N) + 0.5)[:, None] * LAT
    el = math.radians(geo.ELEV_DEG)
    fwd, right = geo.axes(angle)
    r = px * geo.PIXEL_M + 0 * py
    f = -(py * geo.PIXEL_M + u * math.cos(el)) / math.sin(el)
    return r * right[0] + f * fwd[0], r * right[1] + f * fwd[1]


def invented(blue, on_map, marsh=None):
    """Cells of drawn water that are invented: off the map's water and marsh, and the rest of any pond that
    mostly is. `blue`, `on_map` and `marsh` are bool grids of the whole view. Mapped marsh counts as wet in a pond
    that has mapped water in it (LONE of its cells or more): a reedy creek mouth or a bay's reeds drawn as open water is fine. A pond standing on marsh
    with no mapped water in it is invented whole: wet meadow and wooded swamp are not open water, and the model
    draws its ponds there most of all."""
    marsh = np.zeros_like(blue) if marsh is None else marsh
    out = np.zeros_like(blue)
    k = 2 * THIN + 1
    im = Image.fromarray((blue * 255).astype(np.uint8))
    wide = np.asarray(im.filter(ImageFilter.MinFilter(k)).filter(ImageFilter.MaxFilter(k + 2))) > 0
    for ys, xs in Wt._components(blue & wide):
        off = ~on_map[ys, xs] & ~marsh[ys, xs]
        if len(ys) >= SMALL and on_map[ys, xs].mean() < LONE:
            out[ys, xs] = True
            continue
        if off.sum() < SMALL:
            continue
        if off.mean() >= MOSTLY:
            out[ys, xs] = True
        else:                                   # real water with an invented arm: only what is off the map
            arm = np.zeros_like(blue)
            arm[ys[off], xs[off]] = True
            for ay, ax in Wt._components(arm):
                if len(ay) >= SMALL:
                    out[ay, ax] = True
    return out


def main(argv):
    import shapely
    area, angle, kind, cache = argv[0], int(argv[1]), argv[2], argv[3]
    sheets = argv[argv.index("--sheets") + 1] if "--sheets" in argv else None
    blocks = [tuple(b) for b in ext.blocks(area, angle)]
    wet, reeds = mapped_water(cache, area)
    x0, y0 = min(b[0] for b in blocks), min(b[1] for b in blocks)
    W = (max(b[0] for b in blocks) - x0) // LAT + N
    H = (max(b[1] for b in blocks) - y0) // LAT + N
    blue, on_map, marsh, tiles = np.zeros((H, W), bool), np.zeros((H, W), bool), np.zeros((H, W), bool), {}
    for bx, by in blocks:
        tiles[bx, by] = Image.open(io.BytesIO(fetch(cache, f"{kind}/a{angle}/-3/{bx // BLOCK}/{by // BLOCK}.webp"))).convert("RGB")
        b = drawn_water(tiles[bx, by])
        sl = (slice((by - y0) // LAT, (by - y0) // LAT + N), slice((bx - x0) // LAT, (bx - x0) // LAT + N))
        blue[sl] = b
        if b.any():
            h = Wt.heights_from_png(np.asarray(Image.open(io.BytesIO(fetch(cache, f"renders/a{angle}/{bx}_{by}.h.png"))).convert("RGBA")))
            e, n = ground(angle, bx, by, h)
            on_map[sl] = shapely.contains_xy(wet, e, n)
            marsh[sl] = shapely.contains_xy(reeds, e, n)
    bad = invented(blue, on_map, marsh)
    out = ROOT / "data" / "mend" / area / f"a{angle}"
    out.mkdir(parents=True, exist_ok=True)
    for f in out.glob("*.png"):
        f.unlink()
    rows = []
    for bx, by in blocks:
        m = bad[(by - y0) // LAT:(by - y0) // LAT + N, (bx - x0) // LAT:(bx - x0) // LAT + N]
        if not m.any():
            continue
        Image.fromarray((m * 255).astype(np.uint8)).save(out / f"{bx}_{by}.png", optimize=True)
        print(f"{bx}_{by}", int(m.sum()), flush=True)
        if sheets:
            big = np.asarray(tiles[bx, by].resize((BLOCK, BLOCK), Image.NEAREST))
            row = Image.new("RGB", (1034, 512), "white")
            row.paste(tiles[bx, by], (0, 0))
            row.paste(Image.fromarray(mend.ponds(big, m, (bx, by))).resize((512, 512), Image.LANCZOS), (522, 0))
            ImageDraw.Draw(row).text((6, 4), f"a{angle} {bx}_{by}", fill="white", stroke_width=2, stroke_fill="black")
            rows.append(row)
    for k in range(0, len(rows), 6):
        sheet = Image.new("RGB", (2 * 1044, 3 * 522), "white")
        for i, r in enumerate(rows[k:k + 6]):
            sheet.paste(r, ((i % 2) * 1044, (i // 2) * 522))
        os.makedirs(sheets, exist_ok=True)
        sheet.save(f"{sheets}/mend_{area}_a{angle}_{k // 6}.jpg", quality=80)
    print("blocks with invented ponds:", len(list(out.glob("*.png"))), "of", len(blocks), "cells", int(bad.sum()))


if __name__ == "__main__":
    main(sys.argv[1:])

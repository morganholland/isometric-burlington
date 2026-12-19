"""Extensions: ground added to the map at normal detail, next to what is already drawn.

An extension is part of a town (its boundary cut to a few lat/lon boxes) plus a band of lake along its
shore. Its blocks are the 4096 px blocks that ground needs and the map does not have yet. The camera and the
origin do not move, so every existing block keeps its coordinates, and the new blocks are drawn into the live
map's own run: they pin to the finished blocks at the old edge like any other neighbour.

data/grid.json (the live map) is not touched here. data/grid_ext.json holds the new blocks in the shape
colab_run.py reads. Plan: docs/PLAN-shelburne.md.

    python3 pipeline/ext.py        # rewrite data/grid_ext.json
"""
import json, math
from functools import lru_cache

from shapely.geometry import Polygon, box
from shapely.ops import transform, unary_union

import geo

# boxes are south, west, north, east
EXTENSIONS = {
    "shelburne": dict(
        town="Shelburne", run="map2", lake_buffer_m=500,
        boxes=[(44.370, -73.290, 44.408, -73.243),     # Shelburne Farms, out to the lake
               (44.370, -73.243, 44.394, -73.215),     # the village and the Museum
               (44.394, -73.232, 44.430, -73.205)]),   # Route 7 north to South Burlington
}


def _enu(poly):
    return transform(lambda lon, lat, z=None: geo.lla_to_enu(lat, lon)[:2], poly)


@lru_cache(maxsize=None)
def region_m(name):
    """The extension's ground in metres east/north of the origin: its land plus a band of lake."""
    x = EXTENSIONS[name]
    area = geo.load_poly(x["town"]).intersection(unary_union([box(w, s, e, n) for s, w, n, e in x["boxes"]]))
    land = _enu(area.difference(geo.load_poly("lake")))
    return land.buffer(x["lake_buffer_m"]).intersection(_enu(area).buffer(x["lake_buffer_m"]))


def region_px(name, angle):
    reg = region_m(name)
    polys = [reg] if reg.geom_type == "Polygon" else list(reg.geoms)
    return unary_union([Polygon([geo.enu_to_px(angle, x, y, 0.0) for x, y in g.exterior.coords]).buffer(0) for g in polys])


@lru_cache(maxsize=None)
def _blocks(name, angle):
    """Same rule as geo.build(): a block is needed if the ground, or what hills could lift into it, touches it."""
    B = geo.BLOCK
    pp = region_px(name, angle)
    minx, miny, maxx, maxy = pp.bounds
    reg = pp.buffer(300)
    have = {tuple(b) for b in json.load(open(geo.DATA / "grid.json"))["angles"][angle]["blocks"]}
    out = []
    for by in range(math.floor((miny - 600) / B) * B, math.ceil(maxy / B) * B, B):
        for bx in range(math.floor(minx / B) * B, math.ceil(maxx / B) * B, B):
            if (bx, by) not in have and box(bx, by - 600, bx + B, by + B).intersects(reg):
                out.append((bx, by))
    return tuple(out)


def blocks(name, angle=0):
    """New blocks [bx, by] for one view, in raster order; none of them is in the live map."""
    return [list(b) for b in _blocks(name, angle)]


def build():
    g = {"prefix": "", "pixel_m": geo.PIXEL_M, "base": True, "areas": {}, "regions": {}, "runs": {}}
    for name, x in EXTENSIONS.items():
        g["areas"][name] = {str(a): blocks(name, a) for a in range(4)}
        g["runs"][name] = x["run"]
        g["regions"][name] = {}
        for a in range(4):
            pp = region_px(name, a)
            big = max(pp.geoms, key=lambda p: p.area) if pp.geom_type != "Polygon" else pp
            g["regions"][name][str(a)] = [[round(px), round(py)] for px, py in big.simplify(8).exterior.coords]
        n = [len(g["areas"][name][str(a)]) for a in range(4)]
        print(f"{name}: {n} new blocks per view, {sum(n)} in all, land+lake {region_m(name).area / 1e6:.1f} km2")
    json.dump(g, open(geo.DATA / "grid_ext.json", "w"))
    return g


if __name__ == "__main__":
    build()

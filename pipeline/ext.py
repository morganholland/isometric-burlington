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

from shapely.geometry import Point, Polygon, box
from shapely.ops import transform, unary_union

import geo

# In drawing order: a piece's blocks are the ones neither the live map nor an earlier piece has, and the earlier
# pieces are its neighbours. Never reorder or reshape a piece once its renders or drawing have begun; add a new
# one below instead. parts: (town boundary file, box or None for the whole town); boxes are south, west, north, east.
# A far-away town (docs/PLAN-more-towns.md) also gives ground_m, the lowest and highest its ground lies above the
# map's flat plane at Church Street (far towns can be below it: the Earth curves away), and island=True when it
# touches no other ground.
EXTENSIONS = {
    "shelburne": dict(run="map2", lake_buffer_m=500, parts=[
        ("Shelburne", (44.370, -73.290, 44.408, -73.243)),      # Shelburne Farms, out to the lake
        ("Shelburne", (44.370, -73.243, 44.394, -73.215)),      # the village and the Museum
        ("Shelburne", (44.394, -73.232, 44.430, -73.205))]),    # Route 7 north to South Burlington
    "shelburne-point": dict(run="map2", lake_buffer_m=500, parts=[
        ("Shelburne", (44.404, -73.300, 44.450, -73.232))]),    # the point west of Shelburne Bay
    "essex-core": dict(run="map2", lake_buffer_m=500, parts=[
        ("Essex_Junction", None),                                # the city: Five Corners, the fairgrounds
        ("Essex", (44.485, -73.115, 44.530, -73.040))]),        # Route 15 to the town centre and Essex Center
    "charlotte-west": dict(run="map2", lake_buffer_m=500, parts=[
        ("Charlotte", (44.250, -73.340, 44.370, -73.200))]),    # the lake side: villages, ferry, Mount Philo
    "colchester": dict(run="map2", lake_buffer_m=500, parts=[
        ("Colchester", (44.480, -73.300, 44.578, -73.185)),     # Malletts Bay: the shore all round, Malletts Head
        ("Colchester", (44.480, -73.185, 44.560, -73.136)),     # Severance Corners and the village
        ("Colchester", (44.552, -73.320, 44.582, -73.298))]),   # the causeway, out to the cut
    "williston": dict(run="map2", lake_buffer_m=500, parts=[
        ("Williston", (44.415, -73.140, 44.478, -73.050))]),    # Taft Corners, Route 2, the village
    "south-hero": dict(run="map2", lake_buffer_m=500, parts=[
        ("South_Hero", (44.560, -73.345, 44.662, -73.270))]),   # the causeway's island end, the village, Keeler Bay
    "richmond": dict(run="map2", lake_buffer_m=500, parts=[
        ("Richmond", (44.385, -73.060, 44.425, -72.970))]),     # from Williston's edge along Route 2 and I-89 to the village
    "milton": dict(run="map2", lake_buffer_m=500, parts=[
        ("Milton", (44.571, -73.150, 44.620, -73.110)),         # Route 7 up from Colchester: Checkerberry
        ("Milton", (44.618, -73.145, 44.680, -73.085))]),       # the village
    "waterbury": dict(run="map2", lake_buffer_m=500, island=True, ground_m=(-40.0, 210.0), parts=[
        ("Waterbury", (44.325, -72.775, 44.360, -72.730))]),    # the village, the interstate exit, Route 100 to the north
    "montpelier": dict(run="map2", lake_buffer_m=500, island=True, ground_m=(-140.0, 135.0), parts=[
        ("Montpelier", (44.245, -72.605, 44.278, -72.555))]),   # downtown, the State House, Hubbard Park, the college hill
    "hinesburg": dict(run="map2", lake_buffer_m=500, island=True, ground_m=(35.0, 215.0), parts=[
        ("Hinesburg", (44.318, -73.130, 44.347, -73.095))]),    # the village on Route 116, the high school, Commerce Street
    "st-albans": dict(run="map2", lake_buffer_m=500, island=True, ground_m=(-55.0, 110.0), parts=[
        ("St_Albans", None)]),                                   # the whole city: Taylor Park, Main Street, the rail yard
    "barre": dict(run="map2", lake_buffer_m=500, island=True, ground_m=(-185.0, 60.0), parts=[
        ("Barre", (44.178, -72.520, 44.218, -72.480))]),        # the city east of the Montpelier road strip (kept clear of Montpelier's blocks)
}

# Pieces whose street names, cars, night lights and building taps are built (labels.py, streetlife.py,
# buildings.py). Their BBOX must reach these pieces. Add a piece here when its drawing is on the preview.
WITH_OVERLAYS = ("shelburne", "shelburne-point", "essex-core", "charlotte-west")


def _enu(poly):
    return transform(lambda lon, lat, z=None: geo.lla_to_enu(lat, lon)[:2], poly)


@lru_cache(maxsize=None)
def region_m(name):
    """The extension's ground in metres east/north of the origin: its land plus a band of lake."""
    x = EXTENSIONS[name]
    area = unary_union([geo.load_poly(town) if bx is None else geo.load_poly(town).intersection(box(bx[1], bx[0], bx[3], bx[2]))
                        for town, bx in x["parts"]])
    land = _enu(area.difference(geo.load_poly("lake")))
    return land.buffer(x["lake_buffer_m"]).intersection(_enu(area).buffer(x["lake_buffer_m"]))


def earlier(name):
    names = list(EXTENSIONS)
    return names[:names.index(name)]


def outline_px(name, angle, h=0.0):
    """The piece's ground outline in one view's pixels, as if all of it lay h metres above the flat plane."""
    reg = region_m(name)
    polys = [reg] if reg.geom_type == "Polygon" else list(reg.geoms)
    out = unary_union([Polygon([geo.enu_to_px(angle, x, y, h) for x, y in g.exterior.coords]).buffer(0) for g in polys])
    return max(out.geoms, key=lambda p: p.area) if out.geom_type != "Polygon" else out


ROOFS_M = 40.0      # buildings and trees above the ground of a piece that gives its ground heights


def region_px(name, angle, roofs=0.0):
    """Where the piece's ground is drawn in one view. Height only moves a point up or down the picture, so a
    piece with a range of ground heights covers its outline swept between the lowest and the highest
    (plus `roofs` metres, for what stands on the highest ground)."""
    reg = region_m(name)
    polys = [reg] if reg.geom_type == "Polygon" else list(reg.geoms)
    at = lambda h: unary_union([Polygon([geo.enu_to_px(angle, x, y, h) for x, y in g.exterior.coords]).buffer(0) for g in polys])
    lo, hi = EXTENSIONS[name].get("ground_m", (0.0, 0.0))
    hi += roofs if "ground_m" in EXTENSIONS[name] else 0.0
    if lo == hi:
        return at(lo)
    steps = max(2, math.ceil((hi - lo) / 10.0) + 1)                # 10 m of height is 38 px; the outline is far wider
    return unary_union([at(lo + (hi - lo) * i / (steps - 1)) for i in range(steps)])


@lru_cache(maxsize=None)
def _blocks(name, angle):
    """Same rule as geo.build(): a block is needed if the ground, or what hills could lift into it, touches it."""
    B = geo.BLOCK
    # A piece at lake level keeps geo.build()'s rule as it was measured: its outline at height 0, 300 px around
    # it, and each block's box stretched 600 px up. A piece that gives its ground heights needs no stretch: its
    # outline is already swept from its lowest ground to its highest roofs.
    up = 0 if "ground_m" in EXTENSIONS[name] else 600
    pp = region_px(name, angle, ROOFS_M)
    minx, miny, maxx, maxy = pp.bounds
    reg = pp.buffer(300)
    have = {tuple(b) for b in json.load(open(geo.DATA / "grid.json"))["angles"][angle]["blocks"]}
    for n in earlier(name):
        have |= set(_blocks(n, angle))
    out = []
    for by in range(math.floor((miny - up) / B) * B, math.ceil(maxy / B) * B, B):
        for bx in range(math.floor(minx / B) * B, math.ceil(maxx / B) * B, B):
            if (bx, by) not in have and box(bx, by - up, bx + B, by + B).intersects(reg):
                out.append((bx, by))
    return tuple(out)


def blocks(name, angle=0):
    """New blocks [bx, by] for one view, in raster order; none is in the live map or an earlier piece."""
    return [list(b) for b in _blocks(name, angle)]


def build():
    g = {"prefix": "", "pixel_m": geo.PIXEL_M, "base": True, "areas": {}, "regions": {}, "runs": {}, "after": {},
         "islands": [n for n, x in EXTENSIONS.items() if x.get("island")]}
    for name, x in EXTENSIONS.items():
        g["areas"][name] = {str(a): blocks(name, a) for a in range(4)}
        g["runs"][name] = x["run"]
        g["after"][name] = earlier(name)
        g["regions"][name] = {}
        for a in range(4):
            pp = region_px(name, a)
            big = max(pp.geoms, key=lambda p: p.area) if pp.geom_type != "Polygon" else pp
            g["regions"][name][str(a)] = [[round(px), round(py)] for px, py in big.simplify(8).exterior.coords]
        n = [len(g["areas"][name][str(a)]) for a in range(4)]
        print(f"{name}: {n} new blocks per view, {sum(n)} in all, land+lake {region_m(name).area / 1e6:.1f} km2")
    json.dump(g, open(geo.DATA / "grid_ext.json", "w"))
    # the viewer's copy: only each piece's ground outline per view, which is where names, cars, lights and
    # places may show once that piece is on the map
    lite = {name: [g["regions"][name][str(a)] for a in range(4)] for name in EXTENSIONS}
    json.dump(lite, open(geo.DATA.parent / "viewer" / "ext-lite.json", "w"), separators=(",", ":"))
    return g


if __name__ == "__main__":
    build()

"""The "2x world": the same camera as geo.py at half the pixel size (11.5 cm), for areas drawn at double
detail. A 2x pixel coordinate is twice the normal one, so tiles cut from 2x blocks are zoom level 1 of the
normal pyramid. Plan: docs/PLAN-downtown-2x.md."""
import json, math

import geo

SCALE = 2
PIXEL_M = geo.PIXEL_M / SCALE
PREFIX = "x2/"               # every 2x object in R2 lives under this
ZOOM = 1                     # the map zoom level whose pixels are this size
# lat/lon rectangles drawn at 2x, by name: south, west, north, east
AREAS = {"downtown": dict(s=44.4720, w=-73.2225, n=44.4805, e=-73.2085, h=(25.0, 75.0))}


def to_px(angle, lat, lon, h):
    e, n, u = geo.lla_to_enu(lat, lon, h)
    x, y = geo.enu_to_px(angle, float(e), float(n), float(u))
    return x * SCALE, y * SCALE


def blocks(area, angle=0):
    """2x blocks [bx, by] (2x pixels, multiples of BLOCK) covering the area's ground at any of its heights,
    in raster order, limited to ground the normal map has."""
    a = AREAS[area]
    pts = [to_px(angle, lat, lon, h) for lat in (a["s"], a["n"]) for lon in (a["w"], a["e"]) for h in a["h"]]
    B = geo.BLOCK
    x0, x1 = math.floor(min(p[0] for p in pts) / B), math.ceil(max(p[0] for p in pts) / B)
    y0, y1 = math.floor(min(p[1] for p in pts) / B), math.ceil(max(p[1] for p in pts) / B)
    have = {tuple(b) for b in json.load(open(geo.DATA / "grid.json"))["angles"][angle]["blocks"]}
    out = []
    for by in range(y0, y1):
        for bx in range(x0, x1):
            # the normal block holding this 2x block's ground
            parent = (math.floor(bx * B / SCALE / B) * B, math.floor(by * B / SCALE / B) * B)
            if parent in have:
                out.append([bx * B, by * B])
    return out

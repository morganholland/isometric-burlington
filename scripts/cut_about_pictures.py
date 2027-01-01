#!/usr/bin/env python3
"""Cut full-resolution (level-0, 1 map px = 1 image px) pictures for viewer/how.html.

Fetches 512 px level-0 tiles from the public R2 bucket and (for the drag-to-compare pair)
the matching 4096 px raw Google render block, crops cleanly with zero scaling on the 2x
image, and writes both 2x and 1x WebP files into viewer/press/.
"""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
import math
import urllib.request
from PIL import Image

TILE_BASE = "https://pub-9c551c98dab048f484c2c7e896e92cc0.r2.dev"
T = 512
OUT = Path(__file__).resolve().parent.parent / "viewer" / "press"
CACHE = Path("/tmp/iso-burlington-tiles")
CACHE.mkdir(parents=True, exist_ok=True)


def fetch(rel: str) -> bytes:
    p = CACHE / rel
    if p.exists():
        return p.read_bytes()
    p.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(f"{TILE_BASE}/{rel}", headers={"User-Agent": "isometric-burlington/about"})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read()
    p.write_bytes(data)
    return data


def stitch_level0(angle: int, x0: int, y0: int, w: int, h: int, kind: str = "map-v1", z: int = 0) -> Image.Image:
    """Stitch tiles covering [x0, x0+w) x [y0, y0+h) at native 1:1 resolution for `kind` at zoom `z`."""
    tx0, tx1 = math.floor(x0 / T), math.floor((x0 + w - 1) / T)
    ty0, ty1 = math.floor(y0 / T), math.floor((y0 + h - 1) / T)
    coords = [(tx, ty) for ty in range(ty0, ty1 + 1) for tx in range(tx0, tx1 + 1)]

    def get_tile(c):
        tx, ty = c
        data = fetch(f"{kind}/a{angle}/{z}/{tx}/{ty}.webp")
        return tx, ty, Image.open(BytesIO(data)).convert("RGB")

    canvas = Image.new("RGB", ((tx1 - tx0 + 1) * T, (ty1 - ty0 + 1) * T))
    with ThreadPoolExecutor(max_workers=8) as ex:
        for tx, ty, im in ex.map(get_tile, coords):
            canvas.paste(im, ((tx - tx0) * T, (ty - ty0) * T))
    ox, oy = x0 - tx0 * T, y0 - ty0 * T
    return canvas.crop((ox, oy, ox + w, oy + h))


def save_pair(im_2x: Image.Image, stem: str, quality: int = 84):
    """Save 2x (native) and 1x (half size) WebP files, keeping each well under 500 KB."""
    w2, h2 = im_2x.size
    w1, h1 = w2 // 2, h2 // 2
    p2 = OUT / f"{stem}.webp"
    p1 = OUT / f"{stem}-1x.webp"
    q = quality
    while q >= 68:
        im_2x.save(p2, "WEBP", quality=q, method=6)
        if p2.stat().st_size <= 460_000:
            break
        q -= 4
    im_1x = im_2x.resize((w1, h1), Image.LANCZOS)
    im_1x.save(p1, "WEBP", quality=min(q + 2, 86), method=6)
    print(f"{stem:26s} 2x={w2}x{h2} ({p2.stat().st_size/1024:5.1f} KB, q={q})  1x={w1}x{h1} ({p1.stat().st_size/1024:5.1f} KB)")


def cut_centered(angle: int, cx: int, cy: int, w: int, h: int, stem: str, quality: int = 84, kind: str = "map-v1", z: int = 0):
    im = stitch_level0(angle, cx - w // 2, cy - h // 2, w, h, kind=kind, z=z)
    save_pair(im, stem, quality=quality)


def cut_compare(angle: int, bx: int, by: int, ox: int, oy: int, w: int, h: int):
    """Cut pixel-identical raw Google render + level-0 drawn crop from block (bx, by)."""
    assert 0 <= ox and ox + w <= 4096 and 0 <= oy and oy + h <= 4096
    raw = Image.open(BytesIO(fetch(f"renders/a{angle}/{bx}_{by}.png"))).convert("RGB")
    raw_crop = raw.crop((ox, oy, ox + w, oy + h))
    drawn_crop = stitch_level0(angle, bx + ox, by + oy, w, h)
    save_pair(raw_crop, "compare-google", quality=84)
    save_pair(drawn_crop, "compare-drawn", quality=84)


def main():
    # Feature close-ups (1440x900 2x = 1:1 map pixels, 720x450 1x)
    # 1. Church Street Marketplace (hero, Angle 3 looking north straight up the brick mall toward the Unitarian Church)
    cut_centered(3, -208, -1220, 1440, 900, "about-church-street")
    # 2. The waterfront (before & after compare: Waterfront Park, marina, Boathouse & ECHO)
    #    Block (-4096, 0) covers x in [-4096, 0), y in [0, 4096).
    cut_compare(0, -4096, 0, 2400, 1050, 1440, 900)
    # 3. City Hall Park & downtown blocks
    cut_centered(0, -240, 140, 1440, 900, "about-city-hall-park")
    # 4. UVM's green (Ira Allen Chapel, Billings Library, Old Mill & University Green)
    cut_centered(0, -1450, -2600, 1440, 900, "about-uvm-green")
    # 5. Winooski's rotary (roundabout, downtown, Champlain Mill & Winooski Falls)
    cut_centered(0, -7200, -4680, 1440, 900, "about-winooski-rotary")

    # Change-log clickable thumbnails (480x300 2x = 1:1 map pixels, 240x150 1x)
    # Dec 31: Charlotte from the fourth side (the marina and boatyard, view 3)
    cut_centered(3, -24982, 48534, 480, 300, "log-charlotte-side-4", kind="ext-charlotte-west-a3-1")
    cut_centered(0, 46042, 2655, 480, 300, "log-buses-new-towns", kind="ext-shelburne-a0-1")   # Route 7 in Shelburne village
    cut_centered(3, 512, 9728, 480, 300, "log-charlotte-ponds", kind="ext-charlotte-west-a3-2", z=-2)   # Charlotte fields, false ponds mended
    cut_centered(1, 4475, -9960, 480, 300, "log-charlotte-marsh", kind="ext-charlotte-west-a1-4", z=-2)   # Charlotte wet meadow, false ponds mended
    cut_centered(0, -7162, -17702, 480, 300, "log-essex-places", kind="ext-essex-core-a0-1")   # Five Corners, Essex Junction
    cut_centered(0, 84300 // 2, 14900 // 2, 480, 300, "log-charlotte-names", kind="ext-charlotte-west-a0-1", z=-1)   # the ferry dock, zoomed out twice
    # Dec 31: Live Vermont sky/water alchemy, 1929 Trolley History, Brass Loupe, Peephole Duel & Snowplow Scramble
    cut_centered(0, -520, 1620, 480, 300, "log-mega-pack")
    # Dec 30: Fly as a Gull bridge to Lake Effect & crisp high-zoom vector street details (Main St & Church St)
    cut_centered(0, -19, 60, 480, 300, "log-gull-closeup")
    # Dec 30: Historic Era map, Daily Challenge hunts, mobile tools drawer, and Ride-Along launcher (Winooski Falls & rotary)
    cut_centered(0, -7200, -4680, 480, 300, "log-eras-hunts")
    # Dec 30: Charlotte from a third side (a village crossroads, view 2)
    cut_centered(2, -79820, -7220, 480, 300, "log-charlotte-side-3", kind="ext-charlotte-west-a2-1")
    # Dec 30: jump to a town from the header (Five Corners in Essex Junction, where a jump to Essex lands)
    cut_centered(0, -7124, -17730, 480, 300, "log-jump-to-town", kind="ext-essex-core-a0-1")
    # Dec 29: Charlotte from a second side (orchard rows beside Route 7, view 1)
    cut_centered(1, 7700, -47950, 480, 300, "log-charlotte-side-2", kind="ext-charlotte-west-a1-1")
    # Dec 29: Living world upgrades (time scrubber, seasons, Ride-Along, soundscape, tours, Postcard Studio)
    cut_centered(0, -240, 140, 480, 300, "log-living-world")
    # Dec 29: Shelburne, Shelburne Point, Essex and Charlotte go live (Shelburne Farm Barn)
    cut_centered(0, 40425, 7645, 480, 300, "log-new-towns", kind="ext-shelburne-a0-1")
    # Dec 29: Cached HTTP/2 tiles, retry fixes, and Lake Champlain bay gap filled (waterfront & lake, view 3)
    cut_centered(3, -3200, 1200, 480, 300, "log-tiles")
    # Dec 27: Eleven speedups (waterfront & downtown)
    cut_centered(0, -1100, 900, 480, 300, "log-speed")
    # Dec 18: Downtown at double detail (Church Street Marketplace in 2x coordinates)
    cut_centered(0, -2706, -66, 480, 300, "log-downtown-2x", kind="x2-downtown-1", z=1)
    # Nov 23: Amtrak train at Union Station
    cut_centered(0, 60, 1260, 480, 300, "log-amtrak")
    # Nov 23: Waterfront moments (fireworks / Champ / snow)
    cut_centered(0, -1350, 1650, 480, 300, "log-moments")
    # Nov 13: Downtown streets (cars & night lights) at #a=0&x=-773&y=216
    cut_centered(0, -773, 216, 480, 300, "log-night")
    # Nov 11: Church Street up close (Angle 3 brick pedestrian mall)
    cut_centered(3, -208, -650, 480, 300, "log-church-st")
    # Nov 10: Launch view (Waterfront Boathouse & marina)
    cut_centered(0, -560, 1760, 480, 300, "log-launch")
    # Nov 9: First test pictures (UVM Billings Library & Ira Allen Chapel)
    cut_centered(0, -1650, -2580, 480, 300, "log-first-tests")


if __name__ == "__main__":
    main()


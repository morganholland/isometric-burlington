"""Run one pipeline job described by a JSON file, reporting to R2 under runs/<name>/.

{"type": "render", "name": "render-test-1", "angle": 0, "centers": [[44.4759, -73.2121]], "n": 2, "size": 1024}
"""
import base64, io, json, os, random, subprocess, sys, time, traceback
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import geo, r2  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
JOB_START = time.time()
ACTIVE_LABELS = set()


def frames_around(angle, lat, lon, n, size, h=35.0):
    e, nn, u = geo.lla_to_enu(lat, lon, h)
    x, y = geo.enu_to_px(angle, float(e), float(nn), float(u))
    x0 = int(round((x - n * size / 2) / geo.FRAME)) * geo.FRAME
    y0 = int(round((y - n * size / 2) / geo.FRAME)) * geo.FRAME
    return [[x0 + i * size, y0 + j * size] for j in range(n) for i in range(n)]


def run_render(job, out, log):
    frames = []
    for lat, lon in job["centers"]:
        frames += frames_around(job["angle"], lat, lon, job.get("n", 2), job.get("size", 1024))
    (out / "frames.json").write_text(json.dumps(frames))
    cmd = ["node", "pipeline/render/render.mjs", "--angle", str(job["angle"]), "--frames", str(out / "frames.json"),
           "--out", str(out / "frames"), "--size", str(job.get("size", 1024))]
    if job.get("errorTarget"):
        cmd += ["--errorTarget", str(job["errorTarget"])]
    p = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=job.get("timeout", 3 * 3600))
    log.write(p.stdout + p.stderr)
    if p.returncode:
        raise RuntimeError(f"render exited {p.returncode}")
    return {"frames": len(frames), "rendered": len([p for p in (out / "frames").glob("*_*.png") if not p.name.endswith(".h.png")]),
            "empty_share": empty_shares(out / "frames")}


def empty_shares(d):
    """Share of fully transparent pixels per frame: inside the map area it should be ~0."""
    import numpy as np
    from PIL import Image
    res = {}
    for p in sorted(Path(d).glob("*_*.png")):
        if p.name.endswith(".h.png"):
            continue
        a = np.asarray(Image.open(p).getchannel("A"))
        res[p.stem] = round(float((a == 0).mean()), 4)
    return res


def run_teacher_test(job, out, log):
    """Render named spots, redraw each with every (model, look), check every drawing."""
    from concurrent.futures import ThreadPoolExecutor
    from PIL import Image
    import io
    import teacher
    size = 1024
    spots = job["spots"]
    frames = []
    for s in spots:
        e, n, u = geo.lla_to_enu(s["lat"], s["lon"], s.get("h", 5.0))
        s["lake_level"] = teacher.lake_level(float(e), float(n))
        x, y = geo.enu_to_px(job.get("angle", 0), float(e), float(n), float(u))
        s["frame"] = [int(round((x - size / 2) / 64)) * 64, int(round((y - size / 2) / 64)) * 64]
        frames.append(s["frame"])
    (out / "frames.json").write_text(json.dumps(frames))
    p = subprocess.run(["node", "pipeline/render/render.mjs", "--angle", str(job.get("angle", 0)), "--frames", str(out / "frames.json"),
                        "--out", str(out / "renders"), "--size", str(size)], cwd=ROOT, capture_output=True, text=True, timeout=3600)
    log.write(p.stdout + p.stderr)
    tasks = []
    empties = empty_shares(out / "renders")
    for s in spots:
        name = f"{s['frame'][0]}_{s['frame'][1]}"
        if not (out / "renders" / f"{name}.png").exists():
            s["error"] = "render incomplete"; continue
        s["empty"] = empties.get(name)
        if s["empty"] is None or s["empty"] > 0.02:   # never pay to redraw a render with holes
            s["error"] = f"render has holes ({s['empty']})"; continue
        for model in job["models"]:
            for look in job["looks"]:
                tasks.append((s, name, model, look))
    (out / "drawn").mkdir(exist_ok=True)
    usage = []

    def one(t):
        s, name, model, look = t
        rgba = Image.open(out / "renders" / f"{name}.png")
        rgb = Image.new("RGB", rgba.size, (0, 0, 0)); rgb.paste(rgba, mask=rgba.getchannel("A"))
        buf = io.BytesIO(); rgb.save(buf, "PNG")
        try:
            img, u = teacher.call_openai(model, buf.getvalue(), teacher.STYLES[look])
        except Exception as e:  # noqa: BLE001
            return {"spot": s["id"], "model": model, "look": look, "error": str(e)[:300]}
        fn = f"{s['id']}__{model}__{look}.png"
        (out / "drawn" / fn).write_bytes(img)
        hm = teacher.heights(str(out / "renders" / f"{name}.h.png"))
        chk = teacher.check(rgb, Image.open(io.BytesIO(img)), hm, s["lake_level"])
        usage.append(u)
        return {"spot": s["id"], "model": model, "look": look, "file": fn, "check": chk, "usage": u}

    with ThreadPoolExecutor(4) as ex:
        results = list(ex.map(one, tasks))
    (out / "results.json").write_text(json.dumps({"spots": spots, "results": results}, indent=1))
    ok = sum(1 for r in results if r.get("check", {}).get("pass"))
    return {"calls": len(tasks), "drawn": sum(1 for r in results if "file" in r), "passed_checks": ok,
            "errors": [r["error"] for r in results if "error" in r][:5]}


def run_ls(job, out, log):
    """List R2 keys under a prefix (the public bucket address cannot list)."""
    keys, tok = [], None
    while True:
        kw = {"Bucket": r2.BUCKET, "Prefix": job["prefix"], "MaxKeys": 1000}
        if tok:
            kw["ContinuationToken"] = tok
        r = r2.client().list_objects_v2(**kw)
        keys += [[o["Key"], o["Size"]] for o in r.get("Contents", [])]
        if not r.get("IsTruncated"):
            break
        tok = r["NextContinuationToken"]
    (out / "keys.json").write_text(json.dumps(keys))
    res = {"prefix": job["prefix"], "count": len(keys)}
    try:
        import vast
        res["vast_credit"] = vast.credit()
    except Exception as e:  # noqa: BLE001
        res["vast_credit"] = f"unavailable: {e}"[:200]
    return res


def run_scan_renders(job, out, log):
    """Find renders with tiles that never loaded: transparent holes, and coarse (low-detail) patches.
    Writes scan.json (per block: hole share, coarse share) plus a small overview mosaic of the angle
    (holes in magenta) and a detail map (dark = little fine detail)."""
    import numpy as np
    from PIL import Image
    a = job["angle"]
    g = json.loads((ROOT / "data/grid.json").read_text())["angles"][a]
    B, S = geo.BLOCK, 256
    xs = [b[0] for b in g["blocks"]]; ys = [b[1] for b in g["blocks"]]
    x0, y0 = min(xs), min(ys)
    mos = Image.new("RGB", ((max(xs) - x0) // B * S + S, (max(ys) - y0) // B * S + S), (30, 30, 30))
    det = Image.new("L", mos.size, 0)
    rows = []
    for bx, by in g["blocks"]:
        im = np.asarray(Image.open(io.BytesIO(r2.get_bytes(f"renders/a{a}/{bx}_{by}.png"))).convert("RGBA"))
        hole = im[..., 3] == 0
        lum = im[..., :3].astype(np.float32) @ np.array([0.3, 0.59, 0.11], np.float32)
        lap = np.abs(4 * lum[1:-1, 1:-1] - lum[:-2, 1:-1] - lum[2:, 1:-1] - lum[1:-1, :-2] - lum[1:-1, 2:])
        lap = np.pad(lap, 1)
        cell = lap.reshape(B // 16, 16, B // 16, 16).mean((1, 3))
        hcell = hole.reshape(B // 16, 16, B // 16, 16).mean((1, 3)) > 0.5
        rgbc = im[..., :3].reshape(B // 16, 16, B // 16, 16, 3).mean((1, 3))
        water = (rgbc[..., 2] > rgbc[..., 0] + 12) & (rgbc.mean(-1) < 110)
        coarse = (cell < job.get("coarse_lap", 2.5)) & ~hcell & ~water
        rows.append({"block": [bx, by], "hole": round(float(hole.mean()), 4), "coarse": round(float(coarse.mean()), 4)})
        th = im.copy(); th[hole] = (255, 0, 255, 255)
        px, py = (bx - x0) // B * S, (by - y0) // B * S
        mos.paste(Image.fromarray(th[..., :3]).resize((S, S), Image.BILINEAR), (px, py))
        det.paste(Image.fromarray(np.clip(cell * 25, 0, 255).astype(np.uint8)).resize((S, S)), (px, py))
        log.write(f"{bx},{by} hole {rows[-1]['hole']} coarse {rows[-1]['coarse']}\n"); log.flush()
    rows.sort(key=lambda r: -(r["hole"] + r["coarse"]))
    (out / "scan.json").write_text(json.dumps({"angle": a, "x0": x0, "y0": y0, "scale": S, "blocks": rows}, indent=0))
    mos.save(out / "mosaic.jpg", quality=85); det.save(out / "detail.png")
    bad = [r for r in rows if r["hole"] > 0.002 or r["coarse"] > 0.03]
    return {"blocks": len(rows), "suspect": len(bad)}


def run_scan_lake(job, out, log):
    """Find drawn blocks with things invented on open lake: cells the water planner pins (weight 1, from
    the block's own render) whose drawn pixels are not plain water (far from the block's water colour,
    or busy). Writes lake.json (blocks sorted by flagged cells) and flagged.jpg (thumbnails, flags red).
    {"type":"scan_lake","name":"lake1-a0","angle":0,"run":"map2"}"""
    import numpy as np
    from PIL import Image
    try:
        import torch  # noqa: F401
    except ImportError:
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "torch", "--index-url",
                        "https://download.pytorch.org/whl/cpu"], check=True)
    sys.path.insert(0, str(ROOT / "pipeline/remote"))
    import water as Wt
    a, run = job["angle"], job.get("run", "map2")
    g = json.loads((ROOT / "data/grid.json").read_text())["angles"][a]
    B, L = geo.BLOCK, Wt.LAT
    n = B // L
    rows, thumbs = [], []
    for bx, by in g["blocks"]:
        try:
            d = np.asarray(Image.open(io.BytesIO(r2.get_bytes(f"drawn/{run}/a{a}/{bx}_{by}.png"))).convert("RGB"))
        except Exception:  # noqa: BLE001  (not drawn yet)
            continue
        rgb = np.asarray(Image.open(io.BytesIO(r2.get_bytes(f"renders/a{a}/{bx}_{by}.png"))).convert("RGB"))
        h = Wt.heights_from_png(np.asarray(Image.open(io.BytesIO(r2.get_bytes(f"renders/a{a}/{bx}_{by}.h.png"))).convert("RGBA")))
        lv = Wt.fit_level(h, Wt.lake_level_cells(a, bx, by, n, n))
        inl = Wt.inland_water(h, rgb)
        wl = Wt.water_like(rgb)
        wpx = (Wt.water_pixels(h, lv) | inl | Wt.smooth_water(h, lv, rgb)) & wl
        low = (Wt.lake_band(h, lv) | inl | Wt.near_water_level(h, wpx)) & Wt.dark(rgb) & wl
        w = Wt.plan(wpx, np.isnan(h), low)[0].numpy()
        # what the planner pinned before it checked the render's colour: fields and meadows taken for ponds
        wpx0 = Wt.water_pixels(h, lv) | inl
        low0 = (Wt.lake_band(h, lv) | inl | Wt.near_water_level(h, wpx0)) & Wt.dark(rgb)
        ponds = (Wt.plan(wpx0, np.isnan(h), low0)[0].numpy() > 0.5) & (w <= 0.5)
        pinned = w >= 0.999
        if pinned.sum() < 50 and ponds.sum() < 50:
            continue
        df = d.astype(np.float32).reshape(n, L, n, L, 3)
        mean = df.mean((1, 3))
        lum = df @ np.array([0.3, 0.59, 0.11], np.float32)
        std = lum.std((1, 3))
        ref = np.median(mean[pinned], axis=0) if pinned.any() else np.array([5.0, 74.0, 125.0])
        dist = np.linalg.norm(mean - ref, axis=-1)
        flag = pinned & ((dist > job.get("dist", 35)) | (std > job.get("std", 14)))
        # isolated single cells are glints: keep flags with a flagged 8-neighbour
        f = np.pad(flag, 1)
        nb = sum(np.roll(np.roll(f, dy, 0), dx, 1) for dy in (-1, 0, 1) for dx in (-1, 0, 1))[1:-1, 1:-1] - flag
        flag &= nb > 0
        k = int(flag.sum())
        rows.append({"block": [bx, by], "pinned": int(pinned.sum()), "flagged": k, "ponds": int(ponds.sum())})
        log.write(f"{bx},{by} pinned {int(pinned.sum())} flagged {k} ponds {int(ponds.sum())}\n"); log.flush()
        if k >= job.get("min_flag", 6) or ponds.sum() >= job.get("min_ponds", 60):
            th = Image.fromarray(d).resize((512, 512), Image.BILINEAR)
            m = Image.fromarray((flag * 255).astype(np.uint8)).resize((512, 512), Image.NEAREST)
            th.paste(Image.new("RGB", (512, 512), (255, 0, 0)), (0, 0), m.point(lambda v: 110 if v else 0))
            mp = Image.fromarray((ponds * 255).astype(np.uint8)).resize((512, 512), Image.NEAREST)
            th.paste(Image.new("RGB", (512, 512), (255, 0, 255)), (0, 0), mp.point(lambda v: 90 if v else 0))
            thumbs.append((f"{bx}_{by}", th))
    rows.sort(key=lambda r: -(r["flagged"] + r["ponds"]))
    (out / "lake.json").write_text(json.dumps({"angle": a, "blocks": rows}, indent=0))
    if thumbs:
        cols = 4
        sheet = Image.new("RGB", (cols * 512, ((len(thumbs) + cols - 1) // cols) * 540), (20, 20, 20))
        from PIL import ImageDraw
        dr = ImageDraw.Draw(sheet)
        for i, (name, th) in enumerate(thumbs):
            x, y = i % cols * 512, i // cols * 540
            sheet.paste(th, (x, y + 28)); dr.text((x + 6, y + 6), name, fill=(255, 255, 255))
        sheet.save(out / "flagged.jpg", quality=85)
    return {"blocks": len(rows), "flagged": [r["block"] for r in rows if r["flagged"] >= job.get("min_flag", 6)],
            "ponds": [r["block"] for r in rows if r["ponds"] >= job.get("min_ponds", 60)]}


def run_transit_heights(job, out, log):
    """Bus route heights from the map's own height renders instead of a coarse surface DEM. For each
    route point and each of the four views: project it with a guessed height, read the render's heights
    in a ~3 m window there, take the low quarter, and repeat until it settles. A road hidden behind a
    building or under trees in one view shows in another, so the lowest view wins; a 5-point running
    median along the route then removes what is left. Writes transit.json to runs/<name>/.
    {"type":"transit_heights","name":"transit-h2","angles":[0,1,2,3]}"""
    import numpy as np
    from PIL import Image
    data = json.loads((ROOT / "viewer/transit.json").read_text())
    grid = json.loads((ROOT / "data/grid.json").read_text())["angles"]
    B, R, Q = geo.BLOCK, job.get("window", 6), job.get("q", 25)
    pts = [p for sh in data["shapes"] for p in sh]
    lat = np.array([p[0] for p in pts]); lon = np.array([p[1] for p in pts]); hd = np.array([p[2] for p in pts])
    e, n, u_dem = geo.lla_to_enu(lat, lon, hd)
    per = []
    for a in job.get("angles", [0, 1, 2, 3]):
        have = {tuple(b) for b in grid[a]["blocks"]}
        cache = {}

        def heights(bx, by):
            if (bx, by) not in cache:
                if len(cache) > 6:
                    cache.pop(next(iter(cache)))
                try:
                    im = np.asarray(Image.open(io.BytesIO(r2.get_bytes(f"renders/a{a}/{bx}_{by}.h.png"))).convert("RGBA"))
                    v = ((im[..., 0].astype(np.int64) << 16) | (im[..., 1].astype(np.int64) << 8) | im[..., 2]).astype(np.float32)
                    hm = (v - 20000) / 100.0
                    hm[im[..., 3] == 0] = np.nan
                    cache[(bx, by)] = hm
                except Exception:  # noqa: BLE001
                    cache[(bx, by)] = None
            return cache[(bx, by)]

        u = np.array(u_dem, float)
        found = np.zeros(len(pts), bool)
        for it in range(4):
            x, y = geo.enu_to_px(a, e, n, u)
            for i in np.lexsort((np.floor(x / B), np.floor(y / B))):
                bx, by = int(np.floor(x[i] / B) * B), int(np.floor(y[i] / B) * B)
                hm = heights(bx, by) if (bx, by) in have else None
                if hm is None:
                    continue
                px, py = int(x[i]) - bx, int(y[i]) - by
                win = hm[max(0, py - R):py + R + 1, max(0, px - R):px + R + 1]
                win = win[np.isfinite(win)]
                if win.size > 20:
                    u[i] = float(np.percentile(win, Q)); found[i] = True
        per.append(np.where(found, u, np.nan))
        log.write(f"a{a}: {int(found.sum())}/{len(pts)} points on the map\n"); log.flush()
    allu = np.vstack(per)
    ok = np.isfinite(allu).any(axis=0)
    best = np.where(ok, np.nanmin(np.where(np.isfinite(allu), allu, np.inf), axis=0), u_dem)
    k, steep = 0, 0
    for sh in data["shapes"]:
        idx = list(range(k, k + len(sh))); k += len(sh)
        sm = [float(np.median([best[j] for j in idx[max(0, t - 2):t + 3]])) for t in range(len(idx))]
        for t, p in enumerate(sh):
            if ok[idx[t]]:
                p[2] = round(p[2] + (sm[t] - u_dem[idx[t]]), 1)
        for p0, p1 in zip(sh, sh[1:]):
            dd = p1[3] - p0[3]
            steep += dd > 0 and abs(p1[2] - p0[2]) > 3 and abs(p1[2] - p0[2]) / dd > 0.15
    (out / "transit.json").write_text(json.dumps(data, separators=(",", ":")))
    d = np.abs(best - u_dem)[ok]
    return {"points": len(pts), "on_map": int(ok.sum()), "steep_segments": int(steep),
            "dem_diff_median_m": round(float(np.median(d)), 1), "dem_diff_p90_m": round(float(np.percentile(d, 90)), 1)}


def run_tiles(job, out, log):
    """Drawn blocks -> WebP tile pyramid on R2 under <kind>/a<angle>/, then mark the angle ready in manifest.json.
    {"type":"tiles","name":"tiles-a0","run":"map","angle":0,"kind":"map-v1"}"""
    import shutil
    from PIL import Image
    import tiles
    if job.get("area"):
        return run_tiles_x2(job, out, log)
    a, kind, run = job["angle"], job["kind"], job.get("run", "map")
    pre = job.get("prefix", "")              # e.g. "preview/": a separate site root for trying things out
    piece = job.get("ext")                   # a piece of new ground (pipeline/ext.py): its own layer beside the map
    if piece:
        import ext
        man0 = json.loads(r2.get_bytes("manifest.json"))
        taken = set(man0["angles"]) | {e["kind"] for k in ("x2", "x2_preview") for e in man0.get(k, {}).values()} \
            | {e["kind"] for k in ("ext", "ext_preview") for es in man0.get(k, {}).values() for e in es if e["area"] != piece}
        if pre or kind in taken:
            raise RuntimeError("new ground is cut under its own kind at the bucket root; it is a preview until the job says live")
        blocks = ext.blocks(piece, a)
    else:
        blocks = json.load(open(geo.DATA / "grid.json"))["angles"][a]["blocks"]
    adir = out / "tiles" / kind / f"a{a}"
    shutil.rmtree(out / "tiles", ignore_errors=True)
    t0, missing = set(), []
    for bx, by in blocks:
        try:
            d = Image.open(io.BytesIO(r2.get_bytes(f"drawn/{run}/a{a}/{bx}_{by}.png")))
            r = Image.open(io.BytesIO(r2.get_bytes(f"renders/a{a}/{bx}_{by}.png")))
        except Exception as e:  # noqa: BLE001
            if "NoSuchKey" not in str(e) and "404" not in str(e):
                raise
            missing.append(f"{bx}_{by}"); continue
        t0 |= tiles.cut_block(tiles.with_render_alpha(d, r), bx, by, adir, job.get("quality", 84))
    if missing and not job.get("allow_missing"):
        raise RuntimeError(f"{len(missing)} drawn blocks missing for a{a}, e.g. {missing[:5]}")
    log.write(f"a{a}: {len(t0)} native tiles, {len(missing)} blocks missing\n"); log.flush()
    tiles.pyramid(adir, t0, job.get("min_zoom", -7), job.get("quality", 84))
    n = r2.put_dir(out / "tiles" / kind / f"a{a}", f"{pre}{kind}/a{a}", cache="public, max-age=31536000, immutable")
    shutil.rmtree(out / "tiles")
    try:
        tiles.set_cors()
    except Exception as e:  # noqa: BLE001  (the R2 token may not manage the bucket; the site ships the manifest)
        log.write(f"CORS not set: {e}\n")
    if piece:
        # The viewer lays these tiles over the map's own: "ext" for everyone, "ext_preview" only for a link
        # that asks (?ext). Tiles are cached for a year, so a redraw of a piece takes a new kind.
        B = geo.BLOCK
        entry = {"kind": kind, "area": piece, "bounds": [min(b[0] for b in blocks), min(b[1] for b in blocks),
                                                         max(b[0] for b in blocks) + B, max(b[1] for b in blocks) + B]}
        man = json.loads(r2.get_bytes("manifest.json"))
        key = "ext" if job.get("live") else "ext_preview"
        for k in ("ext", "ext_preview") if job.get("live") else ("ext_preview",):
            if str(a) in man.get(k, {}):
                man[k][str(a)] = [e for e in man[k][str(a)] if e["area"] != piece]
        man.setdefault(key, {}).setdefault(str(a), []).append(entry)
        r2.put_bytes("manifest.json", json.dumps(man).encode(), "application/json", cache="no-cache")
        return {"angle": a, "kind": kind, "ext": piece, "files": n, "native_tiles": len(t0), "missing": len(missing), "manifest": man}
    try:
        man = json.loads(r2.get_bytes(f"{pre}manifest.json"))
    except Exception:  # noqa: BLE001
        man = {"minZoom": job.get("min_zoom", -7), "maxZoom": 0, "angles": [None] * 4}
    if man["angles"][a] != kind:                 # a new drawing of this view: double detail cut from the old one no longer fits
        for k in ("x2", "x2_preview"):
            man.get(k, {}).pop(str(a), None)
    man["angles"][a] = kind
    r2.put_bytes(f"{pre}manifest.json", json.dumps(man).encode(), "application/json", cache="no-cache")
    return {"angle": a, "kind": kind, "files": n, "native_tiles": len(t0), "missing": len(missing), "manifest": man}


def run_tiles_x2(job, out, log):
    """Double-detail blocks of one area -> zoom level 1 tiles under <kind>/a<angle>/1/, and the area's bounds
    (in ordinary map pixels) in manifest.json: under "x2_preview" until the job says "live": true, then "x2".
    The viewer shows "x2" to everyone and "x2_preview" only to links that ask for it. Lower zooms are untouched.
    Tiles are cached for a year, so give every redraw its own kind (the run's name): a preview then never shows
    stale tiles, and making it live ("live": true, same kind) re-uploads identical files.
    {"type":"tiles","name":"tiles-x2-downtown-a0","area":"downtown","run":"x2-downtown-1","angle":0,"kind":"x2-downtown-1"}"""
    import shutil
    from PIL import Image
    import tiles, x2
    a, kind, run, area = job["angle"], job["kind"], job["run"], job["area"]
    if job.get("prefix"):
        raise RuntimeError("double-detail tiles have no separate preview root: they are a preview until the job says live")
    blocks = json.load(open(geo.DATA / "grid_x2.json"))["areas"][area][str(a)]
    tdir = out / "tiles_x2"
    shutil.rmtree(tdir, ignore_errors=True)      # nothing left over from a run that stopped half way
    t1, missing = set(), []
    for bx, by in blocks:
        try:
            d = Image.open(io.BytesIO(r2.get_bytes(f"{x2.PREFIX}drawn/{run}/a{a}/{bx}_{by}.png")))
            r = Image.open(io.BytesIO(r2.get_bytes(f"{x2.PREFIX}renders/a{a}/{bx}_{by}.png")))
        except Exception as e:  # noqa: BLE001
            if "NoSuchKey" not in str(e) and "404" not in str(e):
                raise
            missing.append(f"{bx}_{by}"); continue
        t1 |= tiles.cut_block(tiles.with_render_alpha(d, r), bx, by, tdir, job.get("quality", 84))
    if missing and not job.get("allow_missing"):
        raise RuntimeError(f"{len(missing)} double-detail blocks missing for a{a}, e.g. {missing[:5]}")
    if not t1:
        raise RuntimeError("no double-detail tiles to publish")
    # cut_block writes its tiles as level 0 of the pixel grid it is given; the double-detail grid is the map's level 1
    n = r2.put_dir(tdir / "0", f"{kind}/a{a}/{x2.ZOOM}", cache="public, max-age=31536000, immutable")
    shutil.rmtree(tdir)
    T = tiles.T
    xs, ys = [t[0] for t in t1], [t[1] for t in t1]
    s = x2.SCALE
    bounds = [min(xs) * T // s, min(ys) * T // s, (max(xs) + 1) * T // s, (max(ys) + 1) * T // s]
    man = json.loads(r2.get_bytes("manifest.json"))
    key = "x2" if job.get("live") else "x2_preview"
    man.setdefault(key, {})[str(a)] = {"kind": kind, "zoom": x2.ZOOM, "bounds": bounds, "area": area}
    if job.get("live"):
        man.get("x2_preview", {}).pop(str(a), None)
    r2.put_bytes("manifest.json", json.dumps(man).encode(), "application/json", cache="no-cache")
    return {"angle": a, "kind": kind, "files": n, "tiles": len(t1), "missing": len(missing), "manifest": man}


def run_probe(job, out, log):
    import requests
    res = {}
    # OpenAI: which image models this key can use (no image is generated, no cost)
    r = requests.get("https://api.openai.com/v1/models", headers={"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"}, timeout=30)
    res["openai_status"] = r.status_code
    if r.ok:
        res["openai_image_models"] = sorted(m["id"] for m in r.json()["data"] if "image" in m["id"] or "dall" in m["id"])
    else:
        res["openai_error"] = r.text[:300]
    # Vast.ai: balance and current H100 offers (read only)
    vh = {"Authorization": f"Bearer {os.environ['VAST_API_KEY']}"}
    u = requests.get("https://console.vast.ai/api/v0/users/current/", headers=vh, timeout=30)
    res["vast_status"] = u.status_code
    if u.ok:
        res["vast_credit"] = u.json().get("credit")
    q = {"gpu_name": {"in": ["H100 SXM", "H100 PCIE", "H100 NVL"]}, "rentable": {"eq": True}, "verified": {"eq": True},
         "num_gpus": {"eq": 1}, "reliability2": {"gte": 0.98}, "disk_space": {"gte": 150}, "inet_down": {"gte": 500},
         "order": [["dph_total", "asc"]], "type": "on-demand", "limit": 15}
    o = requests.post("https://console.vast.ai/api/v0/bundles/", headers=vh, json=q, timeout=30)
    if o.ok:
        res["vast_h100_offers"] = [{k: x.get(k) for k in ("id", "gpu_name", "dph_total", "reliability2", "inet_down", "geolocation", "cuda_max_good", "disk_space")} for x in o.json().get("offers", [])]
    else:
        res["vast_offers_error"] = o.text[:300]
    try:   # the exact list a training job would pick from
        import vast
        res["train_offers"] = [{k: x.get(k) for k in ("id", "gpu_name", "dph_total", "dlperf", "reliability2", "inet_down", "geolocation", "cuda_max_good")}
                               for x in vast.offers()]
    except Exception as e:  # noqa: BLE001
        res["train_offers_error"] = str(e)[:300]
    # Cesium: does the token reach the Google tiles asset?
    c = requests.get("https://api.cesium.com/v1/assets/2275207/endpoint", params={"access_token": os.environ["CESIUM_ION_TOKEN"]}, timeout=30)
    res["cesium_status"] = c.status_code
    res["cesium_type"] = c.json().get("externalType") if c.ok else c.text[:200]
    log.write(json.dumps(res, indent=1))
    return res


def cut_frames(a, frames, outdir, size, log):
    """Write <x>_<y>.png and .h.png for each frame by cropping the render blocks in R2.
    A frame can straddle up to four blocks; a block that does not exist stays transparent."""
    from collections import OrderedDict
    from PIL import Image
    import io
    B = geo.BLOCK
    outdir.mkdir(parents=True, exist_ok=True)
    cache = OrderedDict()

    def block(bx, by):
        k = (bx, by)
        if k in cache:
            cache.move_to_end(k); return cache[k]
        ims = None
        for i in range(4):
            try:
                c = Image.open(io.BytesIO(r2.get_bytes(f"renders/a{a}/{bx}_{by}.png"))); c.load()
                h = Image.open(io.BytesIO(r2.get_bytes(f"renders/a{a}/{bx}_{by}.h.png"))); h.load()
                ims = (c.convert("RGBA"), h.convert("RGBA")); break
            except Exception as e:  # noqa: BLE001
                if "NoSuchKey" in str(e) or "404" in str(e):
                    break
                log.write(f"block {bx},{by} download failed: {e}\n"); time.sleep(5 * (i + 1))
        cache[k] = ims
        if len(cache) > 8:
            cache.popitem(last=False)
        return ims

    n = 0
    for x, y in sorted(frames, key=lambda f: (f[1] // B, f[0] // B, f[1], f[0])):
        col = Image.new("RGBA", (size, size)); hgt = Image.new("RGBA", (size, size))
        for by in range((y // B) * B, y + size, B):
            for bx in range((x // B) * B, x + size, B):
                ims = block(bx, by)
                if ims is None:
                    continue
                box = (max(x, bx) - bx, max(y, by) - by, min(x + size, bx + B) - bx, min(y + size, by + B) - by)
                at = (max(x, bx) - x, max(y, by) - y)
                col.paste(ims[0].crop(box), at); hgt.paste(ims[1].crop(box), at)
        col.save(outdir / f"{x}_{y}.png"); hgt.save(outdir / f"{x}_{y}.h.png")
        n += 1
    return n


def run_teacher_set(job, out, log):
    """Render sampled frames for one angle and redraw each with the chosen teacher, up to
    `tries` attempts, until a drawing passes every check. Passing pairs go to R2 train/<set>/."""
    from concurrent.futures import ThreadPoolExecutor
    from PIL import Image
    import io, threading
    import numpy as np
    import sample, teacher
    a, size = job["angle"], 1024
    fr = sample.frames(a, job["frames"], seed=job.get("seed", 1))
    (out / "frames.json").write_text(json.dumps(fr))
    if job.get("from_blocks", True):
        # the whole map is already rendered: cut the frames out of the 4096 px blocks in R2
        n_cut = cut_frames(a, fr, out / "renders", size, log)
        log.write(f"cut {n_cut} of {len(fr)} frames from render blocks\n"); log.flush()
    else:
        p = subprocess.run(["node", "pipeline/render/render.mjs", "--angle", str(a), "--frames", str(out / "frames.json"),
                            "--out", str(out / "renders"), "--size", str(size)], cwd=ROOT, capture_output=True, text=True, timeout=3 * 3600)
        log.write(p.stdout + p.stderr); log.flush()
    empties = empty_shares(out / "renders")
    lock = threading.Lock()
    calls = {"n": 0}
    max_calls = job["max_calls"]
    water_heavy = {"n": 0}
    items = []
    for i, (x, y) in enumerate(fr):
        name = f"{x}_{y}"
        if empties.get(name) is None or empties[name] > 0.02:
            items.append({"id": name, "skip": "render incomplete or has holes"}); continue
        # where is this frame on the ground? (centre pixel at lake level is close enough for the curvature term)
        cx, cy = x + size / 2, y + size / 2
        import math
        el = math.radians(geo.ELEV_DEG); h = math.radians(geo.HEADINGS[a])
        r_ = cx * geo.PIXEL_M; f_ = -cy * geo.PIXEL_M / math.sin(el)
        e = r_ * math.cos(h) + f_ * math.sin(h); n = -r_ * math.sin(h) + f_ * math.cos(h)
        level = teacher.lake_level(e, n)
        hm = teacher.heights(str(out / "renders" / f"{name}.h.png"))
        wm = teacher.water_mask(hm, level)
        ws = float(wm.mean()) if wm is not None else 0.0
        if ws > 0.85:
            if water_heavy["n"] >= max(2, job["frames"] // 15):
                items.append({"id": name, "skip": "open water (enough already)"}); continue
            water_heavy["n"] += 1
        items.append({"id": name, "level": level, "water": round(ws, 3), "split": "val" if i % 20 == 19 else "train"})
    (out / "pairs").mkdir(exist_ok=True)
    name = job["name"]
    stop_at = JOB_START + job.get("stop_minutes", 315) * 60     # well inside the 355-minute GitHub timeout
    state = {"inflight": 0, "stop": None}                        # stop: reason every remaining item is skipped
    manifest = {"angle": a, "model": job["model"], "look": job["look"], "calls": 0, "items": items, "partial": True}

    def save_manifest():
        # items are only ever replaced whole, under the lock, so this snapshot is consistent;
        # the training box reads only ok items, so a partial manifest is always usable
        with lock:
            manifest["calls"] = calls["n"]
            body = json.dumps(manifest, indent=1)
        (out / "manifest.json").write_text(body)
        for i in range(3):
            try:
                r2.put_bytes(f"runs/{name}/manifest.json", body.encode(), "application/json"); return
            except Exception as e:  # noqa: BLE001
                log.write(f"manifest upload failed: {e}\n"); log.flush(); time.sleep(5 * (i + 1))

    def keep(path, data):
        path.write_bytes(data)
        for i in range(4):
            try:
                r2.put_bytes(f"runs/{name}/pairs/{path.name}", data, "image/png"); return True
            except Exception as e:  # noqa: BLE001
                log.write(f"upload {path.name} failed: {e}\n"); log.flush(); time.sleep(5 * (i + 1))
        return False

    def take_call():
        """Reserve one billed call, or return why not. Waits while in-flight calls may still be refused."""
        while True:
            with lock:
                if state["stop"]:
                    return state["stop"]
                if time.time() > stop_at:
                    return "out of time"
                if calls["n"] < max_calls:
                    calls["n"] += 1; state["inflight"] += 1
                    return None
                if state["inflight"] == 0:
                    return "call cap reached"
            time.sleep(2)

    def draw(it):
        if "skip" in it:
            return it
        it = dict(it, attempts=[])
        rgba = Image.open(out / "renders" / f"{it['id']}.png")
        rgb = Image.new("RGB", rgba.size, (0, 0, 0)); rgb.paste(rgba, mask=rgba.getchannel("A"))
        buf = io.BytesIO(); rgb.save(buf, "PNG")
        hm = teacher.heights(str(out / "renders" / f"{it['id']}.h.png"))
        billed, refused = 0, 0
        while billed < job.get("tries", 3) and refused < 6:
            why = take_call()
            if why:
                it["skip"] = why; return it
            try:
                img, _ = teacher.call_openai(job["model"], buf.getvalue(), teacher.STYLES[job["look"]], deadline=stop_at)
            except teacher.NotBilled as e:
                with lock:
                    calls["n"] -= 1; state["inflight"] -= 1     # refused before any work: costs nothing
                    if isinstance(e, teacher.OutOfQuota):
                        state["stop"] = "OpenAI credit ran out"
                it["attempts"].append({"error": str(e)[:200], "billed": False}); refused += 1; continue
            except Exception as e:  # noqa: BLE001
                with lock:
                    state["inflight"] -= 1
                it["attempts"].append({"error": str(e)[:200]}); billed += 1; continue
            with lock:
                state["inflight"] -= 1
            billed += 1
            try:
                chk = teacher.check(rgb, Image.open(io.BytesIO(img)), hm, it["level"])
            except Exception as e:  # noqa: BLE001  (unreadable image)
                it["attempts"].append({"error": f"check: {e}"[:200]}); continue
            it["attempts"].append(chk)
            if chk["pass"]:
                b = io.BytesIO(); rgb.save(b, "PNG")
                if keep(out / "pairs" / f"{it['id']}.render.png", b.getvalue()) and keep(out / "pairs" / f"{it['id']}.target.png", img):
                    it["ok"] = True
                else:
                    it["skip"] = "upload failed"
                return it
            (out / "pairs" / f"{it['id']}.reject{billed - 1}.png").write_bytes(img)
        if refused >= 6:
            it["skip"] = "refused by OpenAI"
        return it

    def one(idx):
        try:
            res = draw(items[idx])
        except Exception as e:  # noqa: BLE001
            res = dict(items[idx], skip=f"error: {e}"[:200])
        with lock:
            items[idx] = res
        if res.get("ok"):
            save_manifest()

    with ThreadPoolExecutor(job.get("threads", 2)) as ex:
        list(ex.map(one, range(len(items))))
    manifest["partial"] = False
    save_manifest()
    ok = [i for i in items if i.get("ok")]
    return {"frames": len(fr), "pairs": len(ok), "val": sum(1 for i in ok if i["split"] == "val"),
            "calls": calls["n"], "calls_per_pair": round(calls["n"] / max(1, len(ok)), 2),
            "errors": sum(1 for i in items for t in i.get("attempts", []) if "error" in t),
            "skipped": {k: sum(1 for i in items if i.get("skip") == k) for k in {i.get("skip") for i in items if i.get("skip")}}}


def run_render_blocks(job, out, log):
    """Render every 4096 px block in this shard (16 frames each), assemble the colour and height
    blocks and upload them to R2 renders/a<angle>/. Blocks already in R2 are skipped."""
    import numpy as np
    from PIL import Image
    a, shard, nsh = job["angle"], job.get("shard", 0), job.get("shards", 1)
    # {"area": "downtown"} renders that area's double-detail blocks instead (x2.py): same job, half the
    # pixel size, everything under x2/ in R2
    pre, extra, grid = "", [], None
    if job.get("area"):
        import x2
        pre, extra, grid = x2.PREFIX, ["--pixelM", str(x2.PIXEL_M)], x2.blocks(job["area"], a)
    if job.get("ext"):
        # {"ext": "shelburne"}: the blocks an extension adds to the map (ext.py), normal detail, same place in R2
        import ext
        grid = ext.blocks(job["ext"], a)
    grid = grid if grid is not None else json.loads((ROOT / "data/grid.json").read_text())["angles"][a]["blocks"]
    force = {tuple(b) for b in job.get("force", [])}
    blocks = [b for b in grid if tuple(b) in force] if force else grid[shard::nsh]
    blocks = blocks[shard::nsh] if force else blocks
    B, F = geo.BLOCK, geo.FRAME
    done, failed = 0, []
    for bx, by in blocks:
        key = f"{pre}renders/a{a}/{bx}_{by}.png"
        if (bx, by) not in force:
            try:
                r2.client().head_object(Bucket=r2.BUCKET, Key=key); done += 1; continue
            except Exception:  # noqa: BLE001
                pass
        fr = [[bx + i * F, by + j * F] for j in range(B // F) for i in range(B // F)]
        d = out / f"b{bx}_{by}"; d.mkdir(parents=True, exist_ok=True)
        (d / "frames.json").write_text(json.dumps(fr))
        # Cesium ion answers 429 when many runners open sessions at once; render.mjs keeps finished
        # frames, so a retry after a pause only redraws what is missing.
        slow = 0
        for attempt in range(4):
            if attempt:
                time.sleep(60 * attempt + random.uniform(0, 30))
            try:
                p = subprocess.run(["node", "pipeline/render/render.mjs", "--angle", str(a), "--frames", str(d / "frames.json"),
                                    "--out", str(d), "--size", str(F)] + extra, cwd=ROOT, capture_output=True, text=True, timeout=1800)
            except subprocess.TimeoutExpired as e:
                # one stuck block must not take the blocks after it down: note it, try once more, then move on
                slow += 1
                said = e.stderr if isinstance(e.stderr, str) else (e.stderr or b"").decode("utf-8", "replace")
                log.write(f"block {bx},{by} try {attempt + 1}: took too long (30 minutes), stopped\n" + said[-3000:] + "\n"); log.flush()
                try:  # the job may be cut off before its end: keep what the renderer said where it can be read
                    r2.put_bytes(f"runs/{job['name']}/log.txt", Path(log.name).read_bytes(), "text/plain")
                except Exception:  # noqa: BLE001
                    pass
                if slow == 2:
                    break
                continue
            log.write(f"block {bx},{by} try {attempt + 1}:\n" + p.stdout[-2000:] + p.stderr[-2000:]); log.flush()
            if all((d / f"{x}_{y}.png").exists() for x, y in fr):
                break
        if any(not (d / f"{x}_{y}.png").exists() for x, y in fr):
            failed.append([bx, by]); continue
        rgb = Image.new("RGBA", (B, B)); hgt = Image.new("RGBA", (B, B))
        for x, y in fr:
            rgb.paste(Image.open(d / f"{x}_{y}.png"), (x - bx, y - by))
            hgt.paste(Image.open(d / f"{x}_{y}.h.png"), (x - bx, y - by))
        rgb.save(d / "block.png", optimize=False); hgt.save(d / "block.h.png")
        r2.client().upload_file(str(d / "block.png"), r2.BUCKET, key, ExtraArgs={"ContentType": "image/png"})
        r2.client().upload_file(str(d / "block.h.png"), r2.BUCKET, f"{pre}renders/a{a}/{bx}_{by}.h.png", ExtraArgs={"ContentType": "image/png"})
        subprocess.run(["rm", "-rf", str(d)])
        done += 1
    if failed:
        raise RuntimeError(f"{len(failed)} blocks had frames that never fully loaded: {failed}")
    return {"blocks": len(blocks), "done": done}


from caption import CAPTION  # noqa: E402
AITK_COMMIT = "beb9482"


def train_yaml(name, steps, rank, val_ids):
    if not val_ids:
        raise RuntimeError("no validation frames: ai-toolkit needs at least one sample image")
    samples = "\n".join(f'          - prompt: "{CAPTION}"\n            ctrl_img: "/root/data/val/{v}.png"' for v in val_ids)
    return f"""job: extension
config:
  name: "{name}"
  process:
    - type: diffusion_trainer
      training_folder: /root/output
      device: cuda:0
      network: {{type: lora, linear: {rank}, linear_alpha: {rank}}}
      save: {{dtype: bf16, save_every: 500, max_step_saves_to_keep: 12}}
      datasets:
        - folder_path: /root/data/target
          control_path: /root/data/control
          caption_ext: txt
          caption_dropout_rate: 0.0
          resolution: [1024]
      train:
        batch_size: 1
        steps: {steps}
        gradient_accumulation: 1
        train_unet: true
        train_text_encoder: false
        gradient_checkpointing: true
        noise_scheduler: flowmatch
        timestep_type: shift
        optimizer: adamw8bit
        lr: 1e-4
        dtype: bf16
        cache_text_embeddings: true
      model:
        arch: qwen_image_2
        name_or_path: Comfy-Org/Qwen-Image-2.1/diffusion_models/qwen_image_2.1_turbo_int8_convrot.safetensors
        quantize: true
        qtype: convrot8
        quantize_te: true
        qtype_te: convrot8
        assistant_lora_path: ostris/qwen_image_2_turbo_training_adapter/qwen_image_2_turbo_training_adapter_v1.safetensors
        model_kwargs: {{turbo: true}}
      sample:
        sampler: flowmatch
        sample_every: 500
        width: 1024
        height: 1024
        samples:
{samples}
        seed: 7
        walk_seed: false
        guidance_scale: 1.0
        sample_steps: 8
meta: {{name: "{name}", version: "1"}}
"""


# how long a machine may sit in each state before we give up on it (minutes)
STALL = {"starting": 25, "booted": 15, "downloading data": 30, "training": None}
DRAW_STALL = {"starting": 25, "booted": 15, "loading model": 45, "drawing": 45}   # a block is ~5 min on a fast GPU


def rent_and_run(job, log, name, script, env_extra, stall, max_hours):
    """Rent a GPU, run pipeline/remote/<script> on it, follow its box.json, always delete it.
    Returns (final box state, estimated $ spent)."""
    import secrets
    import vast
    credit = vast.credit()
    cutoff = JOB_START + 330 * 60          # stay well inside the 355-minute GitHub timeout
    log.write(f"vast credit ${credit}\n"); log.flush()
    sha = os.environ.get("GITHUB_SHA", "main")

    def say(msg):
        log.write(msg + "\n"); log.flush(); print(msg, flush=True)

    tried, spent, result = [], 0.0, None
    for attempt in range(job.get("max_machines", 2)):
        offs = [o for o in vast.offers(job.get("max_dph", 3.2)) if o["id"] not in tried]
        if not offs:
            raise RuntimeError("no GPU offers under the price cap")
        o = offs[0]; tried.append(o["id"])
        deadline = int(min(time.time() + max_hours * 3600, cutoff))
        if credit - spent < o["dph_total"] * (deadline - time.time()) / 3600:
            raise RuntimeError(f"not enough Vast credit for this run at ${o['dph_total']:.2f}/h")
        token = secrets.token_hex(6)
        label = f"iso-{name}-dl{deadline}"
        onstart = ("rm -rf /root/iso && cd /root && git clone -q https://github.com/morganholland/isometric-burlington iso && "
                   f"cd iso && git checkout -q {sha} && cp pipeline/remote/sync.py /root/sync.py && "
                   'echo "$CAPTION_B64" | base64 -d > /root/caption.txt && '
                   '{ [ -z "${TRAIN_YAML_B64:-}" ] || echo "$TRAIN_YAML_B64" | base64 -d > /root/train.yaml; } && '
                   f"nohup bash pipeline/remote/{script} > /root/onstart.log 2>&1 &")
        env = {"RUN": name, "ATTEMPT": token, "AITK_OUTPUT": "/root/output",
               "CAPTION_B64": base64.b64encode(CAPTION.encode()).decode(),
               "R2_ENDPOINT": os.environ["R2_ENDPOINT"], "R2_ACCESS_KEY_ID": os.environ["R2_ACCESS_KEY_ID"],
               "R2_SECRET_ACCESS_KEY": os.environ["R2_SECRET_ACCESS_KEY"], **env_extra}
        t0 = time.time()
        iid = None
        state, since, reached_running, detail = "starting", time.time(), False, ""
        try:
            try:
                iid = vast.create(o["id"], label, onstart, env)
            except Exception as e:  # noqa: BLE001  the machine may exist even though the call failed
                say(f"create failed ({e}); cleaning up anything labelled {label}")
                time.sleep(30)
                vast.destroy_labelled(label=label)
                continue
            ACTIVE_LABELS.add(label)
            say(f"machine {iid} on offer {o['id']} ({o['gpu_name']}, ${o['dph_total']:.2f}/h, {o.get('geolocation')}), attempt {token}")
            while time.time() < deadline:
                time.sleep(60)
                try:
                    box = json.loads(r2.get_bytes(f"runs/{name}/box.json"))
                except Exception:  # noqa: BLE001
                    box = {}
                if not reached_running:
                    try:
                        inst = vast.instance(iid) or {}
                        reached_running = inst.get("actual_status") == "running"
                    except Exception:  # noqa: BLE001
                        pass
                if box.get("attempt") == token and (box.get("state"), box.get("detail", "")) != (state, detail):
                    if box.get("state") != state:
                        since = time.time()
                    elif stall.get(state) and box.get("detail", "") != detail:
                        since = time.time()              # progress inside a state (a new block drawn) resets its clock
                    state, detail = box.get("state"), box.get("detail", "")
                    say(f"{int((time.time()-t0)/60)} min: {state} {detail}")
                    try:
                        r2.put_json(f"runs/{name}/status.json", {"name": name, "type": job["type"], "state": "running", "box": state,
                                                                 "detail": detail, "machine": iid, "dph": o["dph_total"],
                                                                 "minutes": round((time.time()-t0)/60, 1)})
                    except Exception as e:  # noqa: BLE001
                        say(f"status write failed: {e}")
                if state in ("done", "failed", "refused"):
                    break
                limit = stall.get(state, 30)
                if limit and time.time() - since > limit * 60:
                    say(f"stalled in '{state}' for {limit} min"); state = f"stalled:{state}"; break
            else:
                state = f"deadline:{state}"
        finally:
            if iid is not None:
                ok = vast.destroy(iid)
                if not ok:
                    ok = vast.destroy_labelled(label=label) > 0
                hours = (time.time() - t0) / 3600
                spent += hours * o["dph_total"]
                say(f"machine {iid} {'deleted' if ok else 'NOT CONFIRMED DELETED (reaper will retry)'} after {hours*60:.0f} min, ~${hours*o['dph_total']:.2f}")
                if ok:
                    ACTIVE_LABELS.discard(label)
        # a machine that never ran is a host problem: try another. Anything else would fail again: stop.
        if state in ("refused",) or (state == "stalled:starting" and not reached_running):
            continue
        result = state
        break
    return result, spent


def run_train(job, out, log):
    """Rent one GPU on Vast.ai, train the LoRA there, always delete the machine."""
    name = job["name"]
    man = [json.loads(r2.get_bytes(f"{p}/manifest.json")) for p in job["pairs"]]
    val = [f"a{m['angle']}_{it['id']}" for m in man for it in m["items"] if it.get("ok") and it["split"] == "val"]
    val_ids = val[::max(1, len(val) // 4)][:4]
    yaml = train_yaml(name, job.get("steps", 3000), job.get("rank", 32), val_ids)
    (out / "train.yaml").write_text(yaml)
    env = {"PAIRS": ",".join(job["pairs"]), "TRAIN_YAML_B64": base64.b64encode(yaml.encode()).decode()}
    result, spent = rent_and_run(job, log, name, "train.sh", env, STALL, job.get("max_hours", 3.5))
    if result != "done":
        raise RuntimeError(f"training ended: {result}; Vast spend ~${spent:.2f}")
    return {"state": result, "vast_spent_estimate": round(spent, 2), "val": val_ids}


def run_draw(job, out, log):
    """Rent one GPU, draw blocks with the trained LoRA (joint-sampled, resumable), always delete it.
    {"type": "draw", "name": "draw-a0", "lora": "runs/train-lora3/out/train-lora3/train-lora3_000002500.safetensors",
     "angles": [0], "blocks": "", "limit": 0, "max_hours": 5}"""
    name = job["name"]
    if not 16 <= job.get("stride", 48) <= 56:
        raise ValueError("stride must be 16..56 latent cells so windows overlap (window is 64)")
    env = {"LORA_KEY": job["lora"], "ANGLES": ",".join(str(a) for a in job["angles"]),
           "BLOCKS": job.get("blocks", ""), "LIMIT": str(job.get("limit", 0)), "REDO": "1" if job.get("redo") else "0",
           "DRAW_RUN": job.get("draw_run", name), "STRIDE": str(job.get("stride", 48))}
    result, spent = rent_and_run(job, log, name, "draw.sh", env, DRAW_STALL, job.get("max_hours", 5))
    if result != "done":
        raise RuntimeError(f"drawing ended: {result}; Vast spend ~${spent:.2f}")
    return {"state": result, "vast_spent_estimate": round(spent, 2)}


def run_hires_trial(job, out, log):
    import hires_trial
    return hires_trial.run_hires_trial(job, out, log, job_start=JOB_START)


def main(path):
    job = json.loads(Path(path).read_text())
    name = job["name"]
    out = ROOT / "runs" / name
    out.mkdir(parents=True, exist_ok=True)
    status = {"name": name, "type": job["type"], "started": time.time(), "state": "running",
              "commit": os.environ.get("GITHUB_SHA"), "run": os.environ.get("GITHUB_RUN_ID")}
    r2.put_json(f"runs/{name}/status.json", status)
    log = open(out / "log.txt", "w")
    try:
        result = {"render": run_render, "probe": run_probe, "teacher_test": run_teacher_test, "teacher_set": run_teacher_set, "train": run_train, "render_blocks": run_render_blocks, "ls": run_ls, "draw": run_draw, "tiles": run_tiles, "scan_renders": run_scan_renders, "scan_lake": run_scan_lake, "transit_heights": run_transit_heights, "hires_trial": run_hires_trial}[job["type"]](job, out, log)
        status.update(state="done", result=result)
    except Exception:
        status.update(state="failed", error=traceback.format_exc()[-3000:])
    finally:
        log.close()
        status["finished"] = time.time()
        status["minutes"] = round((status["finished"] - status["started"]) / 60, 1)
        if job["type"] == "render_blocks":
            n = 0; r2.put_bytes(f"runs/{name}/log.txt", (out / "log.txt").read_bytes(), "text/plain")
        else:
            n = r2.put_dir(out, f"runs/{name}")
        status["files"] = n
        r2.put_json(f"runs/{name}/status.json", status)
        print(json.dumps({k: v for k, v in status.items() if k != "error"}), status.get("error", ""))
    if status["state"] != "done":
        sys.exit(1)


def _on_term(*_):
    # GitHub cancels or times out a job with SIGINT/SIGTERM: delete our machines before dying
    try:
        import vast
        for lb in list(ACTIVE_LABELS):
            vast.destroy_labelled(label=lb)
    finally:
        sys.exit(143)


if __name__ == "__main__":
    import signal
    signal.signal(signal.SIGTERM, _on_term)
    signal.signal(signal.SIGINT, _on_term)
    main(sys.argv[1])

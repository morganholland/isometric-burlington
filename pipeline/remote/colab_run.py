"""Draw an area's blocks on a Google Colab GPU and save them to the tile bucket: a double-detail area
(--grid x2, the default) or new ground added to the map at normal detail (--grid ext, see ext.py).

Resumable: a block whose latents are already saved is skipped, so a dropped session picks up at the
next block. Blocks are drawn in raster order and pinned to finished neighbours.
Needs R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY in the environment (the notebook fills them
from Colab Secrets; nothing here prints them). Plan: docs/PLAN-downtown-2x.md.

    python3 colab_run.py --area downtown --run x2-downtown-1 [--limit 1] [--max-hours 10]
    python3 colab_run.py --grid ext --area shelburne --run shelburne-a0 --angle 0 --max-hours 10
"""
import argparse, io, json, os, sys, time, traceback
from pathlib import Path

import numpy as np
import torch
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import blockdraw as BD  # noqa: E402
from caption import CAPTION  # noqa: E402

BUCKET = "iso-burlington"
LORA_KEY = "runs/train-lora3/out/train-lora3/train-lora3.safetensors"
DATA = HERE.parent.parent / "data"
GRIDS = {"x2": DATA / "grid_x2.json", "ext": DATA / "grid_ext.json"}


def settings(kind, area, angle):
    """(grid, draw_run, base) for one kind of run. A double-detail area is its own run and has no blocks
    around it. An extension is drawn into the run named in its grid file (the live map's), and the live
    map's blocks are its neighbours: their renders fill its margins and their latents pin its edge."""
    g = json.loads(GRIDS[kind].read_text())
    if area not in g["areas"]:
        raise RuntimeError(f"no area called {area!r} in {GRIDS[kind].name}: {sorted(g['areas'])}")
    draw_run = g.get("runs", {}).get(area)
    if g.get("base") and not draw_run:
        raise RuntimeError(f"{GRIDS[kind].name} has no run named for {area!r}: new ground must be drawn into the live map's run")
    base = {tuple(b) for b in json.loads((DATA / "grid.json").read_text())["angles"][angle]["blocks"]} if g.get("base") else set()
    for n in g.get("after", {}).get(area, []):       # pieces of new ground listed ahead of this one lie around it too
        base |= {tuple(b) for b in g["areas"][n][str(angle)]}
    return g, draw_run, base


def _missing(e):
    """True only when storage answered "no such object". The words of a dropped read can hold "404" too
    (a byte count, an address), and treating that as missing would draw a block unpinned or twice."""
    r = getattr(e, "response", None) or {}
    return r.get("Error", {}).get("Code") in ("NoSuchKey", "404") or r.get("ResponseMetadata", {}).get("HTTPStatusCode") == 404


def outward(blocks, base, size):
    """The order to draw in. With nothing around the area: as listed (raster order). Next to finished blocks:
    the blocks touching them first, then the blocks touching those, so every block is drawn against a
    finished side-neighbour wherever the old map lies. Raster order inside each ring. Blocks that touch
    nothing drawn (a far-away town, docs/PLAN-more-towns.md) start from the one nearest their middle and
    grow outward from it the same way, so only that first block is drawn with no finished neighbour."""
    if not base:
        return list(blocks)
    left, done, out = list(blocks), set(base), []
    while left:
        ring = [b for b in left if any((b[0] + dx, b[1] + dy) in done for dx, dy in ((size, 0), (-size, 0), (0, size), (0, -size)))]
        if not ring:
            cx, cy = sum(b[0] for b in left) / len(left), sum(b[1] for b in left) / len(left)
            ring = [min(left, key=lambda b: ((b[0] - cx) ** 2 + (b[1] - cy) ** 2, b[1], b[0]))]
        out += ring; done |= set(ring)
        left = [b for b in left if b not in done]
    return out


STALE_S = 45 * 60      # a block takes about 25 minutes; progress older than this is a session that died


class R2Store:
    def __init__(self, env=os.environ):
        import boto3
        self.s3 = boto3.client("s3", endpoint_url=env["R2_ENDPOINT"], aws_access_key_id=env["R2_ACCESS_KEY_ID"],
                               aws_secret_access_key=env["R2_SECRET_ACCESS_KEY"], region_name="auto")

    def get(self, key):
        """Bytes of an object, None if it does not exist. Dropped connections are retried."""
        for attempt in range(6):
            try:
                return self.s3.get_object(Bucket=BUCKET, Key=key)["Body"].read()
            except Exception as e:  # noqa: BLE001
                if _missing(e):
                    return None
                if attempt == 5:
                    raise
                print(f"read of {key} failed ({type(e).__name__}); retrying", flush=True)
                time.sleep(2 + 4 * attempt)

    def put(self, key, data, content_type):
        for attempt in range(6):
            try:
                self.s3.put_object(Bucket=BUCKET, Key=key, Body=data, ContentType=content_type); return
            except Exception as e:  # noqa: BLE001
                if attempt == 5:
                    raise
                print(f"write of {key} failed ({type(e).__name__}); retrying", flush=True)
                time.sleep(2 + 4 * attempt)


SECRETS = ("R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")


def scrub(text, env=os.environ):
    """Error text with the storage keys' values (and the endpoint's host) blanked: library errors can quote them."""
    for k in SECRETS:
        v = env.get(k, "").strip()
        for part in {v, v.split("//")[-1].strip("/")}:
            if len(part) >= 4:
                text = text.replace(part, f"<{k}>")
    return text


def gpu_facts():
    if not torch.cuda.is_available():
        return {"gpu": None}
    p = torch.cuda.get_device_properties(0)
    return {"gpu": p.name, "gpu_gb": round(p.total_memory / 2**30, 1)}


def run(store, load_model, area, run_name, angle=0, limit=0, max_hours=10.0, stride=48, stage=None, *, grid,
        draw_run=None, base=frozenset(), redo=(), false_ponds=BD.false_ponds, **draw_kw):
    """Draw every block of the area not yet drawn. `load_model()` is only called when there is work.
    Stops before a block that would take the run's total drawing time (all sessions) past max_hours.
    Returns a summary; progress goes to runs/<run>/progress.json and draw-a<angle>.json after every block.
    `draw_run` is the run the pictures and latents are saved under (default: run_name); `base` is blocks that
    already exist around the area. Hours and progress are always this run's own (run_name).
    `redo` names blocks of the area to draw again in place (a drawing that came out wrong, after its cause is
    fixed): each one's first drawing is copied to redo-backup/ before it is overwritten, a block still waiting
    its turn does not pin the one being drawn, and the work is logged in redo-a<angle>.json so a second session
    carries on. A redo run needs a name of its own. Before a block is drawn again, the ponds its drawings invented
    on dry ground (`false_ponds`, in the first drawing and the latest) are painted as meadow in what the model is
    shown, because the same render would give the same pond."""
    blocks = [tuple(b) for b in grid["areas"][area][str(angle)]]
    prefix, pixel_m = grid["prefix"], grid["pixel_m"]
    draw_run = draw_run or run_name
    base = {tuple(b) for b in base}
    clash = [b for b in blocks if b in base]
    if clash:
        raise RuntimeError(f"{len(clash)} blocks are already part of the map, e.g. {clash[:3]}: they are never redrawn here")
    if base and draw_run == run_name:
        raise RuntimeError("give this run its own name: its hours and progress must not mix with the live map's")
    have = set(blocks) | base
    redo = list(dict.fromkeys(tuple(b) for b in redo))        # a block named twice is drawn once
    lat_key = lambda b: f"{prefix}latents/{draw_run}/a{angle}/{b[0]}_{b[1]}.pt"
    if redo:
        stray = [b for b in redo if b not in set(blocks)]
        if stray:
            raise RuntimeError(f"{stray[:3]} are not blocks of {area!r} in view {angle}: only new ground is drawn again, never the live map")
        if store.get(f"runs/{run_name}/draw-a{angle}.json") is not None:
            raise RuntimeError(f"give this redo its own name: {run_name!r} is the run that first drew the view, and its hours and log must not mix")
        blocks = redo
        # every piece of new ground in this view is drawn by now: the ones listed after this area lie around it too
        have |= {tuple(b) for blks in grid["areas"].values() for b in blks.get(str(angle), [])}
    else:
        blocks = outward(blocks, base, BD.BLOCK)
    last = json.loads(store.get(f"runs/{run_name}/progress.json") or b"{}")
    if last.get("state") in ("drawing", "loading model") and time.time() - last.get("t", 0) < STALE_S:
        raise RuntimeError(f"another session is already drawing {run_name} (it reported {int((time.time() - last['t']) / 60)} minutes ago). "
                           f"Let it finish, or if it has died wait {STALE_S // 60} minutes and run again")
    logkey = f"runs/{run_name}/{'redo' if redo else 'draw'}-a{angle}.json"
    log = json.loads(store.get(logkey) or b"[]")
    if redo:
        finished = lambda b: any(tuple(r["block"]) == b for r in log)      # drawn again by this redo, in any session
        never = [b for b in blocks if store.get(lat_key(b)) is None]
        if never:
            raise RuntimeError(f"{len(never)} blocks were never drawn, e.g. {never[:3]}: draw the view first")
    else:
        finished = lambda b: store.get(lat_key(b)) is not None
    todo = [b for b in blocks if not finished(b)]
    missing = [b for b in todo if store.get(f"{prefix}renders/a{angle}/{b[0]}_{b[1]}.png") is None]
    if missing:
        raise RuntimeError(f"{len(missing)} blocks have no render yet, e.g. {missing[:3]}: run the render job first")
    # a finished neighbour that cannot be read would be drawn against as if the map ended there, silently
    B = BD.BLOCK
    near = sorted({(b[0] + dx * B, b[1] + dy * B) for b in todo for dx in (-1, 0, 1) for dy in (-1, 0, 1)} & base)
    lost = [n for n in near if store.get(f"{prefix}latents/{draw_run}/a{angle}/{n[0]}_{n[1]}.pt") is None
            or store.get(f"{prefix}renders/a{angle}/{n[0]}_{n[1]}.png") is None]
    if lost:
        raise RuntimeError(f"{len(lost)} finished neighbour blocks have no saved drawing data or render, e.g. {lost[:3]}: "
                           f"the new blocks could not be joined to them. If they belong to a piece of new ground listed ahead of {area!r}, "
                           f"draw that piece in view {angle} first")
    res = {"run": run_name, "draw_run": draw_run, "area": area, "angle": angle, "blocks": len(blocks), "drawn_before": len(blocks) - len(todo),
           "drawn_now": 0, "state": "running", "max_hours": max_hours, **gpu_facts()}

    def progress(state, detail=""):
        res["state"] = state
        store.put(f"runs/{run_name}/progress.json", json.dumps({**res, "detail": detail, "t": time.time()}).encode(), "application/json")

    if not todo:
        progress("done", "nothing left to draw")
        return res
    def over():
        spent = sum(r["seconds"] for r in log)
        typical = max([r["seconds"] for r in log], default=0)
        return (spent + typical) / 3600 > max_hours

    model = None
    for b in todo:
        if over():
            progress("paused", f"the next block would pass {max_hours:g} hours of drawing")
            return res
        if not redo and finished(b):
            continue                           # finished since this session listed its work
        if model is None:
            progress("loading model")
            model = load_model()
        progress("drawing", f"block {blocks.index(b) + 1} of {len(blocks)} ({b[0]},{b[1]})")
        waiting, kw = frozenset(), draw_kw
        if redo:
            waiting = frozenset(w for w in todo if w != b and not finished(w))     # still the flawed drawing: no pin from it
            pic = f"{prefix}drawn/{draw_run}/a{angle}/{b[0]}_{b[1]}.png"
            pics = {p for p in (store.get(pic), store.get(f"{prefix}redo-backup/{pic[len(prefix):].split('/', 1)[1]}")) if p is not None}
            fields = None
            try:
                for p in pics:                                                      # the latest drawing and the very first
                    f = false_ponds(store, prefix, angle, b[0], b[1], have, p, pixel_m)
                    fields = f if fields is None else fields | f
            except Exception as e:                      # a drawing it cannot read must not stop a run that is paid for
                print(f"redo {b[0]}_{b[1]}: could not look for invented ponds ({e!r}); drawing it as it is", flush=True)
                fields = None
            if fields is not None:
                kw = {**draw_kw, "fields": fields}
                if fields.any():                                                    # what was repainted, to look at afterwards
                    buf = io.BytesIO(); Image.fromarray(fields.astype(np.uint8) * 255).save(buf, "PNG")
                    store.put(f"{prefix}runs/{run_name}/fields-a{angle}/{b[0]}_{b[1]}.png", buf.getvalue(), "image/png")
            for old, ctype in ((lat_key(b), "application/octet-stream"), (pic, "image/png")):
                aside = f"{prefix}redo-backup/{old[len(prefix):].split('/', 1)[1]}"
                if store.get(aside) is None and store.get(old) is not None:           # the very first drawing stays the backup
                    store.put(aside, store.get(old), ctype)
        r = BD.draw_block(model, store, draw_run, angle, b[0], b[1], have, CAPTION, skip=waiting, prefix=prefix, pixel_m=pixel_m,
                          stride=stride, stage=stage(model) if stage else None, **kw)
        log.append(r); res["drawn_now"] += 1
        print(json.dumps(r), flush=True)
        store.put(logkey, json.dumps(log).encode(), "application/json")
        if limit and res["drawn_now"] >= limit:
            break
    left = len([b for b in blocks if not finished(b)])
    res["hours_total"] = round(sum(r["seconds"] for r in log) / 3600, 2)
    progress("done" if left == 0 else "paused", f"{left} blocks left")
    return res


def _blocks(text):
    try:
        out = [tuple(int(v) for v in t.split("_")) for t in (t.strip() for t in text.split(",")) if t]
    except ValueError:
        out = [()]
    if not out or any(len(b) != 2 for b in out):
        raise argparse.ArgumentTypeError(f"blocks look like 4096_-8192,-4096_0, not {text!r}")
    return out


def parse(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--area", required=True)
    ap.add_argument("--run", required=True)
    ap.add_argument("--grid", choices=sorted(GRIDS), default="x2", help="x2: a double-detail area; ext: new ground at normal detail")
    ap.add_argument("--angle", type=int, default=0)
    ap.add_argument("--limit", type=int, default=0, help="stop after this many blocks")
    ap.add_argument("--max-hours", type=float, default=10.0, help="stop before the run's total drawing time passes this")
    ap.add_argument("--stride", type=int, default=48)
    ap.add_argument("--lora", default="/content/lora.safetensors")
    ap.add_argument("--redo", type=_blocks, default=[], help="blocks to draw again in place, as x_y,x_y (give the run its own name)")
    return ap.parse_args(argv)


def draw(a, store, load, stage, **draw_kw):
    """The run the command line asks for: its grid, the run its drawings belong to and the blocks around it."""
    grid, draw_run, base = settings(a.grid, a.area, a.angle)
    return run(store, load, a.area, a.run, a.angle, a.limit, a.max_hours, a.stride, stage, grid=grid, draw_run=draw_run, base=base, redo=a.redo, **draw_kw)


def main(argv=None):
    a = parse(argv)
    store = None
    try:
        if not torch.cuda.is_available():
            raise RuntimeError("no GPU: in Colab choose Runtime > Change runtime type > L4 or A100 GPU, then Run all again")
        missing = [k for k in SECRETS if not os.environ.get(k)]
        if missing:
            raise RuntimeError(f"Colab secrets not set or not allowed for this notebook: {', '.join(missing)}")
        store = R2Store()
        sys.path.insert(0, os.environ.get("AITK", "/content/ai-toolkit"))
        from qwen import load_model, place

        def load():
            lora = store.get(LORA_KEY)
            if lora is None:
                raise RuntimeError(f"the trained style file is not in storage: {LORA_KEY}")
            Path(a.lora).write_bytes(lora)
            return load_model(a.lora)
        small = gpu_facts()["gpu_gb"] < 48
        stage = (lambda model: (lambda names: place(model, names))) if small else None
        res = draw(a, store, load, stage)
    except Exception as e:  # noqa: BLE001
        res = {"state": "failed", "error": scrub(f"{type(e).__name__}: {e}"), "trace": scrub(traceback.format_exc())[-6000:], **gpu_facts()}
        try:    # so a watcher of progress.json can tell a crash from a run still going
            was = json.loads(store.get(f"runs/{a.run}/progress.json") or b"{}")     # keep the counts: the queue reads them
            kept = {k: was[k] for k in ("blocks", "drawn_before", "drawn_now", "max_hours") if k in was}
            store.put(f"runs/{a.run}/progress.json", json.dumps({**kept, "run": a.run, "state": "failed", "detail": type(e).__name__,
                                                                  "t": time.time()}).encode(), "application/json")
        except Exception:  # noqa: BLE001
            pass
    print("RESULT " + json.dumps({k: v for k, v in res.items() if k != "trace"}))
    if res["state"] == "failed":
        print(res.get("trace", ""))
        sys.exit(1)


if __name__ == "__main__":
    main()

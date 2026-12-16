"""Draw an area's double-detail blocks on a Google Colab GPU and save them to the tile bucket.

Resumable: a block whose latents are already saved is skipped, so a dropped session picks up at the
next block. Blocks are drawn in raster order and pinned to finished neighbours, as in draw.py.
Needs R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY in the environment (the notebook fills them
from Colab Secrets; nothing here prints them). Plan: docs/PLAN-downtown-2x.md.

    python3 colab_run.py --area downtown --run x2-downtown-1 [--limit 1] [--max-hours 10]
"""
import argparse, json, os, sys, time, traceback
from pathlib import Path

import torch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import blockdraw as BD  # noqa: E402
from caption import CAPTION  # noqa: E402

BUCKET = "iso-burlington"
LORA_KEY = "runs/train-lora3/out/train-lora3/train-lora3.safetensors"
GRID = HERE.parent.parent / "data" / "grid_x2.json"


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
                if "NoSuchKey" in str(e) or "404" in str(e):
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


def run(store, load_model, area, run_name, angle=0, limit=0, max_hours=10.0, stride=48, stage=None, grid=None, **draw_kw):
    """Draw every block of the area not yet drawn. `load_model()` is only called when there is work.
    Stops before a block that would take the run's total drawing time (all sessions) past max_hours.
    Returns a summary; progress goes to runs/<run>/progress.json and draw-a<angle>.json after every block."""
    g = grid or json.loads(GRID.read_text())
    blocks = [tuple(b) for b in g["areas"][area][str(angle)]]
    prefix, pixel_m = g["prefix"], g["pixel_m"]
    have = set(blocks)
    logkey = f"runs/{run_name}/draw-a{angle}.json"
    log = json.loads(store.get(logkey) or b"[]")
    todo = [b for b in blocks if store.get(f"{prefix}latents/{run_name}/a{angle}/{b[0]}_{b[1]}.pt") is None]
    missing = [b for b in todo if store.get(f"{prefix}renders/a{angle}/{b[0]}_{b[1]}.png") is None]
    if missing:
        raise RuntimeError(f"{len(missing)} blocks have no render yet, e.g. {missing[:3]}: run the render job first")
    res = {"run": run_name, "area": area, "angle": angle, "blocks": len(blocks), "drawn_before": len(blocks) - len(todo),
           "drawn_now": 0, "state": "running", **gpu_facts()}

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
        if model is None:
            progress("loading model")
            model = load_model()
        progress("drawing", f"block {blocks.index(b) + 1} of {len(blocks)} ({b[0]},{b[1]})")
        r = BD.draw_block(model, store, run_name, angle, b[0], b[1], have, CAPTION, prefix=prefix, pixel_m=pixel_m,
                          stride=stride, stage=stage(model) if stage else None, **draw_kw)
        log.append(r); res["drawn_now"] += 1
        print(json.dumps(r), flush=True)
        store.put(logkey, json.dumps(log).encode(), "application/json")
        if limit and res["drawn_now"] >= limit:
            break
    left = len(todo) - res["drawn_now"]
    res["hours_total"] = round(sum(r["seconds"] for r in log) / 3600, 2)
    progress("done" if left == 0 else "paused", f"{left} blocks left")
    return res


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--area", required=True)
    ap.add_argument("--run", required=True)
    ap.add_argument("--angle", type=int, default=0)
    ap.add_argument("--limit", type=int, default=0, help="stop after this many blocks")
    ap.add_argument("--max-hours", type=float, default=10.0, help="stop before the run's total drawing time passes this")
    ap.add_argument("--stride", type=int, default=48)
    ap.add_argument("--lora", default="/content/lora.safetensors")
    a = ap.parse_args(argv)
    store = None
    try:
        if not torch.cuda.is_available():
            raise RuntimeError("no GPU: in Colab choose Runtime > Change runtime type > L4 or A100 GPU, then Run all again")
        missing = [k for k in ("R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY") if not os.environ.get(k)]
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
        res = run(store, load, a.area, a.run, a.angle, a.limit, a.max_hours, a.stride, stage)
    except Exception as e:  # noqa: BLE001
        res = {"state": "failed", "error": scrub(f"{type(e).__name__}: {e}"), "trace": scrub(traceback.format_exc())[-6000:], **gpu_facts()}
        try:    # so a watcher of progress.json can tell a crash from a run still going
            store.put(f"runs/{a.run}/progress.json", json.dumps({"run": a.run, "state": "failed", "detail": type(e).__name__,
                                                                  "t": time.time()}).encode(), "application/json")
        except Exception:  # noqa: BLE001
            pass
    print("RESULT " + json.dumps({k: v for k, v in res.items() if k != "trace"}))
    if res["state"] == "failed":
        print(res.get("trace", ""))
        sys.exit(1)


if __name__ == "__main__":
    main()

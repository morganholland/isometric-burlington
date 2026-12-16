"""Runs ON the rented GPU: draw blocks of one angle with the trained LoRA, joint-sampled.

python3 draw.py --angle 0 --lora /root/lora.safetensors [--blocks bx_by,...] [--limit N]
Reads render blocks from R2 renders/a<angle>/, writes drawn blocks to R2 drawn/<RUN>/a<angle>/ and
the clean latents to R2 latents/<RUN>/a<angle>/ (so a run can resume and neighbours can pin).
"""
import argparse, io, json, os, sys, time
from pathlib import Path

import boto3

sys.path.insert(0, os.environ.get("AITK", "/app/ai-toolkit"))
sys.path.insert(0, str(Path(__file__).parent))
import sampler as S  # noqa: E402
import blockdraw as BD  # noqa: E402
from qwen import load_model  # noqa: E402

BUCKET = "iso-burlington"
CAPTION = open("/root/caption.txt").read().strip() if os.path.exists("/root/caption.txt") else ""
STRIDE = int(os.environ.get("STRIDE", 48))
assert 16 <= STRIDE <= 56 and STRIDE % 8 == 0, "stride must leave windows overlapping"

s3 = boto3.client("s3", endpoint_url=os.environ["R2_ENDPOINT"], aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
                  aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"], region_name="auto")


def box(state, detail=""):
    """Progress for the GitHub side, which deletes the machine on done/failed and on a stall."""
    body = json.dumps({"state": state, "detail": detail, "attempt": os.environ.get("ATTEMPT", ""), "t": time.time()}).encode()
    for i in range(5):
        try:
            s3.put_object(Bucket=BUCKET, Key=f"runs/{os.environ['RUN']}/box.json", Body=body, ContentType="application/json"); return
        except Exception as e:  # noqa: BLE001
            print("box write failed", e); time.sleep(3 * (i + 1))


def r2_get(key):
    """Bytes of an R2 object, None if it does not exist. A dropped connection mid-read (seen after hours
    of drawing) is retried rather than ending the run."""
    for attempt in range(6):
        try:
            return s3.get_object(Bucket=BUCKET, Key=key)["Body"].read()
        except s3.exceptions.NoSuchKey:
            return None
        except Exception as e:  # noqa: BLE001
            if "NoSuchKey" in str(e) or "404" in str(e):
                return None
            if attempt == 5:
                raise
            print(f"r2 read of {key} failed ({e}); retrying", flush=True)
            time.sleep(2 + 4 * attempt)


class _R2:
    """The bucket as blockdraw's store."""
    get = staticmethod(r2_get)

    @staticmethod
    def put(key, data, content_type):
        kw = {} if content_type == "application/octet-stream" else {"ContentType": content_type}
        s3.put_object(Bucket=BUCKET, Key=key, Body=data, **kw)


def draw_block(model, run, angle, bx, by, have, skip=frozenset()):
    return BD.draw_block(model, _R2, run, angle, bx, by, have, CAPTION, skip, stride=STRIDE)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--angles", required=True)
    ap.add_argument("--lora", required=True)
    ap.add_argument("--blocks", default="")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--redo", action="store_true", help="redraw the listed --blocks even if already drawn")
    a = ap.parse_args()
    run = os.environ.get("DRAW_RUN") or os.environ["RUN"]
    grids = json.load(open("/root/iso/data/grid.json"))["angles"]
    box("loading model")
    model = load_model(a.lora)
    n = 0
    for angle in [int(x) for x in a.angles.split(",")]:
        grid = grids[angle]
        have = {tuple(b) for b in grid["blocks"]}
        order = sorted(grid["blocks"], key=lambda b: (b[1], b[0]))          # raster: rows top to bottom
        if a.blocks:
            want = {tuple(map(int, s.split("_"))) for s in a.blocks.split(",")}
            order = [b for b in order if tuple(b) in want]
        logkey = f"runs/{os.environ['RUN']}/draw-a{angle}.json"
        log = json.loads(r2_get(logkey) or b"[]")
        for i, (bx, by) in enumerate(order):
            if not (a.redo and a.blocks) and r2_get(f"latents/{run}/a{angle}/{bx}_{by}.pt") is not None:
                continue
            box("drawing", f"a{angle} block {i + 1}/{len(order)} ({bx},{by})")
            # redoing a list: blocks of the list not yet redrawn in this run are not pinned to
            skip = frozenset(tuple(b) for b in order[i:]) if (a.redo and a.blocks) else frozenset()
            r = draw_block(model, run, angle, bx, by, have, skip)
            log.append(r); n += 1
            print(json.dumps(r), flush=True)
            s3.put_object(Bucket=BUCKET, Key=logkey, Body=json.dumps(log).encode(), ContentType="application/json")
            if a.limit and n >= a.limit:
                return
    box("drawing", f"all {n} blocks drawn")


if __name__ == "__main__":
    main()

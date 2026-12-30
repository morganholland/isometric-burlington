"""Says how a queued drawing run is doing and how it ended, in the bucket, for whoever looks afterwards.

A run started by the queue has nobody watching its machine. Without this, a run that stops leaves only an old
progress.json, which cannot tell "the drawing crashed" from "Colab took the machine away".
  --watch N   every N seconds write runs/<run>/alive.json (memory, GPU, the log's last lines) until the machine goes
  --rc CODE   once, when the drawing command has returned: write runs/<run>/ended.json
The bucket is public, so the storage keys are struck out of the log lines before they are written."""
import argparse, json, os, subprocess, sys, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

SECRET_NAMES = ("R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")


def scrub(text, env=os.environ):
    for name in SECRET_NAMES:
        v = (env.get(name) or "").strip()
        if v:
            text = text.replace(v, "***")
    return text


def log_tail(path, chars=3000, env=os.environ):
    try:
        return scrub(Path(path).read_text(errors="replace")[-chars:], env)
    except OSError as e:
        return f"(no log: {type(e).__name__})"


def memory_gb(meminfo="/proc/meminfo"):
    try:
        kb = {line.split(":")[0]: int(line.split()[1]) for line in Path(meminfo).read_text().splitlines() if ":" in line}
        return {"ram_total_gb": round(kb["MemTotal"] / 1048576, 1), "ram_free_gb": round(kb["MemAvailable"] / 1048576, 1)}
    except (OSError, KeyError, ValueError, IndexError):
        return {}


def gpu(run=subprocess.run):
    try:
        out = run(["nvidia-smi", "--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"],
                  capture_output=True, text=True, timeout=20).stdout.strip()
        used, total = (int(x) for x in out.split(","))
        return {"gpu_used_gb": round(used / 1024, 1), "gpu_total_gb": round(total / 1024, 1)}
    except Exception:  # noqa: BLE001  a report without the GPU line is still a report
        return {}


def report(run_name, log, started, extra=None, env=os.environ):
    return {"run": run_name, "t": time.time(), "up_minutes": round((time.time() - started) / 60, 1),
            **memory_gb(), **gpu(), **(extra or {}), "log_tail": log_tail(log, env=env)}


def main(argv=None, put=None, sleep=time.sleep):
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--log", required=True)
    ap.add_argument("--watch", type=float)
    ap.add_argument("--rc", type=int)
    ap.add_argument("--beats", type=int, default=0, help="stop after this many reports (0: never; for tests)")
    a = ap.parse_args(argv)
    if put is None:
        import r2
        put = r2.put_json
    started = time.time()
    if a.rc is not None:
        put(f"runs/{a.run}/ended.json", report(a.run, a.log, started, {"rc": a.rc}))
        return
    beat = 0
    while True:
        beat += 1
        try:
            put(f"runs/{a.run}/alive.json", report(a.run, a.log, started, {"beat": beat}))
        except Exception as e:  # noqa: BLE001  one failed write must not end the watch
            print(f"beat {beat} not written: {type(e).__name__}", flush=True)
        if a.beats and beat >= a.beats:
            return
        sleep(a.watch or 60)


if __name__ == "__main__":
    main()

"""The drawing queue (docs/PLAN-laptop-off-runs.md): decides, every half hour, whether to start the next Colab
drawing run. No browser and no laptop: GitHub runs this on a schedule and it drives Colab through Google's
`colab` command-line tool.

`decide` is the whole brain and touches nothing. `tick` reads the world, asks `decide`, and acts.

    python3 pipeline/drawqueue.py tick [--dry]
"""
import argparse, json, os, re, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QUEUE = ROOT / "queue" / "draw-queue.json"
PUBLIC = "https://pub-9c551c98dab048f484c2c7e896e92cc0.r2.dev"
STATE_KEY = "runs/draw-queue/state.json"
REPO = "https://github.com/morganholland/isometric-burlington"
SESSION = "draw"
SECRETS = ("R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")

STALE_S = 45 * 60     # same as colab_run.py: progress older than this is a session that died
GRACE_S = 40 * 60     # a fresh session builds its environment and loads the model before its first progress
MAX_STARTS = 3        # starts in a row that drew nothing before the queue stops and asks for a person
ALIVE = ("drawing", "loading model")


def run_name(r):
    return f"{r['area']}-a{r['angle']}"


def drawn(p):
    return (p or {}).get("drawn_before", 0) + (p or {}).get("drawn_now", 0)


def decide(queue, progress, state, units, now):
    """What to do now. Returns {"do": "idle" | "wait" | "halt" | "start", "run": name or None, "why": text}.

    queue: the queue file. progress: run name -> that run's progress.json (or missing). state: what the queue
    remembers about its own starts. units: Colab units left, None if unknown. Never starts a run that someone
    (the queue or a person in a browser) is already drawing: fresh progress always means wait."""
    if not queue.get("enabled"):
        return {"do": "idle", "run": None, "why": "the queue is switched off"}
    todo = [r for r in queue.get("runs", []) if (progress.get(run_name(r)) or {}).get("state") != "done"]
    if not todo:
        return {"do": "idle", "run": None, "why": "every queued run is drawn"}
    name = run_name(todo[0])
    p = progress.get(name) or {}
    if p.get("state") in ALIVE and now - p.get("t", 0) < STALE_S:
        return {"do": "wait", "run": name, "why": f"being drawn: {p.get('detail', '')}"}
    if p.get("state") == "paused":
        return {"do": "halt", "run": name, "why": f"paused at its hour limit ({p.get('detail', '')}); raise max_hours in the queue file"}
    mine = state.get("run") == name
    if mine and now - state.get("last_start", 0) < GRACE_S:
        return {"do": "wait", "run": name, "why": "started less than 40 minutes ago"}
    if mine and state.get("starts", 0) >= MAX_STARTS and drawn(p) <= state.get("drawn_at_first", 0):
        return {"do": "halt", "run": name, "why": f"{MAX_STARTS} starts in a row drew nothing"}
    if units is not None and units < queue.get("min_units", 0):
        return {"do": "halt", "run": name, "why": f"{units:g} Colab units left, below the floor of {queue['min_units']}"}
    return {"do": "start", "run": name, "why": "not being drawn"}


def after_start(state, name, p, now):
    """The queue's memory after it starts `name`. The count of fruitless starts restarts whenever blocks got drawn."""
    if state.get("run") == name and drawn(p) <= state.get("drawn_at_first", 0):
        return {**state, "starts": state.get("starts", 0) + 1, "last_start": now}
    return {"run": name, "starts": 1, "last_start": now, "drawn_at_first": drawn(p)}


def launch_code(r):
    """Python the Colab session runs: the same steps as notebooks/colab_extend.ipynb. It keeps the session busy
    until the run ends, then gives the machine back so no units are spent idle."""
    args = ["/content/isovenv/bin/python", "-u", "/content/iso/pipeline/remote/colab_run.py", "--grid", "ext",
            "--area", r["area"], "--run", run_name(r), "--angle", str(r["angle"]), "--max-hours", str(r.get("max_hours", 10))]
    return f"""import json, os, subprocess
keys = json.load(open('/content/.isokeys')); os.remove('/content/.isokeys')
try:
    subprocess.run('rm -rf /content/iso && git clone -q --depth 1 {REPO} /content/iso && bash /content/iso/pipeline/remote/colab_setup.sh > /content/setup.log 2>&1', shell=True, check=True)
    env = dict(os.environ, AITK='/content/ai-toolkit', PYTORCH_CUDA_ALLOC_CONF='expandable_segments:True', **keys)
    print('drawing started', flush=True)
    subprocess.run({args!r}, cwd='/content/ai-toolkit', env=env, stdout=open('/content/draw.log', 'w'), stderr=subprocess.STDOUT)
finally:
    from google.colab import runtime
    runtime.unassign()
"""


def parse_units(text):
    """Units left, from `colab usage` output; None when it cannot be read (then the floor is not enforced)."""
    m = re.search(r"balance\D{0,40}?([0-9][0-9,]*\.?[0-9]*)", text, re.I)
    return float(m.group(1).replace(",", "")) if m else None


def _colab(*args, timeout=600, check=True):
    return subprocess.run(["colab", *args], capture_output=True, text=True, timeout=timeout, check=check)


def start(r, env=os.environ):
    """A fresh GPU session that draws run r. Returns once the session has taken the code; the drawing carries on
    in Colab with nothing attached."""
    _colab("stop", "-s", SESSION, check=False)                      # a dead session of ours still costs units
    _colab("new", "-s", SESSION, "--gpu", r.get("gpu", "L4"))
    _send(SESSION, launch_code(r), env)


def fetch_progress(name):
    try:
        req = urllib.request.Request(f"{PUBLIC}/runs/{name}/progress.json?{int(time.time())}", headers={"User-Agent": "curl/8"})
        return json.loads(urllib.request.urlopen(req, timeout=30).read())
    except Exception:  # noqa: BLE001  not there yet
        return None


PROBE_KEY = "runs/draw-queue/probe.json"


def probe_code(minutes):
    """Python for a tiny CPU session: writes a heartbeat to the bucket every minute, then gives the machine back.
    Heartbeats that keep arriving after the command-line tool has left prove a run needs nothing attached."""
    return f"""import json, os, subprocess, sys, time
keys = json.load(open('/content/.isokeys')); os.remove('/content/.isokeys')
try:
    subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'boto3'], check=True)
    import boto3
    s3 = boto3.client('s3', endpoint_url=keys['R2_ENDPOINT'], aws_access_key_id=keys['R2_ACCESS_KEY_ID'],
                      aws_secret_access_key=keys['R2_SECRET_ACCESS_KEY'], region_name='auto')
    t0 = time.time()
    for beat in range({int(minutes)} + 1):
        body = json.dumps({{'started': t0, 't': time.time(), 'beat': beat, 'of': {int(minutes)}}})
        s3.put_object(Bucket='iso-burlington', Key='{PROBE_KEY}', Body=body.encode(), ContentType='application/json', CacheControl='no-cache')
        print('beat', beat, flush=True)
        time.sleep(60)
finally:
    from google.colab import runtime
    runtime.unassign()
"""


def _send(session, code, env):
    """Hand the session its keys and its code, then leave after two minutes: the session keeps running the code."""
    with tempfile.TemporaryDirectory() as d:
        keys, f = Path(d) / "keys.json", Path(d) / "launch.py"
        keys.write_text(json.dumps({k: env[k].strip() for k in SECRETS}))
        f.write_text(code)
        _colab("upload", "-s", session, str(keys), "/content/.isokeys")
        try:
            out = _colab("exec", "-s", session, "--timeout", "0", "-f", str(f), timeout=120, check=False)
            return out.stdout[-2000:] + out.stderr[-2000:]
        except subprocess.TimeoutExpired:
            return "left it running"


def _public(text):
    """Tool output safe for the public bucket: no e-mail addresses."""
    return re.sub(r"[\w.+-]+@[\w-]+\.[\w.]+", "<email>", text or "")[-3000:]


def probe(minutes, env=os.environ):
    """The proof run (plan R10): a CPU session, never a GPU one, beside whatever else is running on the account."""
    import r2
    facts = {"usage": _public(_colab("usage", check=False).stdout), "before": _public(_colab("sessions", check=False).stdout)}
    new = _colab("new", "-s", "probe", check=False)
    facts["new"] = _public(new.stdout + new.stderr)
    if new.returncode == 0:
        facts["sent"] = _public(_send("probe", probe_code(minutes), env))
    r2.put_json("runs/draw-queue/probe-facts.json", {**facts, "t": time.time()})
    print(json.dumps(facts, indent=1))
    return new.returncode


def tick(dry=False):
    queue = json.loads(QUEUE.read_text())
    progress = {run_name(r): fetch_progress(run_name(r)) for r in queue.get("runs", [])}
    state, units = {}, None
    if not dry:
        import r2
        try:
            state = json.loads(r2.get_bytes(STATE_KEY))
        except Exception:  # noqa: BLE001  first tick: nothing remembered yet
            state = {}
        if queue.get("enabled"):
            units = parse_units(_colab("usage", check=False).stdout)
    act = decide(queue, progress, state, units, time.time())
    print(json.dumps({**act, "units": units}))
    if not dry:
        r2.put_json("runs/draw-queue/last.json", {**act, "units": units, "t": time.time()})
    if act["do"] == "start" and not dry:
        r = next(r for r in queue["runs"] if run_name(r) == act["run"])
        state = after_start(state, act["run"], progress.get(act["run"]), time.time())
        r2.put_json(STATE_KEY, state)                 # before starting: a start that crashes must still count
        start({**r, "gpu": queue.get("gpu", "L4")})
    return 2 if act["do"] == "halt" else 0      # a halt fails the check, so GitHub emails Morgan


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["tick", "probe"])
    ap.add_argument("--dry", action="store_true", help="decide and print, change nothing")
    ap.add_argument("--minutes", type=int, default=20)
    a = ap.parse_args()
    sys.exit(probe(a.minutes) if a.cmd == "probe" else tick(a.dry))

"""The drawing queue (docs/PLAN-laptop-off-runs.md): decides, every half hour, whether to start the next Colab
drawing run. No browser and no laptop: GitHub runs this on a schedule and it drives Colab through Google's
`colab` command-line tool.

`decide` is the whole brain and touches nothing. `tick` reads the world, asks `decide`, and acts.

    python3 pipeline/drawqueue.py tick [--dry]
    python3 pipeline/drawqueue.py probe --minutes 20
"""
import argparse, json, os, re, subprocess, sys, tempfile, time, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QUEUE = ROOT / "queue" / "draw-queue.json"
PUBLIC = "https://pub-9c551c98dab048f484c2c7e896e92cc0.r2.dev"
STATE_KEY = "runs/draw-queue/state.json"
LAST_KEY = "runs/draw-queue/last.json"
PROBE_KEY = "runs/draw-queue/probe.json"
REPO = "https://github.com/morganholland/isometric-burlington"
SESSION = "draw"
KEEPER = "keep"                # the name a later check gives the queue's machine when it attaches to it again
KEEP_KEY = "runs/draw-queue/keep.json"
SESSIONS_FILE = Path("~/.config/colab-cli/sessions.json").expanduser()
SECRETS = ("R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")
KEYS_AT = "/content/isokeys.json"
UNNAMED = "unnamed"            # the queue's own machine when Colab would not say its name
TOOK = "QUEUE-CODE-RUNNING"     # the session prints this first: proof it took the code

STALE_S = 45 * 60     # same as colab_run.py: progress older than this is a session that died
GRACE_S = 40 * 60     # a fresh session builds its environment and loads the model before its first progress
MAX_STARTS = 3        # starts in a row that drew nothing before the queue stops and asks for a person
ALIVE = ("drawing", "loading model", "running")
UNREADABLE = {"state": "unreadable"}     # storage answered with an error: not the same as "nothing there"


def run_name(r):
    return r.get("name") or f"{r['area']}-a{r['angle']}"


def redo_blocks(r):
    """The blocks a redo entry names, as colab_run.py wants them: "x_y,x_y". None when the entry is no redo."""
    return ",".join(t.strip() for t in str(r["redo"]).split(",") if t.strip()) if "redo" in r else None


def usable(r):
    """A queue entry the queue may start. An ordinary side always is. A redo ("redo": "x_y,x_y", drawing named blocks
    of that side again in place) must carry a "name" of its own, so its hours and log never mix with the first
    drawing's, and a list that is only blocks. Names are plain words: they become bucket paths and shell words."""
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", str(run_name(r))):
        return False
    if "redo" not in r:
        return True
    return run_name(r) != f"{r['area']}-a{r['angle']}" and bool(re.fullmatch(r"-?\d+_-?\d+(,-?\d+_-?\d+)*", redo_blocks(r)))


def drawn(p):
    return (p or {}).get("drawn_before", 0) + (p or {}).get("drawn_now", 0)


def live(p, now):
    return (p or {}).get("state") in ALIVE and now - (p or {}).get("t", 0) < STALE_S


def decide(queue, progress, state, units, now, sessions=0):
    """What to do now. Returns {"do": "idle" | "wait" | "halt" | "start", "run": name or None, "why": text}.

    queue: the queue file. progress: run name -> that run's progress.json, None if it has none, UNREADABLE if
    storage failed. state: what the queue remembers about its own starts, UNREADABLE likewise. units: Colab units
    left, None if unknown. sessions: Colab sessions open on the account that are not the queue's own dead one.
    A start is only ever the answer when nothing is known to be running: in doubt, wait. The one exception is
    opt-in: "beside_other_sessions": N in the queue file lets the queue start a run nobody is drawing while up to N
    other sessions are open (a person drawing in the browser), still never two of its own at once."""
    if not queue.get("enabled"):
        return {"do": "idle", "run": None, "why": "the queue is switched off"}
    runs = [r for r in queue.get("runs", []) if usable(r)]
    todo = [r for r in runs if (progress.get(run_name(r)) or {}).get("state") != "done"]
    if not todo:
        return {"do": "idle", "run": None, "why": "every queued run is drawn"}
    r, name = todo[0], run_name(todo[0])
    if state is UNREADABLE or any(progress.get(run_name(x)) is UNREADABLE for x in runs):
        return {"do": "wait", "run": name, "why": "storage could not be read just now"}
    try:
        beside = max(0, int(queue.get("beside_other_sessions", 0)))
    except (TypeError, ValueError):
        beside = 0
    busy = [run_name(x) for x in runs if live(progress.get(run_name(x)), now)]
    if busy and not beside:
        return {"do": "wait", "run": name, "why": f"{busy[0]} is being drawn: {progress[busy[0]].get('detail', '')}"}
    allowed = 0     # how many open sessions are accounted for and may stay open beside a new start
    if beside:      # others may draw at the same time: never two of the queue's own, and skip what others are drawing
        if now - state.get("last_start", 0) < GRACE_S:
            return {"do": "wait", "run": state.get("run"), "why": "started less than 40 minutes ago"}
        if state.get("endpoint") and state.get("run") in busy:
            return {"do": "wait", "run": state["run"], "why": f"{state['run']} is being drawn by the queue: {progress[state['run']].get('detail', '')}"}
        todo = [x for x in todo if run_name(x) not in busy]
        if not todo:
            return {"do": "wait", "run": name, "why": "every run left is being drawn by someone else"}
        r, name = todo[0], run_name(todo[0])
        allowed = min(beside, len(busy))    # a session with no run reporting may be one still starting: not counted
    p = progress.get(name) or {}
    mine = state.get("run") == name
    if mine and now - state.get("last_start", 0) < GRACE_S:
        return {"do": "wait", "run": name, "why": "started less than 40 minutes ago"}
    if sessions > allowed:
        why = f"{sessions} other Colab session(s) open on the account"
        return {"do": "wait", "run": name, "why": why + (f", {len(busy)} of them drawing a queued run" if beside else "")}
    if p.get("state") == "paused" and r.get("max_hours", 10) <= p.get("max_hours", float("inf")):
        return {"do": "halt", "run": name, "why": f"paused at its hour limit ({p.get('detail', '')}); raise max_hours in the queue file"}
    if mine and state.get("starts", 0) >= MAX_STARTS and drawn(p) <= state.get("drawn_at_first", 0):
        return {"do": "halt", "run": name, "why": f"{MAX_STARTS} starts in a row drew nothing; delete {STATE_KEY} in the bucket to try again"}
    if units is not None and units < queue.get("min_units", 0):
        return {"do": "halt", "run": name, "why": f"{units:g} Colab units left, below the floor of {queue['min_units']}"}
    return {"do": "start", "run": name, "why": "not being drawn"}


def after_start(state, name, p, now, endpoint=None):
    """The queue's memory after it starts `name`. The count of fruitless starts restarts whenever blocks got drawn.
    `endpoint` is the Colab machine it started, so a later tick can give exactly that machine back."""
    if state.get("run") == name and drawn(p) <= state.get("drawn_at_first", 0):
        return {**state, "starts": state.get("starts", 0) + 1, "last_start": now, "endpoint": endpoint}
    return {"run": name, "starts": 1, "last_start": now, "drawn_at_first": drawn(p), "endpoint": endpoint}


def _session_code(body):
    """Code for a Colab session: says it started, reads its keys, runs `body`, and always gives the machine back."""
    return f"""import json, os, subprocess, sys, time
print({TOOK!r}, flush=True)
try:
    keys = json.load(open({KEYS_AT!r})); os.remove({KEYS_AT!r})
{body}
finally:
    from google.colab import runtime
    runtime.unassign()
"""


def launch_code(r):
    """The same steps as notebooks/colab_extend.ipynb, plus remote/tell.py beside them: it writes alive.json each
    minute and ended.json when the drawing returns, so a run that stops can be told from a machine that was taken.
    The session stays busy until the run ends."""
    py, name = "/content/isovenv/bin/python", run_name(r)
    args = [py, "-u", "/content/iso/pipeline/remote/colab_run.py", "--grid", "ext",
            "--area", r["area"], "--run", name, "--angle", str(r["angle"]), "--max-hours", str(r.get("max_hours", 10))]
    if redo_blocks(r):
        args.append("--redo=" + redo_blocks(r))
    tell = [py, "/content/iso/pipeline/remote/tell.py", "--run", name, "--log", "/content/draw.log"]
    watch = " ".join(tell + ["--watch", "60"]) + " > /content/tell.log 2>&1 &"
    return _session_code(f"""    subprocess.run('rm -rf /content/iso && git clone -q --depth 1 {REPO} /content/iso && bash /content/iso/pipeline/remote/colab_setup.sh > /content/setup.log 2>&1', shell=True, check=True)
    env = dict(os.environ, AITK='/content/ai-toolkit', PYTORCH_CUDA_ALLOC_CONF='expandable_segments:True', **keys)
    subprocess.run({watch!r}, shell=True, env=env)
    done = subprocess.run({args!r}, cwd='/content/ai-toolkit', env=env, stdout=open('/content/draw.log', 'w'), stderr=subprocess.STDOUT)
    subprocess.run({tell!r} + ['--rc', str(done.returncode)], env=env)""")


def probe_code(minutes):
    """A tiny session that writes a heartbeat to the bucket every minute. Heartbeats that keep arriving after the
    command-line tool has left prove a run needs nothing attached."""
    return _session_code(f"""    subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'boto3'], check=True)
    import boto3
    s3 = boto3.client('s3', endpoint_url=keys['R2_ENDPOINT'], aws_access_key_id=keys['R2_ACCESS_KEY_ID'],
                      aws_secret_access_key=keys['R2_SECRET_ACCESS_KEY'], region_name='auto')
    t0 = time.time()
    for beat in range({int(minutes)} + 1):
        body = json.dumps({{'started': t0, 't': time.time(), 'beat': beat, 'of': {int(minutes)}}})
        s3.put_object(Bucket='iso-burlington', Key={PROBE_KEY!r}, Body=body.encode(), ContentType='application/json', CacheControl='no-cache')
        time.sleep(60)""")


def parse_usage(text):
    """(units left, sessions open) from `colab usage`; None for what cannot be read."""
    u = re.search(r"balance\D{0,40}?([0-9][0-9,]*\.?[0-9]*)", text or "", re.I)
    n = re.search(r"active assignments\D{0,10}([0-9]+)", text or "", re.I)
    return (float(u.group(1).replace(",", "")) if u else None, int(n.group(1)) if n else None)


def public(text):
    """Tool output safe for a public log or bucket: no e-mail addresses, tokens or long opaque strings."""
    text = "\n".join(ln for ln in (text or "").splitlines() if "OS keyring" not in ln)   # runner noise on every call
    text = re.sub(r"[\w.+-]+@[\w-]+\.[\w.]+", "<email>", text)
    text = re.sub(r"(?i)bearer\s+\S+", "Bearer <hidden>", text)
    text = re.sub(r"(?i)(token|key|secret|authorization)([=:\s\"']+)(?!Bearer <hidden>)[^\s\"'&]+", r"\1\2<hidden>", text)
    return re.sub(r"[A-Za-z0-9_\-./+]{40,}", "<hidden>", text)[-3000:]


def colab(*args, timeout=180):
    """Run the colab tool. Returns (exit code, output). Never waits for a person: no keyboard is attached."""
    try:
        out = subprocess.run(["colab", *args], capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)
        return out.returncode, out.stdout + out.stderr
    except subprocess.TimeoutExpired as e:
        got = e.stdout or ""
        return 124, got.decode("utf-8", "replace") if isinstance(got, bytes) else got


def endpoints(colab, hardware=None):
    """The machines open on the account right now, from `colab sessions`, optionally only those of one hardware
    kind ("L4", "CPU"). None if Colab did not say."""
    rc, out = colab("sessions")
    if rc != 0:
        return None
    found = re.findall(r"^\[[^\]]*\]\s+(\S+)\s+\|\s*Hardware:\s*(\S+)", out, re.M)
    return {e for e, h in found if hardware is None or h.upper() == hardware.upper()}


def leftover(colab, before, hardware, sleep=None):
    """After a start that failed: the one machine of the kind we asked for that was not there before, if any.
    A request that timed out can still have made a machine, sometimes a little later, so look twice. Returns
    (endpoint or None, note). With two or more candidates it names none: one of them may be a person's."""
    if before is None:
        return None, "could not tell what was open before the start, so nothing is given back"
    for wait in (0, 20):
        (sleep or time.sleep)(wait)
        after = endpoints(colab, hardware)
        if after is None:
            return None, "Colab would not list its machines after the failed start: check for one left running"
        new = sorted(after - before)
        if len(new) == 1:
            return new[0], ""
        if len(new) > 1:
            return None, f"{len(new)} new machines appeared during the failed start; not guessing which is ours"
    return None, ""


def endpoint_of(session, path=None):
    """The Colab machine behind a session this job just made, from the tool's own notes. None if not found."""
    try:
        data = json.loads(Path(path or SESSIONS_FILE).read_text())
    except Exception:  # noqa: BLE001
        return None
    items = data.get("sessions", data) if isinstance(data, dict) else data
    items = items.values() if isinstance(items, dict) else items
    return next((s.get("endpoint") for s in items if isinstance(s, dict) and s.get("name") == session), None)


def open_session(session, code, gpu=None, env=os.environ, colab=colab, on_made=lambda endpoint: None,
                 sleep=None):
    """A new Colab session running `code`, left running with nothing attached. Returns (ok, notes).
    If anything fails after the machine exists, the machine is given back at once: it is never left idle."""
    kind = gpu or "CPU"
    before = endpoints(colab, kind)
    rc, out = colab("new", "-s", session, *(["--gpu", gpu] if gpu else []), timeout=600)
    notes = [f"new: {rc} {public(out)}"]
    if rc != 0:
        e, note = leftover(colab, before, kind, sleep)
        if e:
            rc, out = colab("stop", "-s", e)
            note = f"gave back a machine the failed start left behind: {rc} {public(out)}"
        return False, notes + ([note] if note else [])
    on_made(endpoint_of(session))
    with tempfile.TemporaryDirectory() as d:
        keys, f = Path(d) / "keys.json", Path(d) / "launch.py"
        keys.write_text(json.dumps({k: env[k].strip() for k in SECRETS}))
        f.write_text(code)
        rc, out = colab("upload", "-s", session, str(keys), KEYS_AT)
        notes.append(f"upload: {rc} {public(out)}")
        if rc == 0:    # the code runs for hours: leave after five minutes, the session keeps running it. Two minutes
            # was once too short: a new machine printed nothing in that time and a good start was thrown away
            rc, out = colab("exec", "-s", session, "--timeout", "0", "-f", str(f), timeout=300)
            notes.append(f"exec: {rc} {public(out)}")
            if TOOK in out:
                return True, notes
    rc, out = colab("stop", "-s", session)
    notes.append(f"gave the machine back: {rc} {public(out)}")
    return False, notes


class Bucket:
    """Reads and writes with the storage keys. A read tells "not there" (None) apart from "failed" (raises)."""

    def get(self, key):
        import r2
        try:
            return json.loads(r2.get_bytes(key))
        except Exception as e:  # noqa: BLE001
            code = getattr(e, "response", {}).get("Error", {}).get("Code", "")
            if code in ("NoSuchKey", "404"):
                return None
            raise

    def put(self, key, obj):
        import r2
        r2.put_json(key, obj)


class PublicBucket:
    """Read-only, no keys: for --dry."""

    def get(self, key):
        try:
            req = urllib.request.Request(f"{PUBLIC}/{key}?{int(time.time())}", headers={"User-Agent": "curl/8"})
            return json.loads(urllib.request.urlopen(req, timeout=30).read())
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            raise

    def put(self, key, obj):
        pass


def read(store, key):
    try:
        return store.get(key)
    except Exception as e:  # noqa: BLE001
        print(f"could not read {key}: {type(e).__name__}", flush=True)
        return UNREADABLE


def tick(queue, store, colab=colab, now=time.time, env=os.environ, dry=False):
    """One look at the world and at most one start. Returns the decision."""
    runs = queue.get("runs", [])
    progress = {run_name(r): read(store, f"runs/{run_name(r)}/progress.json") for r in runs}
    state = read(store, STATE_KEY)
    state = {} if state is None else state
    units, sessions = None, 0
    if queue.get("enabled") and not dry and state is not UNREADABLE:
        current = next((run_name(r) for r in runs if (progress.get(run_name(r)) or {}).get("state") != "done"), None)
        own = progress.get(state.get("run")) if state.get("run") in progress else None
        mine_dead = (state.get("endpoint") and own is not UNREADABLE and not live(own, now())
                     and now() - state.get("last_start", 0) >= GRACE_S)
        if mine_dead:      # our own machine, no longer drawing: give exactly that one back, never anyone else's
            if state["endpoint"] != UNNAMED:    # with no name there is nothing to stop: the session count below sees it
                rc, out = colab("stop", "-s", state["endpoint"])
                print(f"gave back the queue's earlier machine: {rc} {public(out)}", flush=True)
            state = {**state, "endpoint": None}
            store.put(STATE_KEY, state)
        named = {e for e in queue.get("end", []) if isinstance(e, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", e)}
        for e in sorted(named & (endpoints(colab) or set())) if named else ():      # a machine the person said to end, by its exact name,
            rc, out = colab("stop", "-s", e)                       # and only while it is open: never a guess
            print(f"ended {e}, as the queue file asks: {rc} {public(out)}", flush=True)
        once = queue.get("end_hardware_once") if isinstance(queue.get("end_hardware_once"), dict) else {}
        kinds = {k.upper() for k in once.get("kinds", []) if isinstance(k, str) and re.fullmatch(r"[A-Za-z0-9]+", k)}
        if kinds and current and once.get("until_started") == current and state.get("run") != current and not state.get("endpoint"):
            rc, out = colab("sessions")             # the person's one-time yes: until that run has started, end every
            found = re.findall(r"^\[[^\]]*\]\s+(\S+)\s+\|\s*Hardware:\s*(\S+)", out, re.M) if rc == 0 else []
            ended = [e for e, h in found if h.upper() in kinds]     # open machine of the kinds named, whatever its name
            for e in ended:
                rc, out = colab("stop", "-s", e)
                print(f"ended {e}, as the queue file asks: {rc} {public(out)}", flush=True)
            if ended:
                time.sleep(20)                      # the account's count lags a stop
        rc, out = colab("usage")
        units, n = parse_usage(out) if rc == 0 else (None, None)
        if n is None:      # cannot tell what is open on the account: do not add to it
            act = {"do": "wait", "run": current, "why": f"Colab did not answer ({rc}): {public(out)[-300:]}"}
            store.put(LAST_KEY, {**act, "t": now()})
            return act
        sessions = n
    act = decide(queue, progress, state, units, now(), sessions)
    if act["do"] == "start" and not dry:
        r = next(r for r in runs if run_name(r) == act["run"])

        def made(endpoint):     # the machine exists from here on: remember it before anything else can fail
            store.put(STATE_KEY, after_start(state, act["run"], progress.get(act["run"]), now(), endpoint or UNNAMED))
        ok, notes = open_session(SESSION, launch_code(r), queue.get("gpu", "L4"), env, colab, made)
        print("\n".join(notes), flush=True)
        if not ok:      # the machine was given back: the start still counts, but nothing is loading, so no 40 minute wait
            failed = read(store, STATE_KEY)
            if isinstance(failed, dict) and failed is not UNREADABLE and failed.get("run") == act["run"] and notes[-1].startswith("gave the machine back: 0"):
                store.put(STATE_KEY, {**failed, "last_start": 0, "endpoint": None})
            act = {**act, "do": "wait", "why": "the start did not take; trying again next time: " + " / ".join(notes)[:500]}
    if not dry and act["do"] == "wait" and "other Colab session" in act["why"]:     # say which machines are open: a wait on a session nobody
        rc, out = colab("sessions")                       # can name cannot be fixed from the report alone
        act = {**act, "open": public(out)[-800:] if rc == 0 else f"Colab would not list its machines ({rc})"}
    if not dry:
        store.put(LAST_KEY, {**act, "units": units, "sessions": sessions, "t": now()})
    return act


ADOPT = """import sys
from colab_cli.common import state
from colab_cli.state import SessionState
a = next((a for a in state.client.list_assignments() if a.endpoint == sys.argv[1]), None)
if a is None:
    sys.exit(3)
p = a.runtime_proxy_info
state.store.add(SessionState(name=sys.argv[2], token=p.token, url=p.url, endpoint=a.endpoint, token_expires_at=p.expires_at(),
                             variant=a.variant.name, accelerator=a.accelerator.value, machine_shape=a.machine_shape.name))
"""


def adopt(endpoint, name):
    """Make a machine that an earlier check started usable by name on this computer: the tool only knows the
    sessions it made itself, here. Uses the tool's own parts (pinned to 0.8.1 in the workflow). Returns
    (exit code, output); 3 means the machine is no longer on the account."""
    try:
        out = subprocess.run([sys.executable, "-c", ADOPT, endpoint, name], capture_output=True, text=True, timeout=120,
                             stdin=subprocess.DEVNULL)
        return out.returncode, out.stdout + out.stderr
    except subprocess.TimeoutExpired:
        return 124, "timed out"


def keep_code(minutes):
    return f"import time\nfor i in range({int(minutes) * 2}):\n    time.sleep(30); print('.', end='', flush=True)\n"


def keep(store, minutes=40, colab=colab, adopt=adopt, now=time.time, sleep=time.sleep):
    """Stay attached to the queue's own machine for `minutes`. Colab takes a machine back about 20 minutes after
    the last thing attached to it leaves, even while it is drawing (found 2026-12-31), so each check hands the
    machine to a fresh holder. Whenever the hold drops early it attaches again. Returns what happened, also
    written to KEEP_KEY when storage allows: a failed write never stops the holding."""
    for _ in range(5):          # storage that cannot be read is not "no machine"
        state = read(store, STATE_KEY)
        if state is not UNREADABLE:
            break
        sleep(30)
    endpoint = state.get("endpoint") if isinstance(state, dict) and state is not UNREADABLE else None
    if state is UNREADABLE:
        print("storage could not be read: nothing held", flush=True)
        return "storage could not be read"
    if not endpoint or endpoint == UNNAMED:
        return "the queue has no machine to hold"

    def tell(note):
        print(note, flush=True)
        try:
            store.put(KEEP_KEY, {"endpoint": endpoint, "note": note, "t": now()})
        except Exception as e:  # noqa: BLE001
            print(f"could not write {KEEP_KEY}: {type(e).__name__}", flush=True)
        return note
    until, misses, gone, holds = now() + minutes * 60, 0, 0, 0
    while now() < until - 60:
        rc, out = adopt(endpoint, KEEPER)
        if rc == 3:
            gone += 1
            if gone >= 2:       # asked twice: one empty answer can be a hiccup
                return tell("the queue's machine is no longer on the account")
            sleep(20)
            continue
        if rc != 0:
            misses += 1
            if misses >= 5:
                return tell(f"could not attach to the queue's machine ({rc}): {public(out)[-300:]}")
            sleep(30)
            continue
        gone, holds = 0, holds + 1
        left = max(1, -(-int(until - now()) // 60))     # whole minutes, rounded up
        tell(f"attaching for {left} minutes (hold {holds})")
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "keep.py"
            f.write_text(keep_code(left))
            rc, out = colab("exec", "-s", KEEPER, "--timeout", "0", "-f", str(f), timeout=left * 60 + 120)
        if now() < until - 60:
            tell(f"the hold dropped early ({rc}): {public(out)[-200:]}; attaching again")
            sleep(10)
    return tell(f"held to the end in {holds} hold(s)")


def probe(minutes, store, colab=colab, env=os.environ):
    """The proof run (plan R10): a CPU session, never a GPU one, beside whatever else is running on the account."""
    facts = {"usage": public(colab("usage")[1]), "sessions_before": public(colab("sessions")[1])}
    ok, notes = open_session("probe", probe_code(minutes), None, env, colab)
    facts.update(ok=ok, notes=notes, t=time.time())
    store.put("runs/draw-queue/probe-facts.json", facts)
    print(json.dumps(facts, indent=1))
    return 0 if ok else 1


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["tick", "probe", "keep"])
    ap.add_argument("--dry", action="store_true", help="decide and print, change nothing")
    ap.add_argument("--minutes", type=int, default=20)
    a = ap.parse_args()
    sys.path.insert(0, str(ROOT / "pipeline"))
    if a.cmd == "probe":
        sys.exit(probe(a.minutes, Bucket()))
    if a.cmd == "keep":
        keep(Bucket(), a.minutes)
        sys.exit(0)
    act = tick(json.loads(QUEUE.read_text()), PublicBucket() if a.dry else Bucket(), dry=a.dry)
    print(json.dumps(act))
    sys.exit(2 if act["do"] == "halt" else 0)      # a halt fails the check, so it shows red on GitHub

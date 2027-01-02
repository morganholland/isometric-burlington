"""The drawing queue (docs/PLAN-laptop-off-runs.md), R1 to R14: its decisions, and what one tick does to Colab
and to storage, with a stand-in for the `colab` tool."""
import json, sys
from pathlib import Path

from hypothesis import given, strategies as st

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
import drawqueue as Q  # noqa: E402

NOW = 1_800_000_000.0
RUNS = [{"area": "a", "angle": 0, "max_hours": 30}, {"area": "a", "angle": 1, "max_hours": 30}, {"area": "b", "angle": 0, "max_hours": 30}]
QUEUE = {"enabled": True, "min_units": 300, "gpu": "L4", "runs": RUNS}
USAGE = "Current balance: 1900.39 compute units\nUsage rate: 1.71/hr\nActive assignments: {n}"     # the tool's real text
KEYS = {"R2_ENDPOINT": "https://acct.example", "R2_ACCESS_KEY_ID": "AKIDAKIDAKID", "R2_SECRET_ACCESS_KEY": "s3cr3ts3cr3t"}


def prog(state, age=60, before=0, now=0, detail="", **more):
    return {"state": state, "t": NOW - age, "drawn_before": before, "drawn_now": now, "detail": detail, **more}


def failed_record(before=0, now=0):
    """What colab_run.py really writes when a session crashes (it keeps the counts)."""
    return {"blocks": 10, "drawn_before": before, "drawn_now": now, "run": "a-a0", "state": "failed", "detail": "RuntimeError", "t": NOW}


# ---- decide ----

def test_r1_off_or_empty_does_nothing():
    assert Q.decide({**QUEUE, "enabled": False}, {}, {}, 1000, NOW)["do"] == "idle"
    assert Q.decide({**QUEUE, "runs": []}, {}, {}, 1000, NOW)["do"] == "idle"
    assert Q.decide(QUEUE, {Q.run_name(r): prog("done") for r in RUNS}, {}, 1000, NOW)["do"] == "idle"


def test_r2_starts_the_first_run_not_done_in_queue_order():
    assert Q.decide(QUEUE, {}, {}, 1000, NOW) == {"do": "start", "run": "a-a0", "why": "not being drawn"}
    assert Q.decide(QUEUE, {"a-a0": prog("done")}, {}, 1000, NOW)["run"] == "a-a1"


def test_r3_never_starts_while_any_queued_run_is_being_drawn_or_another_session_is_open():
    for s in Q.ALIVE:
        assert Q.decide(QUEUE, {"a-a0": prog(s, age=44 * 60)}, {}, 1000, NOW)["do"] == "wait"
    later = Q.decide(QUEUE, {"a-a1": prog("drawing")}, {}, 1000, NOW)            # a person drawing a later run by hand
    assert later["do"] == "wait" and "a-a1" in later["why"]
    assert Q.decide(QUEUE, {}, {}, 1000, NOW, sessions=1)["do"] == "wait"        # e.g. a run not in the queue


def test_r16_when_allowed_the_queue_draws_beside_a_person_but_never_two_of_its_own():
    q = {**QUEUE, "beside_other_sessions": 1}
    by_hand = {"a-a0": prog("drawing")}                                          # someone draws the first run in a browser
    assert Q.decide(q, by_hand, {}, 1000, NOW, sessions=1) == {"do": "start", "run": "a-a1", "why": "not being drawn"}
    assert Q.decide(q, by_hand, {"run": "a-a0", "starts": 1, "last_start": NOW - 3600, "endpoint": None}, 1000, NOW, sessions=1)["run"] == "a-a1"
    assert Q.decide(q, by_hand, {}, 1000, NOW, sessions=2)["do"] == "wait"       # more sessions than allowed
    assert Q.decide(q, {}, {}, 1000, NOW, sessions=1)["do"] == "wait"            # a session not reporting yet may be about to draw this run
    assert Q.decide(q, {"a-a0": prog("failed", age=3 * 3600)}, {}, 1000, NOW, sessions=1)["do"] == "wait"
    unnamed = {"run": "a-a0", "starts": 1, "last_start": NOW - 3600, "endpoint": Q.UNNAMED}
    assert Q.decide(q, by_hand, unnamed, 1000, NOW, sessions=1)["do"] == "wait"  # its own run, machine name unknown: still its own
    left_behind = {"run": "a-a0", "starts": 1, "last_start": NOW - 3600, "endpoint": None}
    assert Q.decide(q, {"a-a0": prog("drawing", age=50 * 60)}, left_behind, 1000, NOW, sessions=1)["do"] == "wait"   # a machine it failed to give back
    for odd in (-1, "x", None):
        assert Q.decide({**QUEUE, "beside_other_sessions": odd}, by_hand, {}, 1000, NOW, sessions=1)["do"] == "wait"
    mine = Q.after_start({}, "a-a1", None, NOW - 20 * 60, "gpu-1")
    assert Q.decide(q, by_hand, mine, 1000, NOW, sessions=2)["do"] == "wait"     # just started: no report yet
    mine = {**mine, "last_start": NOW - 3600}
    both = {**by_hand, "a-a1": prog("drawing")}
    for n in (1, 2):                                                             # its own run is live: nothing more
        w = Q.decide(q, both, mine, 1000, NOW, sessions=n)
        assert w["do"] == "wait" and "by the queue" in w["why"]
    every = {Q.run_name(r): prog("drawing") for r in RUNS}
    assert Q.decide(q, every, {}, 1000, NOW, sessions=1)["do"] == "wait"
    assert Q.decide(q, by_hand, {}, 100, NOW, sessions=1)["do"] == "halt"        # the unit floor still holds
    assert Q.decide(q, {}, {}, 1000, NOW) == Q.decide(QUEUE, {}, {}, 1000, NOW)  # alone, nothing changes


def test_r4_restarts_a_run_whose_session_died_or_failed():
    assert Q.decide(QUEUE, {"a-a0": prog("drawing", age=46 * 60, now=5)}, {}, 1000, NOW)["do"] == "start"
    assert Q.decide(QUEUE, {"a-a0": failed_record()}, {}, 1000, NOW)["do"] == "start"


def test_r5_gives_a_new_session_40_minutes_before_judging_it():
    s = Q.after_start({}, "a-a0", None, NOW - 39 * 60)
    assert Q.decide(QUEUE, {}, s, 1000, NOW)["do"] == "wait"
    assert Q.decide(QUEUE, {}, {**s, "last_start": NOW - 41 * 60}, 1000, NOW)["do"] == "start"


def test_r6_stops_after_three_starts_that_drew_nothing_and_forgives_crashes_that_drew_blocks():
    s, p = {}, failed_record(before=4)
    for i in range(3):
        assert Q.decide(QUEUE, {"a-a0": p}, s, 1000, NOW + i * 3600)["do"] == "start"
        s = Q.after_start(s, "a-a0", p, NOW + i * 3600)
    stop = Q.decide(QUEUE, {"a-a0": p}, s, 1000, NOW + 9 * 3600)
    assert stop["do"] == "halt" and Q.STATE_KEY in stop["why"]                   # and says how to try again
    better = failed_record(before=4, now=1)
    assert Q.decide(QUEUE, {"a-a0": better}, s, 1000, NOW + 9 * 3600)["do"] == "start"
    assert Q.after_start(s, "a-a0", better, NOW)["starts"] == 1


def test_r7_stops_below_the_unit_floor_but_not_when_units_are_unknown():
    assert Q.decide(QUEUE, {}, {}, 299.9, NOW)["do"] == "halt"
    assert Q.decide(QUEUE, {}, {}, 300, NOW)["do"] == "start"
    assert Q.decide(QUEUE, {}, {}, None, NOW)["do"] == "start"
    assert Q.parse_usage(USAGE.format(n=1)) == (1900.39, 1)
    assert Q.parse_usage("A newer version is available\n" + USAGE.format(n=0)) == (1900.39, 0)
    assert Q.parse_usage("nothing useful") == (None, None)


def test_r8_a_run_paused_at_its_hour_limit_stops_the_queue_until_the_queue_allows_more_hours():
    paused = prog("paused", detail="the next block would pass 30 hours of drawing", max_hours=30.0)
    a = Q.decide(QUEUE, {"a-a0": paused}, {}, 1000, NOW)
    assert a["do"] == "halt" and a["run"] == "a-a0"
    more = {**QUEUE, "runs": [{**RUNS[0], "max_hours": 40}] + RUNS[1:]}
    assert Q.decide(more, {"a-a0": paused}, {}, 1000, NOW)["do"] == "start"
    assert Q.decide(more, {"a-a0": prog("paused")}, {}, 1000, NOW)["do"] == "halt"     # an old record without its limit


def test_r11_storage_that_fails_is_never_read_as_nothing_there():
    assert Q.decide(QUEUE, {"a-a0": Q.UNREADABLE}, {}, 1000, NOW)["do"] == "wait"
    assert Q.decide(QUEUE, {"a-a0": prog("done"), "b-a0": Q.UNREADABLE}, {}, 1000, NOW)["do"] == "wait"
    assert Q.decide(QUEUE, {}, Q.UNREADABLE, 1000, NOW)["do"] == "wait"


# ---- the code a session runs ----

def run_session_code(code, tmp_path, monkeypatch, keys_there=True):
    """Run session code here with Colab's parts stood in. Returns what happened."""
    seen = {"unassigned": 0, "ran": []}
    keys_at = tmp_path / "isokeys.json"
    if keys_there:
        keys_at.write_text(json.dumps(KEYS))
    code = code.replace(Q.KEYS_AT, str(keys_at))
    colab_mod = type(sys)("google.colab"); runtime = type(sys)("google.colab.runtime")
    runtime.unassign = lambda: seen.__setitem__("unassigned", seen["unassigned"] + 1)
    colab_mod.runtime = runtime
    monkeypatch.setitem(sys.modules, "google", type(sys)("google"))
    monkeypatch.setitem(sys.modules, "google.colab", colab_mod)
    monkeypatch.setitem(sys.modules, "google.colab.runtime", runtime)
    import subprocess

    def fake_run(cmd, **kw):
        seen["ran"].append((cmd, kw.get("env")))
        if kw.get("stdout") not in (None, subprocess.STDOUT) and hasattr(kw["stdout"], "close"):
            kw["stdout"].close()
        return subprocess.CompletedProcess(cmd, 0)
    monkeypatch.setattr(subprocess, "run", fake_run)
    monkeypatch.setattr("builtins.open", lambda f, *a, **k: (tmp_path / "draw.log").open(*a, **k) if str(f) == "/content/draw.log" else Path(f).open(*a, **k))
    try:
        exec(compile(code, "session", "exec"), {})
    except Exception as e:  # noqa: BLE001
        seen["error"] = type(e).__name__
    seen["keys_left"] = keys_at.exists()
    return seen


def test_r9_the_session_runs_the_notebooks_command_deletes_its_keys_and_gives_the_machine_back(tmp_path, monkeypatch):
    seen = run_session_code(Q.launch_code({"area": "charlotte-west", "angle": 3, "max_hours": 30}), tmp_path, monkeypatch)
    setup, watch, draw, ended = seen["ran"]
    assert "tell.py --run charlotte-west-a3" in watch[0] and "--watch 60" in watch[0] and watch[0].endswith("&")
    assert ended[0][1:] == ["/content/iso/pipeline/remote/tell.py", "--run", "charlotte-west-a3", "--log", "/content/draw.log", "--rc", "0"]
    assert {k: watch[1][k] for k in KEYS} == KEYS and {k: ended[1][k] for k in KEYS} == KEYS
    assert "colab_setup.sh" in setup[0] and "git clone" in setup[0]
    assert draw[0][2:] == ["/content/iso/pipeline/remote/colab_run.py", "--grid", "ext", "--area", "charlotte-west",
                           "--run", "charlotte-west-a3", "--angle", "3", "--max-hours", "30"]
    assert {k: draw[1][k] for k in KEYS} == KEYS and draw[1]["AITK"] == "/content/ai-toolkit"
    assert seen["unassigned"] == 1 and not seen["keys_left"] and "error" not in seen
    nb = "".join("".join(c["source"]) for c in json.loads((ROOT / "notebooks" / "colab_extend.ipynb").read_text())["cells"])
    for part in ("'--grid', 'ext'", "colab_setup.sh", "colab_run.py", "expandable_segments:True"):
        assert part in nb                                   # still the notebook's own steps


def test_r9_a_session_whose_keys_never_arrived_still_gives_the_machine_back(tmp_path, monkeypatch):
    seen = run_session_code(Q.launch_code(RUNS[0]), tmp_path, monkeypatch, keys_there=False)
    assert seen["unassigned"] == 1 and seen["ran"] == [] and seen["error"] == "FileNotFoundError"


def test_r9_the_run_says_how_it_is_doing_and_how_it_ended_without_showing_keys(tmp_path, monkeypatch):
    sys.path.insert(0, str(ROOT / "pipeline" / "remote"))
    import tell
    log = tmp_path / "draw.log"
    log.write_text("x" * 5000 + " block 3 failed at https://acct.example/r2 with key SECRETKEY: CUDA out of memory")
    monkeypatch.setenv("R2_ENDPOINT", "https://acct.example/r2"); monkeypatch.setenv("R2_SECRET_ACCESS_KEY", "SECRETKEY")
    monkeypatch.setenv("R2_ACCESS_KEY_ID", "IDKEY")
    wrote = []
    tell.main(["--run", "r-a3", "--log", str(log), "--rc", "137"], put=lambda k, o: wrote.append((k, o)))
    key, end = wrote[0]
    assert key == "runs/r-a3/ended.json" and end["rc"] == 137 and end["log_tail"].endswith("CUDA out of memory")
    assert "SECRETKEY" not in json.dumps(end) and "acct.example" not in json.dumps(end) and len(end["log_tail"]) <= 3000
    wrote.clear(); naps = []

    def flaky(k, o):
        wrote.append((k, o))
        if len(wrote) == 1:
            raise RuntimeError("storage hiccup")
    tell.main(["--run", "r-a3", "--log", str(tmp_path / "none.log"), "--watch", "60", "--beats", "3"], put=flaky, sleep=naps.append)
    assert [k for k, _ in wrote] == ["runs/r-a3/alive.json"] * 3 and [o["beat"] for _, o in wrote] == [1, 2, 3]
    assert naps == [60, 60] and wrote[0][1]["log_tail"].startswith("(no log")      # a failed write does not end the watch


def test_r10_the_proof_run_is_valid_code_that_beats_once_a_minute():
    code = Q.probe_code(20)
    compile(code, "probe", "exec")
    assert "range(20 + 1)" in code and "time.sleep(60)" in code and Q.PROBE_KEY in code and code.index("try:") < code.index("json.load")


# ---- one tick, with a stand-in colab tool and storage ----

class Store(dict):
    def get(self, key):
        v = dict.get(self, key)
        if isinstance(v, Exception):
            raise v
        return v

    def put(self, key, obj):
        self[key] = json.loads(json.dumps(obj))


class Colab:
    """Records every call. `fail` names the command that fails; `sessions` is what `usage` reports."""

    def __init__(self, tmp_path, fail=None, sessions=0, took=True, leaves=(), deaf_after_new=False):
        self.calls, self.fail, self.sessions, self.took, self.tmp = [], fail, sessions, took, tmp_path
        self.uploaded, self.leaves, self.deaf = None, leaves, deaf_after_new
        self.open = [("gpu-l4-someone-elses", "L4")]

    def __call__(self, *args, timeout=180):
        self.calls.append(args)
        cmd = args[0]
        if cmd == "sessions":
            if self.deaf and "new" in self.names[:-1]:
                return 1, "[colab] sessions failed"
            return 0, "".join(f"[?] {e} | Hardware: {h} | Shape: Standard | Variant: GPU\n" for e, h in self.open)
        if cmd == self.fail:
            if cmd == "new":
                self.open += list(self.leaves)
            return 1, f"Warning: Could not read the OAuth token from the OS keyring (x).\n[colab] {cmd} failed"
        if cmd == "usage":
            return 0, USAGE.format(n=self.sessions)
        if cmd == "new":
            (self.tmp / "sessions.json").write_text(json.dumps({"sessions": {"draw": {"name": "draw", "endpoint": "gpu-l4-abc", "token": "tok"}}}))
        if cmd == "upload":
            self.uploaded = json.loads(Path(args[3]).read_text())
        if cmd == "exec":
            return (124, Q.TOOK + "\n") if self.took else (124, "")
        return 0, "[colab] ok"

    @property
    def names(self):
        return [c[0] for c in self.calls]


def one_tick(tmp_path, monkeypatch, store=None, queue=QUEUE, **kw):
    monkeypatch.setattr(Q, "SESSIONS_FILE", tmp_path / "sessions.json")
    store, tool = Store() if store is None else store, Colab(tmp_path, **kw)
    monkeypatch.setattr(Q.time, "sleep", lambda s: None)
    act = Q.tick(queue, store, colab=tool, now=lambda: NOW, env=KEYS)
    return act, store, tool


def test_r12_a_start_makes_one_gpu_session_hands_it_the_keys_and_remembers_the_machine(tmp_path, monkeypatch):
    act, store, tool = one_tick(tmp_path, monkeypatch)
    assert act["do"] == "start" and tool.names == ["usage", "sessions", "new", "upload", "exec"]
    assert tool.calls[2] == ("new", "-s", "draw", "--gpu", "L4") and tool.calls[3][4] == Q.KEYS_AT
    assert tool.calls[4][:5] == ("exec", "-s", "draw", "--timeout", "0") and tool.uploaded == KEYS
    assert store[Q.STATE_KEY] == {"run": "a-a0", "starts": 1, "last_start": NOW, "drawn_at_first": 0, "endpoint": "gpu-l4-abc"}
    assert store[Q.LAST_KEY]["do"] == "start" and store[Q.LAST_KEY]["units"] == 1900.39
    assert "tok" not in json.dumps(store) and not any(v in json.dumps(store) for v in KEYS.values())


def test_r12_a_switched_off_queue_never_calls_colab(tmp_path, monkeypatch):
    act, store, tool = one_tick(tmp_path, monkeypatch, queue={**QUEUE, "enabled": False})
    assert act["do"] == "idle" and tool.calls == []


def test_r13_a_start_that_fails_after_the_machine_exists_gives_it_back_and_counts(tmp_path, monkeypatch):
    for kw in ({"fail": "upload"}, {"took": False}):
        act, store, tool = one_tick(tmp_path, monkeypatch, **kw)
        assert act["do"] == "wait" and tool.names[-1] == "stop" and tool.calls[-1] == ("stop", "-s", "draw")
        assert store[Q.STATE_KEY]["starts"] == 1 and store[Q.LAST_KEY]["do"] == "wait"
        assert store[Q.STATE_KEY]["last_start"] == 0 and store[Q.STATE_KEY]["endpoint"] is None     # given back: no 40 minute wait
        assert Q.decide(QUEUE, {}, store[Q.STATE_KEY], 1000, Q.time.time())["do"] == "start"          # the next check tries again


def test_r13_no_machine_available_is_not_counted_and_is_tried_again(tmp_path, monkeypatch):
    act, store, tool = one_tick(tmp_path, monkeypatch, fail="new")
    assert act["do"] == "wait" and tool.names == ["usage", "sessions", "new", "sessions", "sessions"] and Q.STATE_KEY not in store


def test_r14_only_the_queues_own_dead_machine_is_ever_given_back(tmp_path, monkeypatch):
    mine = {"run": "a-a0", "starts": 1, "last_start": NOW - 3 * 3600, "drawn_at_first": 0, "endpoint": "gpu-old"}
    store = Store({Q.STATE_KEY: mine, "runs/a-a0/progress.json": prog("drawing", age=50 * 60, now=2)})
    act, store, tool = one_tick(tmp_path, monkeypatch, store=store)
    assert tool.calls[0] == ("stop", "-s", "gpu-old") and act["do"] == "start"
    stops = [c for c in tool.calls if c[0] == "stop"]
    assert stops == [("stop", "-s", "gpu-old")] and not any("--all" in c for c in tool.calls)
    alive = Store({Q.STATE_KEY: mine, "runs/a-a0/progress.json": prog("drawing", age=60, now=2)})
    act, _, tool = one_tick(tmp_path, monkeypatch, store=alive, sessions=1)
    assert act["do"] == "wait" and tool.names == ["usage"]                       # a live run is never stopped


def test_r19_a_machine_the_person_named_is_ended_and_no_other(tmp_path, monkeypatch):
    q = {**QUEUE, "end": ["gpu-l4-someone-elses", "gpu-t4-gone", "bad name; rm"]}
    act, _, tool = one_tick(tmp_path, monkeypatch, queue=q)
    stops = [c for c in tool.calls if c[0] == "stop"]
    assert stops == [("stop", "-s", "gpu-l4-someone-elses")] and tool.names[:3] == ["sessions", "stop", "usage"]
    act, _, tool = one_tick(tmp_path, monkeypatch)                      # nothing named: nothing of anyone else's is ended
    assert "stop" not in tool.names
    act, _, tool = one_tick(tmp_path, monkeypatch, queue={**q, "enabled": False})
    assert tool.calls == []


def test_r19_a_kind_of_machine_is_ended_only_until_the_named_run_has_started(tmp_path, monkeypatch):
    q = {**QUEUE, "end_hardware_once": {"kinds": ["l4", "bad kind;"], "until_started": "a-a0"}}   # the fake account holds one L4, not ours
    act, store, tool = one_tick(tmp_path, monkeypatch, queue=q)
    assert [c for c in tool.calls if c[0] == "stop"] == [("stop", "-s", "gpu-l4-someone-elses")]
    assert tool.names[:3] == ["sessions", "stop", "usage"] and act["do"] == "start"
    assert store[Q.STATE_KEY]["run"] == "a-a0"
    act, _, tool = one_tick(tmp_path, monkeypatch, store=store, queue=q, sessions=1)              # a-a0 has started: never again
    assert "stop" not in tool.names
    act, _, tool = one_tick(tmp_path, monkeypatch, queue={**q, "end_hardware_once": {"kinds": ["L4"], "until_started": "a-a1"}})
    assert "stop" not in tool.names                                                               # not the run that is next


def test_r3_r11_a_tick_waits_when_a_session_is_open_or_anything_cannot_be_read(tmp_path, monkeypatch):
    act, _, tool = one_tick(tmp_path, monkeypatch, sessions=1)
    assert act["do"] == "wait" and "new" not in tool.names
    assert tool.names[-1] == "sessions" and "open" in act          # the report names the machines it is waiting on
    act, _, tool = one_tick(tmp_path, monkeypatch, fail="usage")
    assert act["do"] == "wait" and "new" not in tool.names
    for key in (Q.STATE_KEY, "runs/a-a1/progress.json"):
        act, _, tool = one_tick(tmp_path, monkeypatch, store=Store({key: ConnectionError("503")}))
        assert act["do"] == "wait" and "new" not in tool.names and "stop" not in tool.names


def test_output_is_made_safe_before_it_is_logged_or_stored():
    out = Q.public("me someone@example.com url?colab-runtime-proxy-token=abc123def&x=1 Authorization: Bearer zzz ok")
    assert "someone@" not in out and "abc123def" not in out and "zzz" not in out and "ok" in out
    assert "A" * 50 not in Q.public("x " + "A" * 50)


def test_the_queue_file_is_valid_and_the_workflow_cannot_run_for_a_pull_request():
    q = json.loads(Q.QUEUE.read_text())
    assert q["min_units"] >= 300 and all({"area", "angle", "max_hours"} <= set(r) for r in q["runs"])
    assert isinstance(q["enabled"], bool) and "probe" not in q or isinstance(q["probe"], int)
    wf = (ROOT / ".github" / "workflows" / "draw-queue.yml").read_text()
    assert "pull_request" not in wf and "contents: read" in wf and "steps.q.outputs.probe }}\"" not in wf


# ---- properties ----

states = st.sampled_from(["drawing", "loading model", "running", "paused", "failed", "done", None])
one = st.one_of(st.none(), st.just(Q.UNREADABLE), st.builds(
    lambda s, age, b, n: prog(s, age, b, n), states, st.integers(0, 6 * 3600), st.integers(0, 50), st.integers(0, 50)))
progs = st.fixed_dictionaries({Q.run_name(r): one for r in RUNS})
memory = st.one_of(st.just({}), st.just(Q.UNREADABLE), st.fixed_dictionaries({
    "run": st.sampled_from([Q.run_name(r) for r in RUNS]), "starts": st.integers(0, 6),
    "last_start": st.floats(NOW - 6 * 3600, NOW), "drawn_at_first": st.integers(0, 100)}))
units = st.one_of(st.none(), st.floats(0, 3000))


@given(progs, memory, units, st.booleans(), st.integers(0, 2))
def test_property_a_start_is_always_safe(progress, state, u, enabled, sessions):
    act = Q.decide({**QUEUE, "enabled": enabled}, progress, state, u, NOW, sessions)
    first = next((Q.run_name(r) for r in RUNS if (progress[Q.run_name(r)] or {}).get("state") != "done"), None)
    assert act["run"] == (first if enabled else None)           # queue order, never skipping an unfinished run
    if act["do"] == "start":
        assert enabled and sessions == 0 and (u is None or u >= 300) and state is not Q.UNREADABLE
        assert not any(p is Q.UNREADABLE or Q.live(p, NOW) for p in progress.values())      # nothing live, nothing unknown
        assert (progress[act["run"]] or {}).get("state") != "paused"                         # these records carry no limit
        assert not (state.get("run") == act["run"] and NOW - state["last_start"] < Q.GRACE_S)


@given(st.integers(1, 40))
def test_property_a_run_that_never_draws_gets_at_most_three_starts(ticks):
    s, starts, now = {}, 0, NOW
    for _ in range(ticks):
        if Q.decide(QUEUE, {"a-a0": failed_record()}, s, 1000, now)["do"] == "start":
            s, starts = Q.after_start(s, "a-a0", failed_record(), now), starts + 1
        now += 1800
    assert starts <= Q.MAX_STARTS


def test_r15_a_start_that_fails_but_left_a_machine_gives_exactly_that_machine_back(tmp_path, monkeypatch):
    act, store, tool = one_tick(tmp_path, monkeypatch, fail="new", leaves=[("gpu-l4-leftover", "L4")])
    assert act["do"] == "wait"
    assert [c for c in tool.calls if c[0] == "stop"] == [("stop", "-s", "gpu-l4-leftover")]


def test_r15_a_new_machine_of_another_kind_is_someone_elses_and_is_left_alone(tmp_path, monkeypatch):
    act, store, tool = one_tick(tmp_path, monkeypatch, fail="new", leaves=[("cpu-a-persons", "CPU")])
    assert "stop" not in tool.names


def test_r15_two_new_machines_are_not_guessed_at(tmp_path, monkeypatch):
    act, store, tool = one_tick(tmp_path, monkeypatch, fail="new", leaves=[("gpu-l4-one", "L4"), ("gpu-l4-two", "L4")])
    assert "stop" not in tool.names and "not guessing" in act["why"]


def test_r15_if_colab_will_not_list_its_machines_nothing_is_stopped_and_the_report_says_to_look(tmp_path, monkeypatch):
    act, store, tool = one_tick(tmp_path, monkeypatch, fail="new", leaves=[("gpu-l4-leftover", "L4")], deaf_after_new=True)
    assert "stop" not in tool.names and "check for one left running" in act["why"]


def test_r15_a_start_that_fails_cleanly_stops_nothing_and_says_why_without_the_runner_noise(tmp_path, monkeypatch):
    act, store, tool = one_tick(tmp_path, monkeypatch, fail="new")
    assert "stop" not in tool.names
    assert "new failed" in act["why"] and "keyring" not in act["why"]


# ---- holding the queue's machine between checks ----

class Clock:
    """Time that only moves when the holder sleeps or the stand-in exec 'runs'."""

    def __init__(self):
        self.t, self.naps = NOW, []

    def now(self):
        return self.t

    def sleep(self, s):
        self.naps.append(s); self.t += s


def holder(tmp_path, clock, drops=()):
    """A stand-in colab whose exec holds for the whole time asked, or drops after the given seconds."""
    tool, drops = Colab(tmp_path), list(drops)

    def call(*args, timeout=180):
        tool.calls.append(args)
        clock.t += drops.pop(0) if drops else timeout - 120
        return 124, "." * 10
    return tool, call


def test_r17_each_check_attaches_to_the_queues_machine_and_holds_it(tmp_path):
    clock = Clock(); tool, call = holder(tmp_path, clock); adopted = []
    ok = lambda e, n: adopted.append((e, n)) or (0, "tok")  # noqa: E731
    store = Store()
    assert "no machine" in Q.keep(store, 40, colab=call, adopt=ok, now=clock.now, sleep=clock.sleep)
    store[Q.STATE_KEY] = {"run": "a-a0", "endpoint": Q.UNNAMED}
    assert "no machine" in Q.keep(store, 40, colab=call, adopt=ok, now=clock.now, sleep=clock.sleep)
    assert adopted == [] and tool.calls == [] and Q.KEEP_KEY not in store
    store[Q.STATE_KEY] = {"run": "a-a0", "endpoint": "gpu-l4-abc"}
    note = Q.keep(store, 40, colab=call, adopt=ok, now=clock.now, sleep=clock.sleep)
    assert adopted == [("gpu-l4-abc", "keep")] and tool.calls[0][:5] == ("exec", "-s", "keep", "--timeout", "0")
    assert note == "held to the end in 1 hold(s)" and store[Q.KEEP_KEY]["endpoint"] == "gpu-l4-abc" and "tok" not in json.dumps(store)
    compile(Q.keep_code(40), "keep", "exec"); compile(Q.ADOPT, "adopt", "exec")
    assert "range(80)" in Q.keep_code(40)


def test_r17_a_hold_that_drops_early_is_taken_up_again_and_storage_trouble_never_stops_it(tmp_path):
    clock = Clock(); tool, call = holder(tmp_path, clock, drops=[300, 600]); adopted = []
    store = Store(); store[Q.STATE_KEY] = {"run": "a-a0", "endpoint": "gpu-l4-abc"}
    store.put = lambda k, v: (_ for _ in ()).throw(RuntimeError("storage down"))
    note = Q.keep(store, 40, colab=call, adopt=lambda e, n: adopted.append(e) or (0, ""), now=clock.now, sleep=clock.sleep)
    assert note == "held to the end in 3 hold(s)" and len(adopted) == 3 and len(tool.calls) == 3
    assert clock.t - NOW >= 40 * 60 and max(clock.naps) <= 30                 # never long with nothing attached

    class Deaf(Store):
        def get(self, key):
            raise RuntimeError("storage down")
    clock = Clock(); tool, call = holder(tmp_path, clock)
    assert Q.keep(Deaf(), 40, colab=call, adopt=lambda e, n: (0, ""), now=clock.now, sleep=clock.sleep) == "storage could not be read"
    assert tool.calls == [] and len(clock.naps) == 5                          # asked five times, not read as "no machine"


def test_r17_a_machine_that_is_gone_is_asked_about_twice_and_a_failing_attach_is_tried_again(tmp_path):
    store = Store(); store[Q.STATE_KEY] = {"run": "a-a0", "endpoint": "gpu-l4-abc"}
    clock = Clock(); tool, call = holder(tmp_path, clock)
    assert "no longer on the account" in Q.keep(store, 40, colab=call, adopt=lambda e, n: (3, ""), now=clock.now, sleep=clock.sleep)
    assert tool.calls == [] and clock.naps == [20]
    clock = Clock(); tool, call = holder(tmp_path, clock); tries = iter([(3, ""), (1, "net"), (0, "")])
    assert Q.keep(store, 40, colab=call, adopt=lambda e, n: next(tries), now=clock.now, sleep=clock.sleep).startswith("held to the end")
    clock = Clock(); tool, call = holder(tmp_path, clock)
    assert "could not attach" in Q.keep(store, 40, colab=call, adopt=lambda e, n: (1, "x"), now=clock.now, sleep=clock.sleep)
    assert tool.calls == [] and sum(clock.naps) <= 150


def test_r18_a_queued_redo_draws_named_blocks_again_under_its_own_name(tmp_path, monkeypatch):
    redo = {"area": "charlotte-west", "angle": 0, "name": "charlotte-west-a0-redo1", "redo": "4096_-8192, -4096_0", "max_hours": 8}
    assert Q.run_name(redo) == "charlotte-west-a0-redo1"
    seen = run_session_code(Q.launch_code(redo), tmp_path, monkeypatch)
    draw, ended = seen["ran"][2], seen["ran"][3]
    assert draw[0][2:] == ["/content/iso/pipeline/remote/colab_run.py", "--grid", "ext", "--area", "charlotte-west",
                           "--run", "charlotte-west-a0-redo1", "--angle", "0", "--max-hours", "8", "--redo=4096_-8192,-4096_0"]
    assert "--run" in ended[0] and "charlotte-west-a0-redo1" in ended[0]
    queue = {"enabled": True, "runs": [{"area": "charlotte-west", "angle": 0}, redo]}
    first_done = {"charlotte-west-a0": prog("done")}
    assert Q.decide(queue, first_done, {}, 1000, 0) == {"do": "start", "run": "charlotte-west-a0-redo1", "why": "not being drawn"}
    assert Q.decide(queue, {**first_done, "charlotte-west-a0-redo1": prog("done")}, {}, 1000, 0)["do"] == "idle"


def test_r18_a_redo_that_cannot_be_trusted_is_never_started():
    bad = [{"area": "a", "angle": 0, "redo": "0_0"},                                  # no name of its own
           {"area": "a", "angle": 0, "name": "a-a0", "redo": "0_0"},                   # the first drawing's own name
           {"area": "a", "angle": 0, "name": "a-a0-redo1", "redo": "0_0; rm -rf /"},   # not a list of blocks
           {"area": "a", "angle": 0, "name": "a-a0-redo1", "redo": ""},
           {"area": "a", "angle": 0, "name": "x y"}]                                   # a name that is not a plain word
    for r in bad:
        assert Q.decide({"enabled": True, "runs": [r]}, {}, {}, 1000, 0)["do"] == "idle", r
        assert Q.decide({"enabled": True, "runs": [r, RUNS[2]]}, {}, {}, 1000, 0)["run"] == "b-a0", r

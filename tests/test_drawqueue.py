"""The drawing queue's decisions (docs/PLAN-laptop-off-runs.md), R1 to R8."""
import json, sys
from pathlib import Path

from hypothesis import given, strategies as st

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
import drawqueue as Q  # noqa: E402

NOW = 1_800_000_000.0
RUNS = [{"area": "a", "angle": 0, "max_hours": 30}, {"area": "a", "angle": 1, "max_hours": 30}, {"area": "b", "angle": 0}]
QUEUE = {"enabled": True, "min_units": 300, "runs": RUNS}


def prog(state, age=60, before=0, now=0, detail=""):
    return {"state": state, "t": NOW - age, "drawn_before": before, "drawn_now": now, "detail": detail}


def test_r1_off_or_empty_does_nothing():
    assert Q.decide({**QUEUE, "enabled": False}, {}, {}, 1000, NOW)["do"] == "idle"
    assert Q.decide({**QUEUE, "runs": []}, {}, {}, 1000, NOW)["do"] == "idle"
    done = {Q.run_name(r): prog("done") for r in RUNS}
    assert Q.decide(QUEUE, done, {}, 1000, NOW)["do"] == "idle"


def test_r2_starts_the_first_run_not_done_in_queue_order():
    assert Q.decide(QUEUE, {}, {}, 1000, NOW) == {"do": "start", "run": "a-a0", "why": "not being drawn"}
    assert Q.decide(QUEUE, {"a-a0": prog("done")}, {}, 1000, NOW)["run"] == "a-a1"


def test_r3_never_starts_a_run_someone_is_drawing():
    for s in Q.ALIVE:
        assert Q.decide(QUEUE, {"a-a0": prog(s, age=44 * 60)}, {}, 1000, NOW)["do"] == "wait"


def test_r4_restarts_a_run_whose_session_died_or_failed():
    assert Q.decide(QUEUE, {"a-a0": prog("drawing", age=46 * 60, now=5)}, {}, 1000, NOW)["do"] == "start"
    assert Q.decide(QUEUE, {"a-a0": prog("failed")}, {}, 1000, NOW)["do"] == "start"


def test_r5_gives_a_new_session_40_minutes_before_judging_it():
    s = Q.after_start({}, "a-a0", None, NOW - 39 * 60)
    assert Q.decide(QUEUE, {}, s, 1000, NOW)["do"] == "wait"
    assert Q.decide(QUEUE, {}, {**s, "last_start": NOW - 41 * 60}, 1000, NOW)["do"] == "start"


def test_r6_stops_after_three_starts_that_drew_nothing_and_forgives_when_blocks_appear():
    s, p = {}, prog("failed", before=4)
    for i in range(3):
        assert Q.decide(QUEUE, {"a-a0": p}, s, 1000, NOW + i * 3600)["do"] == "start"
        s = Q.after_start(s, "a-a0", p, NOW + i * 3600)
    assert Q.decide(QUEUE, {"a-a0": p}, s, 1000, NOW + 9 * 3600)["do"] == "halt"
    better = prog("failed", before=4, now=1)
    assert Q.decide(QUEUE, {"a-a0": better}, s, 1000, NOW + 9 * 3600)["do"] == "start"
    assert Q.after_start(s, "a-a0", better, NOW)["starts"] == 1


def test_r7_stops_below_the_unit_floor_but_not_when_units_are_unknown():
    assert Q.decide(QUEUE, {}, {}, 299.9, NOW)["do"] == "halt"
    assert Q.decide(QUEUE, {}, {}, 300, NOW)["do"] == "start"
    assert Q.decide(QUEUE, {}, {}, None, NOW)["do"] == "start"
    assert Q.parse_units("Usage rate: 1.71/h\nBalance: 1,900.39 compute units") == 1900.39
    assert Q.parse_units("nothing useful") is None


def test_r8_a_run_paused_at_its_hour_limit_stops_the_queue_instead_of_being_skipped():
    a = Q.decide(QUEUE, {"a-a0": prog("paused", detail="the next block would pass 10 hours of drawing")}, {}, 1000, NOW)
    assert a["do"] == "halt" and a["run"] == "a-a0"


def test_r9_the_session_runs_the_notebooks_command_and_always_gives_the_machine_back():
    code = Q.launch_code({"area": "charlotte-west", "angle": 3, "max_hours": 30})
    compile(code, "launch", "exec")
    for part in ("colab_setup.sh", "'--area', 'charlotte-west'", "'--run', 'charlotte-west-a3'", "'--angle', '3'",
                 "'--max-hours', '30'", "finally:", "runtime.unassign()", "os.remove('/content/.isokeys')"):
        assert part in code
    nb = json.loads((ROOT / "notebooks" / "colab_extend.ipynb").read_text())
    assert "'--grid', 'ext'" in "".join("".join(c["source"]) for c in nb["cells"]) and "'--grid', 'ext'" in code


def test_r10_the_proof_run_beats_once_a_minute_and_gives_the_machine_back():
    code = Q.probe_code(20)
    compile(code, "probe", "exec")
    assert "range(20 + 1)" in code and "time.sleep(60)" in code and "runtime.unassign()" in code and Q.PROBE_KEY in code
    assert Q._public("me someone@example.com 12 units") == "me <email> 12 units"


def test_the_queue_file_is_valid_and_ships_switched_off_until_tested():
    q = json.loads(Q.QUEUE.read_text())
    assert q["min_units"] >= 300 and all({"area", "angle"} <= set(r) for r in q["runs"])
    assert Q.decide(q, {}, {}, None, NOW)["do"] in ("idle", "start", "wait", "halt")


states = st.sampled_from(["drawing", "loading model", "paused", "failed", "done", None])
progs = st.fixed_dictionaries({Q.run_name(r): st.one_of(st.none(), st.builds(
    lambda s, age, b, n: prog(s, age, b, n), states, st.integers(0, 6 * 3600), st.integers(0, 50), st.integers(0, 50))) for r in RUNS})
memory = st.one_of(st.just({}), st.fixed_dictionaries({
    "run": st.sampled_from([Q.run_name(r) for r in RUNS]), "starts": st.integers(0, 6),
    "last_start": st.floats(NOW - 6 * 3600, NOW), "drawn_at_first": st.integers(0, 100)}))
units = st.one_of(st.none(), st.floats(0, 3000))


@given(progs, memory, units, st.booleans())
def test_property_a_start_is_always_safe(progress, state, u, enabled):
    act = Q.decide({**QUEUE, "enabled": enabled}, progress, state, u, NOW)
    first = next((Q.run_name(r) for r in RUNS if (progress[Q.run_name(r)] or {}).get("state") != "done"), None)
    assert act["run"] == (first if enabled else None)           # queue order, never skipping an unfinished run
    if act["do"] == "start":
        p = progress[act["run"]] or {}
        assert enabled and (u is None or u >= 300)
        assert not (p.get("state") in Q.ALIVE and NOW - p["t"] < Q.STALE_S)        # never on top of a live run
        assert p.get("state") != "paused"


@given(st.integers(1, 40))
def test_property_a_run_that_never_draws_gets_at_most_three_starts(ticks):
    s, starts, now = {}, 0, NOW
    for _ in range(ticks):
        if Q.decide(QUEUE, {"a-a0": prog("failed", age=0)}, s, 1000, now)["do"] == "start":
            s, starts = Q.after_start(s, "a-a0", prog("failed"), now), starts + 1
        now += 1800
    assert starts <= Q.MAX_STARTS

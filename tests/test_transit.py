"""The bus timetable builder (pipeline/transit.py): stops without a time of their own."""
import sys
from pathlib import Path

from hypothesis import given, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
import transit as T  # noqa: E402


def test_stops_between_timepoints_get_their_time_by_distance():
    stops = [(1, 100, 130, 0.0, "a"), (2, None, None, 250.0, "b"), (3, None, None, 500.0, "c"), (4, 330, 330, 1000.0, "d")]
    assert T.timed(stops) == [(1, 100, 130, 0.0, "a"), (2, 180, 180, 250.0, "b"), (3, 230, 230, 500.0, "c"), (4, 330, 330, 1000.0, "d")]


def test_stops_outside_the_timed_stretch_are_dropped_and_a_trip_with_no_times_is_empty():
    stops = [(1, None, None, 0.0, "a"), (2, 60, 60, 100.0, "b"), (3, 120, 120, 200.0, "c"), (4, None, None, 300.0, "d")]
    assert [x[4] for x in T.timed(stops)] == ["b", "c"]
    assert T.timed([(1, None, None, 0.0, "a")]) == []
    assert T.timed([]) == []


@given(st.lists(st.tuples(st.integers(0, 600), st.floats(0, 2000), st.booleans()), min_size=2, max_size=30))
def test_times_never_run_backwards_and_a_fully_timed_trip_is_left_alone(steps):
    t = d = 0
    full, sparse = [], []
    for k, (dt, dd, has) in enumerate(steps):
        t += dt; d += dd
        full.append((k, t, t, d, str(k)))
        sparse.append(full[-1] if has or k in (0, len(steps) - 1) else (k, None, None, d, str(k)))
    assert T.timed(full) == full
    got = T.timed(sparse)
    assert len(got) == len(sparse) and [x[3] for x in got] == [x[3] for x in sparse]
    assert all(a[1] <= b[1] for a, b in zip(got, got[1:]))
    assert all(g[1] == s[1] for g, s in zip(got, sparse) if s[1] is not None)

# The drawing queue

`draw-queue.json` is the list of sides the queue draws on Colab, in order, with nobody's laptop on. How it works and
its rules: [`docs/PLAN-laptop-off-runs.md`](../docs/PLAN-laptop-off-runs.md).

- `enabled`: `false` stops the queue from starting anything (a side already drawing carries on).
- `min_units`: the queue stops itself when the Colab balance falls below this.
- `runs`: one entry per side, `{"area", "angle", "max_hours"}`. The run is called `<area>-a<angle>`. Add new sides
  at the end; the queue draws them top to bottom and skips the ones that report done.
- The queue checks about every half hour by itself while it is switched on. Merging any change in this folder
  makes it check at once, and restarts the half-hourly checks if they ever stop.
- What the queue last decided: `runs/draw-queue/last.json` in the public bucket. Each side's progress:
  `runs/<area>-a<angle>/progress.json`. A queued run also writes `alive.json` there each minute (memory, GPU, last log
  lines) and `ended.json` when the drawing command returns: quiet `alive.json` and no `ended.json` means Colab took
  the machine.
- The queue only draws. The tiles job, deploy and browser check after each side belong to whoever queued it.
- `"beside_other_sessions": 1` lets the queue draw beside one other Colab session (a side being drawn in the
  browser): it starts the first listed run that nobody is drawing. Leave it out or set 0 to make the queue wait
  whenever anything else is open on the account. Never start by hand a side the queue is drawing.
- To draw named blocks of a side again (a drawing that came out wrong), add an entry with a redo list and a name
  of its own: `{"area": "charlotte-west", "angle": 0, "name": "charlotte-west-a0-redo1", "redo": "4096_-8192,-4096_0",
  "max_hours": 8}`. The name must not be the side's first run name (`<area>-a<angle>`); an entry that breaks these
  rules is skipped. How a redo behaves: docs/learnings/tile-drawing.md, last section.
- When the queue waits because some other Colab machine is open on the account, `runs/draw-queue/last.json` lists
  the open machines under `"open"`, so one can tell a browser tab from a machine left behind.
- `"end": ["<machine name>"]` ends exactly those machines (names as listed under `"open"`) at the next check, if
  they are open. Only with the person's yes for that machine: whatever runs on it is lost. Remove the name afterwards.
- `"end_hardware_once": {"kinds": ["T4"], "until_started": "<run>"}` ends every open machine of those kinds at each
  check, only until that run has been started, for a session that keeps coming back under new names (2027-01-02).
  Same rule: only with the person's yes for that one time. Remove it afterwards.
- While the queue has a machine, a `keep` job on GitHub stays attached to it (Colab takes back a machine nothing
  is attached to after about 20 minutes). What it last did: `runs/draw-queue/keep.json`.

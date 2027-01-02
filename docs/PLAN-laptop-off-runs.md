# Plan: drawing runs that need no laptop

## Status (2027-01-01)
- **Proven: a side draws from start to finish with no laptop.** Colchester view 0, started by the queue on
  2026-12-31 at 6:25 PM Eastern, drew all 44 blocks in 12.46 hours and ended by itself (`ended.json`, rc 0) with
  no browser and no Mac. The queue then moved on to the next entry without anyone touching it.
- **Why earlier queued runs stopped, and the fix.** Colab takes a machine back about 20 minutes after the last
  thing attached to it leaves, even while it is drawing (two L4 runs went silent at minute 20 with memory and GPU
  healthy; the CPU proof R10 only ever ran 20 minutes; Chrome runs live because a tab stays attached). Fix (R17):
  after every check a `keep` job attaches to the queue's machine again and holds it until the next check's job
  takes over. A tool attached to a second, idle kernel is enough for Colab. What it did last:
  `runs/draw-queue/keep.json`.
- **Other things the first night showed.** A new machine once printed nothing for two minutes and a good start was
  thrown away: the wait is now five minutes, and a start that was given back is tried again at the next check
  instead of after 40 minutes (it still counts toward the three fruitless starts). Three starts in a row that draw
  nothing halt the queue until `runs/draw-queue/state.json` is deleted. Two GPU machines at once are refused on
  this account ("too many active sessions"), so the queue and a Chrome run exclude each other.
- **Still open.** Each hold leaves a small idle kernel on the machine (free memory fell from 35 to 29 GB in the
  first 2.5 hours, no harm over 12.5 hours; watch it on a 30-hour side). A machine whose name Colab did not give
  is never held. The sign-in stored in `COLAB_CLI_TOKEN` will expire one day: the checks then fail with a sign-in
  error and Morgan repeats the one-time sign-in.
- **Drawing beside the browser (2026-12-30 evening).** Charlotte's view 3 went back to Chrome so it would not
  wait on the diagnosis. So that the queue can still prove itself, `"beside_other_sessions": 1` lets it draw the
  next side nobody is drawing (Colchester view 0) at the same time (R16). Whether Colab gives this account two L4
  sessions at once is not known yet; a refusal is just another "try again".
- **Getting an L4 from the tool is hit and miss.** Tries on 2026-12-29 at 6:20 and 6:32 PM and on 2026-12-30 at
  3:21 PM were refused ("HTTP 503 while allocating L4", each after the tool's own retries); the try at 3:51 PM got
  one. Same tool version (0.8.1), same account, nothing left running after the refusals, no units spent on them.
  The tool's issue list (googlecolab/google-colab-cli issues 273, 282, 398, read 2026-12-29) has many paid
  accounts reporting these refusals for L4, A100 and G4, unanswered by Google. So a refusal means "try again at
  the next check", which the queue already does: refused starts are not counted against a run. Expect a start to
  take anything from one check to several hours.
- **If refusals ever last a day:** start the side in Chrome as before (tell this plan's thread first; the queue
  waits while it sees another session). Not chosen: an unmerged outside copy of the tool that uses Google's newer
  Colab API (unreviewed code holding Morgan's sign-in, plus a Google Cloud project); ask Morgan before going
  there. Not viable: a T4 (15 GB; the drawing model is staged for an L4's 23 GB).
- **Not settled:** whether a run started in Chrome survives the browser closing (Colab's "background execution").
  View 2 finished in Chrome on 2026-12-30 while the Mac may already have been asleep; nobody recorded when.
- **Built:** the queue's decisions (`pipeline/drawqueue.py`, tests R1 to R14), the half-hourly
  workflow (`.github/workflows/draw-queue.yml`) and an empty run list (`queue/draw-queue.json`, `"enabled": false`).
- **Proven (R10, 2026-12-29):** a Colab session keeps running with nothing attached. The proof session was started
  from GitHub at 4:58 PM Eastern, the workflow left two minutes later, and the session wrote all 20 one-minute
  heartbeats on its own (the last one 18 minutes after GitHub had gone). It ran beside the live Charlotte side
  without disturbing it. Not measured: how long Colab lets one session live; the queue's restart rule covers that.
- **Sign-in done (2026-12-29):** Morgan signed in on his Mac; the GitHub secret `COLAB_CLI_TOKEN` holds it. The grant
  covers Colab, Google Cloud, name and e-mail, and Drive files the tool itself creates.
- **Stubbed / out of scope:** the queue only draws. The tiles job, deploy and browser check after each side stay
  with the town threads. 

## Why
Runs were started by clicking through the Colab notebook in Morgan's Chrome, so the Mac had to stay awake for days
and every new side waited for someone to press Run all. Morgan (2026-12-29): "Figure out how to keep these running
in the background so I don't have to keep my laptop on."

## What was checked (2026-12-29)
- Colab's browser "background execution" is on Morgan's Google AI plan, but Google publishes no time limit for that
  plan (its FAQ: 12 hours in general, 24 on Pro+ with units). A Charlotte side takes 22 to 23 hours, and the next
  run would still need a browser. Not enough alone.
- Google's official Colab CLI (`google-colab-cli`, github.com/googlecolab/google-colab-cli) starts GPU sessions and
  runs code from a terminal. Its docs say a session stays alive while its kernel is busy, with nothing attached.
  It signs in once in a browser; the token refreshes itself afterwards.
- This repo is public (free scheduled workflows) and already holds the storage keys as Actions secrets.

## How it works
Every half hour GitHub runs `python3 pipeline/drawqueue.py tick`:
1. Read `queue/draw-queue.json`, each queued run's `runs/<area>-a<view>/progress.json`, and the queue's own memory
   (`runs/draw-queue/state.json`) from storage, with the storage keys.
2. If the queue's own earlier machine is no longer drawing, give exactly that machine back.
3. Ask Colab for the units left and how many sessions are open (`colab usage`).
4. `decide()` picks the first run not done and answers idle, wait, halt or start. In doubt it waits.
5. On start: a fresh L4 session through the CLI runs the same command as `notebooks/colab_extend.ipynb`, then the
   workflow leaves. The session gives its machine back when the run ends, whatever happens.
6. The decision is written to `runs/draw-queue/last.json` (public). A halt turns the workflow red.

To queue work, add `{"area": "<piece in pipeline/ext.py>", "angle": 0..3, "max_hours": 30}` to `runs`, in order.
To stop everything, set `"enabled": false`. After a halt for "three starts drew nothing", delete
`runs/draw-queue/state.json` in the bucket to let it try again.

## Requirements (tests in `tests/test_drawqueue.py`)
- R1 Switched off, empty or all drawn: do nothing, and never call Colab.
- R2 Start the first run not done, in the file's order.
- R3 Never start while any queued run is being drawn (progress newer than 45 minutes) or any other Colab session
  is open on the account, whether the queue or a person started it.
- R4 Restart a run whose session died or failed; finished blocks are skipped by the run itself.
- R5 Give a new session 40 minutes before judging it.
- R6 Three starts in a row that draw nothing stop the queue; drawn blocks reset the count, also after a crash
  (`colab_run.py` keeps the counts in its failure record).
- R7 Stop below the unit floor (300, Morgan 2026-12-29).
- R8 A run paused at its hour limit stops the queue, never skipped, until the queue file allows more hours than
  the run was given (`colab_run.py` writes `max_hours` into progress).
- R9 The session runs the notebook's command, deletes its keys file, and always gives the machine back.
- R10 Proof run: a CPU session writes a heartbeat to `runs/draw-queue/probe.json` each minute for 20 minutes after
  the tool has left. Set `"probe": 20` in the queue file on main to run it once, then remove it.
- R11 Storage or Colab that fails to answer is never read as "nothing there": wait.
- R12 A start makes one GPU session, hands it the keys, and remembers which machine it is. No key or token is
  written to storage or the log (`public()` hides e-mail addresses, tokens and long opaque strings).
- R13 A start that fails after the machine exists gives it back at once and counts; no machine available is not
  counted and is tried again next time.
- R14 The queue only ever gives back its own machine, by its saved name, and never a live run.
- Property tests: a start is never on top of a live run or an unknown, never with another session open, never
  below the floor, never inside the grace period, never out of order; a run that never draws gets at most three
  starts.
- R15 A start that fails gives back the machine it left behind (a request that timed out can still have made
  one): only a machine of the kind asked for that was not there before, and only if there is exactly one. A
  person who opens an L4 session by hand during a failing start could still be mistaken for it, so do not open
  Colab sessions by hand on this account while the queue is on. What the queue reports about a failure leaves out the runner's keyring warnings.
- R16 Opt-in, `"beside_other_sessions": N` in the queue file: the queue may start a run nobody is drawing while
  up to N other sessions are open (a person drawing another side in the browser). It skips runs being drawn by
  others, never has two of its own at once, and the unit floor and start limits still hold.
- R17 After every check, a holder attaches to the queue's own machine (by its saved name, from any computer) and
  stays attached until the next check's holder replaces it. No machine, or a machine that is gone: it does nothing.
- R18 A queue entry may be a redo: `"redo": "x_y,x_y"` with a `"name"` of its own draws those blocks of that side
  again in place (colab_run.py `--redo`). A redo with no name of its own, the first drawing's name, or a list that is
  not only blocks is skipped, never started.
- R19 `"end": ["<machine name>"]` in the queue file ends exactly those machines at the next check, if open, and no
  other. Used 2027-01-02 on Morgan's "End it" for an unknown T4 session that blocked the queue for hours (the queue
  only opens L4; `last.json` lists the open machines under `"open"` when it waits on one). Test: R19 in tests/test_drawqueue.py.
  Naming it missed: the T4 came back under a new name at every check (four names in five hours), most likely a
  Colab tab that keeps reconnecting. On Morgan's "Once, to start Colchester" the queue file carries
  `"end_hardware_once"`: any T4 is ended until colchester-a2 has started, then never again. A standing rule was not approved.
  Result: the 15:08 UTC check ended the T4, two L4 requests got HTTP 503, the third (15:46 UTC) started
  colchester-a2, which drew its first block by 15:57. The rule is out of the queue file again. If the T4's source is
  not closed, the same block returns when this side ends.

## Open points
- Others report that a refused GPU start can leave a paid machine running that the tool's list shows only some
  30 seconds later (issue 398). The queue looks at 0 and 20 seconds. Before switching the queue back on, add a
  later look (60 seconds) and compare the units balance on the next check.
- After the proof nobody looked at Colab's session list, so "the session gave its machine back at the end" rests on
  the code (`runtime.unassign()`, the same call the notebook uses). The first tick with the queue on shows the
  count of open sessions in `runs/draw-queue/last.json`: check it there.
- Who GitHub e-mails when the workflow turns red is not confirmed; until it is, the threads read
  `runs/draw-queue/last.json`.
- GitHub's own timer (`schedule`) did not fire once between 2:31 PM and 6:20 PM Eastern on 2026-12-29, queue on or
  off. The workflow now asks for its own next check 25 minutes after each one (`again` job); the timer stays as a
  second chance. If the chain ever stops (a check that crashes before it can ask), any merge under `queue/`
  restarts it. Cost: one idle GitHub runner while the queue is on, free on a public repo.
- After the queue stops itself (three starts with no progress, or low units) the half-hourly checks stop too. To
  restart: fix the cause, then merge any change under `queue/`.
- GitHub switches off scheduled workflows in a repo with no activity for 60 days.
- Review of slice 1 (2026-12-29, independent reviewer): nine findings, all fixed in this slice except the two above.

## Morgan's decisions (2026-12-29)
Yes to: build the queue; the one-time sign-in stored as a GitHub secret (it lets this repo use Colab and Google
Cloud on that account; revoke at myaccount.google.com/permissions); queued sides draw to the end with no 10-hour
check-in, and the queue stops below 300 units.

## Slices
1. Decisions, tests, workflow, switched off. (this PR)
2. Sign-in, proof run on a CPU session beside the live Charlotte run, fix what it shows.
3. First real side through the queue, watched; then hand the run list to the town threads.

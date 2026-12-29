# Plan: drawing runs that need no laptop

## Status (2026-12-29)
- **Built, switched off:** the queue's decisions (`pipeline/drawqueue.py`, tests R1 to R10), the half-hourly
  workflow (`.github/workflows/draw-queue.yml`) and an empty run list (`queue/draw-queue.json`, `"enabled": false`).
- **Not yet proven (R10):** that a Colab session keeps running after the command-line tool disconnects, and how long
  Colab lets one session live. The proof run answers the first; the queue's restart rule covers the second.
- **Waiting on Morgan:** the one-time Google sign-in, stored as the GitHub secret `COLAB_CLI_TOKEN` (OWED.md).
- **Stubbed / out of scope:** the queue only draws. The tiles job, deploy and browser check after each side stay
  with the town threads. `colab usage` output is parsed by a guess until the proof run shows its real text.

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
1. Read `queue/draw-queue.json` and each queued run's `runs/<area>-a<view>/progress.json` from the public bucket.
2. `decide()` picks the first run not done and answers idle, wait, halt or start.
3. On start: a fresh L4 session through the CLI runs the same command as `notebooks/colab_extend.ipynb`, then the
   workflow leaves. The session gives its machine back when the run ends.
4. The decision is written to `runs/draw-queue/last.json`. A halt turns the workflow red, which emails Morgan.

To queue work, add `{"area": "<piece in pipeline/ext.py>", "angle": 0..3, "max_hours": 30}` to `runs`, in order.
To stop everything, set `"enabled": false`.

## Requirements (tests in `tests/test_drawqueue.py`)
- R1 Switched off, empty or all drawn: do nothing.
- R2 Start the first run not done, in the file's order.
- R3 Never start a run someone is drawing (progress newer than 45 minutes), whether the queue or a person started it.
- R4 Restart a run whose session died or failed; finished blocks are skipped by the run itself.
- R5 Give a new session 40 minutes before judging it.
- R6 Three starts in a row that draw nothing stop the queue; drawn blocks reset the count.
- R7 Stop below the unit floor (300, Morgan 2026-12-29).
- R8 A run paused at its hour limit stops the queue; it is never skipped.
- R9 The session runs the notebook's command and always gives the machine back.
- R10 Proof run: a CPU session writes a heartbeat to `runs/draw-queue/probe.json` each minute for 20 minutes after
  the tool has left. Set `"probe": 20` in the queue file on main to run it once, then remove it.
- Property tests: a start is never on top of a live run, never below the floor, never out of order, and a run that
  never draws gets at most three starts.

## Morgan's decisions (2026-12-29)
Yes to: build the queue; the one-time sign-in stored as a GitHub secret (it lets this repo use Colab and Google
Cloud on that account; revoke at myaccount.google.com/permissions); queued sides draw to the end with no 10-hour
check-in, and the queue stops below 300 units.

## Slices
1. Decisions, tests, workflow, switched off. (this PR)
2. Sign-in, proof run on a CPU session beside the live Charlotte run, fix what it shows.
3. First real side through the queue, watched; then hand the run list to the town threads.

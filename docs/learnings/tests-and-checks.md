# Tests and the automatic checks

What was learned speeding up the checks in December 2026.

## Where the time goes

- The 39 browser tests in `tests/viewer.test.mjs` were about 105 of the 120 seconds of `npm test`. They wait on a page far more than they compute (17 s of processor time in 2 minutes), so running them side by side is nearly free. The other 72 JavaScript tests take about 5 seconds together, the 116 Python tests about 45 seconds on one core.
- The JavaScript and Python tests share nothing. The Python tests pass in a clean checkout with nothing built, and in any order across cores (`pytest -n auto`).

## How the checks are split

- On GitHub: one `python` job and four `js` jobs. Each `js` job runs one share of the browser tests (`TEST_SHARD=k/4`); the quick tests ride along with share 1. A check went from 3 min 20 s to about 1 min 20 s.
- `npm test` on your own machine runs two shares side by side. `VIEWER_SHARDS=1 npm test` runs them in one piece. `node --test tests/*.test.mjs` still runs everything, unsplit.
- A share keeps every Nth test by the order the tests are written in the file (`tests/helpers/shard.mjs`). `scripts/test-js.mjs` fails a run in which a share skipped anything, ran a different number of tests than it kept, or, when all shares run on one machine, the shares do not add up to every test once. On GitHub the share count comes from the length of the `share` list in the workflow, so the list is the only place to change it.
- Because of the wrapper, a failing browser test reports its location as `tests/helpers/shard.mjs`. The real line is in the stack just below it.

## Things that bit

- **Four browsers on one four-core machine is not four times faster and is riskier.** Each share took about 50 s instead of 25 s, and under load a test that hovers a moving plane missed it. One machine per share has no such contention. If you raise the local share count, expect timing-sensitive tests (anything after a fixed `waitForTimeout`) to be the first to fail.
- **`playwright install --with-deps` is the step that stalls.** It refetches system packages from the Ubuntu mirror: usually 15 s, but 3 to 4 minutes on 2 of 89 runs, and again on the first split run. The GitHub machines already have what Chromium needs, so the workflow starts Chromium once and only fetches packages if that fails. More machines means more chances to hit a slow step like this, so remove such steps before splitting.
- **Tests that return early when a file is missing can never fail.** Two tests looked for a picture in one old session's scratch folder and returned when it was not there, so they passed everywhere and tested nothing (deleted Dec 2026). If a test needs a real picture, commit a small one under `tests/` or build it in the test.
- The checks were healthy before this: 89 runs in 30 days, one failure, and that one caught a real mistake. Ten full local runs in a row found no flaky test.

## Next speedups, if wanted

- The fixed sleeps after `goTo()` in `tests/viewer.test.mjs` (1.5 s each, about ten of them) wait out a 1.1 s fly animation. The night test's `jump` helper already avoids this with `map.stop()` and `setView(..., { animate: false })`.
- `tests/test_tiles_job.py` encodes fresh 4096 x 4096 PNGs for every test; caching the encoded bytes would cut most of the Python time.
- The search tests answer the Nominatim service themselves with `page.route` (since 2026-12-27). Before that the one search test called the live service and passed with a warning when it was unreachable, so a broken search could not fail it.

## Cleaning up without changing anything (Dec 2026)

- Prove a pipeline clean-up by running old against new, not by reading. `geo.build()` reproduces the committed `data/grid.json` byte for byte offline, so `pipeline/geo.py` is safe to refactor. `pipeline/amtrak.py` can be compared on the same day's feed before and after. For pure functions such as `pipeline/water.py`, load the old file from git beside the new one and compare outputs on random inputs.
- `pipeline/labels.py`, `streetlife.py` and `buildings.py` cannot be re-run offline: their download cache (`runs/labels-cache`) is not in the repo, and a fresh download would not reproduce the committed files. Leave their repeated code alone until a copy of that cache is kept somewhere.
- "Is this file missing?" must be asked of the error's code (`_missing(e)` in `pipeline/job.py`), never by looking for "404" in its text: a dropped connection can carry "404" in a byte count or a host name, and the job then treats a real failure as "not drawn yet".
- Browser tests run at device pixel ratio 1 and do not look at focus outlines, so a canvas-scale or CSS-order change cannot turn a test red. Do not merge code there on the strength of a green run.
- A test that imports the code's own helper as its yardstick proves nothing about that helper. When tests share a helper with the code, pin the helper with a few known answers first.
- `rg` skips `.github` unless given `--hidden`: use it when checking who still calls something.

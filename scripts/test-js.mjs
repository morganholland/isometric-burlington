#!/usr/bin/env node
// Runs the JavaScript tests. The browser tests (tests/viewer.test.mjs) spend most of their time waiting on
// a page, so they run as several shares side by side, each with its own browser and its own port; the quick
// tests run beside them. Fails if any share fails, or if the shares do not add up to every browser test once.
// VIEWER_SHARDS=1 runs the browser tests in one piece, as before.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const SHARDS = Math.max(1, +(process.env.VIEWER_SHARDS || 4));
const VIEWER = 'tests/viewer.test.mjs';
const quick = fs.readdirSync('tests').filter(f => f.endsWith('.test.mjs')).map(f => `tests/${f}`).filter(f => f !== VIEWER).sort();

function run(label, files, env = {}) {
  return new Promise(resolve => {
    const t0 = Date.now(), child = spawn(process.execPath, ['--test', ...files], { env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ label, code, out, secs: (Date.now() - t0) / 1000 }));
  });
}
const count = (out, what) => +(new RegExp(`^# ${what} (\\d+)$`, 'm').exec(out)?.[1] ?? NaN);

const jobs = [run('quick tests', quick)];
for (let k = 1; k <= SHARDS; k++) {
  jobs.push(run(`browser tests ${k}/${SHARDS}`, [VIEWER], { TEST_SHARD: `${k}/${SHARDS}`, VIEWER_PORT: String(4817 + k) }));
}
const results = await Promise.all(jobs);

let failed = false, tests = 0, pass = 0, kept = 0;
const totals = new Set();
for (const r of results) {
  process.stdout.write(`\n##### ${r.label} (${r.secs.toFixed(0)}s, exit ${r.code})\n${r.out}`);
  if (r.code !== 0) failed = true;
  tests += count(r.out, 'tests'); pass += count(r.out, 'pass');
  if (count(r.out, 'fail') !== 0 || count(r.out, 'cancelled') !== 0 || count(r.out, 'skipped') !== 0) failed = true;
  const m = /shard \d+\/\d+ kept (\d+) of (\d+)/.exec(r.out)   // node prints it as a TAP comment;
  if (r.label.startsWith('browser')) {
    if (!m) { failed = true; console.error(`${r.label}: did not say how many tests it kept`); continue; }
    kept += +m[1]; totals.add(+m[2]);
    if (count(r.out, 'tests') !== +m[1]) { failed = true; console.error(`${r.label}: kept ${m[1]} tests but ran ${count(r.out, 'tests')}`); }
  }
}
const total = [...totals][0];
if (totals.size !== 1 || kept !== total || !(total > 0)) {
  failed = true; console.error(`browser tests: the shares ran ${kept} tests between them, the file has ${[...totals].join(' or ') || 'an unknown number'}`);
}
if (!(tests > 0) || tests !== pass) failed = true;
console.log(`\n# all JavaScript tests: ${pass} of ${tests} passed (${total} browser tests in ${SHARDS} shares)${failed ? ' — FAILED' : ''}`);
process.exit(failed ? 1 : 0);

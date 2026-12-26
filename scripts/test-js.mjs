#!/usr/bin/env node
// Runs the JavaScript tests. The browser tests (tests/viewer.test.mjs) spend most of their time waiting on
// a page, so they run as several shares, each with its own browser, its own port and every Nth test.
//   npm test                    two shares side by side on this machine, beside the quick tests
//   VIEWER_SHARDS=1 npm test    the browser tests in one piece, as they always ran
//   TEST_SHARD=2/4 npm test     only that share (GitHub runs four machines, one share each; the quick
//                               tests ride along with share 1)
// Fails if any share fails, skips or runs a different number of tests than it kept, and, when all the
// shares run here, unless they add up to every browser test exactly once.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const only = /^(\d+)\/(\d+)$/.exec(process.env.TEST_SHARD || '');
if (process.env.TEST_SHARD && !only) { console.error(`TEST_SHARD must look like 2/4, got "${process.env.TEST_SHARD}"`); process.exit(1); }
const SHARDS = only ? +only[2] : Math.max(1, +(process.env.VIEWER_SHARDS || 2));
const mine = only ? [+only[1]] : Array.from({ length: SHARDS }, (_, i) => i + 1);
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

const jobs = mine.includes(1) ? [run('quick tests', quick, { TEST_SHARD: '' })] : [];
for (const k of mine) {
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
if (totals.size !== 1 || !(total > 0) || !(kept > 0) || (!only && kept !== total)) {
  failed = true; console.error(`browser tests: the shares here ran ${kept} tests between them, the file has ${[...totals].join(' or ') || 'an unknown number'}`);
}
if (!(tests > 0) || tests !== pass) failed = true;
console.log(`\n# all JavaScript tests: ${pass} of ${tests} passed (${kept} of ${total} browser tests here, ${mine.length} of ${SHARDS} shares)${failed ? ' — FAILED' : ''}`);
process.exit(failed ? 1 : 0);

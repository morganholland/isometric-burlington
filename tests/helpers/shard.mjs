// Lets one slow test file be run as several processes side by side, each taking its share of the tests.
// TEST_SHARD="2/4" keeps every fourth test starting with the second; unset keeps them all, so
// `node --test tests/*.test.mjs` still runs everything. The runner (scripts/test-js.mjs) adds up what
// each share says it kept and fails unless every test ran in exactly one of them.
export function shardTest(test, spec = process.env.TEST_SHARD) {
  if (!spec) return test;
  const m = /^(\d+)\/(\d+)$/.exec(spec);
  const k = m && +m[1], n = m && +m[2];
  if (!m || n < 1 || k < 1 || k > n) throw new Error(`TEST_SHARD must look like 2/4, got "${spec}"`);
  let seen = 0, kept = 0;
  process.on('exit', () => console.log(`# shard ${k}/${n} kept ${kept} of ${seen}`));
  return (...args) => (seen++ % n === k - 1 ? (kept++, test(...args)) : undefined);
}

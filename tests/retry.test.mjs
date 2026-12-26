// Asking again after a failure (viewer/retry.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { again } from '../viewer/retry.js';

test('again: tries until it works, waiting longer each time, then only when the connection is back', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 9 }), fc.integer({ min: 0, max: 5 }), async (failures, tries) => {
    let calls = 0, firsts = 0; const waits = [];
    const got = await again(async () => { if (calls++ < failures) throw new Error('down'); return 'ok'; }, { tries, first: () => { firsts++; }, wait: async ms => { waits.push(ms); } });
    assert.equal(got, 'ok');
    assert.equal(calls, failures + 1);
    assert.equal(firsts, 1, 'first is called exactly once');
    assert.deepEqual(waits, Array.from({ length: failures }, (_, i) => (i < tries ? 5000 * 2 ** i : Infinity)));
  }));
});

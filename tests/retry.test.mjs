// Asking again after a failure (viewer/retry.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { again, retryTiles, TILE_RETRY_MS } from '../viewer/retry.js';

function fakeLayer(errorTileUrl = 'data:image/gif;base64,ERR') {
  const listeners = new Map();
  const tiles = {};
  const asks = [];
  const layer = {
    options: { errorTileUrl },
    _tiles: tiles,
    _tileCoordsToKey: c => `${c.x}:${c.y}:${c.z}`,
    getTileUrl: c => `http://tiles.test/${c.z}/${c.x}/${c.y}.webp`,
    on(ev, fn) {
      for (const name of ev.split(' ')) {
        if (!listeners.has(name)) listeners.set(name, []);
        listeners.get(name).push(fn);
      }
      return layer;
    },
    fire(ev, data) { for (const fn of listeners.get(ev) || []) fn(data); },
    addTile(coords) {
      const key = layer._tileCoordsToKey(coords);
      let curSrc = layer.getTileUrl(coords);
      const el = {
        getAttribute: a => (a === 'src' ? curSrc : null),
        get src() { return curSrc; },
        set src(v) { curSrc = v; if (v !== errorTileUrl) asks.push({ key, url: v, at: Date.now() }); },
      };
      tiles[key] = { el, coords };
      return el;
    },
    fail(coords) {
      const key = layer._tileCoordsToKey(coords), el = tiles[key].el;
      el.src = errorTileUrl;
      layer.fire('tileerror', { tile: el, coords });
      layer.fire('tileload', { tile: el, coords });
    },
    succeed(coords) {
      const key = layer._tileCoordsToKey(coords), el = tiles[key].el;
      layer.fire('tileload', { tile: el, coords });
    },
  };
  return { layer, asks };
}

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

test('retryTiles: a tile load while a failed tile still has a pending retry must not revive it early or cancel its timer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { layer, asks } = fakeLayer();
  retryTiles(layer);
  const a = { x: 0, y: 0, z: 0 }, b = { x: 1, y: 0, z: 0 };
  layer.addTile(a); layer.addTile(b);

  // Failure 1 -> schedules first timed retry
  layer.fail(a);
  t.mock.timers.tick(TILE_RETRY_MS[0] + 1000);
  assert.equal(asks.length, 1, 'first timed retry fired');

  // Failure 2 -> schedules second timed retry (e.g. past Retry-After: 10s)
  layer.fail(a);
  // Immediately after, another tile succeeds: must NOT prematurely revive tile a while its second timer is pending
  layer.succeed(b);
  assert.equal(asks.length, 1, 'tile a was not revived early while its second timed retry is still pending');

  // Now the second timed retry fires on schedule
  t.mock.timers.tick(TILE_RETRY_MS[1] + 1000);
  assert.equal(asks.length, 2, 'second timed retry fired on schedule');
  layer.succeed(a);
});

test('retryTiles: reviving many failed tiles staggers requests instead of firing a synchronous burst', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { layer, asks } = fakeLayer();
  retryTiles(layer);
  const failedCoords = Array.from({ length: 8 }, (_, i) => ({ x: i, y: 0, z: 0 }));
  for (const c of failedCoords) { layer.addTile(c); layer.fail(c); }

  // Exhaust all timed retries
  for (const ms of TILE_RETRY_MS) {
    t.mock.timers.tick(ms + 1000);
    for (const c of failedCoords) layer.fail(c);
  }
  asks.length = 0;

  // One new tile succeeds and revives the 8 exhausted tiles
  const fresh = { x: 99, y: 0, z: 0 };
  layer.addTile(fresh);
  layer.succeed(fresh);
  assert.ok(asks.length < failedCoords.length, `expected staggered revival, but ${asks.length} of ${failedCoords.length} fired synchronously`);

  t.mock.timers.tick(2000);
  assert.equal(asks.length, failedCoords.length, 'all 8 exhausted tiles were retried after staggering');
});

test('retryTiles: askAgain does not double-fire a tile whose retry is already in flight', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { layer, asks } = fakeLayer();
  retryTiles(layer);
  const a = { x: 0, y: 0, z: 0 };
  layer.addTile(a);
  layer.fail(a);
  t.mock.timers.tick(TILE_RETRY_MS[0] + 1000);
  assert.equal(asks.length, 1, 'retry is now in flight');
  layer.askAgain();
  t.mock.timers.tick(1000);
  assert.equal(asks.length, 1, 'in-flight retry was not duplicated');
});

test('viewer/grid-lite.json carries exact block coverage matching data/grid.json for every view', async () => {
  const fs = await import('node:fs');
  const full = JSON.parse(fs.readFileSync(new URL('../data/grid.json', import.meta.url), 'utf8'));
  const lite = JSON.parse(fs.readFileSync(new URL('../viewer/grid-lite.json', import.meta.url), 'utf8'));
  const B = full.block;
  for (let a = 0; a < 4; a++) {
    const g = lite.angles[a];
    assert.equal(typeof g.blocks, 'string', `angle ${a} has block bitmask string`);
    const cols = (g.x1 - g.x0) / B, rows = (g.y1 - g.y0) / B;
    assert.equal(g.blocks.length, cols * rows, `angle ${a} mask length matches grid dimensions`);
    const fromLite = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (g.blocks[r * cols + c] === '1') fromLite.push([g.x0 + c * B, g.y0 + r * B]);
    }
    assert.deepEqual(fromLite, full.angles[a].blocks, `angle ${a} mask matches data/grid.json exactly`);
  }
});



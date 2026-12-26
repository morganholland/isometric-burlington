// Asking again after a dropped connection. Without this one failed request leaves a blank square on the map
// until it is zoomed, and the names or the buses off until the page is reloaded.

// Resolves when the browser says it is back online or shown again, or after `ms`, whichever is first
// (ms = Infinity: no timer, only those two).
export function backOrAfter(ms) {
  return new Promise(res => {
    const done = () => { clearTimeout(t); removeEventListener('online', done); document.removeEventListener('visibilitychange', seen); res(); };
    const seen = () => { if (document.visibilityState === 'visible') done(); };
    const t = Number.isFinite(ms) ? setTimeout(done, ms) : 0;
    addEventListener('online', done); document.addEventListener('visibilitychange', seen);
  });
}

// Run fn until it succeeds: again after 5, 10, 20 and 40 seconds, or sooner when the connection is back.
// After those it stops asking by the clock, and tries only when the connection is back or the page is shown
// again. `first` is called once, when the first try has ended either way.
export async function again(fn, { tries = 4, first = () => {}, wait = backOrAfter } = {}) {
  for (let i = 0; ; i++) {
    try { const v = await fn(); if (!i) first(); return v; } catch (e) {
      if (!i) first();
      await wait(i < tries ? 5000 * 2 ** i : Infinity);
    }
  }
}

// A tile that fails to arrive is asked for again after 4 and 15 seconds while it is still on the map. After
// that it is asked for once more when another tile of the layer arrives (the connection works again), and once
// each time the browser says it is back online or the page is shown again. Few tries on purpose: a tile past
// the edge of the drawing fails every time (the bucket answers 404), and each try costs a request.
export const TILE_RETRY_MS = [4000, 15000];
const layers = new Set();
export function retryTiles(layer) {
  const failed = new Map();   // tile key -> { tile, coords, tries, timer, revived }
  const spent = TILE_RETRY_MS.length;
  const drop = key => { const f = failed.get(key); if (f) { clearTimeout(f.timer); failed.delete(key); } };
  const ask = key => {
    const f = failed.get(key), t = layer._tiles && layer._tiles[key];
    if (!f || !t || t.el !== f.tile) { drop(key); return; }   // scrolled away
    f.tile.src = layer.getTileUrl(f.coords);
  };
  layer.on('tileerror', e => {
    const key = layer._tileCoordsToKey(e.coords), f = failed.get(key) || { tries: 0 };
    f.tile = e.tile; f.coords = e.coords; failed.set(key, f);
    clearTimeout(f.timer);
    const ms = TILE_RETRY_MS[f.tries++];
    if (ms) f.timer = setTimeout(() => ask(key), ms);
  });
  layer.on('tileload', e => {
    if (e.tile.getAttribute('src') === layer.options.errorTileUrl) return;   // the blank stand-in, not a tile
    drop(layer._tileCoordsToKey(e.coords));
    // a tile got through: one more try for those that had run out of tries
    for (const [key, f] of [...failed]) if (f.tries >= spent && !f.revived) { f.revived = true; ask(key); }
  });
  layer.on('tileunload tileabort', e => drop(layer._tileCoordsToKey(e.coords)));
  // back online or shown again: one try each, with no timed tries after it
  layer.askAgain = () => { for (const [key, f] of [...failed]) { f.tries = spent; clearTimeout(f.timer); ask(key); } };
  layer.on('add', () => layers.add(layer));
  layer.on('remove', () => { layers.delete(layer); for (const f of failed.values()) clearTimeout(f.timer); failed.clear(); });
  return layer;
}
if (typeof addEventListener === 'function' && typeof document !== 'undefined') {
  const back = () => { for (const l of layers) l.askAgain(); };
  addEventListener('online', back);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') back(); });
}

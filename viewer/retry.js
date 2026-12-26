// Asking again after a dropped connection. Without this one failed request leaves a blank square on the map
// until it is zoomed, and the names or the buses off until the page is reloaded.

// Resolves when the browser says it is back online or shown again, or after `ms`, whichever is first.
export function backOrAfter(ms) {
  return new Promise(res => {
    const done = () => { clearTimeout(t); removeEventListener('online', done); document.removeEventListener('visibilitychange', seen); res(); };
    const seen = () => { if (document.visibilityState === 'visible') done(); };
    const t = setTimeout(done, ms);
    addEventListener('online', done); document.addEventListener('visibilitychange', seen);
  });
}

// Run fn until it succeeds: again after 5, 10, 20 and 40 seconds, or sooner when the connection is back.
// `first` is called once, when the first try has ended either way.
export async function again(fn, { tries = 4, first = () => {}, wait = backOrAfter } = {}) {
  for (let i = 0; ; i++) {
    try { const v = await fn(); if (!i) first(); return v; } catch (e) {
      if (!i) first();
      if (i >= tries) throw e;
      await wait(5000 * 2 ** i);
    }
  }
}

// A tile that fails to arrive is asked for again after 4 and 15 seconds while it is still on the map, and at
// once when the connection is back or the page is shown again. Only two timed tries: a tile past the edge of
// the drawing fails every time (the bucket answers 404), and each try costs a request.
export const TILE_RETRY_MS = [4000, 15000];
const layers = new Set();
export function retryTiles(layer) {
  const failed = new Map();   // tile key -> { tile, coords, tries, timer }
  const ask = key => {
    const f = failed.get(key), t = layer._tiles && layer._tiles[key];
    if (!f || !t || t.el !== f.tile) { if (f) clearTimeout(f.timer); failed.delete(key); return; }   // scrolled away
    f.tile.src = layer.getTileUrl(f.coords);
  };
  layer.on('tileerror', e => {
    const key = layer._tileCoordsToKey(e.coords), f = failed.get(key) || { tries: 0 };
    f.tile = e.tile; f.coords = e.coords; failed.set(key, f);
    clearTimeout(f.timer);
    const ms = TILE_RETRY_MS[f.tries++];
    if (ms) f.timer = setTimeout(() => ask(key), ms);
  });
  layer.on('tileload', e => { if (e.tile.getAttribute('src') !== layer.options.errorTileUrl) failed.delete(layer._tileCoordsToKey(e.coords)); });
  layer.on('tileunload', e => { const key = layer._tileCoordsToKey(e.coords), f = failed.get(key); if (f) { clearTimeout(f.timer); failed.delete(key); } });
  layer.askAgain = () => { for (const [key, f] of [...failed]) { f.tries = 0; clearTimeout(f.timer); ask(key); } };
  layer.on('add', () => layers.add(layer));
  layer.on('remove', () => { layers.delete(layer); for (const f of failed.values()) clearTimeout(f.timer); failed.clear(); });
  return layer;
}
if (typeof addEventListener === 'function' && typeof document !== 'undefined') {
  const back = () => { for (const l of layers) l.askAgain(); };
  addEventListener('online', back);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') back(); });
}

// What is fetched when. The drawing comes first: on a slow connection every other download shares the line
// with the first screen of tiles, so the names wait for the tiles, and the buses, cars, lights, planes and
// the visit counter wait for the names. Each gate is a promise with an open() that anyone may call.
function gate() { let open; const p = new Promise(r => { open = r; }); p.open = open; return p; }
export const afterTiles = gate();   // the first screen of tiles is in (or there are none to wait for)
export const afterNames = gate();   // the names file has arrived, or failed

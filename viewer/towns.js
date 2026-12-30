// The towns on the map, in the order of the "jump to" list in the header.
// lat, lon: where a jump lands (the middle of the village). h: the ground there as latLonToPx wants it, in
// metres above the ellipsoid (altitude less 29 m). That is NOT the height above the map's flat plane: far
// towns sit well below the plane because the Earth curves away (Montpelier: h 131, 116 m below the plane),
// so anything working in map metres must take the "up" that llaToEnu gives for this spot. areas: the pieces of new ground
// (pipeline/ext.py) that make the town; Burlington is the map itself. box: [west, north, east, south], the
// part of the world the place search asks about for this town.
export const TOWNS = [
  { name: 'Burlington', lat: 44.4759, lon: -73.2160, h: 32, areas: null, box: [-73.33, 44.55, -73.10, 44.39] },
  { name: 'Shelburne', lat: 44.3806, lon: -73.2276, h: 18, areas: ['shelburne', 'shelburne-point'], box: [-73.30, 44.45, -73.20, 44.37] },
  { name: 'Essex', lat: 44.4906, lon: -73.1110, h: 76, areas: ['essex-core'], box: [-73.33, 44.55, -73.02, 44.36] },
  { name: 'Charlotte', lat: 44.3110, lon: -73.2480, h: 46, areas: ['charlotte-west'], box: [-73.34, 44.55, -73.02, 44.25] },
  { name: 'Colchester', lat: 44.5440, lon: -73.2120, h: 16, areas: ['colchester'], box: [-73.32, 44.582, -73.136, 44.48] },
  { name: 'Williston', lat: 44.4462, lon: -73.1095, h: 97, areas: ['williston'], box: [-73.14, 44.478, -73.05, 44.415] },
  { name: 'South Hero', lat: 44.6460, lon: -73.3020, h: 17, areas: ['south-hero'], box: [-73.345, 44.662, -73.27, 44.56] },
  { name: 'Richmond', lat: 44.4048, lon: -72.9940, h: 69, areas: ['richmond'], box: [-73.06, 44.425, -72.97, 44.385] },
  { name: 'Milton', lat: 44.6390, lon: -73.1130, h: 54, areas: ['milton'], box: [-73.15, 44.68, -73.085, 44.571] },
  { name: 'Waterbury', lat: 44.3378, lon: -72.7562, h: 101, areas: ['waterbury'], box: [-72.775, 44.36, -72.73, 44.325] },
  { name: 'Montpelier', lat: 44.2601, lon: -72.5754, h: 131, areas: ['montpelier'], box: [-72.605, 44.278, -72.555, 44.245] },
  { name: 'Hinesburg', lat: 44.3290, lon: -73.1105, h: 78, areas: ['hinesburg'], box: [-73.13, 44.347, -73.095, 44.318] },
  { name: 'St. Albans', lat: 44.8109, lon: -73.0832, h: 97, areas: ['st-albans'], box: [-73.1014, 44.8251, -73.0682, 44.7944] },
  { name: 'Barre', lat: 44.1970, lon: -72.5020, h: 156, areas: ['barre'], box: [-72.52, 44.218, -72.48, 44.178] },
];

// The towns that have drawing to show. `areasFor(angle)` gives the names of the pieces of new ground laid
// over the map from that side. Each town comes back with `angles`: the sides it is drawn from.
export function townsOnMap(areasFor, towns = TOWNS) {
  const sides = [0, 1, 2, 3].map(a => new Set(areasFor(a)));
  return towns.map(t => ({ ...t, angles: [0, 1, 2, 3].filter(a => !t.areas || t.areas.some(n => sides[a].has(n))) }))
    .filter(t => t.angles.length);
}

// The side to show a town from: the one on screen if the town is drawn from it, else the first it has.
export const sideFor = (town, angle) => (town.angles.includes(angle) ? angle : town.angles[0]);

// The town nearest a spot on the ground. `enuOf(town)` gives a town's [east, north] in metres.
export function nearestTown(towns, e, n, enuOf) {
  let best = null, bd = Infinity;
  for (const t of towns) {
    const [te, tn] = enuOf(t);
    const d = (te - e) ** 2 + (tn - n) ** 2;
    if (d < bd) { bd = d; best = t; }
  }
  return best;
}

// One box round every town on the map, as the place search wants it: "west,north,east,south".
export function searchBox(towns) {
  const w = Math.min(...towns.map(t => t.box[0])), n = Math.max(...towns.map(t => t.box[1]));
  const e = Math.max(...towns.map(t => t.box[2])), s = Math.min(...towns.map(t => t.box[3]));
  // to two places, rounded outward so no edge of a town is cut off
  const out = (v, up) => ((up ? Math.ceil : Math.floor)(Math.round(v * 1000) / 10) / 100).toFixed(2);
  return [out(w, false), out(n, true), out(e, true), out(s, false)].join(',');
}

// What the header says: where you are, and how many more towns the list holds.
export function townLabel(here, count) {
  const more = count - 1;
  return more < 1 ? here.name : `${here.name} and ${more} more town${more === 1 ? '' : 's'}`;
}

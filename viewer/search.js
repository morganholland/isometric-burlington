// Hybrid local-first + Nominatim place search.
// Searches already-loaded curated places, streets, neighborhoods, parks and water bodies in 0 ms
// with smart ranking (exact > prefix > word start > substring), then merges Nominatim hits for
// house addresses and businesses.
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

const KIND_SUB = {
  place: 'Place worth a look',
  hood: 'Neighborhood',
  park: 'Park',
  water: 'Water',
  river: 'River',
  street: 'Street',
};

export function buildLocalIndex(places = [], labels = null) {
  const entries = [];
  const seenPlace = new Set();

  for (const p of places) {
    const key = norm(p.name);
    if (!key || seenPlace.has(key)) continue;
    seenPlace.add(key);
    entries.push({
      name: p.name,
      sub: KIND_SUB.place,
      kind: 'place',
      lat: p.lat,
      lon: p.lon,
      boost: 18,
      key,
      words: key.split(' '),
    });
  }

  if (labels?.areas) {
    for (const [name, kind, lat, lon] of labels.areas) {
      const key = norm(name);
      if (!key || seenPlace.has(key)) continue;
      seenPlace.add(key);
      entries.push({
        name,
        sub: KIND_SUB[kind] || 'Area',
        kind,
        lat,
        lon,
        boost: kind === 'hood' ? 12 : 10,
        key,
        words: key.split(' '),
      });
    }
  }

  if (labels?.streets) {
    // Cluster segments of the same street name within ~2 km so Burlington's Church Street
    // and Shelburne's Church Street stay separate entries instead of averaging into one town.
    const clusters = [];
    const byName = new Map();
    for (const [name, rank, pts] of labels.streets) {
      if (!name || !pts || !pts.length) continue;
      const key = norm(name);
      if (!key) continue;
      const pt = pts[Math.floor(pts.length / 2)];
      let list = byName.get(key);
      if (!list) byName.set(key, list = []);
      let group = list.find(g => Math.hypot(g.lat - pt[0], g.lon - pt[1]) < 0.02);
      if (!group) {
        group = { key, name, rank, lat: pt[0], lon: pt[1], pts: [] };
        list.push(group);
        clusters.push(group);
      }
      if (rank < group.rank) group.rank = rank;
      group.pts.push(pt);
    }
    for (const g of clusters) {
      const mid = g.pts[Math.floor(g.pts.length / 2)];
      const isRiver = g.rank === 9;
      const nearCenter = Math.max(0, 4 - Math.hypot(mid[0] - 44.4759, mid[1] + 73.2121) * 40);
      const prominence = Math.min(5, Math.log2(g.pts.length + 1) * 1.4);
      entries.push({
        name: g.name,
        sub: isRiver ? KIND_SUB.river : KIND_SUB.street,
        kind: isRiver ? 'river' : 'street',
        lat: mid[0],
        lon: mid[1],
        boost: isRiver ? 9 : Math.max(0, 8 - g.rank * 2) + prominence + nearCenter,
        key: g.key,
        words: g.key.split(' '),
      });
    }
  }

  return entries;
}

export function searchLocal(index, query, limit = 6, filter = null) {
  const q = norm(query);
  if (!q || q.length < 2 || !index || !index.length) return [];
  const qWords = q.split(' ');
  const scored = [];

  for (const e of index) {
    if (filter && !filter(e)) continue;
    let score = 0;
    if (e.key === q) score = 120;
    else if (e.key.startsWith(q)) score = 95;
    else if (qWords.length === 1 && e.words.some(w => w.startsWith(q))) score = 78;
    else if (qWords.every(qw => e.words.some(w => w.startsWith(qw)))) score = 72;
    else if (e.key.includes(q)) score = 50;
    else continue;

    score += e.boost;
    // Slight preference for shorter, more direct matches
    score -= Math.min(10, (e.key.length - q.length) * 0.15);
    scored.push({ e, score });
  }

  scored.sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name));
  return scored.slice(0, limit).map(({ e }) => ({
    name: e.name,
    sub: e.sub,
    lat: e.lat,
    lon: e.lon,
    kind: e.kind,
    local: true,
  }));
}

export function mergeSearchResults(local = [], remote = [], limit = 6) {
  const out = [];
  const seen = [];
  const isDup = (name, lat, lon) => {
    const k = norm(name);
    return seen.some(s => s.k === k && Math.hypot(s.lat - lat, s.lon - lon) < 0.008);
  };
  for (const r of local) {
    if (out.length >= limit) break;
    const k = norm(r.name);
    seen.push({ k, lat: r.lat, lon: r.lon });
    out.push(r);
  }
  for (const r of remote) {
    if (out.length >= limit) break;
    const [name, ...rest] = String(r.display_name || '').split(', ');
    const lat = +r.lat, lon = +r.lon;
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (isDup(name, lat, lon)) continue;
    seen.push({ k: norm(name), lat, lon });
    out.push({ name, sub: rest.slice(0, 3).join(', '), lat, lon, kind: 'osm', local: false });
  }
  return out;
}

// Optional live GMT bus positions via Swiftly GTFS-RT, gated behind process.env.SWIFTLY_API_KEY.
// When SWIFTLY_API_KEY is unset (or upstream fails), returns HTTP 200 { live: false, source: 'timetable', vehicles: [] }
// so the viewer keeps GMT's published timetable buses and the honest "timetable, not live GPS" label.

const SWIFTLY_URL = 'https://api.goswift.ly/real-time/gmt/vehicles';
const TIMEOUT_MS = 4000;

function normalizeVehicles(raw) {
  const list = raw?.data?.vehicles || raw?.vehicles || [];
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const v of list) {
    const lat = Number(v?.loc?.lat ?? v?.lat);
    const lon = Number(v?.loc?.lon ?? v?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({
      id: String(v.id ?? v.vehicleId ?? ''),
      route: String(v.routeId ?? v.route ?? ''),
      trip: String(v.tripId ?? v.trip ?? ''),
      lat,
      lon,
      heading: Number.isFinite(Number(v?.loc?.heading ?? v?.heading)) ? Number(v?.loc?.heading ?? v?.heading) : null,
      speed: Number.isFinite(Number(v?.loc?.speed ?? v?.speed)) ? Number(v?.loc?.speed ?? v?.speed) : null,
    });
  }
  return out;
}

export async function fetchLiveBuses({
  apiKey = process.env.SWIFTLY_API_KEY,
  fetchImpl = fetch,
  timeoutMs = TIMEOUT_MS,
} = {}) {
  const fallback = { live: false, source: 'timetable', vehicles: [] };
  if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) return fallback;
  try {
    const r = await fetchImpl(SWIFTLY_URL, {
      headers: { Authorization: apiKey.trim(), Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return fallback;
    const j = await r.json();
    const vehicles = normalizeVehicles(j);
    return { live: true, source: 'swiftly', now: Date.now(), vehicles };
  } catch {
    return fallback;
  }
}

export default async function handler(req, res) {
  const result = await fetchLiveBuses({ apiKey: process.env.SWIFTLY_API_KEY });
  res.setHeader(
    'Cache-Control',
    result.live ? 'public, max-age=5, s-maxage=10' : 'public, max-age=60, s-maxage=300',
  );
  res.status(200).json(result);
}

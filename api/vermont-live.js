// Edge-cached Vermont live environmental feed aggregating free public APIs:
// 1. NOAA SWPC planetary Kp aurora index
// 2. USGS Winooski River discharge (04290500) & Lake Champlain level/temp (04294500)
// 3. NOAA NDBC Colchester Reef (CLLV1) mid-lake wind
// 4. CelesTrak ISS (NORAD 25544) orbital GP JSON
// Falls back cleanly per source and reports honest live vs simulated status.

export const SOURCES = {
  swpc: 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json',
  usgs: 'https://waterservices.usgs.gov/nwis/iv/?format=json&sites=04290500,04294500&parameterCd=00060,00065,00010&siteStatus=all',
  ndbc: 'https://www.ndbc.noaa.gov/data/realtime2/CLLV1.txt',
  iss: 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=json',
};

const TIMEOUT_MS = 3500;
const UA = { 'User-Agent': 'isometric-burlington (vermont-live)' };

export function parseSwpcKp(data) {
  if (!Array.isArray(data) || data.length < 2) return null;
  for (let i = data.length - 1; i >= 0; i--) {
    const row = data[i];
    if (Array.isArray(row) && row.length >= 2) {
      if (String(row[0]).toLowerCase() === 'time_tag') continue;
      const kp = Number(row[1]);
      if (Number.isFinite(kp) && kp >= 0 && kp <= 9.5) {
        return { kp: +kp.toFixed(2), active: kp >= 4.5, observedAt: String(row[0] || ''), live: true };
      }
    } else if (row && typeof row === 'object') {
      const kp = Number(row.Kp ?? row.kp ?? row.kp_index);
      if (Number.isFinite(kp) && kp >= 0 && kp <= 9.5) {
        return { kp: +kp.toFixed(2), active: kp >= 4.5, observedAt: String(row.time_tag || ''), live: true };
      }
    }
  }
  return null;
}

export function riverFlowScale(cfs) {
  if (!Number.isFinite(cfs) || cfs <= 0) return 1;
  // Winooski near Essex Jct: low summer ~400 cfs, typical ~1600 cfs, spring freshet 6000+ cfs
  return Math.max(0.55, Math.min(2.4, 0.55 + Math.log10(Math.max(100, cfs) / 250) * 1.15));
}

export function parseUsgsData(json) {
  const series = json?.value?.timeSeries;
  if (!Array.isArray(series)) return null;
  let cfs = null, elevFt = null, tempC = null;
  let riverAt = '', lakeAt = '';
  for (const ts of series) {
    const site = ts?.sourceInfo?.siteCode?.[0]?.value || '';
    const param = ts?.variable?.variableCode?.[0]?.value || '';
    const vals = ts?.values?.[0]?.value;
    if (!Array.isArray(vals) || !vals.length) continue;
    let latest = null;
    for (let i = vals.length - 1; i >= 0; i--) {
      const v = Number(vals[i]?.value);
      if (Number.isFinite(v) && v > -9999) { latest = { v, at: vals[i].dateTime || '' }; break; }
    }
    if (!latest) continue;
    if (site === '04290500' && param === '00060') { cfs = Math.round(latest.v); riverAt = latest.at; }
    if (site === '04294500' && param === '00065') { elevFt = +latest.v.toFixed(2); lakeAt = latest.at; }
    if (site === '04294500' && param === '00010') { tempC = +latest.v.toFixed(1); lakeAt = lakeAt || latest.at; }
  }
  if (cfs == null && elevFt == null && tempC == null) return null;
  const river = cfs != null
    ? { site: '04290500', cfs, flowScale: +riverFlowScale(cfs).toFixed(2), observedAt: riverAt, live: true }
    : null;
  const lake = (elevFt != null || tempC != null)
    ? {
      site: '04294500',
      elevFt: elevFt ?? 95.8,
      tempC,
      tempF: tempC == null ? null : Math.round(tempC * 9 / 5 + 32),
      freezeRisk: tempC != null ? tempC <= 2.5 : false,
      observedAt: lakeAt,
      live: true,
    }
    : null;
  return { river, lake };
}

export function parseNdbcText(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const lines = text.trim().split(/\r?\n/);
  let cols = null;
  for (const line of lines) {
    const s = line.trim();
    if (!s) continue;
    if (s.startsWith('#')) {
      if (!cols) cols = s.replace(/^#/, '').trim().split(/\s+/);
      continue;
    }
    const parts = s.split(/\s+/);
    if (!cols || parts.length < 7) continue;
    const idx = name => cols.indexOf(name);
    const iDir = idx('WDIR'), iSpd = idx('WSPD'), iGst = idx('GST');
    const rawSpd = iSpd >= 0 ? parts[iSpd] : 'MM';
    const rawDir = iDir >= 0 ? parts[iDir] : 'MM';
    const rawGst = iGst >= 0 ? parts[iGst] : 'MM';
    const spdMs = rawSpd !== 'MM' ? Number(rawSpd) : NaN;
    if (!Number.isFinite(spdMs)) continue;
    const dir = rawDir !== 'MM' && Number.isFinite(Number(rawDir)) ? Math.round(Number(rawDir)) : 270;
    const gstMs = rawGst !== 'MM' && Number.isFinite(Number(rawGst)) ? Number(rawGst) : spdMs;
    const observedAt = parts.length >= 5 ? `${parts[0]}-${parts[1]}-${parts[2]}T${parts[3]}:${parts[4]}:00Z` : '';
    return {
      station: 'CLLV1',
      windMph: +(spdMs * 2.23694).toFixed(1),
      gustMph: +(gstMs * 2.23694).toFixed(1),
      windDeg: ((dir % 360) + 360) % 360,
      observedAt,
      live: true,
    };
  }
  return null;
}

export function parseCelestrakIss(data) {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;
  const meanMotion = Number(row.MEAN_MOTION);
  const inclinationDeg = Number(row.INCLINATION);
  const raanDeg = Number(row.RA_OF_ASC_NODE);
  const argPerigeeDeg = Number(row.ARG_OF_PERICENTER);
  const meanAnomalyDeg = Number(row.MEAN_ANOMALY);
  if (![meanMotion, inclinationDeg, raanDeg, argPerigeeDeg, meanAnomalyDeg].every(Number.isFinite)) return null;
  return {
    name: String(row.OBJECT_NAME || 'ISS (ZARYA)'),
    epoch: String(row.EPOCH || ''),
    meanMotion,
    inclinationDeg,
    raanDeg,
    argPerigeeDeg,
    meanAnomalyDeg,
    eccentricity: Number(row.ECCENTRICITY) || 0.0005,
    live: true,
  };
}

export function simulatedVermontLive(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const month = d.getUTCMonth(); // 0..11
  const winter = month <= 2 || month === 11;
  const spring = month >= 3 && month <= 4;
  const cfs = spring ? 3400 : winter ? 1450 : 1250;
  const tempC = winter ? 1.4 : month >= 6 && month <= 8 ? 20.5 : 10.5;
  return {
    now: d.getTime(),
    mode: 'simulated',
    aurora: { kp: 2.3, active: false, observedAt: d.toISOString(), live: false },
    river: { site: '04290500', cfs, flowScale: +riverFlowScale(cfs).toFixed(2), observedAt: d.toISOString(), live: false },
    lake: {
      site: '04294500',
      elevFt: spring ? 98.2 : 95.6,
      tempC,
      tempF: Math.round(tempC * 9 / 5 + 32),
      freezeRisk: tempC <= 2.5,
      observedAt: d.toISOString(),
      live: false,
    },
    reef: { station: 'CLLV1', windMph: winter ? 12.5 : 8.4, gustMph: winter ? 17.0 : 11.2, windDeg: 285, observedAt: d.toISOString(), live: false },
    iss: {
      name: 'ISS (ZARYA)',
      epoch: d.toISOString(),
      meanMotion: 15.495,
      inclinationDeg: 51.64,
      raanDeg: 218.0,
      argPerigeeDeg: 84.0,
      meanAnomalyDeg: 42.0,
      eccentricity: 0.0005,
      live: false,
    },
  };
}

async function fetchWithTimeout(fetchImpl, url, kind = 'json') {
  const r = await fetchImpl(url, { headers: UA, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return kind === 'text' ? r.text() : r.json();
}

export async function aggregateVermontLive(fetchImpl = fetch, now = new Date()) {
  const base = simulatedVermontLive(now);
  const [swpcRes, usgsRes, ndbcRes, issRes] = await Promise.allSettled([
    fetchWithTimeout(fetchImpl, SOURCES.swpc, 'json').then(parseSwpcKp),
    fetchWithTimeout(fetchImpl, SOURCES.usgs, 'json').then(parseUsgsData),
    fetchWithTimeout(fetchImpl, SOURCES.ndbc, 'text').then(parseNdbcText),
    fetchWithTimeout(fetchImpl, SOURCES.iss, 'json').then(parseCelestrakIss),
  ]);

  let liveCount = 0;
  const aurora = swpcRes.status === 'fulfilled' && swpcRes.value ? (liveCount++, swpcRes.value) : base.aurora;
  const usgs = usgsRes.status === 'fulfilled' && usgsRes.value ? usgsRes.value : null;
  const river = usgs?.river ? usgs.river : base.river;
  const lake = usgs?.lake ? usgs.lake : base.lake;
  if (usgs?.river || usgs?.lake) liveCount++;
  const reef = ndbcRes.status === 'fulfilled' && ndbcRes.value ? (liveCount++, ndbcRes.value) : base.reef;
  const iss = issRes.status === 'fulfilled' && issRes.value ? (liveCount++, issRes.value) : base.iss;

  const mode = liveCount === 4 ? 'live' : liveCount > 0 ? 'partial' : 'simulated';
  return { now: base.now, mode, aurora, river, lake, reef, iss };
}

export default async function handler(req, res) {
  try {
    const payload = await aggregateVermontLive();
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    res.status(200).json(payload);
  } catch (e) {
    res.setHeader('Cache-Control', 's-maxage=60');
    res.status(200).json({ ...simulatedVermontLive(), error: String(e?.message || e) });
  }
}

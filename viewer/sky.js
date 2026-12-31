// Sun, twilight, seasons and weather for Burlington, VT.
import SunCalc from 'suncalc';

const BTV = { lat: 44.4759, lon: -73.2121 };

// 0 = full day, 1 = full night; civil twilight (sun 0..-6 deg) blends between them.
export function nightFactor(date = new Date()) {
  const alt = SunCalc.getPosition(date, BTV.lat, BTV.lon).altitude * 180 / Math.PI;
  const t = Math.min(1, Math.max(0, (0.5 - alt) / 6.5));
  return t * t * (3 - 2 * t);
}

// Rich sky lighting for a given instant: night (0..1), golden hour warm Adirondack glow (0..1),
// blue hour twilight (0..1), plus sun altitude and compass azimuth (0 = N, 90 = E, 180 = S, 270 = W).
export function skyState(date = new Date()) {
  const pos = SunCalc.getPosition(date, BTV.lat, BTV.lon);
  const altDeg = pos.altitude * 180 / Math.PI;
  const azDeg = ((pos.azimuth * 180 / Math.PI) + 180 + 360) % 360;
  const nt = Math.min(1, Math.max(0, (0.5 - altDeg) / 6.5));
  const night = nt * nt * (3 - 2 * nt);
  // Golden hour peaks around sun altitude +3 deg, tapering smoothly from -3 deg to +13 deg
  let golden = 0;
  if (altDeg > -3 && altDeg < 13) {
    const u = altDeg < 3 ? (altDeg + 3) / 6 : (13 - altDeg) / 10;
    golden = u * u * (3 - 2 * u);
  }
  // Blue hour peaks around -3 deg during civil twilight
  let blueHour = 0;
  if (altDeg > -8 && altDeg < 2) {
    const u = altDeg < -3 ? (altDeg + 8) / 5 : (2 - altDeg) / 5;
    blueHour = u * u * (3 - 2 * u);
  }
  return { night, golden, blueHour, altDeg, azDeg };
}

// Natural Vermont season for a date: 'foliage' (late Sep to late Oct), 'winter' (Dec to mid Mar), or 'summer'.
export function seasonFor(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const md = `${parts.find(p => p.type === 'month').value}${parts.find(p => p.type === 'day').value}`;
  if (md >= '0922' && md <= '1028') return 'foliage';
  if (md >= '1201' || md <= '0320') return 'winter';
  return 'summer';
}

// Pure SunCalc Moon position & illumination for Burlington, VT (for lunar glitter path on Lake Champlain).
export function moonState(date = new Date()) {
  const pos = SunCalc.getMoonPosition(date, BTV.lat, BTV.lon);
  const illum = SunCalc.getMoonIllumination(date);
  const altDeg = pos.altitude * 180 / Math.PI;
  const azDeg = ((pos.azimuth * 180 / Math.PI) + 180 + 360) % 360;
  return {
    altDeg,
    azDeg,
    fraction: illum.fraction,
    phase: illum.phase,
    visible: altDeg > 2 && illum.fraction > 0.12,
  };
}

// April 8, 2024 3:26 PM EDT Total Solar Eclipse preset over Burlington, Vermont.
export const ECLIPSE_2024_ISO = '2024-04-08T19:26:00Z';
export function eclipseState(active) {
  if (!active) return { active: false, night: 0, golden: 0, corona: 0, label: '' };
  return {
    active: true,
    night: 0.78,
    golden: 0.92,
    corona: 1,
    sunAzDeg: 229,
    sunAltDeg: 40.5,
    label: 'Apr 8, 2024 · 3:26 PM Total Eclipse',
  };
}

// Aurora visibility intensity (0..1) from NOAA SWPC Kp index, darkness, and preview mode (#m=aurora).
export function auroraIntensity(kp = 2, night = 0, forced = false) {
  if (forced) return 0.95;
  if (night < 0.35 || !Number.isFinite(kp) || kp < 4.5) return 0;
  const kpScale = Math.min(1, Math.max(0, (kp - 4.2) / 3.2));
  const darkScale = Math.min(1, (night - 0.35) / 0.45);
  return +(kpScale * darkScale).toFixed(3);
}

// Approximate sub-satellite ISS position and Burlington pass metrics from CelesTrak GP elements.
export function issPositionAt(gp, date = new Date()) {
  if (!gp || !Number.isFinite(gp.meanMotion)) return null;
  const tMs = (date instanceof Date ? date : new Date(date)).getTime();
  const epochMs = Date.parse(gp.epoch) || tMs;
  const days = (tMs - epochMs) / 86400000;
  const inc = (gp.inclinationDeg || 51.64) * Math.PI / 180;
  const rev = ((gp.meanAnomalyDeg || 0) / 360 + (gp.meanMotion || 15.495) * days) % 1;
  const uRad = (((gp.argPerigeeDeg || 0) * Math.PI / 180) + rev * Math.PI * 2);
  const latRad = Math.asin(Math.max(-1, Math.min(1, Math.sin(inc) * Math.sin(uRad))));
  // Earth rotation ~360.9856 deg/day; J2 nodal precession ~-5 deg/day for ISS
  const lonNode = ((gp.raanDeg || 0) - 360.9856 * days - 5.0 * days);
  const lonRad = Math.atan2(Math.cos(inc) * Math.sin(uRad), Math.cos(uRad)) + (lonNode * Math.PI / 180);
  const lat = latRad * 180 / Math.PI;
  const lon = ((((lonRad * 180 / Math.PI) + 540) % 360) - 180);
  const altKm = 420;
  // Great-circle distance from Burlington (km)
  const dLat = (lat - BTV.lat) * Math.PI / 180;
  const dLon = (lon - BTV.lon) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(BTV.lat * Math.PI / 180) * Math.cos(lat * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  const distKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const elevDeg = Math.atan2(altKm - (distKm * distKm) / (2 * 6371), Math.max(1, distKm)) * 180 / Math.PI;
  return {
    name: gp.name || 'ISS (ZARYA)',
    lat: +lat.toFixed(3),
    lon: +lon.toFixed(3),
    altKm,
    speedMph: 17500,
    distKm: Math.round(distKm),
    elevDeg: +elevDeg.toFixed(1),
    overhead: distKm < 1400 && elevDeg > 5,
    live: !!gp.live,
  };
}

// Convert minutes after midnight (0..1440) in Burlington's current day into an offsetMs relative to `now`.
export function minutesToOffsetMs(minutes, now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(p => [p.type, p.value]));
  const curMin = +parts.hour * 60 + +parts.minute + +parts.second / 60;
  return Math.round((minutes - curMin) * 60000);
}

export function formatMinutes(minutes) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(m / 60), mm = String(m % 60).padStart(2, '0');
  return `${(hh + 11) % 12 + 1}:${mm} ${hh < 12 ? 'AM' : 'PM'}`;
}

export function sunset(date = new Date()) {
  return SunCalc.getTimes(date, BTV.lat, BTV.lon).sunset;
}

// Map an NWS observation to one of the map's weather states.
function classify(obs) {
  const text = (obs?.textDescription || '').toLowerCase();
  const pw = (obs?.presentWeather || []).map(p => `${p.weather || ''} ${p.rawString || ''}`.toLowerCase()).join(' ');
  const s = `${text} ${pw}`;
  const vis = obs?.visibility?.value; // metres
  let kind = 'clear';
  if (/thunder/.test(s)) kind = 'storm';
  else if (/snow|flurr|sleet|ice pellets|\bsn\b/.test(s)) kind = 'snow';
  else if (/rain|drizzle|shower|\bra\b|\bdz\b/.test(s)) kind = 'rain';
  else if (/fog|mist|haze|\bfg\b|\bbr\b/.test(s) || (vis != null && vis < 3000)) kind = 'fog';
  else if (/overcast|cloudy/.test(s)) kind = 'cloudy';
  else if (/partly|mostly sunny|few clouds|scattered/.test(s)) kind = 'partly';
  const heavy = /heavy|\+/.test(s);
  return {
    kind, heavy,
    text: obs?.textDescription || '',
    tempF: obs?.temperature?.value == null ? null : Math.round(obs.temperature.value * 9 / 5 + 32),
    windMph: obs?.windSpeed?.value == null ? 0 : obs.windSpeed.value * 0.621371,
    windFromDeg: obs?.windDirection?.value ?? 270,
  };
}

export async function fetchWeather() {
  const r = await fetch('https://api.weather.gov/stations/KBTV/observations/latest', { headers: { Accept: 'application/geo+json' } });
  if (!r.ok) throw new Error(`NWS ${r.status}`);
  const j = await r.json();
  return classify(j.properties);
}

export async function fetchVermontLive(fetchImpl = fetch) {
  const r = await fetchImpl('/api/vermont-live');
  if (!r.ok) throw new Error(`vermont-live ${r.status}`);
  return r.json();
}

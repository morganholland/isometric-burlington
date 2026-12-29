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

// Natural Vermont season for a date: 'foliage' (late Sep – late Oct), 'winter' (Dec – mid Mar), or 'summer'.
export function seasonFor(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const md = `${parts.find(p => p.type === 'month').value}${parts.find(p => p.type === 'day').value}`;
  if (md >= '0922' && md <= '1028') return 'foliage';
  if (md >= '1201' || md <= '0320') return 'winter';
  return 'summer';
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

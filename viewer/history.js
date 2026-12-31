// 1929 Trolley & Disappearing City: interactive archival Era Time Machine (1895 / 1929 / 1960 / Today).
// Ghosts newer buildings into a sepia blueprint wash using real parcel build-year data, animates
// vintage yellow Burlington Traction Co. streetcars along Church St, Pearl St, and Winooski,
// and offers 8 clickable sepia newspaper history pins.
import { llaToEnu } from './geo.js';

export const HISTORY_PRESETS = [
  { year: 1895, label: '1895', title: 'Electric Trolley Dawn' },
  { year: 1929, label: '1929', title: 'Last Trolley Summer' },
  { year: 1960, label: '1960', title: 'Mid-Century Burlington' },
  { year: 2026, label: 'Today', title: 'Modern Queen City' },
];

export const NEWSPAPER_PINS = [
  {
    id: 'bonfire-1929',
    year: 1929,
    date: 'August 4, 1929',
    headline: 'Trolley No. 24 Burns at Church & Main',
    lat: 44.47605, lon: -73.21275, h: 33,
    body: 'Hundreds gather at the corner of Church and Main as Burlington Traction Co. torches a retired wooden trolley car to mark the final electric streetcar run before motor buses take over.',
  },
  {
    id: 'flood-1927',
    year: 1927,
    date: 'November 3, 1927',
    headline: 'Great Vermont Flood Crests the Winooski',
    lat: 44.48925, lon: -73.18460, h: 28,
    body: 'Days of autumn rain push the Winooski River over 35 feet above normal, cresting across Riverside Avenue, flooding the woolen mills, and carrying away highway bridges.',
  },
  {
    id: 'electric-1895',
    year: 1895,
    date: 'Summer 1895',
    headline: 'Electric Streetcars Replace Horse Cars',
    lat: 44.48040, lon: -73.21280, h: 42,
    body: 'Copper trolley wires stretch along Pearl and Church Streets as bright yellow electric cars climb the hill toward UVM and roll north to Winooski.',
  },
  {
    id: 'lumber-1885',
    year: 1885,
    date: 'June 1885',
    headline: 'Lumber Capital of the East',
    lat: 44.46880, lon: -73.21850, h: 8,
    body: 'Canal boats and schooners pack the Pine Street Barge Canal and waterfront slips, making Burlington the third busiest lumber port in the United States.',
  },
  {
    id: 'union-1916',
    year: 1916,
    date: 'January 1916',
    headline: 'New Union Station Opens on Main Street',
    lat: 44.47578, lon: -73.21951, h: 12,
    body: 'A grand Beaux-Arts limestone and brick station welcomes Central Vermont and Rutland Railroad trains beside the Lake Champlain steamboat docks.',
  },
  {
    id: 'flynn-1930',
    year: 1930,
    date: 'November 26, 1930',
    headline: 'The Flynn Theatre Premieres Downtown',
    lat: 44.47547, lon: -73.21304, h: 31,
    body: 'Burlington crowds line Main Street beneath the glowing Art Deco marquee for opening night of the 1,400-seat vaudeville and motion picture palace.',
  },
  {
    id: 'moran-1954',
    year: 1954,
    date: 'Autumn 1954',
    headline: 'Moran Generating Station Lights the Harbor',
    lat: 44.48275, lon: -73.22440, h: 4,
    body: 'The municipal coal-fired generating plant begins steaming on the northern waterfront, later converted to wood chips before retiring in 1986.',
  },
  {
    id: 'marketplace-1981',
    year: 1981,
    date: 'October 1981',
    headline: 'Church Street Closes to Cars Forever',
    lat: 44.47850, lon: -73.21270, h: 34,
    body: 'Four downtown blocks trade curb lanes for brick pavers, maples, and sidewalk benches, creating the Church Street Marketplace pedestrian mall.',
  },
];

// Authentic historic Burlington Traction Co. streetcar corridors
const RAW_TROLLEY_LINES = [
  {
    id: 'church-main',
    name: 'Church & Main Line',
    carNo: '24',
    speedMps: 7.5,
    phase: 0.1,
    pts: [
      [44.4804, -73.2127, 42], // Pearl & Church
      [44.4785, -73.2127, 36], // Church St
      [44.4760, -73.2127, 32], // Church & Main
      [44.4759, -73.2156, 26], // Main & Pine
      [44.4758, -73.2188, 14], // Main & Battery (Union Station)
      [44.4775, -73.2188, 22], // Battery & College
      [44.4775, -73.2127, 34], // College & Church
      [44.4804, -73.2127, 42], // Return to Pearl & Church
    ],
  },
  {
    id: 'pearl-uvm',
    name: 'Pearl St & UVM Hill Line',
    carNo: '18',
    speedMps: 8.2,
    phase: 0.45,
    pts: [
      [44.4805, -73.2194, 42], // Battery & Pearl
      [44.4804, -73.2127, 42], // Pearl & Church
      [44.4803, -73.2065, 62], // Pearl & Union
      [44.4802, -73.1992, 95], // Pearl & Prospect (UVM)
      [44.4803, -73.2065, 62],
      [44.4804, -73.2127, 42],
      [44.4805, -73.2194, 42],
    ],
  },
  {
    id: 'winooski-bridge',
    name: 'Winooski Bridge Line',
    carNo: '12',
    speedMps: 9.2,
    phase: 0.72,
    pts: [
      [44.4804, -73.2127, 42], // Pearl & Church
      [44.4802, -73.1992, 95], // Colchester Ave start
      [44.4848, -73.1912, 76], // Colchester Ave hill
      [44.4893, -73.1856, 36], // Winooski Bridge
      [44.4914, -73.1862, 48], // Winooski Rotary
      [44.4893, -73.1856, 36],
      [44.4848, -73.1912, 76],
      [44.4802, -73.1992, 95],
      [44.4804, -73.2127, 42],
    ],
  },
];

export const TROLLEY_LINES = RAW_TROLLEY_LINES.map(line => {
  const enu = line.pts.map(([la, lo, h]) => llaToEnu(la, lo, h));
  const cum = [0];
  for (let i = 1; i < enu.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(enu[i][0] - enu[i - 1][0], enu[i][1] - enu[i - 1][1]));
  }
  return { ...line, enu, cum, totalLen: cum[cum.length - 1] || 1 };
});

// Winooski River 1927 high-water flood ribbon waypoints
const FLOOD_1927_ENU = [
  [44.4906, -73.1782, 30],
  [44.4894, -73.1828, 28],
  [44.4891, -73.1860, 27],
  [44.4898, -73.1902, 26],
  [44.4918, -73.1950, 25],
].map(([la, lo, h]) => llaToEnu(la, lo, h));

export function trolleysRunningIn(year) {
  const y = Number(year);
  return Number.isFinite(y) && y >= 1885 && y <= 1929;
}

export function buildingHistoryState(builtYear, cutoffYear) {
  return builtYear <= cutoffYear ? 'standing' : 'ghosted';
}

export function trolleyPositionAt(line, sec) {
  const d = (((sec * line.speedMps + line.phase * line.totalLen) % line.totalLen) + line.totalLen) % line.totalLen;
  const { cum, enu } = line;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (cum[m] <= d) lo = m; else hi = m;
  }
  const a = enu[lo], b = enu[hi];
  const span = cum[hi] - cum[lo] || 1;
  const f = (d - cum[lo]) / span;
  const de = b[0] - a[0], dn = b[1] - a[1];
  const L = Math.hypot(de, dn) || 1;
  return {
    e: a[0] + de * f,
    n: a[1] + dn * f,
    u: a[2] + (b[2] - a[2]) * f,
    de: de / L,
    dn: dn / L,
  };
}

export function historySummary(year, standing, total) {
  const y = Math.round(Number(year) || 2026);
  if (y >= 2026) return `Today: ${total.toLocaleString()} mapped buildings`;
  const ghosted = Math.max(0, total - standing);
  const trolley = trolleysRunningIn(y) ? ' · Traction streetcars running' : '';
  return `${y}: ${standing.toLocaleString()} standing, ${ghosted.toLocaleString()} not yet built${trolley}`;
}

export function drawHistoryOverlay(ctx, { year, buildings, eraYears, P, scale, W, H, t, reduced = false }) {
  const y = Math.round(Number(year) || 2026);
  const sec = reduced ? 0 : t / 1000;
  let standing = 0;

  ctx.save();
  // 1. Subtle sepia archival parchment tint proportional to how far back in time we are
  if (y < 2026) {
    const depth = Math.min(1, (2026 - y) / 110);
    ctx.fillStyle = `rgba(118, 86, 48, ${(0.08 + depth * 0.14).toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);
  }

  // 2. Disappearing City: buildings built AFTER `year` become sepia blueprint ghosts
  if (buildings && eraYears && y < 2026) {
    for (let i = 0; i < buildings.length; i++) {
      const built = eraYears[i];
      const b = buildings[i];
      if (built <= y) {
        standing++;
        continue;
      }
      const [sx, sy] = P(b.ring[0][0], b.ring[0][1], b.top);
      if (sx < -70 || sy < -70 || sx > W + 70 || sy > H + 70) continue;
      ctx.beginPath();
      b.ring.forEach(([e, n], idx) => {
        const [x, yPx] = P(e, n, b.top);
        if (idx === 0) ctx.moveTo(x, yPx); else ctx.lineTo(x, yPx);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(232, 220, 196, 0.56)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(116, 86, 56, 0.48)';
      ctx.lineWidth = 0.9;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  } else if (buildings) {
    standing = buildings.length;
  }

  // 3. 1927 Great Vermont Flood high-water ribbon on Winooski River
  if (y >= 1925 && y <= 1932) {
    ctx.strokeStyle = 'rgba(72, 138, 178, 0.55)';
    ctx.lineWidth = Math.max(6, Math.min(20, 12 * scale));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    FLOOD_1927_ENU.forEach(([e, n, u], idx) => {
      const [x, yPx] = P(e, n, u);
      if (idx === 0) ctx.moveTo(x, yPx); else ctx.lineTo(x, yPx);
    });
    ctx.stroke();
  }

  // 4. Burlington Traction Co. overhead rails + vintage yellow streetcars (1885 to 1929)
  const trolleyBoxes = [];
  if (trolleysRunningIn(y)) {
    for (const line of TROLLEY_LINES) {
      // Steel trolley track & catenary line
      ctx.strokeStyle = 'rgba(104, 72, 34, 0.55)';
      ctx.lineWidth = Math.max(1.4, Math.min(3.2, 1.8 * scale));
      ctx.beginPath();
      line.enu.forEach(([e, n, u], idx) => {
        const [x, yPx] = P(e, n, u + 0.5);
        if (idx === 0) ctx.moveTo(x, yPx); else ctx.lineTo(x, yPx);
      });
      ctx.stroke();

      // Animated vintage yellow Burlington Traction streetcar
      const pos = trolleyPositionAt(line, sec);
      const [tx, ty] = P(pos.e, pos.n, pos.u + 1.5);
      if (tx < -60 || ty < -60 || tx > W + 60 || ty > H + 60) continue;
      const [ax, ay] = P(pos.e + pos.de * 10, pos.n + pos.dn * 10, pos.u + 1.5);
      const ang = Math.atan2(ay - ty, ax - tx);
      const sz = Math.max(1.0, Math.min(2.4, scale * 0.95));

      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(ang);
      // Soft ground shadow
      ctx.fillStyle = 'rgba(26, 18, 10, 0.35)';
      ctx.fillRect(-9 * sz, -3 * sz, 18 * sz, 7 * sz);
      // Traction-yellow car body
      ctx.fillStyle = '#f2be35';
      ctx.strokeStyle = '#2d2417';
      ctx.lineWidth = 1.25;
      ctx.fillRect(-8.5 * sz, -4.5 * sz, 17 * sz, 8 * sz);
      ctx.strokeRect(-8.5 * sz, -4.5 * sz, 17 * sz, 8 * sz);
      // Forest green belt rail & clerestory roof
      ctx.fillStyle = '#245238';
      ctx.fillRect(-8.2 * sz, 1.2 * sz, 16.4 * sz, 1.8 * sz);
      ctx.fillStyle = '#d99e26';
      ctx.fillRect(-6 * sz, -3.2 * sz, 12 * sz, 3.2 * sz);
      // Warm incandescent headlamp
      ctx.fillStyle = '#fff3b8';
      ctx.beginPath(); ctx.arc(8.6 * sz, -0.5 * sz, 2.0 * sz, 0, 6.283); ctx.fill();
      // Trolley pole & occasional overhead wire spark
      ctx.strokeStyle = '#3b2e1d';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(-2 * sz, -1 * sz); ctx.lineTo(-7 * sz, -5.5 * sz); ctx.stroke();
      if (!reduced && Math.sin(sec * 13 + line.phase * 25) > 0.92) {
        ctx.fillStyle = '#a8e8ff';
        ctx.beginPath(); ctx.arc(-7 * sz, -5.5 * sz, 3.2 * sz, 0, 6.283); ctx.fill();
      }
      ctx.restore();
      trolleyBoxes.push({ line, x: tx, y: ty });
    }
  }

  ctx.restore();
  return { standing, total: buildings ? buildings.length : 0, trolleyBoxes };
}

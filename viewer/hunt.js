// Interactive "Burlington Scavenger Hunt" mini-game:
// Daily Challenge seeded by Burlington local date, themed decks (All, Waterfront, Downtown, Beyond),
// hot/cold ENU distance and compass feedback on every map tap, localStorage streaks and best scores,
// and a shareable emoji scorecard with a direct link back to the challenge.
import { llaToEnu } from './geo.js';
import { burlingtonClock } from './transit.js';

export const HUNT_THEMES = {
  all: { id: 'all', label: 'All Burlington' },
  waterfront: { id: 'waterfront', label: 'Waterfront & Lake' },
  downtown: { id: 'downtown', label: 'Downtown & Hilltop' },
  beyond: { id: 'beyond', label: 'Winooski & Beyond' },
};

export const HUNT_CLUES = [
  {
    name: 'Church Street Marketplace',
    theme: 'downtown',
    clue: 'Four car-free blocks of brick pedestrian mall where buskers play in summer and holiday lights glow in winter.',
    hint: 'Right in the heart of Downtown Burlington, running north to south between Pearl and Main.',
    lat: 44.47870, lon: -73.21267, angle: 0, radiusM: 175,
  },
  {
    name: 'The Flynn',
    theme: 'downtown',
    clue: 'A 1930 Art Deco movie palace turned concert hall on Main Street, one block south of City Hall Park.',
    hint: 'Look along Main Street just south of City Hall Park in Downtown.',
    lat: 44.47547, lon: -73.21304, angle: 0, radiusM: 135,
  },
  {
    name: 'City Hall Park',
    theme: 'downtown',
    clue: 'A leafy downtown square facing Burlington City Hall where the farmers market and summer concerts gather.',
    hint: 'Between St. Paul Street and Church Street, right across from Main Street.',
    lat: 44.47650, lon: -73.21345, angle: 0, radiusM: 140,
  },
  {
    name: 'The breakwater lights',
    theme: 'waterfront',
    clue: 'A long stone wall out in Burlington Bay sheltering the harbor, guarded by two small historic lighthouses.',
    hint: 'Look out into Lake Champlain directly west of Waterfront Park.',
    lat: 44.48055, lon: -73.22978, angle: 0, radiusM: 220,
  },
  {
    name: 'Winooski Falls and the mills',
    theme: 'beyond',
    clue: 'Whitewater drops past historic red-brick woolen mills right beside a famous traffic circle.',
    hint: 'Head northeast across the river to downtown Winooski.',
    lat: 44.48914, lon: -73.18382, angle: 3, radiusM: 185,
  },
  {
    name: 'Union Station',
    theme: 'downtown',
    clue: "A 1916 brick train station at the foot of Main Street where Amtrak's Ethan Allen Express rolls in from NYC.",
    hint: 'At the bottom of Main Street right near the waterfront rail tracks.',
    lat: 44.47578, lon: -73.21951, angle: 0, radiusM: 145,
  },
  {
    name: 'UVM and Ira Allen Chapel',
    theme: 'downtown',
    clue: 'A tall white steeple on the hill east of downtown, rising from a university chartered in 1791.',
    hint: 'Climb east up the Hill Section toward the University Green.',
    lat: 44.47984, lon: -73.19909, angle: 0, radiusM: 180,
  },
  {
    name: 'Battery Park',
    theme: 'waterfront',
    clue: 'A grassy bluff above the lake where War of 1812 cannons once stood, and where locals gather for Adirondack sunsets.',
    hint: 'Just northwest of Downtown, overlooking Waterfront Park and the bay.',
    lat: 44.47981, lon: -73.21930, angle: 0, radiusM: 165,
  },
  {
    name: 'ECHO',
    theme: 'waterfront',
    clue: "Lake Champlain's glass-and-timber science center and aquarium, perched right on the waterfront.",
    hint: "On the water's edge at the foot of College Street, beside the Boathouse.",
    lat: 44.47656, lon: -73.22102, angle: 0, radiusM: 145,
  },
  {
    name: "Ben & Jerry's first scoop shop",
    theme: 'downtown',
    clue: 'The downtown corner where Ben and Jerry renovated a gas station in 1978 to scoop their very first cones.',
    hint: 'Corner of St. Paul Street and College Street, right near City Hall Park.',
    lat: 44.47703, lon: -73.21410, angle: 0, radiusM: 135,
  },
  {
    name: 'Pine Street and the South End',
    theme: 'downtown',
    clue: 'Old brick factories turned art studios, breweries, and coffee roasters lining a straight avenue south of downtown.',
    hint: 'Follow Pine Street south from Main Street into the South End Arts District.',
    lat: 44.46300, lon: -73.21430, angle: 0, radiusM: 210,
  },
  {
    name: 'Waterfront Park',
    theme: 'waterfront',
    clue: 'A broad green lawn beside the Burlington Bike Path where summer festivals and sunset crowds line the boardwalk.',
    hint: 'Directly west of downtown along the shore of Burlington Bay.',
    lat: 44.47893, lon: -73.22136, angle: 0, radiusM: 175,
  },
  {
    name: 'King Street ferry dock',
    theme: 'waterfront',
    clue: 'The historic ferry slip where Lake Champlain boats depart west across the broad lake toward Port Kent.',
    hint: 'Just south of ECHO and Union Station at the foot of King Street.',
    lat: 44.47440, lon: -73.22190, angle: 0, radiusM: 165,
  },
  {
    name: 'Oakledge Park',
    theme: 'waterfront',
    clue: 'Rocky lakeside swimming coves and an accessible treehouse along the South End bike path.',
    hint: 'Follow the Lake Champlain shoreline south past Pine Street.',
    lat: 44.45442, lon: -73.22712, angle: 0, radiusM: 210,
  },
  {
    name: 'North Beach',
    theme: 'waterfront',
    clue: "Burlington's widest sandy crescent beach, tucked below the cliffs and campground north of the waterfront.",
    hint: 'Follow the bike path northwest past Battery Park toward the New North End.',
    lat: 44.49171, lon: -73.23949, angle: 0, radiusM: 230,
  },
  {
    name: 'Ethan Allen Homestead',
    theme: 'beyond',
    clue: "A quiet 1787 farmhouse tucked along the Intervale river bend where the Green Mountain Boys' leader spent his last years.",
    hint: 'North of downtown along the Winooski River floodplain.',
    lat: 44.50620, lon: -73.22957, angle: 3, radiusM: 220,
  },
  {
    name: 'The Winooski roundabout',
    theme: 'beyond',
    clue: 'An entire downtown wraps around one big traffic circle filled with restaurants and mills.',
    hint: 'Northeast corner of the core map, right north of Winooski Falls.',
    lat: 44.49120, lon: -73.18600, angle: 3, radiusM: 185,
  },
  {
    name: 'The Farm Barn, Shelburne Farms',
    theme: 'beyond',
    clue: 'A vast shingle-style 1890s courtyard barn standing among lakefront pastures south of Burlington.',
    hint: 'Head south along the Shelburne peninsula overlooking Lake Champlain.',
    lat: 44.39222, lon: -73.25683, angle: 0, radiusM: 260,
  },
  {
    name: 'Shelburne Museum and the Ticonderoga',
    theme: 'beyond',
    clue: 'A 220-foot Lake Champlain sidewheel steamboat resting high and dry on a lawn surrounded by historic buildings.',
    hint: 'South along Route 7 in Shelburne village.',
    lat: 44.37540, lon: -73.23227, angle: 0, radiusM: 250,
  },
  {
    name: 'Essex Five Corners',
    theme: 'beyond',
    clue: 'Five main roads meet beside an Amtrak rail station at the bustling village crossroads east of Winooski.',
    hint: 'Follow Route 15 east past Winooski into Essex Junction.',
    lat: 44.49060, lon: -73.11100, angle: 3, radiusM: 260,
  },
  {
    name: 'Charlotte Ferry Dock',
    theme: 'beyond',
    clue: 'A stone ferry landing on the southern shore where boats cross Lake Champlain year-round to Essex, New York.',
    hint: 'Far southwest shore of the extended map, south of Shelburne Point.',
    lat: 44.31680, lon: -73.29740, angle: 0, radiusM: 280,
  },
];

export function compassDirection(de, dn) {
  const dirs = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  const deg = ((Math.atan2(de, dn) * 180 / Math.PI) + 360) % 360;
  return dirs[Math.round(deg / 45) % 8];
}

// Burlington local YYYYMMDD string (handles EDT/EST automatically via burlingtonClock)
export function dailyDateKey(date = new Date()) {
  return burlingtonClock(date).ymd;
}

// Deterministic integer seed for a Burlington calendar day
export function dailySeedForDate(date = new Date()) {
  const ymd = Number(dailyDateKey(date));
  let z = (ymd | 0) ^ 0x5f3759df;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  return ((z ^ (z >>> 16)) >>> 0) || 1;
}

export function pickHuntDeck(count = 5, seed = Date.now(), theme = 'all') {
  let s = (seed | 0) || 1;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const pool = theme && theme !== 'all' && HUNT_THEMES[theme]
    ? HUNT_CLUES.filter(c => c.theme === theme)
    : HUNT_CLUES;
  const copy = pool.map(c => {
    const [e, n] = llaToEnu(c.lat, c.lon, 0);
    return { ...c, e, n };
  });
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.min(count, copy.length));
}

export function dailyHuntDeck(date = new Date()) {
  return pickHuntDeck(5, dailySeedForDate(date), 'all');
}

export function evaluateGuess(target, guessE, guessN, usedHint = false, attempts = 1) {
  const de = target.e - guessE;
  const dn = target.n - guessN;
  const distM = Math.hypot(de, dn);
  if (distM <= (target.radiusM || 160)) {
    const pts = Math.max(80, 200 - (usedHint ? 40 : 0) - Math.max(0, attempts - 1) * 15);
    const badge = !usedHint && attempts <= 2 ? '🟩' : '🟨';
    return { found: true, distM: Math.round(distM), points: pts, badge, message: `Found ${target.name}! +${pts} pts` };
  }
  const dir = compassDirection(de, dn);
  const pretty = distM >= 1000 ? `${(distM / 1000).toFixed(1)} km` : `${Math.round(distM / 10) * 10} m`;
  const temp = distM <= 340 ? '🔥 Red hot' : distM <= 780 ? '☀️ Getting warm' : '❄️ Cold';
  return { found: false, distM: Math.round(distM), points: 0, badge: null, message: `${temp}: ~${pretty} to the ${dir}` };
}

const STATS_KEY = 'iso-hunt-stats-v1';

function ymdToDayNumber(ymd) {
  if (!/^\d{8}$/.test(String(ymd || ''))) return null;
  const y = Number(ymd.slice(0, 4)), m = Number(ymd.slice(4, 6)), d = Number(ymd.slice(6, 8));
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function loadHuntStats(storage = globalThis.localStorage) {
  const empty = { streak: 0, lastDaily: null, dailyDone: {}, best: {} };
  if (!storage || typeof storage.getItem !== 'function') return empty;
  try {
    const parsed = JSON.parse(storage.getItem(STATS_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      streak: Number.isFinite(parsed.streak) ? parsed.streak : 0,
      lastDaily: typeof parsed.lastDaily === 'string' ? parsed.lastDaily : null,
      dailyDone: parsed.dailyDone && typeof parsed.dailyDone === 'object' ? parsed.dailyDone : {},
      best: parsed.best && typeof parsed.best === 'object' ? parsed.best : {},
    };
  } catch {
    return empty;
  }
}

export function recordHuntResult(storage = globalThis.localStorage, { daily = false, theme = 'all', dateKey = dailyDateKey(), score = 0 } = {}) {
  const stats = loadHuntStats(storage);
  const key = daily ? 'daily' : (HUNT_THEMES[theme] ? theme : 'all');
  stats.best[key] = Math.max(Number(stats.best[key]) || 0, Number(score) || 0);
  if (daily && /^\d{8}$/.test(String(dateKey))) {
    const prevDay = ymdToDayNumber(stats.lastDaily);
    const curDay = ymdToDayNumber(dateKey);
    if (stats.lastDaily === dateKey) {
      stats.streak = Math.max(1, stats.streak);
    } else if (prevDay != null && curDay != null && curDay - prevDay === 1) {
      stats.streak = (stats.streak || 0) + 1;
    } else {
      stats.streak = 1;
    }
    stats.lastDaily = dateKey;
    stats.dailyDone[dateKey] = Math.max(Number(stats.dailyDone[dateKey]) || 0, Number(score) || 0);
  }
  try { storage?.setItem?.(STATS_KEY, JSON.stringify(stats)); } catch {}
  return stats;
}

export function formatHuntScorecard(results, totalScore, url = 'https://isoburlington.com/', opts = {}) {
  const maxScore = results.length * 200;
  const row = results.map(r => r.badge || '⬜').join('');
  const base = String(url || 'https://isoburlington.com/').split('#')[0];
  let heading = 'Isometric Burlington Scavenger Hunt';
  let link = base;
  if (opts.daily) {
    const dk = opts.dateKey && /^\d{8}$/.test(opts.dateKey)
      ? `${opts.dateKey.slice(0, 4)}-${opts.dateKey.slice(4, 6)}-${opts.dateKey.slice(6, 8)}`
      : '';
    heading = `Isometric Burlington Daily Challenge${dk ? ' ' + dk : ''}`;
    link = `${base}#h=daily`;
  } else if (opts.theme && HUNT_THEMES[opts.theme]) {
    heading = `Isometric Burlington Hunt (${HUNT_THEMES[opts.theme].label})`;
    link = `${base}#h=${opts.theme}`;
  }
  return `🗺️ ${heading}\n${row}  ${totalScore}/${maxScore}\n${link}`;
}

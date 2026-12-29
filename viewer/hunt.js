// Interactive "Burlington Scavenger Hunt" mini-game:
// 5 visual clues per round across Burlington & Winooski landmarks, hot/cold ENU distance &
// compass feedback on every map tap, optional camera-angle hints, and a shareable emoji scorecard.
import { llaToEnu } from './geo.js';

export const HUNT_CLUES = [
  {
    name: 'Church Street Marketplace',
    clue: 'Four car-free blocks of brick pedestrian mall where buskers play in summer and holiday lights glow in winter.',
    hint: 'Right in the heart of Downtown Burlington, running north–south between Pearl and Main.',
    lat: 44.47870, lon: -73.21267, angle: 0, radiusM: 175,
  },
  {
    name: 'The Flynn',
    clue: 'A 1930 Art Deco movie palace turned concert hall on Main Street, one block south of City Hall Park.',
    hint: 'Look along Main Street just south of City Hall Park in Downtown.',
    lat: 44.47547, lon: -73.21304, angle: 0, radiusM: 135,
  },
  {
    name: 'The breakwater lights',
    clue: 'A long stone wall out in Burlington Bay sheltering the harbor, guarded by two small historic lighthouses.',
    hint: 'Look out into Lake Champlain directly west of Waterfront Park.',
    lat: 44.48055, lon: -73.22978, angle: 0, radiusM: 220,
  },
  {
    name: 'Winooski Falls and the mills',
    clue: 'Whitewater drops past historic red-brick woolen mills right beside a famous traffic circle.',
    hint: 'Head northeast across the river to downtown Winooski.',
    lat: 44.48914, lon: -73.18382, angle: 3, radiusM: 185,
  },
  {
    name: 'Union Station',
    clue: 'A 1916 brick train station at the foot of Main Street where Amtrak’s Ethan Allen Express rolls in from NYC.',
    hint: 'At the bottom of Main Street right near the waterfront rail tracks.',
    lat: 44.47578, lon: -73.21951, angle: 0, radiusM: 145,
  },
  {
    name: 'UVM and Ira Allen Chapel',
    clue: 'A tall white steeple on the hill east of downtown, rising from a university chartered in 1791.',
    hint: 'Climb east up the Hill Section toward the University Green.',
    lat: 44.47984, lon: -73.19909, angle: 0, radiusM: 180,
  },
  {
    name: 'Battery Park',
    clue: 'A grassy bluff above the lake where War of 1812 cannons once stood—and where locals gather for Adirondack sunsets.',
    hint: 'Just northwest of Downtown, overlooking Waterfront Park and the bay.',
    lat: 44.47981, lon: -73.21930, angle: 0, radiusM: 165,
  },
  {
    name: 'ECHO',
    clue: 'Lake Champlain’s glass-and-timber science center and aquarium, perched right on the waterfront.',
    hint: 'On the water’s edge at the foot of College Street, beside the Boathouse.',
    lat: 44.47656, lon: -73.22102, angle: 0, radiusM: 145,
  },
  {
    name: "Ben & Jerry's first scoop shop",
    clue: 'The downtown corner where Ben and Jerry renovated a gas station in 1978 to scoop their very first cones.',
    hint: 'Corner of St. Paul Street and College Street, right near City Hall Park.',
    lat: 44.47703, lon: -73.21410, angle: 0, radiusM: 135,
  },
  {
    name: 'Oakledge Park',
    clue: 'Rocky lakeside swimming coves and an accessible treehouse along the South End bike path.',
    hint: 'Follow the Lake Champlain shoreline south past Pine Street.',
    lat: 44.45442, lon: -73.22712, angle: 0, radiusM: 210,
  },
  {
    name: 'Ethan Allen Homestead',
    clue: 'A quiet 1787 farmhouse tucked along the Intervale river bend where the Green Mountain Boys’ leader spent his last years.',
    hint: 'North of downtown along the Winooski River floodplain.',
    lat: 44.50620, lon: -73.22957, angle: 3, radiusM: 220,
  },
  {
    name: 'The Winooski roundabout',
    clue: 'An entire downtown wraps around one big traffic circle filled with restaurants and mills.',
    hint: 'Northeast corner of the map, right north of Winooski Falls.',
    lat: 44.49120, lon: -73.18600, angle: 3, radiusM: 185,
  },
];

export function compassDirection(de, dn) {
  const dirs = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  const deg = ((Math.atan2(de, dn) * 180 / Math.PI) + 360) % 360;
  return dirs[Math.round(deg / 45) % 8];
}

export function pickHuntDeck(count = 5, seed = Date.now()) {
  let s = (seed | 0) || 1;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const copy = HUNT_CLUES.map(c => {
    const [e, n] = llaToEnu(c.lat, c.lon, 0);
    return { ...c, e, n };
  });
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.min(count, copy.length));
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
  return { found: false, distM: Math.round(distM), points: 0, badge: null, message: `${temp} — ~${pretty} to the ${dir}` };
}

export function formatHuntScorecard(results, totalScore, url = 'https://isoburlington.com/') {
  const maxScore = results.length * 200;
  const row = results.map(r => r.badge || '⬜').join('');
  return `🗺️ Isometric Burlington Scavenger Hunt\n${row}  ${totalScore}/${maxScore}\n${url}`;
}

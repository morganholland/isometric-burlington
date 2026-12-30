// Dynamic Open Graph travel-poster social preview card for Isometric Burlington.
// GET /api/og?title=...&sub=...&mode=day|night|foliage|winter|fireworks|champ|hunt
// Zero external dependencies; returns a crisp 1200x630 SVG card cached at Vercel's edge.

const PALETTES = {
  day:       { sky0: '#e9f2f7', sky1: '#f5ead6', sun: '#fff4cf', mtn1: '#8ca4b8', mtn2: '#5f7e94', lake0: '#205d88', lake1: '#153f61', accent: '#b8462d', ink: '#17232c', sub: '#3e5363', card: 'rgba(248,244,234,0.92)' },
  night:     { sky0: '#0b1526', sky1: '#182b47', sun: '#e8f1ff', mtn1: '#1e334f', mtn2: '#132236', lake0: '#0d2238', lake1: '#071423', accent: '#f0825a', ink: '#f2f5f7', sub: '#a6bac9', card: 'rgba(15,24,36,0.88)' },
  foliage:   { sky0: '#f5d6b0', sky1: '#fae8cc', sun: '#fff2c2', mtn1: '#b56e4d', mtn2: '#7a4b43', lake0: '#27597a', lake1: '#183a54', accent: '#c94c24', ink: '#261812', sub: '#5c4134', card: 'rgba(252,246,236,0.92)' },
  winter:    { sky0: '#d7e6f2', sky1: '#eef5fa', sun: '#ffffff', mtn1: '#9fb4c7', mtn2: '#7893ab', lake0: '#496f8c', lake1: '#2e4e68', accent: '#2c6e9b', ink: '#162430', sub: '#485f70', card: 'rgba(246,250,253,0.92)' },
  fireworks: { sky0: '#091121', sky1: '#1b2442', sun: '#ffd36b', mtn1: '#1c2845', mtn2: '#111b30', lake0: '#0c1d33', lake1: '#061121', accent: '#ff7b54', ink: '#f5f7fa', sub: '#b2c3d4', card: 'rgba(14,22,36,0.88)' },
  champ:     { sky0: '#cbe6e8', sky1: '#eef6f2', sun: '#fff8db', mtn1: '#6e999e', mtn2: '#46747d', lake0: '#1b6475', lake1: '#104452', accent: '#1f7a68', ink: '#12262b', sub: '#3a5961', card: 'rgba(245,250,248,0.92)' },
  hunt:      { sky0: '#f4e6cf', sky1: '#fbf3e4', sun: '#fff5d1', mtn1: '#8b99a8', mtn2: '#576f82', lake0: '#1f5a82', lake1: '#133a56', accent: '#c2462d', ink: '#1d242b', sub: '#4a5a68', card: 'rgba(252,248,239,0.94)' },
};

export function escapeXml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderOgSvg({ title = 'Isometric Burlington', sub = 'Burlington, Vermont drawn as a turnable isometric city map', mode = 'day' } = {}) {
  const cleanMode = Object.prototype.hasOwnProperty.call(PALETTES, mode) ? mode : 'day';
  const p = PALETTES[cleanMode];
  const safeTitle = escapeXml(String(title).trim().slice(0, 64) || 'Isometric Burlington');
  const safeSub = escapeXml(String(sub).trim().slice(0, 96) || 'Burlington, Vermont · Lake Champlain');
  const badge = cleanMode === 'hunt' ? 'SCAVENGER HUNT'
    : cleanMode === 'fireworks' ? 'WATERFRONT FIREWORKS'
    : cleanMode === 'champ' ? 'LAKE CHAMPLAIN LEGEND'
    : cleanMode === 'foliage' ? 'PEAK VERMONT FOLIAGE'
    : cleanMode === 'winter' ? 'WINTER ON THE LAKE'
    : cleanMode === 'night' ? 'AFTER DARK'
    : 'ISOMETRIC CITY MAP';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${p.sky0}"/>
      <stop offset="100%" stop-color="${p.sky1}"/>
    </linearGradient>
    <linearGradient id="lake" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${p.lake0}"/>
      <stop offset="100%" stop-color="${p.lake1}"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#sky)"/>
  <circle cx="965" cy="148" r="64" fill="${p.sun}" opacity="0.92"/>
  <circle cx="965" cy="148" r="102" fill="${p.sun}" opacity="0.22"/>
  <path d="M0 365 L150 285 L290 330 L470 250 L640 315 L810 242 L985 305 L1200 255 L1200 410 L0 410 Z" fill="${p.mtn1}" opacity="0.72"/>
  <path d="M0 390 L210 318 L395 362 L585 298 L770 354 L965 300 L1200 342 L1200 430 L0 430 Z" fill="${p.mtn2}"/>
  <rect x="0" y="388" width="1200" height="242" fill="url(#lake)"/>
  <!-- Isometric breakwater & shimmer bands -->
  <path d="M120 458 L540 432 L890 444" stroke="#d9d1c0" stroke-width="5" stroke-linecap="round" opacity="0.78"/>
  <g stroke="${p.sun}" stroke-linecap="round" opacity="0.28">
    <line x1="780" y1="430" x2="1080" y2="430" stroke-width="3"/>
    <line x1="840" y1="458" x2="1060" y2="458" stroke-width="2.5"/>
    <line x1="880" y1="486" x2="1030" y2="486" stroke-width="2"/>
    <line x1="220" y1="510" x2="360" y2="510" stroke-width="2"/>
    <line x1="480" y1="548" x2="640" y2="548" stroke-width="2"/>
  </g>
  <!-- Title card -->
  <rect x="72" y="78" width="760" height="252" rx="18" fill="${p.card}" stroke="${p.accent}" stroke-opacity="0.35" stroke-width="2"/>
  <text x="112" y="132" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="18" font-weight="700" letter-spacing="3.5" fill="${p.accent}">${badge}</text>
  <text x="112" y="206" font-family="Georgia,'Times New Roman',serif" font-size="54" font-weight="700" fill="${p.ink}">${safeTitle}</text>
  <text x="112" y="256" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" font-size="25" fill="${p.sub}">${safeSub}</text>
  <text x="112" y="302" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="18" fill="${p.sub}" opacity="0.85">isoburlington.com · Burlington · South Burlington · Winooski</text>
</svg>`;
}

export default function handler(req, res) {
  const url = new URL(req.url, 'https://isoburlington.com');
  const q = url.searchParams;
  const explicitMode = q.get('mode');
  const se = q.get('se');
  const m = q.get('m');
  const t = q.get('t');
  const h = q.get('h');
  const scRaw = q.get('sc');
  const sc = scRaw != null && scRaw !== '' && Number.isFinite(Number(scRaw)) ? Number(scRaw) : null;
  const mode = explicitMode
    || (m === 'fireworks' || m === 'champ' ? m : null)
    || (h ? 'hunt' : null)
    || (se === 'foliage' || se === 'winter' ? se : null)
    || (t === 'night' || (sc != null && (sc < 360 || sc >= 1200)) ? 'night' : 'day');
  const w = q.get('w');
  const f = q.get('f');
  let sub = q.get('sub') || undefined;
  if (!sub && (w || f)) {
    const bits = ['Burlington, Vermont'];
    if (w && /^(clear|rain|snow|fog|storm)$/.test(w)) bits.push(w[0].toUpperCase() + w.slice(1));
    if (f && /^(bus|train|plane|boat)/.test(f)) bits.push(`Ride-Along (${f.split(':')[0]})`);
    sub = bits.join(' · ');
  }
  const svg = renderOgSvg({
    title: q.get('title') || undefined,
    sub,
    mode,
  });
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
  res.status(200).send(svg);
}

// Postcard & Poster Studio: compose framed snapshots (Viewport, 16:9 Wallpaper, 4:5 Social,
// or Vintage Vermont Postcard with mat border, title, compass and weather stamp).
import { snapshot, deliver } from './share.js';

export const PRESETS = [
  { id: 'postcard', label: 'Vermont Postcard', aspect: 3 / 2, frame: true },
  { id: 'viewport', label: 'Current View', aspect: null, frame: false },
  { id: 'wallpaper', label: '16:9 Wallpaper', aspect: 16 / 9, frame: false },
  { id: 'social', label: '4:5 Portrait', aspect: 4 / 5, frame: false },
];

export async function renderFramedCanvas({
  baseCanvas,
  preset = 'postcard',
  title = 'Burlington, Vermont',
  subtitle = '',
  northDeg = 0,
}) {
  const cfg = PRESETS.find(p => p.id === preset) || PRESETS[0];
  const sw = baseCanvas.width, sh = baseCanvas.height;
  // Center-crop source to target aspect ratio if requested
  let sx = 0, sy = 0, cw = sw, ch = sh;
  if (cfg.aspect) {
    const cur = sw / sh;
    if (cur > cfg.aspect) {
      cw = Math.round(sh * cfg.aspect);
      sx = Math.round((sw - cw) / 2);
    } else {
      ch = Math.round(sw / cfg.aspect);
      sy = Math.round((sh - ch) / 2);
    }
  }

  const out = document.createElement('canvas');
  if (!cfg.frame) {
    out.width = cw; out.height = ch;
    const ctx = out.getContext('2d');
    ctx.drawImage(baseCanvas, sx, sy, cw, ch, 0, 0, cw, ch);
    return out;
  }

  // Vintage Vermont postcard mat border
  const pad = Math.round(Math.min(cw, ch) * 0.055);
  const footH = Math.round(Math.min(cw, ch) * 0.145);
  out.width = cw + pad * 2;
  out.height = ch + pad * 2 + footH;
  const ctx = out.getContext('2d');

  ctx.fillStyle = '#f6f1e4';
  ctx.fillRect(0, 0, out.width, out.height);
  // Subtle inner hairline frame
  ctx.strokeStyle = 'rgba(28,39,49,0.18)';
  ctx.lineWidth = Math.max(1.5, pad * 0.06);
  ctx.strokeRect(pad - 2, pad - 2, cw + 4, ch + 4);
  ctx.drawImage(baseCanvas, sx, sy, cw, ch, pad, pad, cw, ch);

  // Typography footer on the cream mat
  const baseY = pad + ch + footH * 0.46;
  const titleSize = Math.max(20, Math.round(footH * 0.36));
  const subSize = Math.max(12, Math.round(footH * 0.19));
  ctx.fillStyle = '#13202a';
  ctx.font = `700 ${titleSize}px "Bricolage Grotesque", system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText(title.trim() || 'Isometric Burlington', pad, baseY);

  ctx.fillStyle = '#56656f';
  ctx.font = `500 ${subSize}px "IBM Plex Mono", monospace`;
  ctx.fillText(subtitle || 'isoburlington.com', pad, baseY + titleSize * 0.78);

  // Mini compass medallion on bottom-right of postcard mat
  const cr = Math.max(16, Math.round(footH * 0.28));
  const cx = out.width - pad - cr - 4, cy = pad + ch + footH * 0.54;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = 'rgba(19,32,42,0.28)';
  ctx.lineWidth = Math.max(1.5, cr * 0.07);
  ctx.beginPath(); ctx.arc(0, 0, cr, 0, 6.283); ctx.stroke();
  ctx.rotate((northDeg * Math.PI) / 180);
  ctx.fillStyle = '#b8462d';
  ctx.beginPath(); ctx.moveTo(0, -cr * 0.72); ctx.lineTo(cr * 0.2, 0); ctx.lineTo(-cr * 0.2, 0); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(19,32,42,0.35)';
  ctx.beginPath(); ctx.moveTo(0, cr * 0.72); ctx.lineTo(cr * 0.2, 0); ctx.lineTo(-cr * 0.2, 0); ctx.closePath(); ctx.fill();
  ctx.restore();

  return out;
}

export async function captureBaseCanvas(opts) {
  const { blob, drawn, asked } = await snapshot({ ...opts, caption: opts.caption ?? '' });
  if (!blob || (asked && !drawn)) return null;
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  bmp.close?.();
  return c;
}

export async function exportCanvas(canvas, filename) {
  const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.94));
  if (!blob) throw new Error('export failed');
  return deliver(blob, filename);
}

export const $ = s => document.querySelector(s);
export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const num = v => { if (v == null || v === '') return null; const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const pad = n => String(n).padStart(2, '0');
export const toInput = ts => { const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };
export const fromInput = v => { const t = new Date(v).getTime(); return isFinite(t) ? t : Date.now(); };
export const fmtT = ts => new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
export const fmtDay = ts => new Date(ts).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
export const fmtDS = ts => new Date(ts).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const dayKey = ts => { const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
export const eur = n => (n || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
export const f1 = n => (Math.round(n * 10) / 10).toLocaleString('de-DE');

function okLL(lat, lon) { return isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null; }

/** Dezimalgrad ("37.5083, 23.4533") oder Grad/Minuten ("37°30.50′N 023°27.20′E") */
export function parsePos(s) {
  s = String(s || '').trim(); if (!s) return null;
  let m = s.match(/(\d{1,2})\s*[°\s]\s*(\d{1,2}(?:[.,]\d+)?)\s*['′]?\s*([NSns])[\s,;]*(\d{1,3})\s*[°\s]\s*(\d{1,2}(?:[.,]\d+)?)\s*['′]?\s*([EOWeow])/);
  if (m) { let lat = +m[1] + num(m[2]) / 60, lon = +m[4] + num(m[5]) / 60; if (/s/i.test(m[3])) lat = -lat; if (/w/i.test(m[6])) lon = -lon; return okLL(lat, lon); }
  m = s.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*°?\s*[NnSs]?\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*°?\s*[EeOoWw]?\s*$/);
  if (m) return okLL(parseFloat(m[1]), parseFloat(m[2]));
  return null;
}
export function fmtPos(lat, lon) {
  const f = (v, p, n, w) => { const h = v >= 0 ? p : n; v = Math.abs(v); let d = Math.floor(v), m = (v - d) * 60; if (m >= 59.995) { d++; m = 0; } return String(d).padStart(w, '0') + '°' + m.toFixed(2).padStart(5, '0') + '′' + h; };
  return f(lat, 'N', 'S', 2) + ' ' + f(lon, 'E', 'W', 3);
}
/** Entfernung in Seemeilen */
export function dist(a, b) { const R = 3440.065, r = Math.PI / 180, dl = (b.lat - a.lat) * r, dn = (b.lon - a.lon) * r; const x = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
/** Peilung in Grad (0-360) von a nach b */
export function bearing(a, b) { const r = Math.PI / 180, y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r), x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r); return (Math.atan2(y, x) / r + 360) % 360; }

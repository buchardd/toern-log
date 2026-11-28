/* Routenkarte für den Törnbericht: OSM-/OpenSeaMap-Kacheln plus Tracks als Inline-SVG (druckbar). */
const SZ = 256;
const mx = (lon, z) => (lon + 180) / 360 * SZ * 2 ** z;
const my = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * SZ * 2 ** z; };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** lines: [{ pts: [[lat, lon], …], color }], marks: [{ lat, lon, label }] */
export function routeSvg(lines, marks) {
  const all = []; lines.forEach(l => l.pts.forEach(p => all.push(p))); marks.forEach(m => all.push([m.lat, m.lon]));
  if (!all.length) return '';
  let la0 = Math.min(...all.map(p => p[0])), la1 = Math.max(...all.map(p => p[0])), lo0 = Math.min(...all.map(p => p[1])), lo1 = Math.max(...all.map(p => p[1]));
  const pad = Math.max(0.03, (la1 - la0) * 0.12, (lo1 - lo0) * 0.12); la0 -= pad; la1 += pad; lo0 -= pad; lo1 += pad;
  let z = 12;
  for (; z > 4; z--) { const c = Math.floor(mx(lo1, z) / SZ) - Math.floor(mx(lo0, z) / SZ) + 1, r = Math.floor(my(la0, z) / SZ) - Math.floor(my(la1, z) / SZ) + 1; if (c * r <= 20) break; }
  const x0 = mx(lo0, z), x1 = mx(lo1, z), y0 = my(la1, z), y1 = my(la0, z), W = x1 - x0, H = y1 - y0;
  let s = `<svg viewBox="${x0.toFixed(1)} ${y0.toFixed(1)} ${W.toFixed(1)} ${H.toFixed(1)}" width="100%" style="background:#cfe3ea;display:block;max-height:560px" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Routenkarte">`;
  const tx0 = Math.floor(x0 / SZ), tx1 = Math.floor(x1 / SZ), ty0 = Math.floor(y0 / SZ), ty1 = Math.floor(y1 / SZ);
  for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) s += `<image href="https://tile.openstreetmap.org/${z}/${x}/${y}.png" x="${x * SZ}" y="${y * SZ}" width="${SZ}" height="${SZ}"/>`;
  for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) s += `<image href="https://tiles.openseamap.org/seamark/${z}/${x}/${y}.png" x="${x * SZ}" y="${y * SZ}" width="${SZ}" height="${SZ}"/>`;
  const u = W / 260;
  lines.forEach(l => { if (l.pts.length > 1) s += `<polyline fill="none" stroke="${l.color}" stroke-width="${(u * 1.6).toFixed(2)}" stroke-linejoin="round" stroke-linecap="round" opacity=".9" points="${l.pts.map(p => mx(p[1], z).toFixed(1) + ',' + my(p[0], z).toFixed(1)).join(' ')}"/>`; });
  marks.forEach(m => {
    const x = mx(m.lon, z).toFixed(1), y = my(m.lat, z).toFixed(1);
    s += `<circle cx="${x}" cy="${y}" r="${(u * 4.5).toFixed(2)}" fill="#c0392b" stroke="#fff" stroke-width="${(u * 1).toFixed(2)}"/><text x="${x}" y="${(+y + u * 1.8).toFixed(2)}" font-size="${(u * 5).toFixed(2)}" text-anchor="middle" fill="#fff" font-family="sans-serif" font-weight="700">${esc(m.label)}</text>`;
  });
  return s + '</svg>';
}

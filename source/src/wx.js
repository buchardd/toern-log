/* Wetter: Open-Meteo (open-meteo.com, Daten CC BY 4.0), im IndexedDB-Cache für Offline-Nutzung. */
import { cacheGet, cacheSet } from './osm.js';

const U = [0, 3, 6, 10, 16, 21, 27, 33, 40, 47, 55, 63];
export const bft = kn => { kn = Math.round(kn); for (let i = 0; i < U.length; i++) if (kn <= U[i]) return i; return 12; };
const P = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = d => P[Math.round((((d % 360) + 360) % 360) / 22.5) % 16];
/** Nördliche Winde (NW–NO), typisch für den Meltemi */
export const northerly = d => d >= 315 || d <= 60;

async function j(url, ms) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms || 12000);
  try { const r = await fetch(url, { signal: c.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); } finally { clearTimeout(t); }
}
const keyOf = (lat, lon) => 'wx|' + lat.toFixed(1) + ',' + lon.toFixed(1);

/** Liefert { ts, lat, lon, t[], kn[], dir[], gust[], pres[], wave[] } oder wirft einen Fehler. */
export async function getWx(lat, lon, opt) {
  opt = opt || {};
  const key = keyOf(lat, lon), c = await cacheGet(key);
  if (opt.cacheOnly) return c ? Object.assign({}, c, { cached: true }) : null;
  if (c && !opt.force && Date.now() - c.ts < 1800000) return Object.assign({}, c, { cached: true });
  try {
    const q = `latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&timeformat=unixtime&forecast_days=4&timezone=auto`;
    const [f, m] = await Promise.all([
      j(`https://api.open-meteo.com/v1/forecast?${q}&wind_speed_unit=kn&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl`, opt.ms),
      j(`https://marine-api.open-meteo.com/v1/marine?${q}&hourly=wave_height`, opt.ms).catch(() => null)
    ]);
    const h = f.hourly, wv = {};
    if (m && m.hourly && m.hourly.time) m.hourly.time.forEach((t, i) => { wv[t] = m.hourly.wave_height[i]; });
    const d = { ts: Date.now(), lat, lon, t: h.time, kn: h.wind_speed_10m, dir: h.wind_direction_10m, gust: h.wind_gusts_10m, pres: h.pressure_msl, wave: h.time.map(t => (wv[t] != null ? wv[t] : null)) };
    await cacheSet(key, d);
    return Object.assign({}, d, { cached: false });
  } catch (e) {
    if (c) return Object.assign({}, c, { cached: true, stale: true });
    throw e;
  }
}
/** Index der Stunde, die ts am nächsten liegt */
export function idxAt(d, ts) {
  let b = -1, bd = 1e18; d.t.forEach((t, i) => { const x = Math.abs(t * 1000 - ts); if (x < bd) { bd = x; b = i; } });
  return bd <= 2 * 3600000 ? b : -1;
}
export function at(d, ts) {
  const i = idxAt(d, ts); if (i < 0 || d.kn[i] == null) return null;
  return { kn: d.kn[i], bft: bft(d.kn[i]), dir: d.dir[i], wdir: compass(d.dir[i]), gust: d.gust[i], baro: d.pres[i] != null ? Math.round(d.pres[i]) : null, wave: d.wave[i] };
}
/** Auswertung der nächsten Stunden: Maximalwerte und Meltemi-Lage */
export function analyze(d, from, hours) {
  const r = { max: null, melt: null }, to = from + hours * 3600000;
  d.t.forEach((t, i) => {
    const ms = t * 1000; if (ms < from - 1800000 || ms > to || d.kn[i] == null) return;
    const b = bft(d.kn[i]);
    if (!r.max || d.kn[i] > r.max.kn) r.max = { kn: d.kn[i], bft: b, gust: d.gust[i], dir: d.dir[i], ts: ms };
    if (!r.melt && b >= 5 && northerly(d.dir[i])) r.melt = { kn: d.kn[i], bft: b, dir: d.dir[i], ts: ms };
  });
  return r;
}

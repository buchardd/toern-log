/* Hafen-, Anker- und Versorgungsdaten aus OpenStreetMap / OpenSeaMap (Overpass-API).
   Daten: © OpenStreetMap-Mitwirkende, ODbL. Von Freiwilligen gepflegt – vor Ort prüfen! */

export const KINDS = {
  marina: { label: 'Marina', color: '#1f78d1' },
  harbour: { label: 'Hafen', color: '#2e8b57' },
  anchorage: { label: 'Ankerplatz', color: '#d9822b' },
  mooring: { label: 'Boje / Muring', color: '#8e44ad' },
  service: { label: 'Versorgung', color: '#7f8c8d' }
};

const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

export function buildQuery(b) {
  const bb = `${b[0]},${b[1]},${b[2]},${b[3]}`;
  return `[out:json][timeout:90];(` +
    `nwr["seamark:type"~"^(harbour|anchorage|mooring|small_craft_facility)$"](${bb});` +
    `nwr["leisure"="marina"](${bb});` +
    `nwr["harbour"="yes"](${bb});` +
    `nwr["waterway"="fuel"](${bb});` +
    `);out center tags;`;
}

export async function fetchOsm(bbox) {
  const body = 'data=' + encodeURIComponent(buildQuery(bbox));
  let lastErr = null;
  for (const ep of ENDPOINTS) {
    try {
      const r = await fetch(ep, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      if (!r.ok) { lastErr = new Error('HTTP ' + r.status); continue; }
      const j = await r.json();
      if (!j || !Array.isArray(j.elements)) { lastErr = new Error('Unerwartete Antwort'); continue; }
      return classifyAll(j.elements);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Keine Verbindung');
}

function kindOf(t) {
  const st = t['seamark:type'];
  const cat = (t['seamark:harbour:category'] || '') + ';' + (t['harbour:category'] || '');
  if (t.leisure === 'marina' || /marina/.test(cat)) return 'marina';
  if (st === 'anchorage') return 'anchorage';
  if (st === 'mooring') return 'mooring';
  if (st === 'small_craft_facility' || t.waterway === 'fuel') return 'service';
  return 'harbour';
}

export function classifyAll(els) {
  const seen = new Set(), out = [];
  for (const el of els) {
    const t = el.tags || {};
    const lat = el.lat != null ? el.lat : el.center && el.center.lat;
    const lon = el.lon != null ? el.lon : el.center && el.center.lon;
    if (lat == null || lon == null) continue;
    const kind = kindOf(t);
    const name = t.name || t['seamark:name'] || t['name:en'] || '';
    const key = kind + '|' + name + '|' + lat.toFixed(3) + '|' + lon.toFixed(3);
    if (seen.has(key)) continue; seen.add(key);
    out.push({ id: el.type + '/' + el.id, kind, name, lat, lon, tags: pick(t) });
  }
  return out;
}

const KEEP = ['seamark:harbour:category', 'seamark:small_craft_facility:category', 'seamark:anchorage:category', 'seamark:mooring:category', 'harbour:category', 'website', 'contact:website', 'phone', 'contact:phone', 'description', 'note', 'fee', 'capacity', 'operator', 'seamark:radio_station:channel', 'vhf', 'leisure', 'waterway', 'seamark:type'];
function pick(t) { const o = {}; KEEP.forEach(k => { if (t[k] != null) o[k] = String(t[k]).slice(0, 300); }); return o; }

const DE = { visitor_berth: 'Gästeliegeplatz', bunkering: 'Bunkern', fuel_station: 'Tankstelle', water_tap: 'Wasser', electricity: 'Strom', toilets: 'WC', showers: 'Duschen', launderette: 'Waschsalon', boat_hoist: 'Bootskran', slipway: 'Slip', chandler: 'Yachtausrüster', crane: 'Kran', marina: 'Marina', marina_no_facilities: 'Marina ohne Versorgung', fishing: 'Fischerhafen', ferry: 'Fähre', yacht_club: 'Yachtclub', refuse_bin: 'Müll', pump_out: 'Abwasser-Absaugung', internet: 'Internet', provisions: 'Proviant', repair: 'Werkstatt' };
const tr = v => String(v).split(';').map(x => DE[x.trim()] || x.trim()).join(', ');

/** Liefert Textzeilen (ohne HTML) und optional eine Web-Adresse. */
export function describeTags(tags) {
  const lines = []; let web = '';
  const cats = [tags['seamark:harbour:category'], tags['harbour:category'], tags['seamark:small_craft_facility:category'], tags['seamark:anchorage:category'], tags['seamark:mooring:category']].filter(Boolean);
  if (cats.length) lines.push('Kategorie: ' + cats.map(tr).join('; '));
  if (tags.capacity) lines.push('Liegeplätze: ' + tags.capacity);
  if (tags.fee) lines.push('Gebühr: ' + tags.fee);
  if (tags.operator) lines.push('Betreiber: ' + tags.operator);
  const ph = tags.phone || tags['contact:phone']; if (ph) lines.push('Tel.: ' + ph);
  const ch = tags['seamark:radio_station:channel'] || tags.vhf; if (ch) lines.push('UKW-Kanal: ' + ch);
  if (tags.description) lines.push(tags.description);
  if (tags.note) lines.push(tags.note);
  const w = tags.website || tags['contact:website']; if (w && /^https?:\/\//i.test(w)) web = w;
  return { lines, web };
}

/* --- kleiner IndexedDB-Cache --- */
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('toern-log', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
export async function cacheGet(k) { try { const d = await idb(); return await new Promise(res => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); } catch (e) { return null; } }
export async function cacheSet(k, v) { try { const d = await idb(); await new Promise(res => { const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = res; }); } catch (e) { /* ignorieren */ } }

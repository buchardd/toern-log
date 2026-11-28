import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';
import './theme.css';
import { $, esc, num, uid, toInput, fromInput, fmtT, fmtDay, fmtDS, dayKey, eur, f1, parsePos, fmtPos, dist, bearing } from './util.js';
import { sha256hex, cloudConfigured, createCloudStore, createLocalStore } from './store.js';
import { KINDS, fetchOsm, describeTags, cacheGet, cacheSet } from './osm.js';
import { getWx, at as wxAt, analyze as wxAnalyze, bft as wxBft, compass as wxCompass } from './wx.js';
import { routeSvg } from './report.js';

const CFG = window.TOERN_CONFIG || {};
const BBOX = CFG.bbox || [36.70, 26.45, 37.50, 27.45];
const CLOUD = cloudConfigured(CFG.firebase);
const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const SEA_URL = 'https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png';

/* ---------- Konstanten ---------- */
const TYPES = {
  ablegen: { i: '⛵', l: 'Abgelegt' }, segel: { i: '🌬️', l: 'Segel gesetzt' }, reff: { i: '🪢', l: 'Gerefft' },
  motor_an: { i: '⚙️', l: 'Motor an' }, motor_aus: { i: '⏹️', l: 'Motor aus' }, anker: { i: '⚓', l: 'Geankert' },
  hafen: { i: '🏝️', l: 'Festgemacht' }, tanken: { i: '⛽', l: 'Getankt' }, wasser: { i: '💧', l: 'Wasser' },
  wache: { i: '🔔', l: 'Wachwechsel' }, wetter: { i: '🌤️', l: 'Wetter' }, position: { i: '📍', l: 'Positionsmeldung' }, vorfall: { i: '⚠️', l: 'Vorfall / Schaden' }, notiz: { i: '📝', l: 'Notiz' }
};
const QUICK = ['ablegen', 'segel', 'reff', 'motor_an', 'motor_aus', 'anker', 'hafen', 'tanken', 'wasser', 'wache', 'wetter', 'position', 'vorfall'];
const CATS = ['Hafen / Marina', 'Diesel', 'Wasser / Strom', 'Verpflegung', 'Restaurant', 'Sonstiges'];
const DEFAULTS = {
  papiere: ['Skipper-Befähigungsnachweis (z. B. SBF See / SKS / ICC)', 'Funkzeugnis (z. B. SRC)', 'Charter-Vertrag und Übergabe-Unterlagen', 'Versicherungsnachweis', 'Crewliste mit Ausweisdaten', 'Personalausweise / Reisepässe aller Crewmitglieder', 'Transit Log / Hafenpapiere (über Charterbasis klären)', 'Cruising-Abgabe (TEPAI) – über Charterbasis klären'],
  uebergabe: ['Schäden / Kratzer am Rumpf fotografieren', 'Dieselstand notieren', 'Wassertank-Stand notieren', 'Gasflasche und Herd prüfen', 'Rettungswesten, Lifelines, Rettungsmittel prüfen', 'Funkgerät (UKW) und Notfunk prüfen', 'Anker, Kette und Ankerwinde testen', 'Lenzpumpe / Bilge prüfen', 'Segel, Reffsystem und Baum prüfen', 'Dinghi und Außenborder prüfen', 'Plotter, Tiefenmesser, Windanzeige testen', 'Feuerlöscher und Erste-Hilfe-Set kontrollieren', 'Seekarten / Hafenhandbuch an Bord'],
  rueckgabe: ['Diesel auffüllen (Beleg aufheben)', 'Schiff aufräumen, Müll entsorgen', 'Dinghi sichern / Außenborder abbauen', 'Neue Schäden melden und fotografieren', 'Persönliche Sachen und Papiere eingesammelt', 'Kaution / Abnahme mit der Charterbasis']
};
const LISTS = [['papiere', 'Papiere und Unterlagen'], ['uebergabe', 'Übernahme-Check'], ['rueckgabe', 'Rückgabe-Check']];
const TRACK_COLORS = ['#0b6e8a', '#d9822b', '#8e44ad', '#2e8b57', '#c0392b', '#1f78d1'];

/* ---------- Zustand ---------- */
const S = { entries: [], expenses: [], ports: [], crew: [], checks: [], tracks: [], meta: [], legs: [] };
const ui = { tab: 'karte', st: null, layers: { sea: true, osm: true, ports: true, entries: true, tracks: true, plan: true } };
let store = null, prefs = {}, osmItems = [], osmTs = 0;
const PK = 'toern.prefs.v1';
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PK) || '{}'); } catch (e) { return {}; } };
const savePrefs = p => { try { localStorage.setItem(PK, JSON.stringify(p)); } catch (e) { /* ignorieren */ } };
const meta = id => S.meta.find(m => m.id === id) || null;
const trip = () => meta('trip') || {};
const putMeta = (id, o) => store.put('meta', Object.assign({}, o, { id }));
const norm = c => String(c || '').toLowerCase().replace(/[\s\-_]/g, '');

function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2800); }

/* ---------- Auswertung ---------- */
function trackNm() { return Object.values(bestTracks()).reduce((a, b) => a + b.nm, 0); }
function stats() {
  const es = [...S.entries].sort((a, b) => a.ts - b.ts);
  let nmE = 0, prev = null, mot = 0, start = null, fuel = 0;
  es.forEach(e => {
    if (e.lat != null && e.lon != null) { if (prev) nmE += dist(prev, e); prev = e; }
    if (e.type === 'motor_an' && start == null) start = e.ts;
    if (e.type === 'motor_aus' && start != null) { mot += e.ts - start; start = null; }
    if (e.type === 'tanken' && e.liter != null) fuel += e.liter;
  });
  const running = start != null; if (running) mot += Math.max(0, Date.now() - start);
  const nmT = trackNm();
  return { nm: nmT > 0 ? nmT : nmE, fromTrack: nmT > 0, mot: mot / 3600000, running, fuel, n: es.length };
}
function settle() {
  const ex = S.expenses.filter(x => x.payer && x.amount > 0);
  const total = ex.reduce((a, x) => a + x.amount, 0);
  const names = [...new Set(S.crew.map(c => c.name).concat(ex.map(x => x.payer)))].filter(Boolean);
  const tr = []; if (!names.length || !total) return { total, names, tr, share: 0 };
  const share = total / names.length, bal = {}; names.forEach(n => bal[n] = -share); ex.forEach(x => { bal[x.payer] += x.amount; });
  const cr = [], debt = [];
  names.forEach(n => { const b = Math.round(bal[n] * 100) / 100; if (b > 0.004) cr.push({ n, a: b }); else if (b < -0.004) debt.push({ n, a: -b }); });
  const srt = () => { cr.sort((a, b) => b.a - a.a); debt.sort((a, b) => b.a - a.a); }; srt();
  while (cr.length && debt.length) {
    const t = Math.min(cr[0].a, debt[0].a); tr.push({ from: debt[0].n, to: cr[0].n, a: t });
    cr[0].a -= t; debt[0].a -= t; if (cr[0].a < 0.005) cr.shift(); if (debt[0].a < 0.005) debt.shift(); srt();
  }
  return { total, names, tr, share };
}

/* ---------- GPS ---------- */
const gps = { fix: null, id: null, follow: false, err: '' };
function gpsStart() {
  if (!navigator.geolocation) { toast('Dieses Gerät/Browser bietet kein GPS.'); return; }
  if (gps.id != null) return;
  gps.err = '';
  gps.id = navigator.geolocation.watchPosition(onPos, e => {
    gps.err = e.code === 1 ? 'Standortzugriff verweigert – in den Browser-/App-Einstellungen erlauben.' : e.code === 2 ? 'Kein GPS-Signal.' : 'GPS-Zeitüberschreitung.';
    updateGpsUi();
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  updateGpsUi();
}
function gpsStop() { if (gps.id != null && navigator.geolocation) navigator.geolocation.clearWatch(gps.id); gps.id = null; gps.fix = null; renderMe(); updateGpsUi(); }
function onPos(p) {
  const c = p.coords;
  const sog = c.speed != null && !isNaN(c.speed) ? c.speed * 1.943844 : null;
  gps.fix = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, sog, cog: c.heading != null && !isNaN(c.heading) && sog != null && sog > 0.8 ? c.heading : null, ts: p.timestamp || Date.now() };
  gps.err = '';
  renderMe(); trackOnFix(); anchorOnFix(); updateGpsUi(); planLive();
  if (gps.follow && map) map.setView([gps.fix.lat, gps.fix.lon], Math.max(map.getZoom(), 13), { animate: false });
}
const gpsFresh = () => gps.fix && Date.now() - gps.fix.ts < 60000 ? gps.fix : null;
function updateGpsUi() {
  const g = $('#gpsinfo'); if (g) {
    const f = gps.fix;
    g.textContent = gps.err ? '⚠ ' + gps.err : f ? `📍 ${fmtPos(f.lat, f.lon)} · ±${Math.round(f.acc)} m` + (f.sog != null ? ` · ${f1(f.sog)} kn` : '') + (f.cog != null ? ` · ${Math.round(f.cog)}°` : '') : gps.id != null ? 'Suche GPS-Signal …' : osmItems.length ? 'GPS aus. „📡 GPS“ tippen für deine Position.' : 'GPS aus. Für Häfen und Buchten „⟳ Häfen“ tippen (Internet nötig).';
  }
  const set = (id, on) => { const b = $(id); if (b) b.classList.toggle('on', !!on); };
  set('#b_gps', gps.id != null); set('#b_follow', gps.follow); set('#b_track', trk.on); set('#b_wake', wake.want);
}

/* ---------- Track-Aufzeichnung ---------- */
const trk = { on: false, last: null, buf: [], lastFlush: 0 };
const trackDocId = () => (prefs.device || 'dev') + '_' + dayKey(Date.now());
function trackOnFix() {
  if (!trk.on || !gps.fix) return; const f = gps.fix; if (f.acc > 100) return;
  const now = Date.now();
  if (trk.last) { const dt = now - trk.last.t, dm = dist(trk.last, f) * 1852; if (dt < 30000 || (dm < 15 && dt < 180000)) return; }
  trk.last = { t: now, lat: f.lat, lon: f.lon };
  trk.buf.push({ t: now, la: +f.lat.toFixed(5), lo: +f.lon.toFixed(5) });
  if (trk.buf.length >= 5 || now - trk.lastFlush > 300000) flushTrack();
}
function flushTrack() {
  if (!trk.buf.length || !store) return;
  const pts = trk.buf.splice(0); trk.lastFlush = Date.now();
  store.trackAppend(trackDocId(), { dev: prefs.device, name: prefs.name || '', day: dayKey(Date.now()) }, pts);
}
function trackToggle() {
  if (!trk.on) { trk.on = true; trk.last = null; trk.lastFlush = Date.now(); gpsStart(); toast('Track-Aufzeichnung läuft (nur bei geöffneter App).'); }
  else { trk.on = false; flushTrack(); toast('Track gestoppt.'); }
  updateGpsUi();
}

/* ---------- Bildschirm wach ---------- */
const wake = { want: false, lock: null };
async function wakeOn() {
  wake.want = true;
  try { if (!navigator.wakeLock) throw new Error('nicht unterstützt'); wake.lock = await navigator.wakeLock.request('screen'); }
  catch (e) { toast('Bildschirm-wach-halten nicht möglich: Bildschirmsperre bitte manuell verlängern.'); }
  updateGpsUi();
}
function wakeOff() { wake.want = false; try { if (wake.lock) wake.lock.release(); } catch (e) { /* egal */ } wake.lock = null; updateGpsUi(); }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wake.want) wakeOn();
  if (document.visibilityState === 'hidden') flushTrack();
});

/* ---------- Ankeralarm ---------- */
const AK = 'toern.anchor.v1';
const anc = { active: false, lat: 0, lon: 0, radius: 50, breach: 0, ringing: false, silencedUntil: 0, lastFix: 0, dist: null };
let audio = null, beepTimer = null;
try { const a = JSON.parse(localStorage.getItem(AK) || 'null'); if (a) { anc.lat = a.lat; anc.lon = a.lon; anc.radius = a.radius; anc.saved = true; } } catch (e) { /* ignorieren */ }
function audioUnlock() { try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch (e) { audio = null; } }
function beep() {
  if (!audio) return; try {
    const o = audio.createOscillator(), g = audio.createGain(); o.type = 'square'; o.frequency.value = 880; g.gain.value = 0.35;
    o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.4);
  } catch (e) { /* ignorieren */ }
}
function ringStart(msg) {
  if (anc.ringing) return; anc.ringing = true;
  $('#alarm_msg').textContent = '⚓ ANKERALARM – ' + msg; $('#alarm').hidden = false;
  beep(); beepTimer = setInterval(() => { beep(); try { navigator.vibrate && navigator.vibrate([400, 200, 400]); } catch (e) { /* iOS */ } }, 900);
}
function ringStop(silence) {
  clearInterval(beepTimer); beepTimer = null; anc.ringing = false; $('#alarm').hidden = true;
  if (silence) anc.silencedUntil = Date.now() + 60000;
}
function ancArm(lat, lon, radius) {
  anc.lat = lat; anc.lon = lon; anc.radius = radius; anc.active = true; anc.breach = 0; anc.lastFix = Date.now(); anc.dist = null; anc.silencedUntil = 0;
  try { localStorage.setItem(AK, JSON.stringify({ lat, lon, radius })); } catch (e) { /* ignorieren */ }
  audioUnlock(); gpsStart(); wakeOn(); render();
}
function ancDisarm() { anc.active = false; ringStop(false); render(); }
function anchorOnFix() {
  if (!anc.active || !gps.fix) return; const f = gps.fix; anc.lastFix = Date.now();
  const d = dist({ lat: anc.lat, lon: anc.lon }, f) * 1852; anc.dist = d;
  if (f.acc <= Math.max(40, anc.radius * 0.5)) {
    if (d > anc.radius) { anc.breach++; if (anc.breach >= 2 && Date.now() > anc.silencedUntil) ringStart('Boot ' + Math.round(d) + ' m vom Ankerpunkt (Radius ' + Math.round(anc.radius) + ' m)'); }
    else { anc.breach = 0; if (anc.ringing) ringStop(false); }
  }
  ancLive();
}
setInterval(() => {
  if (anc.active && Date.now() - anc.lastFix > 90000 && Date.now() > anc.silencedUntil) ringStart('Kein GPS-Signal seit über 90 Sekunden');
  ancLive();
}, 10000);
function ancLive() {
  const el = $('#anc_live'); if (!el) return;
  if (!anc.active) { el.textContent = ''; return; }
  const age = Math.round((Date.now() - anc.lastFix) / 1000);
  el.innerHTML = anc.dist == null ? 'Warte auf GPS-Fix …' : `Abstand zum Ankerpunkt: <b>${Math.round(anc.dist)} m</b> von ${Math.round(anc.radius)} m ${anc.dist > anc.radius ? '<span class="chip bad">außerhalb</span>' : anc.dist > anc.radius * 0.8 ? '<span class="chip warn">am Rand</span>' : '<span class="chip ok">sicher</span>'}<br><span class="hint">Letzter Fix vor ${age} s${gps.fix ? ' · Genauigkeit ±' + Math.round(gps.fix.acc) + ' m' : ''}</span>`;
}

/* ---------- Karte ---------- */
let map = null, baseL, seaL; const LG = {};
function initMap() {
  if (map) return;
  let v = null; try { v = JSON.parse(localStorage.getItem('toern.view') || 'null'); } catch (e) { /* ignorieren */ }
  map = L.map('map', { preferCanvas: true, zoomControl: true }).setView(v ? [v.lat, v.lon] : [37.0, 26.95], v ? v.z : 9);
  baseL = L.tileLayer(OSM_URL, { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-Mitwirkende' }).addTo(map);
  seaL = L.tileLayer(SEA_URL, { maxZoom: 18, attribution: 'Seezeichen © <a href="https://www.openseamap.org" target="_blank" rel="noopener">OpenSeaMap</a>' });
  ['osm', 'ports', 'plan', 'entries', 'tracks', 'me', 'anchor'].forEach(k => LG[k] = L.layerGroup().addTo(map));
  map.on('moveend', () => { const c = map.getCenter(); try { localStorage.setItem('toern.view', JSON.stringify({ lat: c.lat, lon: c.lng, z: map.getZoom() })); } catch (e) { /* ignorieren */ } });
  map.on('zoomend', renderOsm);
  map.on('dragstart', () => { if (gps.follow) { gps.follow = false; updateGpsUi(); } });
  applyToggles(); renderAllMapLayers();
}
function applyToggles() {
  if (!map) return;
  const on = (l, f) => { if (f && !map.hasLayer(l)) l.addTo(map); if (!f && map.hasLayer(l)) map.removeLayer(l); };
  on(seaL, ui.layers.sea); on(LG.osm, ui.layers.osm); on(LG.ports, ui.layers.ports); on(LG.entries, ui.layers.entries); on(LG.tracks, ui.layers.tracks); on(LG.plan, ui.layers.plan);
}
const me = () => gps.fix ? { lat: gps.fix.lat, lon: gps.fix.lon } : null;
function reach(lat, lon) {
  const m = me(); if (!m) return '';
  const nm = dist(m, { lat, lon }), b = bearing(m, { lat, lon });
  return `<div>Von dir: <b>${f1(nm)} sm</b>, Peilung <b>${Math.round(b)}°</b></div>`;
}
function osmPopup(o) {
  const k = KINDS[o.kind], d = describeTags(o.tags);
  let h = `<b>${esc(o.name || '(ohne Namen)')}</b><br><span class="hint">${esc(k.label)} · Quelle OSM</span>`;
  d.lines.forEach(l => { h += `<div>${esc(l)}</div>`; });
  if (d.web) h += `<div><a href="${esc(d.web)}" target="_blank" rel="noopener">Webseite</a></div>`;
  h += reach(o.lat, o.lon);
  h += `<div class="hint">${esc(fmtPos(o.lat, o.lon))}<br>Von Freiwilligen gepflegt – vor Ort prüfen.</div>`;
  h += `<button class="btn sm" data-a="osm-save" data-id="${esc(o.id)}">In Orte speichern</button><button class="btn sm" data-a="anchor-from" data-lat="${o.lat}" data-lon="${o.lon}">Ankerplatz hier</button>`;
  return h;
}
function renderOsm() {
  if (!map || !LG.osm) return; LG.osm.clearLayers();
  const lab = map.getZoom() >= 12;
  osmItems.forEach(o => {
    const k = KINDS[o.kind];
    const m = L.circleMarker([o.lat, o.lon], { radius: 6, color: '#fff', weight: 1.5, fillColor: k.color, fillOpacity: 0.95 }).bindPopup(() => osmPopup(o));
    if (o.name) m.bindTooltip(o.name, lab ? { permanent: true, direction: 'right', className: 'lbl', offset: [6, 0] } : { direction: 'top' });
    m.addTo(LG.osm);
  });
}
function renderPorts() {
  if (!map || !LG.ports) return; LG.ports.clearLayers();
  S.ports.forEach(p => {
    if (p.lat == null || p.lon == null) return;
    const m = L.circleMarker([p.lat, p.lon], { radius: 9, color: '#fff', weight: 2, fillColor: '#c0392b', fillOpacity: 0.95 }).bindTooltip(p.name || 'Ort', { direction: 'top' });
    m.bindPopup(() => `<b>${esc(p.name)}</b><br><span class="hint">${esc([p.region, p.typ].filter(Boolean).join(' · '))}</span>${p.schutz && p.schutz !== 'unbekannt' ? `<div>Meltemi-Schutz: ${esc(p.schutz)}</div>` : ''}${p.note ? `<div>${esc(p.note)}</div>` : ''}${esysLink(p.region) ? `<div>${esysLink(p.region)}</div>` : ''}${reach(p.lat, p.lon)}<button class="btn sm" data-a="port-edit" data-id="${esc(p.id)}">Bearbeiten</button><button class="btn sm" data-a="anchor-from" data-lat="${p.lat}" data-lon="${p.lon}">Ankerplatz hier</button>`);
    m.addTo(LG.ports);
  });
}
function renderEntryMarkers() {
  if (!map || !LG.entries) return; LG.entries.clearLayers();
  S.entries.filter(e => e.lat != null && e.lon != null).slice(-400).forEach(e => {
    const t = TYPES[e.type] || TYPES.notiz;
    L.circleMarker([e.lat, e.lon], { radius: 5, color: '#fff', weight: 1.5, fillColor: '#14263a', fillOpacity: 0.9 })
      .bindTooltip(`${t.i} ${t.l}${e.ort ? ' · ' + e.ort : ''} (${fmtT(e.ts)})`, { direction: 'top' }).addTo(LG.entries);
  });
}
function renderTracks() {
  if (!map || !LG.tracks) return; LG.tracks.clearLayers();
  const devs = [...new Set(S.tracks.map(t => t.dev))];
  S.tracks.forEach(t => {
    const p = [...(t.pts || [])].sort((a, b) => a.t - b.t).map(x => [x.la, x.lo]); if (p.length < 2) return;
    L.polyline(p, { color: TRACK_COLORS[devs.indexOf(t.dev) % TRACK_COLORS.length], weight: 3, opacity: 0.85 }).bindTooltip(`${t.name || 'Gerät'} · ${t.day || ''}`, { sticky: true }).addTo(LG.tracks);
  });
}
function renderMe() {
  if (!map || !LG.me) return; LG.me.clearLayers(); const f = gps.fix; if (!f) return;
  L.circle([f.lat, f.lon], { radius: f.acc, color: '#1f78d1', weight: 1, fillOpacity: 0.1 }).addTo(LG.me);
  L.circleMarker([f.lat, f.lon], { radius: 8, color: '#fff', weight: 2.5, fillColor: '#1f78d1', fillOpacity: 1 }).addTo(LG.me);
}
function renderAnchorLayer() {
  if (!map || !LG.anchor) return; LG.anchor.clearLayers();
  if (!anc.active) return;
  L.circle([anc.lat, anc.lon], { radius: anc.radius, color: '#d9822b', weight: 2, fillOpacity: 0.08 }).addTo(LG.anchor);
  L.circleMarker([anc.lat, anc.lon], { radius: 6, color: '#fff', weight: 2, fillColor: '#d9822b', fillOpacity: 1 }).bindTooltip('⚓ Ankerpunkt').addTo(LG.anchor);
}
function renderAllMapLayers() { renderOsm(); renderPorts(); renderPlan(); renderEntryMarkers(); renderTracks(); renderMe(); renderAnchorLayer(); }

async function loadOsm(force) {
  const c = await cacheGet('osm');
  if (c && c.items && !force) { osmItems = c.items; osmTs = c.ts; renderOsm(); updateGpsUi(); return; }
  if (!force && !c) { updateGpsUi(); return; }
  toast('Lade Hafendaten aus OpenStreetMap …');
  try {
    const items = await fetchOsm(BBOX);
    osmItems = items; osmTs = Date.now(); await cacheSet('osm', { items, ts: osmTs, bbox: BBOX });
    renderOsm(); updateGpsUi(); toast(items.length + ' Orte geladen (OSM-Stand von jetzt).');
  } catch (e) { toast('Laden fehlgeschlagen. Internet prüfen und später erneut versuchen.'); }
}

/* ---------- Tabs ---------- */
const TABS = [
  { id: 'karte', l: 'Karte', i: '🗺️' }, { id: 'log', l: 'Logbuch', i: '📖', fn: tLog }, { id: 'plan', l: 'Planung', i: '🧭', fn: tPlan }, { id: 'wx', l: 'Wetter', i: '🌤️', fn: tWx }, { id: 'anker', l: 'Anker', i: '⚓', fn: tAnker },
  { id: 'crew', l: 'Crew', i: '👥', fn: tCrew }, { id: 'orte', l: 'Orte', i: '📍', fn: tOrte },
  { id: 'kasse', l: 'Kasse', i: '💶', fn: tKasse }, { id: 'check', l: 'Listen', i: '✅', fn: tCheck }
];
function detailParts(e) {
  const p = [];
  if (e.lat != null && e.lon != null) p.push('📍 ' + fmtPos(e.lat, e.lon));
  if (e.kurs != null) p.push('Kurs ' + e.kurs + '°');
  if (e.sog != null) p.push(e.sog + ' kn');
  if (e.bft != null || e.wdir) p.push('Wind ' + (e.wdir ? e.wdir + ' ' : '') + (e.bft != null ? e.bft + ' Bft' : ''));
  if (e.baro != null) p.push(e.baro + ' hPa');
  if (e.mz != null) p.push('Motorzähler ' + e.mz + ' h');
  if (e.tiefe != null) p.push('Tiefe ' + e.tiefe + ' m');
  if (e.kette != null) p.push('Kette ' + e.kette + ' m');
  if (e.liter != null) p.push(e.liter + ' l');
  return p;
}
function tLog() {
  const st = stats();
  let h = `<div class="card"><div class="stats">
    <div><b>${f1(st.nm)}</b><span>sm ${st.fromTrack ? '· Track' : '· Luftl.'}</span></div>
    <div><b>${f1(st.mot)}${st.running ? ' ▸' : ''}</b><span>Motor-Std.${st.running ? ' (läuft)' : ''}</span></div>
    <div><b>${f1(st.fuel)}</b><span>l getankt</span></div>
    <div><b>${st.n}</b><span>Einträge</span></div></div>
    ${st.fuel > 0 && st.mot > 0 ? `<div class="hint" style="margin-top:8px">Näherung: ${f1(st.fuel / st.mot)} l pro Motorstunde (getankte Menge ÷ Motorstunden).</div>` : ''}</div>`;
  h += `<div class="card"><h2>Schnelleintrag</h2><div class="quick">${QUICK.map(k => `<button data-a="quick" data-id="${k}"><i>${TYPES[k].i}</i>${TYPES[k].l.split(' /')[0]}</button>`).join('')}</div>
    <div class="row" style="margin-top:10px"><button class="btn pri" data-a="new-entry">+ Eintrag mit Details</button><button class="btn" data-a="export">Exportieren</button><button class="btn" data-a="report">Bericht (PDF)</button></div>
    <div class="hint" style="margin-top:8px">Position, Kurs und Fahrt kommen automatisch vom GPS, wenn es läuft (Karte → „📡 GPS“).</div></div>`;
  const es = [...S.entries].sort((a, b) => b.ts - a.ts);
  if (!es.length) return h + `<div class="empty">Noch keine Einträge. Tippe oben auf eine Schaltfläche, um den ersten Logbucheintrag zu machen.</div>`;
  let day = '', open = false;
  es.forEach(e => {
    const k = dayKey(e.ts);
    if (k !== day) { if (open) h += '</div>'; day = k; open = true; h += `<div class="day">${esc(fmtDay(e.ts))}</div><div class="card">`; }
    const t = TYPES[e.type] || TYPES.notiz, dp = detailParts(e);
    h += `<div class="entry"><div class="ic">${t.i}</div><div class="bd"><div class="t">${fmtT(e.ts)}${e.by ? ' · ' + esc(e.by) : ''}</div><div class="ti">${esc(t.l)}${e.ort ? ' · ' + esc(e.ort) : ''}</div>${dp.length ? `<div class="dt">${dp.map(esc).join(' · ')}</div>` : ''}${e.text ? `<div class="tx">${esc(e.text)}</div>` : ''}</div>
      <div class="ac"><button class="ibtn" data-a="edit-entry" data-id="${esc(e.id)}" aria-label="Bearbeiten">✎</button><button class="ibtn" data-a="del-entry" data-id="${esc(e.id)}" aria-label="Löschen">🗑</button></div></div>`;
  });
  return h + (open ? '</div>' : '');
}
function tAnker() {
  const T = trip(), fr = T.freibord != null ? T.freibord : 1.5;
  let h = `<div class="card"><h2>⚓ Ankerrechner</h2>
   <div class="two"><label>Wassertiefe (m)<input id="a_tiefe" inputmode="decimal" data-calc="1" placeholder="5"></label><label>Freibord Bug (m)<input id="a_frei" inputmode="decimal" data-calc="1" value="${esc(fr)}"></label></div>
   <label>Gesteckte Kette (m)<input id="a_kette" inputmode="decimal" data-calc="1" placeholder="35"></label>
   <div class="out" id="a_out">Tiefe eintragen, um Kettenlänge und Schwojkreis zu berechnen.</div>
   <div class="hint" style="margin-top:8px">Faustregel, keine Garantie: ca. 5:1 bei ruhigem Wetter, 7:1 oder mehr bei starkem Wind. Richte dich nach Ankergrund, Wind und Platz.</div>
   <div class="row" style="margin-top:10px"><button class="btn pri" data-a="anker-log">Ankern ins Logbuch</button></div></div>`;
  h += `<div class="card"><h2>🔔 Ankeralarm</h2>`;
  if (anc.active) {
    h += `<div class="out"><b>Alarm scharf</b><div id="anc_live" style="margin-top:6px"></div></div>
      <div class="hint" style="margin-top:8px">Handy am Ladekabel lassen, Bildschirm an, Ton laut. Läuft nur bei geöffneter App.</div>
      <div class="row" style="margin-top:10px"><button class="btn bad" data-a="anc-off">Alarm beenden</button><button class="btn" data-a="anc-test">Ton testen</button></div>`;
  } else {
    h += `<div class="hint">Überwacht per GPS, ob das Boot aus dem Radius um den Ankerpunkt wandert. Ersetzt keine Ankerwache.</div>
      <label>Ankerpunkt<input id="w_pos" placeholder="37°30.50′N 023°27.20′E oder 37.508, 23.453" value="${anc.saved ? esc(fmtPos(anc.lat, anc.lon)) : ''}"></label>
      <div class="row" style="margin-top:6px"><button class="btn sm" data-a="anc-gps">📍 Aktuelle GPS-Position</button></div>
      <label>Radius (m)<input id="w_rad" inputmode="decimal" value="${esc(anc.saved ? Math.round(anc.radius) : '')}" placeholder="z. B. 50"></label>
      <div class="hint">Tipp: Schwojradius aus dem Rechner oben plus Reserve (GPS schwankt um einige Meter).</div>
      <div class="row" style="margin-top:10px"><button class="btn pri" data-a="anc-on">Alarm scharf schalten</button><button class="btn" data-a="anc-test">Ton testen</button></div>
      <div class="hint" style="margin-top:8px">Beim Scharfschalten werden GPS und „Bildschirm wach“ automatisch eingeschaltet.</div>`;
  }
  h += '</div>';
  const ank = [...S.entries].filter(e => e.type === 'anker').sort((a, b) => b.ts - a.ts).slice(0, 8);
  if (ank.length) { h += `<div class="card"><h2>Letzte Ankerplätze</h2>`; ank.forEach(e => { const dp = detailParts(e); h += `<div class="entry"><div class="ic">⚓</div><div class="bd"><div class="ti">${esc(e.ort || 'Ankerplatz')}</div><div class="dt">${esc(fmtDS(e.ts))}${dp.length ? ' · ' + dp.map(esc).join(' · ') : ''}</div>${e.text ? `<div class="tx">${esc(e.text)}</div>` : ''}</div></div>`; }); h += '</div>'; }
  return h;
}
function calc() {
  const o = $('#a_out'); if (!o) return;
  const t = num($('#a_tiefe').value), f = num($('#a_frei').value) || 0, k = num($('#a_kette').value);
  if (t == null) { o.textContent = 'Tiefe eintragen, um Kettenlänge und Schwojkreis zu berechnen.'; delete o.dataset.r; return; }
  const hh = t + f, Lb = num(trip().laenge) || 0;
  let s = `Wirksame Höhe: <b>${f1(hh)} m</b><br>Empfohlen: <b>${Math.ceil(5 * hh)} m</b> (5:1) · <b>${Math.ceil(7 * hh)} m</b> (7:1, Wind)`;
  if (k != null && k > 0) {
    const sc = k / hh, r = Math.sqrt(Math.max(0, k * k - hh * hh)) + Lb;
    s += `<br>Deine Kette: <b>${f1(k)} m</b> = <b>${f1(sc)}:1</b> ${sc < 5 ? '<span class="chip bad">eher kurz</span>' : sc < 7 ? '<span class="chip ok">normal</span>' : '<span class="chip ok">reichlich</span>'}<br>Schwojradius (max.): <b>${Math.ceil(r)} m</b>${Lb ? ' (inkl. Bootslänge)' : ' (Bootslänge im Törn-Profil ergänzen)'}`;
    o.dataset.r = r;
  } else delete o.dataset.r;
  o.innerHTML = s;
}
function tCrew() {
  const T = trip();
  let h = `<div class="card"><div class="row sb"><h2>Törn und Schiff</h2><button class="btn sm" data-a="trip-edit">Bearbeiten</button></div>`;
  const rows = [['Schiff', T.schiff], ['Typ', T.typ], ['Länge', T.laenge != null ? T.laenge + ' m' : ''], ['Freibord Bug', T.freibord != null ? T.freibord + ' m' : ''], ['Rufzeichen', T.rufzeichen], ['MMSI', T.mmsi], ['Revier', T.revier], ['Zeitraum', [T.start, T.ende].filter(Boolean).map(d => new Date(d).toLocaleDateString('de-DE')).join(' – ')], ['Skipper', T.skipper]].filter(r => r[1]);
  h += rows.length ? rows.map(r => `<div class="row sb" style="padding:3px 0"><span class="hint">${r[0]}</span><span>${esc(r[1])}</span></div>`).join('') : `<div class="hint">Noch nichts eingetragen. Schiffsdaten, Revier und Zeitraum erscheinen im Kopf der App und im Export.</div>`;
  h += '</div>';
  h += `<div class="card"><div class="row sb"><h2>Crew (${S.crew.length})</h2><button class="btn sm pri" data-a="crew-add">+ Person</button></div>`;
  if (!S.crew.length) h += `<div class="hint">Lege die Crew an: für Wachplan und Bordkasse. Notfallkontakte bitte nicht hier eintragen, die Daten liegen in der Cloud.</div>`;
  [...S.crew].sort((a, b) => (a.name || '').localeCompare(b.name || '')).forEach(c => {
    h += `<div class="entry"><div class="ic">👤</div><div class="bd"><div class="ti">${esc(c.name)}</div><div class="dt">${esc(c.rolle || 'Crew')}${c.wache === false ? ' · keine Wache' : ''}</div>${c.notiz ? `<div class="tx">${esc(c.notiz)}</div>` : ''}</div>
      <div class="ac"><button class="ibtn" data-a="crew-edit" data-id="${esc(c.id)}" aria-label="Bearbeiten">✎</button><button class="ibtn" data-a="crew-del" data-id="${esc(c.id)}" aria-label="Löschen">🗑</button></div></div>`;
  });
  h += '</div>';
  const W = meta('watch');
  h += `<div class="card"><div class="row sb"><h2>Wachplan</h2><span class="row"><button class="btn sm pri" data-a="watch-gen">Plan erstellen</button>${W && W.slots && W.slots.length ? '<button class="btn sm" data-a="watch-clear">Löschen</button>' : ''}</span></div>`;
  if (!W || !W.slots || !W.slots.length) h += `<div class="hint">Erzeugt eine gleichmäßige Wachrotation aus deiner Crew.</div>`;
  else { const now = Date.now(); let day = ''; W.slots.forEach(s => { const k = dayKey(s.s); if (k !== day) { day = k; h += `<h3>${esc(fmtDay(s.s))}</h3>`; } h += `<div class="slot ${now >= s.s && now < s.e ? 'now' : ''}"><span>${fmtT(s.s)}–${fmtT(s.e)}</span><span>${esc(s.n)}</span></div>`; }); }
  return h + '</div>';
}
function tOrte() {
  const f = (ui.orteFilter || '').toLowerCase();
  const l = [...S.ports].filter(p => !f || [p.name, p.region, p.note, p.typ].join(' ').toLowerCase().includes(f)).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  let h = `<div class="card"><div class="row sb"><h2>Orte (${S.ports.length})</h2><button class="btn sm pri" data-a="port-add">+ Neu</button></div>
   <input id="f_port" placeholder="Suchen: Name, Insel, Notiz …" data-filter="1">
   <div class="row" style="margin:8px 0 2px">${SEED.some(s => { const p = S.ports.find(q => q.id === seedId(s)); return !p || (p.lat == null && s[6]); }) ? '<button class="btn sm" data-a="seed-load">Vorlage Dodekanes laden</button>' : ''}${S.ports.some(p => p.kw && p.lat == null) ? '<button class="btn sm" data-a="seed-pos">Positionen ergänzen</button>' : ''}</div>
   <div class="hint" style="margin-top:6px">Hafenhandbuch (online, nur mit Internet): ${[['Kos', 'Kos'], ['Pserimos', 'Pserimos'], ['Kalymnos', 'Kalymnos'], ['Leros', 'Leros'], ['Lipsi', 'Lipsi'], ['Patmos', 'Patmos'], ['Arki', 'Arki'], ['Agathonisi', 'Agathonisi']].map(([l, r]) => `<a href="${esysUrl(r)}" target="_blank" rel="noopener">${l}</a>`).join(' · ')} · <a href="https://www.esys.org/rev_info/Griechenland/Sporaden_Sued.html" target="_blank" rel="noopener">Übersicht</a><br>Quelle: ESYS, Peter O. Walter, ohne Gewähr für Koordinaten und Tiefen.</div>
   <div class="hint" style="margin-top:6px">Eure eigene Törn-Datenbank mit Notizen. Häfen aus OpenStreetMap findest du auf der Karte und kannst sie dort per Tipp hierher übernehmen.</div></div>`;
  if (!l.length) return h + `<div class="empty">${S.ports.length ? 'Keine Treffer.' : 'Noch keine Orte.'}</div>`;
  h += '<div class="card">';
  l.forEach(p => {
    const sc = { gut: 'ok', mittel: 'warn', schlecht: 'bad' }[p.schutz] || '';
    h += `<div class="entry"><div class="ic">${p.typ === 'Ankerbucht' ? '⚓' : p.typ === 'Muring / Boje' ? '🟠' : '🏝️'}</div><div class="bd"><div class="ti">${esc(p.name)}${p.rating ? ' · ' + '★'.repeat(p.rating) : ''}</div>
     <div class="dt">${esc([p.region, p.typ].filter(Boolean).join(' · '))}${p.lat != null ? ' · ' + esc(fmtPos(p.lat, p.lon)) : ''}</div>
     <div>${p.schutz && p.schutz !== 'unbekannt' ? `<span class="chip ${sc}">Meltemi-Schutz: ${esc(p.schutz)}</span>` : ''}${p.preis != null ? `<span class="chip">${esc(eur(p.preis))}/Nacht</span>` : ''}${p.strom ? '<span class="chip">Strom</span>' : ''}${p.wasser ? '<span class="chip">Wasser</span>' : ''}</div>
     ${p.note ? `<div class="tx">${esc(p.note)}</div>` : ''}${esysLink(p.region) ? `<div class="hint" style="margin-top:4px">${esysLink(p.region)}</div>` : ''}${p.lat != null ? `<button class="btn sm" style="margin-top:6px" data-a="port-map" data-id="${esc(p.id)}">Auf Karte zeigen</button>` : ''}</div>
     <div class="ac"><button class="ibtn" data-a="port-edit" data-id="${esc(p.id)}" aria-label="Bearbeiten">✎</button><button class="ibtn" data-a="port-del" data-id="${esc(p.id)}" aria-label="Löschen">🗑</button></div></div>`;
  });
  return h + '</div>';
}
function tKasse() {
  const s = settle(), all = S.expenses.reduce((a, x) => a + (x.amount || 0), 0);
  let h = `<div class="card"><div class="row sb"><h2>Bordkasse</h2><button class="btn sm pri" data-a="exp-add">+ Ausgabe</button></div>
   <div class="stats" style="grid-template-columns:repeat(3,1fr)"><div><b>${eur(all)}</b><span>Gesamt</span></div><div><b>${s.names.length ? eur(s.share) : '–'}</b><span>pro Person</span></div><div><b>${s.names.length || '–'}</b><span>Personen</span></div></div>`;
  const byCat = {}; S.expenses.forEach(x => { byCat[x.cat || 'Sonstiges'] = (byCat[x.cat || 'Sonstiges'] || 0) + (x.amount || 0); });
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  if (cats.length) h += `<div style="margin-top:8px">${cats.map(([c, v]) => `<span class="chip">${esc(c)}: ${esc(eur(v))}</span>`).join('')}</div>`;
  h += '</div>';
  if (s.tr.length) h += `<div class="card"><h2>Abrechnung (gleiche Teile)</h2>${s.tr.map(t => `<div class="row sb" style="padding:4px 0"><span>${esc(t.from)} → ${esc(t.to)}</span><b>${esc(eur(t.a))}</b></div>`).join('')}<div class="hint">Alle Personen aus Crew und Zahlern teilen die Kosten gleich.</div></div>`;
  else if (s.total > 0) h += `<div class="card"><h2>Abrechnung</h2><div class="hint">Alle Beträge sind ausgeglichen.</div></div>`;
  const es = [...S.expenses].sort((a, b) => b.ts - a.ts);
  if (!es.length) return h + `<div class="empty">Noch keine Ausgaben.</div>`;
  h += '<div class="card">';
  es.forEach(x => { h += `<div class="entry"><div class="ic">💶</div><div class="bd"><div class="ti">${esc(eur(x.amount))} · ${esc(x.cat || 'Sonstiges')}</div><div class="dt">${esc(fmtDS(x.ts).split(',')[0])} · bezahlt von ${esc(x.payer || '?')}</div>${x.text ? `<div class="tx">${esc(x.text)}</div>` : ''}</div><div class="ac"><button class="ibtn" data-a="exp-edit" data-id="${esc(x.id)}" aria-label="Bearbeiten">✎</button><button class="ibtn" data-a="exp-del" data-id="${esc(x.id)}" aria-label="Löschen">🗑</button></div></div>`; });
  return h + '</div>';
}
function tCheck() {
  let h = '';
  if (!S.checks.length) h += `<div class="card"><h2>Checklisten</h2><div class="hint">Lade eine Standardliste für Papiere, Schiffsübernahme und Rückgabe. Du kannst Punkte danach ändern und ergänzen. Welche Papiere für euren Törn wirklich nötig sind, hängt von Flagge, Charter und Crew ab – bitte vorab bei Charterbasis und Behörden klären.</div><div class="row" style="margin-top:10px"><button class="btn pri" data-a="chk-seed">Standardlisten laden</button></div></div>`;
  LISTS.forEach(([key, title]) => {
    const items = S.checks.filter(c => c.list === key).sort((a, b) => (a.pos || 0) - (b.pos || 0));
    const done = items.filter(c => c.done).length;
    h += `<div class="card"><div class="row sb"><h2>${esc(title)}</h2><span class="hint">${done}/${items.length}</span></div><div class="prog"><i style="width:${items.length ? Math.round(done / items.length * 100) : 0}%"></i></div>`;
    items.forEach(c => { h += `<div class="chk ${c.done ? 'done' : ''}"><label><input type="checkbox" data-a="chk-toggle" data-id="${esc(c.id)}" ${c.done ? 'checked' : ''}><span>${esc(c.text)}</span></label><button class="ibtn" data-a="chk-del" data-id="${esc(c.id)}" aria-label="Löschen">✕</button></div>`; });
    h += `<div class="row" style="margin-top:8px"><input id="n_${key}" placeholder="Punkt hinzufügen …" style="flex:1;margin:0"><button class="btn sm" data-a="chk-add" data-id="${key}">+</button></div></div>`;
  });
  return h;
}

/* ---------- Rendering ---------- */
function errText(c) {
  c = String(c || '');
  if (/operation-not-allowed|admin-restricted/.test(c)) return 'Firebase: Anonyme Anmeldung ist nicht aktiviert (Authentication → Anonym).';
  if (/network-request-failed|unavailable/.test(c)) return 'Keine Verbindung zu Firebase – Daten werden später abgeglichen.';
  if (/api-key|invalid-api/.test(c)) return 'Firebase: API-Schlüssel in config.js prüfen.';
  if (/unauthorized-domain/.test(c)) return 'Firebase: Domain unter Authentication → Einstellungen → Autorisierte Domains eintragen.';
  if (/permission/.test(c)) return 'Zugriff verweigert – Firestore-Regeln prüfen.';
  if (/too-many/.test(c)) return 'Zu viele Anmeldeversuche – bitte kurz warten.';
  return 'Firebase-Fehler: ' + c;
}
function statusChip() {
  const s = ui.st;
  if (!s) return '<span class="status">Starte …</span>';
  if (s.mode === 'local') return '<span class="status warn">Nur lokal – Firebase nicht eingerichtet</span>';
  if (s.auth !== 'ok') {
    if (!navigator.onLine) return '<span class="status warn">Offline – einmal mit Internet öffnen, um die Crew zu verbinden</span>';
    if (s.auth === 'failed' && s.error) return `<span class="status bad">${esc(errText(s.error))}</span>`;
    return '<span class="status">Melde an …</span>';
  }
  if (s.error) return `<span class="status bad">${esc(errText(s.error))}</span>`;
  if (!navigator.onLine) return '<span class="status warn">Offline – Änderungen werden später gesendet</span>';
  if (s.pending) return '<span class="status warn">Sende Änderungen …</span>';
  return s.synced ? '<span class="status live">● Live synchron</span>' : '<span class="status">Verbinde …</span>';
}
function renderHead() {
  const T = trip(), sub = [T.schiff, T.revier, [T.start, T.ende].filter(Boolean).map(d => new Date(d).toLocaleDateString('de-DE')).join(' – ')].filter(Boolean).join(' · ');
  $('#head').innerHTML = `<div><h1>⛵ Törn-Logbuch</h1><div class="sub">${esc(sub || 'Griechenland · Segeltörn')}${prefs.name ? ' · ' + esc(prefs.name) : ''}</div>${statusChip()}</div><button class="ibtn" data-a="settings" aria-label="Einstellungen" style="font-size:22px">⚙</button>`;
}
function render() {
  if (!store) return;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.id === ui.tab));
  renderHead();
  const v = $('#view'), mv = $('#mapview');
  if (ui.tab === 'karte') {
    v.hidden = true; mv.hidden = false; initMap(); applyToggles(); renderAllMapLayers(); updateGpsUi();
    setTimeout(() => map && map.invalidateSize(), 60); return;
  }
  mv.hidden = true; v.hidden = false;
  const keep = {}; v.querySelectorAll('input[id],select[id],textarea[id]').forEach(el => { if (el.type !== 'checkbox') keep[el.id] = el.value; });
  const ae = document.activeElement, aid = ae && v.contains(ae) && ae.id ? ae.id : null, sel = aid && ae.selectionStart != null ? [ae.selectionStart, ae.selectionEnd] : null;
  const top = v.scrollTop;
  const tab = TABS.find(t => t.id === ui.tab);
  if (ui.tab === 'wx') wxEnsure();
  v.innerHTML = '<div class="wrap">' + tab.fn() + '</div>';
  Object.keys(keep).forEach(k => { const el = document.getElementById(k); if (el && v.contains(el)) el.value = keep[k]; });
  if (aid) { const el = document.getElementById(aid); if (el) { el.focus(); if (sel) try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* ignorieren */ } } }
  v.scrollTop = top; calc(); ancLive(); planLive();
}
let rq = 0; const scheduleRender = () => { if (rq) return; rq = requestAnimationFrame(() => { rq = 0; render(); }); };

/* ---------- Dialog ---------- */
let modalSave = null;
function openModal(title, body, onSave, opt) {
  opt = opt || {};
  $('#m_title').textContent = title; $('#m_body').innerHTML = body; $('#m_err').textContent = '';
  const b = $('#m_save'); b.textContent = opt.save || 'Speichern'; b.className = 'btn ' + (opt.danger ? 'bad' : 'pri'); b.style.display = onSave ? '' : 'none';
  $('#m_cancel').style.display = opt.locked ? 'none' : ''; $('#m_x').style.display = opt.locked ? 'none' : '';
  $('#ov').dataset.locked = opt.locked ? '1' : '';
  modalSave = onSave; $('#ov').hidden = false;
}
const closeModal = () => { $('#ov').hidden = true; modalSave = null; };
const merr = m => { $('#m_err').textContent = m; return false; };
const val = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
const confirmDel = (text, fn) => openModal('Löschen?', `<p>${esc(text)}</p>`, async () => { await fn(); }, { save: 'Löschen', danger: true });

function genCode() {
  const al = 'abcdefghjkmnpqrstuvwxyz23456789', a = new Uint32Array(16); crypto.getRandomValues(a);
  const s = [...a].map(x => al[x % al.length]).join(''); return s.match(/.{4}/g).join('-');
}
function openSetup(first) {
  const body = (CLOUD ? `<p class="hint">Alle in der Crew geben denselben Crew-Code ein. Wer den Code kennt, kann das Logbuch lesen und ändern – gib ihn nur an die Crew weiter.</p>
    <label>Crew-Code<input id="s_code" value="${esc(prefs.code || '')}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="mindestens 10 Zeichen"></label>
    <div class="row" style="margin-top:6px"><button class="btn sm" data-a="gen-code">Zufälligen Code erzeugen</button></div>` : `<p class="hint">Firebase ist noch nicht eingerichtet (config.js). Die App läuft vorerst nur lokal auf diesem Gerät.</p>`) +
    `<label>Dein Name<input id="s_name" value="${esc(prefs.name || '')}" placeholder="z. B. Alex"></label>`;
  openModal(first ? 'Willkommen an Bord' : 'Crew und Name', body, async () => {
    const name = val('s_name'), code = CLOUD ? val('s_code') : 'local';
    if (!name) return merr('Bitte deinen Namen eintragen.');
    if (CLOUD && norm(code).length < 10) return merr('Der Crew-Code braucht mindestens 10 Zeichen. Tipp: „Zufälligen Code erzeugen“.');
    const changed = norm(code) !== norm(prefs.code);
    prefs = Object.assign({}, prefs, { code, name, device: prefs.device || uid() }); savePrefs(prefs);
    if (!first && !changed) { renderHead(); return; }
    if (first) { closeModal(); await startApp(); return false; }
    location.reload(); return false;
  }, { locked: first, save: first ? 'Los geht’s' : 'Speichern' });
}

/* Eintrag */
function openEntry(e) {
  e = Object.assign({}, e); const isNew = !e.id, f = isNew ? gpsFresh() : null;
  if (f) { if (!e.pos) { e.pos = fmtPos(f.lat, f.lon); } if (e.kurs == null && f.cog != null) e.kurs = Math.round(f.cog); if (e.sog == null && f.sog != null) e.sog = Math.round(f.sog * 10) / 10; }
  const t = e.type || 'notiz';
  const fld = (id, l, v, ph, im) => `<label>${l}<input id="${id}" ${im ? 'inputmode="decimal"' : ''} value="${esc(v)}" placeholder="${esc(ph || '')}"></label>`;
  const body = `<label>Art<select id="e_type">${Object.keys(TYPES).map(k => `<option value="${k}" ${k === t ? 'selected' : ''}>${TYPES[k].i} ${esc(TYPES[k].l)}</option>`).join('')}</select></label>
  <label>Zeit<input id="e_ts" type="datetime-local" value="${toInput(e.ts || Date.now())}"></label>
  ${fld('e_ort', 'Ort / Bucht', e.ort, 'z. B. Hafen von Pothia')}
  ${fld('e_pos', 'Position (Dezimalgrad oder Grad/Minuten)', e.pos, "37°30.50′N 023°27.20′E")}
  <div class="row" style="margin-top:6px"><button class="btn sm" type="button" data-a="e-gps">📍 GPS übernehmen</button></div>
  <div class="two">${fld('e_kurs', 'Kurs (°)', e.kurs, '', 1)}${fld('e_sog', 'Fahrt (kn)', e.sog, '', 1)}</div>
  <div class="two">${fld('e_bft', 'Wind (Bft)', e.bft, '', 1)}${fld('e_wdir', 'Windrichtung', e.wdir, 'z. B. NO')}</div>
  <div class="two">${fld('e_baro', 'Luftdruck (hPa)', e.baro, '', 1)}${fld('e_mz', 'Motorzähler (h)', e.mz, '', 1)}</div>
  <div class="two" data-for="anker">${fld('e_tiefe', 'Wassertiefe (m)', e.tiefe, '', 1)}${fld('e_kette', 'Kette (m)', e.kette, '', 1)}</div>
  <div data-for="tanken wasser">${fld('e_liter', 'Menge (Liter)', e.liter, '', 1)}</div>
  <label>Notiz<textarea id="e_text" rows="3" placeholder="Wetter, Ankergrund, Besonderheiten …">${esc(e.text)}</textarea></label>`;
  openModal(isNew ? 'Neuer Eintrag' : 'Eintrag bearbeiten', body, async () => {
    const pos = val('e_pos'); let ll = null;
    if (pos) { ll = parsePos(pos); if (!ll) return merr('Position nicht erkannt. Beispiele: 37.5083, 23.4533 oder 37°30.50′N 023°27.20′E'); }
    const o = { id: e.id || uid(), ts: fromInput($('#e_ts').value), type: val('e_type'), ort: val('e_ort'), pos, lat: ll ? ll.lat : null, lon: ll ? ll.lon : null, kurs: num(val('e_kurs')), sog: num(val('e_sog')), bft: num(val('e_bft')), wdir: val('e_wdir'), baro: num(val('e_baro')), mz: num(val('e_mz')), tiefe: num(val('e_tiefe')), kette: num(val('e_kette')), liter: num(val('e_liter')), text: val('e_text'), by: e.by || prefs.name || '' };
    await store.put('entries', o); toast('Eintrag gespeichert');
  });
  syncType();
}
function syncType() { const t = val('e_type'); document.querySelectorAll('#m_body [data-for]').forEach(el => { const on = el.dataset.for.split(' ').includes(t); el.style.display = on ? (el.classList.contains('two') ? 'grid' : '') : 'none'; }); }

function openTrip() {
  const T = trip(), f = (id, l, v, ph, t) => `<label>${l}<input id="${id}" ${t ? `type="${t}"` : ''} value="${esc(v)}" placeholder="${esc(ph || '')}"></label>`;
  openModal('Törn und Schiff', `${f('t_schiff', 'Schiffsname', T.schiff)}${f('t_typ', 'Typ / Modell', T.typ, 'z. B. Bavaria 41')}
  <div class="two">${f('t_laenge', 'Länge (m)', T.laenge, '12')}${f('t_frei', 'Freibord Bug (m)', T.freibord, '1,5')}</div>
  <div class="two">${f('t_ruf', 'Rufzeichen', T.rufzeichen)}${f('t_mmsi', 'MMSI', T.mmsi)}</div>
  ${f('t_revier', 'Revier', T.revier, 'z. B. Dodekanes: Kos bis Patmos')}
  <div class="two">${f('t_start', 'Beginn', T.start, '', 'date')}${f('t_ende', 'Ende', T.ende, '', 'date')}</div>
  ${f('t_skip', 'Skipper', T.skipper)}`, async () => {
    await putMeta('trip', { schiff: val('t_schiff'), typ: val('t_typ'), laenge: num(val('t_laenge')), freibord: num(val('t_frei')), rufzeichen: val('t_ruf'), mmsi: val('t_mmsi'), revier: val('t_revier'), start: val('t_start'), ende: val('t_ende'), skipper: val('t_skip') });
  });
}
function openCrew(c) {
  c = c || {};
  openModal(c.id ? 'Person bearbeiten' : 'Neue Person', `<label>Name<input id="c_name" value="${esc(c.name)}"></label>
  <label>Rolle<select id="c_rolle">${['Skipper', 'Co-Skipper', 'Crew', 'Gast'].map(r => `<option ${r === (c.rolle || 'Crew') ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
  <label class="cb"><input type="checkbox" id="c_wache" ${c.wache === false ? '' : 'checked'}> geht Wache</label>
  <label>Notiz (z. B. Funkschein, Allergie-Hinweis nur wenn gewollt)<textarea id="c_notiz" rows="2">${esc(c.notiz)}</textarea></label>`, async () => {
    const n = val('c_name'); if (!n) return merr('Bitte einen Namen eintragen.');
    await store.put('crew', { id: c.id || uid(), name: n, rolle: val('c_rolle'), wache: $('#c_wache').checked, notiz: val('c_notiz') });
  });
}
function openWatch() {
  const names = S.crew.filter(c => c.wache !== false).map(c => c.name);
  if (!names.length) { openModal('Wachplan', `<p>Lege zuerst Crew-Mitglieder an, die Wache gehen.</p>`, null); return; }
  const d = new Date(); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1);
  openModal('Wachplan erstellen', `<div class="hint">Wache gehen: ${names.map(esc).join(', ')}</div>
  <label>Start<input id="w_start" type="datetime-local" value="${toInput(d.getTime())}"></label>
  <div class="two"><label>Wachlänge<select id="w_len">${[2, 3, 4, 6].map(n => `<option value="${n}" ${n === 3 ? 'selected' : ''}>${n} Std.</option>`).join('')}</select></label>
  <label>Dauer<select id="w_days">${[1, 2, 3].map(n => `<option value="${n}">${n} Tag${n > 1 ? 'e' : ''}</option>`).join('')}</select></label></div>`, async () => {
    const s = fromInput($('#w_start').value), len = +val('w_len'), days = +val('w_days'), n = Math.ceil(days * 24 / len), slots = [];
    for (let i = 0; i < n; i++) slots.push({ s: s + i * len * 3600000, e: s + (i + 1) * len * 3600000, n: names[i % names.length] });
    await putMeta('watch', { slots, created: Date.now() }); toast('Wachplan erstellt');
  }, { save: 'Erstellen' });
}
function openPort(p) {
  p = p || {}; const opt = (arr, v) => arr.map(x => `<option ${x === v ? 'selected' : ''}>${x}</option>`).join('');
  openModal(p.id ? 'Ort bearbeiten' : 'Neuer Ort', `<label>Name<input id="p_name" value="${esc(p.name)}"></label>
  <label>Insel / Region<input id="p_region" value="${esc(p.region)}"></label>
  <label>Position (optional, dann erscheint der Ort auf der Karte)<input id="p_pos" value="${esc(p.lat != null ? fmtPos(p.lat, p.lon) : '')}" placeholder="37°30.50′N 023°27.20′E"></label>
  <div class="two"><label>Art<select id="p_typ">${opt(['Hafen / Marina', 'Stadtkai', 'Ankerbucht', 'Muring / Boje'], p.typ || 'Hafen / Marina')}</select></label>
  <label>Meltemi-Schutz<select id="p_schutz">${opt(['unbekannt', 'gut', 'mittel', 'schlecht'], p.schutz || 'unbekannt')}</select></label></div>
  <div class="two"><label>Preis pro Nacht (€)<input id="p_preis" inputmode="decimal" value="${esc(p.preis)}"></label>
  <label>Bewertung<select id="p_rating"><option value="0">–</option>${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${n === p.rating ? 'selected' : ''}>${'★'.repeat(n)}</option>`).join('')}</select></label></div>
  <div class="row"><label class="cb"><input type="checkbox" id="p_strom" ${p.strom ? 'checked' : ''}> Strom</label><label class="cb" style="margin-left:14px"><input type="checkbox" id="p_wasser" ${p.wasser ? 'checked' : ''}> Wasser</label></div>
  <label>Notiz<textarea id="p_note" rows="3" placeholder="Ankergrund, Tiefe, Taverne, Besonderheiten …">${esc(p.note)}</textarea></label>`, async () => {
    const n = val('p_name'); if (!n) return merr('Bitte einen Namen eintragen.');
    const pos = val('p_pos'); let ll = null; if (pos) { ll = parsePos(pos); if (!ll) return merr('Position nicht erkannt.'); }
    await store.put('ports', { id: p.id || uid(), name: n, region: val('p_region'), typ: val('p_typ'), schutz: val('p_schutz'), preis: num(val('p_preis')), rating: +val('p_rating') || 0, strom: $('#p_strom').checked, wasser: $('#p_wasser').checked, note: val('p_note'), lat: ll ? ll.lat : null, lon: ll ? ll.lon : null, osm: p.osm || '' });
  });
}
function openExp(x) {
  x = x || {}; const payers = [...new Set(S.crew.map(c => c.name))];
  openModal(x.id ? 'Ausgabe bearbeiten' : 'Neue Ausgabe', `<div class="two"><label>Betrag (€)<input id="x_amount" inputmode="decimal" value="${esc(x.amount)}"></label>
  <label>Datum<input id="x_ts" type="date" value="${toInput(x.ts || Date.now()).slice(0, 10)}"></label></div>
  <label>Kategorie<select id="x_cat">${CATS.map(c => `<option ${c === (x.cat || CATS[0]) ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
  <label>Bezahlt von<input id="x_payer" list="x_pl" value="${esc(x.payer || prefs.name || '')}"><datalist id="x_pl">${payers.map(p => `<option value="${esc(p)}">`).join('')}</datalist></label>
  <label>Notiz<input id="x_text" value="${esc(x.text)}" placeholder="z. B. Hafengebühr Pothia"></label>`, async () => {
    const a = num(val('x_amount')), p = val('x_payer');
    if (!(a > 0)) return merr('Bitte einen Betrag größer 0 eintragen.'); if (!p) return merr('Bitte angeben, wer bezahlt hat.');
    const d = new Date(val('x_ts') + 'T12:00').getTime();
    await store.put('expenses', { id: x.id || uid(), amount: a, ts: isFinite(d) ? d : Date.now(), cat: val('x_cat'), payer: p, text: val('x_text') });
  });
}
function buildText() {
  const T = trip(), Ls = [];
  Ls.push('TÖRN-LOGBUCH' + (T.schiff ? ' – ' + T.schiff : ''));
  [['Revier', T.revier], ['Skipper', T.skipper], ['Rufzeichen', T.rufzeichen], ['MMSI', T.mmsi]].forEach(r => { if (r[1]) Ls.push(r[0] + ': ' + r[1]); });
  const st = stats(); Ls.push(`Strecke (${st.fromTrack ? 'Track' : 'Luftlinie'}): ${f1(st.nm)} sm · Motor: ${f1(st.mot)} h · Getankt: ${f1(st.fuel)} l`, '');
  [...S.entries].sort((a, b) => a.ts - b.ts).forEach(e => { const t = TYPES[e.type] || TYPES.notiz; Ls.push([fmtDS(e.ts), t.l + (e.ort ? ' – ' + e.ort : ''), ...detailParts(e).map(s => s.replace('📍 ', '')), e.text].filter(Boolean).join(' | ')); });
  return Ls.join('\n');
}
function buildCsv() {
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const rows = [['Zeit', 'Art', 'Ort', 'Breite', 'Länge', 'Kurs', 'Fahrt_kn', 'Wind_Bft', 'Windrichtung', 'Luftdruck', 'Motorzähler', 'Tiefe_m', 'Kette_m', 'Liter', 'Von', 'Notiz']];
  [...S.entries].sort((a, b) => a.ts - b.ts).forEach(e => rows.push([fmtDS(e.ts), (TYPES[e.type] || TYPES.notiz).l, e.ort, e.lat, e.lon, e.kurs, e.sog, e.bft, e.wdir, e.baro, e.mz, e.tiefe, e.kette, e.liter, e.by, e.text]));
  return rows.map(r => r.map(q).join(';')).join('\n');
}
function openExport() {
  openModal('Logbuch exportieren', `<div class="hint">Kopiere den Inhalt und füge ihn in eine Mail, Notiz oder Tabelle ein.</div>
  <div class="row" style="margin:8px 0"><button class="btn sm pri" data-a="copy-text">Text kopieren</button><button class="btn sm" data-a="copy-csv">CSV kopieren (Excel)</button></div>
  <textarea id="x_area" rows="10" readonly style="font-size:12px;font-family:ui-monospace,monospace">${esc(buildText())}</textarea>`, null);
}
function copyOut(csv) {
  const ta = $('#x_area'); ta.value = csv ? buildCsv() : buildText(); ta.focus(); ta.select();
  try { navigator.clipboard.writeText(ta.value).then(() => toast('Kopiert')).catch(() => toast('Markiert – bitte manuell kopieren')); } catch (e) { toast('Markiert – bitte manuell kopieren'); }
}
function openSettings() {
  openModal('Einstellungen', `<div class="row sb"><span class="hint">Name</span><span>${esc(prefs.name)}</span></div>
  <div class="row sb"><span class="hint">Modus</span><span>${CLOUD ? 'Cloud (Firebase)' : 'nur lokal'}</span></div>
  ${osmTs ? `<div class="row sb"><span class="hint">Hafendaten</span><span>${esc(fmtDS(osmTs))} · ${osmItems.length} Orte</span></div>` : ''}
  <div class="row" style="margin-top:12px"><button class="btn" data-a="set-name">Name / Crew-Code ändern</button><button class="btn" data-a="report">Törnbericht (PDF)</button></div>
  <h3 style="margin:16px 0 0;font-size:13px;color:var(--mut)">AUTO-EINTRAG (nur dieses Gerät)</h3>
  <div class="two"><label>Intervall<select id="au_min">${AUTO_MINS.map(m => `<option value="${m}" ${m === autoMin() ? 'selected' : ''}>${m ? 'alle ' + (m < 60 ? m + ' Min.' : m / 60 + ' Std.') : 'aus'}</option>`).join('')}</select></label>
  <label>Art<select id="au_mode"><option value="remind" ${autoMode() === 'remind' ? 'selected' : ''}>Erinnern</option><option value="auto" ${autoMode() === 'auto' ? 'selected' : ''}>Automatisch speichern</option></select></label></div>
  <div class="hint">Läuft nur bei geöffneter App und eingeschaltetem GPS, bei Fahrt ab 0,5 kn und nicht bei scharfem Ankeralarm. „Erinnern“ öffnet einen Eintrag mit Position, Kurs, Fahrt und Vorhersage-Wind. „Automatisch“ speichert ihn selbst; pro Intervall entsteht nur ein Eintrag für die ganze Crew.</div>
  <div class="row" style="margin-top:8px"><button class="btn" data-a="osm-reload">Hafendaten neu laden</button><button class="btn" data-a="cache-clear">Karten-Cache leeren</button></div>
  <p class="hint" style="margin-top:12px">Kartendaten © OpenStreetMap-Mitwirkende (ODbL), Seezeichen © OpenSeaMap. Die App ersetzt keine amtlichen Seekarten, kein Hafenhandbuch und keine Ankerwache.</p>`, null);
}

/* ---------- Auswertung pro Tag ---------- */
function bestTracks() { // je Tag der Track mit der längsten Strecke (mehrere Handys zeichnen dasselbe Boot auf)
  const best = {};
  S.tracks.forEach(t => {
    const p = [...(t.pts || [])].sort((a, b) => a.t - b.t); let nm = 0;
    for (let i = 1; i < p.length; i++) nm += dist({ lat: p[i - 1].la, lon: p[i - 1].lo }, { lat: p[i].la, lon: p[i].lo });
    const d = t.day || dayKey(p.length ? p[0].t : 0);
    if (!best[d] || nm > best[d].nm) best[d] = { nm, p, d };
  });
  return best;
}
function dayRows() {
  const es = [...S.entries].sort((a, b) => a.ts - b.ts), bt = bestTracks(), days = {};
  const get = k => days[k] || (days[k] = { k, nm: 0, eNm: 0, orte: [], mot: 0, bft: null, n: 0, last: null, tr: false });
  let mstart = null;
  es.forEach(e => {
    const d = get(dayKey(e.ts)); d.n++;
    if (e.ort && d.orte[d.orte.length - 1] !== e.ort) d.orte.push(e.ort);
    if (e.bft != null) d.bft = Math.max(d.bft == null ? 0 : d.bft, e.bft);
    if (e.lat != null && e.lon != null) { if (d.last) d.eNm += dist(d.last, e); d.last = e; }
    if (e.type === 'motor_an' && mstart == null) mstart = e.ts;
    if (e.type === 'motor_aus' && mstart != null) { get(dayKey(mstart)).mot += (e.ts - mstart) / 3600000; mstart = null; }
  });
  Object.keys(bt).forEach(k => { const d = get(k); d.tr = true; d.nm = bt[k].nm; });
  return Object.values(days).map(d => Object.assign(d, { nm: d.tr ? d.nm : d.eNm })).sort((a, b) => a.k.localeCompare(b.k));
}

/* ---------- Planung ---------- */
const planMeta = () => meta('plan') || {};
const planSpeed = () => num(planMeta().speed) || 5;
const hm = h => { const m = Math.round(h * 60); return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min'; };
function resolvePt(txt) {
  txt = String(txt || '').trim(); if (!txt) return null;
  const p = parsePos(txt); if (p) return { lat: p.lat, lon: p.lon, name: txt };
  const q = txt.toLowerCase();
  const pt = S.ports.find(x => x.lat != null && x.name && x.name.toLowerCase() === q) || S.ports.find(x => x.lat != null && x.name && x.name.toLowerCase().includes(q));
  if (pt) return { lat: pt.lat, lon: pt.lon, name: pt.name };
  const o = osmItems.find(x => x.name && x.name.toLowerCase() === q) || osmItems.find(x => x.name && x.name.toLowerCase().includes(q));
  return o ? { lat: o.lat, lon: o.lon, name: o.name } : null;
}
const planLegs = () => [...S.legs].sort((a, b) => (a.day || '').localeCompare(b.day || '') || (a.dep || '').localeCompare(b.dep || '') || (a.ord || 0) - (b.ord || 0));
function legInfo(l) {
  const pts = (l.pts || []).map(p => ({ lat: p.la, lon: p.lo, name: p.n || '' }));
  let nm = 0; for (let i = 1; i < pts.length; i++) nm += dist(pts[i - 1], pts[i]);
  const sp = num(l.speed) || planSpeed(), h = nm / sp, dep = l.dep && l.day ? new Date(l.day + 'T' + l.dep).getTime() : NaN;
  return { pts, nm, sp, h, dep: isFinite(dep) ? dep : null, eta: isFinite(dep) ? dep + h * 3600000 : null, ok: pts.length >= 2 };
}
function tPlan() {
  const legs = planLegs(), pm = planMeta(); let tn = 0, th = 0;
  const infos = legs.map(l => { const i = legInfo(l); if (i.ok) { tn += i.nm; th += i.h; } return i; });
  let h = `<div class="card"><div class="row sb"><h2>Törnplanung</h2><button class="btn sm pri" data-a="leg-add">+ Etappe</button></div>
   <div class="stats" style="grid-template-columns:repeat(3,1fr)"><div><b>${legs.length}</b><span>Etappen</span></div><div><b>${f1(tn)}</b><span>sm gesamt</span></div><div><b>${hm(th)}</b><span>Fahrzeit</span></div></div>
   <label>Reisegeschwindigkeit (kn)<input id="pl_speed" inputmode="decimal" value="${esc(planSpeed())}" data-planspeed="1"></label>
   <div class="hint" style="margin-top:6px">Die Strecke ist die Luftlinie über deine Wegpunkte, ohne Land, Untiefen, Wind und Strömung. Setze Wegpunkte so, dass die Linie nur über freies Wasser führt, und prüfe sie mit der Seekarte.</div></div>`;
  const act = legs.find(l => l.id === pm.active);
  if (act) h += `<div class="card"><h2>🧭 Aktiv: ${esc(act.from)} → ${esc(act.to)}</h2><div id="plan_live" class="out">Warte auf GPS …</div><div class="row" style="margin-top:8px"><button class="btn sm" data-a="leg-stop">Beenden</button></div></div>`;
  if (!legs.length) return h + `<div class="empty">Noch keine Etappen. Mit „+ Etappe“ planst du Start, Wegpunkte und Ziel. Orte aus eurer Ortsliste oder den OSM-Häfen kannst du direkt per Namen eintragen.</div>`;
  let day = '';
  legs.forEach((l, k) => {
    const i = infos[k];
    if (l.day !== day) { day = l.day; h += `<div class="day">${esc(l.day ? fmtDay(new Date(l.day + 'T12:00').getTime()) : 'Ohne Datum')}</div>`; }
    h += `<div class="card"><div class="row sb"><b>${esc(l.from)} → ${esc(l.to)}</b><span class="row"><button class="ibtn" data-a="leg-edit" data-id="${esc(l.id)}" aria-label="Bearbeiten">✎</button><button class="ibtn" data-a="leg-del" data-id="${esc(l.id)}" aria-label="Löschen">🗑</button></span></div>
     ${i.ok ? `<div class="dt">${f1(i.nm)} sm · ${hm(i.h)} bei ${f1(i.sp)} kn${i.dep ? ' · ab ' + fmtT(i.dep) + ', an ca. ' + fmtT(i.eta) : ''}${i.pts.length > 2 ? ' · ' + (i.pts.length - 2) + ' Wegpunkt(e)' : ''}</div>` : '<div class="hint">Etappe ohne Positionen.</div>'}
     ${l.note ? `<div class="tx">${esc(l.note)}</div>` : ''}
     <div class="row" style="margin-top:6px"><button class="btn sm" data-a="leg-map" data-id="${esc(l.id)}">Auf Karte</button><button class="btn sm ${pm.active === l.id ? 'pri' : ''}" data-a="leg-go" data-id="${esc(l.id)}">${pm.active === l.id ? 'Aktiv' : 'Navigieren'}</button></div></div>`;
  });
  return h;
}
function planLive() {
  const el = $('#plan_live'); if (!el) return;
  const l = planLegs().find(x => x.id === planMeta().active); if (!l) return;
  const i = legInfo(l); if (!i.ok) { el.textContent = 'Etappe ohne Positionen.'; return; }
  const f = gpsFresh(); if (!f) { el.textContent = 'Warte auf GPS-Fix … (Karte → „📡 GPS“ einschalten)'; return; }
  if (ui.navFor !== l.id) { ui.navFor = l.id; ui.navIdx = 1; }
  while (ui.navIdx < i.pts.length - 1 && dist(f, i.pts[ui.navIdx]) < 0.15) ui.navIdx++;
  const nx = i.pts[ui.navIdx]; let rest = dist(f, nx);
  for (let k = ui.navIdx + 1; k < i.pts.length; k++) rest += dist(i.pts[k - 1], i.pts[k]);
  const sp = f.sog != null && f.sog > 1 ? f.sog : i.sp;
  el.innerHTML = `Nächster Punkt${ui.navIdx < i.pts.length - 1 ? ' (WP ' + ui.navIdx + ')' : ' (Ziel)'}: <b>${esc(nx.name || '')}</b><br><b>${f1(dist(f, nx))} sm</b>, Peilung <b>${Math.round(bearing(f, nx))}°</b><br>Restweg <b>${f1(rest)} sm</b> · Ankunft ca. <b>${fmtT(Date.now() + rest / sp * 3600000)}</b> <span class="hint">(bei ${f1(sp)} kn)</span>`;
}
function openLeg(l) {
  l = l || {};
  const names = [...new Set(S.ports.filter(p => p.lat != null).map(p => p.name).concat(osmItems.filter(o => o.name).map(o => o.name)))].sort((a, b) => a.localeCompare(b));
  const lastDay = planLegs().slice(-1)[0];
  const f = (id, lab, v, ph, list) => `<label>${lab}<input id="${id}" ${list ? 'list="l_pl"' : ''} value="${esc(v)}" placeholder="${esc(ph || '')}"></label>`;
  openModal(l.id ? 'Etappe bearbeiten' : 'Neue Etappe', `<datalist id="l_pl">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
  <div class="two"><label>Datum<input id="l_day" type="date" value="${esc(l.day || (lastDay && lastDay.day) || dayKey(Date.now()))}"></label><label>Abfahrt (optional)<input id="l_dep" type="time" value="${esc(l.dep || '')}"></label></div>
  ${f('l_from', 'Von (Name aus Orten/OSM oder Position)', l.from, 'z. B. Pothia', 1)}
  <label>Wegpunkte (eine Zeile je Punkt: Name oder Position)<textarea id="l_wps" rows="3" placeholder="37°10.0′N 026°50.0′E">${esc(l.wps)}</textarea></label>
  ${f('l_to', 'Nach', l.to, 'z. B. Lakki', 1)}
  <div class="two">${f('l_speed', 'Geschwindigkeit (kn, optional)', l.speed, String(planSpeed()))}<span></span></div>
  <label>Notiz<textarea id="l_note" rows="2" placeholder="Wind, Reffen, Ankunft vor Dunkelheit …">${esc(l.note)}</textarea></label>`, async () => {
    const from = val('l_from'), to = val('l_to'), wl = val('l_wps').split('\n').map(s => s.trim()).filter(Boolean);
    if (!from || !to) return merr('Bitte Start und Ziel eintragen.');
    const names2 = [from, ...wl, to], pts = names2.map(resolvePt), miss = names2.filter((n, i) => !pts[i]);
    if (miss.length) return merr('Nicht gefunden: ' + miss.join(', ') + '. Bitte eine Position (z. B. 37°17.2′N 026°45.8′E) oder einen Namen aus „Orte“ bzw. den OSM-Häfen (Karte → ⟳ Häfen) verwenden.');
    await store.put('legs', { id: l.id || uid(), day: val('l_day'), dep: val('l_dep'), from, to, wps: wl.join('\n'), speed: num(val('l_speed')), note: val('l_note'), ord: l.ord || Date.now(), pts: pts.map((p, i) => ({ la: p.lat, lo: p.lon, n: names2[i] })) });
  });
}
function renderPlan() {
  if (!map || !LG.plan) return; LG.plan.clearLayers();
  const act = planMeta().active;
  planLegs().forEach(l => {
    const i = legInfo(l); if (!i.ok) return; const on = l.id === act;
    L.polyline(i.pts.map(p => [p.lat, p.lon]), { color: on ? '#d9822b' : '#8e44ad', weight: on ? 4 : 3, dashArray: '8 6', opacity: 0.9 }).bindTooltip(`${l.from} → ${l.to} · ${f1(i.nm)} sm`, { sticky: true }).addTo(LG.plan);
    i.pts.forEach((p, k) => { if (k > 0 && k < i.pts.length - 1) L.circleMarker([p.lat, p.lon], { radius: 4, color: '#fff', weight: 1.5, fillColor: '#8e44ad', fillOpacity: 1 }).bindTooltip('WP ' + k).addTo(LG.plan); });
  });
}

/* ---------- Wetter ---------- */
function wxPlaces() {
  const a = []; if (gps.fix) a.push({ id: 'gps', l: '📍 Meine Position', lat: gps.fix.lat, lon: gps.fix.lon });
  let v = null; try { v = JSON.parse(localStorage.getItem('toern.view') || 'null'); } catch (e) { /* ignorieren */ }
  a.push({ id: 'map', l: 'Kartenmitte (zuletzt angesehen)', lat: v ? v.lat : 37.0, lon: v ? v.lon : 26.95 });
  [...S.ports].filter(p => p.lat != null).sort((x, y) => (x.name || '').localeCompare(y.name || '')).forEach(p => a.push({ id: 'p:' + p.id, l: p.name, lat: p.lat, lon: p.lon }));
  return a;
}
function wxEnsure(force) {
  const pl = wxPlaces(), sel = pl.find(p => p.id === ui.wxSel) || pl[0];
  if (!force && ui.wx && ui.wx.key === sel.id) return;
  const mine = ui.wx = { key: sel.id, data: null, err: '', loading: true };
  getWx(sel.lat, sel.lon, { force }).then(d => { mine.data = d; }).catch(() => { mine.err = 'Keine Wetterdaten abrufbar. Internet prüfen; ohne Internet gibt es nur zuvor geladene Vorhersagen.'; }).finally(() => { mine.loading = false; if (ui.tab === 'wx') scheduleRender(); });
}
const bftCls = b => (b <= 4 ? 'ok' : b <= 6 ? 'warn' : 'bad');
function tWx() {
  const pl = wxPlaces(), sel = pl.find(p => p.id === ui.wxSel) || pl[0], W = ui.wx && ui.wx.key === sel.id ? ui.wx : null;
  let h = `<div class="card"><div class="row sb"><h2>Wetter</h2><button class="btn sm pri" data-a="wx-load">Aktualisieren</button></div>
    <label>Ort<select id="wx_sel" data-wxsel="1">${pl.map(p => `<option value="${esc(p.id)}" ${p.id === sel.id ? 'selected' : ''}>${esc(p.l)}</option>`).join('')}</select></label>`;
  if (!W || W.loading) return h + '<div class="hint" style="margin-top:8px">Lade Vorhersage …</div></div>';
  if (W.err) return h + `<div class="out">${esc(W.err)}</div></div>`;
  const d = W.data, now = Date.now(), nw = wxAt(d, now), an = wxAnalyze(d, now, 48);
  h += `<div class="hint" style="margin-top:8px">Stand ${esc(fmtDS(d.ts))}${d.cached ? ' · gespeichert' + (d.stale ? ' (veraltet, kein Internet)' : '') : ''}. Modellvorhersage, keine amtliche Seewetterwarnung.</div></div>`;
  if (nw) h += `<div class="card"><h2>Jetzt</h2><div class="stats" style="grid-template-columns:repeat(4,1fr)"><div><b>${esc(nw.wdir)}</b><span>${Math.round(nw.dir)}°</span></div><div><b>${Math.round(nw.kn)}</b><span>kn · ${nw.bft} Bft</span></div><div><b>${nw.gust != null ? Math.round(nw.gust) : '–'}</b><span>Böen kn</span></div><div><b>${nw.wave != null ? f1(nw.wave) : '–'}</b><span>Welle m</span></div></div>
    <div class="row" style="margin-top:8px"><button class="btn sm" data-a="wx-log">Als Wetter-Eintrag ins Logbuch</button></div></div>`;
  let warn = '';
  if (an.max && an.max.bft >= 6) warn += `<div class="out" style="border-left:4px solid var(--bad)"><b>⚠ Starkwind</b><br>Bis zu ${an.max.bft} Bft (${Math.round(an.max.kn)} kn, Böen ${Math.round(an.max.gust || an.max.kn)} kn) aus ${esc(wxCompass(an.max.dir))} am ${esc(new Date(an.max.ts).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}. Reffen früh planen oder einen Hafentag einlegen.</div>`;
  if (an.melt) warn += `<div class="out" style="border-left:4px solid var(--acc)"><b>Meltemi-Lage</b><br>Nördlicher Wind (NW–NO) mit ${an.melt.bft} Bft ab ${esc(new Date(an.melt.ts).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}. Der Meltemi ist oft nachmittags am stärksten; früh starten und Schutz vor Nordwind einplanen (Lee-Seite der Inseln).</div>`;
  if (warn) h += `<div class="card"><h2>Hinweise (nächste 48 h)</h2>${warn}</div>`;
  h += `<div class="card"><h2>Vorhersage (3-Stunden-Takt)</h2><table class="wxt"><thead><tr><th>Zeit</th><th>Wind</th><th>Bft</th><th>Böen</th><th>Welle</th></tr></thead><tbody>`;
  let day = '';
  d.t.forEach((t, i) => {
    const ms = t * 1000; if (ms < now - 3600000 || ms > now + 72 * 3600000 || new Date(ms).getHours() % 3 !== 0 || d.kn[i] == null) return;
    const k = dayKey(ms); if (k !== day) { day = k; h += `<tr class="dy"><td colspan="5">${esc(fmtDay(ms))}</td></tr>`; }
    const b = wxBft(d.kn[i]);
    h += `<tr><td>${fmtT(ms)}</td><td>${esc(wxCompass(d.dir[i]))} ${Math.round(d.kn[i])} kn</td><td><span class="chip ${bftCls(b)}">${b}</span></td><td>${d.gust[i] != null ? Math.round(d.gust[i]) : '–'}</td><td>${d.wave[i] != null ? f1(d.wave[i]) + ' m' : '–'}</td></tr>`;
  });
  return h + `</tbody></table><div class="hint" style="margin-top:8px">Wind in 10 m Höhe, Richtung = woher er weht. Wetterdaten: <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0). Zusätzlich den offiziellen Seewetterbericht (UKW/NAVTEX, griechischer Wetterdienst HNMS) beachten.</div></div>`;
}

/* ---------- Auto-Eintrag ---------- */
const AUTO_MINS = [0, 30, 60, 120, 180];
const autoMin = () => +(prefs.autoMin || 0), autoMode = () => (prefs.autoMode === 'auto' ? 'auto' : 'remind');
let autoBusy = false;
function remindHide() { ui.remind = false; $('#remind').hidden = true; }
function autoRemind() {
  ui.remind = true; $('#remind').hidden = false; audioUnlock(); beep();
  try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) { /* iOS */ }
}
async function autoSave(f, min) {
  const id = 'auto-' + Math.floor(Date.now() / (min * 60000));
  prefs.autoLast = Date.now(); savePrefs(prefs);
  if (S.entries.some(e => e.id === id)) return;
  let w = null; try { w = wxAt(await getWx(f.lat, f.lon, { ms: 6000 }), Date.now()); } catch (e) { /* offline */ }
  await store.put('entries', { id, ts: Date.now(), type: 'position', ort: '', pos: fmtPos(f.lat, f.lon), lat: f.lat, lon: f.lon, kurs: f.cog != null ? Math.round(f.cog) : null, sog: f.sog != null ? Math.round(f.sog * 10) / 10 : null, bft: w ? w.bft : null, wdir: w ? w.wdir : '', baro: w ? w.baro : null, text: 'Automatischer Eintrag' + (w ? ' · Wind laut Vorhersage' : ''), by: (prefs.name || '') + ' (auto)' });
}
async function autoTick() {
  const min = autoMin(); if (!min || !store || ui.remind || autoBusy || anc.active) return;
  const f = gpsFresh(); if (!f || (f.sog != null && f.sog < 0.5)) return;
  if (Date.now() - (prefs.autoLast || 0) < min * 60000) return;
  if (autoMode() === 'auto') { autoBusy = true; try { await autoSave(f, min); } finally { autoBusy = false; } } else autoRemind();
}
setInterval(autoTick, 20000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') autoTick(); });

/* ---------- Törnbericht ---------- */
function buildReport() {
  const T = trip(), st = stats(), rows = dayRows(), es = [...S.entries].sort((a, b) => a.ts - b.ts), COL = TRACK_COLORS;
  const bt = bestTracks(), days = Object.keys(bt).sort();
  const lines = days.map((d, i) => ({ pts: bt[d].p.map(x => [x.la, x.lo]), color: COL[i % COL.length] }));
  if (!lines.length) { const pts = es.filter(e => e.lat != null).map(e => [e.lat, e.lon]); if (pts.length > 1) lines.push({ pts, color: COL[0] }); }
  const seen = new Set(), marks = [];
  es.forEach(e => { if ((e.type === 'hafen' || e.type === 'anker') && e.lat != null && e.ort) { const k = e.ort.toLowerCase(); if (!seen.has(k)) { seen.add(k); if (marks.length < 20) marks.push({ lat: e.lat, lon: e.lon, label: String(marks.length + 1), name: e.ort, type: e.type }); } } });
  const svg = routeSvg(lines, marks), sub = [T.revier, [T.start, T.ende].filter(Boolean).map(d => new Date(d).toLocaleDateString('de-DE')).join(' – '), T.skipper ? 'Skipper: ' + T.skipper : '', T.typ].filter(Boolean).join(' · ');
  const box = (b, s) => `<div><b>${b}</b><span>${s}</span></div>`;
  let h = `<div class="rp"><h1>Törnbericht${T.schiff ? ' – ' + esc(T.schiff) : ''}</h1><div class="rp-sub">${esc(sub)}</div>
   ${S.crew.length ? `<div class="rp-sub">Crew: ${S.crew.map(c => esc(c.name)).join(', ')}</div>` : ''}
   <div class="rp-stats">${box(f1(st.nm), 'Seemeilen (' + (st.fromTrack ? 'Track' : 'Luftlinie') + ')')}${box(f1(st.mot), 'Motorstunden')}${box(f1(st.fuel), 'Liter getankt')}${box(rows.length, 'Tage')}${box(seen.size, 'Häfen / Ankerplätze')}${box(st.n, 'Einträge')}</div>`;
  h += '<h2>Route</h2>' + (svg ? svg + `<div class="rp-leg">${days.map((d, i) => `<span style="color:${COL[i % COL.length]}">■</span> ${esc(new Date(d + 'T12:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }))}`).join(' &nbsp; ')}${marks.length ? '<br>' + marks.map(m => `<b>${m.label}</b> ${m.type === 'anker' ? '⚓' : '🏝️'} ${esc(m.name)}`).join(' &nbsp; ') : ''}</div>` : '<p>Noch keine Positionsdaten. Track aufzeichnen oder Einträge mit Position anlegen.</p>');
  if (rows.length) {
    h += '<h2>Tage</h2><table><thead><tr><th>Datum</th><th>sm</th><th>Orte</th><th>Motor</th><th>Wind max.</th></tr></thead><tbody>' + rows.map(d => `<tr><td>${esc(new Date(d.k + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }))}</td><td>${f1(d.nm)}</td><td>${esc(d.orte.join(' → '))}</td><td>${d.mot ? f1(d.mot) + ' h' : ''}</td><td>${d.bft != null ? d.bft + ' Bft' : ''}</td></tr>`).join('') + '</tbody></table>';
  }
  if (es.length) {
    h += '<h2>Logbuch</h2><table><tbody>'; let day = '';
    es.forEach(e => {
      const k = dayKey(e.ts); if (k !== day) { day = k; h += `<tr class="dy"><td colspan="3">${esc(fmtDay(e.ts))}</td></tr>`; }
      const t = TYPES[e.type] || TYPES.notiz, dp = detailParts(e).map(s => s.replace('📍 ', ''));
      h += `<tr><td>${fmtT(e.ts)}</td><td>${t.i} ${esc(t.l)}</td><td>${[e.ort ? '<b>' + esc(e.ort) + '</b>' : '', esc(dp.join(' · ')), esc(e.text), e.by ? '<i>' + esc(e.by) + '</i>' : ''].filter(Boolean).join('<br>')}</td></tr>`;
    });
    h += '</tbody></table>';
  }
  if (S.expenses.length) {
    const s = settle();
    h += `<h2>Bordkasse</h2><p>Gesamt <b>${esc(eur(s.total))}</b>${s.names.length ? ` · pro Person <b>${esc(eur(s.share))}</b> (${s.names.length} Personen)` : ''}</p><table><tbody>` + [...S.expenses].sort((a, b) => a.ts - b.ts).map(x => `<tr><td>${esc(fmtDS(x.ts).split(',')[0])}</td><td>${esc(x.cat || '')}</td><td>${esc(x.payer || '')}</td><td>${esc(x.text || '')}</td><td style="text-align:right">${esc(eur(x.amount))}</td></tr>`).join('') + '</tbody></table>';
    if (s.tr.length) h += '<p><b>Ausgleich:</b> ' + s.tr.map(t => `${esc(t.from)} → ${esc(t.to)} ${esc(eur(t.a))}`).join(' · ') + '</p>';
  }
  return h + `<div class="rp-foot">Erstellt am ${esc(fmtDS(Date.now()))} mit dem Törn-Logbuch. Strecken aus GPS-Tracks, sonst Luftlinie zwischen Einträgen. Karte © OpenStreetMap-Mitwirkende, Seezeichen © OpenSeaMap.</div></div>`;
}
function openReport() {
  closeModal(); $('#report_body').innerHTML = buildReport(); $('#report').hidden = false; $('#report').scrollTop = 0;
}

/* ---------- Vorlage Dodekanes ---------- */
// [Name, Insel, Art, Suchbegriffe (|), Bereich [S, N, W, O], Hinweis, Position [lat, lon] | null, Meltemi-Schutz]
// Positionen und Schutz-Angaben nach Nutzerangaben im CruisersWiki (cruiserswiki.org), teils Jahre alt – nur Orientierung, nicht zur Navigation.
const SEED = [
  ['Kos Marina', 'Kos', 'Hafen / Marina', 'kos marina', [36.86, 36.94, 27.2, 27.35], 'Marina am Stadtrand von Kos, UKW 77. Laut CruisersWiki Port of Entry (aktuelle Regeln prüfen).', [36.8933, 27.2983], 'unbekannt'],
  ['Kos Stadthafen', 'Kos', 'Stadtkai', 'kos', [36.86, 36.94, 27.2, 27.35], 'Hafen im Ortszentrum von Kos.', [36.8958, 27.2882], 'unbekannt'],
  ['Kardamena', 'Kos', 'Hafen / Marina', 'kardamena', [36.72, 36.80, 27.10, 27.20], 'Kleiner Hafen an der Südküste von Kos.', [36.7833, 27.1467], 'unbekannt'],
  ['Kamares-Bucht (Kefalos)', 'Kos', 'Ankerbucht', 'kamares|kefalos|kamari', [36.70, 36.82, 26.95, 27.12], 'Große Bucht im Südwesten von Kos.', [36.7367, 26.9728], 'unbekannt'],
  ['Mastichari', 'Kos', 'Hafen / Marina', 'mastichari', [36.82, 36.90, 26.98, 27.10], 'Fähr- und Fischerhafen an der Nordküste von Kos.', null, 'unbekannt'],
  ['Pserimos', 'Pserimos', 'Ankerbucht', 'pserimos', [36.90, 37.00, 27.08, 27.20], 'Kleine Insel zwischen Kos und Kalymnos, Tavernen, viele Tagesausflügler.', null, 'unbekannt'],
  ['Pothia', 'Kalymnos', 'Hafen / Marina', 'pothia', [36.90, 37.02, 26.92, 27.05], 'Hauptort und Haupthafen von Kalymnos; laut CruisersWiki Port of Entry, mit Wasser, Strom, Diesel und Werkstätten.', [36.9483, 26.9933], 'gut'],
  ['Vathy (Rina)', 'Kalymnos', 'Ankerbucht', 'vathy|vathis|rina', [36.95, 37.08, 26.90, 27.06], 'Tiefer Fjord an der Ostseite von Kalymnos; Fallböen von den Hügeln möglich.', [36.9740, 27.0293], 'gut'],
  ['Myrties', 'Kalymnos', 'Hafen / Marina', 'myrties|myrtia', [36.95, 37.06, 26.88, 26.98], 'Kleiner Hafen gegenüber von Telendos, Tavernen.', [36.9888, 26.9297], 'mittel'],
  ['Telendos', 'Telendos', 'Ankerbucht', 'telendos', [36.95, 37.06, 26.85, 26.96], 'Autofreie Insel vor der Westküste von Kalymnos; Ankergrund laut Wiki schlecht (alte Mooringblöcke).', [36.9983, 26.9233], 'mittel'],
  ['Emporios', 'Kalymnos', 'Ankerbucht', 'emporios|emborios', [37.00, 37.10, 26.88, 26.98], 'Bucht im Nordwesten von Kalymnos; Bojen von Restaurants, Ankergrund unsicher.', [37.045, 26.9283], 'gut'],
  ['Lakki', 'Leros', 'Hafen / Marina', 'lakki|lago', [37.08, 37.20, 26.78, 26.90], 'Großer, rundum geschützter Hafen mit Marinas; laut CruisersWiki Port of Entry (seit 2014). Bei starkem Meltemi Fallböen in der Einfahrt.', [37.1267, 26.8527], 'gut'],
  ['Pandeli', 'Leros', 'Ankerbucht', 'pandeli|panteli', [37.10, 37.20, 26.80, 26.90], 'Kleiner Ort, Hafen meist mit Fischerbooten; Yachten ankern oder liegen mit Heckanker davor.', [37.1497, 26.8628], 'unbekannt'],
  ['Agia Marina', 'Leros', 'Hafen / Marina', 'agia marina|ag. marina|agia marinas', [37.10, 37.20, 26.82, 26.92], 'Kleiner Hafen und Ort an der Ostseite von Leros.', null, 'unbekannt'],
  ['Alinda', 'Leros', 'Ankerbucht', 'alinda|alindas', [37.10, 37.22, 26.80, 26.92], 'Lange Bucht mit Strand; Böen bis 6–7 Bft möglich, Tavernen am Ufer.', [37.1667, 26.84], 'mittel'],
  ['Xirokambos', 'Leros', 'Ankerbucht', 'xirokambos|xerokampos|xirokampos|xerocambos', [37.05, 37.15, 26.80, 26.90], 'Bucht im Süden von Leros, nach Süden offen; Tavernen mit Bojen.', [37.1072, 26.8722], 'gut'],
  ['Partheni', 'Leros', 'Ankerbucht', 'partheni', [37.12, 37.25, 26.75, 26.88], 'Große, fast geschlossene Bucht im Norden von Leros, wenig Infrastruktur.', [37.1898, 26.801], 'gut'],
  ['Lipsi (Hafen)', 'Lipsi', 'Hafen / Marina', 'lipsi|leipsoi|lipsoi', [37.25, 37.35, 26.70, 26.82], 'Hauptort und Hafen von Lipsi; geschützt, aber böig im Meltemi. Wasser und Strom am Kai.', [37.295, 26.7583], 'gut'],
  ['Katsadia', 'Lipsi', 'Ankerbucht', 'katsadia', [37.25, 37.35, 26.70, 26.82], 'Bucht im Süden von Lipsi (zusammen mit Papandria), Sandgrund.', [37.2817, 26.7717], 'gut'],
  ['Platys Gialos', 'Lipsi', 'Ankerbucht', 'platys gialos|platis gialos|platis yialos', [37.25, 37.35, 26.70, 26.82], 'Sandbucht im Norden von Lipsi; geschützt vor Süd und NW, offen nach NO.', [37.3133, 26.7417], 'mittel'],
  ['Skala', 'Patmos', 'Hafen / Marina', 'skala', [37.26, 37.40, 26.48, 26.62], 'Haupthafen von Patmos; laut CruisersWiki Port of Entry.', [37.326, 26.5457], 'unbekannt'],
  ['Grikos', 'Patmos', 'Ankerbucht', 'grikos', [37.26, 37.40, 26.48, 26.62], 'Bucht etwa 3 sm südlich von Skala.', null, 'unbekannt'],
  ['Arki (Hafen)', 'Arki', 'Hafen / Marina', 'arki|arkoi', [37.32, 37.44, 26.66, 26.80], 'Kleiner Hafen der Insel Arki.', [37.3783, 26.735], 'unbekannt'],
  ['Glipapas (Arki)', 'Arki', 'Ankerbucht', 'glipapas', [37.32, 37.44, 26.66, 26.80], 'Ankerbucht südlich des Hafens von Arki.', [37.374, 26.7409], 'unbekannt'],
  ['Marathi', 'Marathi', 'Muring / Boje', 'marathi', [37.30, 37.40, 26.66, 26.80], 'Kleine Insel südlich von Arki, Bojen vor der Insel; nachmittags viele Ausflugsboote.', [37.3668, 26.7269], 'unbekannt'],
  ['Agathonisi (Port San Giorgio)', 'Agathonisi', 'Hafen / Marina', 'agathonisi|agios georgios', [37.40, 37.52, 26.90, 27.05], 'Hafen der nördlichsten Insel der Gruppe.', [37.4567, 26.9667], 'unbekannt'],
  ['Farmakonisi', 'Farmakonisi', 'Ankerbucht', 'farmakonisi|pharmakonisi', [37.22, 37.34, 26.92, 27.05], 'Kleine, militärisch genutzte Insel – Zutritt und Ankern vorab klären.', null, 'unbekannt']
];
const ESYS = { Kos: 'kos', Pserimos: 'Pserimos', Kalymnos: 'kalymnos', Telendos: 'kalymnos', Leros: 'leros', Lipsi: 'lipso', Patmos: 'patmos', Arki: 'arki', Marathi: 'arki', Agathonisi: 'agathonisi' };
const esysUrl = r => (ESYS[r] ? 'https://www.esys.org/rev_info/Griechenland/' + ESYS[r] + '.html' : '');
const esysLink = r => (esysUrl(r) ? `<a href="${esysUrl(r)}" target="_blank" rel="noopener">Hafenhandbuch ESYS ↗</a>` : '');
const seedId = s => 'seed-' + s[0].toLowerCase().replace(/[^a-z0-9]+/g, '-');
async function seedLoad() {
  let n = 0;
  SEED.forEach(s => {
    const id = seedId(s), have = S.ports.find(p => p.id === id), pos = s[6];
    if (have) { if (have.lat == null && pos) { n++; store.put('ports', Object.assign({}, have, { lat: pos[0], lon: pos[1], schutz: s[7] })); } return; }
    n++;
    store.put('ports', { id, name: s[0], region: s[1], typ: s[2], schutz: s[7], preis: null, rating: 0, strom: false, wasser: false, note: 'Vorlage, ungeprüft: ' + s[5] + (pos ? ' Position und Schutz nach CruisersWiki-Nutzerangaben, nicht zur Navigation.' : ''), lat: pos ? pos[0] : null, lon: pos ? pos[1] : null, osm: '', kw: pos ? '' : s[3], box: s[4] });
  });
  toast(n ? n + ' Orte angelegt/ergänzt.' + (SEED.some(s => !s[6]) ? ' Für den Rest „Positionen ergänzen“ (OSM).' : '') : 'Vorlage ist schon geladen.');
}
function seedPos() {
  if (!osmItems.length) { toast('Erst Hafendaten laden (Karte → ⟳ Häfen, Internet nötig).'); return; }
  let n = 0, miss = 0;
  S.ports.forEach(p => {
    if (p.lat != null || !p.kw || !p.box) return;
    const kws = p.kw.split('|'), b = p.box, rank = { marina: 0, harbour: 1, anchorage: 2, mooring: 3 };
    const c = osmItems.filter(o => o.name && rank[o.kind] != null && o.lat >= b[0] && o.lat <= b[1] && o.lon >= b[2] && o.lon <= b[3] && kws.some(k => o.name.toLowerCase().includes(k)))
      .sort((x, y) => (p.typ === 'Ankerbucht' ? (y.kind === 'anchorage') - (x.kind === 'anchorage') : 0) || rank[x.kind] - rank[y.kind])[0];
    if (!c) { miss++; return; }
    n++; store.put('ports', Object.assign({}, p, { lat: c.lat, lon: c.lon, osm: c.id, note: (p.note || '') + ' Position aus OSM-Daten (Objekt „' + c.name + '“), bitte prüfen.' }));
  });
  toast(n + ' Positionen ergänzt' + (miss ? ', ' + miss + ' nicht gefunden (bitte von Hand eintragen)' : '') + '.');
}

/* ---------- Aktionen ---------- */
const H = {
  'quick': (el, id) => openEntry({ type: id }),
  'new-entry': () => openEntry({}),
  'entry-here': () => { if (!gpsFresh()) toast('Noch kein GPS-Fix – Position bleibt leer. „📡 GPS“ einschalten.'); openEntry({ type: 'notiz' }); },
  'edit-entry': (el, id) => openEntry(S.entries.find(x => x.id === id)),
  'del-entry': (el, id) => confirmDel('Diesen Logbucheintrag löschen?', () => store.del('entries', id)),
  'e-gps': () => {
    const f = gpsFresh(); if (!f) { toast('Kein aktueller GPS-Fix. Auf der Karte „📡 GPS“ einschalten.'); return; }
    $('#e_pos').value = fmtPos(f.lat, f.lon); if (!val('e_kurs') && f.cog != null) $('#e_kurs').value = Math.round(f.cog); if (!val('e_sog') && f.sog != null) $('#e_sog').value = Math.round(f.sog * 10) / 10;
  },
  'export': openExport, 'copy-text': () => copyOut(false), 'copy-csv': () => copyOut(true),
  'trip-edit': openTrip,
  'report': openReport, 'report-close': () => { $('#report').hidden = true; }, 'report-print': () => window.print(),
  'leg-add': () => openLeg(), 'leg-edit': (el, id) => openLeg(S.legs.find(x => x.id === id)),
  'leg-del': (el, id) => confirmDel('Diese Etappe löschen?', async () => { if (planMeta().active === id) await putMeta('plan', Object.assign({}, planMeta(), { active: null })); await store.del('legs', id); }),
  'leg-go': (el, id) => { ui.navFor = null; putMeta('plan', Object.assign({}, planMeta(), { active: id })); gpsStart(); },
  'leg-stop': () => putMeta('plan', Object.assign({}, planMeta(), { active: null })),
  'leg-map': (el, id) => { const l = S.legs.find(x => x.id === id); if (!l) return; const i = legInfo(l); ui.tab = 'karte'; render(); setTimeout(() => { if (map && i.ok) map.fitBounds(i.pts.map(p => [p.lat, p.lon]), { padding: [30, 30] }); }, 100); },
  'wx-load': () => wxEnsure(true),
  'wx-log': () => { const d = ui.wx && ui.wx.data, w = d && wxAt(d, Date.now()); if (!w) return; openEntry({ type: 'wetter', bft: w.bft, wdir: w.wdir, baro: w.baro, text: `Vorhersage (Open-Meteo): ${w.wdir} ${Math.round(w.kn)} kn, Böen ${w.gust != null ? Math.round(w.gust) : '–'} kn${w.wave != null ? ', Welle ' + f1(w.wave) + ' m' : ''}. Bitte mit eigener Beobachtung abgleichen.` }); },
  'remind-ok': async () => { remindHide(); prefs.autoLast = Date.now(); savePrefs(prefs); const f = gpsFresh(); let w = null; if (f) { try { const d = await getWx(f.lat, f.lon, { cacheOnly: true }); if (d) w = wxAt(d, Date.now()); } catch (e) { /* offline */ } } openEntry(Object.assign({ type: 'position' }, w ? { bft: w.bft, wdir: w.wdir, baro: w.baro, text: 'Wind laut Vorhersage – bitte ggf. korrigieren.' } : {})); },
  'remind-later': () => { remindHide(); prefs.autoLast = Date.now() - Math.max(autoMin() - 10, 0) * 60000; savePrefs(prefs); },
  'seed-load': seedLoad, 'seed-pos': seedPos,
  'crew-add': () => openCrew(), 'crew-edit': (el, id) => openCrew(S.crew.find(x => x.id === id)),
  'crew-del': (el, id) => confirmDel('Diese Person aus der Crew entfernen?', () => store.del('crew', id)),
  'watch-gen': openWatch,
  'watch-clear': () => confirmDel('Wachplan löschen?', () => putMeta('watch', { slots: [] })),
  'port-add': () => openPort(), 'port-edit': (el, id) => { if ($('#ov').hidden === false) return; const p = S.ports.find(x => x.id === id); if (p) { if (map) map.closePopup(); openPort(p); } },
  'port-del': (el, id) => confirmDel('Diesen Ort löschen?', () => store.del('ports', id)),
  'port-map': (el, id) => { const p = S.ports.find(x => x.id === id); if (!p) return; ui.tab = 'karte'; render(); setTimeout(() => map && map.setView([p.lat, p.lon], 14), 100); },
  'exp-add': () => openExp(), 'exp-edit': (el, id) => openExp(S.expenses.find(x => x.id === id)),
  'exp-del': (el, id) => confirmDel('Diese Ausgabe löschen?', () => store.del('expenses', id)),
  'chk-seed': async () => { let n = 0; LISTS.forEach(([k]) => DEFAULTS[k].forEach((t, i) => store.put('checks', { id: 's' + (n++).toString(36) + uid(), list: k, text: t, done: false, pos: i }))); },
  'chk-del': (el, id) => store.del('checks', id),
  'chk-add': (el, id) => { const inp = $('#n_' + id), t = inp.value.trim(); if (!t) return; const mx = Math.max(0, ...S.checks.filter(c => c.list === id).map(c => c.pos || 0)); inp.value = ''; store.put('checks', { id: uid(), list: id, text: t, done: false, pos: mx + 1 }); },
  'anker-log': () => { const p = parsePos(val('w_pos')); openEntry({ type: 'anker', tiefe: num(val('a_tiefe')), kette: num(val('a_kette')), pos: p ? val('w_pos') : '' }); },
  'anc-gps': () => { const f = gpsFresh(); if (!f) { gpsStart(); toast('Noch kein GPS-Fix. GPS startet – bitte kurz warten und erneut tippen.'); return; } $('#w_pos').value = fmtPos(f.lat, f.lon); },
  'anc-on': () => {
    const p = parsePos(val('w_pos')), r = num(val('w_rad'));
    if (!p) { toast('Ankerpunkt fehlt oder ist nicht lesbar.'); return; } if (!(r >= 10)) { toast('Radius bitte mit mindestens 10 m eintragen.'); return; }
    ancArm(p.lat, p.lon, r); toast('Ankeralarm scharf.');
  },
  'anc-off': () => ancDisarm(),
  'anc-test': () => { audioUnlock(); beep(); setTimeout(beep, 500); try { navigator.vibrate && navigator.vibrate(300); } catch (e) { /* iOS */ } toast('Ton gespielt. Nichts gehört? Lautstärke und Stumm-Schalter prüfen.'); },
  'anchor-from': (el) => { ui.anchorPrefill = { lat: +el.dataset.lat, lon: +el.dataset.lon }; if (map) map.closePopup(); anc.saved = true; anc.lat = ui.anchorPrefill.lat; anc.lon = ui.anchorPrefill.lon; if (!anc.radius) anc.radius = 50; ui.tab = 'anker'; render(); },
  'osm-save': (el, id) => {
    const o = osmItems.find(x => x.id === id); if (!o) return;
    const typ = o.kind === 'anchorage' ? 'Ankerbucht' : o.kind === 'mooring' ? 'Muring / Boje' : 'Hafen / Marina';
    const d = describeTags(o.tags);
    if (S.ports.some(p => p.osm === o.id)) { toast('Schon in euren Orten.'); return; }
    store.put('ports', { id: uid(), name: o.name || KINDS[o.kind].label, region: '', typ, schutz: 'unbekannt', preis: null, rating: 0, strom: false, wasser: false, note: d.lines.join('\n'), lat: o.lat, lon: o.lon, osm: o.id });
    if (map) map.closePopup(); toast('In Orte gespeichert.');
  },
  'gps-toggle': () => { if (gps.id != null) { if (trk.on || anc.active) { toast('GPS bleibt an, solange Track oder Ankeralarm laufen.'); return; } gpsStop(); } else gpsStart(); },
  'follow': () => { gps.follow = !gps.follow; if (gps.follow) { gpsStart(); if (gps.fix && map) map.setView([gps.fix.lat, gps.fix.lon], Math.max(map.getZoom(), 13)); } updateGpsUi(); },
  'track-toggle': () => trackToggle(),
  'wake-toggle': () => { if (wake.want) wakeOff(); else wakeOn(); },
  'osm-load': () => loadOsm(true),
  'osm-reload': () => { closeModal(); loadOsm(true); },
  'gen-code': () => { const c = genCode(); $('#s_code').value = c; $('#m_err').innerHTML = 'Dein Crew-Code: <b>' + esc(c) + '</b> – bitte sicher an die Crew weitergeben (der Code lässt sich später nicht wiederherstellen).'; },
  'settings': openSettings,
  'set-name': () => { closeModal(); openSetup(false); },
  'cache-clear': async () => { try { await caches.delete('tiles-v1'); toast('Karten-Cache geleert.'); } catch (e) { toast('Nicht möglich.'); } },
  'alarm-silence': () => ringStop(true),
  'm-close': closeModal,
  'm-save': async () => { if (!modalSave) return; const r = await modalSave(); if (r !== false) closeModal(); }
};
document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-a]'); if (!el || el.type === 'checkbox') return;
  const f = H[el.dataset.a]; if (f) f(el, el.dataset.id);
});
document.addEventListener('change', ev => {
  const t = ev.target;
  if (t.id === 'e_type') syncType();
  if (t.id === 'au_min' || t.id === 'au_mode') { prefs.autoMin = +$('#au_min').value; prefs.autoMode = $('#au_mode').value; if (t.id === 'au_min') prefs.autoLast = Date.now(); savePrefs(prefs); toast(autoMin() ? 'Auto-Eintrag aktiv (GPS muss laufen).' : 'Auto-Eintrag aus.'); }
  if (t.dataset && t.dataset.wxsel) { ui.wxSel = t.value; ui.wx = null; render(); }
  if (t.dataset && t.dataset.planspeed) putMeta('plan', Object.assign({}, planMeta(), { speed: num(t.value) }));
  if (t.dataset && t.dataset.a === 'chk-toggle') { const c = S.checks.find(x => x.id === t.dataset.id); if (c) store.put('checks', Object.assign({}, c, { done: t.checked })); }
  if (t.dataset && t.dataset.layer) { ui.layers[t.dataset.layer] = t.checked; applyToggles(); }
});
document.addEventListener('input', ev => {
  const t = ev.target;
  if (t.dataset && t.dataset.calc) calc();
  if (t.dataset && t.dataset.filter) { ui.orteFilter = t.value; render(); }
});
$('#ov').addEventListener('click', ev => { if (ev.target.id === 'ov' && !$('#ov').dataset.locked) closeModal(); });
$('#tabs').innerHTML = TABS.map(t => `<button data-id="${t.id}"><i>${t.i}</i><span>${esc(t.l)}</span></button>`).join('');
$('#tabs').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; ui.tab = b.dataset.id; render(); $('#view').scrollTop = 0; b.scrollIntoView({ inline: 'center', block: 'nearest' }); });
window.addEventListener('online', renderHead); window.addEventListener('offline', renderHead);
window.addEventListener('pagehide', flushTrack);

/* ---------- Start ---------- */
async function startApp() {
  const cb = { rows: (c, rows) => { S[c] = rows; scheduleRender(); }, status: s => { ui.st = s; renderHead(); } };
  if (CLOUD) {
    const crewId = await sha256hex('toern-log|' + norm(prefs.code));
    store = createCloudStore(CFG.firebase, crewId, cb);
  } else store = createLocalStore('local', cb);
  render(); loadOsm(false);
}
async function boot() {
  prefs = loadPrefs();
  if ('serviceWorker' in navigator) { try { navigator.serviceWorker.register('sw.js'); } catch (e) { /* ignorieren */ } }
  const ok = CLOUD ? prefs.code && prefs.name : prefs.name;
  if (!ok) { renderHead(); openSetup(true); return; }
  await startApp();
}
window.__toern = { S, ui, H, gps, anc, onPos, autoTick, buildReport, get map() { return map; } }; // für Tests
boot();

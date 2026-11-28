import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot, setDoc, deleteDoc, arrayUnion } from 'firebase/firestore';

export const COLS = ['entries', 'expenses', 'ports', 'crew', 'checks', 'tracks', 'meta', 'legs'];

export async function sha256hex(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

export function cloudConfigured(cfg) {
  return !!(cfg && cfg.apiKey && cfg.projectId && cfg.appId && !/HIER|DEIN|YOUR/i.test(cfg.apiKey + cfg.projectId + cfg.appId));
}
const clean = o => JSON.parse(JSON.stringify(o));

/**
 * Cloud-Speicher (Firebase). Alle Daten liegen unter crews/{crewId}/{sammlung}/{id}.
 * cb.rows(col, rows) liefert Daten, cb.status(st) den Verbindungszustand.
 * Schreibvorgänge kehren sofort zurück (offline werden sie von Firestore gepuffert).
 */
export function createCloudStore(cfg, crewId, cb) {
  const app = initializeApp(cfg);
  const auth = getAuth(app);
  const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  const pend = {}, fromCache = {};
  const st = { mode: 'cloud', auth: 'pending', pending: false, synced: false, error: null };
  const emit = () => {
    st.pending = Object.values(pend).some(Boolean);
    st.synced = COLS.every(c => fromCache[c] === false);
    cb.status({ ...st });
  };
  let subscribed = false;
  function subscribe() {
    if (subscribed) return; subscribed = true;
    COLS.forEach(c => {
      onSnapshot(collection(db, 'crews', crewId, c), { includeMetadataChanges: true }, snap => {
        pend[c] = snap.metadata.hasPendingWrites; fromCache[c] = snap.metadata.fromCache;
        cb.rows(c, snap.docs.map(d => Object.assign({}, d.data(), { id: d.id })));
        emit();
      }, err => { st.error = err.code || String(err); emit(); });
    });
  }
  function signIn() { signInAnonymously(auth).catch(e => { st.auth = 'failed'; st.error = e.code || String(e); emit(); }); }
  onAuthStateChanged(auth, u => {
    if (u) { st.auth = 'ok'; st.error = null; subscribe(); emit(); }
    else { st.auth = 'signing'; emit(); signIn(); }
  });
  window.addEventListener('online', () => { if (!auth.currentUser) signIn(); });
  const fail = e => { st.error = e && (e.code || e.message) || 'Fehler'; emit(); };
  return {
    mode: 'cloud',
    put(col, obj) { const { id, ...rest } = obj; setDoc(doc(db, 'crews', crewId, col, id), clean(rest)).catch(fail); return Promise.resolve(true); },
    del(col, id) { deleteDoc(doc(db, 'crews', crewId, col, id)).catch(fail); return Promise.resolve(true); },
    trackAppend(id, base, pts) { setDoc(doc(db, 'crews', crewId, 'tracks', id), Object.assign(clean(base), { pts: arrayUnion(...pts) }), { merge: true }).catch(fail); }
  };
}

/** Nur-lokal-Speicher (localStorage), wenn Firebase nicht eingerichtet ist. */
export function createLocalStore(key, cb) {
  const K = 'toern.local.' + key;
  let S = {};
  try { S = JSON.parse(localStorage.getItem(K) || '{}'); } catch (e) { S = {}; }
  COLS.forEach(c => { if (!Array.isArray(S[c])) S[c] = []; });
  const save = () => { try { localStorage.setItem(K, JSON.stringify(S)); } catch (e) { /* Speicher voll */ } };
  const push = c => cb.rows(c, S[c].map(x => ({ ...x })));
  setTimeout(() => { COLS.forEach(push); cb.status({ mode: 'local', auth: 'ok', pending: false, synced: true, error: null }); }, 0);
  return {
    mode: 'local',
    put(col, obj) { obj = clean(obj); const i = S[col].findIndex(x => x.id === obj.id); if (i >= 0) S[col][i] = obj; else S[col].push(obj); save(); push(col); return Promise.resolve(true); },
    del(col, id) { S[col] = S[col].filter(x => x.id !== id); save(); push(col); return Promise.resolve(true); },
    trackAppend(id, base, pts) {
      let t = S.tracks.find(x => x.id === id);
      if (!t) { t = Object.assign({ id, pts: [] }, clean(base)); S.tracks.push(t); }
      t.pts = (t.pts || []).concat(clean(pts)); save(); push('tracks');
    }
  };
}

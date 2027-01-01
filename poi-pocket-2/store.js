'use strict';
const store = (() => {
// Archivio locale (IndexedDB): un record per POI, così due schede aperte non si sovrascrivono.
const DB = 'poipocket', STORE = 'pois';
let dbp;

function open() {
  return dbp ??= new Promise((ok, ko) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}

async function loadAll() {
  const db = await open();
  return new Promise((ok, ko) => {
    const r = db.transaction(STORE).objectStore(STORE).getAll();
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}

async function putAll(list) {
  if (!list.length) return;
  const db = await open();
  return new Promise((ok, ko) => {
    const t = db.transaction(STORE, 'readwrite');
    for (const p of list) t.objectStore(STORE).put(p);
    t.oncomplete = () => ok();
    t.onerror = t.onabort = () => ko(t.error);
  });
}

const prefs = {
  get(k, d = null) { try { return JSON.parse(localStorage.getItem('poipocket.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('poipocket.' + k, JSON.stringify(v)); } catch { /* spazio esaurito o bloccato */ } },
};

return { loadAll, putAll, prefs };
})();

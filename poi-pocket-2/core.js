'use strict';
const core = (() => {
// Funzioni pure: modello dati, fusione, coordinate, import/export.
// Nessun accesso a rete, archivio o pagina (serve solo DOMParser per leggere l'XML).

const FORMAT = 'poipocket';
// 2: aggiunta la raccolta. Una versione vecchia dell'app rifiuta il file invece di perdere quel campo.
// 3: aggiunta la data dell'ultima modifica (modified), distinta da updated che serve solo alla sincronizzazione.
// 4: ID sequenziale e 21 campi liberi.
const VERSION = 4;
const FREE = 21;          // campi di testo libero
const LABELS_ID = '@campi'; // record speciale con i nomi dei campi liberi: viaggia con i dati
const defaultLabel = i => `Testo ${String(i + 1).padStart(2, '0')}`;

const round = (n, d = 7) => Number(Number(n).toFixed(d));
const validLat = n => Number.isFinite(n) && Math.abs(n) <= 90;
const validLon = n => Number.isFinite(n) && Math.abs(n) <= 180;

function parseTags(v) {
  const list = Array.isArray(v) ? v : String(v ?? '').split(/[,;]/);
  return [...new Set(list.map(t => String(t).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/** Riporta un record alla forma canonica; null se non è utilizzabile. */
function normalize(p) {
  if (!p || typeof p.id !== 'string' || !p.id) return null;
  const updated = Number(p.updated) || 0;
  if (p.id === LABELS_ID) return { id: p.id, meta: true, updated, labels: Array.from({ length: FREE }, (x, i) => String(p.labels?.[i] ?? '').trim() || defaultLabel(i)) };
  // seq: null = ancora da assegnare, 0 = numero liberato di proposito (archivio sostituito o inserimento annullato)
  const seq = Number.isInteger(p.seq) && p.seq >= 0 ? p.seq : null, seqAt = seq ? Number(p.seqAt) || 0 : 0;
  // Anche un POI eliminato conserva il suo numero, così non viene mai riusato.
  if (p.deleted) return { id: p.id, deleted: true, updated, seq, seqAt };
  const txt = Array.from({ length: FREE }, (x, i) => String(p.txt?.[i] ?? '').trim());
  while (txt.length && !txt[txt.length - 1]) txt.pop();
  const lat = Number(p.lat), lon = Number(p.lon);
  if (p.lat == null || p.lon == null || !validLat(lat) || !validLon(lon)) return null;
  const ele = p.ele == null || p.ele === '' ? null : Number(p.ele);
  return {
    name: String(p.name ?? '').trim() || 'Senza nome',
    desc: String(p.desc ?? ''),
    coll: String(p.coll ?? '').replace(/\s+/g, ' ').trim(),
    tags: parseTags(p.tags),
    created: Number(p.created) || 0,
    modified: Number(p.modified) || 0,
    id: p.id,
    lat: round(lat), lon: round(lon),
    ele: Number.isFinite(ele) ? round(ele, 2) : null,
    seq, seqAt, txt,
    updated,   // uso interno: decide quale versione vince nella sincronizzazione
  };
}

/** Vince la modifica più recente; a parità di ora la scelta è la stessa su ogni dispositivo. */
function newer(a, b) {
  if (!a) return b;
  if (!b) return a;
  const first = a.updated !== b.updated ? a.updated > b.updated : JSON.stringify(a) >= JSON.stringify(b);
  const [win, lose] = first ? [a, b] : [b, a];
  // Una modifica fatta prima di ricevere il numero non deve farlo perdere.
  if (win.meta || win.seq != null || !lose.seq) return win;
  return { ...win, seq: lose.seq, seqAt: lose.seqAt };
}

/**
 * Assegna gli ID sequenziali mancanti e risolve quelli doppi (due dispositivi fuori rete):
 * tiene il numero chi l'ha avuto per primo. Restituisce solo i record cambiati.
 */
function assignSeq(list, now = Date.now()) {
  const recs = list.filter(p => !p.meta), owner = new Map(), todo = [];
  let max = 0;
  for (const p of recs) {
    if (!p.seq) { if (!p.deleted) todo.push(p); continue; }
    max = Math.max(max, p.seq);
    const o = owner.get(p.seq);
    if (!o) { owner.set(p.seq, p); continue; }
    const keep = o.seqAt !== p.seqAt ? (o.seqAt < p.seqAt ? o : p) : o.id < p.id ? o : p, lose = keep === o ? p : o;
    owner.set(p.seq, keep);
    if (!lose.deleted) todo.push(lose);
  }
  todo.sort((a, b) => a.updated - b.updated || (a.id < b.id ? -1 : 1));
  return todo.map(p => ({ ...p, seq: ++max, seqAt: now, updated: p.updated + 1 }));
}

function merge(...lists) {
  const out = new Map();
  for (const list of lists) for (const p of list) out.set(p.id, newer(out.get(p.id), p));
  return [...out.values()];
}

function serialize(list) {
  const pois = [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify({ format: FORMAT, version: VERSION, pois }, null, 1);
}

function deserialize(text) {
  let doc;
  try { doc = JSON.parse(text); } catch { throw new Error('Il file dati non è un JSON valido'); }
  if (doc?.format !== FORMAT || !Array.isArray(doc.pois)) throw new Error('Il file non contiene dati di POI Pocket');
  if (doc.version > VERSION) throw new Error('Il file dati viene da una versione più recente: aggiorna la pagina');
  const pois = doc.pois.map(normalize);
  if (pois.includes(null)) throw new Error('Il file dati contiene POI danneggiati');
  return pois;
}

// ---------------------------------------------------------------- date

/** Istante -> 2027-01-01_1108, ora locale: in ordine alfabetico è anche in ordine di tempo. */
function formatStamp(ms) {
  const d = new Date(ms), z = (n, l = 2) => String(n).padStart(l, '0');
  return `${z(d.getFullYear(), 4)}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}`;
}

/** Cerca in un testo 2027-01-01_1108, 2027-01-01 11:08 oppure 2027-01-01 (ore 0000). 0 se non c'è o se la data non esiste. */
function findStamp(s) {
  const m = String(s ?? '').match(/(?<!\d)(\d{4})-(\d\d)-(\d\d)(?:(?:_|[ _T](?=\d\d:))([01]\d|2[0-3]):?([0-5]\d)(?!\d))?(?!\d)/);
  if (!m) return 0;
  const [y, mo, d, h, mi] = m.slice(1).map(x => Number(x ?? 0));
  const t = new Date(y, mo - 1, d, h, mi);
  return t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d ? t.getTime() : 0;
}

/** Legge una data scritta da sola: il nostro formato oppure ISO 8601. */
const parseStamp = s => {
  const v = String(s ?? '').trim();
  return /^\d{4}-\d\d-\d\d(_\d{4})?$/.test(v) ? findStamp(v) : Date.parse(v) || 0;
};

// ---------------------------------------------------------------- coordinate

const pair = (a, b) => {
  const lat = Number(a), lon = Number(b);
  return validLat(lat) && validLon(lon) ? { lat: round(lat), lon: round(lon) } : null;
};

/** Accetta gradi decimali (punto o virgola), gradi/primi/secondi, geo:, link di Google Maps e OSM. */
function parseCoords(input) {
  let s = String(input ?? '').trim();
  if (!s) return null;
  try { s = decodeURIComponent(s); } catch { /* testo con % non codificato */ }
  const N = '(-?\\d{1,3}(?:\\.\\d+)?)';
  for (const re of [
    `!3d${N}!4d${N}`,
    `[?&]mlat=${N}&mlon=${N}`,
    `[?&](?:q|query|ll|destination)=(?:loc:)?${N},\\s*\\+?${N}`,
    `@${N},${N}`,
    `geo:${N},${N}`,
    `#map=\\d+/${N}/${N}`,
  ]) {
    const m = s.match(new RegExp(re));
    if (m) return pair(m[1], m[2]);
  }
  if (/^https?:/i.test(s)) return null;

  const dms = [...s.matchAll(/([NSEWO])?\s*(\d{1,3}(?:[.,]\d+)?)\s*°\s*(?:(\d{1,2}(?:[.,]\d+)?)\s*['′’]\s*)?(?:(\d{1,2}(?:[.,]\d+)?)\s*(?:["″”]|''))?\s*([NSEWO])?/gi)];
  if (dms.length === 2) {
    // La lettera sta sempre davanti oppure sempre dietro.
    const before = Boolean(dms[0][1]);
    const [a, b] = dms.map(m => {
      const f = x => Number((x ?? '0').replace(',', '.'));
      const h = ((before ? m[1] : m[5]) ?? '').toUpperCase();
      const v = f(m[2]) + f(m[3]) / 60 + f(m[4]) / 3600;
      return { v: /[SWO]/.test(h) ? -v : v, h };
    });
    return /[EWO]/.test(a.h) ? pair(b.v, a.v) : pair(a.v, b.v);
  }
  let m = s.match(new RegExp(`^${N}\\s*[,;\\s]\\s*${N}$`));
  if (m) return pair(m[1], m[2]);
  m = s.match(/^(-?\d{1,3},\d+)\s*[;,\s]\s*(-?\d{1,3},\d+)$/);
  return m ? pair(m[1].replace(',', '.'), m[2].replace(',', '.')) : null;
}

function distance(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ---------------------------------------------------------------- lettura

const kids = (el, tag) => [...el.children].filter(c => c.localName === tag);
const text = (el, tag) => kids(el, tag)[0]?.textContent.trim() ?? '';

function parseXml(src) {
  const doc = new DOMParser().parseFromString(src.replace(/^\uFEFF/, ''), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Il file XML è danneggiato');
  return doc;
}

function readKml(doc) {
  const items = [];
  let ignored = 0;
  for (const pm of doc.getElementsByTagNameNS('*', 'Placemark')) {
    const point = pm.getElementsByTagNameNS('*', 'Point')[0];
    const c = point ? text(point, 'coordinates').split(',').map(s => s.trim()) : [];
    if (c.length < 2 || !c[0] || !c[1]) { ignored++; continue; }
    const field = n => { const d = [...pm.getElementsByTagNameNS('*', 'Data')].find(x => x.getAttribute('name') === n); return d ? text(d, 'value') : ''; };
    items.push({
      name: text(pm, 'name'), desc: text(pm, 'description'), coll: field('raccolta'), tags: field('tags'),
      created: parseStamp(pm.getElementsByTagNameNS('*', 'when')[0]?.textContent) || parseStamp(field('creazione')),
      modified: parseStamp(field('modifica')), id: field('id'),
      lat: Number(c[1]), lon: Number(c[0]), ele: c[2] || null,
    });
  }
  return { items, ignored };
}

function readGpx(doc) {
  const items = [];
  for (const tag of ['wpt', 'rtept']) {
    for (const w of doc.getElementsByTagNameNS('*', tag)) {
      items.push({
        name: text(w, 'name'), desc: text(w, 'desc') || text(w, 'cmt'), tags: text(w, 'type'),
        coll: w.getElementsByTagNameNS('*', 'raccolta')[0]?.textContent ?? '',
        modified: parseStamp(w.getElementsByTagNameNS('*', 'modifica')[0]?.textContent),
        id: [...w.getElementsByTagNameNS('urn:poi-pocket:1', 'id')][0]?.textContent,
        lat: Number(w.getAttribute('lat')), lon: Number(w.getAttribute('lon')),
        ele: text(w, 'ele') || null, created: Date.parse(text(w, 'time')) || 0,
      });
    }
  }
  return { items, ignored: doc.getElementsByTagNameNS('*', 'trk').length };
}

function parseCsvRows(src, sep = ';') {
  const rows = [];
  let row = [], cell = '', quoted = false;
  src = src.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}

const COLS = ['Nome', 'Nota', 'Raccolta', 'Tag', 'Data creazione', 'Data ultima modifica', 'ID sequenziale', 'ID unico', 'Latitudine', 'Longitudine', 'Quota'];
const head = s => String(s ?? '').trim().toLowerCase();

/** CSV con intestazione: le colonne si riconoscono dal nome; quelle sconosciute sono i campi liberi, nell'ordine. */
function readTable(src) {
  const first = src.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0];
  const sep = [';', '\t', ','].find(s => parseCsvRows(first, s)[0]?.length > 2);
  const rows = sep ? parseCsvRows(src, sep) : [], h = (rows[0] ?? []).map(head);
  if (!['nome', 'latitudine', 'longitudine'].every(n => h.includes(n))) return null;
  const at = Object.fromEntries(COLS.map(c => [c, h.indexOf(head(c))]));
  if (at['ID unico'] < 0) at['ID unico'] = h.indexOf('id'); // CSV della 1.6.0
  const free = h.map((n, i) => i).filter(i => !COLS.some(c => at[c] === i)).slice(0, FREE);
  // Colonne vuote aggiunte in coda dal foglio di calcolo: non sono campi.
  while (free.length && !h[free[free.length - 1]] && rows.every(r => !r[free[free.length - 1]]?.trim())) free.pop();
  const items = [], bad = [];
  const num = s => (s?.trim() ? Number(s.trim().replace(',', '.')) : NaN);
  rows.slice(1).forEach((r, i) => {
    const g = c => r[at[c]] ?? '', lat = num(g('Latitudine')), lon = num(g('Longitudine')), n = num(g('ID sequenziale'));
    if (!validLat(lat) || !validLon(lon)) return bad.push(i + 2);
    items.push({
      id: g('ID unico').trim(), name: g('Nome'), desc: g('Nota').replace(/\r\n/g, '\n'), coll: g('Raccolta'), tags: g('Tag'),
      created: parseStamp(g('Data creazione')), modified: parseStamp(g('Data ultima modifica')),
      seq: Number.isInteger(n) && n > 0 ? n : null, seqAt: 1, lat, lon, ele: Number.isFinite(num(g('Quota'))) ? num(g('Quota')) : null,
      txt: free.map(j => r[j] ?? ''),
    });
  });
  return { kind: 'tabella', items, ignored: 0, bad, labels: free.length ? free.map(j => rows[0][j].trim()) : null, has: new Set(COLS.filter(c => at[c] >= 0)), free: free.length };
}

/** Vero se è cambiato qualcosa oltre a tag e raccolta, che servono a organizzare e non toccano la data di ultima modifica. */
function contentChanged(a, b) {
  const key = p => JSON.stringify([p.name, p.desc.replace(/\r\n/g, '\n').trim(), p.created, p.lat, p.lon, p.ele, p.txt]);
  const x = normalize(a), y = normalize(b);
  return !x || !y || x.deleted || y.deleted || key(x) !== key(y);
}

/** Il POI come riga del CSV: serve anche per capire se due versioni sono uguali. */
const toRow = p => [p.name, p.desc, p.coll, p.tags.join(', '), p.created ? formatStamp(p.created) : '', p.modified ? formatStamp(p.modified) : '',
  p.seq ? String(p.seq) : '', p.id, p.lat.toFixed(5), p.lon.toFixed(5), p.ele == null ? '' : p.ele.toFixed(1), ...Array.from({ length: FREE }, (x, i) => p.txt[i] ?? '')];

/**
 * Importa il CSV con intestazione abbinando i POI per ID unico.
 * replace: i POI che non sono nel file vengono eliminati e la numerazione riparte da quella del file.
 */
function planTable(existing, file, { replace = false, now = Date.now(), newId } = {}) {
  const old = new Map(existing.filter(p => !p.meta).map(p => [p.id, p])), seen = new Set(), changed = [];
  const out = { added: 0, updated: 0, same: 0, removed: 0, invalid: 0 };
  const FIELDS = [['name', 0], ['desc', 1], ['coll', 2], ['tags', 3], ['created', 4], ['lat', 8], ['lon', 9], ['ele', 10]];
  file.items.forEach((it, i) => {
    const id = it.id && !seen.has(it.id) && it.id !== LABELS_ID ? it.id : newId();
    seen.add(id);
    const o = old.get(id), was = o && !o.deleted ? o : null;
    let p = normalize({ ...it, id, updated: Math.max(now + i, (o?.updated ?? 0) + 1) });
    if (!p) { out.invalid++; return; }
    if (!was) { out.added++; changed.push(p); return; }
    // Le colonne assenti dal file non cancellano nulla; i valori uguali a 5 decimali o al minuto restano quelli precisi.
    const a = toRow(was), b = toRow(p), q = { ...was };
    for (const [k, c] of FIELDS) if (file.has.has(COLS[c]) && a[c] !== b[c]) q[k] = p[k];
    q.txt = Array.from({ length: FREE }, (x, j) => (j < file.free ? p.txt[j] : was.txt[j]) ?? '');
    if (p.seq) { q.seq = p.seq; q.seqAt = p.seqAt; }
    const edited = contentChanged(was, q);
    if (file.has.has(COLS[5]) && b[5] && a[5] !== b[5]) q.modified = p.modified; else if (edited) q.modified = now;
    p = normalize({ ...q, updated: p.updated });
    if (toRow(p).every((v, c) => v === a[c])) { out.same++; return; }
    out.updated++;
    changed.push(p);
  });
  if (replace) for (const o of old.values()) {
    if (seen.has(o.id)) continue;
    if (!o.deleted) out.removed++;
    if (!o.deleted || o.seq) changed.push(normalize({ id: o.id, deleted: true, seq: 0, updated: Math.max(now, o.updated + 1) }));
  }
  return { changed, ...out };
}

const CSV_HEAD = ['Nome', 'Nota', 'Raccolta', 'Tag', 'Data creazione', 'Data ultima modifica', 'ID', 'Latitudine', 'Longitudine', 'Quota'];

/**
 * Con la riga di intestazione le colonne si riconoscono dal nome, in qualsiasi ordine.
 * Senza, vale il tracciato del vecchio POI Pocket: nome;nota;tag;lat;lon;quota;(vuota);creazione;raccolta
 */
function readCsv(src) {
  const items = [], rows = parseCsvRows(src);
  let ignored = 0;
  const head = rows[0]?.map(x => x.trim().toLowerCase()) ?? [];
  const named = ['nome', 'latitudine', 'longitudine'].every(h => head.includes(h));
  const [name, desc, coll, tags, created, modified, id, la, lo, el] = named ? CSV_HEAD.map(h => head.indexOf(h.toLowerCase())) : [0, 1, 8, 2, 7, -1, -1, 3, 4, 5];
  for (const r of named ? rows.slice(1) : rows) {
    const num = s => (s?.trim() ? Number(s.replace(',', '.')) : NaN);
    const lat = num(r[la]), lon = num(r[lo]), ele = num(r[el]);
    if (!validLat(lat) || !validLon(lon)) { ignored++; continue; }
    items.push({ name: r[name], desc: r[desc], tags: r[tags], lat, lon, ele: Number.isFinite(ele) ? ele : null,
      coll: r[coll] ?? '', created: parseStamp(r[created]), modified: parseStamp(r[modified]), id: r[id] });
  }
  return { items, ignored };
}

/** Riconosce il formato dal contenuto. Restituisce {kind, items, ignored} oppure {kind:'json', pois}. */
function readFile(name, src) {
  if (src.startsWith('PK')) throw new Error('I file KMZ sono compressi: estrai prima il KML che contengono');
  const s = src.replace(/^\uFEFF/, '').trimStart();
  if (s.startsWith('{')) return { kind: 'json', pois: deserialize(s) };
  if (s.startsWith('<')) {
    const doc = parseXml(s), root = doc.documentElement.localName;
    if (root === 'kml') return { kind: 'KML', ...readKml(doc) };
    if (root === 'gpx') return { kind: 'GPX', ...readGpx(doc) };
    throw new Error('XML non riconosciuto: servono file KML o GPX');
  }
  const table = readTable(s);
  if (table) return table;
  if (/\.(csv|txt)$/i.test(name)) return { kind: 'CSV', ...readCsv(s) };
  throw new Error('Formato non riconosciuto: usa KML, GPX, CSV o JSON');
}

const placeKey = p => `${String(p.name).trim().toLowerCase()}|${Number(p.lat).toFixed(6)}|${Number(p.lon).toFixed(6)}`;

// Id calcolato dal contenuto: importando lo stesso file su due dispositivi non nascono doppioni.
function stableId(key) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of key) {
    const c = ch.codePointAt(0);
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 'i' + (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/**
 * Prepara un'importazione senza applicarla.
 * Un POI con lo stesso nome e posizione non si duplica: riceve i tag mancanti e la descrizione, se era vuota.
 */
function planImport(existing, items, now = Date.now(), extraTags = [], extraColl = '') {
  existing = existing.filter(p => !p.meta);
  const byId = new Map(existing.map(p => [p.id, p]));
  const byKey = new Map(existing.filter(p => !p.deleted).map(p => [placeKey(p), p]));
  const changed = new Map();
  let added = 0, invalid = 0;
  const enriched = new Set(), addedIds = new Set(), seen = new Set();
  let same = 0;
  for (const it of items) {
    const base = normalize({ ...it, id: 'x', updated: now, created: it.created || 0, tags: [...parseTags(it.tags), ...extraTags], coll: it.coll?.trim() || extraColl });
    if (!base) { invalid++; continue; }
    const key = placeKey(base), given = /^[\w.-]{1,80}$/.test(it.id?.trim() ?? '') ? it.id.trim() : '';
    // Con l'ID si riconosce anche un POI rinominato o spostato. Se però due righe dello stesso file
    // hanno lo stesso ID (riga copiata in un foglio di calcolo), la seconda è un POI nuovo.
    const sameId = given && !seen.has(given) ? byId.get(given) : null;
    const old = byKey.get(key) ?? (sameId && !sameId.deleted ? sameId : null);
    if (old) {
      seen.add(old.id);
      const tags = parseTags([...old.tags, ...base.tags]);
      const desc = old.desc || base.desc;
      const ele = old.ele ?? base.ele;
      const created = old.created || base.created;
      const coll = old.coll || base.coll;
      const modified = Math.max(old.modified || 0, base.modified);
      same++;
      if (tags.length !== old.tags.length || desc !== old.desc || ele !== old.ele || created !== old.created || coll !== old.coll || modified !== (old.modified || 0)) {
        const p = { ...old, tags, desc, coll, ele, created, modified, updated: Math.max(now, old.updated + 1) };
        byKey.set(placeKey(p), p); byId.set(p.id, p); changed.set(p.id, p);
        if (!addedIds.has(p.id)) enriched.add(p.id);
      }
      continue;
    }
    let id = given && !seen.has(given) ? given : stableId(key);
    const prev = byId.get(id);
    // L'id esiste ma il POI è stato poi rinominato o spostato: quello nuovo è un altro POI.
    if (prev && !prev.deleted) id = `${id}-${now.toString(36)}${added}`;
    // Un millisecondo in più a testa: gli ID sequenziali seguiranno l'ordine del file.
    const p = { ...base, id, updated: Math.max(now + added, (prev?.updated ?? 0) + 1) };
    byKey.set(key, p); byId.set(id, p); changed.set(id, p); addedIds.add(id); seen.add(id);
    added++;
  }
  return { changed: [...changed.values()], added, enriched: enriched.size, same, invalid };
}

// ---------------------------------------------------------------- scrittura

const esc = s => String(s)
  .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Stessa struttura dell'export originale, quindi rileggibile da chi usava quei file. */
function toKml(list) {
  const body = list.map((p, i) => `    <Placemark>
      <name>${esc(p.name)}</name>
      <description>${esc(p.desc)}</description>${p.created ? `
      <TimeStamp><when>${new Date(p.created).toISOString()}</when></TimeStamp>` : ''}
      <ExtendedData>
        ${p.coll ? `<Data name="raccolta"><value>${esc(p.coll)}</value></Data>
        ` : ''}<Data id="tags${i + 1}" name="tags">
          <value>${esc(p.tags.join(', '))}</value>
        </Data>${p.created ? `
        <Data name="creazione"><value>${new Date(p.created).toISOString()}</value></Data>` : ''}${p.modified ? `
        <Data name="modifica"><value>${new Date(p.modified).toISOString()}</value></Data>` : ''}
        <Data name="id"><value>${esc(p.id)}</value></Data>
      </ExtendedData>
      <Point>
        <coordinates>${p.lon},${p.lat}${p.ele == null ? '' : ',' + p.ele}</coordinates>
      </Point>
    </Placemark>`).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
${body}
  </Document>
</kml>
`;
}

function toGpx(list, { route = '' } = {}) {
  const pt = (p, tag, pad) => [
    `${pad}<${tag} lat="${p.lat}" lon="${p.lon}">`,
    p.ele == null ? '' : `${pad}  <ele>${p.ele}</ele>`,
    p.created ? `${pad}  <time>${new Date(p.created).toISOString()}</time>` : '',
    `${pad}  <name>${esc(p.name)}</name>`,
    p.desc ? `${pad}  <desc>${esc(p.desc)}</desc>` : '',
    p.tags.length ? `${pad}  <type>${esc(p.tags.join(', '))}</type>` : '',
    `${pad}  <extensions>${p.coll ? `<pp:raccolta>${esc(p.coll)}</pp:raccolta>` : ''}${p.modified ? `<pp:modifica>${new Date(p.modified).toISOString()}</pp:modifica>` : ''}<pp:id>${esc(p.id)}</pp:id></extensions>`,
    `${pad}</${tag}>`,
  ].filter(Boolean).join('\n');
  const body = route
    ? `  <rte>\n    <name>${esc(route)}</name>\n${list.map(p => pt(p, 'rtept', '    ')).join('\n')}\n  </rte>`
    : list.map(p => pt(p, 'wpt', '  ')).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="POI Pocket" xmlns="http://www.topografix.com/GPX/1/1" xmlns:pp="urn:poi-pocket:1">
${body}
</gpx>
`;
}

/** 32 colonne: gli 11 dati e i 21 campi liberi con i loro nomi. */
function toCsv(list, labels = []) {
  const q = v => `"${String(v).replace(/"/g, '""')}"`, plain = new Set([6, 8, 9, 10]);
  const names = Array.from({ length: FREE }, (x, i) => labels[i] || defaultLabel(i));
  return '\uFEFF' + [[...COLS, ...names].map(q), ...list.map(p => toRow(p).map((v, c) => (plain.has(c) || !v ? v : q(v))))].map(r => r.join(';')).join('\r\n') + '\r\n';
}

return { contentChanged, FREE, LABELS_ID, COLS, defaultLabel, assignSeq, planTable, toRow, formatStamp, findStamp, parseStamp, FORMAT, VERSION, parseTags, normalize, newer, merge, serialize, deserialize, parseCoords, distance, parseCsvRows, readFile, planImport, toKml, toGpx, toCsv };
})();

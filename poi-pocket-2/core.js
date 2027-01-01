'use strict';
const core = (() => {
// Funzioni pure: modello dati, fusione, coordinate, import/export.
// Nessun accesso a rete, archivio o pagina (serve solo DOMParser per leggere l'XML).

const FORMAT = 'poipocket';
// 2: aggiunta la raccolta. Una versione vecchia dell'app rifiuta il file invece di perdere quel campo.
const VERSION = 2;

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
  if (p.deleted) return { id: p.id, deleted: true, updated };
  const lat = Number(p.lat), lon = Number(p.lon);
  if (p.lat == null || p.lon == null || !validLat(lat) || !validLon(lon)) return null;
  const ele = p.ele == null || p.ele === '' ? null : Number(p.ele);
  return {
    id: p.id,
    name: String(p.name ?? '').trim() || 'Senza nome',
    desc: String(p.desc ?? ''),
    coll: String(p.coll ?? '').replace(/\s+/g, ' ').trim(),
    tags: parseTags(p.tags),
    lat: round(lat), lon: round(lon),
    ele: Number.isFinite(ele) ? round(ele, 2) : null,
    created: Number(p.created) || 0,
    updated,
  };
}

/** Vince la modifica più recente; a parità di ora la scelta è la stessa su ogni dispositivo. */
function newer(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.updated !== b.updated) return a.updated > b.updated ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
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
    const data = [...pm.getElementsByTagNameNS('*', 'Data')].find(d => d.getAttribute('name') === 'tags');
    items.push({
      name: text(pm, 'name'), desc: text(pm, 'description'),
      tags: data ? text(data, 'value') : '',
      coll: text([...pm.getElementsByTagNameNS('*', 'Data')].find(d => d.getAttribute('name') === 'raccolta') ?? pm, 'value'),
      lon: Number(c[0]), lat: Number(c[1]), ele: c[2] || null,
      created: Date.parse(pm.getElementsByTagNameNS('*', 'when')[0]?.textContent.trim() ?? '') || 0,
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

/** Tracciato del CSV originale: nome;descrizione;tag;lat;lon;quota;; L'ultima colonna, in origine vuota, contiene la data di creazione; dopo c'è la raccolta. */
function readCsv(src) {
  const items = [];
  let ignored = 0;
  for (const r of parseCsvRows(src)) {
    const num = s => (s?.trim() ? Number(s.replace(',', '.')) : NaN);
    const lat = num(r[3]), lon = num(r[4]);
    if (!validLat(lat) || !validLon(lon)) { ignored++; continue; }
    items.push({ name: r[0], desc: r[1], tags: r[2], lat, lon, ele: Number.isFinite(num(r[5])) ? num(r[5]) : null, created: Date.parse(r[7] ?? '') || 0, coll: r[8] ?? '' });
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
  const byId = new Map(existing.map(p => [p.id, p]));
  const byKey = new Map(existing.filter(p => !p.deleted).map(p => [placeKey(p), p]));
  const changed = new Map();
  let added = 0, invalid = 0;
  const enriched = new Set(), addedIds = new Set();
  let same = 0;
  for (const it of items) {
    const base = normalize({ ...it, id: 'x', updated: now, created: it.created || 0, tags: [...parseTags(it.tags), ...extraTags], coll: it.coll?.trim() || extraColl });
    if (!base) { invalid++; continue; }
    const key = placeKey(base), old = byKey.get(key);
    if (old) {
      const tags = parseTags([...old.tags, ...base.tags]);
      const desc = old.desc || base.desc;
      const ele = old.ele ?? base.ele;
      const created = old.created || base.created;
      const coll = old.coll || base.coll;
      same++;
      if (tags.length !== old.tags.length || desc !== old.desc || ele !== old.ele || created !== old.created || coll !== old.coll) {
        const p = { ...old, tags, desc, coll, ele, created, updated: Math.max(now, old.updated + 1) };
        byKey.set(key, p); byId.set(p.id, p); changed.set(p.id, p);
        if (!addedIds.has(p.id)) enriched.add(p.id);
      }
      continue;
    }
    let id = stableId(key);
    const prev = byId.get(id);
    // L'id esiste ma il POI è stato poi rinominato o spostato: quello nuovo è un altro POI.
    if (prev && !prev.deleted) id = `${id}-${now.toString(36)}${added}`;
    const p = { ...base, id, updated: Math.max(now, (prev?.updated ?? 0) + 1) };
    byKey.set(key, p); byId.set(id, p); changed.set(id, p); addedIds.add(id);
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
        <Data id="tags${i + 1}" name="tags">
          <value>${esc(p.tags.join(', '))}</value>
        </Data>${p.coll ? `
        <Data name="raccolta">
          <value>${esc(p.coll)}</value>
        </Data>` : ''}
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
    p.coll ? `${pad}  <extensions><pp:raccolta>${esc(p.coll)}</pp:raccolta></extensions>` : '',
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

function toCsv(list) {
  const q = s => `"${String(s).replace(/"/g, '""')}"`;
  return '\uFEFF' + list.map(p =>
    [q(p.name), q(p.desc), q(p.tags.join(', ')), p.lat, p.lon, p.ele ?? '', '""', p.created ? new Date(p.created).toISOString() : '', q(p.coll)].join(';')).join('\r\n') + '\r\n';
}

return { FORMAT, VERSION, parseTags, normalize, newer, merge, serialize, deserialize, parseCoords, distance, parseCsvRows, readFile, planImport, toKml, toGpx, toCsv };
})();

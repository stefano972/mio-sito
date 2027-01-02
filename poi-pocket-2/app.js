'use strict';
(async () => {

const { loadAll, putAll, prefs } = store;
const $ = id => document.getElementById(id);
/** Crea un elemento; i testi entrano sempre come testo, mai come HTML. */
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.filter(k => k != null));
  return e;
}
const plural = n => `${n} POI`;
const NO_TAG = '\u0000none';

const all = new Map();           // id -> record, compresi quelli eliminati
let shown = [];                  // POI che passano i filtri, nell'ordine dell'elenco
let selected = null;             // id aperto
let draft = null;                // {id|null, marker} mentre si modifica
let me = null;                   // ultima posizione nota
let changes = 0;                 // contatore delle modifiche locali
const filter = { q: '', tags: new Set(prefs.get('tags', [])), any: prefs.get('any', false), sort: prefs.get('sort', 'name'), coll: prefs.get('coll', null) };  // coll: null = tutte, '' = senza raccolta
const live = () => [...all.values()].filter(p => !p.deleted && !p.meta);
const label = i => all.get(core.LABELS_ID)?.labels[i] || core.defaultLabel(i);

// ---------------------------------------------------------------- mappa

const map = L.map('map', { zoomControl: false }).setView([44.73, 11.29], 8);
L.control.zoom({ position: 'topleft', zoomInTitle: 'Avvicina', zoomOutTitle: 'Allontana' }).addTo(map);
const osmCredit = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const layers = {
  Stradale: L.tileLayer('https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', { maxZoom: 19, attribution: `${osmCredit}, stile <a href="https://www.hotosm.org/">HOT</a>, server <a href="https://www.openstreetmap.fr/">OSM France</a>` }),
  Topografica: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 19, maxNativeZoom: 17, attribution: `${osmCredit}, SRTM | <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)` }),
};
// OpenStreetMap.org e OpenHikingMap rifiutano le richieste senza Referer, che da un file aperto dal disco non parte mai.
if (location.protocol !== 'file:') {
  layers['OpenStreetMap.org'] = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin', attribution: osmCredit });
  layers.OpenHikingMap = L.tileLayer('https://tile.openmaps.fr/openhikingmap/{z}/{x}/{y}.png', { maxZoom: 19, maxNativeZoom: 18, referrerPolicy: 'strict-origin-when-cross-origin', attribution: '<a href="https://wiki.openstreetmap.org/wiki/OpenHikingMap">© OpenHikingMap</a> <a href="https://openmaps.fr/donate">❤️ Donation</a> <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>' });
}
let tileWarned = false;
for (const l of Object.values(layers)) l.on('tileerror', () => {
  if (tileWarned || !navigator.onLine) return;
  tileWarned = true;
  toast('Lo sfondo della mappa non si carica: prova un\u2019altra mappa dal pulsante dei livelli');
});
(layers[prefs.get('layer')] ?? layers.Stradale).addTo(map);
L.control.layers(layers, null, { position: 'topleft' }).addTo(map);
map.on('baselayerchange', e => prefs.set('layer', e.name));
map.on('moveend', () => prefs.set('view', [map.getCenter().lat, map.getCenter().lng, map.getZoom()]));

const COLORS = ['#c2371f', '#1f6fb5', '#2e7d32', '#8e24aa', '#c77700', '#00838f', '#ad1457', '#4e5bb8', '#6d6a00', '#37474f'];
const color = p => {
  const key = p.coll || p.tags[0];
  if (!key) return '#7a6a60';
  let h = 7;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
};
const pin = (c, sel) => L.divIcon({
  className: 'pin' + (sel ? ' sel' : ''), iconSize: [26, 34], iconAnchor: [13, 34],
  html: `<svg width="26" height="34" viewBox="0 0 26 34"><path d="M13 1C6 1 1 6 1 13c0 8 12 20 12 20s12-12 12-20C25 6 20 1 13 1z" fill="${c}" stroke="#fff" stroke-width="2"/><circle cx="13" cy="13" r="4.5" fill="#fff"/></svg>`,
});
const cluster = L.markerClusterGroup({
  maxClusterRadius: 46, showCoverageOnHover: false, chunkedLoading: true,
  iconCreateFunction: c => { const n = c.getChildCount(), s = n < 10 ? 34 : n < 100 ? 42 : 50; return L.divIcon({ className: 'group', html: String(n), iconSize: [s, s] }); },
}).addTo(map);
const markers = new Map();
let meMarker = null, selMarker = null;

function drawMarkers() {
  cluster.clearLayers();
  markers.clear();
  selMarker?.remove();
  selMarker = null;
  for (const p of shown) {
    if (draft?.id === p.id) continue;
    const m = L.marker([p.lat, p.lon], { icon: pin(color(p), p.id === selected), title: p.name, alt: p.name, zIndexOffset: p.id === selected ? 1000 : 0 });
    m.on('click', () => { if (!draft) openPoi(p.id); });
    // Il POI aperto resta fuori dai gruppi, così si vede sempre.
    if (p.id === selected) selMarker = m.addTo(map); else markers.set(p.id, m);
  }
  cluster.addLayers([...markers.values()]);
}
const isPhone = () => matchMedia('(max-width: 820px)').matches;
function setView(v) {
  document.body.dataset.view = v;
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === v));
  map.invalidateSize();
}
function fit() {
  if (shown.length) map.fitBounds(L.latLngBounds(shown.map(p => [p.lat, p.lon])), { padding: [40, 40], maxZoom: 15 });
}
/** Centra un punto nella parte di mappa non coperta dal pannello. */
function centerOn(lat, lon) {
  const z = Math.max(map.getZoom(), 14), pt = map.project([lat, lon], z), s = $('sheet');
  if (!s.hidden) { if (isPhone()) pt.y += s.offsetHeight / 2; else pt.x += s.offsetWidth / 2; }
  map.setView(map.unproject(pt, z), z);
}
function locate() {
  return new Promise((ok, ko) => {
    if (!navigator.geolocation) return ko(new Error('Posizione non disponibile su questo dispositivo'));
    navigator.geolocation.getCurrentPosition(g => {
      me = { lat: g.coords.latitude, lon: g.coords.longitude, ele: g.coords.altitude, acc: g.coords.accuracy };
      meMarker ??= L.marker([0, 0], { icon: L.divIcon({ className: 'me', iconSize: [18, 18] }), interactive: false, zIndexOffset: -500 });
      meMarker.setLatLng([me.lat, me.lon]).addTo(map);
      ok(me);
    }, e => ko(new Error(e.code === 1 ? 'Permesso di posizione negato' : 'Posizione non trovata')), { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
  });
}

// ---------------------------------------------------------------- filtri ed elenco

const fmtDist = m => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toLocaleString('it', { maximumFractionDigits: m < 1e5 ? 1 : 0 })} km`);
/** Data e ora locali nel formato del campo datetime-local. */
const toField = ms => { if (!ms) return ''; const d = new Date(ms); return new Date(ms - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const tagLabel = t => (t === NO_TAG ? 'senza tag' : t);

function passes(p, words) {
  if (filter.coll !== null && p.coll !== filter.coll) return false;
  if (filter.tags.size) {
    const has = t => (t === NO_TAG ? !p.tags.length : p.tags.includes(t));
    if (filter.any ? ![...filter.tags].some(has) : ![...filter.tags].every(has)) return false;
  }
  if (!words.length) return true;
  const ids = words.filter(w => /^#\d+$/.test(w));
  if (ids.length && !ids.includes('#' + p.seq)) return false;
  words = words.filter(w => !ids.includes(w));
  const hay = `${p.name}\n${p.desc}\n${p.coll}\n${p.tags.join('\n')}\n${p.txt.join('\n')}`.toLowerCase();
  return words.every(w => hay.includes(w));
}

function render() {
  const words = filter.q.toLowerCase().split(/\s+/).filter(Boolean), pois = live();
  const counts = new Map();
  const colls = new Map();
  for (const p of pois) colls.set(p.coll, (colls.get(p.coll) ?? 0) + 1);
  if (filter.coll !== null && !colls.has(filter.coll)) filter.coll = null;
  const names = [...colls.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b, 'it', { numeric: true }));
  $('coll').replaceChildren(el('option', { value: 'all' }, names.length ? 'Tutte le raccolte' : 'Nessuna raccolta, per ora'),
    ...names.map(n => el('option', { value: 'c:' + n }, `${n} (${colls.get(n)})`)),
    ...(names.length && colls.has('') ? [el('option', { value: 'none' }, `Senza raccolta (${colls.get('')})`)] : []));
  $('coll').value = filter.coll === null ? 'all' : filter.coll === '' ? 'none' : 'c:' + filter.coll;
  for (const p of pois) if (filter.coll === null || p.coll === filter.coll) for (const t of p.tags.length ? p.tags : [NO_TAG]) counts.set(t, (counts.get(t) ?? 0) + 1);
  for (const t of filter.tags) if (!counts.has(t)) filter.tags.delete(t);

  shown = pois.filter(p => passes(p, words));
  const byName = (a, b) => a.name.localeCompare(b.name, 'it', { numeric: true });
  const near = filter.sort === 'near' && me;
  if (near) shown = shown.map(p => [core.distance(me, p), p]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  else if (filter.sort === 'seq') shown.sort((a, b) => (a.seq || Infinity) - (b.seq || Infinity) || byName(a, b));
  else if (filter.sort === 'created') shown.sort((a, b) => b.created - a.created || byName(a, b));
  else shown.sort(filter.sort === 'recent' ? (a, b) => b.modified - a.modified || byName(a, b) : byName);

  const chip = (t, n) => el('button', { type: 'button', className: 'chip', 'aria-pressed': filter.tags.has(t), onclick: () => toggleTag(t) },
    tagLabel(t), n == null ? ' ×' : el('b', {}, ` ${n}`));
  $('active').replaceChildren(...[...filter.tags].map(t => chip(t)));
  $('tagList').replaceChildren(...[...counts].sort((a, b) => (a[0] === NO_TAG) - (b[0] === NO_TAG) || a[0].localeCompare(b[0])).map(([t, n]) => chip(t, n)));
  $('count').textContent = shown.length === pois.length ? plural(pois.length) : `${shown.length} di ${plural(pois.length)}`;
  $('menuCount').textContent = shown.length === pois.length ? `Tutti i ${plural(pois.length)}` : `I ${plural(shown.length)} filtrati`;

  $('list').replaceChildren(...(shown.length ? shown.map(p => el('li', {},
    el('button', { type: 'button', 'data-id': p.id, 'aria-current': p.id === selected, onclick: () => { if (closeDraft()) openPoi(p.id, true); } },
      el('i', { style: `background:${color(p)}` }), el('strong', {}, p.name),
      el('small', {}, [me ? fmtDist(core.distance(me, p)) : '', p.seq ? `ID ${p.seq}` : ''].filter(Boolean).join(' · ')),
      p.coll || p.tags.length ? el('small', { className: 't' }, [p.coll, p.tags.join(', ')].filter(Boolean).join(' · ')) : null)))
    : [el('li', { className: 'none' }, pois.length ? 'Nessun POI corrisponde ai filtri.' : 'Nessun POI, per ora. Importa il tuo ultimo export KML oppure tieni premuto sulla mappa per crearne uno.',
      pois.length ? el('button', { type: 'button', className: 'primary', onclick: clearFilters }, 'Togli i filtri')
        : el('button', { type: 'button', className: 'primary', onclick: () => $('file').click() }, 'Importa un file'))]));
  drawMarkers();
}
function clearFilters() { filter.q = $('q').value = ''; filter.tags.clear(); filter.coll = null; prefs.set('tags', []); prefs.set('coll', null); render(); }
function toggleTag(t) {
  if (!filter.tags.delete(t)) filter.tags.add(t);
  prefs.set('tags', [...filter.tags]);
  render();
  if (filter.tags.size) fit();
}

// ---------------------------------------------------------------- modifiche

const channel = 'BroadcastChannel' in self ? new BroadcastChannel('poipocket') : null;
channel?.addEventListener('message', async () => { for (const p of (await loadAll()).map(core.normalize)) if (p) all.set(p.id, core.newer(all.get(p.id), p)); render(); });

/** Unico punto da cui passano le modifiche locali. */
async function commit(list, message, undoable = true) {
  if (!list.length) return;
  const before = list.map(p => all.get(p.id) ?? { id: p.id, deleted: true, seq: 0 });
  // Con Drive collegato i numeri si assegnano alla sincronizzazione, quando si conoscono anche quelli degli altri dispositivi.
  if (!prefs.get('linked')) {
    const next = new Map(all);
    for (const p of list) next.set(p.id, p);
    const num = new Map(core.assignSeq([...next.values()]).map(p => [p.id, p]));
    list = [...list.map(p => num.get(p.id) ?? p), ...[...num.values()].filter(p => !list.some(x => x.id === p.id))];
  }
  await putAll(list);           // se fallisce, la memoria resta com'era
  for (const p of list) all.set(p.id, p);
  changes++;
  prefs.set('dirty', true);
  channel?.postMessage(1);
  render();
  if (message) toast(message, undoable && (() => {
    const now = Date.now();
    return guard(() => commit(before.map(p => core.normalize({ ...p, updated: Math.max(now, (all.get(p.id)?.updated ?? 0) + 1) })), 'Annullato', false).then(closeSheet));
  }));
  scheduleSync();
}
const touch = (p, patch) => core.normalize({ ...p, ...patch, modified: core.contentChanged(p, { ...p, ...patch }) ? Date.now() : p.modified, updated: Math.max(Date.now(), p.updated + 1) });

let toastTimer;
function toast(msg, undo) {
  const t = $('toast');
  t.firstElementChild.textContent = msg;
  t.lastElementChild.hidden = !undo;
  t.lastElementChild.onclick = () => { t.hidden = true; undo(); };
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 9000 : 5000);
}
async function guard(fn) { try { return await fn(); } catch (e) { console.error(e); toast(e.message || 'Operazione non riuscita'); } }

// ---------------------------------------------------------------- pannello

function closeSheet() {
  draft?.marker.remove();
  draft = null;
  selected = null;
  $('sheet').hidden = true;
  drawMarkers();
  $('list').querySelector('[aria-current=true]')?.setAttribute('aria-current', false);
}
/** Falso se c'è una modifica in corso con dati non salvati. */
function closeDraft() {
  if (draft?.dirty) { toast('Prima salva o annulla la modifica in corso'); return false; }
  if (draft) closeSheet();
  return true;
}

function linkify(s) {
  return s.split(/(https?:\/\/[^\s<>"]+)/).map((x, i) => (i % 2 ? el('a', { href: x, target: '_blank', rel: 'noopener noreferrer' }, x) : x));
}

function openPoi(id, center = false) {
  const p = all.get(id);
  if (!p || p.deleted) return closeSheet();
  selected = id;
  const pos = `${p.lat},${p.lon}`;
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${pos}`;
  const android = /Android/i.test(navigator.userAgent);
  const nav = android ? `geo:${pos}?q=${pos}(${encodeURIComponent(p.name).replace(/[()]/g, c => (c === '(' ? '%28' : '%29'))})` : `https://www.google.com/maps/dir/?api=1&destination=${pos}`;
  const copy = async () => { await navigator.clipboard.writeText(`${p.lat}, ${p.lon}`); toast('Coordinate copiate'); };
  const share = async () => {
    const data = { title: p.name, text: `${p.name}\n${p.lat}, ${p.lon}`, url: mapsUrl };
    if (!navigator.share) { await navigator.clipboard.writeText(`${data.text}\n${mapsUrl}`); return toast('Testo e link copiati'); }
    try { await navigator.share(data); } catch (e) { if (e.name !== 'AbortError') throw e; }
  };
  $('sheet').replaceChildren(...[
    el('h2', {}, p.name),
    p.desc ? el('p', { className: 'note' }, ...linkify(p.desc)) : null,
    p.coll ? el('p', { className: 'meta' }, `Raccolta: ${p.coll}`) : null,
    p.tags.length ? el('div', { className: 'chips' }, ...p.tags.map(t => el('button', { type: 'button', className: 'chip', 'aria-pressed': filter.tags.has(t), onclick: () => { toggleTag(t); openPoi(id); } }, t))) : null,
    el('p', { className: 'meta' }, p.created ? `Creato il ${core.formatStamp(p.created)}` : 'Data di creazione non disponibile'),
    p.modified ? el('p', { className: 'meta' }, `Modificato il ${core.formatStamp(p.modified)}`) : null,
    el('p', { className: 'meta' }, `ID ${p.seq || 'in arrivo alla prossima sincronizzazione'} · ${p.id}`),
    el('p', { className: 'meta' }, `${p.lat}, ${p.lon}${p.ele == null ? '' : ` · ${Math.round(p.ele)} m s.l.m.`}${me ? ` · a ${fmtDist(core.distance(me, p))}` : ''}`),
    ...p.txt.map((t, i) => (t ? el('p', { className: 'meta txt' + (/^https?:\/\/\S+$/.test(t) ? ' url' : '') }, `${label(i)}: `, ...linkify(t)) : null)),
    el('div', { className: 'acts' },
      el('a', { className: 'btn primary', href: nav, ...(android ? {} : { target: '_blank', rel: 'noopener' }) }, 'Naviga'),
      el('button', { type: 'button', onclick: () => editPoi(p) }, 'Modifica'),
      el('button', { type: 'button', onclick: () => guard(share) }, 'Condividi'),
      el('button', { type: 'button', onclick: () => guard(copy) }, 'Copia coordinate'),
      el('button', { type: 'button', className: 'danger', onclick: () => guard(async () => { closeSheet(); await commit([touch(all.get(id), { deleted: true })], `"${p.name}" eliminato`); }) }, 'Elimina'),
      el('button', { type: 'button', onclick: closeSheet }, 'Chiudi')),
  ].filter(Boolean));
  $('sheet').hidden = false;
  $('sheet').scrollTop = 0;
  if (center) { setView('map'); centerOn(p.lat, p.lon); }
  drawMarkers();
  for (const b of $('list').querySelectorAll('button[data-id]')) b.setAttribute('aria-current', b.dataset.id === id);
}

/** Casella con i nomi delle raccolte già esistenti come suggerimenti. */
function collInput(id, value = '') {
  const inp = el('input', { id, value, autocomplete: 'off', placeholder: 'scegli o scrivi un nome nuovo' });
  inp.setAttribute('list', 'collNames');
  $('collNames').replaceChildren(...[...new Set(live().map(x => x.coll))].filter(Boolean).sort((a, b) => a.localeCompare(b)).map(n => el('option', { value: n })));
  return inp;
}

/** Modulo per creare (p.id assente) o modificare. Toccando la mappa si sposta il punto. */
function editPoi(p) {
  draft?.marker.remove();
  setView('map');
  const isNew = !p.id;
  const marker = L.marker([p.lat, p.lon], { draggable: true, icon: pin('#e08a00', true), zIndexOffset: 2000, title: 'Trascina per spostare' }).addTo(map);
  draft = { id: p.id ?? null, marker, dirty: false };
  if (isNew) selected = null;

  const name = el('input', { id: 'fName', value: p.name ?? '', autocomplete: 'off', required: true });
  const tags = el('input', { id: 'fTags', value: (p.tags ?? []).join(', '), autocomplete: 'off', placeholder: 'separati da virgola', autocapitalize: 'none' });
  const coll = collInput('fColl', isNew ? filter.coll || '' : p.coll);
  const pos = el('input', { id: 'fPos', value: `${p.lat}, ${p.lon}`, autocomplete: 'off' });
  const ele = el('input', { id: 'fEle', value: p.ele ?? '', inputMode: 'decimal', autocomplete: 'off' });
  const when0 = toField(isNew ? Date.now() : p.created);
  const when = el('input', { id: 'fWhen', type: 'datetime-local', value: when0, max: '9999-12-31T23:59' });
  const desc = el('textarea', { id: 'fDesc', rows: 3, value: p.desc ?? '' });
  const free = Array.from({ length: core.FREE }, (x, i) => el('input', { id: `fT${i}`, value: p.txt?.[i] ?? '', autocomplete: 'off', autocapitalize: 'none' }));
  const err = el('p', { className: 'err', role: 'alert' });
  const sug = el('div', { id: 'sug', className: 'chips' });
  const known = [...new Set(live().flatMap(x => x.tags))].sort((a, b) => a.localeCompare(b));

  const suggest = () => {
    const parts = tags.value.split(','), last = parts.pop().trim().toLowerCase(), have = new Set(parts.map(s => s.trim()));
    const hits = last ? known.filter(t => t.toLowerCase().includes(last) && !have.has(t) && t.toLowerCase() !== last).slice(0, 6) : [];
    sug.replaceChildren(...hits.map(t => el('button', { type: 'button', className: 'chip', onclick: () => {
      tags.value = [...parts.map(s => s.trim()), t].join(', ') + ', '; draft.dirty = true; sug.replaceChildren(); tags.focus();
    } }, t)));
  };
  tags.addEventListener('input', suggest);
  const place = (lat, lon) => { marker.setLatLng([lat, lon]); pos.value = `${lat.toFixed(6)}, ${lon.toFixed(6)}`; err.textContent = ''; draft.dirty = true; };
  draft.place = place;
  marker.on('dragend', () => { const l = marker.getLatLng().wrap(); place(l.lat, l.lng); });
  pos.addEventListener('change', () => {
    const c = core.parseCoords(pos.value);
    if (c) { marker.setLatLng([c.lat, c.lon]); pos.value = `${c.lat}, ${c.lon}`; centerOn(c.lat, c.lon); err.textContent = ''; }
    else err.textContent = 'Coordinate non riconosciute. Esempio: 44.73, 11.28888';
  });

  const form = el('form', {
    noValidate: true,
    oninput: () => { draft.dirty = true; },
    onsubmit: e => {
      e.preventDefault();
      const c = core.parseCoords(pos.value), h = ele.value.trim().replace(',', '.');
      if (!name.value.trim()) { err.textContent = 'Scrivi un nome'; return name.focus(); }
      if (!c) { err.textContent = 'Coordinate non riconosciute. Esempio: 44.73, 11.28888'; return pos.focus(); }
      if (h && !Number.isFinite(Number(h))) { err.textContent = 'La quota deve essere un numero'; return ele.focus(); }
      if (when.validity.badInput) { err.textContent = 'Data e ora di creazione incomplete'; return when.focus(); }
      // Se il campo non è stato toccato si conserva l'istante esatto, secondi compresi.
      const created = when.value === when0 ? (isNew ? Date.now() : p.created) : when.value ? new Date(when.value).getTime() : 0;
      const now = Date.now(), old = isNew ? { id: crypto.randomUUID(), created: now, updated: now - 1 } : all.get(p.id);
      const rec = touch(old, { deleted: false, name: name.value, coll: coll.value, tags: core.parseTags(tags.value), desc: desc.value.trim(), ele: h || null, created, txt: free.map(x => x.value), ...c });
      guard(async () => {
        await commit([rec], isNew ? 'POI creato' : 'Modifica salvata');
        closeSheet();
        openPoi(rec.id);
      });
    },
  },
  el('h2', {}, isNew ? 'Nuovo POI' : 'Modifica POI'),
  el('label', { className: 'f' }, 'Nome', name),
  el('label', { className: 'f' }, 'Nota', desc),
  el('label', { className: 'f' }, 'Raccolta', coll),
  el('label', { className: 'f' }, 'Tag', tags), sug,
  el('label', { className: 'f' }, 'Creato il', when),
  el('details', { className: 'free' }, el('summary', {}, `Campi liberi e link (${(p.txt ?? []).filter(Boolean).length} di ${core.FREE})`),
    ...free.map((x, i) => el('label', { className: 'f' }, label(i), x))),
  isNew ? null : el('p', { className: 'hint' }, p.modified ? `Ultima modifica: ${core.formatStamp(p.modified)} (non cambia se tocchi solo nome, tag o raccolta)` : 'Ultima modifica: non disponibile'),
  isNew ? null : el('p', { className: 'hint' }, `ID ${p.seq || 'in arrivo'} · ${p.id}`),
  el('label', { className: 'f' }, 'Posizione', pos),
  el('p', { className: 'hint' }, 'Tocca la mappa, trascina il segnaposto o incolla coordinate o un link di Google Maps.'),
  el('button', { type: 'button', onclick: () => guard(async () => {
    const d = draft, g = await locate();
    if (draft !== d) return;
    place(g.lat, g.lon); centerOn(g.lat, g.lon);
    if (g.ele != null) ele.value = Math.round(g.ele);
    toast(`Precisione: circa ${Math.round(g.acc)} m`);
  }) }, 'Usa la mia posizione'),
  el('label', { className: 'f' }, 'Quota (m)', ele),
  err,
  el('div', { className: 'acts' },
    el('button', { type: 'submit', className: 'primary' }, 'Salva'),
    el('button', { type: 'button', onclick: () => { closeSheet(); if (!isNew) openPoi(p.id); } }, 'Annulla')));
  $('sheet').replaceChildren(form);
  $('sheet').hidden = false;
  $('sheet').scrollTop = 0;
  centerOn(p.lat, p.lon);
  drawMarkers();
  if (!isPhone()) name.focus();
}
const newAt = (lat, lon) => { if (closeDraft()) editPoi({ lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)) }); };
map.on('click', e => { const l = e.latlng.wrap(); if (draft) draft.place(l.lat, l.lng); else closeSheet(); });
map.on('contextmenu', e => { const l = e.latlng.wrap(); if (draft) draft.place(l.lat, l.lng); else newAt(l.lat, l.lng); });

// ---------------------------------------------------------------- finestre

function dialog(title, body, buttons) {
  const d = $('dlg');
  d.replaceChildren(el('form', { method: 'dialog' }, el('h2', {}, title), ...body,
    el('div', { className: 'acts' }, ...buttons.map(([v, t, c]) => el('button', { value: v, className: c ?? '', type: 'submit' }, t)))));
  d.returnValue = '';
  d.showModal();
  return new Promise(ok => d.addEventListener('close', () => ok(d.returnValue), { once: true }));
}

function save(name, type, content) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const stamp = () => core.formatStamp(Date.now());
const setName = () => ([filter.coll === '' ? 'senza raccolta' : filter.coll, ...[...filter.tags].map(tagLabel)].filter(Boolean).join('_').replace(/[^\p{L}\p{N}_-]+/gu, '') || 'tutti').slice(0, 60);

async function importFiles(files) {
  for (const f of files) {
    await guard(async () => {
      const r = core.readFile(f.name, await f.text());
      const now = Date.now();
      if (r.kind === 'json') {
        const list = r.pois.filter(p => core.newer(all.get(p.id), p) !== all.get(p.id));
        if (!list.length) return toast(`${f.name}: niente di nuovo`);
        const ok = await dialog('Ripristina copia', [el('p', {}, `${f.name} contiene ${plural(r.pois.filter(p => !p.deleted).length)}. Record nuovi o più recenti dei tuoi: ${list.length}.`)], [['ok', 'Ripristina', 'primary'], ['', 'Annulla']]);
        return ok && commit(list, `Aggiornati ${list.length} record`);
      }
      if (r.kind === 'tabella') return importTable(f.name, r);
      const tag = el('input', { id: 'iTag', autocomplete: 'off', autocapitalize: 'none' });
      const into = collInput('iColl');
      const plan = (t, c = '') => core.planImport([...all.values()], r.items, now, core.parseTags(t), c.trim());
      const n = plan('');
      const lines = [`Nuovi: ${n.added}`, `Già presenti: ${n.same}${n.enriched ? `, di cui ${n.enriched} con dati da aggiungere` : ''}`];
      if (n.invalid) lines.push(`Scartati per coordinate non valide: ${n.invalid}`);
      if (r.ignored) lines.push(`Elementi che non sono punti, ignorati: ${r.ignored}`);
      if (!r.items.length) return toast(`${f.name}: nessun punto da importare`);
      const ok = await dialog(`Importa ${r.kind}`, [el('p', {}, `${f.name}: ${r.items.length} punti.`), ...lines.map(x => el('p', { className: 'hint' }, x)),
        el('label', { className: 'f' }, 'Raccolta per quelli che non ne hanno (facoltativa)', into),
        el('label', { className: 'f' }, 'Aggiungi un tag a tutti (facoltativo)', tag)], [['ok', 'Importa', 'primary'], ['', 'Annulla']]);
      if (!ok) return;
      const fin = plan(tag.value, into.value);
      if (!fin.changed.length) return toast('Niente di nuovo da importare');
      await commit(fin.changed, `Importati ${fin.added} nuovi POI, ${fin.enriched} aggiornati`);
      fit();
    });
  }
}

async function importTable(name, r) {
  const now = Date.now(), opt = { now, newId: () => crypto.randomUUID() }, here = live().length;
  const upd = core.planTable([...all.values()], r, opt), rep = core.planTable([...all.values()], r, { ...opt, replace: true });
  if (!r.items.length) return toast(`${name}: nessun POI da importare`);
  const hint = t => el('p', { className: 'hint' }, t);
  const v = await dialog('Importa CSV completo', [el('p', {}, `${name}: ${plural(r.items.length)}.`),
    r.bad.length ? hint(`Righe saltate per coordinate non valide: ${r.bad.slice(0, 10).join(', ')}${r.bad.length > 10 ? '…' : ''}`) : null,
    hint(`Aggiorna: ${upd.added} nuovi, ${upd.updated} modificati, ${upd.same} già uguali. Gli altri POI restano.`),
    here ? hint(`Sostituisci tutto: tieni solo i POI del file. Ne elimina ${rep.removed} dei ${here} presenti, anche dagli altri dispositivi, e riparte dalla numerazione del file.`) : null].filter(Boolean),
  [['upd', here ? 'Aggiorna' : 'Importa', 'primary'], ...(here ? [['rep', 'Sostituisci tutto', 'danger']] : []), ['', 'Annulla']]);
  if (!v) return;
  const plan = v === 'rep' ? rep : upd, list = [...plan.changed], cur = all.get(core.LABELS_ID);
  if (r.labels) {
    const rec = core.normalize({ id: core.LABELS_ID, labels: r.labels.map((t, i) => t || label(i)).concat(Array.from({ length: core.FREE }, (x, i) => label(i)).slice(r.labels.length)), updated: Math.max(now, (cur?.updated ?? 0) + 1) });
    if (rec.labels.some((t, i) => t !== label(i))) list.push(rec);
  }
  if (!list.length) return toast('Niente di nuovo da importare');
  await commit(list, `${plan.added} nuovi, ${plan.updated} modificati${v === 'rep' ? `, ${plan.removed} eliminati` : ''}`, !list.some(p => p.meta));
  fit();
}

async function labels() {
  const inp = Array.from({ length: core.FREE }, (x, i) => el('input', { id: `lb${i}`, value: label(i), autocomplete: 'off', 'aria-label': core.defaultLabel(i) }));
  const v = await dialog('Nomi dei campi liberi', [el('p', { className: 'hint' }, 'Valgono per tutti i POI e per le colonne del CSV. Un nome lasciato vuoto torna a quello iniziale.'),
    el('div', { className: 'names' }, ...inp.map((x, i) => el('label', { className: 'f' }, core.defaultLabel(i), x)))], [['ok', 'Salva', 'primary'], ['', 'Annulla']]);
  if (v !== 'ok') return;
  const names = inp.map(x => x.value.trim()), taken = new Set(core.COLS.map(c => c.toLowerCase()));
  for (const [i, n] of names.entries()) {
    const k = (n || core.defaultLabel(i)).toLowerCase();
    if (taken.has(k)) return toast(`Il nome "${n || core.defaultLabel(i)}" è già usato da un'altra colonna`);
    taken.add(k);
  }
  await commit([core.normalize({ id: core.LABELS_ID, labels: names, updated: Math.max(Date.now(), (all.get(core.LABELS_ID)?.updated ?? 0) + 1) })], 'Nomi salvati', false);
}

async function bulkTag() {
  const inp = el('input', { id: 'bTag', autocomplete: 'off', autocapitalize: 'none', value: filter.tags.size === 1 && !filter.tags.has(NO_TAG) ? [...filter.tags][0] : '' });
  const ids = shown.map(p => p.id);
  const v = await dialog('Tag sui POI filtrati', [el('p', {}, `Agisce su ${plural(ids.length)}. Per rinominare un tag: filtra per quel tag, aggiungi quello nuovo, poi togli il vecchio.`), el('label', { className: 'f' }, 'Tag', inp)],
    [['add', 'Aggiungi', 'primary'], ['del', 'Togli'], ['', 'Annulla']]);
  const t = core.parseTags(inp.value);
  if (!v || !t.length) return;
  const list = [];
  for (const id of ids) {
    const p = all.get(id);
    const next = v === 'add' ? core.parseTags([...p.tags, ...t]) : p.tags.filter(x => !t.includes(x));
    if (next.length !== p.tags.length) list.push(touch(p, { tags: next }));
  }
  if (!list.length) return toast('Nessun POI da cambiare');
  await commit(list, `Tag ${v === 'add' ? 'aggiunto a' : 'tolto da'} ${plural(list.length)}`);
}

async function bulkColl() {
  const ids = shown.map(p => p.id), inp = collInput('bColl');
  const v = await dialog('Sposta in una raccolta', [el('p', {}, `Agisce su ${plural(ids.length)}. Per rinominare una raccolta: filtra per quella e scrivi il nome nuovo.`), el('label', { className: 'f' }, 'Raccolta', inp)],
    [['move', 'Sposta', 'primary'], ['none', 'Togli dalla raccolta'], ['', 'Annulla']]);
  const to = v === 'none' ? '' : inp.value.replace(/\s+/g, ' ').trim();
  if (!v || (v === 'move' && !to)) return;
  const list = ids.map(id => all.get(id)).filter(p => p.coll !== to).map(p => touch(p, { coll: to }));
  if (!list.length) return toast('Nessun POI da cambiare');
  if (filter.coll !== null) { filter.coll = to; prefs.set('coll', to); }
  await commit(list, to ? `${plural(list.length)} in "${to}"` : `${plural(list.length)} senza raccolta`);
}

/** Riempie la data di creazione con quella scritta nel nome, solo dove manca. */
async function datesFromNames() {
  const found = shown.filter(p => !p.created).map(p => [p, core.findStamp(p.name)]).filter(x => x[1]).sort((a, b) => a[1] - b[1]);
  if (!found.length) return toast('Nessun POI senza data di creazione ha una data nel nome');
  const boxes = found.map(([p, t]) => el('input', { type: 'checkbox', checked: true }));
  const v = await dialog('Date di creazione dai nomi', [
    el('p', {}, `${plural(found.length)} senza data di creazione ne hanno una nel nome. I nomi non cambiano. Togli la spunta a quelli da saltare.`),
    el('div', { className: 'pick' }, ...found.map(([p, t], i) => el('label', {}, boxes[i], el('span', {}, el('b', {}, core.formatStamp(t)), ' ' + p.name))))],
    [['ok', 'Compila le date', 'primary'], ['', 'Annulla']]);
  if (v !== 'ok') return;
  const list = found.filter((x, i) => boxes[i].checked).map(([p, t]) => touch(all.get(p.id), { created: t }));
  if (!list.length) return toast('Nessun POI da cambiare');
  await commit(list, `Data di creazione compilata su ${plural(list.length)}`);
}

async function settings() {
  const own = prefs.get('clientId', '');
  const inp = el('input', { id: 'sId', value: own || GOOGLE_CLIENT_ID, autocomplete: 'off', spellcheck: false });
  const v = await dialog('Google Drive', [
    el('label', { className: 'f' }, 'ID client OAuth', inp),
    el('p', { className: 'hint' }, 'Il README spiega come ottenerlo. L\u2019origine da autorizzare è:'),
    el('p', {}, el('code', {}, location.origin)),
    el('p', { className: 'hint' }, 'L\u2019app vede solo il file che crea lei, poipocket.json, non il resto del Drive.'),
  ], [['ok', 'Salva', 'primary'], ...(prefs.get('linked') ? [['off', 'Scollega']] : []), ['', 'Annulla']]);
  if (v === 'off') { drive.logout(); setSync(); return toast('Drive scollegato. I POI restano su questo dispositivo.'); }
  if (v !== 'ok') return;
  const id = inp.value.trim();
  if (id && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) return toast('L\u2019ID deve finire con .apps.googleusercontent.com');
  if (id !== clientId()) prefs.set('token', null);
  prefs.set('clientId', id === GOOGLE_CLIENT_ID ? '' : id);
  setSync();
  await drive.init(clientId());
  if (id) toast('Ora tocca Collega Drive');
}

// ---------------------------------------------------------------- sincronizzazione

const clientId = () => prefs.get('clientId', '') || GOOGLE_CLIENT_ID;
let syncing = false, syncTimer, lastError = '';

function setSync() {
  const linked = prefs.get('linked'), dirty = prefs.get('dirty');
  const [s, t] = !linked ? ['off', 'Collega Drive'] : syncing ? ['busy', 'Sincronizzo…'] : lastError ? ['error', 'Riprova sync']
    : !drive.hasToken() ? ['login', 'Sincronizza'] : dirty ? ['dirty', 'Sincronizza'] : ['ok', 'Sincronizzato'];
  $('sync').dataset.state = s;
  $('sync').title = lastError || (prefs.get('lastSync') ? `Ultima sincronizzazione: ${new Date(prefs.get('lastSync')).toLocaleString('it')}` : '');
  $('syncText').textContent = t;
}
function scheduleSync(ms = 3000) {
  setSync();
  clearTimeout(syncTimer);
  if (prefs.get('linked') && drive.hasToken() && navigator.onLine) syncTimer = setTimeout(() => sync(false), ms);
}

/** Scarica, fonde, applica in locale e ricarica su Drive solo se il risultato è diverso. */
async function sync(byHand) {
  if (syncing) return;
  if (location.protocol === 'file:') return toast('Google Drive non funziona aprendo il file: usa avvia-linux.sh o avvia-windows.bat');
  if (!clientId()) return settings();
  syncing = true;
  try {
    if (!drive.hasToken()) {
      if (!byHand) return;
      await drive.login();
    }
    setSync();
    const files = await drive.listFiles();
    // Un file illeggibile interrompe tutto: meglio fermarsi che sovrascriverlo.
    const remotes = await Promise.all(files.map(async f => core.deserialize(await drive.download(f.id))));
    const at = changes;
    let merged = core.merge([...all.values()], ...remotes);
    const num = new Map(core.assignSeq(merged).map(p => [p.id, p]));
    merged = merged.map(p => num.get(p.id) ?? p);
    const news = merged.filter(p => JSON.stringify(p) !== JSON.stringify(all.get(p.id)));
    if (news.length) {
      await putAll(news);
      for (const p of news) all.set(p.id, core.newer(all.get(p.id), p));
      channel?.postMessage(1);
      render();
      if (selected && !draft) openPoi(selected);
    }
    const body = core.serialize(merged);
    if (!files.length) await drive.create(body);
    else if (body !== core.serialize(remotes[0])) await drive.update(files[0].id, body);
    if (at === changes) prefs.set('dirty', false);
    prefs.set('lastSync', Date.now());
    lastError = '';
    if (byHand) toast(news.length ? `Ricevuti ${news.length} aggiornamenti da Drive` : 'Tutto sincronizzato');
  } catch (e) {
    if (e instanceof drive.NeedLogin) {
      lastError = '';
      if (byHand) toast('Accesso a Google scaduto: tocca di nuovo Sincronizza');
    } else {
      lastError = prefs.get('linked') ? e.message : '';
      console.error(e);
      if (byHand) toast(e.message);
    }
  } finally {
    syncing = false;
    setSync();
    if (prefs.get('dirty') && !lastError) scheduleSync();
  }
}

// ---------------------------------------------------------------- comandi

const actions = {
  import: () => $('file').click(),
  gpx: () => save(`${stamp()}__POI_${setName()}.gpx`, 'application/gpx+xml', core.toGpx(shown)),
  route: () => {
    const list = [...shown].sort((a, b) => a.name.localeCompare(b.name, 'it', { numeric: true }));
    save(`${stamp()}__Rotta_${setName()}.gpx`, 'application/gpx+xml', core.toGpx(list, { route: setName() }));
  },
  kml: () => save(`${stamp()}__POI_${setName()}.kml`, 'application/vnd.google-earth.kml+xml', core.toKml(shown)),
  csv: () => save(`${stamp()}__POI_${setName()}.csv`, 'text/csv', core.toCsv(shown, Array.from({ length: core.FREE }, (x, i) => label(i)))),
  backup: () => save(`${stamp()}__POI_copia.json`, 'application/json', core.serialize(all.values())),
  bulkTag,
  bulkColl,
  labels,
  dates: datesFromNames,
  bulkDel: async () => {
    const list = shown.map(p => p.id);
    if (!list.length) return toast('Nessun POI da eliminare');
    if (await dialog(`Eliminare ${plural(list.length)}?`, [el('p', {}, 'Spariscono anche dagli altri dispositivi alla prossima sincronizzazione. Subito dopo puoi annullare.')], [['ok', 'Elimina', 'danger'], ['', 'Annulla']]))
      await commit(list.map(id => touch(all.get(id), { deleted: true })), `Eliminati ${plural(list.length)}`);
  },
  settings,
};
const menu = open => { $('menu').hidden = !open; $('menuBtn').setAttribute('aria-expanded', open); };
$('ver').textContent = APP_VERSION;
$('version').textContent = `POI Pocket ${APP_VERSION} · ${new Date(APP_DATE + 'T12:00').toLocaleDateString('it', { day: 'numeric', month: 'long', year: 'numeric' })}`;
$('menuBtn').onclick = () => menu($('menu').hidden);
document.addEventListener('pointerdown', e => { if (!$('menu').hidden && !e.target.closest('#menu, #menuBtn')) menu(false); });
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || $('dlg').open) return;
  if (!$('menu').hidden) menu(false);
  else if (closeDraft()) closeSheet();
});
$('menu').onclick = e => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  menu(false);
  if (/^(gpx|route|kml|csv|bulkTag|bulkColl|dates|bulkDel)$/.test(act)) {
    if (!closeDraft()) return;
    if (!shown.length) return toast('Nessun POI con questi filtri');
  }
  guard(actions[act]);
};
$('file').onchange = async e => { const fs = [...e.target.files]; e.target.value = ''; if (closeDraft()) await importFiles(fs); };
$('q').oninput = e => { filter.q = e.target.value; clearTimeout($('q').t); $('q').t = setTimeout(render, 150); };
$('tagsBtn').onclick = () => { const h = $('tags').hidden = !$('tags').hidden; $('tagsBtn').setAttribute('aria-expanded', !h); };
$('coll').onchange = e => {
  const v = e.target.value;
  filter.coll = v === 'all' ? null : v === 'none' ? '' : v.slice(2);
  prefs.set('coll', filter.coll);
  render();
  fit();
};
$('any').checked = filter.any;
$('any').onchange = e => { filter.any = e.target.checked; prefs.set('any', filter.any); render(); };
$('sort').value = filter.sort;
$('sort').onchange = e => guard(async () => { filter.sort = e.target.value; prefs.set('sort', filter.sort); if (filter.sort === 'near') await locate(); render(); });
$('fit').onclick = fit;
$('locate').onclick = () => guard(async () => { await locate(); centerOn(me.lat, me.lon); render(); });
$('add').onclick = () => { const c = map.getCenter().wrap(); newAt(c.lat, c.lng); };
$('sync').onclick = () => sync(true);
document.querySelectorAll('nav button').forEach(b => { b.onclick = () => { if (b.dataset.view === 'list') { if (!closeDraft()) return; closeSheet(); } setView(b.dataset.view); }; });
addEventListener('beforeunload', e => { if (draft?.dirty) e.preventDefault(); });
addEventListener('online', () => scheduleSync(500));
document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(500); });

$('local').hidden = location.protocol !== 'file:';
$('local').lastElementChild.onclick = () => { $('local').hidden = true; };
setView('map');
await guard(async () => {
  for (const p of (await loadAll()).map(core.normalize)) if (p) all.set(p.id, p);
  render();
  const v = prefs.get('view');
  if (v) map.setView([v[0], v[1]], v[2]); else fit();
});
setSync();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(console.error);
drive.init(clientId()).catch(e => console.warn(e.message));
scheduleSync(500);
document.documentElement.dataset.ready = '1';
})();

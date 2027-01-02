'use strict';
const drive = (() => {
const { prefs } = store;
// Google Drive dal browser, senza server intermedio.
// Permesso richiesto: drive.file, cioè solo i file creati da questa app.

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FILE_NAME = 'poipocket.json';

class NeedLogin extends Error {}

let clientId = '', tokenClient = null, scriptPromise = null, pending = null;

/** Da chiamare all'avvio: lo script di Google deve essere già pronto quando si tocca Sincronizza. */
function init(id) {
  if (id !== clientId) { clientId = id; tokenClient = null; }
  if (!id) return Promise.resolve();
  scriptPromise ??= new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = ok;
    s.onerror = () => { scriptPromise = null; s.remove(); ko(new Error('Google non raggiungibile: controlla la connessione')); };
    document.head.append(s);
  });
  return scriptPromise.then(() => {
    tokenClient ??= google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: SCOPE,
      callback: r => {
        const p = pending; pending = null;
        if (r.error) return p?.ko(new Error('Accesso a Google rifiutato'));
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return p?.ko(new Error('Manca il permesso su Google Drive: riprova e spunta la casella'));
        prefs.set('token', { value: r.access_token, expires: Date.now() + (Number(r.expires_in) - 60) * 1000 });
        prefs.set('linked', true);
        p?.ok();
      },
      error_callback: e => {
        const p = pending; pending = null;
        p?.ko(new Error(e.type === 'popup_failed_to_open' ? 'Il browser ha bloccato la finestra di Google' : 'Accesso a Google annullato'));
      },
    });
  });
}

const hasToken = () => (prefs.get('token')?.expires ?? 0) > Date.now();

/** Va chiamata da un tocco dell'utente, altrimenti il browser blocca la finestra. */
async function login() {
  if (!tokenClient) await init(clientId);
  return new Promise((ok, ko) => {
    pending?.ko(new Error('Accesso a Google annullato'));
    pending = { ok, ko };
    tokenClient.requestAccessToken({ prompt: '' });
  });
}

function logout() {
  const t = prefs.get('token')?.value;
  if (t && globalThis.google?.accounts) google.accounts.oauth2.revoke(t, () => {});
  prefs.set('token', null);
  prefs.set('linked', false);
}

async function call(url, opt = {}) {
  if (!hasToken()) throw new NeedLogin('Accesso a Google scaduto');
  let r;
  try {
    r = await fetch(url, { ...opt, cache: 'no-store', headers: { ...opt.headers, Authorization: `Bearer ${prefs.get('token').value}` } });
  } catch { throw new Error('Google Drive non raggiungibile'); }
  if (r.status === 401) { prefs.set('token', null); throw new NeedLogin('Accesso a Google scaduto'); }
  if (!r.ok) {
    let why = '';
    try { why = (await r.json()).error.message; } catch { /* risposta senza dettagli */ }
    throw new Error(`Google Drive ha risposto ${r.status}${why ? ': ' + why : ''}`);
  }
  return r;
}

/** Tutti i file dati dell'app, dal più vecchio. Di norma uno; due se i primi avvii sono stati simultanei. */
async function listFiles() {
  const q = new URLSearchParams({
    q: "appProperties has { key='app' and value='poipocket' } and trashed = false",
    orderBy: 'createdTime', fields: 'files(id,name,createdTime)', spaces: 'drive',
  });
  return (await (await call(`${API}?${q}`)).json()).files ?? [];
}

const download = async id => (await call(`${API}/${encodeURIComponent(id)}?alt=media`)).text();

async function create(content) {
  const b = 'poi' + crypto.randomUUID();
  const meta = JSON.stringify({ name: FILE_NAME, mimeType: 'application/json', appProperties: { app: 'poipocket' } });
  const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${content}\r\n--${b}--`;
  await call(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
}

async function update(id, content) {
  await call(`${UPLOAD}/${encodeURIComponent(id)}?uploadType=media&fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: content });
}

return { NeedLogin, init, hasToken, login, logout, listFiles, download, create, update };
})();

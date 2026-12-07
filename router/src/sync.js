/* Lumen's settings sync (/~sync/): one saved copy of Lumen's sign-in and settings per browser, shared by every
 * Lumen link on all of our domains. Nothing to do by hand: the page does it all in the background.
 *
 * - Each domain gives the browser its own random id in a cookie (lsync, for the whole domain, so every name under
 *   it shares it). The id points at a saved copy here: the localStorage keys starting lumen_ or staticProxy_.
 * - Browsers keep cookies apart per domain, so to join the domains up the page asks each of our other domains
 *   for a one-minute ticket, sending that domain's cookie along as a third-party cookie. Every domain this browser
 *   has used answers with its copy and when that copy was started. No domain is special: the oldest copy (from the
 *   first domain used) is home, and the page hands home's ticket to its own domain, which points its id at that
 *   copy (adding anything only it had). If a domain gets blocked, the rest still find each other.
 *   Browsers that block third-party cookies (Safari, Firefox) still share between links on the same domain.
 * - Last change wins, key by key. The page keeps the version of each key it has, so a load fetches only what
 *   changed. The cookie only goes to /~sync/ and only our own pages may call these (Origin is checked).
 *
 * The data lives in the LumenChat class's "sync" object, apart from the chat's own.
 */

export const SYNC_DOMAINS = ['poop.skin', 'moderncentral.net', 'unitreview.website', 'spellingdrills.site', 'notecardhub.space', 'graphingnotes.online'];
const COOKIE = 'lsync';
const KEY_RE = /^(lumen_|staticProxy_)[\w.\-]{1,80}$/;
const MAX_VALUE = 1024 * 1024;           // a bigger value (a large wallpaper picture) stays on the link it was set on
const MAX_KEYS = 150;
const MAX_TOTAL = 4 * 1024 * 1024;
const MAX_BODY = MAX_TOTAL + 64 * 1024;
const TICKET_MS = 60 * 1000;
const COOKIE_AGE = 400 * 24 * 3600;      // the longest browsers keep a cookie; every visit renews it
const IDLE_MS = 400 * 24 * 3600 * 1000;  // a copy no link has opened for this long is deleted

const siteOf = host => {
  host = String(host || '').toLowerCase();
  return SYNC_DOMAINS.find(d => host === d || host.endsWith('.' + d)) || null;
};
const isLocal = host => /^(localhost|127\.0\.0\.1)$/.test(host);

export function syncOriginAllowed(origin) {
  let u;
  try { u = new URL(origin); } catch (e) { return false; }
  return (u.protocol === 'https:' && !!siteOf(u.hostname)) || isLocal(u.hostname);
}

// Called by the router for every /~sync/ request.
export async function sync(request, env) {
  const origin = request.headers.get('origin') || '';
  const allowed = syncOriginAllowed(origin);
  const cors = allowed ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', vary: 'Origin' } : { vary: 'Origin' };
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
  }
  const answer = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors } });
  if (!allowed || request.method !== 'POST') return answer({ error: 'Not allowed.' }, 403);
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return answer({ error: 'Too much data.' }, 413);
  const res = await env.CHAT.get(env.CHAT.idFromName('sync')).fetch(request);
  const out = new Response(res.body, res);
  for (const h of ['access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers', 'access-control-max-age']) out.headers.delete(h);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}

const enc = new TextEncoder();
const sha256 = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
const randomId = bytes => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const cookieValue = (header, name) => {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
};

// Inside the Durable Object (its "sync" instance): every /~sync/ request.
export async function handleSync(obj, request, url) {
  const sql = obj.sql;
  if (!obj.syncTables) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS sync_ids (id_hash TEXT PRIMARY KEY, profile TEXT NOT NULL, touched INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS sync_ids_profile ON sync_ids (profile);
      CREATE TABLE IF NOT EXISTS sync_kv (profile TEXT NOT NULL, k TEXT NOT NULL, v TEXT, ver INTEGER NOT NULL, PRIMARY KEY (profile, k));
      CREATE TABLE IF NOT EXISTS sync_tickets (ticket_hash TEXT PRIMARY KEY, profile TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sync_profiles (profile TEXT PRIMARY KEY, created INTEGER NOT NULL);
    `);
    obj.syncTables = true;
  }
  const now = Date.now();
  const route = url.pathname.slice('/~sync/'.length);
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });

  const text = await request.text();
  if (text.length > MAX_BODY) return reply({ error: 'Too much data.' }, 413);
  let body;
  try { body = JSON.parse(text || '{}'); } catch (e) { return reply({ error: 'Bad request.' }, 400); }
  if (!body || typeof body !== 'object') body = {};

  // This browser's id on this domain. A new one is only written down once something is saved under it.
  let id = cookieValue(request.headers.get('cookie'), COOKIE);
  if (!/^[\w-]{32,64}$/.test(id)) id = '';
  const sentCookie = !!id;
  // Asked for a ticket by a page on another domain, with no cookie here: this browser never used this domain.
  if (route === 'ticket' && !sentCookie) return reply({ none: true });
  if (!id) id = randomId(32);
  const site = siteOf(url.hostname);
  headers['set-cookie'] = url.protocol === 'https:'
    ? `${COOKIE}=${id}; Path=/~sync/; Max-Age=${COOKIE_AGE}; HttpOnly; Secure; SameSite=None${site ? '; Domain=' + site : ''}`
    : `${COOKIE}=${id}; Path=/~sync/; Max-Age=${COOKIE_AGE}; HttpOnly; SameSite=Lax`;
  const idHash = await sha256(id);
  let row = sql.exec('SELECT profile, touched FROM sync_ids WHERE id_hash = ?', idHash).toArray()[0] || null;
  if (row && now - row.touched > 24 * 3600 * 1000) sql.exec('UPDATE sync_ids SET touched = ? WHERE id_hash = ?', now, idHash);
  const profileNow = () => {
    if (!row) {
      row = { profile: randomId(16), touched: now };
      sql.exec('INSERT INTO sync_ids (id_hash, profile, touched) VALUES (?, ?, ?)', idHash, row.profile, now);
      sql.exec('INSERT INTO sync_profiles (profile, created) VALUES (?, ?)', row.profile, now);
    }
    return row.profile;
  };
  const createdOf = profile => (sql.exec('SELECT created FROM sync_profiles WHERE profile = ?', profile).toArray()[0] || { created: now }).created;
  const tidy = () => {
    if (Math.random() > 0.02) return;
    sql.exec('DELETE FROM sync_tickets WHERE expires < ?', now);
    sql.exec('DELETE FROM sync_ids WHERE touched < ?', now - IDLE_MS);
    sql.exec('DELETE FROM sync_kv WHERE profile NOT IN (SELECT profile FROM sync_ids)');
    sql.exec('DELETE FROM sync_profiles WHERE profile NOT IN (SELECT profile FROM sync_ids)');
  };

  // Everything newer than what the page has. vers: { key: version } for every key, a removed key included.
  if (route === 'pull') {
    if (!row) return reply({ profile: null, created: null, vers: {}, values: {} });
    const have = body.profile === row.profile && body.vers && typeof body.vers === 'object' ? body.vers : {};
    const vers = {}, values = {};
    for (const r of sql.exec('SELECT k, v, ver FROM sync_kv WHERE profile = ?', row.profile)) {
      vers[r.k] = r.ver;
      if (r.v !== null && !(Number(have[r.k]) >= r.ver)) values[r.k] = r.v;
    }
    return reply({ profile: row.profile, created: createdOf(row.profile), vers, values });
  }

  // Save changes: set { key: value }, del [key].
  if (route === 'push') {
    const profile = profileNow();
    const set = body.set && typeof body.set === 'object' ? body.set : {};
    const del = Array.isArray(body.del) ? body.del : [];
    const current = new Map();
    for (const r of sql.exec('SELECT k, LENGTH(v) AS n, ver FROM sync_kv WHERE profile = ?', profile)) current.set(r.k, r);
    let total = 0, ver = now;
    for (const r of current.values()) { total += r.n || 0; ver = Math.max(ver, r.ver + 1); }
    let count = [...current.values()].filter(r => r.n !== null).length;
    const vers = {}, skipped = [];
    for (const [k, v] of Object.entries(set)) {
      const old = current.get(k);
      const grows = !old || old.n === null;
      if (!KEY_RE.test(k) || typeof v !== 'string' || v.length > MAX_VALUE
        || total - ((old && old.n) || 0) + v.length > MAX_TOTAL || (grows && count >= MAX_KEYS)) { skipped.push(k); continue; }
      sql.exec('INSERT INTO sync_kv (profile, k, v, ver) VALUES (?, ?, ?, ?) ON CONFLICT (profile, k) DO UPDATE SET v = excluded.v, ver = excluded.ver', profile, k, v, ver);
      total += v.length - ((old && old.n) || 0);
      if (grows) count++;
      vers[k] = ver++;
    }
    for (const k of del) {
      if (typeof k !== 'string' || !KEY_RE.test(k)) continue;
      const old = current.get(k);
      if (old && old.n === null) { vers[k] = old.ver; continue; }
      sql.exec('INSERT INTO sync_kv (profile, k, v, ver) VALUES (?, ?, NULL, ?) ON CONFLICT (profile, k) DO UPDATE SET v = NULL, ver = excluded.ver', profile, k, ver);
      if (old) { total -= old.n || 0; count--; }
      vers[k] = ver++;
    }
    tidy();
    return reply({ profile, created: createdOf(profile), vers, skipped });
  }

  // Asked by a page on another domain: a one-minute ticket to the copy this browser has here, and its age.
  if (route === 'ticket') {
    if (!row) return reply({ none: true });
    const ticket = randomId(24);
    sql.exec('INSERT INTO sync_tickets (ticket_hash, profile, expires) VALUES (?, ?, ?)', await sha256(ticket), row.profile, now + TICKET_MS);
    tidy();
    return reply({ ticket, profile: row.profile, created: createdOf(row.profile) });
  }

  // On the page's own domain: point this domain's id at the ticket's copy, adding the keys only this one had.
  if (route === 'link') {
    const ticketHash = await sha256(String(body.ticket || ''));
    const t = sql.exec('SELECT profile, expires FROM sync_tickets WHERE ticket_hash = ?', ticketHash).toArray()[0];
    sql.exec('DELETE FROM sync_tickets WHERE ticket_hash = ?', ticketHash);
    if (!t || t.expires < now) return reply({ error: 'That ticket has expired.' }, 400);
    if (row && row.profile === t.profile) return reply({ profile: t.profile, created: createdOf(t.profile) });
    if (row) {
      const old = row.profile;
      sql.exec(`INSERT INTO sync_kv (profile, k, v, ver) SELECT ?, k, v, ver FROM sync_kv
                WHERE profile = ? AND k NOT IN (SELECT k FROM sync_kv WHERE profile = ?)`, t.profile, old, t.profile);
      sql.exec('UPDATE sync_ids SET profile = ?, touched = ? WHERE id_hash = ?', t.profile, now, idHash);
      if (!sql.exec('SELECT 1 FROM sync_ids WHERE profile = ? LIMIT 1', old).toArray().length) {
        sql.exec('DELETE FROM sync_kv WHERE profile = ?', old);
        sql.exec('DELETE FROM sync_profiles WHERE profile = ?', old);
      }
    } else {
      sql.exec('INSERT INTO sync_ids (id_hash, profile, touched) VALUES (?, ?, ?)', idHash, t.profile, now);
    }
    return reply({ profile: t.profile, created: createdOf(t.profile) });
  }

  return reply({ error: 'Not found' }, 404);
}

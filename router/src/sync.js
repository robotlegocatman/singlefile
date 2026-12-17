/* Lumen's settings sync (/~sync/): one saved copy of Lumen's sign-in and settings per browser, shared by every
 * Lumen link on all of our domains. Nothing to do by hand: the page does it all in the background.
 *
 * - Each domain gives the browser its own random id in a cookie (lsync, for the whole domain, so every name under
 *   it shares it). The id points at a saved copy here: the localStorage keys starting lumen_ or staticProxy_.
 * - Browsers keep cookies apart per domain, so to join the domains up the page asks each of our other domains
 *   for a one-minute ticket, sending that domain's cookie along as a third-party cookie. Every domain this browser
 *   has used answers with a ticket to its copy. The page hands all the tickets to its own domain (link), and every
 *   copy found becomes one: the oldest (from the first domain used) is home, the others are folded into it and all
 *   their ids point at it. No domain is special; if one gets blocked, the rest still find each other.
 * - Where third-party cookies are blocked (school Chromebooks, Incognito, Safari, Firefox), the page notices (a test
 *   cookie never comes back) and, once per domain, takes a quick trip of redirects through the other domains
 *   (/~sync/hop): there each domain's cookie is first-party, so each adds its ticket, and the last one sends the
 *   page back with the tickets after # in the address. Only domains that answered just before are visited.
 * - Folding copies together keeps home's value for each key, except that a newer sign-in (lumen_chat_session) or a
 *   newer value over a removed one wins.
 * - Last change wins, key by key. The page keeps the version of each key it has, so a load fetches only what
 *   changed. The cookie only goes to /~sync/ and only our own pages may call these (Origin is checked).
 *
 * The data lives in the LumenChat class's "sync" object, apart from the chat's own.
 */

import { isCloudFrontLink } from './links.js';

export const SYNC_DOMAINS = ['poop.skin', 'moderncentral.net', 'unitreview.website', 'spellingdrills.site', 'notecardhub.space', 'graphingnotes.online', 'lumenproxy.app', 'lumenproxy.me', 'lumenproxy.tech', 'seattleschools.online', 'seattleschools.shop', 'seattleschools.store'];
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
const NEWEST_WINS = new Set(['lumen_chat_session']);
// A stop on the trip: https://sync.<our domain>, or (testing) http://localhost:port / http://127.0.0.1:port.
const hopStop = o => {
  let u;
  try { u = new URL(o); } catch (e) { return null; }
  if (u.origin !== o) return null;
  const site = siteOf(u.hostname);
  return (u.protocol === 'https:' && site && u.hostname === 'sync.' + site) || (u.protocol === 'http:' && isLocal(u.hostname)) ? o : null;
};

export function syncOriginAllowed(origin) {
  let u;
  try { u = new URL(origin); } catch (e) { return false; }
  return (u.protocol === 'https:' && (!!siteOf(u.hostname) || isCloudFrontLink(u.hostname))) || isLocal(u.hostname);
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
  // The trip of redirects is a normal page visit (no Origin); it only ever sends the browser on to our own pages.
  if (request.method === 'GET' && new URL(request.url).pathname === '/~sync/hop') return env.CHAT.get(env.CHAT.idFromName('sync')).fetch(request);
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
  // Through a CloudFront link the page is on dxxxx.cloudfront.net, not on the name this request arrived at, so the
  // cookie is for that one name (no Domain: a browser would refuse ours there).
  const site = request.headers.get('x-amz-cf-id') ? null : siteOf(url.hostname);
  const cookieAttrs = url.protocol === 'https:' ? `HttpOnly; Secure; SameSite=None${site ? '; Domain=' + site : ''}` : 'HttpOnly; SameSite=Lax';

  // Asked for a ticket by a page on another domain, with no cookie here: either this browser never used this
  // domain, or it blocks third-party cookies. A test cookie tells them apart: seen says whether it came back.
  if (route === 'ticket' && !sentCookie) {
    const seen = cookieValue(request.headers.get('cookie'), 'lsync_t') === '1';
    if (!seen) headers['set-cookie'] = `lsync_t=1; Path=/~sync/; Max-Age=${COOKIE_AGE}; ${cookieAttrs}`;
    return reply({ none: true, seen });
  }

  // A stop on the page's trip through our domains (third-party cookies blocked). This is a normal visit to this
  // domain, so its own cookie came along: add a ticket to this browser's copy here, if it has one, then go on to
  // the next stop, or back to the Lumen page with every ticket after # (never sent to a server).
  if (route === 'hop') {
    const p = url.searchParams;
    let back = null;
    try { back = new URL(p.get('r') || ''); } catch (e) {}
    if (!back || back.pathname !== '/LumenProxy/' || !((back.protocol === 'https:' && (siteOf(back.hostname) || isCloudFrontLink(back.hostname))) || (back.protocol === 'http:' && isLocal(back.hostname)))) {
      return reply({ error: 'Bad return address.' }, 400);
    }
    back.hash = '';
    const next = (p.get('n') || '').split(',').filter(Boolean);
    const tickets = (p.get('t') || '').split(',').filter(Boolean);
    // At most one stop and one ticket per domain of ours (SYNC_DOMAINS): a page on a CloudFront link visits them all.
    if (next.length > SYNC_DOMAINS.length || tickets.length > SYNC_DOMAINS.length || !next.every(hopStop) || !tickets.every(t => /^[\w-]{20,64}$/.test(t))) return reply({ error: 'Bad request.' }, 400);
    if (sentCookie) {
      const r = sql.exec('SELECT profile FROM sync_ids WHERE id_hash = ?', await sha256(id)).toArray()[0];
      if (r) {
        const t = randomId(24);
        sql.exec('INSERT INTO sync_tickets (ticket_hash, profile, expires) VALUES (?, ?, ?)', await sha256(t), r.profile, now + 2 * TICKET_MS);
        tickets.push(t);
      }
    }
    const to = next.length
      ? next[0] + '/~sync/hop?r=' + encodeURIComponent(back.href) + '&n=' + encodeURIComponent(next.slice(1).join(',')) + '&t=' + encodeURIComponent(tickets.join(','))
      : back.href + '#lsync=' + (tickets.join(',') || '-');
    return new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  }

  if (!id) id = randomId(32);
  headers['set-cookie'] = `${COOKIE}=${id}; Path=/~sync/; Max-Age=${COOKIE_AGE}; ${cookieAttrs}`;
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
  // Clearing out copies no link has opened for IDLE_MS reads every saved setting, so at most once a day.
  const tidy = () => {
    if (Math.random() > 0.02 || now - (obj.syncTidied || 0) < 24 * 3600 * 1000) return;
    obj.syncTidied = now;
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
    if (!row) return reply({ none: true, seen: true });
    const ticket = randomId(24);
    sql.exec('INSERT INTO sync_tickets (ticket_hash, profile, expires) VALUES (?, ?, ?)', await sha256(ticket), row.profile, now + TICKET_MS);
    tidy();
    return reply({ ticket, profile: row.profile, created: createdOf(row.profile) });
  }

  // On the page's own domain, with tickets from other domains: fold every copy found (this domain's and the
  // tickets') into the oldest, and point all their ids at it. merged: whether anything was folded in.
  if (route === 'link') {
    const list = (Array.isArray(body.tickets) ? body.tickets : [body.ticket]).slice(0, SYNC_DOMAINS.length).map(String);
    const found = [];
    for (const t of list) {
      const h = await sha256(t);
      const r = sql.exec('SELECT profile, expires FROM sync_tickets WHERE ticket_hash = ?', h).toArray()[0];
      sql.exec('DELETE FROM sync_tickets WHERE ticket_hash = ?', h);
      if (r && r.expires >= now) found.push(r.profile);
    }
    if (!found.length) return reply({ error: 'Those tickets have expired.' }, 400);
    const mine = profileNow();
    const all = [...new Set([mine, ...found])].map(p => ({ p, created: createdOf(p) }))
      .sort((a, b) => a.created - b.created || (a.p < b.p ? -1 : 1));
    const home = all[0].p;
    const have = new Map(sql.exec('SELECT k, v, ver FROM sync_kv WHERE profile = ?', home).toArray().map(r => [r.k, r]));
    for (const { p } of all.slice(1)) {
      for (const r of sql.exec('SELECT k, v, ver FROM sync_kv WHERE profile = ?', p).toArray()) {
        const h = have.get(r.k);
        if (h && !((h.v === null || NEWEST_WINS.has(r.k)) && r.ver > h.ver && r.v !== null)) continue;
        sql.exec('INSERT INTO sync_kv (profile, k, v, ver) VALUES (?, ?, ?, ?) ON CONFLICT (profile, k) DO UPDATE SET v = excluded.v, ver = excluded.ver', home, r.k, r.v, r.ver);
        have.set(r.k, r);
      }
      sql.exec('UPDATE sync_ids SET profile = ? WHERE profile = ?', home, p);
      sql.exec('DELETE FROM sync_kv WHERE profile = ?', p);
      sql.exec('DELETE FROM sync_profiles WHERE profile = ?', p);
    }
    return reply({ profile: home, created: createdOf(home), merged: all.length > 1 });
  }

  return reply({ error: 'Not found' }, 404);
}

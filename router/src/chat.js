/* Lumen's chat server: accounts and live rooms, at /~chat/ on every name the router serves.
 *
 * Lumen's chat used to run on a Supabase project that isn't ours. Now it runs here, in one Durable Object
 * (LumenChat) with its own SQLite storage. Lumen's page talks to it through a small client that answers the
 * same calls its chat code makes (see "LUMEN CHAT CLIENT" in the lumen repo's LumenProxy/index.html).
 *
 *   POST /~chat/signup   {username, password}  -> {token, user}
 *   POST /~chat/login    {username, password}  -> {token, user}
 *   POST /~chat/logout                          (Authorization: Bearer <token>)
 *   POST /~chat/delete-account {password}       deletes the account and all its messages
 *   GET  /~chat/me                              -> {user}
 *   GET  /~chat/profile?id=<id> | ?name=<name>  -> {profile} (or null)
 *   GET  /~chat/messages?channel=<c>&limit=<n>  -> {messages}, oldest first
 *   POST /~chat/messages {channel, content}     -> {message}; also sent live to everyone in the room
 *   POST /~chat/ticket   {channel}              -> {ticket}: lets one WebSocket join the room within 30 s
 *   GET  /~chat/ws?ticket=<ticket>              WebSocket; the server sends {event:"INSERT", new:<message>}
 *
 * Rooms: general, gaming, off-topic; dm_<id>_<id> (only those two people); __lumen_friend_events__ (friend
 * requests, which Lumen sends as chat messages). No email is needed. Passwords are stored as PBKDF2 hashes.
 */

import { DurableObject } from 'cloudflare:workers';

const ROOMS = new Set(['general', 'gaming', 'off-topic']);
const FRIEND_BUS = '__lumen_friend_events__';
const NAME_RE = /^[a-zA-Z0-9._-]{2,24}$/;
const ID_RE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const DM_RE = new RegExp('^dm_(' + ID_RE + ')_(' + ID_RE + ')$');
const MAX_TEXT = 1000;
const KEEP_PER_ROOM = 500;
const PBKDF2_ROUNDS = 100000;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-max-age': '86400'
};

// Called by the router for every /~chat/ request.
export function chat(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  return env.CHAT.get(env.CHAT.idFromName('lumen')).fetch(request);
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS }
});
const fail = (message, status = 400) => json({ error: message }, status);

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const randomToken = () => {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function pbkdf2(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g).map(h => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ROUNDS }, key, 256));
}
function sameHex(a, b) {
  if (a.length !== b.length) return false;
  return crypto.subtle.timingSafeEqual(enc.encode(a), enc.encode(b));
}

export class LumenChat extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
        salt TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL,
        user_id TEXT NOT NULL, username TEXT NOT NULL, content TEXT NOT NULL, type TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_by_room ON messages (channel, id);
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    `);
    // One time: clear the accounts and messages made while testing the server, before Lumen used it.
    if (!this.sql.exec("SELECT 1 FROM meta WHERE k = 'cleared-tests'").toArray().length) {
      this.sql.exec("DELETE FROM messages; DELETE FROM sessions; DELETE FROM users; INSERT INTO meta (k, v) VALUES ('cleared-tests', '1')");
    }
    // One time: remove the three accounts from the browser test of Lumen's chat screen.
    if (!this.sql.exec("SELECT 1 FROM meta WHERE k = 'cleared-ui-tests'").toArray().length) {
      const ids = "(SELECT id FROM users WHERE name_key IN ('ui_pagetester', 'ui_tester', 'ui_friend'))";
      this.sql.exec(`DELETE FROM messages WHERE user_id IN ${ids}; DELETE FROM sessions WHERE user_id IN ${ids};
        DELETE FROM users WHERE name_key IN ('ui_pagetester', 'ui_tester', 'ui_friend'); INSERT INTO meta (k, v) VALUES ('cleared-ui-tests', '1')`);
    }
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.tickets = new Map();   // ticket -> {user, channel, until}
    this.hits = new Map();      // rate limits: key -> [timestamps]
  }

  // At most `max` hits per `ms` for `key`. In memory only: resets if the object sleeps, which is fine.
  limited(key, max, ms) {
    const now = Date.now();
    const list = (this.hits.get(key) || []).filter(t => now - t < ms);
    if (list.length >= max) { this.hits.set(key, list); return true; }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 5000) this.hits.clear();
    return false;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const route = url.pathname.replace(/^\/~chat\//, '');
    const ip = request.headers.get('cf-connecting-ip') || '';
    try {
      if (route === 'ws') return this.join(request, url);
      if (request.method === 'POST' && route === 'signup') return await this.signup(await this.body(request), ip);
      if (request.method === 'POST' && route === 'login') return await this.login(await this.body(request), ip);

      const user = await this.who(request);
      if (!user) return fail('Sign in first.', 401);
      if (request.method === 'POST' && route === 'logout') {
        this.sql.exec('DELETE FROM sessions WHERE token_hash = ?', await sha256(this.bearer(request)));
        return json({ ok: true });
      }
      if (request.method === 'POST' && route === 'delete-account') return await this.deleteAccount(user, await this.body(request));
      if (request.method === 'GET' && route === 'me') return json({ user: this.public(user) });
      if (request.method === 'GET' && route === 'profile') return this.profile(url);
      if (request.method === 'GET' && route === 'messages') return this.history(user, url);
      if (request.method === 'POST' && route === 'messages') return this.post(user, await this.body(request));
      if (request.method === 'POST' && route === 'ticket') return this.ticket(user, await this.body(request));
      return fail('Not found', 404);
    } catch (err) {
      return fail(err && err.expose ? err.message : 'Something went wrong. Try again.', err && err.status || 500);
    }
  }

  async body(request) {
    const text = await request.text();
    if (text.length > 20000) throw Object.assign(new Error('Too much data.'), { expose: true, status: 413 });
    try { return JSON.parse(text || '{}'); } catch (e) { throw Object.assign(new Error('Bad request.'), { expose: true, status: 400 }); }
  }

  bearer(request) {
    const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '');
    return m ? m[1] : '';
  }

  async who(request) {
    const token = this.bearer(request);
    if (!token) return null;
    const row = this.sql.exec(
      'SELECT u.id, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?', await sha256(token)
    ).toArray()[0];
    return row || null;
  }

  public(user) { return { id: user.id, username: user.name }; }

  async startSession(user) {
    const token = randomToken();
    this.sql.exec('INSERT INTO sessions (token_hash, user_id, created) VALUES (?, ?, ?)', await sha256(token), user.id, Date.now());
    return json({ token, user: this.public(user) });
  }

  async signup(body, ip) {
    const name = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!NAME_RE.test(name)) return fail('Username must be 2–24 characters (letters, numbers, _, -, .).');
    if (password.length < 6 || password.length > 200) return fail('Password must be at least 6 characters.');
    if (this.limited('signup:' + ip, 5, 3600e3)) return fail('Too many new accounts from here. Try again later.', 429);
    const key = name.toLowerCase();
    if (this.sql.exec('SELECT 1 FROM users WHERE name_key = ?', key).toArray().length) return fail('That username is already taken.', 409);
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const user = { id: crypto.randomUUID(), name };
    this.sql.exec('INSERT INTO users (id, name, name_key, salt, hash, created) VALUES (?, ?, ?, ?, ?, ?)',
      user.id, name, key, salt, await pbkdf2(password, salt), Date.now());
    return this.startSession(user);
  }

  async login(body, ip) {
    const key = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (this.limited('login:' + key, 10, 600e3) || this.limited('loginip:' + ip, 30, 600e3)) {
      return fail('Too many tries. Wait a few minutes and try again.', 429);
    }
    const row = this.sql.exec('SELECT id, name, salt, hash FROM users WHERE name_key = ?', key).toArray()[0];
    // Hash even when there's no such user, so both cases take the same time.
    const got = await pbkdf2(password, row ? row.salt : '00'.repeat(16));
    if (!row || !sameHex(got, row.hash)) return fail('Invalid username or password.', 401);
    return this.startSession(row);
  }

  // Deletes the account, its sign-ins and every message it posted. Needs the password again.
  async deleteAccount(user, body) {
    const row = this.sql.exec('SELECT salt, hash FROM users WHERE id = ?', user.id).toArray()[0];
    if (!row || !sameHex(await pbkdf2(String(body.password || ''), row.salt), row.hash)) return fail('Wrong password.', 403);
    this.sql.exec('DELETE FROM messages WHERE user_id = ?', user.id);
    this.sql.exec('DELETE FROM sessions WHERE user_id = ?', user.id);
    this.sql.exec('DELETE FROM users WHERE id = ?', user.id);
    return json({ ok: true });
  }

  profile(url) {
    const id = url.searchParams.get('id');
    const name = url.searchParams.get('name');
    let row;
    if (id) row = this.sql.exec('SELECT id, name FROM users WHERE id = ?', id).toArray()[0];
    else if (name) row = this.sql.exec('SELECT id, name FROM users WHERE name_key = ?', name.trim().toLowerCase()).toArray()[0];
    return json({ profile: row ? this.public(row) : null });
  }

  // Who may use a room: everyone signed in, except DMs (only the two people in them).
  room(user, channel) {
    channel = String(channel || '');
    if (ROOMS.has(channel) || channel === FRIEND_BUS) return channel;
    const dm = DM_RE.exec(channel);
    if (dm && (dm[1] === user.id || dm[2] === user.id)) return channel;
    return null;
  }

  history(user, url) {
    const channel = this.room(user, url.searchParams.get('channel'));
    if (!channel) return fail('You can’t open that room.', 403);
    const limit = Math.max(1, Math.min(200, parseInt(url.searchParams.get('limit'), 10) || 100));
    const rows = this.sql.exec(
      'SELECT * FROM (SELECT * FROM messages WHERE channel = ? ORDER BY id DESC LIMIT ?) ORDER BY id ASC', channel, limit
    ).toArray();
    return json({ messages: rows.map(row) });
  }

  post(user, body) {
    const channel = this.room(user, body.channel);
    if (!channel) return fail('You can’t post in that room.', 403);
    if (body.type && body.type !== 'text') return fail('Video parties aren’t available yet.', 400);
    const content = String(body.content || '').trim();
    if (!content) return fail('Type a message first.');
    if (content.length > MAX_TEXT) return fail('Messages can be at most ' + MAX_TEXT + ' characters.');
    if (channel === FRIEND_BUS) {
      // Friend requests: only about yourself.
      let p;
      try { p = JSON.parse(content); } catch (e) { return fail('Bad friend request.'); }
      if (!p || p.from_id !== user.id || p.from_username !== user.name || !['friend_request', 'friend_accept'].includes(p.event)
        || typeof p.to_id !== 'string' || !new RegExp('^' + ID_RE + '$').test(p.to_id)) return fail('Bad friend request.');
    }
    if (this.limited('msg:' + user.id, 8, 10e3)) return fail('You’re sending messages too fast. Slow down a little.', 429);

    const now = Date.now();
    const saved = this.sql.exec(
      'INSERT INTO messages (channel, user_id, username, content, type, created) VALUES (?, ?, ?, ?, ?, ?) RETURNING *',
      channel, user.id, user.name, content, 'text', now
    ).toArray()[0];
    // Keep each room to its latest KEEP_PER_ROOM messages.
    if (saved.id % 50 === 0) {
      this.sql.exec('DELETE FROM messages WHERE channel = ? AND id <= (SELECT id FROM messages WHERE channel = ? ORDER BY id DESC LIMIT 1 OFFSET ?)',
        channel, channel, KEEP_PER_ROOM);
    }
    const message = row(saved);
    const live = JSON.stringify({ event: 'INSERT', new: message });
    for (const ws of this.ctx.getWebSockets(channel)) { try { ws.send(live); } catch (e) {} }
    return json({ message });
  }

  // WebSockets can't send an Authorization header, so the page first asks for a one-time ticket.
  ticket(user, body) {
    const channel = this.room(user, body.channel);
    if (!channel) return fail('You can’t open that room.', 403);
    const now = Date.now();
    for (const [k, t] of this.tickets) if (t.until < now) this.tickets.delete(k);
    const ticket = randomToken();
    this.tickets.set(ticket, { user: this.public(user), channel, until: now + 30e3 });
    return json({ ticket });
  }

  join(request, url) {
    if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return fail('WebSocket only.', 426);
    const t = this.tickets.get(url.searchParams.get('ticket') || '');
    this.tickets.delete(url.searchParams.get('ticket') || '');
    if (!t || t.until < Date.now()) return fail('Ticket expired. Reconnect.', 401);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [t.channel]);
    pair[1].serializeAttachment({ user: t.user.id, channel: t.channel });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage() { /* the page only listens; "ping" is answered automatically */ }
  webSocketClose(ws, code) { try { ws.close(code >= 3000 && code < 5000 ? code : 1000, 'bye'); } catch (e) {} }
}

// A message as Lumen's chat code expects it (Supabase's chat_messages columns).
function row(r) {
  return {
    id: r.id, channel: r.channel, user_id: r.user_id, username: r.username, content: r.content,
    type: r.type, party_id: null, created_at: new Date(r.created).toISOString()
  };
}

/* Lumen's chat server: accounts, live rooms, moderation, and Lux coins + the cosmetics shop, at /~chat/ on every
 * name the router serves.
 *
 * Lumen's chat used to run on a Supabase project that isn't ours, and Lux lived only in each browser (anyone
 * could edit their balance). Now both run here, in one Durable Object (LumenChat) with its own SQLite storage.
 * Lumen's page talks to it through a small client (see "LUMEN CHAT CLIENT" in the lumen repo's LumenProxy/index.html).
 *
 * Accounts                                       (signed-in calls send Authorization: Bearer <token>)
 *   POST /~chat/signup   {username, password}  -> {token, user}
 *   POST /~chat/login    {username, password}  -> {token, user}       (banned accounts get the reason)
 *   POST /~chat/logout
 *   POST /~chat/delete-account {password}       deletes the account and all its messages
 *   GET  /~chat/me                              -> {user}  (user: id, username, role, timeoutUntil)
 *   GET  /~chat/profile?id=<id> | ?name=<name>  -> {profile} (or null)
 * Chat
 *   GET  /~chat/messages?channel=<c>&limit=<n>  -> {messages}, oldest first
 *   POST /~chat/messages {channel, content}     -> {message}; also sent live to everyone in the room
 *   POST /~chat/delete-message {id}             your own message, or any message if you're a moderator
 *   POST /~chat/ticket   {channel}              -> {ticket}: lets one WebSocket join the room within 30 s
 *   GET  /~chat/ws?ticket=<ticket>              WebSocket: {event:"INSERT", new:<message>} / {event:"DELETE", old:{id}}
 * Moderation (role mod or owner; nobody can act on someone of their own rank or higher)
 *   POST /~chat/mod/timeout {user, minutes, reason}   minutes 0 lifts it        user = username or id
 *   POST /~chat/mod/ban     {user, reason, purge}     purge: also delete all their messages
 *   POST /~chat/mod/unban   {user}
 *   POST /~chat/mod/role    {user, role: "mod"|"user"}   owner only
 *   GET  /~chat/mod/list                         -> {mods, banned, timedOut}
 *   GET  /~chat/mod/log                          -> {log}: the last 200 mod actions
 * Lux and the shop
 *   GET  /~chat/wallet                           -> {wallet}: lux, lastDailyClaim, owned, equipped, redeemed
 *   POST /~chat/wallet/daily                     +DAILY_LUX once every 24 hours
 *   POST /~chat/wallet/redeem {code}             promo codes (PROMO_CODES below), once per account
 *   POST /~chat/shop/buy   {item}                pays from the balance, then equips it
 *   POST /~chat/shop/equip {category, item}      item null takes it off; {clear: true} takes everything off
 *
 * Rooms: general, gaming, off-topic; dm_<id>_<id> (only those two people); __lumen_friend_events__ (friend
 * requests, which Lumen sends as chat messages). No email is needed. Passwords are stored as PBKDF2 hashes.
 * The owner is set by OWNER_IDS below (an account id from /~chat/me); owners make moderators with mod/role.
 */

import { DurableObject } from 'cloudflare:workers';

// Accounts with the owner role. Add an id here (and push) to make that account an owner.
const OWNER_IDS = ['d2fc2355-fa22-449b-a811-a89361a97838']; // robotlegocatman

const ROOMS = new Set(['general', 'gaming', 'off-topic']);
const FRIEND_BUS = '__lumen_friend_events__';
const NAME_RE = /^[a-zA-Z0-9._-]{2,24}$/;
const ID_RE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const DM_RE = new RegExp('^dm_(' + ID_RE + ')_(' + ID_RE + ')$');
const IS_ID = new RegExp('^' + ID_RE + '$');
const MAX_TEXT = 1000;
// New accounts per internet connection per hour. A whole school often shares one connection, so not too low.
const SIGNUPS_PER_HOUR = 20;
const KEEP_PER_ROOM = 500;
const PBKDF2_ROUNDS = 100000;
const RANK = { user: 0, mod: 1, owner: 2 };

// Lux. Prices and categories must match SHOP_CATALOG in Lumen's page (which has the pictures and names).
const START_LUX = 100;
const DAILY_LUX = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const SLOTS = ['accessory', 'effect', 'tag', 'color'];
const CATALOG = {
  acc_crown: ['accessory', 150], acc_santa: ['accessory', 140], acc_halo: ['accessory', 120], acc_cat: ['accessory', 100],
  acc_horns: ['accessory', 180], acc_antlers: ['accessory', 260], acc_valkyrie: ['accessory', 320],
  acc_exclusive_antlers: ['accessory', 0, 'code'],
  fx_aurora: ['effect', 140], fx_solar: ['effect', 160], fx_neon: ['effect', 130], fx_sakura: ['effect', 130], fx_prism: ['effect', 100],
  fx_exclusive_prism: ['effect', 0, 'code'],
  tag_vip: ['tag', 200], tag_nova: ['tag', 150], tag_og: ['tag', 180], tag_cyber: ['tag', 140], tag_eclipse: ['tag', 170],
  tag_mythic: ['tag', 0, 'code'],
  col_gold: ['color', 120], col_cyan: ['color', 100], col_violet: ['color', 110], col_emerald: ['color', 100],
  col_rose: ['color', 110], col_gradient: ['color', 250], col_exclusive_prism: ['color', 0, 'code']
};
// Promo codes: Lux plus items, once per account. Edit here to add or retire codes.
const PROMO_CODES = {
  LIMITED500: { lux: 500, items: ['tag_mythic', 'acc_exclusive_antlers', 'fx_exclusive_prism', 'col_exclusive_prism'],
    msg: 'LIMITED CODE REDEEMED: +500 Lux & ALL Exclusive Cosmetics (Mythic Tag, Antlers, Prism Halo & Gradient Color) unlocked!' },
  CHRISTMAS: { lux: 250, items: ['acc_santa'], msg: 'Redeemed CHRISTMAS: +250 Lux & Festive Santa Hat unlocked!' },
  SANTA: { lux: 150, items: ['acc_antlers'], msg: 'Redeemed SANTA: +150 Lux & Frost Reindeer Antlers unlocked!' },
  UPDATE: { lux: 200, items: ['fx_aurora'], msg: 'Redeemed UPDATE: +200 Lux & Aurora Ring unlocked!' },
  HOLIDAY: { lux: 200, items: [], msg: 'Redeemed HOLIDAY: +200 Lux!' },
  LUMEN: { lux: 100, items: [], msg: 'Redeemed LUMEN: +100 Lux!' }
};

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
const oops = (message, status = 400) => Object.assign(new Error(message), { expose: true, status });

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
const when = ms => new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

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
      CREATE TABLE IF NOT EXISTS owned (user_id TEXT NOT NULL, item TEXT NOT NULL, PRIMARY KEY (user_id, item));
      CREATE TABLE IF NOT EXISTS redeemed (user_id TEXT NOT NULL, code TEXT NOT NULL, PRIMARY KEY (user_id, code));
      CREATE TABLE IF NOT EXISTS mod_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT NOT NULL,
        action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT);
    `);
    this.addColumns('users', {
      role: "TEXT NOT NULL DEFAULT 'user'", banned: 'INTEGER NOT NULL DEFAULT 0', ban_reason: 'TEXT',
      timeout_until: 'INTEGER NOT NULL DEFAULT 0', timeout_reason: 'TEXT',
      lux: 'INTEGER NOT NULL DEFAULT ' + START_LUX, last_daily: 'INTEGER NOT NULL DEFAULT 0', equipped: "TEXT NOT NULL DEFAULT '{}'"
    });
    this.addColumns('messages', { role: "TEXT NOT NULL DEFAULT 'user'", cosmetics: "TEXT NOT NULL DEFAULT '{}'" });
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
    if (OWNER_IDS.length) this.sql.exec(`UPDATE users SET role = 'owner' WHERE id IN (${OWNER_IDS.map(() => '?').join(',')})`, ...OWNER_IDS);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.tickets = new Map();   // ticket -> {user, channel, until}
    this.hits = new Map();      // rate limits: key -> [timestamps]
  }

  addColumns(table, cols) {
    const have = new Set(this.sql.exec(`PRAGMA table_info(${table})`).toArray().map(c => c.name));
    for (const [name, def] of Object.entries(cols)) if (!have.has(name)) this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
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
    const POST = request.method === 'POST', GET = request.method === 'GET';
    try {
      if (route === 'ws') return this.join(request, url);
      if (POST && route === 'signup') return await this.signup(await this.body(request), ip);
      if (POST && route === 'login') return await this.login(await this.body(request), ip);

      const user = await this.who(request);
      if (!user) return fail('Sign in first.', 401);
      if (user.banned) return fail('This account is banned' + (user.ban_reason ? ': ' + user.ban_reason : '.'), 401);

      if (POST && route === 'logout') {
        this.sql.exec('DELETE FROM sessions WHERE token_hash = ?', await sha256(this.bearer(request)));
        return json({ ok: true });
      }
      if (POST && route === 'delete-account') return await this.deleteAccount(user, await this.body(request));
      if (GET && route === 'me') return json({ user: this.public(user) });
      if (GET && route === 'profile') return this.profile(url);
      if (GET && route === 'messages') return this.history(user, url);
      if (POST && route === 'messages') return this.post(user, await this.body(request));
      if (POST && route === 'delete-message') return this.deleteMessage(user, await this.body(request));
      if (POST && route === 'ticket') return this.ticket(user, await this.body(request));

      if (route.startsWith('mod/')) {
        if (RANK[user.role] < RANK.mod) return fail('Only moderators can do that.', 403);
        const what = route.slice(4);
        if (GET && what === 'list') return this.modList();
        if (GET && what === 'log') return json({ log: this.sql.exec('SELECT at, actor, action, target, detail FROM mod_log ORDER BY id DESC LIMIT 200').toArray() });
        const body = POST ? await this.body(request) : {};
        if (POST && what === 'timeout') return this.timeout(user, body);
        if (POST && what === 'ban') return this.ban(user, body);
        if (POST && what === 'unban') return this.unban(user, body);
        if (POST && what === 'role') return this.setRole(user, body);
        return fail('Not found', 404);
      }

      if (GET && route === 'wallet') return json({ wallet: this.wallet(user.id) });
      if (POST && route === 'wallet/daily') return this.daily(user);
      if (POST && route === 'wallet/redeem') return this.redeem(user, await this.body(request));
      if (POST && route === 'shop/buy') return this.buy(user, await this.body(request));
      if (POST && route === 'shop/equip') return this.equip(user, await this.body(request));
      return fail('Not found', 404);
    } catch (err) {
      return fail(err && err.expose ? err.message : 'Something went wrong. Try again.', err && err.status || 500);
    }
  }

  async body(request) {
    const text = await request.text();
    if (text.length > 20000) throw oops('Too much data.', 413);
    try { return JSON.parse(text || '{}'); } catch (e) { throw oops('Bad request.'); }
  }

  bearer(request) {
    const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '');
    return m ? m[1] : '';
  }

  async who(request) {
    const token = this.bearer(request);
    if (!token) return null;
    return this.sql.exec(
      `SELECT u.id, u.name, u.role, u.banned, u.ban_reason, u.timeout_until, u.timeout_reason, u.equipped
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, await sha256(token)
    ).toArray()[0] || null;
  }

  public(u) {
    const out = { id: u.id, username: u.name, role: u.role || 'user' };
    if (u.timeout_until > Date.now()) { out.timeoutUntil = u.timeout_until; out.timeoutReason = u.timeout_reason || ''; }
    return out;
  }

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
    if (this.limited('signup:' + ip, SIGNUPS_PER_HOUR, 3600e3)) return fail('Too many new accounts from here. Try again later.', 429);
    const key = name.toLowerCase();
    if (this.sql.exec('SELECT 1 FROM users WHERE name_key = ?', key).toArray().length) return fail('That username is already taken.', 409);
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const now = Date.now();
    const id = crypto.randomUUID();
    const role = OWNER_IDS.includes(id) ? 'owner' : 'user';
    // New accounts start with START_LUX; like before, the first daily reward comes a day later.
    this.sql.exec('INSERT INTO users (id, name, name_key, salt, hash, created, role, lux, last_daily) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, name, key, salt, await pbkdf2(password, salt), now, role, START_LUX, now);
    return this.startSession({ id, name, role, timeout_until: 0 });
  }

  async login(body, ip) {
    const key = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (this.limited('login:' + key, 10, 600e3) || this.limited('loginip:' + ip, 30, 600e3)) {
      return fail('Too many tries. Wait a few minutes and try again.', 429);
    }
    const row = this.sql.exec('SELECT * FROM users WHERE name_key = ?', key).toArray()[0];
    // Hash even when there's no such user, so both cases take the same time.
    const got = await pbkdf2(password, row ? row.salt : '00'.repeat(16));
    if (!row || !sameHex(got, row.hash)) return fail('Invalid username or password.', 401);
    if (row.banned) return fail('This account is banned' + (row.ban_reason ? ': ' + row.ban_reason : '.'), 403);
    return this.startSession(row);
  }

  // Deletes the account, its sign-ins, its Lux and items, and every message it posted. Needs the password again.
  async deleteAccount(user, body) {
    const row = this.sql.exec('SELECT salt, hash FROM users WHERE id = ?', user.id).toArray()[0];
    if (!row || !sameHex(await pbkdf2(String(body.password || ''), row.salt), row.hash)) return fail('Wrong password.', 403);
    this.purgeMessages(user.id);
    for (const t of ['sessions', 'owned', 'redeemed']) this.sql.exec(`DELETE FROM ${t} WHERE user_id = ?`, user.id);
    this.sql.exec('DELETE FROM users WHERE id = ?', user.id);
    return json({ ok: true });
  }

  profile(url) {
    const id = url.searchParams.get('id');
    const name = url.searchParams.get('name');
    let row;
    if (id) row = this.sql.exec('SELECT id, name, role FROM users WHERE id = ?', id).toArray()[0];
    else if (name) row = this.sql.exec('SELECT id, name, role FROM users WHERE name_key = ?', name.trim().toLowerCase()).toArray()[0];
    return json({ profile: row ? { id: row.id, username: row.name, role: row.role } : null });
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
    if (user.timeout_until > Date.now()) {
      return fail('You’re timed out until ' + when(user.timeout_until) + (user.timeout_reason ? ' (' + user.timeout_reason + ')' : '') + '.', 403);
    }
    const content = String(body.content || '').trim();
    if (!content) return fail('Type a message first.');
    if (content.length > MAX_TEXT) return fail('Messages can be at most ' + MAX_TEXT + ' characters.');
    if (channel === FRIEND_BUS) {
      // Friend requests: only about yourself.
      let p;
      try { p = JSON.parse(content); } catch (e) { return fail('Bad friend request.'); }
      if (!p || p.from_id !== user.id || p.from_username !== user.name || !['friend_request', 'friend_accept'].includes(p.event)
        || typeof p.to_id !== 'string' || !IS_ID.test(p.to_id)) return fail('Bad friend request.');
    }
    if (this.limited('msg:' + user.id, 8, 10e3)) return fail('You’re sending messages too fast. Slow down a little.', 429);

    const saved = this.sql.exec(
      'INSERT INTO messages (channel, user_id, username, content, type, created, role, cosmetics) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *',
      channel, user.id, user.name, content, 'text', Date.now(), user.role || 'user', user.equipped || '{}'
    ).toArray()[0];
    // Keep each room to its latest KEEP_PER_ROOM messages.
    if (saved.id % 50 === 0) {
      this.sql.exec('DELETE FROM messages WHERE channel = ? AND id <= (SELECT id FROM messages WHERE channel = ? ORDER BY id DESC LIMIT 1 OFFSET ?)',
        channel, channel, KEEP_PER_ROOM);
    }
    const message = row(saved);
    this.broadcast(channel, { event: 'INSERT', new: message });
    return json({ message });
  }

  broadcast(channel, payload) {
    const live = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets(channel)) { try { ws.send(live); } catch (e) {} }
  }

  deleteMessage(user, body) {
    const msg = this.sql.exec('SELECT m.id, m.channel, m.user_id, m.username, m.content, u.role AS author_role FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?',
      Number(body.id) || 0).toArray()[0];
    if (!msg) return fail('That message is already gone.', 404);
    const own = msg.user_id === user.id;
    if (!own) {
      if (RANK[user.role] < RANK.mod) return fail('You can only delete your own messages.', 403);
      if (RANK[msg.author_role || 'user'] >= RANK[user.role]) return fail('You can’t delete messages from someone of your rank or higher.', 403);
      this.log(user, 'delete message', msg.username, '#' + msg.channel + ': ' + msg.content.slice(0, 200));
    }
    this.sql.exec('DELETE FROM messages WHERE id = ?', msg.id);
    this.broadcast(msg.channel, { event: 'DELETE', old: { id: msg.id, channel: msg.channel } });
    return json({ ok: true });
  }

  purgeMessages(userId) {
    const gone = this.sql.exec('SELECT id, channel FROM messages WHERE user_id = ?', userId).toArray();
    this.sql.exec('DELETE FROM messages WHERE user_id = ?', userId);
    for (const m of gone) this.broadcast(m.channel, { event: 'DELETE', old: { id: m.id, channel: m.channel } });
    return gone.length;
  }

  // Moderation ---------------------------------------------------------------------------------------------

  target(actor, ref) {
    ref = String(ref || '').trim().replace(/^@/, '');
    const t = IS_ID.test(ref)
      ? this.sql.exec('SELECT id, name, role, banned FROM users WHERE id = ?', ref).toArray()[0]
      : this.sql.exec('SELECT id, name, role, banned FROM users WHERE name_key = ?', ref.toLowerCase()).toArray()[0];
    if (!t) throw oops('No user called "' + ref + '".', 404);
    if (t.id === actor.id) throw oops('You can’t do that to yourself.', 400);
    if (RANK[t.role] >= RANK[actor.role]) throw oops(t.name + ' is ' + (t.role === 'owner' ? 'an owner' : 'a moderator') + '; you can’t do that to them.', 403);
    return t;
  }

  log(actor, action, target, detail) {
    this.sql.exec('INSERT INTO mod_log (at, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)', Date.now(), actor.name, action, target, detail || '');
    this.sql.exec('DELETE FROM mod_log WHERE id <= (SELECT id FROM mod_log ORDER BY id DESC LIMIT 1 OFFSET 1000)');
  }

  timeout(actor, body) {
    const t = this.target(actor, body.user);
    const minutes = Math.max(0, Math.min(43200, Math.round(Number(body.minutes) || 0)));
    const reason = String(body.reason || '').trim().slice(0, 200);
    const until = minutes ? Date.now() + minutes * 60e3 : 0;
    this.sql.exec('UPDATE users SET timeout_until = ?, timeout_reason = ? WHERE id = ?', until, minutes ? reason : null, t.id);
    this.log(actor, minutes ? 'timeout' : 'end timeout', t.name, minutes ? minutes + ' min' + (reason ? ' — ' + reason : '') : '');
    return json({ ok: true, message: minutes ? t.name + ' is timed out until ' + when(until) + '.' : t.name + '’s timeout is lifted.' });
  }

  ban(actor, body) {
    const t = this.target(actor, body.user);
    const reason = String(body.reason || '').trim().slice(0, 200);
    this.sql.exec('UPDATE users SET banned = 1, ban_reason = ? WHERE id = ?', reason || null, t.id);
    this.sql.exec('DELETE FROM sessions WHERE user_id = ?', t.id);
    // Their open pages: tell them, then hang up.
    const notice = JSON.stringify({ event: 'SIGNED_OUT', reason: 'This account is banned' + (reason ? ': ' + reason : '.') });
    for (const ws of this.ctx.getWebSockets()) {
      try { if ((ws.deserializeAttachment() || {}).user === t.id) { ws.send(notice); ws.close(4003, 'banned'); } } catch (e) {}
    }
    const purged = body.purge ? this.purgeMessages(t.id) : 0;
    this.log(actor, 'ban', t.name, (reason || '') + (body.purge ? ' (deleted ' + purged + ' messages)' : ''));
    return json({ ok: true, message: t.name + ' is banned' + (body.purge ? ' and ' + purged + ' of their messages were deleted' : '') + '.' });
  }

  unban(actor, body) {
    const t = this.target(actor, body.user);
    if (!t.banned) return fail(t.name + ' isn’t banned.');
    this.sql.exec('UPDATE users SET banned = 0, ban_reason = NULL WHERE id = ?', t.id);
    this.log(actor, 'unban', t.name, '');
    return json({ ok: true, message: t.name + ' is unbanned.' });
  }

  setRole(actor, body) {
    if (actor.role !== 'owner') return fail('Only the owner can add or remove moderators.', 403);
    const role = body.role === 'mod' ? 'mod' : 'user';
    const t = this.target(actor, body.user);
    this.sql.exec('UPDATE users SET role = ? WHERE id = ?', role, t.id);
    this.log(actor, role === 'mod' ? 'make moderator' : 'remove moderator', t.name, '');
    return json({ ok: true, message: role === 'mod' ? t.name + ' is now a moderator.' : t.name + ' is no longer a moderator.' });
  }

  modList() {
    const now = Date.now();
    return json({
      mods: this.sql.exec("SELECT name, role FROM users WHERE role IN ('mod', 'owner') ORDER BY role DESC, name_key").toArray().map(r => ({ username: r.name, role: r.role })),
      banned: this.sql.exec('SELECT name, ban_reason FROM users WHERE banned = 1 ORDER BY name_key').toArray().map(r => ({ username: r.name, reason: r.ban_reason || '' })),
      timedOut: this.sql.exec('SELECT name, timeout_until, timeout_reason FROM users WHERE timeout_until > ? ORDER BY timeout_until', now).toArray()
        .map(r => ({ username: r.name, until: r.timeout_until, reason: r.timeout_reason || '' }))
    });
  }

  // Lux and the shop -----------------------------------------------------------------------------------------

  wallet(userId) {
    const u = this.sql.exec('SELECT lux, last_daily, equipped FROM users WHERE id = ?', userId).toArray()[0];
    let equipped = {};
    try { equipped = JSON.parse(u.equipped || '{}'); } catch (e) {}
    return {
      lux: u.lux,
      lastDailyClaim: u.last_daily,
      nextDailyAt: u.last_daily + DAY_MS,
      dailyAmount: DAILY_LUX,
      owned: this.sql.exec('SELECT item FROM owned WHERE user_id = ?', userId).toArray().map(r => r.item),
      equipped: Object.fromEntries(SLOTS.map(s => [s, equipped[s] || null])),
      redeemed: this.sql.exec('SELECT code FROM redeemed WHERE user_id = ?', userId).toArray().map(r => r.code)
    };
  }

  daily(user) {
    const u = this.sql.exec('SELECT last_daily FROM users WHERE id = ?', user.id).toArray()[0];
    const now = Date.now();
    if (now - u.last_daily < DAY_MS) return json({ error: 'Your next daily Lux is ready at ' + when(u.last_daily + DAY_MS) + '.', wallet: this.wallet(user.id) }, 409);
    this.sql.exec('UPDATE users SET lux = lux + ?, last_daily = ? WHERE id = ?', DAILY_LUX, now, user.id);
    return json({ message: '+' + DAILY_LUX + ' Lux!', wallet: this.wallet(user.id) });
  }

  redeem(user, body) {
    const code = String(body.code || '').trim().toUpperCase();
    if (this.limited('redeem:' + user.id, 10, 600e3)) return fail('Too many tries. Wait a few minutes.', 429);
    const reward = PROMO_CODES[code];
    if (!reward) return fail('Invalid or expired promo code.', 404);
    if (this.sql.exec('SELECT 1 FROM redeemed WHERE user_id = ? AND code = ?', user.id, code).toArray().length) {
      return json({ error: 'You already redeemed this code!', wallet: this.wallet(user.id) }, 409);
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('INSERT INTO redeemed (user_id, code) VALUES (?, ?)', user.id, code);
      this.sql.exec('UPDATE users SET lux = lux + ? WHERE id = ?', reward.lux, user.id);
      for (const item of reward.items) this.sql.exec('INSERT OR IGNORE INTO owned (user_id, item) VALUES (?, ?)', user.id, item);
    });
    return json({ message: reward.msg, wallet: this.wallet(user.id) });
  }

  buy(user, body) {
    const id = String(body.item || '');
    const item = CATALOG[id];
    if (!item) return fail('No such item.', 404);
    if (item[2] === 'code') return fail('That item only comes from a promo code.', 403);
    if (this.sql.exec('SELECT 1 FROM owned WHERE user_id = ? AND item = ?', user.id, id).toArray().length) return fail('You already own that.', 409);
    const lux = this.sql.exec('SELECT lux FROM users WHERE id = ?', user.id).toArray()[0].lux;
    if (lux < item[1]) {
      return json({ error: `Not enough Lux! You need ✦ ${item[1]} Lux (you have ✦ ${lux} Lux). Claim your daily +${DAILY_LUX} Lux!`, wallet: this.wallet(user.id) }, 402);
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('UPDATE users SET lux = lux - ? WHERE id = ?', item[1], user.id);
      this.sql.exec('INSERT INTO owned (user_id, item) VALUES (?, ?)', user.id, id);
      this.setEquipped(user.id, eq => { eq[item[0]] = id; });
    });
    return json({ wallet: this.wallet(user.id) });
  }

  equip(user, body) {
    if (body.clear) {
      this.setEquipped(user.id, eq => { for (const s of SLOTS) eq[s] = null; });
      return json({ wallet: this.wallet(user.id) });
    }
    const slot = String(body.category || '');
    if (!SLOTS.includes(slot)) return fail('No such slot.');
    const id = body.item == null ? null : String(body.item);
    if (id !== null) {
      if (!CATALOG[id] || CATALOG[id][0] !== slot) return fail('That item doesn’t go there.');
      if (!this.sql.exec('SELECT 1 FROM owned WHERE user_id = ? AND item = ?', user.id, id).toArray().length) return fail('You don’t own that yet.', 403);
    }
    this.setEquipped(user.id, eq => { eq[slot] = id; });
    return json({ wallet: this.wallet(user.id) });
  }

  setEquipped(userId, change) {
    let eq = {};
    try { eq = JSON.parse(this.sql.exec('SELECT equipped FROM users WHERE id = ?', userId).toArray()[0].equipped || '{}'); } catch (e) {}
    change(eq);
    const clean = Object.fromEntries(SLOTS.filter(s => eq[s]).map(s => [s, eq[s]]));
    this.sql.exec('UPDATE users SET equipped = ? WHERE id = ?', JSON.stringify(clean), userId);
  }

  // WebSockets -------------------------------------------------------------------------------------------------

  // WebSockets can't send an Authorization header, so the page first asks for a one-time ticket.
  ticket(user, body) {
    const channel = this.room(user, body.channel);
    if (!channel) return fail('You can’t open that room.', 403);
    const now = Date.now();
    for (const [k, t] of this.tickets) if (t.until < now) this.tickets.delete(k);
    const ticket = randomToken();
    this.tickets.set(ticket, { user: user.id, channel, until: now + 30e3 });
    return json({ ticket });
  }

  join(request, url) {
    if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return fail('WebSocket only.', 426);
    const t = this.tickets.get(url.searchParams.get('ticket') || '');
    this.tickets.delete(url.searchParams.get('ticket') || '');
    if (!t || t.until < Date.now()) return fail('Ticket expired. Reconnect.', 401);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [t.channel]);
    pair[1].serializeAttachment({ user: t.user, channel: t.channel });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage() { /* the page only listens; "ping" is answered automatically */ }
  webSocketClose(ws, code) { try { ws.close(code >= 3000 && code < 5000 ? code : 1000, 'bye'); } catch (e) {} }
}

// A message as Lumen's chat code expects it (Supabase's chat_messages columns), plus the sender's role and the
// cosmetics they had on when they sent it.
function row(r) {
  let cosmetics = {};
  try { cosmetics = JSON.parse(r.cosmetics || '{}'); } catch (e) {}
  return {
    id: r.id, channel: r.channel, user_id: r.user_id, username: r.username, content: r.content,
    type: r.type, party_id: null, created_at: new Date(r.created).toISOString(), role: r.role || 'user', cosmetics
  };
}

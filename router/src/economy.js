/* More ways to earn and spend Lux (the wallet, shop and gifts are in chat.js). `o` is the LumenChat object.
 *
 * Streak rewards   a one-time bonus on top of the daily Lux when a daily streak reaches each STREAK_REWARDS day. A new
 *                  streak earns them again.
 * Daily quests     three a day per account, one from each QUESTS group, picked from the account id and the UTC date. The
 *                  server counts them as things happen (questHit) and pays at once, plus QUEST_BONUS for all three. Playing a
 *                  game is the only one the page has to report; the server checks that enough time passed.
 * The rotating shop  WEEKLY: one set of items a week, from Monday 00:00 UTC. CATALOG marks them 'weekly'.
 * Lux drops        the owner drops Lux in one of Lumen Official's channels (a message of type 'drop'); the first people to
 *                  click get some each. It's new Lux, like the owner's free gifts.
 * Trades           one person offers items, or Lux, for the other's. Nothing is held while an offer waits: accepting checks that
 *                  both still have everything, then swaps it all at once. An offer can't be changed, only cancelled.
 *                  Whoever made the offer pays the fee, half to the owner and half to Lumen_official.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' }
});
const fail = (message, status = 400) => json({ error: message }, status);
const num = n => Number(n).toLocaleString('en-US');

// Streak rewards -----------------------------------------------------------------------------------------------

export const STREAK_REWARDS = [[5, 100], [10, 200], [20, 400], [30, 750], [50, 1250], [100, 3000]];
// What a streak of `streak` days earns now, when rewards up to day `paid` were already given.
export function streakReward(streak, paid) {
  return STREAK_REWARDS.filter(([day]) => day <= streak && day > paid).reduce((n, [, lux]) => n + lux, 0);
}
export function nextStreakReward(streak) {
  const next = STREAK_REWARDS.find(([day]) => day > streak);
  return next ? { day: next[0], lux: next[1] } : null;
}

// The rotating shop ----------------------------------------------------------------------------------------------

export const WEEKLY = [
  ['acc_snowcap', 'fx_frost', 'col_glacier', 'tag_frosty'],
  ['acc_tophat', 'fx_royal', 'col_sunset', 'tag_boss'],
  ['acc_bunny', 'fx_toxic', 'col_toxic', 'tag_gamer']
];
export function weeklyShop(now = Date.now()) {
  const week = Math.floor((now / DAY_MS + 3) / 7);   // 1970-01-01 was a Thursday
  return { items: WEEKLY[week % WEEKLY.length], ends: ((week + 1) * 7 - 3) * DAY_MS };
}

// Daily quests -----------------------------------------------------------------------------------------------------

const QUEST_BONUS = 50;
const QUESTS = [
  [{ id: 'chat5', kind: 'chat', goal: 5, lux: 20, text: 'Send 5 messages in Lumen Official' },
    { id: 'chat10', kind: 'chat', goal: 10, lux: 30, text: 'Send 10 messages in Lumen Official' },
    { id: 'reply2', kind: 'reply', goal: 2, lux: 25, text: 'Reply to 2 messages from other people' }],
  [{ id: 'react3', kind: 'react', goal: 3, lux: 20, text: 'React to 3 messages from other people' },
    { id: 'ai1', kind: 'ai', goal: 1, lux: 15, text: 'Ask Lumen AI a question' },
    { id: 'board1', kind: 'board', goal: 1, lux: 10, text: 'Check the leaderboard' }],
  [{ id: 'play5', kind: 'play', goal: 1, minutes: 5, lux: 25, text: 'Play a game for 5 minutes' },
    { id: 'play15', kind: 'play', goal: 1, minutes: 15, lux: 40, text: 'Play a game for 15 minutes' }]
];
const dayOf = ms => new Date(ms).toISOString().slice(0, 10);

export function questsFor(userId, day) {
  return QUESTS.map((group, g) => {
    let h = 2166136261;   // FNV-1a
    for (const c of day + ':' + g + ':' + userId) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
    h = (h ^ (h >>> 15)) >>> 0;
    return group[h % group.length];
  });
}

function questState(o, userId) {
  const day = dayOf(Date.now()), r = o.sql.exec('SELECT day, data FROM quests WHERE user_id = ?', userId).toArray()[0];
  let s = null;
  if (r && r.day === day) { try { s = JSON.parse(r.data); } catch (e) {} }
  return { day, s: s || { n: {}, seen: [], bonus: false, start: 0 } };
}
function questSave(o, userId, day, s) {
  o.sql.exec('INSERT INTO quests (user_id, day, data) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET day = excluded.day, data = excluded.data',
    userId, day, JSON.stringify(s));
}

export function questView(o, userId, state) {
  const { day, s } = state || questState(o, userId);
  return {
    day, ends: Date.parse(day + 'T00:00:00Z') + DAY_MS, bonus: QUEST_BONUS, bonusDone: s.bonus,
    list: questsFor(userId, day).map(q => {
      const have = Math.min(q.goal, s.n[q.id] || 0);
      return { id: q.id, kind: q.kind, text: q.text, goal: q.goal, have, lux: q.lux, done: have >= q.goal, ...(q.minutes ? { minutes: q.minutes } : {}) };
    })
  };
}

// Something a quest may count happened. key: count each one (a message, say) once.
export function questHit(o, userId, kind, key) {
  const state = questState(o, userId), { day, s } = state, list = questsFor(userId, day);
  const q = list.find(x => x.kind === kind);
  if (!q || (s.n[q.id] || 0) >= q.goal) return;
  if (key != null) {
    if (s.seen.includes(key)) return;
    s.seen.push(key);
  }
  s.n[q.id] = (s.n[q.id] || 0) + 1;
  const done = s.n[q.id] >= q.goal;
  let lux = done ? q.lux : 0, bonus = 0;
  if (done && !s.bonus && list.every(x => (s.n[x.id] || 0) >= x.goal)) { s.bonus = true; bonus = QUEST_BONUS; lux += bonus; }
  o.ctx.storage.transactionSync(() => {
    questSave(o, userId, day, s);
    if (lux) o.sql.exec('UPDATE users SET lux = lux + ? WHERE id = ?', lux, userId);
  });
  o.tellUser(userId, { event: 'QUEST', done: done ? { id: q.id, text: q.text, lux: q.lux } : null, bonus,
    lux: o.sql.exec('SELECT lux FROM users WHERE id = ?', userId).one().lux, quests: questView(o, userId, state) });
}

// The page says a game was opened (start), and later that it has been open long enough.
export function questPlay(o, user, body) {
  if (o.limited('play:' + user.id, 20, 600e3)) return fail('Too many tries. Wait a few minutes.', 429);
  const { day, s } = questState(o, user.id), q = questsFor(user.id, day).find(x => x.kind === 'play');
  if (q && (s.n[q.id] || 0) < q.goal) {
    if (body.start) { s.start = Date.now(); questSave(o, user.id, day, s); }
    else if (!s.start || Date.now() - s.start < q.minutes * 60e3 - 5000) return fail('Keep playing a little longer.', 409);
    else questHit(o, user.id, 'play');
  }
  return json({ wallet: o.wallet(user.id) });
}

// Lux drops --------------------------------------------------------------------------------------------------------

const DROP_LUX = 10000, DROP_SPOTS = 100, DROP_TOTAL = 100000;
const DROP_MIN_AGE = DAY_MS;      // how old an account must be to take from a drop (so new accounts can't be made for it)
const DROP_FOR = DAY_MS;          // how long a drop stays open

export function dropView(o, messageId) {
  const d = o.sql.exec('SELECT * FROM drops WHERE message_id = ?', messageId).toArray()[0];
  if (!d) return null;
  const got = o.sql.exec(`SELECT c.user_id AS id, COALESCE(u.display_name, u.name) AS name FROM drop_claims c LEFT JOIN users u ON u.id = c.user_id
    WHERE c.message_id = ? ORDER BY c.at`, messageId).toArray();
  return { lux: d.lux, spots: d.spots, left: Math.max(0, d.spots - got.length), ends: d.created + DROP_FOR, got };
}

export function dropMake(o, user, body) {
  if (user.role !== 'owner') return fail('Only the owner can drop Lux.', 403);
  const room = o.room(user, body.channel);
  if (!room || room.special) return fail('Lux drops only go in Lumen Official’s channels.');
  const lux = Number(body.lux), spots = Number(body.spots);
  if (!Number.isInteger(lux) || lux < 1 || lux > DROP_LUX) return fail('Pick a whole number of Lux from 1 to ' + num(DROP_LUX) + ' for each person.');
  if (!Number.isInteger(spots) || spots < 1 || spots > DROP_SPOTS) return fail('Pick from 1 to ' + DROP_SPOTS + ' people.');
  if (lux * spots > DROP_TOTAL) return fail('A drop can give at most ' + num(DROP_TOTAL) + ' Lux in all.');
  if (o.limited('drop:' + user.id, 10, 60e3)) return fail('That’s a lot of drops. Wait a minute.', 429);
  const now = Date.now(), text = 'dropped ✦ ' + num(lux) + ' Lux ' + (spots === 1 ? 'for the first person' : 'each for the first ' + spots + ' people');
  let id = 0;
  o.ctx.storage.transactionSync(() => {
    id = o.sql.exec("INSERT INTO messages (channel, user_id, username, content, type, created, role, cosmetics) VALUES (?, ?, ?, ?, 'drop', ?, ?, ?) RETURNING id",
      room.id, user.id, user.name, text, now, user.role, user.equipped || '{}').one().id;
    o.sql.exec('INSERT INTO drops (message_id, lux, spots, created) VALUES (?, ?, ?, ?)', id, lux, spots, now);
    o.sql.exec('DELETE FROM drops WHERE message_id NOT IN (SELECT id FROM messages)');
    o.sql.exec('DELETE FROM drop_claims WHERE message_id NOT IN (SELECT message_id FROM drops)');
  });
  o.log(user, 'drop lux', '#' + room.name, num(lux) + ' Lux for ' + spots);
  const message = o.messageRow(id);
  o.broadcast(room.id, { event: 'INSERT', new: message });
  return json({ message });
}

export function dropClaim(o, user, body) {
  const id = Number(body.id) || 0;
  const msg = o.sql.exec("SELECT channel FROM messages WHERE id = ? AND type = 'drop'", id).toArray()[0], drop = msg && dropView(o, id);
  if (!drop) return fail('That drop is gone.', 404);
  if (!o.room(user, msg.channel)) return fail('You can’t open that channel.', 403);
  if (o.limited('claim:' + user.id, 20, 60e3)) return fail('Too many tries. Wait a minute.', 429);
  if (user.timeout_until > Date.now()) return fail('You’re timed out, so you can’t get this one.', 403);
  if (user.role === 'owner') return fail('Drops are for everyone else.', 403);
  const created = o.sql.exec('SELECT created FROM users WHERE id = ?', user.id).one().created;
  if (Date.now() < created + DROP_MIN_AGE) return fail('New accounts can get Lux drops a day after they’re made.', 403);
  if (drop.got.some(p => p.id === user.id)) return fail('You already got this one.', 409);
  if (!drop.left) return json({ error: 'Too late, it’s all gone.', drop }, 410);
  if (Date.now() > drop.ends) return json({ error: 'This drop is over.', drop }, 410);
  o.ctx.storage.transactionSync(() => {
    o.sql.exec('INSERT INTO drop_claims (message_id, user_id, at) VALUES (?, ?, ?)', id, user.id, Date.now());
    o.sql.exec('UPDATE users SET lux = lux + ? WHERE id = ?', drop.lux, user.id);
  });
  const now = dropView(o, id);
  o.broadcast(msg.channel, { event: 'DROP', message_id: id, drop: now });
  return json({ message: 'You got ✦ ' + num(drop.lux) + ' Lux!', drop: now, wallet: o.wallet(user.id) });
}

// Trades -----------------------------------------------------------------------------------------------------------

const TRADE_ITEMS = 8;                  // the most items on one side
const TRADE_LUX = 10000;                // the most Lux in a trade
const TRADE_OPEN = 10;                  // offers one person can have waiting
const TRADE_FOR = 3 * DAY_MS;           // how long an offer waits
const TRADE_MIN_AGE = 3 * DAY_MS;       // how old both accounts must be (the same as for gifts)
const FEE_MIN = 10, FEE_PART = 0.05;
export const tradeFee = lux => Math.max(FEE_MIN, 2 * Math.ceil(lux * FEE_PART / 2 - 1e-9));   // always even, so it splits in two

// Who gets the fee: [[account id, share], ...]. Lumen_official's id is kept the first time it's found, so nobody can take its
// half by signing up with the name later: an account found after that first look counts only if the owner gave it a role.
export function feeTo(o, ownerId) {
  const kept = o.sql.exec("SELECT v FROM meta WHERE k = 'fee-official'").toArray()[0];
  let id = kept ? kept.v : '';
  if (id && !o.sql.exec('SELECT 1 FROM users WHERE id = ?', id).toArray().length) id = '';
  if (!id) {
    const u = o.sql.exec("SELECT id, role FROM users WHERE name_key = 'lumen_official'").toArray()[0];
    if (u && (!kept || u.role !== 'member')) id = u.id;
    if (!kept || id) o.sql.exec("INSERT INTO meta (k, v) VALUES ('fee-official', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", id);
  }
  return id && id !== ownerId ? [[ownerId, 0.5], [id, 0.5]] : [[ownerId, 1]];
}

const personRow = (o, id) => o.sql.exec('SELECT id, name, display_name, avatar, lux, banned, created, role FROM users WHERE id = ?', id).toArray()[0];
const personView = u => u && { id: u.id, username: u.name, displayName: u.display_name || null, avatar: u.avatar || null };
const canTrade = (catalog, item) => Object.hasOwn(catalog, item) && catalog[item][2] !== 'code';
const itemsOf = (o, catalog, id) => o.sql.exec('SELECT item FROM owned WHERE user_id = ?', id).toArray().map(r => r.item).filter(i => canTrade(catalog, i));
const youngUntil = u => u.role === 'owner' ? 0 : u.created + TRADE_MIN_AGE;

function tradeView(o, t) {
  return { id: t.id, from: personView(personRow(o, t.from_id)), to: personView(personRow(o, t.to_id)), give: JSON.parse(t.give), get: JSON.parse(t.get),
    giveLux: t.give_lux, getLux: t.get_lux, fee: t.fee, at: t.at, ends: t.at + TRADE_FOR, status: t.status, doneAt: t.done };
}

export function tradesWaiting(o, userId) {
  return o.sql.exec("SELECT COUNT(*) AS n FROM trades WHERE to_id = ? AND status = 'open' AND at > ?", userId, Date.now() - TRADE_FOR).one().n;
}

function tradeLists(o, user, ownerId) {
  const since = Date.now() - TRADE_FOR, view = t => tradeView(o, t), to = feeTo(o, ownerId);
  const out = {
    incoming: o.sql.exec("SELECT * FROM trades WHERE to_id = ? AND status = 'open' AND at > ? ORDER BY id DESC", user.id, since).toArray().map(view),
    outgoing: o.sql.exec("SELECT * FROM trades WHERE from_id = ? AND status = 'open' AND at > ? ORDER BY id DESC", user.id, since).toArray().map(view),
    past: o.sql.exec(`SELECT * FROM (SELECT * FROM trades WHERE to_id = ? AND status = 'done' UNION SELECT * FROM trades WHERE from_id = ? AND status = 'done')
      ORDER BY done DESC LIMIT 10`, user.id, user.id).toArray().map(view),
    fee: { min: FEE_MIN, part: FEE_PART, to: to.map(([id]) => (personRow(o, id) || {}).name).filter(Boolean) },
    max: { items: TRADE_ITEMS, lux: TRADE_LUX }, canTradeAt: youngUntil(personRow(o, user.id)), wallet: o.wallet(user.id)
  };
  if (user.role === 'owner') out.fees = Number((o.sql.exec("SELECT v FROM meta WHERE k = 'fees-taken'").toArray()[0] || {}).v || 0);
  return out;
}

function findPerson(o, user, ref) {
  ref = String(ref || '').trim().replace(/^@/, '').toLowerCase();
  if (!ref) return fail('Who do you want to trade with?');
  const r = o.sql.exec('SELECT id FROM users WHERE name_key = ?', ref).toArray()[0], u = r && personRow(o, r.id);
  if (!u) return fail('There’s no account called "' + ref + '".', 404);
  if (u.id === user.id) return fail('You can’t trade with yourself.');
  if (u.banned) return fail(u.name + ' is banned, so they can’t trade.', 403);
  if (youngUntil(u) > Date.now()) return fail(u.name + '’s account is too new to trade. Accounts can trade 3 days after they’re made.', 403);
  return u;
}

export function trades(o, user, action, url, body, catalog, ownerId) {
  if (action === 'list') return json(tradeLists(o, user, ownerId));
  if (action === 'with') {
    if (o.limited('tradewith:' + user.id, 40, 60e3)) return fail('Too many tries. Wait a minute.', 429);
    const them = findPerson(o, user, url.searchParams.get('name'));
    if (them instanceof Response) return them;
    return json({ person: personView(them), items: itemsOf(o, catalog, them.id) });
  }
  if (action === 'offer') {
    const mine = personRow(o, user.id);
    if (youngUntil(mine) > Date.now()) return fail('New accounts can trade 3 days after they’re made.', 403);
    const them = findPerson(o, user, body.to);
    if (them instanceof Response) return them;
    const clean = v => [...new Set((Array.isArray(v) ? v : []).map(String))];
    const give = clean(body.give), get = clean(body.get), giveLux = Number(body.giveLux || 0), getLux = Number(body.getLux || 0);
    for (const n of [giveLux, getLux]) if (!Number.isInteger(n) || n < 0 || n > TRADE_LUX) return fail('Lux in a trade is a whole number up to ' + num(TRADE_LUX) + '.');
    if (giveLux && getLux) return fail('Only one side can add Lux.');
    if (give.length > TRADE_ITEMS || get.length > TRADE_ITEMS) return fail('At most ' + TRADE_ITEMS + ' items on each side.');
    if (!give.length && !giveLux) return fail('Pick something to give.');
    if (!get.length && !getLux) return fail('Pick something to get.');
    if ([...give, ...get].some(i => !canTrade(catalog, i))) return fail('Items that only come from codes can’t be traded.');
    const fee = tradeFee(giveLux + getLux), why = tradeProblem(o, { from_id: user.id, to_id: them.id, give, get, give_lux: giveLux, get_lux: getLux, fee }, user.id, catalog);
    if (why) return fail(why, 409);
    const waiting = o.sql.exec("SELECT COUNT(*) AS n FROM trades WHERE from_id = ? AND status = 'open' AND at > ?", user.id, Date.now() - TRADE_FOR).one().n;
    if (waiting >= TRADE_OPEN) return fail('You have ' + TRADE_OPEN + ' offers waiting. Cancel one first.', 409);
    if (o.limited('trade:' + user.id, 10, 600e3)) return fail('That’s a lot of offers. Wait a few minutes.', 429);
    o.sql.exec('DELETE FROM trades WHERE at < ?', Date.now() - 30 * DAY_MS);
    const t = o.sql.exec(`INSERT INTO trades (from_id, to_id, give, get, give_lux, get_lux, fee, status, at, done) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, 0) RETURNING *`,
      user.id, them.id, JSON.stringify(give), JSON.stringify(get), giveLux, getLux, fee, Date.now()).one();
    o.tellUser(them.id, { event: 'TRADE', what: 'offer', by: user.display_name || user.name, waiting: tradesWaiting(o, them.id) });
    return json({ message: 'Offer sent to ' + them.name + '. They have 3 days to answer.', id: t.id, ...tradeLists(o, user, ownerId) });
  }
  if (action === 'answer') {
    const t = o.sql.exec("SELECT * FROM trades WHERE id = ? AND status = 'open' AND at > ?", Number(body.id) || 0, Date.now() - TRADE_FOR).toArray()[0];
    const mine = t && t.from_id === user.id, theirs = t && t.to_id === user.id;
    if (!mine && !theirs) return json({ error: 'That offer is gone.', ...tradeLists(o, user, ownerId) }, 404);
    const say = what => o.tellUser(mine ? t.to_id : t.from_id, { event: 'TRADE', what, by: user.display_name || user.name, waiting: tradesWaiting(o, mine ? t.to_id : t.from_id) });
    if (body.answer === 'cancel' && mine || body.answer === 'decline' && theirs) {
      o.sql.exec('DELETE FROM trades WHERE id = ?', t.id);
      say(mine ? 'cancelled' : 'declined');
      return json({ message: mine ? 'Offer cancelled.' : 'Offer declined.', ...tradeLists(o, user, ownerId) });
    }
    if (body.answer !== 'accept' || !theirs) return fail('You can’t do that with this offer.', 403);
    const deal = { ...t, give: JSON.parse(t.give), get: JSON.parse(t.get) }, why = tradeProblem(o, deal, user.id, catalog);
    if (why) return json({ error: why, ...tradeLists(o, user, ownerId) }, 409);
    const lux = (id, n) => { if (n) o.sql.exec('UPDATE users SET lux = lux + ? WHERE id = ?', n, id); };
    const move = (items, from, to) => { for (const i of items) {
      o.sql.exec('DELETE FROM owned WHERE user_id = ? AND item = ?', from, i);
      o.sql.exec('INSERT INTO owned (user_id, item) VALUES (?, ?)', to, i);
    } };
    o.ctx.storage.transactionSync(() => {
      move(deal.give, t.from_id, t.to_id);
      move(deal.get, t.to_id, t.from_id);
      lux(t.from_id, t.get_lux - t.give_lux - t.fee);
      lux(t.to_id, t.give_lux - t.get_lux);
      for (const [id, part] of feeTo(o, ownerId)) lux(id, t.fee * part);
      o.sql.exec("INSERT INTO meta (k, v) VALUES ('fees-taken', ?) ON CONFLICT (k) DO UPDATE SET v = CAST(v AS INTEGER) + ?", String(t.fee), t.fee);
      o.sql.exec("UPDATE trades SET status = 'done', done = ? WHERE id = ?", Date.now(), t.id);
    });
    // Nobody keeps wearing something they traded away.
    for (const [id, gone] of [[t.from_id, deal.give], [t.to_id, deal.get]]) {
      let worn = {};
      try { worn = JSON.parse(o.sql.exec('SELECT equipped FROM users WHERE id = ?', id).one().equipped || '{}'); } catch (e) {}
      if (Object.values(worn).some(i => gone.includes(i))) o.setEquipped(id, eq => { for (const k of Object.keys(eq)) if (gone.includes(eq[k])) eq[k] = null; });
    }
    say('accepted');
    return json({ message: 'Trade done!', ...tradeLists(o, user, ownerId) });
  }
  return fail('Not found', 404);
}

// Why a trade can't happen right now, as told to `reader`; null when it can.
function tradeProblem(o, t, reader, catalog) {
  const from = personRow(o, t.from_id), to = personRow(o, t.to_id);
  if (!from || from.banned || !to || to.banned) return 'That person can’t trade anymore.';
  if (Math.max(youngUntil(from), youngUntil(to)) > Date.now()) return 'Both accounts must be at least 3 days old to trade.';
  const you = u => u.id === reader, has = { [from.id]: new Set(itemsOf(o, catalog, from.id)), [to.id]: new Set(itemsOf(o, catalog, to.id)) };
  for (const [items, a, b] of [[t.give, from, to], [t.get, to, from]]) for (const i of items) {
    if (!has[a.id].has(i)) return (you(a) ? 'You don’t' : a.name + ' doesn’t') + ' have one of those items anymore.';
    if (has[b.id].has(i)) return (you(b) ? 'You already have' : b.name + ' already has') + ' one of those items.';
  }
  if (from.lux + t.get_lux - t.give_lux - t.fee < 0) return you(from) ? 'You need ✦ ' + num(t.give_lux + t.fee) + ' Lux for this, with the ✦ ' + num(t.fee) + ' fee. You have ✦ ' + num(from.lux) + '.' : from.name + ' doesn’t have enough Lux for this right now.';
  if (to.lux < t.get_lux) return you(to) ? 'You need ✦ ' + num(t.get_lux) + ' Lux for this. You have ✦ ' + num(to.lux) + '.' : to.name + ' doesn’t have that much Lux right now.';
  return null;
}

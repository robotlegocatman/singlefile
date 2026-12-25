/* Lumen's chat server: accounts, channels, roles and permissions, moderation, and Lux coins + the cosmetics
 * shop, at /~chat/ on every name the router serves.
 *
 * Lumen's chat used to run on a Supabase project that isn't ours, and Lux lived only in each browser (anyone
 * could edit their balance). Now both run here, in one Durable Object (LumenChat) with its own SQLite storage.
 * Lumen's page talks to it through a small client (see "LUMEN CHAT CLIENT" in the lumen repo's LumenProxy/index.html).
 *
 * Roles and permissions (like a Discord server)
 *   Every account has one role. Roles have a rank (higher = more power) and a set of PERMISSIONS. The owner
 *   (OWNER_IDS) is above every role, has every permission, and nobody can act on them. "member" is the default
 *   role (rank 0). Nobody can act on someone of their own rank or higher, edit or hand out a role at or above
 *   their own rank, or grant a permission they don't have.
 * Channels
 *   Each has a name, topic, position, slowmode (seconds between messages per person), and the lowest role that
 *   can see it and the lowest role that can post in it (that role and every role above it). The owner and roles with bypass_slowmode ignore slowmode. DMs (dm_<id>_<id>) aren't channels
 *   and have no slowmode; a DM only opens while the two people are friends.
 *
 * Accounts                                       (signed-in calls send Authorization: Bearer <token>)
 *   POST /~chat/signup   {username, password}  -> {token, user}
 *   POST /~chat/login    {username, password}  -> {token, user}       (banned accounts get the reason)
 *   POST /~chat/logout
 *   POST /~chat/delete-account {password}       deletes the account and all its messages
 *   GET  /~chat/me                              -> {user}  (id, username, role, rank, perms, timeoutUntil)
 *   GET  /~chat/boot                            -> {me, prefs, wallet, servers, friends, mentions}: what each of those GETs
 *                                                  answers, in one request (Lumen asks for all of them as a page starts)
 *   GET  /~chat/profile?id=<id> | ?name=<name>  -> {profile} (or null)
 *   GET  /~chat/server                          -> {channels you can see, roles, permissions, me}
 * Chat
 *   GET  /~chat/messages?channel=<c>&limit=<n>&before=<id>  -> {messages}, oldest first (before: only older ones)
 *   POST /~chat/messages {channel, content}     -> {message}; also sent live to everyone in the room. Links (hasLink) are
 *                                                refused for everyone but the owner, in every room and in edits.
 *   POST /~chat/delete-message {id}             your own message, or anyone's with manage_messages
 *   GET  /~chat/online?id=<browser id>&voter=<id>  WebSocket, no sign-in: {online: n}, the number of browsers with Lumen's
 *                                                home page open right now, sent on connecting and whenever it changes.
 *                                                Kept in its own "online" object, apart from the chat. 'ping' -> 'pong'.
 *                                                Also carries the home page's poll: {poll: null} or {poll: {id, question,
 *                                                options:[{id, text}], mine, left (ms), votes}} on connecting and when it
 *                                                changes; the page answers {"vote": {"poll": id, "option": id, "voter": id}}.
 *                                                One vote per voter, which can be changed. voter: an id Lumen shares between
 *                                                our domains in one browser (without one, the browser id, which it doesn't). votes: after voting, if the owner shows them.
 *   The home page's poll (the owner only; kept in the "online" object). Each answers {polls}, newest first, with counts:
 *   GET  /~chat/polls
 *   POST /~chat/polls/save   {id?, question, options:[{id?, text}], ends (ms, 0 = until stopped), show}   no id = a new poll
 *   POST /~chat/polls/stop | polls/restart | polls/delete {id}      one poll can be running at a time
 *                                               The same socket carries {ads: {popEvery}}: the fewest minutes between popunder
 *                                               ads in one browser (0 = none), on connecting and when the owner changes it.
 *   POST /~chat/ticket   {channel}              -> {ticket}: lets one WebSocket join the room within 30 s
 *   GET  /~chat/ws?ticket=<ticket>              WebSocket: {event:"INSERT", new} / {event:"DELETE", old:{id}} /
 *                                               {event:"TYPING", channel, user:{id, name}} (send {type:"typing"}, at most
 *                                               once every TYPING_EVERY per socket; others in the room get it) /
 *                                               {event:"SERVER"} (channels or roles changed) / {event:"SIGNED_OUT"} /
 *                                               {event:"LATEST", channel, id}: the newest message there, on joining (0: none)
 *                                               {event:"DMS", dms:{channel: n}}: your unread DMs, on joining and whenever they
 *                                               change (send {type:"read"} while looking at a DM to mark it read)
 *   POST /~chat/ticket   {notify: "all"|"mentions"}  -> {ticket} for a notify socket: each signed-in Lumen page keeps one,
 *                                               so messages can pop up while you're browsing or playing. It gets
 *                                               {event:"NOTIFY", message, where:{channel, name, server}, direct} for new
 *                                               messages (and calls) in rooms you can open, from other people: DMs,
 *                                               mentions, replies to you and @everyone (direct: true) always, the rest
 *                                               only with "all". {event:"NOTIFY_END", party_id}: a call ended,
 *                                               or you answered or declined it in another tab (send {type:"declined", call}
 *                                               when declining), so it stops ringing here.
 *   GET  /~chat/push/key                        -> {key}: the public key browsers subscribe to Web Push with (push.js)
 *   POST /~chat/push/subscribe {subscription, dev, mode, calls}   this browser gets the same notifications as a
 *                                               notify socket, as Web Push, while none of your Lumen pages is open.
 *                                               dev: the browser's id (one subscription per browser and account).
 *                                               Tied to this sign-in: signing out ends it.
 *                                               It also gets them while your pages are open but can't show one: in the
 *                                               background, on a link where the browser hasn't allowed notifications. Those
 *                                               pages say so on their notify socket: {type:"cover", on: false}.
 *   POST /~chat/push/unsubscribe {endpoint} or {dev}
 *   POST /~chat/push/settings {dev, mode, calls}  -> {found}: changes this browser's from another Lumen link
 *   POST /~chat/push/test {dev}                  -> {found}: sends it a test notification
 *   GET  /~chat/ai                              -> {used, limit, left, resetAt}: Lumen AI answers today (limit 0: none)
 *   POST /~chat/ai {messages}                   -> Lumen AI's answer, streamed (the Worker answers this: ai.js)
 *   POST /~chat/ai/nook {model}                 -> one question answered by a Nook model (no sign-in; no text is sent), counted
 *                                                for the insights page. Browsers report these, so the numbers are approximate.
 * Moderation                                     user = username or id
 *   POST /~chat/mod/timeout {user, minutes, reason}   timeout_members; minutes 0 lifts it
 *   POST /~chat/mod/ban     {user, reason, purge}     ban_members; purge also deletes all their messages
 *   POST /~chat/mod/unban   {user}                    ban_members
 *   POST /~chat/mod/role    {user, role}              manage_roles: give someone a role ("member" to reset)
 *   GET  /~chat/mod/list                         -> {staff, banned, timedOut}
 *   GET  /~chat/mod/members?q=<name>             -> {members}: search accounts
 *   GET  /~chat/mod/log                          -> {log}: the last 200 mod actions (view_mod_log)
 * Server settings
 *   POST /~chat/admin/channels {action: create|update|delete|move, id, name, topic, slowmode, viewRole, postRole, dir}
 *   POST /~chat/admin/roles    {action: create|update|delete|move, id, name, color, perms, dir}
 * Lux and the shop
 *   GET  /~chat/wallet                           -> {wallet}: lux, lastDailyClaim, owned, equipped, redeemed
 *   POST /~chat/wallet/daily                     +DAILY_LUX once every 24 hours, plus a streak bonus: claiming again within
 *                                                STREAK_GRACE of the last claim adds a day to your streak (else it starts
 *                                                over at 1), and each day after the first adds STREAK_STEP Lux, up to
 *                                                STREAK_MAX_BONUS. The wallet has streak (0 once it has lapsed) and
 *                                                nextDaily (what the next claim gives). Messages and profiles carry streak.
 *   POST /~chat/wallet/redeem {code}             promo codes (promo_codes table), once per account
 *   POST /~chat/wallet/gift {to, lux, note?, free?}   gives Lux to another account (to = username or id). It comes out
 *                                                of your balance; the account must be GIFT_MIN_AGE old, and at most
 *                                                GIFT_PER_DAY Lux goes out per 24 hours (so new accounts can't farm daily
 *                                                Lux for a main one). Owners have no limits, and with free: true the Lux
 *                                                comes from nowhere (free gifts are in the mod log). The other person's
 *                                                open pages get {event:"LUX_GIFT", gift}.
 *   GET  /~chat/wallet/gifts                     -> {received, sent, limits}: the last 20 each way
 *   POST /~chat/wallet/gifts/seen                the gifts in your wallet's newGifts have been shown
 *   Earning and spending more (economy.js):
 *   POST /~chat/quests/play {start: true} | {}   a game was opened / has been open long enough (the "play" quest) -> {wallet}
 *   POST /~chat/lux/drop {channel, lux, spots}   the owner only: the first `spots` people to click get `lux` each -> {message}
 *   POST /~chat/lux/drop/claim {id}              -> {message, drop, wallet}
 *   GET  /~chat/trades                           -> {incoming, outgoing, past, fee, max, canTradeAt, wallet}
 *   GET  /~chat/trades/with?name=<name>          -> {person, items}: what someone has that can be traded
 *   POST /~chat/trades/offer {to, give:[item], get:[item], giveLux, getLux}
 *   POST /~chat/trades/answer {id, answer: accept|decline|cancel}
 *                                                Live: {event:"QUEST", done, bonus, lux, quests}, {event:"DROP", message_id, drop},
 *                                                {event:"TRADE", what: offer|accepted|declined|cancelled, by, waiting}
 *   GET  /~chat/leaderboard                      -> {lux, chats, streak}, each {top: [{rank, n, id, username, displayName, avatar, role,
 *                                                roleName, roleColor, cosmetics, streak}], me: {rank, n}, people}: who has the most
 *                                                Lux now, and who has sent the most messages in the official server's channels
 *                                                (users.sent: not DMs, custom servers or calls; deleting one takes it off). The
 *                                                first BOARD_TOP of each; equal numbers share a rank; banned accounts aren't in it.
 *   Promo codes are managed on the page /LumenProxy/codes/ (Lumen repo), by the owner and the Admin role only:
 *   GET  /~chat/insights                         -> request counts for /LumenProxy/insights/ (owner and Admin role;
 *                                                see insights.js; needs the CF_ANALYTICS_TOKEN secret)
 *   GET  /~chat/insights/ga                      -> Google Analytics visitors for the same page (owner and Admin role;
 *                                                see analytics.js; needs the GA_PROPERTY_ID and GA_SERVICE_KEY secrets)
 *   GET  /~chat/insights/chat                    -> {servers: {total, today, week, members}, files: {bytes, objects, measuredAt,
 *                                                source, cap, freeLimit}}: custom servers and the file bucket's size (owner
 *                                                and Admin role). files comes from Cloudflare's R2 numbers (source
 *                                                "cloudflare", via CF_ANALYTICS_TOKEN), or else this server's own count ("tracked").
 *                                                ai: Lumen AI answers and people per day (14 days), today's busiest
 *                                                accounts, and the account's Workers AI neurons (insights.js aiNeurons).
 *                                                ai.nook: Nook questions per day (14 days) and per model (7 days).
 *   GET  /~chat/insights/servers                 -> {servers}: every custom server, for the page's read-only viewer (the
 *                                                owner only; the messages come from GET messages, without joining)
 *   GET  /~chat/insights/ads                     -> Adsterra ad revenue for the same page (the owner only; see adsterra.js;
 *                                                needs the ADSTERRA_API_KEY secret)
 *   GET  /~chat/insights/popunder                -> {minutes}: the popunder setting (the owner only)
 *   POST /~chat/insights/popunder {minutes}      0 to 1440, 0 = no popunders; open pages get it at once
 *   GET  /~chat/promo/list                       -> {codes:[{code, lux, items, msg, max_uses, uses, starts, expires, created}],
 *                                                items:[{id, category}]} (items a code can give)
 *   POST /~chat/promo/add {code, lux, items?, uses?, starts?, expires?, msg?}   live at once (uses 0 = unlimited,
 *                                                starts/expires = ms timestamps or 0 for right away/never). Adding an
 *                                                existing code replaces it (its use count is kept).
 *   POST /~chat/promo/remove {code}              people who redeemed it keep what they got
 *   POST /~chat/shop/buy   {item}                pays from the balance, then equips it
 *   POST /~chat/shop/equip {category, item}      item null takes it off; {clear: true} takes everything off
 * Files (stored in the R2 bucket FILES)
 *   POST /~chat/upload?channel=<c>&name=<n>      body: the file (Content-Type and Content-Length set), up to MAX_FILE.
 *                                                -> {file: {key, name, type, size}}; send it with POST messages
 *                                                {channel, content, attachments: [key, ...]} within a day
 *   POST /~chat/avatar                           body: a picture up to MAX_AVATAR -> {avatar: key}; your profile picture
 *   POST /~chat/avatar/clear                     back to the letter
 *   POST /~chat/messages {..., reply_to: id}     a reply; the message shows a preview of the one it answers
 *   @name in a message mentions that account (messages carry mentions: [{id, username}]); @everyone (everyone: true)
 *   only works for the owner and roles with mention_everyone. Lumen highlights mentions of you in yellow.
 *   GET  /~chat/mentions                         -> {total, servers: {official|srv_…: n}, channels: {id: n}, first}: unread
 *                                                mentions of you (@you, @everyone, replies to you) in channels you can open
 *   POST /~chat/mentions/read {channel} | {all: true}   mark them read; your open pages get {event:"MENTIONS"}
 *   GET  /~chat/users?q=<start of a name>        -> {users: [{id, username, avatar, role}]}: up to 8, for the @ list
 * Friends (saved on the server, private to the two people)
 *   GET  /~chat/friends                          -> {friends, incoming, outgoing}: [{id, username, avatar, role, since|at}]
 *   POST /~chat/friends/request {username}       a request; if they already asked you, you're friends now
 *   POST /~chat/friends/accept|decline {id}      answer a request someone sent you
 *   POST /~chat/friends/cancel {id}              take back a request you sent
 *   POST /~chat/friends/remove {id}              stop being friends
 *   Live: {event:"FRIENDS"} to both people's open pages whenever their friends or requests change.
 *   POST /~chat/messages/react {id, emoji}       adds your reaction, or takes it away if it's there
 *                                                -> {reactions}; live {event:"REACT", message_id, reactions}
 *                                                reactions: [{emoji, count, users: [ids], names: [first few]}]
 *   POST /~chat/messages/edit {id, content}      change the text of your own message -> {event:"UPDATE"} for everyone
 *   Live: {event:"LOOK", user: {id, displayName, avatar, cosmetics, role, status}} when someone changes their display name, status,
 *   picture or cosmetics; every message shows its sender's current display name, picture and cosmetics.
 *   POST /~chat/banner                           body: a picture up to MAX_BANNER -> {banner: key}; the picture across the top of your profile
 *   POST /~chat/banner/clear                     back to the plain color
 *   POST /~chat/profile/edit {bio, bannerColor, displayName}  bio up to MAX_BIO characters; bannerColor "#rrggbb" or null;
 *                                                displayName: the name people see (up to MAX_DISPLAY_NAME), "" or null for none.
 *                                                Anyone can pick any display name; the username stays unique (sign-in, @mentions).
 *                                                status: a short line under the name (up to MAX_STATUS), "" for none; statusUntil: when
 *                                                it clears by itself (ms), 0 for never. No links (except the owner), and none while
 *                                                timed out (a time out clears it). Everywhere it's {text, until} or null.
 *   GET  /~chat/profile?id= | ?name=             -> {profile}: username, displayName, role, avatar, banner, bannerColor, bio,
 *                                                cosmetics, joined
 *   GET  /~chat/file/<key>                       the file itself (anyone with the link; keys can't be guessed)
 * Calls (WebRTC; this server only passes the connection messages between people, the video goes person to person)
 *   POST /~chat/messages {channel, type: "party"} starts a call: a message with party_id that people click to join
 *   POST /~chat/ticket {call: party_id, muted, camOn}, then GET /~chat/ws?ticket=  -> {event:"CALL_STATE", participants}
 *       then CALL_JOIN / CALL_UPDATE / CALL_LEAVE / SIGNAL {from, data} / CALL_END. Send {type:"signal", to, data},
 *       {type:"state", muted, camOn} or {type:"leave"}. The call ends when the person who started it leaves, or
 *       everyone does; its message becomes type "party_ended" (sent to the room as {event:"UPDATE", new}).
 * Custom servers (anyone can make one; people join with its invite code)
 *   Each has a name, an icon link, categories and channels, and members with a server role: owner, admin, mod, vip
 *   or member. Its channels are rooms like any other (channel id srv_<12 hex>_<8 hex>), so messages, files, replies,
 *   reactions, calls and live updates all work the same; only the server's members (and Lumen staff with
 *   manage_messages) can open them. Server mods and admins can delete messages there from people ranked below them.
 *   GET  /~chat/servers                          -> {servers: [server]}: the ones you're in. server = {id, name, icon, ownerId,
 *                                                ownerName, myRole, canManage, invite, members, categories: [{id, name}],
 *                                                channels: [{id, name, topic, categoryId}]}
 *   POST /~chat/servers/create {name, icon, categories, channels}  -> {server}; you're its owner
 *   POST /~chat/servers/update {id, name?, icon?, categories?, channels?}  admins: a channel without a known id is new,
 *                                                and a channel left out is deleted with its messages
 *   POST /~chat/servers/join {invite}            the code (or a link with #invite=<code>) -> {server}
 *   POST /~chat/servers/invite {id}              admins: a new code; the old one stops working
 *   POST /~chat/servers/leave {id}               (the owner deletes the server instead)
 *   POST /~chat/servers/delete {id}              the owner: the server, its channels and their messages
 *   GET  /~chat/servers/members?id=              -> {members: [{id, username, displayName, avatar, role}]}
 *   POST /~chat/servers/member {id, user, role}  admins: give a member a role below their own; {id, user, kick: true}
 *                                                (mods too): remove them (they can join again with the invite)
 *   Live: {event:"SERVERS"} to the members' open pages whenever a server they're in changes (or they're removed).
 */

import { DurableObject } from 'cloudflare:workers';
import { handleSync } from './sync.js';
import { insights, r2Storage, aiNeurons } from './insights.js';
import { adsterra } from './adsterra.js';
import { analytics } from './analytics.js';
import { cloudFrontVisitor } from './links.js';
import { relayVisitor } from './relay.js';
import { vapidKeys, validSubscription, sendPush } from './push.js';
import { streakReward, nextStreakReward, weeklyShop, questHit, questView, questPlay, dropView, dropMake, dropClaim, trades, tradesWaiting, feeTo } from './economy.js';
import { askAi, NOOK_MODELS, PER_DAY as AI_PER_DAY, PER_MINUTE as AI_PER_MINUTE, MODEL as AI_MODEL, nextReset, today } from './ai.js';

// Accounts that are owners. Add an id here (and push) to make that account an owner.
const OWNER_IDS = ['d2fc2355-fa22-449b-a811-a89361a97838']; // robotlegocatman

const PERMISSIONS = {
  manage_channels: 'Create, edit and delete channels; set slowmode',
  manage_roles: 'Create and edit roles below their own; give members those roles',
  manage_messages: 'Delete other people’s messages',
  timeout_members: 'Time people out',
  ban_members: 'Ban and unban people',
  bypass_slowmode: 'Ignore slowmode',
  view_mod_log: 'See the mod log',
  mention_everyone: 'Use @everyone to highlight a message for everyone in the channel'
};
// Permissions that don't make someone staff (no mod panel for them).
const NOT_STAFF = ['bypass_slowmode', 'mention_everyone'];
const ALL_PERMS = Object.keys(PERMISSIONS);
const OWNER_RANK = 1000;
const DEFAULT_ROLES = [
  { id: 'admin', name: 'Admin', color: '#ef4444', rank: 20, perms: ALL_PERMS },
  { id: 'mod', name: 'Mod', color: '#16a34a', rank: 10, perms: ['manage_messages', 'timeout_members', 'ban_members', 'bypass_slowmode', 'view_mod_log'] },
  { id: 'member', name: 'Member', color: '#a1a1aa', rank: 0, perms: [] }
];
const DEFAULT_CHANNELS = [
  { id: 'general', name: 'general', topic: 'Live community chat' },
  { id: 'gaming', name: 'gaming', topic: 'Games talk' },
  { id: 'off-topic', name: 'off-topic', topic: 'Anything else' }
];
const SLOWMODE_MAX = 6 * 3600;
const MAX_CHANNELS = 50;
const MAX_ROLES = 30;

const FRIEND_BUS = '__lumen_friend_events__';
// Custom servers: ids, their channels' ids, roles, and limits.
const CS_ID = /^srv_[0-9a-f]{12}$/;
const CS_CHANNEL = /^(srv_[0-9a-f]{12})_[0-9a-f]{8}$/;
const CS_RANK = { member: 0, vip: 1, mod: 2, admin: 3, owner: 4 };
const MAX_CS_OWNED = 10, MAX_CS_JOINED = 100, MAX_CS_CHANNELS = 50, MAX_CS_CATEGORIES = 20;
const cleanServerName = v => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 36);
// An icon is an https link to a picture, or nothing (''). null: not allowed.
const cleanIcon = v => { const s = String(v ?? '').trim(); return !s ? '' : s.length <= 500 && /^https:\/\/[^\s"'<>`\\]+$/.test(s) ? s : null; };
const NAME_RE = /^[a-zA-Z0-9._-]{2,24}$/;
const ID_RE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const DM_RE = new RegExp('^dm_(' + ID_RE + ')_(' + ID_RE + ')$');
const IS_ID = new RegExp('^' + ID_RE + '$');
const MAX_TEXT = 1000;
// New accounts per internet connection per hour. A whole school often shares one connection, so not too low.
const SIGNUPS_PER_HOUR = 20;
const KEEP_PER_ROOM = 500;
const PBKDF2_ROUNDS = 100000;

// Lux. Prices and categories must match SHOP_CATALOG in Lumen's page (which has the pictures and names).
const START_LUX = 100;
const DAILY_LUX = 100;
// Daily streaks (wallet/daily): claim again within STREAK_GRACE to keep it going.
const STREAK_GRACE = 48 * 60 * 60 * 1000;
const STREAK_STEP = 10;                // extra Lux for each streak day after the first
const STREAK_MAX_BONUS = 70;           // so a week-long streak gives 170 a day, and it stays there
const VOTER_ID = /^[\w-]{8,64}$/;   // a page's browser id or voter id (home page poll, users online)
const POLL_QUESTION = 200, POLL_OPTION = 60, POLL_OPTIONS = 6;   // the home page's poll: longest texts, most answers
const BOARD_TOP = 25, BOARD_KEEP = 60e3;   // the leaderboards: how many people each shows, and how long one answer is reused (ms)
const TYPING_EVERY = 2500;             // ms between typing notices from one socket
// Links in messages: only the owner can send them (post, editMessage). Caught: anything with a scheme (https://, http://,
// ws://, ftp://), www., IP addresses, and name.tld for the endings below (discord.gg, youtu.be, t.me, bit.ly, ...).
// Full-width dots and invisible characters are read as plain dots / nothing first, so they don't get around it.
const LINK_TLDS = 'com|net|org|io|gg|co|app|me|to|be|xyz|tv|ly|dev|site|online|store|shop|link|live|info|ru|tk|ml|ga|cf|cc|fm|tech|' +
  'space|website|club|pro|biz|ai|sh|lol|fun|top|gl|de|fr|ca|au|uk|edu|gov|page|cloud|vip|win|life|world|today|zone|email|click|icu|cn|' +
  'jp|ws|nu|lat|sbs|cfd|bond|rest|skin|loan|run|art|blog|news|wiki|games|game|fyi|ink|codes|stream|watch|download|mov|zip';
const LINK_RE = new RegExp('(?:\\b(?:https?|ftp|wss?)\\s*:\\s*/\\s*/|\\bwww\\.[a-z0-9]|\\b\\d{1,3}(?:\\.\\d{1,3}){3}\\b|' +
  '\\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9-]+)*\\.(?:' + LINK_TLDS + ')(?![a-z0-9-]))', 'i');
function hasLink(text) {
  const t = String(text || '').normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '').replace(/[。｡．]/g, '.');
  return LINK_RE.test(t);
}
// Lux gifts (wallet/gift). Owners skip these limits.
const GIFT_MAX = 1000;                 // the most one gift can be
const GIFT_PER_DAY = 1000;             // the most an account can give away in 24 hours
const GIFT_MIN_AGE = 3 * 24 * 3600e3;  // how old an account must be to give Lux
const FREE_GIFT_MAX = 100000;          // the most one free gift (owner only) can be
const DAY_MS = 24 * 60 * 60 * 1000;
const SLOTS = ['accessory', 'effect', 'tag', 'color', 'font'];
const CATALOG = {
  acc_crown: ['accessory', 150], acc_santa: ['accessory', 140], acc_halo: ['accessory', 120], acc_cat: ['accessory', 100],
  acc_horns: ['accessory', 180], acc_antlers: ['accessory', 260], acc_valkyrie: ['accessory', 320],
  acc_exclusive_antlers: ['accessory', 0, 'code'],
  fx_aurora: ['effect', 140], fx_solar: ['effect', 160], fx_neon: ['effect', 130], fx_sakura: ['effect', 130], fx_prism: ['effect', 100],
  fx_exclusive_prism: ['effect', 0, 'code'],
  tag_vip: ['tag', 200], tag_nova: ['tag', 150], tag_og: ['tag', 180], tag_cyber: ['tag', 140], tag_eclipse: ['tag', 170],
  tag_mythic: ['tag', 0, 'code'],
  col_gold: ['color', 120], col_cyan: ['color', 100], col_violet: ['color', 110], col_emerald: ['color', 100],
  col_rose: ['color', 110], col_gradient: ['color', 250], col_exclusive_prism: ['color', 0, 'code'],
  font_slab: ['font', 80], font_mono: ['font', 80], font_comic: ['font', 100], font_modern: ['font', 100],
  font_retro: ['font', 110], font_pixel: ['font', 120], font_script: ['font', 130], font_bubble: ['font', 140],
  font_spooky: ['font', 150], font_arcade: ['font', 160],
  // Things to save up for.
  col_aurora: ['color', 600], col_inferno: ['color', 900], col_galaxy: ['color', 1500], fx_inferno: ['effect', 1000], fx_orbit: ['effect', 1800],
  tag_legend: ['tag', 1200], tag_whale: ['tag', 5000], acc_wings: ['accessory', 1600], acc_diamond: ['accessory', 3000],
  // The rotating shop: only for sale in their week (WEEKLY in economy.js).
  acc_snowcap: ['accessory', 350, 'weekly'], fx_frost: ['effect', 400, 'weekly'], col_glacier: ['color', 450, 'weekly'], tag_frosty: ['tag', 300, 'weekly'],
  acc_tophat: ['accessory', 400, 'weekly'], fx_royal: ['effect', 450, 'weekly'], col_sunset: ['color', 450, 'weekly'], tag_boss: ['tag', 350, 'weekly'],
  acc_bunny: ['accessory', 350, 'weekly'], fx_toxic: ['effect', 400, 'weekly'], col_toxic: ['color', 450, 'weekly'], tag_gamer: ['tag', 300, 'weekly']
};

// Files. Pictures, GIFs and videos only; served with their own type, never as a page.
const MAX_FILE = 25 * 1024 * 1024;
const MAX_AVATAR = 1024 * 1024;
const MAX_BANNER = 3 * 1024 * 1024;
const MAX_BIO = 190;
const MAX_DISPLAY_NAME = 32;
// A display name as saved: no control, zero-width or direction characters, spaces collapsed; null when empty.
function cleanDisplayName(v) {
  const t = String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim();
  return t || null;
}
const MAX_STATUS = 60;
const STATUS_LONGEST = 8 * 24 * 60 * 60 * 1000;   // the furthest away a status can be set to clear (ms)
// A status as saved: like a display name, but keeping the joiner that holds emoji like 👩‍💻 together; '' when nothing would show.
function cleanStatus(v) {
  const t = String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return /[^\s\u200d\ufe00-\ufe0f\u115f\u1160\u2800\u3164\uffa0]/.test(t) ? t : '';
}
const liveStatus = u => u.status && (!u.status_until || u.status_until > Date.now()) ? { text: u.status, until: u.status_until || null } : null;
const MAX_REACTIONS = 20;  // different emoji on one message
const MAX_FRIENDS = 500;
const MAX_PENDING = 50;    // requests you've sent that are still waiting
// One emoji (with skin tones, flags, keycaps and joined sequences), and nothing else.
const EMOJI = /^(?=.*(\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3))[\p{Extended_Pictographic}\p{Emoji_Component}\u200D\uFE0F\u20E3]{1,16}$/u;
const MAX_ATTACH = 4;
const FILE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime'];
const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const FILE_KEY = /^(f|pfp|banner)\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)?$/;
const mb = n => Math.round(n / 1048576) + ' MB';
// R2 keeps 10 GB free each month and bills past that, so new files stop a little before it.
const FILES_CAP = 9 * 1000 ** 3;
const STORAGE_FULL = 'Lumen’s file storage is full right now, so new files can’t be sent. Messages still work.';
const cleanName = name => String(name || 'file').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(-80) || 'file';
// The first promo codes. They were copied into the promo_codes table once; codes are managed on /LumenProxy/codes/ now.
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
  const url = new URL(request.url);
  const path = url.pathname.slice('/~chat/'.length);
  if ((request.method === 'GET' || request.method === 'HEAD') && path.startsWith('file/')) return serveFile(request, env, path.slice(5));
  if (request.method === 'POST' && path === 'upload') return upload(request, env, url);
  // Refuse an oversized profile picture here, before its body goes to the Durable Object.
  if (request.method === 'POST' && path === 'avatar' && Number(request.headers.get('content-length') || 0) > MAX_AVATAR) {
    return skipBody(request).then(() => fail('Profile pictures can be at most ' + mb(MAX_AVATAR) + '.', 413));
  }
  if (request.method === 'POST' && path === 'banner' && Number(request.headers.get('content-length') || 0) > MAX_BANNER) {
    return skipBody(request).then(() => fail('Banners can be at most ' + mb(MAX_BANNER) + '.', 413));
  }
  if (request.method === 'POST' && path === 'ai') return askAi(request, env, room(env)); // Lumen AI (ai.js)
  if (path.startsWith('_')) return fail('Not found', 404); // the Worker's own calls to the Durable Object
  if (path === 'online') return online(env).fetch(request);
  return withVisitorIp(request, env).then(r => room(env).fetch(r));
}

const room = env => env.CHAT.get(env.CHAT.idFromName('lumen'));
const online = env => env.CHAT.get(env.CHAT.idFromName('online'));
const POP_EVERY = 5, POP_EVERY_MAX = 1440;   // minutes between popunder ads: until the owner picks, and the most
const ONLINE_MAX = 5000; // open home pages counted at once; more are turned away
// Notify sockets (one per signed-in Lumen page).
const NOTIFY_MAX = 12000;

// The visitor's address for per-address limits (sign-ups, logins), as x-lumen-ip. A mirror (mirror/deno) answers
// from its own address, so it passes the visitor's on, signed with the MIRROR_KEY secret; anyone else's claim is dropped.
// A CloudFront link's request comes from CloudFront, which says whose it is (links.js checks that it is CloudFront).
// The IPv4 relay says the same way (relay.js checks that it is the relay).
const IP_RE = /^[0-9a-fA-F.:]{2,45}$/;
async function withVisitorIp(request, env) {
  const headers = new Headers(request.headers);
  const claimed = headers.get('x-lumen-client-ip') || '';
  const trusted = !!env.MIRROR_KEY && headers.get('x-lumen-mirror-key') === env.MIRROR_KEY && IP_RE.test(claimed);
  headers.delete('x-lumen-mirror-key');
  headers.delete('x-lumen-client-ip');
  headers.set('x-lumen-ip', trusted ? claimed : ((await cloudFrontVisitor(headers)) || (await relayVisitor(headers)) || headers.get('cf-connecting-ip') || ''));
  return new Request(request, { headers });
}

// Read and throw away a request body that will not be used. Answering before the body is read
// can break the connection, so the person gets a network error instead of the reason.
async function skipBody(request) {
  try {
    const reader = request.body?.getReader();
    if (reader) while (!(await reader.read()).done);
  } catch {}
}

async function serveFile(request, env, key) {
  try { key = decodeURIComponent(key); } catch (e) { return fail('Not found', 404); }
  if (!FILE_KEY.test(key) || !env.FILES) return fail('Not found', 404);
  const obj = await env.FILES.get(key, { range: request.headers, onlyIf: request.headers });
  if (!obj) return fail('Not found', 404);
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('content-security-policy', "default-src 'none'; sandbox");
  headers.set('access-control-allow-origin', '*');
  headers.set('accept-ranges', 'bytes');
  if (!('body' in obj)) return new Response(null, { status: 304, headers });
  let status = 200;
  if (obj.range && request.headers.has('range')) {
    const r = obj.range;
    const offset = r.suffix != null ? obj.size - r.suffix : (r.offset || 0);
    const length = r.suffix != null ? r.suffix : (r.length != null ? r.length : obj.size - offset);
    headers.set('content-range', 'bytes ' + offset + '-' + (offset + length - 1) + '/' + obj.size);
    headers.set('content-length', String(length));
    status = 206;
  } else headers.set('content-length', String(obj.size));
  return new Response(request.method === 'HEAD' ? null : obj.body, { status, headers });
}

// The file streams straight into R2 from here; the Durable Object only checks who may send what where.
async function upload(request, env, url) {
  const refuse = async (message, status) => { await skipBody(request); return fail(message, status); };
  if (!env.FILES) return refuse('File uploads aren’t set up.', 503);
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const size = Number(request.headers.get('content-length') || 0);
  if (!FILE_TYPES.includes(type)) return refuse('Only pictures, GIFs and videos (PNG, JPEG, GIF, WebP, MP4, WebM, MOV) can be sent.', 415);
  if (!size || !request.body) return refuse('That file is empty.', 411);
  if (size > MAX_FILE) return refuse('Files can be at most ' + mb(MAX_FILE) + '.', 413);
  const check = new URL('/~chat/_upload', url);
  check.search = new URLSearchParams({ channel: url.searchParams.get('channel') || '', name: cleanName(url.searchParams.get('name')), type, size: String(size) });
  const ok = await room(env).fetch(new Request(check, { method: 'POST', headers: { authorization: request.headers.get('authorization') || '' } }));
  if (!ok.ok) { await skipBody(request); return ok; }
  const { file } = await ok.json();
  try {
    await env.FILES.put(file.key, request.body, { httpMetadata: { contentType: type, contentDisposition: 'inline; filename="' + file.name + '"' } });
  } catch (e) {
    return fail('The upload didn’t finish. Try again.', 502);
  }
  return json({ file });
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
const seconds = s => s >= 3600 ? Math.round(s / 3600) + ' h' : s >= 60 ? Math.round(s / 60) + ' min' : s + ' s';
const cleanColor = c => /^#[0-9a-f]{6}$/i.test(String(c || '')) ? String(c).toLowerCase() : '#a1a1aa';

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
      CREATE TABLE IF NOT EXISTS promo_codes (code TEXT PRIMARY KEY, lux INTEGER NOT NULL, items TEXT NOT NULL DEFAULT '[]',
        msg TEXT, max_uses INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS mod_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT NOT NULL,
        action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT);
      CREATE TABLE IF NOT EXISTS roles (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, rank INTEGER NOT NULL,
        perms TEXT NOT NULL DEFAULT '[]');
      CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, name TEXT NOT NULL, topic TEXT NOT NULL DEFAULT '',
        position INTEGER NOT NULL, slowmode INTEGER NOT NULL DEFAULT 0, view_role TEXT NOT NULL DEFAULT 'member',
        post_role TEXT NOT NULL DEFAULT 'member');
      CREATE TABLE IF NOT EXISTS friends (a TEXT NOT NULL, b TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (a, b));
      CREATE INDEX IF NOT EXISTS friends_by_b ON friends (b);
      CREATE TABLE IF NOT EXISTS friend_requests (from_id TEXT NOT NULL, to_id TEXT NOT NULL, created INTEGER NOT NULL,
        PRIMARY KEY (from_id, to_id));
      CREATE INDEX IF NOT EXISTS friend_requests_to ON friend_requests (to_id);
      CREATE TABLE IF NOT EXISTS reactions (message_id INTEGER NOT NULL, user_id TEXT NOT NULL, emoji TEXT NOT NULL,
        created INTEGER NOT NULL, PRIMARY KEY (message_id, emoji, user_id));
      CREATE TABLE IF NOT EXISTS uploads (key TEXT PRIMARY KEY, user_id TEXT NOT NULL, channel TEXT NOT NULL, name TEXT NOT NULL,
        type TEXT NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL, message_id INTEGER);
      CREATE TABLE IF NOT EXISTS file_sizes (key TEXT PRIMARY KEY, size INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS cservers (id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
        owner_id TEXT NOT NULL, invite TEXT NOT NULL UNIQUE, layout TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS cserver_members (server_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
        joined INTEGER NOT NULL, PRIMARY KEY (server_id, user_id));
      CREATE INDEX IF NOT EXISTS cserver_members_by_user ON cserver_members (user_id);
      CREATE TABLE IF NOT EXISTS mention_reads (user_id TEXT NOT NULL, channel TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY (user_id, channel));
      CREATE TABLE IF NOT EXISTS dm_unread (user_id TEXT NOT NULL, channel TEXT NOT NULL, message_id INTEGER NOT NULL,
        PRIMARY KEY (user_id, channel, message_id)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS user_prefs (user_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL);
    `);
    this.addColumns('users', {
      role: "TEXT NOT NULL DEFAULT 'member'", banned: 'INTEGER NOT NULL DEFAULT 0', ban_reason: 'TEXT',
      timeout_until: 'INTEGER NOT NULL DEFAULT 0', timeout_reason: 'TEXT',
      lux: 'INTEGER NOT NULL DEFAULT ' + START_LUX, last_daily: 'INTEGER NOT NULL DEFAULT 0', equipped: "TEXT NOT NULL DEFAULT '{}'",
      avatar: 'TEXT', banner: 'TEXT', banner_color: 'TEXT', bio: "TEXT NOT NULL DEFAULT ''", display_name: 'TEXT',
      mentions_read: 'INTEGER NOT NULL DEFAULT 0', streak: 'INTEGER NOT NULL DEFAULT 0', sent: 'INTEGER NOT NULL DEFAULT 0',
      streak_paid: 'INTEGER NOT NULL DEFAULT 0', status: "TEXT NOT NULL DEFAULT ''", status_until: 'INTEGER NOT NULL DEFAULT 0'
    });
    this.addColumns('messages', { role: "TEXT NOT NULL DEFAULT 'member'", cosmetics: "TEXT NOT NULL DEFAULT '{}'",
      attachments: "TEXT NOT NULL DEFAULT '[]'", party_id: 'TEXT', edited: 'INTEGER', reply_to: 'INTEGER',
      mentions: "TEXT NOT NULL DEFAULT '[]'", everyone: 'INTEGER NOT NULL DEFAULT 0' });
    this.addColumns('channels', { attachments: 'INTEGER NOT NULL DEFAULT 1' });
    this.addColumns('promo_codes', { starts: 'INTEGER NOT NULL DEFAULT 0' });
    this.sql.exec('CREATE INDEX IF NOT EXISTS messages_by_party ON messages (party_id)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS messages_by_created ON messages (created)');
    // Mention counts (mentionCounts) read these instead of every recent message: who each message mentions or replies
    // to, one row per person (filled as messages are posted or edited), and the @everyone messages by time.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS mention_index (user_id TEXT NOT NULL, message_id INTEGER NOT NULL, channel TEXT NOT NULL,
        created INTEGER NOT NULL, PRIMARY KEY (user_id, message_id));
      CREATE INDEX IF NOT EXISTS mention_index_by_message ON mention_index (message_id);
      CREATE INDEX IF NOT EXISTS mention_index_by_created ON mention_index (created);
      CREATE INDEX IF NOT EXISTS messages_everyone ON messages (created) WHERE everyone = 1;
    `);
    // Web Push subscriptions (push.js): one per browser (dev) and account, tied to the sign-in that made it.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL,
        dev TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, mode TEXT NOT NULL, calls INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS push_subs_by_user ON push_subs (user_id);
      CREATE INDEX IF NOT EXISTS push_subs_all ON push_subs (mode) WHERE mode = 'all';
    `);
    // Lumen AI answers per account per day (UTC date), for the daily limit (ai.js) and the insights page. Kept 30 days.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ai_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (user_id, day));
      CREATE INDEX IF NOT EXISTS ai_usage_by_day ON ai_usage (day);`);
    // Questions answered by the AI page's Nook models, per day (UTC) and model, for the insights page. Kept 30 days.
    this.sql.exec('CREATE TABLE IF NOT EXISTS nook_usage (day TEXT NOT NULL, model TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, model))');
    // Lux gifts: who gave how much to whom (free = an owner's gift that came from nowhere). seen = the receiver was shown it.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS lux_gifts (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id TEXT NOT NULL, from_name TEXT NOT NULL,
        to_id TEXT NOT NULL, to_name TEXT NOT NULL, lux INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', free INTEGER NOT NULL DEFAULT 0,
        at INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS lux_gifts_to ON lux_gifts (to_id, id);
      CREATE INDEX IF NOT EXISTS lux_gifts_from ON lux_gifts (from_id, at);`);
    // economy.js: today's quests (one row per account), Lux drops (by their message) and who got them, and trades.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS quests (user_id TEXT PRIMARY KEY, day TEXT NOT NULL, data TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS drops (message_id INTEGER PRIMARY KEY, lux INTEGER NOT NULL, spots INTEGER NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS drop_claims (message_id INTEGER NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY (message_id, user_id)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS trades (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id TEXT NOT NULL, to_id TEXT NOT NULL, give TEXT NOT NULL,
        get TEXT NOT NULL, give_lux INTEGER NOT NULL, get_lux INTEGER NOT NULL, fee INTEGER NOT NULL, status TEXT NOT NULL,
        at INTEGER NOT NULL, done INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS trades_to ON trades (to_id, status);
      CREATE INDEX IF NOT EXISTS trades_from ON trades (from_id, status);`);
    // The home page's poll (used in the "online" object only). ended = 0 while it runs; counts = {option id: votes}, kept
    // here so showing them doesn't read every vote.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS polls (id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT NOT NULL, options TEXT NOT NULL,
        counts TEXT NOT NULL DEFAULT '{}', show INTEGER NOT NULL DEFAULT 0, ends INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL,
        ended INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS poll_votes (poll_id INTEGER NOT NULL, voter TEXT NOT NULL, option INTEGER NOT NULL,
        PRIMARY KEY (poll_id, voter)) WITHOUT ROWID;`);
    // One time: fill mention_index from the last 31 days of messages (counts only look back 30).
    this.ctx.storage.transactionSync(() => {
      if (!this.once('mention-index')) return;
      const ids = this.sql.exec("SELECT id FROM messages WHERE created > ? AND type = 'text' AND (mentions != '[]' OR reply_to IS NOT NULL)",
        Date.now() - 31 * DAY_MS).toArray();
      for (const r of ids) this.indexMentions(r.id, true);
    });
    // One time: mention counts start now, so old mentions don't show up as unread all at once.
    if (this.once('mentions-start')) this.sql.exec('UPDATE users SET mentions_read = ?', Date.now());
    // One time: clear the accounts and messages made while testing the server, before Lumen used it.
    if (this.once('cleared-tests')) this.sql.exec('DELETE FROM messages; DELETE FROM sessions; DELETE FROM users');
    // One time: remove the three accounts from the browser test of Lumen's chat screen.
    if (this.once('cleared-ui-tests')) {
      const ids = "(SELECT id FROM users WHERE name_key IN ('ui_pagetester', 'ui_tester', 'ui_friend'))";
      this.sql.exec(`DELETE FROM messages WHERE user_id IN ${ids}; DELETE FROM sessions WHERE user_id IN ${ids};
        DELETE FROM users WHERE name_key IN ('ui_pagetester', 'ui_tester', 'ui_friend')`);
    }
    // One time: roles and channels move into tables. The old "user" role is now "member".
    if (this.once('roles-and-channels')) {
      for (const r of DEFAULT_ROLES) {
        this.sql.exec('INSERT OR IGNORE INTO roles (id, name, color, rank, perms) VALUES (?, ?, ?, ?, ?)', r.id, r.name, r.color, r.rank, JSON.stringify(r.perms));
      }
      DEFAULT_CHANNELS.forEach((c, i) => this.sql.exec('INSERT OR IGNORE INTO channels (id, name, topic, position) VALUES (?, ?, ?, ?)', c.id, c.name, c.topic, i));
      this.sql.exec("UPDATE users SET role = 'member' WHERE role = 'user'; UPDATE messages SET role = 'member' WHERE role = 'user'");
    }
    // One time: the Admin role gets the new Mention @everyone permission (the owner always has it).
    if (this.once('admin-mention-everyone')) {
      const admin = this.sql.exec("SELECT perms FROM roles WHERE id = 'admin'").toArray()[0];
      if (admin) {
        let perms = []; try { perms = JSON.parse(admin.perms); } catch (e) {}
        if (!perms.includes('mention_everyone')) this.sql.exec("UPDATE roles SET perms = ? WHERE id = 'admin'", JSON.stringify([...perms, 'mention_everyone']));
      }
    }
    // One time: friends move from the old shared "friend bus" channel (which anyone could read) into their own tables.
    if (this.once('friends-from-bus')) this.moveFriendBus();
    if (this.once('promo-codes-to-db')) {
      for (const [code, p] of Object.entries(PROMO_CODES)) {
        const uses = this.sql.exec('SELECT COUNT(*) AS n FROM redeemed WHERE code = ?', code).toArray()[0].n;
        this.sql.exec('INSERT OR IGNORE INTO promo_codes (code, lux, items, msg, uses, created) VALUES (?, ?, ?, ?, ?, ?)',
          code, p.lux, JSON.stringify(p.items), p.msg, uses, Date.now());
      }
    }
    // One time: 21,000 Lux for robotlegocatman, asked for on 2026-12-06.
    if (this.sql.exec('SELECT 1 FROM users WHERE id = ?', OWNER_IDS[0]).toArray().length && this.once('gift-21k-lux-robotlegocatman')) {
      this.sql.exec('UPDATE users SET lux = lux + 21000 WHERE id = ?', OWNER_IDS[0]);
    }
    if (OWNER_IDS.length) this.sql.exec(`UPDATE users SET role = 'owner' WHERE id IN (${OWNER_IDS.map(() => '?').join(',')})`, ...OWNER_IDS);
    // Taking the owner role from anyone not in OWNER_IDS reads every account, and this constructor runs every time the
    // object wakes from hibernation, many times a day: so only when OWNER_IDS changes.
    if (this.once('owners:' + OWNER_IDS.join(','))) {
      this.sql.exec(`UPDATE users SET role = 'member' WHERE role = 'owner' AND id NOT IN (${OWNER_IDS.map(() => '?').join(',') || "''"})`, ...OWNER_IDS);
    }
    // One time: message counts for the leaderboard start from the messages still kept (KEEP_PER_ROOM in each channel).
    this.ctx.storage.transactionSync(() => {
      if (!this.once('sent-counts')) return;
      const counts = this.sql.exec("SELECT user_id, COUNT(*) AS n FROM messages WHERE type = 'text' AND channel IN (SELECT id FROM channels) GROUP BY user_id").toArray();
      for (const c of counts) this.sql.exec('UPDATE users SET sent = ? WHERE id = ?', c.n, c.user_id);
    });
    if (this.once('fee-look')) feeTo(this, OWNER_IDS[0]);   // keeps Lumen_official's id from the start
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.tickets = new Map();   // ticket -> {user, channel, until}
    this.hits = new Map();      // rate limits: key -> [timestamps]
  }

  once(key) {
    if (this.sql.exec('SELECT 1 FROM meta WHERE k = ?', key).toArray().length) return false;
    this.sql.exec('INSERT INTO meta (k, v) VALUES (?, ?)', key, '1');
    return true;
  }

  addColumns(table, cols) {
    const have = new Set(this.sql.exec(`PRAGMA table_info(${table})`).toArray().map(c => c.name));
    for (const [name, def] of Object.entries(cols)) if (!have.has(name)) this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
  }

  // Lumen settings kept with the account (Settings > Customize): one small JSON object per account, by section
  // (appearance, ...). The page loads it on sign-in, and saves a section when it changes.
  prefs(user) {
    const r = this.sql.exec('SELECT data, updated FROM user_prefs WHERE user_id = ?', user.id).toArray()[0];
    let prefs = {};
    try { prefs = r ? JSON.parse(r.data) : {}; } catch (e) {}
    return { prefs, updated: r ? r.updated : 0 };
  }
  savePrefs(user, body) {
    if (this.limited('prefs:' + user.id, 30, 60 * 1000)) return fail('Too many changes at once. Try again in a minute.', 429);
    const set = body && body.set;
    if (!set || typeof set !== 'object' || Array.isArray(set)) return fail('Nothing to save.');
    const prefs = this.prefs(user).prefs;
    for (const [k, v] of Object.entries(set)) {
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(k)) return fail('Bad setting name.');
      if (v === null) delete prefs[k];
      else if (typeof v === 'object' && !Array.isArray(v)) prefs[k] = v;
      else return fail('Bad setting.');
    }
    const data = JSON.stringify(prefs);
    if (data.length > 16 * 1024) return fail('Those settings are too big to save.', 413);
    const updated = Date.now();
    this.sql.exec('INSERT INTO user_prefs (user_id, data, updated) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated = excluded.updated', user.id, data, updated);
    return json({ prefs, updated });
  }

  // Lumen AI (ai.js): answers used today and how many are left. The owner's account has no limit (limit 0).
  aiUsage(user) {
    const day = today();
    if (this.aiDay !== day) { this.aiDay = day; this.sql.exec('DELETE FROM ai_usage WHERE day < ?', today(Date.now() - 30 * DAY_MS)); }
    const row = this.sql.exec('SELECT n FROM ai_usage WHERE user_id = ? AND day = ?', user.id, day).toArray()[0];
    const used = row ? row.n : 0, limit = user.role === 'owner' ? 0 : AI_PER_DAY;
    return { used, limit, left: limit ? Math.max(0, limit - used) : null, resetAt: nextReset() };
  }
  // Called by the Worker before it asks Workers AI: counts the answer, or says why not.
  aiUse(user) {
    const u = this.aiUsage(user);
    if (u.limit && u.left <= 0) return json({ error: 'You’ve used your ' + u.limit + ' Lumen AI answers for today. More at 00:00 UTC.', ...u, limited: true }, 429);
    if (user.role !== 'owner' && this.limited('ai:' + user.id, AI_PER_MINUTE, 60e3)) return fail('You’re asking too fast. Wait a moment.', 429);
    questHit(this, user.id, 'ai');
    this.sql.exec('INSERT INTO ai_usage (user_id, day, n) VALUES (?, ?, 1) ON CONFLICT (user_id, day) DO UPDATE SET n = n + 1', user.id, this.aiDay);
    return json({ left: u.limit ? u.left - 1 : -1, limit: u.limit });
  }
  // A Nook model answered someone on the AI page (the browser says so). Only which model and how many: no person, no text.
  nookCount(body, ip) {
    const model = String(body && body.model || '');
    if (!Object.hasOwn(NOOK_MODELS, model)) return fail('Unknown model.');
    if (this.limited('nook:' + ip, 60, 60e3)) return fail('Too many at once.', 429);
    const day = today();
    if (this.nookDay !== day) { this.nookDay = day; this.sql.exec('DELETE FROM nook_usage WHERE day < ?', today(Date.now() - 30 * DAY_MS)); }
    this.sql.exec('INSERT INTO nook_usage (day, model, n) VALUES (?, ?, 1) ON CONFLICT (day, model) DO UPDATE SET n = n + 1', day, model);
    return json({ ok: true });
  }
  // The answer failed before it started: it doesn't count.
  aiRefund(user) {
    this.sql.exec('UPDATE ai_usage SET n = n - 1 WHERE user_id = ? AND day = ? AND n > 0', user.id, today());
    return json({ ok: true });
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
    if (url.pathname.startsWith('/~sync/')) return handleSync(this, request, url);
    if (url.pathname === '/~chat/online') return this.online(request, url);
    const route = url.pathname.replace(/^\/~chat\//, '');
    const ip = request.headers.get('x-lumen-ip') || request.headers.get('cf-connecting-ip') || '';
    const POST = request.method === 'POST', GET = request.method === 'GET';
    try {
      if (route === 'ws') return this.join(request, url);
      if (POST && route === 'signup') return await this.signup(await this.body(request), ip);
      if (POST && route === 'login') return await this.login(await this.body(request), ip);
      if (POST && route === 'ai/nook') return this.nookCount(await this.body(request), ip);

      const user = await this.who(request);
      if (!user) return fail('Sign in first.', 401);
      if (user.banned) return fail('This account is banned' + (user.ban_reason ? ': ' + user.ban_reason : '.'), 401);
      this.dress(user);

      if (POST && route === 'logout') {
        const hash = await sha256(this.bearer(request));
        this.sql.exec('DELETE FROM sessions WHERE token_hash = ?', hash);
        // its push subscription stays, unused (only live sign-ins get pushes), until the same account signs in there again
        return json({ ok: true });
      }
      if (POST && route === 'delete-account') return await this.deleteAccount(user, await this.body(request));
      if (GET && route === 'me') return json({ user: this.public(user) });
      if (GET && route === 'boot') return json({
        me: { user: this.public(user) }, prefs: this.prefs(user), wallet: { wallet: this.wallet(user.id) },
        servers: { servers: this.csList(user) }, friends: this.friendLists(user.id), mentions: this.mentionCounts(user)
      });
      if (GET && route === 'prefs') return json(this.prefs(user));
      if (POST && route === 'prefs') return this.savePrefs(user, await this.body(request));
      if (GET && route === 'profile') return this.profile(url);
      if (GET && route === 'users') return this.findUsers(user, url);
      if (GET && route === 'server') return json(this.serverInfo(user));
      if (GET && route === 'messages') return this.history(user, url);
      if (POST && route === 'messages') return this.post(user, await this.body(request));
      if (POST && route === 'messages/edit') return this.editMessage(user, await this.body(request));
      if (POST && route === 'messages/react') return this.react(user, await this.body(request));
      if (GET && route === 'mentions') return json(this.mentionCounts(user));
      if (POST && route === 'mentions/read') return this.readMentions(user, await this.body(request));
      if (GET && route === 'push/key') return json({ key: (await vapidKeys(this.sql)).pub });
      if (POST && route === 'push/subscribe') return await this.pushSubscribe(user, request, await this.body(request));
      if (POST && route === 'push/unsubscribe') return this.pushUnsubscribe(user, await this.body(request));
      if (POST && route === 'push/settings') return this.pushSettings(user, request, await this.body(request));
      if (POST && route === 'push/test') return this.pushTest(user, await this.body(request));
      if (GET && route === 'ai') return json(this.aiUsage(user));
      if (POST && route === '_ai/use') return this.aiUse(user);
      if (POST && route === '_ai/refund') return this.aiRefund(user);
      if (GET && route === 'friends') return json(this.friendLists(user.id));
      if (POST && route.startsWith('friends/')) return this.friendAction(user, route.slice(8), await this.body(request));
      if (POST && route === 'delete-message') return this.deleteMessage(user, await this.body(request));
      if (POST && route === 'ticket') return this.ticket(user, await this.body(request));
      if (POST && route === '_upload') return await this.uploadCheck(user, url);
      if (POST && route === 'avatar') return await this.setAvatar(user, request);
      if (POST && route === 'avatar/clear') return this.clearAvatar(user);
      if (POST && route === 'banner') return await this.setBanner(user, request);
      if (POST && route === 'banner/clear') return this.clearBanner(user);
      if (POST && route === 'profile/edit') return this.editProfile(user, await this.body(request));
      if (route === 'servers' || route.startsWith('servers/')) return await this.customServers(user, route, request, url);

      if (route.startsWith('mod/') || route.startsWith('admin/')) {
        const body = POST ? await this.body(request) : {};
        if (GET && route === 'mod/list') return this.need(user, null) || this.modList();
        if (GET && route === 'mod/members') return this.need(user, null) || this.members(url);
        if (GET && route === 'mod/log') return this.need(user, 'view_mod_log') || json({ log: this.sql.exec('SELECT at, actor, action, target, detail FROM mod_log ORDER BY id DESC LIMIT 200').toArray() });
        if (POST && route === 'mod/timeout') return this.need(user, 'timeout_members') || this.timeout(user, body);
        if (POST && route === 'mod/ban') return this.need(user, 'ban_members') || this.ban(user, body);
        if (POST && route === 'mod/unban') return this.need(user, 'ban_members') || this.unban(user, body);
        if (POST && route === 'mod/role') return this.need(user, 'manage_roles') || this.assignRole(user, body);
        if (POST && route === 'admin/channels') return this.need(user, 'manage_channels') || this.editChannels(user, body);
        if (POST && route === 'admin/roles') return this.need(user, 'manage_roles') || this.editRoles(user, body);
        return fail('Not found', 404);
      }

      if (GET && route === 'wallet') return json({ wallet: this.wallet(user.id) });
      if (POST && route === 'wallet/daily') return this.daily(user);
      if (POST && route === 'wallet/redeem') return this.redeem(user, await this.body(request));
      if (POST && route === 'wallet/gift') return this.gift(user, await this.body(request));
      if (GET && route === 'wallet/gifts') return json(this.giftLists(user));
      if (POST && route === 'wallet/gifts/seen') {
        this.sql.exec('UPDATE lux_gifts SET seen = 1 WHERE to_id = ? AND seen = 0', user.id);
        return json({ wallet: this.wallet(user.id) });
      }
      if (GET && route === 'leaderboard') return this.leaderboard(user);
      if (POST && route === 'quests/play') return questPlay(this, user, await this.body(request));
      if (POST && route === 'lux/drop') return dropMake(this, user, await this.body(request));
      if (POST && route === 'lux/drop/claim') return dropClaim(this, user, await this.body(request));
      if (GET && (route === 'trades' || route === 'trades/with')) return trades(this, user, route === 'trades' ? 'list' : 'with', url, {}, CATALOG, OWNER_IDS[0]);
      if (POST && (route === 'trades/offer' || route === 'trades/answer')) return trades(this, user, route.slice(7), url, await this.body(request), CATALOG, OWNER_IDS[0]);
      if (GET && route === 'insights/ga') {
        if (user.role !== 'owner' && user.role !== 'admin') return fail('Only admins and the owner can see insights.', 403);
        return json(await analytics(this.env));
      }
      if (GET && route === 'insights/servers') {   // every custom server, to look inside: the owner only
        if (user.role !== 'owner') return fail('Only the owner can look inside servers.', 403);
        return json({ servers: this.csAll() });
      }
      if (GET && route === 'insights/ads') {   // ad revenue: the owner only
        if (user.role !== 'owner') return fail('Only the owner can see ad revenue.', 403);
        return json(await adsterra(this.env));
      }
      if ((GET || POST) && route === 'insights/popunder') {   // how often popunder ads can show: the owner only
        if (user.role !== 'owner') return fail('Only the owner can change how often ads show.', 403);
        if (GET) return json({ minutes: await online(this.env).popEvery() });
        const { minutes } = await this.body(request);
        if (!Number.isInteger(minutes) || minutes < 0 || minutes > POP_EVERY_MAX) return fail('Pick a whole number of minutes, up to ' + POP_EVERY_MAX + ' (a day).');
        return json({ minutes: await online(this.env).setPopEvery(minutes) });
      }
      if (GET && route === 'insights') {
        if (user.role !== 'owner' && user.role !== 'admin') return fail('Only admins and the owner can see insights.', 403);
        return json(await insights(this.env));
      }
      if (GET && route === 'insights/chat') {
        if (user.role !== 'owner' && user.role !== 'admin') return fail('Only admins and the owner can see insights.', 403);
        return json(await this.chatStats());
      }
      if (route === 'polls' || route.startsWith('polls/')) {
        if (user.role !== 'owner') return fail('Only the owner can manage polls.', 403);
        if (!GET && !POST) return fail('Not found', 404);
        const r = await online(this.env).pollAdmin(GET ? 'list' : route.slice(6), GET ? {} : await this.body(request));
        return r.error ? fail(r.error, r.status) : json(r);
      }
      if (route.startsWith('promo/')) {
        if (user.role !== 'owner' && user.role !== 'admin') return fail('Only admins and the owner can manage promo codes.', 403);
        if (GET && route === 'promo/list') return json({ codes: this.promoList(), items: Object.entries(CATALOG).map(([id, c]) => ({ id, category: c[0] })) });
        if (POST && route === 'promo/add') return this.promoAdd(user, await this.body(request));
        if (POST && route === 'promo/remove') return this.promoRemove(user, await this.body(request));
        return fail('Not found', 404);
      }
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
      `SELECT u.id, u.name, u.role, u.banned, u.ban_reason, u.timeout_until, u.timeout_reason, u.equipped, u.avatar, u.banner, u.display_name,
              u.status, u.status_until
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, await sha256(token)
    ).toArray()[0] || null;
  }

  // Roles --------------------------------------------------------------------------------------------------

  roles() {
    const map = new Map(this.sql.exec('SELECT * FROM roles').toArray().map(r => {
      let perms = []; try { perms = JSON.parse(r.perms); } catch (e) {}
      return [r.id, { id: r.id, name: r.name, color: r.color, rank: r.rank, perms: perms.filter(p => PERMISSIONS[p]) }];
    }));
    return map;
  }

  roleOf(roleId, roles = this.roles()) {
    if (roleId === 'owner') return { id: 'owner', name: 'Owner', color: '#f59e0b', rank: OWNER_RANK, perms: ALL_PERMS };
    return roles.get(roleId) || roles.get('member') || { id: 'member', name: 'Member', color: '#a1a1aa', rank: 0, perms: [] };
  }

  // Adds rank and perms to a user row.
  dress(user, roles) {
    const r = this.roleOf(user.role, roles);
    user.role = r.id; user.rank = r.rank; user.perms = r.perms;
    return user;
  }

  can(user, perm) { return user.role === 'owner' || user.perms.includes(perm); }
  isStaff(user) { return user.role === 'owner' || user.perms.some(p => !NOT_STAFF.includes(p)); }

  // A refusal Response, or null when allowed. perm null: any staff permission.
  need(user, perm) {
    if (perm ? this.can(user, perm) : this.isStaff(user)) return null;
    return fail('You don’t have permission to do that.', 403);
  }

  public(u) {
    const out = { id: u.id, username: u.name, displayName: u.display_name || null, role: u.role, rank: u.rank, perms: u.role === 'owner' ? ALL_PERMS : u.perms, avatar: u.avatar || null, status: liveStatus(u) };
    if (u.timeout_until > Date.now()) { out.timeoutUntil = u.timeout_until; out.timeoutReason = u.timeout_reason || ''; }
    return out;
  }

  serverInfo(user) {
    const roles = [this.roleOf('owner'), ...[...this.roles().values()].sort((a, b) => b.rank - a.rank)];
    return {
      channels: this.channels().filter(c => c.viewRank <= user.rank).map(c => ({ ...c, canPost: c.postRank <= user.rank })),
      roles,
      permissions: PERMISSIONS,
      me: this.public(user)
    };
  }

  // Changes to channels or roles: every open page reloads its channel list and badges.
  announceServer() { this.broadcastAll({ event: 'SERVER' }); }

  editRoles(actor, body) {
    const roles = this.roles();
    const action = body.action;
    const perms = Array.isArray(body.perms) ? [...new Set(body.perms.filter(p => PERMISSIONS[p]))] : null;
    if (perms && actor.role !== 'owner' && perms.some(p => !actor.perms.includes(p))) return fail('You can’t give a role a permission you don’t have.', 403);
    const name = String(body.name || '').trim().slice(0, 24);

    if (action === 'create') {
      if (!name) return fail('Give the role a name.');
      if (roles.size >= MAX_ROLES) return fail('That’s the most roles a server can have.');
      // New roles go just above Member, below everything else; move them up after.
      const id = 'r_' + crypto.randomUUID().slice(0, 8);
      this.sql.exec('UPDATE roles SET rank = rank + 1 WHERE rank >= 1');
      this.sql.exec('INSERT INTO roles (id, name, color, rank, perms) VALUES (?, ?, ?, 1, ?)', id, name, cleanColor(body.color), JSON.stringify(perms || []));
      this.log(actor, 'create role', name, '');
      this.announceServer();
      return json({ ok: true, id, message: 'Role ' + name + ' created.' });
    }

    const role = roles.get(String(body.id || ''));
    if (!role) return fail('No such role.', 404);
    if (actor.role !== 'owner' && role.rank >= actor.rank) return fail('You can only change roles below your own.', 403);

    if (action === 'update') {
      this.sql.exec('UPDATE roles SET name = ?, color = ?, perms = ? WHERE id = ?',
        role.id === 'member' ? role.name : (name || role.name), cleanColor(body.color || role.color), JSON.stringify(perms || role.perms), role.id);
      this.log(actor, 'edit role', name || role.name, perms ? perms.join(', ') : '');
      this.announceServer();
      return json({ ok: true, message: 'Saved ' + (name || role.name) + '.' });
    }
    if (action === 'delete') {
      if (role.id === 'member') return fail('Member is the default role and can’t be deleted.');
      const above = [...roles.values()].filter(r => r.rank > role.rank).sort((a, b) => a.rank - b.rank)[0];
      this.sql.exec("UPDATE users SET role = 'member' WHERE role = ?", role.id);
      this.sql.exec('UPDATE channels SET view_role = ? WHERE view_role = ?', above ? above.id : 'owner', role.id);
      this.sql.exec('UPDATE channels SET post_role = ? WHERE post_role = ?', above ? above.id : 'owner', role.id);
      this.sql.exec('DELETE FROM roles WHERE id = ?', role.id);
      this.log(actor, 'delete role', role.name, '');
      this.announceServer();
      return json({ ok: true, message: 'Deleted ' + role.name + '; its people are Members now.' });
    }
    if (action === 'move') {
      if (role.id === 'member') return fail('Member always stays at the bottom.');
      const sorted = [...roles.values()].filter(r => r.id !== 'member').sort((a, b) => a.rank - b.rank);
      const i = sorted.findIndex(r => r.id === role.id), j = body.dir === 'up' ? i + 1 : i - 1;
      const other = sorted[j];
      if (!other) return json({ ok: true });
      if (actor.role !== 'owner' && other.rank >= actor.rank) return fail('You can’t move a role above your own.', 403);
      this.sql.exec('UPDATE roles SET rank = ? WHERE id = ?', other.rank, role.id);
      this.sql.exec('UPDATE roles SET rank = ? WHERE id = ?', role.rank, other.id);
      this.announceServer();
      return json({ ok: true });
    }
    return fail('Unknown action.');
  }

  assignRole(actor, body) {
    const roles = this.roles();
    const roleId = body.role === 'user' ? 'member' : String(body.role || '');
    const role = roles.get(roleId);
    if (!role) return fail('No such role.', 404);
    if (actor.role !== 'owner' && role.rank >= actor.rank) return fail('You can only give roles below your own.', 403);
    const t = this.target(actor, body.user);
    this.sql.exec('UPDATE users SET role = ? WHERE id = ?', role.id, t.id);
    this.log(actor, 'set role', t.name, role.name);
    this.announceServer(); // their page picks up the new role (and any channels it opens)
    return json({ ok: true, message: t.name + ' is now ' + role.name + '.' });
  }

  // Channels -----------------------------------------------------------------------------------------------

  channels(roles = this.roles()) {
    return this.sql.exec('SELECT * FROM channels ORDER BY position, id').toArray().map(c => this.channel(c, roles));
  }

  // The lowest role that can see / post: the role, or if it's gone, the owner only.
  channel(c, roles = this.roles()) {
    const rank = id => id === 'owner' ? OWNER_RANK : roles.has(id) ? roles.get(id).rank : OWNER_RANK;
    return { id: c.id, name: c.name, topic: c.topic, position: c.position, slowmode: c.slowmode,
      viewRole: c.view_role, postRole: c.post_role, viewRank: rank(c.view_role), postRank: rank(c.post_role), attachments: c.attachments !== 0 };
  }

  editChannels(actor, body) {
    const list = this.channels();
    const action = body.action;
    const name = String(body.name || '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '').slice(0, 32);
    const topic = String(body.topic == null ? '' : body.topic).trim().slice(0, 120);
    const slowmode = Math.max(0, Math.min(SLOWMODE_MAX, Math.round(Number(body.slowmode) || 0)));
    const roles = this.roles();
    const roleIn = (v, old) => { v = v == null ? old : String(v); return v === 'owner' || roles.has(v) ? v : 'member'; };

    if (action === 'create') {
      if (!name) return fail('Channel names can use letters, numbers, - and _.');
      if (list.length >= MAX_CHANNELS) return fail('That’s the most channels a server can have.');
      // Ids starting dm_, __ or srv_ belong to DMs, the friend bus and custom servers.
      const base = /^(dm_|__|srv_)/.test(name) ? 'c-' + name : name;
      let id = base, n = 2;
      while (list.some(c => c.id === id)) id = base + '-' + n++;
      this.sql.exec('INSERT INTO channels (id, name, topic, position, slowmode, view_role, post_role, attachments) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, name, topic, list.length ? Math.max(...list.map(c => c.position)) + 1 : 0, slowmode, roleIn(body.viewRole, 'member'), roleIn(body.postRole, 'member'),
        body.attachments === false ? 0 : 1);
      this.log(actor, 'create channel', '#' + name, '');
      this.announceServer();
      return json({ ok: true, id, message: '#' + name + ' created.' });
    }

    const ch = list.find(c => c.id === String(body.id || ''));
    if (!ch) return fail('No such channel.', 404);
    if (action === 'update') {
      const files = body.attachments == null ? ch.attachments : !!body.attachments;
      this.sql.exec('UPDATE channels SET name = ?, topic = ?, slowmode = ?, view_role = ?, post_role = ?, attachments = ? WHERE id = ?',
        name || ch.name, body.topic == null ? ch.topic : topic, body.slowmode == null ? ch.slowmode : slowmode,
        roleIn(body.viewRole, ch.viewRole), roleIn(body.postRole, ch.postRole), files ? 1 : 0, ch.id);
      this.log(actor, 'edit channel', '#' + (name || ch.name), (slowmode ? 'slowmode ' + seconds(slowmode) : 'no slowmode') + (files ? '' : ', no files'));
      this.announceServer();
      return json({ ok: true, message: 'Saved #' + (name || ch.name) + '.' });
    }
    if (action === 'delete') {
      if (list.length <= 1) return fail('Keep at least one channel.');
      this.dropMessageFiles('channel = ?', ch.id);
      this.sql.exec('DELETE FROM messages WHERE channel = ?', ch.id);
      this.sql.exec('DELETE FROM channels WHERE id = ?', ch.id);
      this.log(actor, 'delete channel', '#' + ch.name, '');
      this.announceServer();
      return json({ ok: true, message: '#' + ch.name + ' deleted.' });
    }
    if (action === 'move') {
      const i = list.findIndex(c => c.id === ch.id), j = body.dir === 'up' ? i - 1 : i + 1;
      if (!list[j]) return json({ ok: true });
      list.splice(j, 0, list.splice(i, 1)[0]);
      list.forEach((c, k) => this.sql.exec('UPDATE channels SET position = ? WHERE id = ?', k, c.id));
      this.announceServer();
      return json({ ok: true });
    }
    return fail('Unknown action.');
  }

  // Who may use a room: a channel they can see, their own DMs, or the friend-request bus.
  room(user, channelId) {
    channelId = String(channelId || '');
    if (channelId === FRIEND_BUS) return null; // closed: friends have their own routes now
    const dm = DM_RE.exec(channelId);
    // A DM only opens while the two people are friends (history comes back if they become friends again).
    if (dm) return (dm[1] === user.id || dm[2] === user.id) && dm[1] !== dm[2] && this.areFriends(dm[1], dm[2]) ? { id: channelId, special: true, attachments: true } : null;
    const cs = CS_CHANNEL.exec(channelId);
    if (cs) {
      // A custom server's channel: for its members (and Lumen staff who can manage messages).
      const srv = this.csRow(cs[1]);
      const ch = srv && this.csLayout(srv).channels.find(c => c.id === channelId);
      if (!ch || (!this.csMember(srv.id, user.id) && !this.can(user, 'manage_messages'))) return null;
      return { id: channelId, name: ch.name, special: true, attachments: true, server: srv.id };
    }
    const row = this.sql.exec('SELECT * FROM channels WHERE id = ?', channelId).toArray()[0];
    const c = row && this.channel(row);
    if (!c || c.viewRank > user.rank) return null;
    return c;
  }

  // Why room() said no: for your own DM with someone who isn't your friend, say so.
  roomFail(user, channelId, text) {
    const dm = DM_RE.exec(String(channelId || ''));
    if (dm && (dm[1] === user.id || dm[2] === user.id)) return fail('You can only message people on your friends list.', 403);
    if (CS_CHANNEL.test(String(channelId || ''))) return fail('That channel is gone, or you’re not in its server anymore.', 403);
    return fail(text, 403);
  }

  // For the insights page: how many custom servers there are, and how much the file bucket holds.
  async chatStats() {
    const now = Date.now(), today = now - now % DAY_MS;
    const n = (sql, ...args) => this.sql.exec(sql, ...args).one().n;
    const r2 = await r2Storage(this.env);
    const files = r2 ? { ...r2, source: 'cloudflare' }
      : { bytes: await this.storedBytes(), objects: n('SELECT (SELECT COUNT(*) FROM uploads) + (SELECT COUNT(*) FROM file_sizes) AS n'), measuredAt: new Date(now).toISOString(), source: 'tracked' };
    return {
      at: new Date(now).toISOString(),
      servers: {
        total: n('SELECT COUNT(*) AS n FROM cservers'),
        today: n('SELECT COUNT(*) AS n FROM cservers WHERE created >= ?', today),
        week: n('SELECT COUNT(*) AS n FROM cservers WHERE created >= ?', today - 6 * DAY_MS),
        members: n('SELECT COUNT(*) AS n FROM cserver_members')
      },
      files: { ...files, cap: FILES_CAP, freeLimit: 10 * 1000 ** 3 },
      ai: await this.aiStats()
    };
  }

  // Lumen AI for the insights page: answers and people per day (last 14, UTC), today's busiest accounts, and the
  // account's Workers AI neurons from Cloudflare (null if they can't be read).
  async aiStats() {
    const now = Date.now(), days = [];
    for (let i = 13; i >= 0; i--) days.push(today(now - i * DAY_MS));
    const counted = {};
    for (const r of this.sql.exec('SELECT day, SUM(n) AS answers, COUNT(*) AS people FROM ai_usage WHERE day >= ? GROUP BY day', days[0])) counted[r.day] = r;
    const top = this.sql.exec(`SELECT u.name, a.n FROM ai_usage a JOIN users u ON u.id = a.user_id WHERE a.day = ? ORDER BY a.n DESC LIMIT 8`, days[13]).toArray();
    return {
      model: AI_MODEL, perDay: AI_PER_DAY, resetAt: nextReset(now),
      days: days.map(day => ({ day, answers: counted[day] ? counted[day].answers : 0, people: counted[day] ? counted[day].people : 0 })),
      top: top.map(r => ({ name: r.name, answers: r.n })),
      nook: this.nookStats(days),
      neurons: await aiNeurons(this.env)
    };
  }
  // The Nook models for the insights page: questions per day, and per model over the last 7 days.
  nookStats(days) {
    const rows = this.sql.exec('SELECT day, model, n FROM nook_usage WHERE day >= ?', days[0]).toArray();
    const sum = list => list.reduce((n, r) => n + r.n, 0);
    return {
      days: days.map(day => ({ day, questions: sum(rows.filter(r => r.day === day)) })),
      models: Object.keys(NOOK_MODELS).map(id => {
        const mine = rows.filter(r => r.model === id);
        return { name: NOOK_MODELS[id], today: sum(mine.filter(r => r.day === days[13])), week: sum(mine.filter(r => r.day >= days[7])) };
      }).sort((a, b) => b.week - a.week)
    };
  }

  // Custom servers -----------------------------------------------------------------------------------------

  async customServers(user, route, request, url) {
    if (request.method === 'GET') {
      if (route === 'servers') return json({ servers: this.csList(user) });
      if (route === 'servers/members') return this.csMembers(user, url.searchParams.get('id'));
      return fail('Not found', 404);
    }
    if (request.method !== 'POST') return fail('Not found', 404);
    const body = await this.body(request);
    if (route === 'servers/create') return this.csCreate(user, body);
    if (route === 'servers/join') return this.csJoin(user, body);
    if (route === 'servers/update') return this.csUpdate(user, body);
    if (route === 'servers/invite') return this.csNewInvite(user, body);
    if (route === 'servers/leave') return this.csLeave(user, body);
    if (route === 'servers/delete') return this.csDelete(user, body);
    if (route === 'servers/member') return this.csSetMember(user, body);
    return fail('Not found', 404);
  }

  csRow(id) { return CS_ID.test(String(id || '')) ? this.sql.exec('SELECT * FROM cservers WHERE id = ?', id).toArray()[0] || null : null; }

  csLayout(row) {
    try {
      const l = JSON.parse(row.layout || '{}');
      return { categories: Array.isArray(l.categories) ? l.categories : [], channels: Array.isArray(l.channels) ? l.channels : [] };
    } catch (e) { return { categories: [], channels: [] }; }
  }

  csMember(serverId, userId) {
    return this.sql.exec('SELECT role FROM cserver_members WHERE server_id = ? AND user_id = ?', serverId, userId).toArray()[0] || null;
  }

  // Someone's rank in a server: their role there, or -1 if they aren't in it. Lumen's owner counts as an admin.
  csRank(user, serverId) {
    const m = this.csMember(serverId, user.id);
    const r = m ? (CS_RANK[m.role] ?? 0) : -1;
    return user.role === 'owner' ? Math.max(r, CS_RANK.admin) : r;
  }

  // A server as the page sees it (for someone in it, or Lumen's owner).
  csView(row, user) {
    const m = this.csMember(row.id, user.id);
    const myRole = m ? m.role : null;
    const owner = this.sql.exec('SELECT name, display_name FROM users WHERE id = ?', row.owner_id).toArray()[0];
    const layout = this.csLayout(row);
    return {
      id: row.id, name: row.name, icon: row.icon || '', ownerId: row.owner_id, ownerName: owner ? owner.name : '',
      myRole, canManage: this.csRank(user, row.id) >= CS_RANK.admin, invite: row.invite,
      members: this.sql.exec('SELECT COUNT(*) AS n FROM cserver_members WHERE server_id = ?', row.id).one().n,
      categories: layout.categories, channels: layout.channels
    };
  }

  csList(user) {
    return this.sql.exec('SELECT s.* FROM cserver_members m JOIN cservers s ON s.id = m.server_id WHERE m.user_id = ? ORDER BY m.joined, s.id', user.id)
      .toArray().map(r => this.csView(r, user));
  }

  // Every custom server, for the insights page's viewer. last: when its newest message was sent.
  csAll() {
    return this.sql.exec(`SELECT s.*, u.name AS owner_name, (SELECT COUNT(*) FROM cserver_members m WHERE m.server_id = s.id) AS members
      FROM cservers s LEFT JOIN users u ON u.id = s.owner_id ORDER BY s.created DESC`).toArray().map(r => {
      const channels = this.csLayout(r).channels.map(c => {
        const m = this.sql.exec('SELECT created FROM messages WHERE channel = ? ORDER BY id DESC LIMIT 1', c.id).toArray()[0];
        return { id: c.id, name: c.name, last: m ? m.created : 0 };
      });
      return { id: r.id, name: r.name, owner: r.owner_name || '', created: r.created, members: r.members, last: Math.max(0, ...channels.map(c => c.last)), channels };
    });
  }

  csServer(user, row) { return json({ server: this.csView(row, user) }); }

  // A server for someone allowed at least `rank` there; throws a refusal otherwise.
  csNeed(user, id, rank, what) {
    const row = this.csRow(id);
    if (!row) throw oops('That server is gone.', 404);
    const have = this.csRank(user, row.id);
    if (have < 0) throw oops('You’re not in that server.', 403);
    if (have < rank) throw oops('Only ' + what + ' can do that.', 403);
    return row;
  }

  // Checks the categories and channels a page sends. Channels keep their id only if the server already had it;
  // others get a new one. Categories are just labels (any short id); channels in a missing category go uncategorized.
  csCleanLayout(serverId, body, old) {
    const cats = Array.isArray(body.categories) ? body.categories : old.categories;
    const chans = Array.isArray(body.channels) ? body.channels : old.channels;
    if (cats.length > MAX_CS_CATEGORIES) throw oops('A server can have at most ' + MAX_CS_CATEGORIES + ' categories.');
    if (!chans.length) throw oops('Keep at least one channel.');
    if (chans.length > MAX_CS_CHANNELS) throw oops('A server can have at most ' + MAX_CS_CHANNELS + ' channels.');
    const categories = [], catIds = new Set();
    for (const c of cats) {
      let id = String(c && c.id || '');
      if (!/^[\w-]{1,24}$/.test(id) || catIds.has(id)) id = 'cat_' + hex(crypto.getRandomValues(new Uint8Array(4)));
      const name = cleanServerName(c && c.name).slice(0, 32) || 'Category';
      catIds.add(id);
      categories.push({ id, name });
    }
    const had = new Set(old.channels.map(c => c.id)), used = new Set();
    const channels = chans.map(c => {
      let id = String(c && c.id || '');
      if (!had.has(id) || used.has(id)) id = serverId + '_' + hex(crypto.getRandomValues(new Uint8Array(4)));
      used.add(id);
      const name = String(c && c.name || '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '').slice(0, 32) || 'channel';
      const topic = String(c && c.topic || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
      const categoryId = catIds.has(String(c && c.categoryId || '')) ? String(c.categoryId) : '';
      return { id, name, topic, categoryId };
    });
    return { categories, channels };
  }

  csNewCode() {
    for (;;) {
      const code = hex(crypto.getRandomValues(new Uint8Array(6)));
      if (!this.sql.exec('SELECT 1 FROM cservers WHERE invite = ?', code).toArray().length) return code;
    }
  }

  csCreate(user, body) {
    const name = cleanServerName(body.name);
    if (!name) return fail('Give your server a name.');
    const icon = cleanIcon(body.icon);
    if (icon === null) return fail('The icon has to be an https:// link to a picture.');
    if (this.sql.exec('SELECT COUNT(*) AS n FROM cservers WHERE owner_id = ?', user.id).one().n >= MAX_CS_OWNED) return fail('You can own at most ' + MAX_CS_OWNED + ' servers.', 409);
    if (this.sql.exec('SELECT COUNT(*) AS n FROM cserver_members WHERE user_id = ?', user.id).one().n >= MAX_CS_JOINED) return fail('You’re in the most servers you can be in (' + MAX_CS_JOINED + '). Leave one first.', 409);
    if (user.role !== 'owner' && this.limited('cs-create:' + user.id, 5, 3600e3)) return fail('You’re making servers too fast. Try again later.', 429);
    let id;
    do id = 'srv_' + hex(crypto.getRandomValues(new Uint8Array(6))); while (this.csRow(id));
    const layout = this.csCleanLayout(id, body, { categories: [], channels: [] });
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('INSERT INTO cservers (id, name, icon, owner_id, invite, layout, created) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, name, icon, user.id, this.csNewCode(), JSON.stringify(layout), now);
      this.sql.exec("INSERT INTO cserver_members (server_id, user_id, role, joined) VALUES (?, ?, 'owner', ?)", id, user.id, now);
    });
    return this.csServer(user, this.csRow(id));
  }

  csJoin(user, body) {
    const given = String(body.invite || '').trim();
    const code = (/invite[=/]([0-9a-f]{12})\b/i.exec(given) || [])[1] || (/^[0-9a-f]{12}$/i.test(given) ? given : '');
    if (user.role !== 'owner' && this.limited('cs-join:' + user.id, 20, 600e3)) return fail('Too many tries. Wait a few minutes.', 429);
    const row = code && this.sql.exec('SELECT * FROM cservers WHERE invite = ?', code.toLowerCase()).toArray()[0];
    if (!row) return fail('That invite doesn’t work. It may have been reset; ask for a new one.', 404);
    if (!this.csMember(row.id, user.id)) {
      if (this.sql.exec('SELECT COUNT(*) AS n FROM cserver_members WHERE user_id = ?', user.id).one().n >= MAX_CS_JOINED) return fail('You’re in the most servers you can be in (' + MAX_CS_JOINED + '). Leave one first.', 409);
      this.sql.exec("INSERT INTO cserver_members (server_id, user_id, role, joined) VALUES (?, ?, 'member', ?)", row.id, user.id, Date.now());
      this.csTell(row.id);
    }
    return this.csServer(user, row);
  }

  csUpdate(user, body) {
    const row = this.csNeed(user, body.id, CS_RANK.admin, 'server admins');
    const name = 'name' in body ? cleanServerName(body.name) : row.name;
    if (!name) return fail('Give your server a name.');
    const icon = 'icon' in body ? cleanIcon(body.icon) : row.icon;
    if (icon === null) return fail('The icon has to be an https:// link to a picture.');
    const old = this.csLayout(row);
    const layout = this.csCleanLayout(row.id, body, old);
    const kept = new Set(layout.channels.map(c => c.id));
    const gone = old.channels.map(c => c.id).filter(id => !kept.has(id));
    this.sql.exec('UPDATE cservers SET name = ?, icon = ?, layout = ? WHERE id = ?', name, icon, JSON.stringify(layout), row.id);
    for (const ch of gone) this.csDropChannel(ch);
    this.csTell(row.id);
    return this.csServer(user, this.csRow(row.id));
  }

  csNewInvite(user, body) {
    const row = this.csNeed(user, body.id, CS_RANK.admin, 'server admins');
    this.sql.exec('UPDATE cservers SET invite = ? WHERE id = ?', this.csNewCode(), row.id);
    this.csTell(row.id);
    return this.csServer(user, this.csRow(row.id));
  }

  csLeave(user, body) {
    const row = this.csRow(body.id);
    if (!row || !this.csMember(row.id, user.id)) return json({ ok: true });
    if (row.owner_id === user.id) return fail('You own this server, so you can’t leave it. Delete it instead.', 409);
    this.csRemoveMember(row.id, user.id);
    return json({ ok: true });
  }

  csDelete(user, body) {
    const row = this.csRow(body.id);
    if (!row) return json({ ok: true });
    if (row.owner_id !== user.id && user.role !== 'owner') return fail('Only the server’s owner can delete it.', 403);
    this.csDestroy(row.id);
    return json({ ok: true });
  }

  csMembers(user, id) {
    const row = this.csRow(id);
    if (!row) return fail('That server is gone.', 404);
    if (this.csRank(user, row.id) < 0 && !this.can(user, 'manage_messages')) return fail('You’re not in that server.', 403);
    const rows = this.sql.exec(`SELECT u.id, u.name, u.display_name, u.avatar, m.role FROM cserver_members m JOIN users u ON u.id = m.user_id
      WHERE m.server_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'mod' THEN 2 WHEN 'vip' THEN 3 ELSE 4 END, u.name_key LIMIT 500`, row.id).toArray();
    return json({ members: rows.map(r => ({ id: r.id, username: r.name, displayName: r.display_name || null, avatar: r.avatar || null, role: r.role })) });
  }

  csSetMember(user, body) {
    const kick = !!body.kick;
    const row = this.csNeed(user, body.id, kick ? CS_RANK.mod : CS_RANK.admin, kick ? 'server mods and admins' : 'server admins');
    const targetId = String(body.user || '');
    const t = this.csMember(row.id, targetId);
    if (!t) return fail('They’re not in this server.', 404);
    if (targetId === user.id) return fail('You can’t do that to yourself.');
    const mine = this.csRank(user, row.id);
    if ((CS_RANK[t.role] ?? 0) >= mine) return fail('You can only do that to people ranked below you in this server.', 403);
    if (kick) {
      this.csRemoveMember(row.id, targetId);
      return json({ ok: true });
    }
    const role = String(body.role || '');
    if (!(role in CS_RANK) || role === 'owner') return fail('No such role.');
    if (CS_RANK[role] >= mine) return fail('You can only give roles below your own.', 403);
    this.sql.exec('UPDATE cserver_members SET role = ? WHERE server_id = ? AND user_id = ?', role, row.id, targetId);
    this.csTell(row.id);
    return json({ ok: true });
  }

  // Takes someone out of a server: their open pages there are told and hung up.
  csRemoveMember(serverId, userId) {
    this.sql.exec('DELETE FROM cserver_members WHERE server_id = ? AND user_id = ?', serverId, userId);
    this.csTell(serverId, [userId]);
    this.csHangUp(serverId, userId);
  }

  // Deletes a server with its channels' messages and files.
  csDestroy(serverId) {
    const people = this.sql.exec('SELECT user_id FROM cserver_members WHERE server_id = ?', serverId).toArray().map(r => r.user_id);
    this.dropMessageFiles('substr(channel, 1, 17) = ?', serverId + '_');
    this.sql.exec('DELETE FROM messages WHERE substr(channel, 1, 17) = ?', serverId + '_');
    this.dropFiles(this.sql.exec('SELECT key FROM uploads WHERE message_id IS NULL AND substr(channel, 1, 17) = ?', serverId + '_').toArray().map(r => r.key));
    this.sql.exec('DELETE FROM cserver_members WHERE server_id = ?', serverId);
    this.sql.exec('DELETE FROM cservers WHERE id = ?', serverId);
    this.csTell(null, people);
    this.csHangUp(serverId, null);
  }

  csDropChannel(channelId) {
    this.dropMessageFiles('channel = ?', channelId);
    this.sql.exec('DELETE FROM messages WHERE channel = ?', channelId);
    for (const ws of this.ctx.getWebSockets(channelId)) this.hangUp(ws, 'channel deleted');
  }

  // Closes the room sockets (not calls) someone (or everyone, userId null) has open in a server's channels.
  csHangUp(serverId, userId) {
    for (const ws of this.ctx.getWebSockets()) {
      const a = att(ws);
      if (a.call || typeof a.channel !== 'string' || !a.channel.startsWith(serverId + '_')) continue;
      if (userId && a.user !== userId) continue;
      this.hangUp(ws, 'left server');
    }
  }

  // Marks a room socket gone (broadcast skips it from now on, even if the close doesn't reach the page), then closes it.
  hangUp(ws, why) {
    try { ws.serializeAttachment({ ...att(ws), gone: true }); } catch (e) {}
    try { ws.close(4004, why); } catch (e) {}
  }

  // {event:"SERVERS"} to the open pages of a server's members (and anyone in `extra`).
  csTell(serverId, extra = []) {
    const ids = new Set(extra);
    if (serverId) for (const r of this.sql.exec('SELECT user_id FROM cserver_members WHERE server_id = ?', serverId).toArray()) ids.add(r.user_id);
    if (!ids.size) return;
    const live = JSON.stringify({ event: 'SERVERS' });
    for (const ws of this.ctx.getWebSockets()) {
      if (ids.has(att(ws).user)) { try { ws.send(live); } catch (e) {} }
    }
  }

  // Accounts -----------------------------------------------------------------------------------------------

  async startSession(user) {
    const token = randomToken();
    this.sql.exec('INSERT INTO sessions (token_hash, user_id, created) VALUES (?, ?, ?)', await sha256(token), user.id, Date.now());
    return json({ token, user: this.public(this.dress(user)) });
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
    const role = OWNER_IDS.includes(id) ? 'owner' : 'member';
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
    for (const s of this.sql.exec('SELECT id FROM cservers WHERE owner_id = ?', user.id).toArray()) this.csDestroy(s.id);
    for (const m of this.sql.exec('SELECT server_id FROM cserver_members WHERE user_id = ?', user.id).toArray()) this.csRemoveMember(m.server_id, user.id);
    this.dropFiles(this.sql.exec('SELECT key FROM uploads WHERE user_id = ?', user.id).toArray().map(r => r.key).concat(user.avatar || [], user.banner || []));
    for (const t of ['sessions', 'owned', 'redeemed', 'reactions', 'user_prefs', 'push_subs', 'ai_usage', 'dm_unread', 'quests']) this.sql.exec(`DELETE FROM ${t} WHERE user_id = ?`, user.id);
    const people = this.sql.exec(`SELECT b AS id FROM friends WHERE a = ? UNION SELECT a FROM friends WHERE b = ?
      UNION SELECT to_id FROM friend_requests WHERE from_id = ? UNION SELECT from_id FROM friend_requests WHERE to_id = ?`,
      user.id, user.id, user.id, user.id).toArray().map(r => r.id);
    this.sql.exec('DELETE FROM lux_gifts WHERE to_id = ?', user.id);
    this.sql.exec('DELETE FROM trades WHERE from_id = ? OR to_id = ?', user.id, user.id);
    this.sql.exec('DELETE FROM friends WHERE a = ? OR b = ?', user.id, user.id);
    this.sql.exec('DELETE FROM friend_requests WHERE from_id = ? OR to_id = ?', user.id, user.id);
    this.ctx.waitUntil(Promise.resolve().then(() => people.forEach(id => this.tellUser(id, { event: 'FRIENDS' }))));
    this.sql.exec('DELETE FROM users WHERE id = ?', user.id);
    this.board = null;
    return json({ ok: true });
  }

  profile(url) {
    const id = url.searchParams.get('id');
    const name = url.searchParams.get('name');
    const cols = 'id, name, display_name, role, avatar, banner, banner_color, bio, equipped, created, streak, last_daily, status, status_until';
    let row;
    if (id) row = this.sql.exec(`SELECT ${cols} FROM users WHERE id = ?`, id).toArray()[0];
    else if (name) row = this.sql.exec(`SELECT ${cols} FROM users WHERE name_key = ?`, name.trim().toLowerCase()).toArray()[0];
    if (!row) return json({ profile: null });
    const role = this.roleOf(row.role);
    let cosmetics = {};
    try { cosmetics = JSON.parse(row.equipped || '{}'); } catch (e) {}
    return json({ profile: {
      id: row.id, username: row.name, displayName: row.display_name || null, role: role.id, roleName: role.name, roleColor: role.color,
      avatar: row.avatar || null, banner: row.banner || null, bannerColor: row.banner_color || null, bio: row.bio || '',
      cosmetics, joined: row.created, streak: liveStreak(row.streak, row.last_daily), status: liveStatus(row)
    } });
  }

  // Profile pictures and banners: both are stored in FILES; the old one is removed when it changes.
  async setPicture(user, request, kind) {
    const pic = kind === 'banner'
      ? { max: MAX_BANNER, label: 'Banners', column: 'banner', prefix: 'banner/' }
      : { max: MAX_AVATAR, label: 'Profile pictures', column: 'avatar', prefix: 'pfp/' };
    const refuse = async (message, status) => { await skipBody(request); return fail(message, status); };
    if (!this.env.FILES) return refuse(pic.label + ' aren’t set up.', 503);
    const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!AVATAR_TYPES.includes(type)) return refuse(pic.label + ' can be PNG, JPEG, GIF or WebP.', 415);
    if (Number(request.headers.get('content-length') || 0) > pic.max) return refuse(pic.label + ' can be at most ' + mb(pic.max) + '.', 413);
    if (this.limited('picture:' + user.id, 10, 600e3)) return refuse('Too many changes. Wait a few minutes.', 429);
    const data = await request.arrayBuffer();
    if (!data.byteLength) return fail('That picture is empty.');
    if (data.byteLength > pic.max) return fail(pic.label + ' can be at most ' + mb(pic.max) + '.', 413);
    if (await this.storedBytes() + data.byteLength > FILES_CAP) return fail('Lumen’s file storage is full right now, so ' + pic.label.toLowerCase() + ' can’t be changed.', 507);
    const key = pic.prefix + user.id + '/' + crypto.randomUUID().slice(0, 8);
    await this.env.FILES.put(key, data, { httpMetadata: { contentType: type } });
    this.sql.exec('INSERT OR REPLACE INTO file_sizes (key, size) VALUES (?, ?)', key, data.byteLength);
    this.sql.exec(`UPDATE users SET ${pic.column} = ? WHERE id = ?`, key, user.id);
    if (user[pic.column]) this.dropFiles([user[pic.column]]);
    if (pic.column === 'avatar') this.announceLook(user.id);
    return json({ [pic.column]: key });
  }

  setBanner(user, request) { return this.setPicture(user, request, 'banner'); }

  clearBanner(user) {
    this.sql.exec('UPDATE users SET banner = NULL WHERE id = ?', user.id);
    if (user.banner) this.dropFiles([user.banner]);
    return json({ banner: null });
  }

  editProfile(user, body) {
    const sets = [], args = [];
    if ('bio' in body) {
      const bio = String(body.bio ?? '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      if ([...bio].length > MAX_BIO) return fail('Your bio can be at most ' + MAX_BIO + ' characters.');
      sets.push('bio = ?'); args.push(bio);
    }
    if ('bannerColor' in body) {
      const c = body.bannerColor;
      if (c !== null && !/^#[0-9a-f]{6}$/i.test(String(c))) return fail('Pick a color like #5865f2.');
      sets.push('banner_color = ?'); args.push(c === null ? null : String(c).toLowerCase());
    }
    let shown = false;   // something others see right away changed
    if ('status' in body) {
      const text = cleanStatus(body.status), until = Math.floor(Number(body.statusUntil) || 0);
      if ([...text].length > MAX_STATUS) return fail('Your status can be at most ' + MAX_STATUS + ' characters.');
      if (text) {
        if (user.timeout_until > Date.now()) return fail('You can’t set a status while you’re timed out.', 403);
        if (user.role !== 'owner' && hasLink(text)) return fail('Links can’t be used in a status.', 403);
        if (until && (until <= Date.now() || until > Date.now() + STATUS_LONGEST)) return fail('Pick when your status should clear again.');
      }
      if (text !== user.status || (text && until !== user.status_until)) {
        if (this.limited('status:' + user.id, 15, 600e3)) return fail('Too many status changes. Wait a few minutes.', 429);
        shown = true;
      }
      sets.push('status = ?', 'status_until = ?'); args.push(text, text ? until : 0);
    }
    if ('displayName' in body) {
      const name = cleanDisplayName(body.displayName);
      if (name && [...name].length > MAX_DISPLAY_NAME) return fail('Your display name can be at most ' + MAX_DISPLAY_NAME + ' characters.');
      if (name !== (user.display_name || null)) {
        if (this.limited('rename:' + user.id, 10, 600e3)) return fail('Too many name changes. Wait a few minutes.', 429);
        shown = true;
      }
      sets.push('display_name = ?'); args.push(name);
    }
    if (sets.length) this.sql.exec(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, ...args, user.id);
    if (shown) this.announceLook(user.id);
    const row = this.sql.exec('SELECT bio, banner_color, display_name, status, status_until FROM users WHERE id = ?', user.id).toArray()[0];
    return json({ bio: row.bio, bannerColor: row.banner_color, displayName: row.display_name || null, status: liveStatus(row) });
  }

  setAvatar(user, request) { return this.setPicture(user, request, 'avatar'); }

  clearAvatar(user) {
    this.sql.exec('UPDATE users SET avatar = NULL WHERE id = ?', user.id);
    if (user.avatar) this.dropFiles([user.avatar]);
    this.announceLook(user.id);
    return json({ avatar: null });
  }

  // Files ------------------------------------------------------------------------------------------------

  // Before the Worker stores an upload: may this person send a file here? Returns the key to store it under.
  async uploadCheck(user, url) {
    const room = this.room(user, url.searchParams.get('channel'));
    if (!room) return this.roomFail(user, url.searchParams.get('channel'), 'You can’t send files there.');
    if (!room.special && room.postRank > user.rank) return fail('Only some roles can post in #' + room.name + '.', 403);
    if (!room.attachments) return fail('Files aren’t allowed in #' + room.name + '.', 403);
    if (user.timeout_until > Date.now()) return fail('You’re timed out until ' + when(user.timeout_until) + '.', 403);
    if (user.role !== 'owner' && this.limited('upload:' + user.id, 30, 600e3)) return fail('You’re sending files too fast. Wait a few minutes.', 429);
    const type = url.searchParams.get('type'), size = Number(url.searchParams.get('size')) || 0;
    if (!FILE_TYPES.includes(type) || size <= 0 || size > MAX_FILE) return fail('Bad file.');
    if (await this.storedBytes() + size > FILES_CAP) return fail(STORAGE_FULL, 507);
    const name = cleanName(url.searchParams.get('name'));
    const key = 'f/' + crypto.randomUUID() + '/' + name;
    this.sql.exec('INSERT INTO uploads (key, user_id, channel, name, type, size, created) VALUES (?, ?, ?, ?, ?, ?, ?)', key, user.id, room.id, name, type, size, Date.now());
    // Files uploaded but never sent go after a day.
    this.dropFiles(this.sql.exec('SELECT key FROM uploads WHERE message_id IS NULL AND created < ?', Date.now() - DAY_MS).toArray().map(r => r.key));
    return json({ file: { key, name, type, size } });
  }

  // The files a message carries: uploaded by this person for this room, and not sent yet.
  pendingFiles(user, room, keys) {
    if (keys == null || (Array.isArray(keys) && !keys.length)) return [];
    if (!Array.isArray(keys)) throw oops('Bad attachments.');
    if (keys.length > MAX_ATTACH) throw oops('At most ' + MAX_ATTACH + ' files per message.');
    if (!room.attachments) throw oops('Files aren’t allowed here.', 403);
    return [...new Set(keys.map(String))].map(k => {
      const f = this.sql.exec('SELECT key, name, type, size FROM uploads WHERE key = ? AND user_id = ? AND channel = ? AND message_id IS NULL', k, user.id, room.id).toArray()[0];
      if (!f) throw oops('A file you attached is gone. Attach it again.');
      return f;
    });
  }

  // Deletes the stored files of the messages that match (do this before deleting the messages).
  // Before messages are deleted: their files and reactions go too.
  dropMessageFiles(where, ...args) {
    this.sql.exec(`DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE ${where})`, ...args);
    const keys = [];
    for (const m of this.sql.exec(`SELECT attachments FROM messages WHERE ${where} AND attachments != '[]'`, ...args).toArray()) {
      try { for (const a of JSON.parse(m.attachments)) keys.push(a.key); } catch (e) {}
    }
    this.dropFiles(keys);
  }

  // Bytes kept in FILES: attachments (their sizes are in uploads, counted from the moment they're allowed, so two
  // uploads at once can't both squeeze in) plus everything else (file_sizes: profile pictures, banners). The first
  // time, the bucket is listed once to size the files stored before this was counted.
  async storedBytes() {
    if (this.env.FILES && !this.sql.exec("SELECT 1 FROM meta WHERE k = 'files-sized'").toArray().length) {
      this.sizing = this.sizing || (async () => {
        let cursor;
        do {
          const page = await this.env.FILES.list({ cursor, limit: 1000 });
          for (const o of page.objects) {
            if (!this.sql.exec('SELECT 1 FROM uploads WHERE key = ?', o.key).toArray().length) {
              this.sql.exec('INSERT OR IGNORE INTO file_sizes (key, size) VALUES (?, ?)', o.key, o.size);
            }
          }
          cursor = page.truncated ? page.cursor : undefined;
        } while (cursor);
        this.sql.exec("INSERT OR IGNORE INTO meta (k, v) VALUES ('files-sized', '1')");
      })().finally(() => { this.sizing = null; });
      await this.sizing;
    }
    const a = this.sql.exec('SELECT COALESCE(SUM(size), 0) AS n FROM uploads').one().n;
    const b = this.sql.exec('SELECT COALESCE(SUM(size), 0) AS n FROM file_sizes').one().n;
    return a + b;
  }

  dropFiles(keys) {
    keys = keys.filter(k => typeof k === 'string' && FILE_KEY.test(k));
    if (!keys.length) return;
    for (const k of keys) { this.sql.exec('DELETE FROM uploads WHERE key = ?', k); this.sql.exec('DELETE FROM file_sizes WHERE key = ?', k); }
    if (!this.env.FILES) return;
    for (let i = 0; i < keys.length; i += 1000) this.ctx.waitUntil(this.env.FILES.delete(keys.slice(i, i + 1000)).catch(() => {}));
  }

  // Messages -----------------------------------------------------------------------------------------------

  history(user, url) {
    const room = this.room(user, url.searchParams.get('channel'));
    if (!room) return this.roomFail(user, url.searchParams.get('channel'), 'You can’t open that channel.');
    const limit = Math.max(1, Math.min(200, parseInt(url.searchParams.get('limit'), 10) || 100));
    const before = parseInt(url.searchParams.get('before'), 10) || Number.MAX_SAFE_INTEGER;
    const rows = this.sql.exec(
      `SELECT * FROM (SELECT ${MESSAGE_COLS} ${MESSAGE_FROM} WHERE m.channel = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?) ORDER BY id ASC`,
      room.id, before, limit
    ).toArray();
    return json({ messages: this.withReactions(rows.map(row)) });
  }

  // Friends -------------------------------------------------------------------------------------------------

  friendLists(userId) {
    const people = (sql, ...args) => this.sql.exec(sql, ...args).toArray().map(r => ({
      id: r.id, username: r.name, displayName: r.display_name || null, avatar: r.avatar || null, role: r.role,
      ...(r.since !== undefined ? { since: r.since, status: liveStatus(r) } : { at: r.at })
    }));
    return {
      friends: people(`SELECT u.id, u.name, u.display_name, u.avatar, u.role, u.status, u.status_until, f.created AS since FROM friends f
        JOIN users u ON u.id = CASE WHEN f.a = ? THEN f.b ELSE f.a END WHERE f.a = ? OR f.b = ? ORDER BY u.name_key`, userId, userId, userId),
      incoming: people(`SELECT u.id, u.name, u.display_name, u.avatar, u.role, r.created AS at FROM friend_requests r JOIN users u ON u.id = r.from_id
        WHERE r.to_id = ? ORDER BY r.created DESC`, userId),
      outgoing: people(`SELECT u.id, u.name, u.display_name, u.avatar, u.role, r.created AS at FROM friend_requests r JOIN users u ON u.id = r.to_id
        WHERE r.from_id = ? ORDER BY r.created DESC`, userId)
    };
  }

  areFriends(x, y) {
    const [a, b] = [x, y].sort();
    return this.sql.exec('SELECT 1 FROM friends WHERE a = ? AND b = ?', a, b).toArray().length > 0;
  }

  makeFriends(x, y, at = Date.now()) {
    const [a, b] = [x, y].sort();
    this.sql.exec('DELETE FROM friend_requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)', x, y, y, x);
    this.sql.exec('INSERT OR IGNORE INTO friends (a, b, created) VALUES (?, ?, ?)', a, b, at);
  }

  // Sends to every page someone has open (any channel).
  tellUser(userId, payload) {
    const live = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (att(ws).user === userId) { try { ws.send(live); } catch (e) {} }
    }
  }

  friendAction(user, action, body) {
    const done = (message, other) => {
      if (other) this.tellUser(other, { event: 'FRIENDS' });
      return json({ message, ...this.friendLists(user.id) });
    };
    if (action === 'request') {
      const key = String(body.username || '').trim().replace(/^@/, '').toLowerCase();
      if (!key) return fail('Type a username first.');
      const them = this.sql.exec('SELECT id, name FROM users WHERE name_key = ?', key).toArray()[0];
      if (!them) return fail('No one is called ' + String(body.username).trim() + '.', 404);
      if (them.id === user.id) return fail('You can’t add yourself.');
      if (this.areFriends(user.id, them.id)) return fail('You and ' + them.name + ' are already friends.', 409);
      if (this.sql.exec('SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ?', them.id, user.id).toArray().length) {
        this.makeFriends(user.id, them.id);
        return done('You and ' + them.name + ' are friends now!', them.id);
      }
      if (this.sql.exec('SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ?', user.id, them.id).toArray().length) {
        return fail('You already sent ' + them.name + ' a request.', 409);
      }
      if (user.role !== 'owner' && this.limited('friend:' + user.id, 20, 600e3)) return fail('You’re sending requests too fast. Wait a few minutes.', 429);
      if (this.sql.exec('SELECT COUNT(*) AS n FROM friend_requests WHERE from_id = ?', user.id).toArray()[0].n >= MAX_PENDING) {
        return fail('You have ' + MAX_PENDING + ' requests waiting. Cancel some first.', 409);
      }
      if (this.friendCount(user.id) >= MAX_FRIENDS) return fail('You have the most friends you can have (' + MAX_FRIENDS + ').', 409);
      this.sql.exec('INSERT INTO friend_requests (from_id, to_id, created) VALUES (?, ?, ?)', user.id, them.id, Date.now());
      return done('Request sent to ' + them.name + '!', them.id);
    }
    const id = String(body.id || '');
    if (!IS_ID.test(id)) return fail('Who?');
    const name = (this.sql.exec('SELECT name FROM users WHERE id = ?', id).toArray()[0] || {}).name || 'them';
    if (action === 'accept') {
      if (!this.sql.exec('SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ?', id, user.id).toArray().length) return fail('That request is gone.', 404);
      if (this.friendCount(user.id) >= MAX_FRIENDS) return fail('You have the most friends you can have (' + MAX_FRIENDS + ').', 409);
      this.makeFriends(user.id, id);
      return done('You and ' + name + ' are friends now!', id);
    }
    if (action === 'decline') {
      this.sql.exec('DELETE FROM friend_requests WHERE from_id = ? AND to_id = ?', id, user.id);
      return done('Request declined.', id);
    }
    if (action === 'cancel') {
      this.sql.exec('DELETE FROM friend_requests WHERE from_id = ? AND to_id = ?', user.id, id);
      return done('Request cancelled.', id);
    }
    if (action === 'remove') {
      const [a, b] = [user.id, id].sort();
      this.sql.exec('DELETE FROM friends WHERE a = ? AND b = ?', a, b);
      this.dmRead(a, 'dm_' + a + '_' + b); this.dmRead(b, 'dm_' + a + '_' + b);   // that DM is closed now
      return done('Removed ' + name + ' from your friends.', id);
    }
    return fail('Not found', 404);
  }

  friendCount(userId) {
    return this.sql.exec('SELECT COUNT(*) AS n FROM friends WHERE a = ? OR b = ?', userId, userId).toArray()[0].n;
  }

  // The old way: requests and accepts were JSON messages in one channel everyone could read. Replays them in
  // order into the new tables (only for accounts that still exist), then deletes them.
  moveFriendBus() {
    const exists = new Set(this.sql.exec('SELECT id FROM users').toArray().map(r => r.id));
    for (const m of this.sql.exec('SELECT content, user_id, created FROM messages WHERE channel = ? ORDER BY id', FRIEND_BUS).toArray()) {
      let p;
      try { p = JSON.parse(m.content); } catch (e) { continue; }
      if (!p || p.from_id !== m.user_id || !exists.has(p.from_id) || !exists.has(p.to_id) || p.from_id === p.to_id) continue;
      // An accept only counts if it answers a real request (the old channel let anyone post one).
      if (p.event === 'friend_accept') {
        if (this.sql.exec('SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ?', p.to_id, p.from_id).toArray().length) this.makeFriends(p.from_id, p.to_id, m.created);
      } else if (p.event === 'friend_request' && !this.areFriends(p.from_id, p.to_id)) {
        const back = this.sql.exec('SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ?', p.to_id, p.from_id).toArray().length;
        if (back) this.makeFriends(p.from_id, p.to_id, m.created);
        else this.sql.exec('INSERT OR IGNORE INTO friend_requests (from_id, to_id, created) VALUES (?, ?, ?)', p.from_id, p.to_id, m.created);
      }
    }
    this.sql.exec('DELETE FROM messages WHERE channel = ?', FRIEND_BUS);
  }

  // Adds reactions to message rows: [{emoji, count, users, names}], in the order each emoji was first used.
  withReactions(messages) {
    const ids = messages.map(m => m.id);
    const by = new Map(ids.map(id => [id, []]));
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90);
      const list = this.sql.exec(
        `SELECT r.message_id, r.emoji, r.user_id, COALESCE(u.display_name, u.name) AS name FROM reactions r LEFT JOIN users u ON u.id = r.user_id
         WHERE r.message_id IN (${part.map(() => '?').join(',')}) ORDER BY r.created, r.rowid`, ...part).toArray();
      for (const r of list) {
        const groups = by.get(r.message_id);
        let g = groups.find(x => x.emoji === r.emoji);
        if (!g) groups.push(g = { emoji: r.emoji, count: 0, users: [], names: [] });
        g.count++;
        g.users.push(r.user_id);
        if (g.names.length < 15 && r.name) g.names.push(r.name);
      }
    }
    for (const m of messages) m.reactions = by.get(m.id) || [];
    for (const m of messages) if (m.type === 'drop') m.drop = dropView(this, m.id);
    const mentioned = [...new Set(messages.flatMap(m => (m.mentions || []).map(x => x.id)))];
    const shown = new Map();
    for (let i = 0; i < mentioned.length; i += 90) {
      const part = mentioned.slice(i, i + 90);
      for (const u of this.sql.exec(`SELECT id, display_name FROM users WHERE id IN (${part.map(() => '?').join(',')}) AND display_name IS NOT NULL`, ...part).toArray()) {
        shown.set(u.id, u.display_name);
      }
    }
    if (shown.size) for (const m of messages) for (const x of m.mentions || []) if (shown.has(x.id)) x.display_name = shown.get(x.id);
    return messages;
  }

  react(user, body) {
    const msg = this.sql.exec('SELECT id, channel, type, user_id FROM messages WHERE id = ?', Number(body.id) || 0).toArray()[0];
    if (!msg) return fail('That message is gone.', 404);
    const room = this.room(user, msg.channel);
    if (!room) return this.roomFail(user, msg.channel, 'You can’t react there.');
    if (user.timeout_until > Date.now()) return fail('You’re timed out until ' + when(user.timeout_until) + '.', 403);
    const emoji = String(body.emoji || '').trim();
    if (!EMOJI.test(emoji)) return fail('That isn’t an emoji.');
    if (user.role !== 'owner' && this.limited('react:' + user.id, 20, 10e3)) return fail('You’re reacting too fast. Slow down a little.', 429);
    const had = this.sql.exec('SELECT 1 FROM reactions WHERE message_id = ? AND emoji = ? AND user_id = ?', msg.id, emoji, user.id).toArray().length;
    if (had) this.sql.exec('DELETE FROM reactions WHERE message_id = ? AND emoji = ? AND user_id = ?', msg.id, emoji, user.id);
    else {
      const kinds = this.sql.exec('SELECT COUNT(DISTINCT emoji) AS n, SUM(emoji = ?) AS here FROM reactions WHERE message_id = ?', emoji, msg.id).toArray()[0];
      if (!kinds.here && kinds.n >= MAX_REACTIONS) return fail('That message has the most reactions it can have.', 409);
      this.sql.exec('INSERT INTO reactions (message_id, user_id, emoji, created) VALUES (?, ?, ?, ?)', msg.id, user.id, emoji, Date.now());
      if (msg.user_id !== user.id) questHit(this, user.id, 'react', 'm' + msg.id);
    }
    const reactions = this.withReactions([{ id: msg.id }])[0].reactions;
    this.broadcast(msg.channel, { event: 'REACT', message_id: msg.id, reactions });
    return json({ reactions });
  }

  // One message as everyone sees it: the sender's current picture and cosmetics, and a preview of what it replies to.
  messageRow(id) {
    const r = this.sql.exec(`SELECT ${MESSAGE_COLS} ${MESSAGE_FROM} WHERE m.id = ?`, id).toArray()[0];
    return r ? this.withReactions([row(r)])[0] : null;
  }

  editMessage(user, body) {
    const msg = this.sql.exec('SELECT id, channel, user_id, type, attachments, mentions, everyone FROM messages WHERE id = ?', Number(body.id) || 0).toArray()[0];
    if (!msg) return fail('That message is gone.', 404);
    if (msg.user_id !== user.id) return fail('You can only edit your own messages.', 403);
    if (msg.type !== 'text' || msg.channel === FRIEND_BUS) return fail('That message can’t be edited.');
    if (user.timeout_until > Date.now()) return fail('You’re timed out until ' + when(user.timeout_until) + '.', 403);
    const content = String(body.content || '').trim();
    let files = [];
    try { files = JSON.parse(msg.attachments || '[]'); } catch (e) {}
    if (!content && !files.length) return fail('A message needs some text. Delete it instead.');
    if (content.length > MAX_TEXT) return fail('Messages can be at most ' + MAX_TEXT + ' characters.');
    if (user.role !== 'owner' && hasLink(content)) return fail('Links can’t be sent in chat.', 403);
    if (user.role !== 'owner' && this.limited('edit:' + user.id, 10, 10e3)) return fail('You’re editing too fast. Slow down a little.', 429);
    const tags = this.mentionsIn(user, content);
    this.sql.exec('UPDATE messages SET content = ?, edited = ?, mentions = ?, everyone = ? WHERE id = ?',
      content, Date.now(), JSON.stringify(tags.mentions), tags.everyone ? 1 : 0, msg.id);
    this.indexMentions(msg.id);
    const message = this.messageRow(msg.id);
    this.broadcast(msg.channel, { event: 'UPDATE', new: message });
    this.pingMentions({ ...msg, reply_to: null });   // the people it mentioned before
    this.pingMentions({ ...msg, mentions: JSON.stringify(tags.mentions), everyone: tags.everyone ? 1 : 0, reply_to: null });
    return json({ message });
  }

  // Someone changed their picture or cosmetics: open pages redraw that person's messages.
  announceLook(userId) {
    const u = this.sql.exec('SELECT id, display_name, avatar, equipped, role, status, status_until FROM users WHERE id = ?', userId).toArray()[0];
    if (!u) return;
    let cosmetics = {};
    try { cosmetics = JSON.parse(u.equipped || '{}'); } catch (e) {}
    this.broadcastAll({ event: 'LOOK', user: { id: u.id, displayName: u.display_name || null, avatar: u.avatar || null, cosmetics, role: u.role, status: liveStatus(u) } });
  }

  post(user, body) {
    const room = this.room(user, body.channel);
    if (!room) return this.roomFail(user, body.channel, 'You can’t post in that channel.');
    const type = body.type === 'party' ? 'party' : 'text';
    if (body.type && body.type !== 'text' && body.type !== 'party') return fail('Unknown message type.');
    if (type === 'party' && room.id === FRIEND_BUS) return fail('You can’t start a call there.');
    if (user.timeout_until > Date.now()) {
      return fail('You’re timed out until ' + when(user.timeout_until) + (user.timeout_reason ? ' (' + user.timeout_reason + ')' : '') + '.', 403);
    }
    if (!room.special && room.postRank > user.rank) return fail('Only some roles can post in #' + room.name + '.', 403);
    const files = type === 'text' ? this.pendingFiles(user, room, body.attachments) : [];
    const content = type === 'party' ? user.name + ' started a call' : String(body.content || '').trim();
    if (!content && !files.length) return fail('Type a message first.');
    if (content.length > MAX_TEXT) return fail('Messages can be at most ' + MAX_TEXT + ' characters.');
    if (type === 'text' && room.id !== FRIEND_BUS && user.role !== 'owner' && hasLink(content)) return fail('Links can’t be sent in chat.', 403);
    if (room.id === FRIEND_BUS) {
      // Friend requests: only about yourself.
      let p;
      try { p = JSON.parse(content); } catch (e) { return fail('Bad friend request.'); }
      if (!p || p.from_id !== user.id || p.from_username !== user.name || !['friend_request', 'friend_accept'].includes(p.event)
        || typeof p.to_id !== 'string' || !IS_ID.test(p.to_id)) return fail('Bad friend request.');
    }
    if (!room.special && room.slowmode > 0 && !this.can(user, 'bypass_slowmode')) {
      const last = this.sql.exec('SELECT created FROM messages WHERE channel = ? AND user_id = ? ORDER BY id DESC LIMIT 1', room.id, user.id).toArray()[0];
      const wait = last ? Math.ceil((last.created + room.slowmode * 1000 - Date.now()) / 1000) : 0;
      if (wait > 0) return fail('Slowmode is on in #' + room.name + ' (' + seconds(room.slowmode) + '). Wait ' + seconds(wait) + '.', 429);
    }
    if (user.role !== 'owner' && this.limited('msg:' + user.id, 8, 10e3)) return fail('You’re sending messages too fast. Slow down a little.', 429);

    let replyTo = null, replyOther = false;
    if (body.reply_to != null && type === 'text' && room.id !== FRIEND_BUS) {
      const target = this.sql.exec('SELECT id, user_id FROM messages WHERE id = ? AND channel = ?', Number(body.reply_to) || 0, room.id).toArray()[0];
      if (!target) return fail('The message you’re replying to is gone.', 404);
      replyTo = target.id;
      replyOther = target.user_id !== user.id;
    }
    const partyId = type === 'party' ? 'party_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16) : null;
    const tags = type === 'text' && room.id !== FRIEND_BUS ? this.mentionsIn(user, content) : { mentions: [], everyone: false };
    const saved = this.sql.exec(
      'INSERT INTO messages (channel, user_id, username, content, type, created, role, cosmetics, attachments, party_id, reply_to, mentions, everyone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *',
      room.id, user.id, user.name, content, type, Date.now(), user.role, user.equipped || '{}', JSON.stringify(files), partyId, replyTo,
      JSON.stringify(tags.mentions), tags.everyone ? 1 : 0
    ).toArray()[0];
    for (const f of files) this.sql.exec('UPDATE uploads SET message_id = ? WHERE key = ?', saved.id, f.key);
    if (type === 'text' && !room.special) this.sql.exec('UPDATE users SET sent = sent + 1 WHERE id = ?', user.id);   // the leaderboard
    this.indexMentions(saved.id, true);
    // Keep each room to its latest KEEP_PER_ROOM messages (and their files).
    if (saved.id % 50 === 0) {
      const cut = 'channel = ? AND id <= (SELECT id FROM messages WHERE channel = ? ORDER BY id DESC LIMIT 1 OFFSET ?)';
      this.dropMessageFiles(cut, room.id, room.id, KEEP_PER_ROOM);
      this.sql.exec('DELETE FROM messages WHERE ' + cut, room.id, room.id, KEEP_PER_ROOM);
      this.sql.exec('DELETE FROM mention_index WHERE created < ?', Date.now() - 31 * DAY_MS);
      // Someone who never comes back: remember only their latest 100 unread in this DM.
      const to = this.dmOther(room.id, user.id);
      if (to) this.sql.exec(`DELETE FROM dm_unread WHERE user_id = ? AND channel = ? AND message_id <=
        (SELECT message_id FROM dm_unread WHERE user_id = ? AND channel = ? ORDER BY message_id DESC LIMIT 1 OFFSET 100)`, to, room.id, to, room.id);
    }
    const message = this.messageRow(saved.id) || row({ ...saved, avatar: user.avatar });
    this.broadcast(room.id, { event: 'INSERT', new: message });
    this.pingMentions(saved);
    this.dmUnread(saved);
    if (room.id !== FRIEND_BUS) this.notifyMessage(saved, message, room);
    if (type === 'text' && !room.special) questHit(this, user.id, 'chat');
    if (replyOther) questHit(this, user.id, 'reply');
    return json({ message });
  }

  // Unread mentions of you: @you, @everyone and replies to your messages, from other people, newer than when you
  // last read that channel (or marked everything read). Only channels you can open now count; DMs don't.
  mentionCounts(user) {
    const me = this.sql.exec('SELECT created, mentions_read FROM users WHERE id = ?', user.id).toArray()[0];
    const since = Math.max(me ? me.created : 0, me ? me.mentions_read : 0, Date.now() - 30 * DAY_MS);
    // Your rows in mention_index (messages still there) and the recent @everyone messages: never every message.
    const rows = this.sql.exec(
      `SELECT t.channel, COUNT(*) AS n, MIN(t.id) AS first FROM (
         SELECT m.id, m.channel, m.created FROM mention_index x JOIN messages m ON m.id = x.message_id
           WHERE x.user_id = ? AND x.created > ?
         UNION
         SELECT m.id, m.channel, m.created FROM messages m INDEXED BY messages_everyone
           WHERE m.everyone = 1 AND m.created > ? AND m.user_id != ? AND m.type = 'text'
       ) t LEFT JOIN mention_reads r ON r.user_id = ? AND r.channel = t.channel
       WHERE t.created > COALESCE(r.at, 0) AND t.channel NOT LIKE 'dm!_%' ESCAPE '!'
       GROUP BY t.channel`,
      user.id, since, since, user.id, user.id
    ).toArray();
    const out = { total: 0, servers: {}, channels: {}, first: null };
    for (const r of rows) {
      if (!this.room(user, r.channel)) continue;   // a channel you can't see (anymore)
      const cs = CS_CHANNEL.exec(r.channel);
      const server = cs ? cs[1] : 'official';
      out.channels[r.channel] = r.n;
      out.servers[server] = (out.servers[server] || 0) + r.n;
      out.total += r.n;
      if (!out.first || r.first < out.first.id) out.first = { channel: r.channel, server, id: r.first };
    }
    return out;
  }

  readMentions(user, body) {
    const now = Date.now();
    if (body && body.all) {
      this.sql.exec('UPDATE users SET mentions_read = ? WHERE id = ?', now, user.id);
      this.sql.exec('DELETE FROM mention_reads WHERE user_id = ?', user.id);
    } else {
      const channel = String((body && body.channel) || '');
      if (!this.room(user, channel)) return fail('You can’t open that channel.', 403);
      this.sql.exec('INSERT INTO mention_reads (user_id, channel, at) VALUES (?, ?, ?) ON CONFLICT (user_id, channel) DO UPDATE SET at = excluded.at',
        user.id, channel, now);
    }
    this.toUser(user.id, { event: 'MENTIONS' });   // your other tabs clear their badges too
    return json(this.mentionCounts(user));
  }

  // Unread DMs, for the red count on Messages: one dm_unread row per message (or call) the other person hasn't seen.
  // Their open pages get the counts themselves ({event:"DMS"}), so nobody has to ask for them.
  // dmOther: who else is in this DM. Null if it isn't your DM (or the ids are the wrong way round, which no page uses).
  dmOther(channel, userId) {
    const dm = DM_RE.exec(channel);
    return dm && dm[1] < dm[2] && (dm[1] === userId || dm[2] === userId) ? (dm[1] === userId ? dm[2] : dm[1]) : null;
  }
  dmUnread(msg) {
    const to = this.dmOther(msg.channel, msg.user_id);
    if (!to) return;
    this.sql.exec('INSERT OR IGNORE INTO dm_unread (user_id, channel, message_id) VALUES (?, ?, ?)', to, msg.channel, msg.id);
    this.dmPing(to);
    this.dmRead(msg.user_id, msg.channel);   // answering counts as having read it
  }
  dmRead(userId, channel) {
    if (this.sql.exec('DELETE FROM dm_unread WHERE user_id = ? AND channel = ?', userId, channel).rowsWritten) this.dmPing(userId);
  }
  dmCounts(userId) {
    const dms = {};
    for (const r of this.sql.exec('SELECT d.channel, COUNT(*) AS n FROM dm_unread d JOIN messages m ON m.id = d.message_id WHERE d.user_id = ? GROUP BY d.channel', userId)) dms[r.channel] = r.n;
    return { event: 'DMS', dms };
  }
  dmPing(userId) {
    if (this.ctx.getWebSockets('u:' + userId).length) this.toUser(userId, this.dmCounts(userId));
  }

  // A message mentions or replies to people (or @everyone): their open pages refresh their mention counts.
  // The people a message mentions or replies to (not its author).
  mentionTargets(msg) {
    let ids = [];
    try { ids = JSON.parse(msg.mentions || '[]').map(m => m && m.id); } catch (e) {}
    if (msg.reply_to) {
      const to = this.sql.exec('SELECT user_id FROM messages WHERE id = ?', msg.reply_to).toArray()[0];
      if (to) ids.push(to.user_id);
    }
    return [...new Set(ids)].filter(id => typeof id === 'string' && id && id !== msg.user_id);
  }
  // mention_index rows for one message, made again from the message (fresh: a new message, which has none yet).
  indexMentions(id, fresh) {
    if (!fresh) this.sql.exec('DELETE FROM mention_index WHERE message_id = ?', id);
    const m = this.sql.exec('SELECT id, channel, user_id, type, created, mentions, reply_to FROM messages WHERE id = ?', id).toArray()[0];
    if (!m || m.type !== 'text' || m.channel.startsWith('dm_') || m.channel === FRIEND_BUS) return;
    for (const uid of this.mentionTargets(m)) {
      this.sql.exec('INSERT OR IGNORE INTO mention_index (user_id, message_id, channel, created) VALUES (?, ?, ?, ?)', uid, m.id, m.channel, m.created);
    }
  }

  pingMentions(msg) {
    if (!msg || msg.type !== 'text' || DM_RE.test(msg.channel)) return;
    const live = JSON.stringify({ event: 'MENTIONS', channel: msg.channel });
    if (msg.everyone) {
      for (const ws of this.ctx.getWebSockets()) { const a = att(ws); if (a.user && !a.call && a.user !== msg.user_id) { try { ws.send(live); } catch (e) {} } }
      return;
    }
    for (const id of this.mentionTargets(msg)) this.toUser(id, live);
  }

  // A new message (or call) for the notify sockets (see the ticket): only people who can open the room, never the sender.
  // DMs, mentions of you, replies to you and @everyone are "direct" and go to everyone's; the rest only to "all".
  // People who have no Lumen page open get the same as Web Push (pushMessage), if they turned that on.
  notifyMessage(saved, message, room) {
    const socks = this.ctx.getWebSockets('notify');
    const dm = DM_RE.exec(room.id);
    const pushes = this.pushCandidates(saved, dm, message);
    if (!socks.length && !pushes.length) return;
    const where = { channel: room.id, name: room.name || null, server: null };
    let who = null;   // who may open it; null: an official channel, decided by rank
    if (dm) who = new Set([dm[1], dm[2]]);
    else if (room.server) {
      const srv = this.csRow(room.server);
      if (srv) where.server = { id: srv.id, name: srv.name, icon: srv.icon || '' };
      who = new Set(this.sql.exec('SELECT user_id FROM cserver_members WHERE server_id = ?', room.server).toArray().map(r => r.user_id));
    }
    const tagged = new Set();
    if (saved.type === 'text') {
      try { for (const m of JSON.parse(saved.mentions || '[]')) if (m && m.id) tagged.add(m.id); } catch (e) {}
      if (message.reply && message.reply.user_id) tagged.add(message.reply.user_id);
    }
    const roles = !who && room.viewRank > 0 ? this.roles() : null;
    const seen = new Map();
    const canSee = id => {   // may open the room; in a channel only some roles can see, by their role as it is now
      if (who && !who.has(id)) return false;
      if (!roles) return true;
      if (!seen.has(id)) {
        const u = this.sql.exec('SELECT role, banned FROM users WHERE id = ?', id).toArray()[0];
        seen.set(id, !!u && !u.banned && this.roleOf(u.role, roles).rank >= room.viewRank);
      }
      return seen.get(id);
    };
    const isDirect = id => !!dm || (saved.type === 'text' && (!!saved.everyone || tagged.has(id)));
    const out = {};
    for (const ws of socks) {
      const a = att(ws);
      if (!a.user || a.user === saved.user_id) continue;
      const direct = isDirect(a.user);
      if (!direct && a.notify !== 'all') continue;
      if (!canSee(a.user)) continue;
      const k = direct ? 'd' : 'n';
      if (!out[k]) out[k] = JSON.stringify({ event: 'NOTIFY', message, where, direct });
      try { ws.send(out[k]); } catch (e) {}
    }
    if (pushes.length) {
      // A Lumen page open anywhere shows it itself, unless they're all in the background where they can't (bare).
      const open = new Set(), links = new Map();
      for (const w of socks) { const a = att(w); if (a.bare) links.set(a.user, a.from); else open.add(a.user); }
      this.pushMessage(saved, message, where, !!dm, pushes.filter(p => !open.has(p.user_id) && canSee(p.user_id)), isDirect, links);
    }
  }

  // Web Push subscriptions that might want this message (pushMessage decides): the other person in a DM; in a room,
  // the people it mentions or replies to, everyone's for @everyone, and those set to "all". Only live sign-ins.
  pushCandidates(saved, dm, message) {
    if (saved.type !== 'text' && saved.type !== 'party') return [];
    const pick = 'SELECT s.endpoint, s.user_id, s.p256dh, s.auth, s.mode, s.calls FROM push_subs s JOIN sessions t ON t.token_hash = s.token_hash';
    let rows;
    if (dm) rows = this.sql.exec(pick + ' WHERE s.user_id = ?', dm[1] === saved.user_id ? dm[2] : dm[1]).toArray();
    else if (saved.type === 'text' && saved.everyone) rows = this.sql.exec(pick + ' LIMIT 500').toArray();
    else {
      rows = this.sql.exec(pick + " WHERE s.mode = 'all'").toArray();
      if (saved.type === 'text') {
        const ids = [];
        try { for (const m of JSON.parse(saved.mentions || '[]')) if (m && m.id) ids.push(m.id); } catch (e) {}
        if (message.reply && message.reply.user_id) ids.push(message.reply.user_id);
        const have = new Set(rows.map(r => r.endpoint));
        for (const id of [...new Set(ids)].slice(0, 20)) {
          for (const r of this.sql.exec(pick + ' WHERE s.user_id = ?', id).toArray()) if (!have.has(r.endpoint)) rows.push(r);
        }
      }
    }
    return rows.filter(r => r.user_id !== saved.user_id);
  }

  // Send it to each browser that wants it (by its settings, as Lumen's own popups decide), at most 40 at a time
  // (the free plan allows 50 outside calls per request), people it's for first. Gone subscriptions are removed.
  // links: account -> the Lumen link they have open, if any.
  pushMessage(saved, message, where, dm, subs, isDirect, links) {
    const call = saved.type === 'party';
    const list = subs.filter(s => call ? !!s.calls && (dm || s.mode === 'all') : s.mode !== 'off' && (s.mode === 'all' || isDirect(s.user_id)))
      .sort((a, b) => isDirect(b.user_id) - isDirect(a.user_id)).slice(0, 40);
    if (!list.length) return;
    const name = message.display_name || message.username || 'Someone';
    const place = dm ? '' : '#' + (where.name || 'chat') + ' · ' + (where.server ? where.server.name : 'Lumen');
    let body = String(message.content || '').replace(/\s+/g, ' ').trim();
    const files = Array.isArray(message.attachments) ? message.attachments.length : 0;
    if (files) body += (body ? '  ' : '') + '📎 ' + (files === 1 ? 'Sent a file' : 'Sent ' + files + ' files');
    if (body.length > 180) body = body.slice(0, 177) + '…';
    const pic = typeof message.avatar === 'string' && message.avatar.length < 400 && /^(https:\/\/|\/)/.test(message.avatar) ? message.avatar : '';
    const data = {
      t: call ? name + (dm ? ' is calling you' : ' started a call') : name + (dm ? '' : ' · ' + place),
      b: call ? (dm ? '' : place + '\n') + 'Open Lumen to join with video or voice only.' : body,
      i: pic,
      g: call ? 'lumen-call-' + (saved.party_id || '') : 'lumen-msg-' + where.channel,
      o: { w: where, r: { user_id: message.user_id, username: message.username, display_name: message.display_name || null, avatar: pic || null } }
    };
    this.ctx.waitUntil((async () => {
      const keys = await vapidKeys(this.sql);
      const gone = [];
      await Promise.all(list.map(async s => {
        const status = await sendPush(keys, s, { ...data, u: links.get(s.user_id) || undefined }, { ttl: call ? 60 : 3600, urgency: dm || call || isDirect(s.user_id) ? 'high' : 'normal' });
        if (status === 404 || status === 410) gone.push(s.endpoint);
      }));
      for (const e of gone) this.sql.exec('DELETE FROM push_subs WHERE endpoint = ?', e);
    })());
  }

  // This browser's Web Push subscription and its notification settings (Settings > Chat). Turning it on again
  // (another domain of ours, or after signing in again) replaces this browser's old one for this account.
  async pushSubscribe(user, request, body) {
    const sub = validSubscription(body.subscription);
    if (!sub) return fail('That push subscription can’t be used.');
    const dev = /^[\w-]{8,64}$/.test(body.dev || '') ? body.dev : sub.endpoint.slice(-64);
    const mode = ['all', 'mentions', 'off'].includes(body.mode) ? body.mode : 'mentions';
    const now = Date.now();
    this.sql.exec('DELETE FROM push_subs WHERE user_id = ? AND dev = ? AND endpoint != ?', user.id, dev, sub.endpoint);
    this.sql.exec(`INSERT INTO push_subs (endpoint, user_id, token_hash, dev, p256dh, auth, mode, calls, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, token_hash = excluded.token_hash, dev = excluded.dev,
        p256dh = excluded.p256dh, auth = excluded.auth, mode = excluded.mode, calls = excluded.calls, updated = excluded.updated`,
      sub.endpoint, user.id, await sha256(this.bearer(request)), dev, sub.p256dh, sub.auth, mode, body.calls === false ? 0 : 1, now);
    // at most 10 browsers per account: the ones not turned on for longest go
    this.sql.exec('DELETE FROM push_subs WHERE user_id = ? AND endpoint NOT IN (SELECT endpoint FROM push_subs WHERE user_id = ? ORDER BY updated DESC LIMIT 10)', user.id, user.id);
    return json({ ok: true });
  }

  pushUnsubscribe(user, body) {
    if (body.dev) this.sql.exec('DELETE FROM push_subs WHERE user_id = ? AND dev = ?', user.id, String(body.dev));
    else this.sql.exec('DELETE FROM push_subs WHERE user_id = ? AND endpoint = ?', user.id, String(body.endpoint || ''));
    return json({ ok: true });
  }

  // One browser has one subscription, made on one Lumen link; these reach it from the others.
  // Signing out only pauses it: signing in again on any link in that browser turns it back on (its token_hash is renewed).
  async pushSettings(user, request, body) {
    const hash = await sha256(this.bearer(request));
    const mode = ['all', 'mentions', 'off'].includes(body.mode) ? body.mode : 'mentions';
    const n = this.sql.exec(`UPDATE push_subs SET mode = ?, calls = ?, token_hash = ? WHERE user_id = ? AND dev = ? RETURNING endpoint`,
      mode, body.calls === false ? 0 : 1, hash, user.id, String(body.dev || '')).toArray().length;
    return json({ found: n > 0 });
  }
  async pushTest(user, body) {
    if (this.limited('push-test:' + user.id, 5, 60e3)) return fail('That’s a lot of tests. Wait a minute.', 429);
    const s = this.sql.exec('SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ? AND dev = ? AND token_hash IN (SELECT token_hash FROM sessions)', user.id, String(body.dev || '')).toArray()[0];
    if (!s) return json({ found: false });
    const status = await sendPush(await vapidKeys(this.sql), s, { t: 'Lumen', b: 'This is how a message looks while Lumen is in the background. 👋', g: 'lumen-test' }, { ttl: 60, urgency: 'high' });
    if (status === 404 || status === 410) this.sql.exec('DELETE FROM push_subs WHERE endpoint = ?', s.endpoint);
    return json({ found: status >= 200 && status < 300 });
  }

  toUser(userId, payload) {
    const live = typeof payload === 'string' ? payload : JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets('u:' + userId)) { try { ws.send(live); } catch (e) {} }
  }

  // The people a message mentions (@name, for accounts that exist) and whether it pings @everyone (only for those
  // allowed to; anyone else's @everyone is plain text). Lumen highlights the message for the people it mentions.
  mentionsIn(user, content) {
    const keys = new Set();
    for (const m of String(content).matchAll(/(^|[^a-zA-Z0-9._-])@([a-zA-Z0-9._-]{2,24})/g)) {
      const name = m[2].toLowerCase();
      keys.add(name);
      const trimmed = name.replace(/\.+$/, '');   // "@sam." at the end of a sentence
      if (trimmed.length >= 2) keys.add(trimmed);
      if (keys.size >= 40) break;
    }
    keys.delete('everyone');
    const list = [...keys];
    const mentions = list.length
      ? this.sql.exec(`SELECT id, name FROM users WHERE name_key IN (${list.map(() => '?').join(',')}) LIMIT 20`, ...list).toArray()
          .map(u => ({ id: u.id, username: u.name }))
      : [];
    const everyone = /(^|[^a-zA-Z0-9._-])@everyone(?![a-zA-Z0-9_-])/i.test(content) && this.can(user, 'mention_everyone');
    return { mentions, everyone };
  }

  // GET /~chat/users?q=<start of a name>: up to 8 accounts, for the @ list while typing.
  findUsers(user, url) {
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 24);
    if (!/^[a-z0-9._-]*$/.test(q)) return json({ users: [] });
    if (user.role !== 'owner' && this.limited('users:' + user.id, 30, 10e3)) return fail('Slow down a little.', 429);
    const like = q.replace(/[!%_]/g, c => '!' + c) + '%';
    const rows = this.sql.exec(
      `SELECT id, name, display_name, avatar, role FROM users WHERE (name_key LIKE ? ESCAPE '!' OR lower(display_name) LIKE ? ESCAPE '!')
       AND banned = 0 ORDER BY name_key LIKE ? ESCAPE '!' DESC, length(name_key), name_key LIMIT 8`, like, like, like
    ).toArray();
    return json({ users: rows.map(r => ({ id: r.id, username: r.name, displayName: r.display_name || null, avatar: r.avatar || null, role: r.role })) });
  }

  broadcast(channel, payload) {
    const live = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets(channel)) {
      if (CS_CHANNEL.test(channel) && att(ws).gone) continue; // removed from that server
      try { ws.send(live); } catch (e) {}
    }
  }

  broadcastAll(payload) {
    const live = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(live); } catch (e) {} }
  }

  deleteMessage(user, body) {
    const msg = this.sql.exec('SELECT m.id, m.channel, m.user_id, m.username, m.content, m.type, m.mentions, m.everyone, m.reply_to, u.role AS author_role FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?',
      Number(body.id) || 0).toArray()[0];
    if (!msg) return fail('That message is already gone.', 404);
    const own = msg.user_id === user.id;
    // In a custom server, its mods and admins can delete messages from people ranked below them there.
    const cs = CS_CHANNEL.exec(msg.channel);
    const serverMod = cs && this.csRank(user, cs[1]) >= CS_RANK.mod
      && this.csRank({ id: msg.user_id, role: msg.author_role }, cs[1]) < this.csRank(user, cs[1]);
    if (!own && !serverMod) {
      if (!this.can(user, 'manage_messages')) return fail('You can only delete your own messages.', 403);
      if (this.roleOf(msg.author_role || 'member').rank >= user.rank) return fail('You can’t delete messages from someone of your rank or higher.', 403);
      this.log(user, 'delete message', msg.username, '#' + msg.channel + ': ' + msg.content.slice(0, 200));
    }
    this.dropMessageFiles('id = ?', msg.id);
    this.pingMentions(msg);   // before the delete, so a reply still finds who it answered
    this.sql.exec('DELETE FROM messages WHERE id = ?', msg.id);
    if (msg.type === 'text' && !cs && !DM_RE.test(msg.channel)) this.sql.exec('UPDATE users SET sent = MAX(0, sent - 1) WHERE id = ?', msg.user_id);
    const to = this.dmOther(msg.channel, msg.user_id);
    if (to && this.sql.exec('DELETE FROM dm_unread WHERE user_id = ? AND channel = ? AND message_id = ?', to, msg.channel, msg.id).rowsWritten) this.dmPing(to);
    this.broadcast(msg.channel, { event: 'DELETE', old: { id: msg.id, channel: msg.channel } });
    return json({ ok: true });
  }

  purgeMessages(userId) {
    const gone = this.sql.exec('SELECT id, channel FROM messages WHERE user_id = ?', userId).toArray();
    this.dropMessageFiles('user_id = ?', userId);
    this.sql.exec('DELETE FROM messages WHERE user_id = ?', userId);
    this.sql.exec('UPDATE users SET sent = 0 WHERE id = ?', userId);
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
    const r = this.roleOf(t.role);
    if (r.rank >= actor.rank) throw oops(t.name + ' is ' + (r.id === 'owner' ? 'an owner' : r.name) + ', at or above your rank; you can’t do that to them.', 403);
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
    if (minutes && this.sql.exec("UPDATE users SET status = '', status_until = 0 WHERE id = ? AND status != '' RETURNING id", t.id).toArray().length) this.announceLook(t.id);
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
    this.board = null;   // off the leaderboards now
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

  modList() {
    const now = Date.now();
    const roles = this.roles();
    return json({
      staff: this.sql.exec("SELECT name, role FROM users WHERE role != 'member'").toArray()
        .map(r => ({ username: r.name, role: this.roleOf(r.role, roles).name, rank: this.roleOf(r.role, roles).rank }))
        .sort((a, b) => b.rank - a.rank),
      banned: this.sql.exec('SELECT name, ban_reason FROM users WHERE banned = 1 ORDER BY name_key').toArray().map(r => ({ username: r.name, reason: r.ban_reason || '' })),
      timedOut: this.sql.exec('SELECT name, timeout_until, timeout_reason FROM users WHERE timeout_until > ? ORDER BY timeout_until', now).toArray()
        .map(r => ({ username: r.name, until: r.timeout_until, reason: r.timeout_reason || '' }))
    });
  }

  members(url) {
    // Names can contain _ (a LIKE wildcard), so escape it and % rather than drop them.
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase().replace(/[!%_]/g, c => '!' + c);
    const rows = this.sql.exec(
      "SELECT id, name, role, banned, timeout_until FROM users WHERE name_key LIKE ? ESCAPE '!' ORDER BY name_key LIMIT 30", q + '%'
    ).toArray();
    const roles = this.roles(), now = Date.now();
    return json({ members: rows.map(r => ({
      id: r.id, username: r.name, role: this.roleOf(r.role, roles).id, roleName: this.roleOf(r.role, roles).name,
      rank: this.roleOf(r.role, roles).rank, banned: !!r.banned, timeoutUntil: r.timeout_until > now ? r.timeout_until : 0
    })) });
  }

  // Lux and the shop -----------------------------------------------------------------------------------------

  wallet(userId) {
    const u = this.sql.exec('SELECT lux, last_daily, equipped, streak FROM users WHERE id = ?', userId).toArray()[0];
    let equipped = {};
    try { equipped = JSON.parse(u.equipped || '{}'); } catch (e) {}
    const streak = liveStreak(u.streak, u.last_daily);
    return {
      lux: u.lux,
      lastDailyClaim: u.last_daily,
      nextDailyAt: u.last_daily + DAY_MS,
      dailyAmount: DAILY_LUX,
      streak,
      nextDaily: DAILY_LUX + streakBonus(streak + 1),
      streakNext: nextStreakReward(streak),   // the next streak reward: {day, lux}, or null after the last
      quests: questView(this, userId),
      weekly: weeklyShop(),
      trades: tradesWaiting(this, userId),
      streakGraceUntil: streak ? u.last_daily + STREAK_GRACE : 0,
      owned: this.sql.exec('SELECT item FROM owned WHERE user_id = ?', userId).toArray().map(r => r.item),
      equipped: Object.fromEntries(SLOTS.map(s => [s, equipped[s] || null])),
      redeemed: this.sql.exec('SELECT code FROM redeemed WHERE user_id = ?', userId).toArray().map(r => r.code),
      newGifts: this.sql.exec('SELECT id, from_name, lux, note, free, at FROM lux_gifts WHERE to_id = ? AND seen = 0 ORDER BY id DESC LIMIT 10', userId)
        .toArray().map(g => ({ id: g.id, from: g.from_name, lux: g.lux, note: g.note, free: !!g.free, at: g.at }))
    };
  }

  // The leaderboards. Working them out reads every account, so one answer is shared for BOARD_KEEP, or until the
  // person asking has different numbers than it says (they'd see an old balance of their own).
  leaderboard(user) {
    if (this.limited('board:' + user.id, 30, 60e3)) return fail('Too many tries. Wait a minute.', 429);
    questHit(this, user.id, 'board');
    const mine = this.sql.exec('SELECT lux, sent, streak, last_daily FROM users WHERE id = ?', user.id).toArray()[0];
    mine.streak = liveStreak(mine.streak, mine.last_daily);
    const seen = this.board && this.board.numbers.get(user.id);
    if (!seen || Date.now() - this.board.at > BOARD_KEEP || seen.lux !== mine.lux || seen.sent !== mine.sent || seen.streak !== mine.streak) this.board = this.makeBoard();
    const b = this.board;
    const view = k => ({ top: b[k].top, people: b[k].people, me: { n: mine[k === 'chats' ? 'sent' : k], rank: b[k].ranks.get(user.id) || null } });
    return json({ lux: view('lux'), chats: view('chats'), streak: view('streak') });
  }

  makeBoard() {
    const all = this.sql.exec('SELECT id, lux, sent, streak, last_daily FROM users WHERE banned = 0 ORDER BY created').toArray();
    for (const u of all) u.streak = liveStreak(u.streak, u.last_daily);
    const roles = this.roles(), people = new Map();
    const person = id => {
      if (!people.has(id)) {
        const u = this.sql.exec('SELECT id, name, display_name, role, avatar, equipped, streak, last_daily FROM users WHERE id = ?', id).one(), role = this.roleOf(u.role, roles);
        let cosmetics = {};
        try { cosmetics = JSON.parse(u.equipped || '{}'); } catch (e) {}
        people.set(id, { id, username: u.name, displayName: u.display_name || null, avatar: u.avatar || null, role: role.id, roleName: role.name,
          roleColor: role.color, cosmetics, streak: liveStreak(u.streak, u.last_daily) });
      }
      return people.get(id);
    };
    const list = col => {
      const rows = all.filter(u => u[col] > 0).sort((a, b) => b[col] - a[col]), ranks = new Map();
      rows.forEach((u, i) => ranks.set(u.id, i && rows[i - 1][col] === u[col] ? ranks.get(rows[i - 1].id) : i + 1));
      return { people: rows.length, ranks, top: rows.slice(0, BOARD_TOP).map(u => ({ rank: ranks.get(u.id), n: u[col], ...person(u.id) })) };
    };
    return { at: Date.now(), numbers: new Map(all.map(u => [u.id, u])), lux: list('lux'), chats: list('sent'), streak: list('streak') };
  }

  daily(user) {
    const u = this.sql.exec('SELECT last_daily, streak, streak_paid FROM users WHERE id = ?', user.id).toArray()[0];
    const now = Date.now();
    if (now - u.last_daily < DAY_MS) return json({ error: 'Your next daily Lux is ready at ' + when(u.last_daily + DAY_MS) + '.', wallet: this.wallet(user.id) }, 409);
    const streak = liveStreak(u.streak, u.last_daily, now) + 1;
    const lux = DAILY_LUX + streakBonus(streak), paid = streak === 1 ? 0 : u.streak_paid, reward = streakReward(streak, paid);
    this.sql.exec('UPDATE users SET lux = lux + ?, last_daily = ?, streak = ?, streak_paid = ? WHERE id = ?', lux + reward, now, streak, reward ? streak : paid, user.id);
    return json({ message: '+' + lux + ' Lux!' + (streak > 1 ? ' ' + streak + '-day streak.' : '') + (reward ? ' Streak reward: +' + reward + ' Lux!' : ''),
      lux: lux + reward, reward, streak, wallet: this.wallet(user.id) });
  }

  redeem(user, body) {
    const code = String(body.code || '').trim().toUpperCase();
    if (this.limited('redeem:' + user.id, 10, 600e3)) return fail('Too many tries. Wait a few minutes.', 429);
    const row = this.sql.exec('SELECT * FROM promo_codes WHERE code = ?', code).toArray()[0];
    if (!row || (row.starts && row.starts > Date.now()) || (row.expires && row.expires < Date.now()) || (row.max_uses && row.uses >= row.max_uses)) return fail('Invalid or expired promo code.', 404);
    const reward = { lux: row.lux, items: JSON.parse(row.items).filter(i => CATALOG[i]), msg: row.msg || this.promoMessage(code, row.lux, JSON.parse(row.items)) };
    if (this.sql.exec('SELECT 1 FROM redeemed WHERE user_id = ? AND code = ?', user.id, code).toArray().length) {
      return json({ error: 'You already redeemed this code!', wallet: this.wallet(user.id) }, 409);
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('INSERT INTO redeemed (user_id, code) VALUES (?, ?)', user.id, code);
      this.sql.exec('UPDATE promo_codes SET uses = uses + 1 WHERE code = ?', code);
      this.sql.exec('UPDATE users SET lux = lux + ? WHERE id = ?', reward.lux, user.id);
      for (const item of reward.items) this.sql.exec('INSERT OR IGNORE INTO owned (user_id, item) VALUES (?, ?)', user.id, item);
    });
    return json({ message: reward.msg, wallet: this.wallet(user.id) });
  }

  promoMessage(code, lux, items) {
    const n = items.length;
    return 'Redeemed ' + code + ': +' + lux + ' Lux' + (n ? ' & ' + n + (n === 1 ? ' item' : ' items') + ' unlocked' : '') + '!';
  }

  promoList() {
    return this.sql.exec('SELECT * FROM promo_codes ORDER BY created DESC').toArray().map(r => ({ ...r, items: JSON.parse(r.items) }));
  }

  promoAdd(actor, body) {
    const code = String(body.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,32}$/.test(code)) return fail('A code is 2–32 letters, numbers, _ or -.');
    const lux = Number(body.lux ?? 0);
    if (!Number.isInteger(lux) || lux < 0 || lux > 100000) return fail('Lux must be a whole number from 0 to 100000.');
    const items = Array.isArray(body.items) ? body.items.map(String) : [];
    const bad = items.filter(i => !CATALOG[i]);
    if (bad.length) return fail('No such item: ' + bad.join(', ') + '. Items: ' + Object.keys(CATALOG).join(', '));
    if (items.length > 30) return fail('At most 30 items.');
    if (!lux && !items.length) return fail('Give it some Lux or items.');
    const uses = Number(body.uses ?? 0);
    if (!Number.isInteger(uses) || uses < 0 || uses > 1e6) return fail('Uses must be a whole number (0 = unlimited).');
    const expires = Number(body.expires ?? 0);
    if (!Number.isFinite(expires) || expires < 0 || (expires && expires < Date.now())) return fail('That expiry is in the past.');
    const starts = Number(body.starts ?? 0);
    if (!Number.isFinite(starts) || starts < 0) return fail('That start time isn’t a date.');
    if (starts && expires && starts >= expires) return fail('The code has to start before it expires.');
    const msg = body.msg == null ? null : String(body.msg).trim().slice(0, 200) || null;
    const old = this.sql.exec('SELECT uses FROM promo_codes WHERE code = ?', code).toArray()[0];
    this.sql.exec('INSERT OR REPLACE INTO promo_codes (code, lux, items, msg, max_uses, uses, starts, expires, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      code, lux, JSON.stringify([...new Set(items)]), msg, uses, old ? old.uses : 0, Math.round(starts), Math.round(expires), Date.now());
    const summary = this.promoMessage(code, lux, items).replace(/^Redeemed [^:]+: /, '').replace(/( unlocked)?!$/, '')
      + (uses ? ' · ' + uses + ' uses' : ' · unlimited uses') + (starts > Date.now() ? ' · from ' + when(starts) : '') + (expires ? ' · until ' + when(expires) : '');
    this.log(actor, old ? 'edit code' : 'add code', code, summary);
    return json({ message: (old ? 'Updated ' : 'Added ') + code + ': ' + summary + (starts > Date.now() ? '. It starts working then.' : '. It works now.'), codes: this.promoList() });
  }

  promoRemove(actor, body) {
    const code = String(body.code || '').trim().toUpperCase();
    if (!this.sql.exec('SELECT 1 FROM promo_codes WHERE code = ?', code).toArray().length) return fail('There’s no code ' + code + '.', 404);
    this.sql.exec('DELETE FROM promo_codes WHERE code = ?', code);
    this.log(actor, 'remove code', code, '');
    return json({ message: 'Removed ' + code + '. It stops working now.', codes: this.promoList() });
  }

  // Lux gifts ----------------------------------------------------------------------------------------------

  giftLimits(user) {
    const owner = user.role === 'owner';
    const sentToday = owner ? 0 : this.sql.exec('SELECT COALESCE(SUM(lux), 0) AS n FROM lux_gifts WHERE from_id = ? AND free = 0 AND at > ?',
      user.id, Date.now() - DAY_MS).toArray()[0].n;
    const created = this.sql.exec('SELECT created FROM users WHERE id = ?', user.id).toArray()[0].created;
    return {
      owner, free: owner, perGift: owner ? null : GIFT_MAX, perDay: owner ? null : GIFT_PER_DAY, freeMax: owner ? FREE_GIFT_MAX : null,
      left: owner ? null : Math.max(0, GIFT_PER_DAY - sentToday),
      canGiftAt: owner ? 0 : created + GIFT_MIN_AGE
    };
  }

  giftLists(user) {
    const shape = g => ({ id: g.id, from: g.from_name, to: g.to_name, lux: g.lux, note: g.note, free: !!g.free, at: g.at });
    return {
      received: this.sql.exec('SELECT * FROM lux_gifts WHERE to_id = ? ORDER BY id DESC LIMIT 20', user.id).toArray().map(shape),
      sent: this.sql.exec('SELECT * FROM lux_gifts WHERE from_id = ? ORDER BY id DESC LIMIT 20', user.id).toArray().map(shape),
      limits: this.giftLimits(user)
    };
  }

  gift(user, body) {
    const owner = user.role === 'owner';
    const free = !!body.free;
    if (free && !owner) return fail('Only the owner can give Lux for free.', 403);
    if (!owner && this.limited('gift:' + user.id, 10, 600e3)) return fail('That’s a lot of gifts. Wait a few minutes.', 429);
    const ref = String(body.to || '').trim().replace(/^@/, '');
    if (!ref) return fail('Who is it for?');
    const to = IS_ID.test(ref)
      ? this.sql.exec('SELECT id, name, banned FROM users WHERE id = ?', ref).toArray()[0]
      : this.sql.exec('SELECT id, name, banned FROM users WHERE name_key = ?', ref.toLowerCase()).toArray()[0];
    if (!to) return fail('There’s no account called "' + ref + '".', 404);
    if (to.id === user.id) return fail('You can’t gift Lux to yourself.');
    if (to.banned) return fail(to.name + ' is banned, so they can’t get gifts.', 403);
    const lux = Number(body.lux);
    const max = free ? FREE_GIFT_MAX : owner ? 1e6 : GIFT_MAX;
    if (!Number.isInteger(lux) || lux < 1 || lux > max) return fail('A gift is a whole number of Lux from 1 to ' + max.toLocaleString('en-US') + '.');
    const note = String(body.note || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const limits = this.giftLimits(user);
    if (!owner) {
      if (Date.now() < limits.canGiftAt) return fail('New accounts can give Lux 3 days after they’re made. You can from ' + when(limits.canGiftAt) + '.', 403);
      if (lux > limits.left) return fail(limits.left ? 'You can give ' + limits.left + ' more Lux today (' + GIFT_PER_DAY + ' every 24 hours).' : 'You’ve given ' + GIFT_PER_DAY + ' Lux in the last 24 hours, the most for a day. Try again tomorrow.', 429);
    }
    if (!free) {
      const have = this.sql.exec('SELECT lux FROM users WHERE id = ?', user.id).toArray()[0].lux;
      if (have < lux) return json({ error: 'You only have ✦ ' + have + ' Lux.', wallet: this.wallet(user.id) }, 402);
    }
    const at = Date.now();
    let id = 0;
    this.ctx.storage.transactionSync(() => {
      if (!free) this.sql.exec('UPDATE users SET lux = lux - ? WHERE id = ?', lux, user.id);
      this.sql.exec('UPDATE users SET lux = lux + ? WHERE id = ?', lux, to.id);
      id = this.sql.exec('INSERT INTO lux_gifts (from_id, from_name, to_id, to_name, lux, note, free, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
        user.id, user.name, to.id, to.name, lux, note, free ? 1 : 0, at).one().id;
    });
    if (free) this.log(user, 'gift lux', to.name, lux + ' Lux (free)' + (note ? ': ' + note : ''));
    // Their open pages: chat rooms (u:<id>) and the notification socket (open while any Lumen page is, if they turned
    // notifications on). Pages that aren't open show it from wallet.newGifts next time.
    const live = JSON.stringify({ event: 'LUX_GIFT', gift: { id, from: user.name, lux, note, free, at } });
    this.toUser(to.id, live);
    for (const ws of this.ctx.getWebSockets('notify')) { try { if ((ws.deserializeAttachment() || {}).user === to.id) ws.send(live); } catch (e) {} }
    return json({ message: 'Sent ✦ ' + lux.toLocaleString('en-US') + ' Lux to ' + to.name + (free ? ' (free).' : '.'), wallet: this.wallet(user.id), ...this.giftLists(user) });
  }

  buy(user, body) {
    const id = String(body.item || '');
    const item = CATALOG[id];
    if (!item) return fail('No such item.', 404);
    if (item[2] === 'code') return fail('That item only comes from a promo code.', 403);
    if (item[2] === 'weekly' && !weeklyShop().items.includes(id)) return fail('That item isn’t in the shop this week. It’ll be back.', 403);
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
    this.ctx.waitUntil(Promise.resolve().then(() => this.announceLook(userId)));
    const clean = Object.fromEntries(SLOTS.filter(s => eq[s]).map(s => [s, eq[s]]));
    this.sql.exec('UPDATE users SET equipped = ? WHERE id = ?', JSON.stringify(clean), userId);
  }

  // WebSockets -------------------------------------------------------------------------------------------------

  // WebSockets can't send an Authorization header, so the page first asks for a one-time ticket.
  ticket(user, body) {
    let entry;
    if (body.notify) {
      entry = { user: user.id, notify: body.notify === 'all' ? 'all' : 'mentions' };
    } else if (body.call) {
      const party = this.sql.exec("SELECT channel, user_id, type FROM messages WHERE party_id = ?", String(body.call)).toArray()[0];
      if (!party || party.type !== 'party') return fail('This call has ended.', 410);
      if (!this.room(user, party.channel)) return fail('You can’t join that call.', 403);
      entry = { user: user.id, name: user.display_name || user.name, avatar: user.avatar || null, call: String(body.call), host: party.user_id,
        channel: party.channel, muted: !!body.muted, camOn: !!body.camOn };
    } else {
      const room = this.room(user, body.channel);
      if (!room) return this.roomFail(user, body.channel, 'You can’t open that channel.');
      entry = { user: user.id, channel: room.id };
    }
    const now = Date.now();
    for (const [k, t] of this.tickets) if (t.until < now) this.tickets.delete(k);
    const ticket = randomToken();
    this.tickets.set(ticket, { ...entry, until: now + 30e3 });
    return json({ ticket });
  }

  join(request, url) {
    if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return fail('WebSocket only.', 426);
    const t = this.tickets.get(url.searchParams.get('ticket') || '');
    this.tickets.delete(url.searchParams.get('ticket') || '');
    if (!t || t.until < Date.now()) return fail('Ticket expired. Reconnect.', 401);
    const pair = new WebSocketPair();
    if (t.call) return this.joinCall(pair, t);
    if (t.notify) {
      if (this.ctx.getWebSockets('notify').length >= NOTIFY_MAX) return fail('Busy.', 503);
      this.ctx.acceptWebSocket(pair[1], ['notify']);
      const from = request.headers.get('origin') || '';   // the link it's open on: a click on a push opens Lumen there
      pair[1].serializeAttachment({ user: t.user, notify: t.notify, from: /^https?:\/\/[\w.:-]{1,200}$/.test(from) ? from : '' });
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    this.ctx.acceptWebSocket(pair[1], [t.channel, 'u:' + t.user]);   // 'u:<id>': mention updates reach any room you have open
    pair[1].serializeAttachment({ user: t.user, channel: t.channel });
    try { pair[1].send(JSON.stringify(this.dmCounts(t.user))); } catch (e) {}
    // The room's newest message: a page that loaded before it was sent sees it's behind, and asks for what it missed.
    const last = this.sql.exec('SELECT id FROM messages WHERE channel = ? ORDER BY id DESC LIMIT 1', t.channel).toArray()[0];
    try { pair[1].send(JSON.stringify({ event: 'LATEST', channel: t.channel, id: last ? last.id : 0 })); } catch (e) {}
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  // "Users online" on Lumen's home page (in the "online" object only). Each open home page keeps one socket here;
  // the count is of browsers (the page's random id), so several tabs count once. It sleeps between changes.
  online(request, url) {
    if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return fail('WebSocket only.', 426);
    if (this.ctx.getWebSockets('online').length >= ONLINE_MAX) return fail('Busy.', 503);
    const given = url.searchParams.get('id') || '';
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], ['online']);
    const voter = url.searchParams.get('voter') || '';
    const me = { online: VOTER_ID.test(given) ? given : randomToken(), voter: VOTER_ID.test(voter) ? voter : '', ip: request.headers.get('cf-connecting-ip') || '' };
    pair[1].serializeAttachment(me);
    this.onlineChanged(null);
    try { pair[1].send(JSON.stringify({ ads: { popEvery: this.popEvery() } })); } catch (e) {}
    const poll = this.pollNow();
    this.pollJoin(me, poll);
    this.pollSend(pair[1], poll);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  // Tell every open home page the count (leaving out `gone`, the socket that is closing).
  onlineChanged(gone) {
    const open = this.ctx.getWebSockets('online').filter(w => w !== gone && w.readyState === WebSocket.OPEN);
    const live = JSON.stringify({ online: new Set(open.map(w => att(w).online)).size });
    for (const w of open) { try { w.send(live); } catch (e) {} }
  }

  // Minutes between popunder ads ("online" object only). The chat's own object calls these (fetch, insights/popunder)
  // once it has checked that it's the owner asking.
  popEvery() {
    const row = this.sql.exec("SELECT v FROM meta WHERE k = 'pop-every'").toArray()[0];
    return row ? Number(row.v) : POP_EVERY;
  }
  setPopEvery(minutes) {
    this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('pop-every', ?)", String(minutes));
    const msg = JSON.stringify({ ads: { popEvery: minutes } });
    for (const w of this.ctx.getWebSockets('online')) { try { w.send(msg); } catch (e) {} }
    return minutes;
  }

  // ---- The home page's poll ("online" object only) ----
  // The running poll, or null. One whose end time has passed is closed here, the next time anyone needs it (open
  // pages hide it by themselves, from `left`).
  pollNow() {
    const p = this.sql.exec('SELECT * FROM polls WHERE ended = 0 ORDER BY id DESC LIMIT 1').toArray()[0];
    if (!p) return null;
    if (p.ends && p.ends <= Date.now()) { this.sql.exec('UPDATE polls SET ended = ends WHERE id = ?', p.id); return null; }
    return { ...p, options: JSON.parse(p.options), counts: JSON.parse(p.counts) };
  }

  // A vote this browser gave under its id on this domain alone (before our domains shared one, or on two of them at
  // once) becomes the shared voter's; if that one has voted too, only its vote counts.
  pollJoin(me, p) {
    if (!p || !me.voter || me.voter === me.online) return;
    const vote = id => this.sql.exec('SELECT option FROM poll_votes WHERE poll_id = ? AND voter = ?', p.id, id).toArray()[0];
    const old = vote(me.online);
    if (!old) return;
    const both = !!vote(me.voter);
    if (both) p.counts[old.option] = Math.max(0, (p.counts[old.option] || 0) - 1);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM poll_votes WHERE poll_id = ? AND voter = ?', p.id, me.online);
      if (both) this.sql.exec('UPDATE polls SET counts = ? WHERE id = ?', JSON.stringify(p.counts), p.id);
      else this.sql.exec('INSERT INTO poll_votes (poll_id, voter, option) VALUES (?, ?, ?)', p.id, me.voter, old.option);
    });
  }

  // One page's view of it: its own answer, and, once it has voted, the counts if the owner lets people see them.
  pollSend(ws, p) {
    let poll = null;
    if (p) {
      const v = this.sql.exec('SELECT option FROM poll_votes WHERE poll_id = ? AND voter = ?', p.id, voterOf(att(ws))).toArray()[0];
      poll = { id: p.id, question: p.question, options: p.options, mine: v ? v.option : null, left: p.ends ? p.ends - Date.now() : null,
        votes: p.show && v ? p.counts : null };
    }
    try { ws.send(JSON.stringify({ poll })); } catch (e) {}
  }
  pollChanged() {
    const p = this.pollNow();
    for (const w of this.ctx.getWebSockets('online')) if (w.readyState === WebSocket.OPEN) this.pollSend(w, p);
  }

  // {"vote": {"poll": id, "option": id}} from an open page. A whole school can share one address, so that limit is loose.
  pollVote(ws, me, data) {
    if (typeof data !== 'string' || data.length > 200) return;
    let v;
    try { v = JSON.parse(data).vote; } catch (e) { return; }
    if (!v || typeof v !== 'object') return;
    const p = this.pollNow();
    const option = Number(v.option);
    if (p && p.id === v.poll && p.options.some(o => o.id === option)
      && !this.limited('vote:' + me.online, 10, 60e3) && !(me.ip && this.limited('vote-ip:' + me.ip, 120, 60e3))) {
      if (typeof v.voter === 'string' && v.voter !== me.voter && VOTER_ID.test(v.voter)) {
        me.voter = v.voter;
        ws.serializeAttachment(me);
        this.pollJoin(me, p);
      }
      const voter = voterOf(me);
      const old = this.sql.exec('SELECT option FROM poll_votes WHERE poll_id = ? AND voter = ?', p.id, voter).toArray()[0];
      if (!old || old.option !== option) {
        if (old) p.counts[old.option] = Math.max(0, (p.counts[old.option] || 0) - 1);
        p.counts[option] = (p.counts[option] || 0) + 1;
        this.ctx.storage.transactionSync(() => {
          this.sql.exec('INSERT OR REPLACE INTO poll_votes (poll_id, voter, option) VALUES (?, ?, ?)', p.id, voter, option);
          this.sql.exec('UPDATE polls SET counts = ? WHERE id = ?', JSON.stringify(p.counts), p.id);
        });
        // this browser's other open pages, on any of our domains
        for (const w of this.ctx.getWebSockets('online')) if (w !== ws && w.readyState === WebSocket.OPEN && voterOf(att(w)) === voter) this.pollSend(w, p);
      }
    }
    this.pollSend(ws, p);
  }

  // Called by the chat's own object (fetch, polls/*) once it has checked that it's the owner asking.
  pollAdmin(action, body) {
    const bad = (error, status = 400) => ({ error, status });
    const live = this.pollNow();
    const id = Number(body.id) || 0;
    const row = id ? this.sql.exec('SELECT * FROM polls WHERE id = ?', id).toArray()[0] : null;
    if (id && !row) return bad('That poll is gone.', 404);
    if (action === 'save') {
      const tidy = v => String(v ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
      const question = tidy(body.question);
      if (!question) return bad('Write a question.');
      if (question.length > POLL_QUESTION) return bad('The question can be at most ' + POLL_QUESTION + ' characters.');
      const before = row ? JSON.parse(row.options) : [];
      const options = [];
      let next = Math.max(0, ...before.map(o => o.id), ...(row ? Object.keys(JSON.parse(row.counts)).map(Number) : [])) + 1;
      for (const o of Array.isArray(body.options) ? body.options : []) {
        const text = tidy(o && o.text);
        if (!text) continue;
        if (text.length > POLL_OPTION) return bad('Answers can be at most ' + POLL_OPTION + ' characters.');
        if (options.some(x => x.text.toLowerCase() === text.toLowerCase())) return bad('Two answers are the same.');
        const same = before.find(b => b.id === Number(o.id) && !options.some(x => x.id === b.id));
        options.push({ id: same ? same.id : next++, text });
      }
      if (options.length < 2 || options.length > POLL_OPTIONS) return bad('A poll needs 2 to ' + POLL_OPTIONS + ' answers.');
      const ends = Math.round(Number(body.ends) || 0);
      if (ends < 0 || (ends && ends <= Date.now())) return bad('That end time is in the past.');
      if (!row) {
        if (live) return bad('A poll is already running. Stop it first.', 409);
        this.sql.exec('INSERT INTO polls (question, options, show, ends, created) VALUES (?, ?, ?, ?, ?)',
          question, JSON.stringify(options), body.show ? 1 : 0, ends, Date.now());
      } else {
        if (row.ended || !live || live.id !== id) return bad('That poll has stopped. Start it again to change it.', 409);
        // An answer that was taken away loses its votes, and those people can vote again.
        const counts = {};
        for (const o of options) counts[o.id] = live.counts[o.id] || 0;
        this.ctx.storage.transactionSync(() => {
          for (const o of before) if (!options.some(x => x.id === o.id)) this.sql.exec('DELETE FROM poll_votes WHERE poll_id = ? AND option = ?', id, o.id);
          this.sql.exec('UPDATE polls SET question = ?, options = ?, counts = ?, show = ?, ends = ? WHERE id = ?',
            question, JSON.stringify(options), JSON.stringify(counts), body.show ? 1 : 0, ends, id);
        });
      }
    } else if (action === 'stop') {
      if (!row) return bad('Which poll?');
      if (!row.ended) this.sql.exec('UPDATE polls SET ended = ? WHERE id = ? AND ended = 0', Date.now(), id);
    } else if (action === 'restart') {
      if (!row) return bad('Which poll?');
      if (live && live.id !== id) return bad('Another poll is running. Stop it first.', 409);
      this.sql.exec('UPDATE polls SET ended = 0, ends = 0 WHERE id = ? AND ended != 0', id);
    } else if (action === 'delete') {
      if (!row) return bad('Which poll?');
      this.sql.exec('DELETE FROM poll_votes WHERE poll_id = ?', id);
      this.sql.exec('DELETE FROM polls WHERE id = ?', id);
    } else if (action !== 'list') return bad('Not found', 404);
    if (action !== 'list') this.pollChanged();
    const polls = this.sql.exec('SELECT * FROM polls ORDER BY ended = 0 DESC, id DESC LIMIT 50').toArray().map(p => {
      const counts = JSON.parse(p.counts);
      return { id: p.id, question: p.question, options: JSON.parse(p.options).map(o => ({ ...o, votes: counts[o.id] || 0 })),
        show: !!p.show, ends: p.ends, created: p.created, ended: p.ended };
    });
    return { polls };
  }

  joinCall(pair, t) {
    const tag = 'call:' + t.call;
    // The same person joining again (another tab): the old one drops out quietly.
    for (const old of this.ctx.getWebSockets(tag)) {
      const a = att(old);
      if (a.user === t.user) { a.replaced = true; try { old.serializeAttachment(a); old.send(JSON.stringify({ event: 'CALL_REPLACED' })); old.close(4000, 'replaced'); } catch (e) {} }
    }
    this.ctx.acceptWebSocket(pair[1], [tag]);
    const me = { user: t.user, name: t.name, avatar: t.avatar, call: t.call, host: t.host, channel: t.channel, muted: t.muted, camOn: t.camOn };
    pair[1].serializeAttachment(me);
    pair[1].send(JSON.stringify({ event: 'CALL_STATE', host: t.host, participants: this.callPeople(t.call).filter(p => p.user !== t.user) }));
    this.callSend(t.call, { event: 'CALL_JOIN', participant: person(me) }, t.user);
    this.stopRinging(t.user, t.call);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  // You answered or declined a call: it stops ringing on all your open Lumen pages.
  stopRinging(userId, call) {
    const live = JSON.stringify({ event: 'NOTIFY_END', party_id: call });
    for (const w of this.ctx.getWebSockets('notify')) if (att(w).user === userId) { try { w.send(live); } catch (e) {} }
  }

  callSockets(call) { return this.ctx.getWebSockets('call:' + call).filter(w => { const a = att(w); return !a.replaced && !a.left; }); }
  callPeople(call) { return this.callSockets(call).map(w => person(att(w))); }
  callSend(call, payload, except) {
    const live = JSON.stringify(payload);
    for (const w of this.callSockets(call)) if (att(w).user !== except) { try { w.send(live); } catch (e) {} }
  }

  // Room sockets: typing notices. Calls: connection messages for one person, and your mute / camera state for everyone.
  webSocketMessage(ws, data) {
    const me = att(ws);
    if (me.online) return this.pollVote(ws, me, data);
    if (!me.call && me.channel && me.user && data === '{"type":"typing"}') return this.typing(ws, me);
    if (!me.call && me.channel && me.user && data === '{"type":"read"}') { if (!me.gone && this.dmOther(me.channel, me.user)) this.dmRead(me.user, me.channel); return; }
    if (me.notify) {
      if (data === '{"type":"cover","on":false}' || data === '{"type":"cover","on":true}') {
        me.bare = data.includes('false');
        try { ws.serializeAttachment(me); } catch (e) {}
        return;
      }
      const no = typeof data === 'string' && /^\{"type":"declined","call":"([\w-]{1,80})"\}$/.exec(data);
      if (no) this.stopRinging(me.user, no[1]);
      return;
    }
    if (!me.call || me.replaced || me.left || typeof data !== 'string' || data.length > 60000) return;
    let msg;
    try { msg = JSON.parse(data); } catch (e) { return; }
    if (msg.type === 'signal' && typeof msg.to === 'string') {
      const out = JSON.stringify({ event: 'SIGNAL', from: me.user, data: msg.data });
      for (const w of this.callSockets(me.call)) if (att(w).user === msg.to) { try { w.send(out); } catch (e) {} }
    } else if (msg.type === 'state') {
      me.muted = !!msg.muted; me.camOn = !!msg.camOn;
      ws.serializeAttachment(me);
      this.callSend(me.call, { event: 'CALL_UPDATE', participant: person(me) }, me.user);
    } else if (msg.type === 'leave') {
      this.callLeft(ws, me);
      try { ws.close(1000, 'left'); } catch (e) {}
    }
  }

  // "Someone is typing": to everyone else with this room open (each person's own other tabs too are left out).
  typing(ws, me) {
    const now = Date.now();
    if (me.gone || now - (me.typed || 0) < TYPING_EVERY) return;
    me.typed = now;
    try { ws.serializeAttachment(me); } catch (e) {}
    const u = this.sql.exec('SELECT name, display_name, banned, timeout_until FROM users WHERE id = ?', me.user).toArray()[0];
    if (!u || u.banned || u.timeout_until > now) return;
    const live = JSON.stringify({ event: 'TYPING', channel: me.channel, user: { id: me.user, name: u.display_name || u.name } });
    for (const w of this.ctx.getWebSockets(me.channel)) {
      const a = att(w);
      if (a.user === me.user || a.call || a.gone) continue;
      try { w.send(live); } catch (e) {}
    }
  }

  webSocketClose(ws, code) {
    const me = att(ws);
    if (me.online) this.onlineChanged(ws);
    if (me.call) this.callLeft(ws, me);
    try { ws.close(code >= 3000 && code < 5000 ? code : 1000, 'bye'); } catch (e) {}
  }

  webSocketError(ws) {
    const me = att(ws);
    if (me.online) this.onlineChanged(ws);
    if (me.call) this.callLeft(ws, me);
  }

  callLeft(ws, me) {
    if (me.left || me.replaced) return;
    me.left = true;
    try { ws.serializeAttachment(me); } catch (e) {}
    const rest = this.callSockets(me.call).filter(w => w !== ws);
    this.callSend(me.call, { event: 'CALL_LEAVE', user: me.user }, me.user);
    const hostHere = rest.some(w => att(w).user === me.host);
    if (!rest.length || (me.user === me.host && !hostHere)) this.endCall(me.call);
  }

  endCall(call) {
    const r = this.sql.exec("UPDATE messages SET type = 'party_ended' WHERE party_id = ? AND type = 'party' RETURNING *", call).toArray()[0];
    if (r) {
      this.broadcast(r.channel, { event: 'UPDATE', new: this.messageRow(r.id) || row(r) });
      const ended = JSON.stringify({ event: 'NOTIFY_END', party_id: call });   // ringing notifications go away
      for (const w of this.ctx.getWebSockets('notify')) { try { w.send(ended); } catch (e) {} }
    }
    for (const w of this.ctx.getWebSockets('call:' + call)) {
      const a = att(w);
      if (a.left) continue;
      a.left = true;
      try { w.serializeAttachment(a); w.send(JSON.stringify({ event: 'CALL_END' })); w.close(4001, 'ended'); } catch (e) {}
    }
  }
}

// Messages joined with their sender (current picture, cosmetics and role) and the message they reply to.
const MESSAGE_COLS = `m.*, u.avatar AS avatar, u.display_name AS display_name, u.equipped AS live_cosmetics, u.role AS live_role,
  u.streak AS u_streak, u.last_daily AS u_last_daily,
  rp.id AS reply_id, rp.user_id AS reply_user_id, rp.username AS reply_username, rp.content AS reply_content,
  rp.type AS reply_type, rp.attachments AS reply_attachments, ru.avatar AS reply_avatar, ru.display_name AS reply_display_name`;
const MESSAGE_FROM = `FROM messages m LEFT JOIN users u ON u.id = m.user_id
  LEFT JOIN messages rp ON rp.id = m.reply_to LEFT JOIN users ru ON ru.id = rp.user_id`;

// A message as Lumen's chat code expects it (Supabase's chat_messages columns), plus the sender's role, picture and
// cosmetics (as they are now, or as they were when it was sent if the account is gone), edits and replies.
function row(r) {
  let cosmetics = {}, attachments = [], mentions = [];
  try { cosmetics = JSON.parse((r.live_cosmetics != null ? r.live_cosmetics : r.cosmetics) || '{}'); } catch (e) {}
  try { attachments = JSON.parse(r.attachments || '[]'); } catch (e) {}
  try { mentions = JSON.parse(r.mentions || '[]'); } catch (e) {}
  let reply = null;
  if (r.reply_to) {
    if (r.reply_id) {
      let replyFiles = 0;
      try { replyFiles = JSON.parse(r.reply_attachments || '[]').length; } catch (e) {}
      reply = { id: r.reply_id, user_id: r.reply_user_id, username: r.reply_username, display_name: r.reply_display_name || null, avatar: r.reply_avatar || null,
        content: String(r.reply_content || '').slice(0, 160), type: r.reply_type, files: replyFiles };
    } else reply = { id: r.reply_to, missing: true };
  }
  return {
    id: r.id, channel: r.channel, user_id: r.user_id, username: r.username, display_name: r.display_name || null, content: r.content,
    type: r.type, party_id: r.party_id || null, created_at: new Date(r.created).toISOString(), role: r.live_role || r.role || 'member', cosmetics,
    attachments, avatar: r.avatar || null, edited_at: r.edited ? new Date(r.edited).toISOString() : null, reply,
    mentions, everyone: !!r.everyone, streak: liveStreak(r.u_streak, r.u_last_daily)
  };
}

// A daily streak counts while its last claim is within STREAK_GRACE.
function liveStreak(streak, lastDaily, now) {
  return streak > 0 && (now || Date.now()) - (lastDaily || 0) < STREAK_GRACE ? streak : 0;
}
function streakBonus(streak) { return Math.min(Math.max(0, streak - 1) * STREAK_STEP, STREAK_MAX_BONUS); }

const voterOf = a => a.voter || a.online;   // who a home page's poll vote belongs to
function att(ws) { try { return ws.deserializeAttachment() || {}; } catch (e) { return {}; } }
const person = a => ({ user: a.user, name: a.name, avatar: a.avatar || null, muted: !!a.muted, camOn: !!a.camOn });

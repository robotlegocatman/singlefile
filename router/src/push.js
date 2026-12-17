/* Web Push: notifications for messages and calls while no Lumen tab is open (the browser still running).
 *
 * The browser gives Lumen a subscription (an address at its push service: Google's for Chrome and Edge, Mozilla's
 * for Firefox, Apple's for Safari, plus two keys). We send each notification there, encrypted for that browser
 * (RFC 8291, aes128gcm) and signed with our own key (VAPID, RFC 8292), and Lumen's push-sw.js shows it.
 *
 * The signing key is made once and kept in the chat's own storage (meta 'vapid'), so there is no secret to set.
 * Changing it would cut off every subscription (browsers subscribe again the next time Lumen opens).
 */

const enc = new TextEncoder();

export const b64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function unb64u(s) {
  const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '='.repeat((4 - t.length % 4) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

// Push services we send to (a subscription's address must be one of these, so nobody can make us call elsewhere).
const PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*notify\.windows\.com|([\w-]+\.)*push\.apple\.com)$/i;
export function validSubscription(s) {
  if (!s || typeof s !== 'object' || typeof s.endpoint !== 'string' || s.endpoint.length > 1000) return null;
  let u;
  try { u = new URL(s.endpoint); } catch (e) { return null; }
  if (u.protocol !== 'https:' || u.port || !PUSH_HOSTS.test(u.hostname)) return null;
  const k = s.keys || {};
  let p256dh, auth;
  try { p256dh = unb64u(k.p256dh || ''); auth = unb64u(k.auth || ''); } catch (e) { return null; }
  if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) return null;
  return { endpoint: u.href, p256dh: b64u(p256dh), auth: b64u(auth) };
}

// Our signing key: { pub: the public key (raw, base64url, what browsers subscribe with), jwk: the private key }.
export async function vapidKeys(sql) {
  const r = sql.exec("SELECT v FROM meta WHERE k = 'vapid'").toArray()[0];
  if (r) return JSON.parse(r.v);
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const keys = { pub: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)), jwk: await crypto.subtle.exportKey('jwk', pair.privateKey) };
  sql.exec("INSERT OR IGNORE INTO meta (k, v) VALUES ('vapid', ?)", JSON.stringify(keys));
  return JSON.parse(sql.exec("SELECT v FROM meta WHERE k = 'vapid'").one().v);
}

// The VAPID header for one push service, kept for 12 hours (they accept up to 24).
const signed = new Map();   // audience -> { header, until }
async function vapidHeader(keys, audience) {
  const now = Math.floor(Date.now() / 1000);
  const had = signed.get(audience);
  if (had && had.until > now + 600) return had.header;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: audience, exp: now + 12 * 3600, sub: 'https://trymy.poop.skin/' })));
  const key = await crypto.subtle.importKey('jwk', keys.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body));
  const header = `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.pub}`;
  signed.set(audience, { header, until: now + 12 * 3600 });
  return header;
}

const hkdf = async (salt, ikm, info, bits) => new Uint8Array(await crypto.subtle.deriveBits(
  { name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), bits));

// The message encrypted for one subscription (RFC 8291 with RFC 8188's aes128gcm, one record).
export async function encryptFor(sub, text) {
  const uaPublic = unb64u(sub.p256dh), authSecret = unb64u(sub.auth);
  const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
  const theirs = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, mine.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 256);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 128);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 96);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(enc.encode(text), new Uint8Array([2]))));
  const head = new Uint8Array(21);
  head.set(salt, 0);
  new DataView(head.buffer).setUint32(16, 4096);
  head[20] = asPublic.length;
  return concat(head, asPublic, sealed);
}

// Send one notification. Returns the push service's status: 201 sent, 404/410 the subscription is gone.
export async function sendPush(keys, sub, data, { ttl = 3600, urgency = 'normal', topic } = {}) {
  const url = new URL(sub.endpoint);
  const headers = {
    authorization: await vapidHeader(keys, url.origin),
    'content-encoding': 'aes128gcm',
    'content-type': 'application/octet-stream',
    ttl: String(ttl),
    urgency
  };
  if (topic && /^[\w-]{1,32}$/.test(topic)) headers.topic = topic;   // a newer one with the same topic replaces one not yet delivered
  try {
    const res = await fetch(sub.endpoint, { method: 'POST', headers, body: await encryptFor(sub, JSON.stringify(data)) });
    return res.status;
  } catch (e) { return 0; }
}

/* The IPv4 relay: bring-your-own-domain with an A record.
 *
 * Cloudflare for SaaS (index.js) needs a CNAME; Cloudflare only gives an address of your own on Enterprise plans.
 * So a small server with its own public IPv4 (Oracle Cloud Always Free, running Caddy; see relay/ in this repo)
 * stands in for it:
 *   their.domain  A  <relay IP>   ->  Caddy (gets the domain's HTTPS certificate itself, from Let's Encrypt)
 *                                 ->  https://byod.moderncentral.net (this router), with
 *                                     x-lumen-relay-host: their.domain   and   x-lumen-visitor: <visitor's address>
 * RELAY_IPS is the relay server's public address(es). Those headers count only on requests that really come from
 * there (cf-connecting-ip), the same way links.js trusts CloudFront; anyone else's are ignored. Empty = no relay yet.
 *
 *   GET /~relay/allow?domain=their.domain  Caddy asks this before getting a certificate: yes (200) only if that
 *                                          name's A record points at the relay and it isn't one of our own names,
 *                                          or it is the relay's own IP address (Lumen at https://<relay IP>).
 */

import { SYNC_DOMAINS } from './sync.js';

export const RELAY_IPS = ['152.67.253.197'];   // the Oracle Always Free relay (lumen-relay, us-sanjose-1)
const IP_RE = /^[0-9a-fA-F.:]{2,45}$/;
const NAME_RE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

async function relayAddresses() { return RELAY_IPS; }

async function resolveA(name) {
  const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=A`, {
    headers: { accept: 'application/dns-json' }
  });
  if (!res.ok) throw new Error('dns ' + res.status);
  const j = await res.json();
  return (j.Answer || []).filter(a => a.type === 1).map(a => a.data);
}

// True when this request came through the relay server.
export async function fromRelay(headers) {
  if (!headers.get('x-lumen-relay-host')) return false;
  const edge = headers.get('cf-connecting-ip') || '';
  return !!edge && (await relayAddresses()).includes(edge);
}

// The visitor's address when the request came through the relay, or '' when it didn't.
export async function relayVisitor(headers) {
  if (!(await fromRelay(headers))) return '';
  const v = (headers.get('x-lumen-visitor') || '').trim();
  return IP_RE.test(v) ? v : '';
}

// Caddy's "may I get a certificate for this name?" check.
export async function relayAllow(url) {
  const domain = (url.searchParams.get('domain') || '').toLowerCase().replace(/\.$/, '');
  const no = (why, status = 403) => new Response(why + '\n', { status, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
  // The relay's own address (https://<relay IP>, a short-lived Let's Encrypt IP certificate). Caddy asks about it too,
  // because browsers send no name for an IP and the catch-all on-demand site answers those connections.
  if (RELAY_IPS.includes(domain)) return new Response('ok\n', { headers: { 'cache-control': 'no-store' } });
  if (!NAME_RE.test(domain)) return no('not a domain name', 400);
  if (SYNC_DOMAINS.some(d => domain === d || domain.endsWith('.' + d))) return no('one of our own names');
  let ips, mine;
  try { [ips, mine] = await Promise.all([resolveA(domain), relayAddresses()]); } catch (e) { return no('DNS lookup failed', 502); }
  if (!mine.length) return no('relay address unknown', 503);
  return ips.some(ip => mine.includes(ip)) ? new Response('ok\n', { headers: { 'cache-control': 'no-store' } }) : no('its A record does not point at ' + mine.join(', '));
}

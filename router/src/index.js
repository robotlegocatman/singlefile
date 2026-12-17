/* fancy-unit-4afd: the poop.skin router. It runs on every name under poop.skin, moderncentral.net, unitreview.website,
 * spellingdrills.site, notecardhub.space, graphingnotes.online, lumenproxy.app, lumenproxy.me and lumenproxy.tech
 * (wildcard routes; existing moderncentral.net subdomains are excluded routes) and on trymy.poop.skin (custom domain).
 *
 *   http://...   -> the same address on https:// (service workers, which Lumen needs, are off on http:// pages)
 *   /            -> the landing page, landing/index.html, served by Cloudflare as this Worker's static asset (see
 *                   vite.config.js) without running it; landing() below, read from GitHub, only if that ever misses
 *   /~build      -> the latest GitHub commit of Lumen (the landing card's corner)
 *   /~ip         -> the address this visitor is counted as, and where it came from (links.js)
 *   /~relay/allow -> the IPv4 relay's "may I get a certificate for this domain?" check (relay.js)
 *   /ads.txt   -> Google AdSense's list of who may sell ads here (our publisher account), on every domain
 *   /a/~w/...    -> Wisp relay: a WebSocket passed on to wisp or wisp2.moderncentral.net, split 2:3 (Lumen uses it)
 *   /a/...       -> Achromatize was removed (2026-12-07). A leftover service worker gets one that removes itself;
 *                   everything else there answers 410 here, without calling any other Worker.
 *   /~chat/...   -> Lumen's chat server (accounts and live rooms), in this Worker: see chat.js
 *   /~sync/...   -> Lumen's settings sync (one sign-in and settings for every link), in this Worker: see sync.js
 *   anything else -> Lumen, forwarded unchanged to the plain-feather Worker (as before)
 *
 * Other people's domains reach this router too (bring your own domain). Their Lumen pages get
 * <meta name="lumen-host" content="byod">, so Lumen uses that domain's own /~chat/ and Wisp relay. Settings sync stays
 * off there: the domain's owner could later point it at their own server.
 * How it's set up: Cloudflare for SaaS on the moderncentral.net zone, fallback origin byod.moderncentral.net (AAAA 100::,
 * proxied), Workers routes "every host" (star slash star) -> this Worker and moderncentral.net/* -> none (the WordPress site).
 * To add a domain: its owner adds a CNAME, e.g. lumen.theirdomain.com -> byod.moderncentral.net; then in the dashboard,
 * moderncentral.net -> SSL/TLS -> Custom Hostnames -> Add Custom Hostname, with that name (validation: HTTP).
 * The first 100 are free, then $0.10 each a month. Only add domains from people you trust.
 * With an A record instead (a root domain whose DNS can't CNAME): point it at the relay server's IPv4 address
 * (RELAY_IPS in relay.js), and nothing needs adding here; the relay gets the certificate itself. See relay.js.
 *
 * CloudFront links (dxxxx.cloudfront.net) are Amazon CloudFront distributions that pass everything on to this router;
 * see links.js for the list and how the visitor's address is read behind them.
 */

import { chat, LumenChat } from './chat.js';
import { sync, SYNC_DOMAINS } from './sync.js';
import { whoami } from './links.js';
import { fromRelay, relayAllow } from './relay.js';
export { LumenChat };

const LUMEN = 'https://plain-feather-4c3e.accaltaccalt6.workers.dev';
const LANDING = [
  'https://raw.githubusercontent.com/robotlegocatman/singlefile/main/landing/index.html',
  'https://cdn.jsdelivr.net/gh/robotlegocatman/singlefile@main/landing/index.html'
];
const CACHE_SECONDS = 300;
// Google AdSense: the publisher account allowed to sell ads on every domain this router serves (Lumen shows them).
const ADS_TXT = 'google.com, pub-4884200905765452, DIRECT, f08c47fec0942fa0\n';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const read = request.method === 'GET' || request.method === 'HEAD';

    // Plain http:// goes to https://. Browsers turn service workers off on http:// pages, so Lumen opened that way
    // can't start Scramjet ("service workers turned off"). CloudFront's own requests (x-amz-cf-id) are left
    // alone: their visitors are already on https at CloudFront.
    // Testing on this computer (cf dev on localhost) stays on http.
    if (url.protocol === 'http:' && !request.headers.has('x-amz-cf-id') && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) {
      url.protocol = 'https:';
      return new Response(null, { status: read ? 301 : 308, headers: { location: url.toString() } });
    }

    if (path.startsWith('/~chat/')) return chat(request, env);
    if (path.startsWith('/~sync/')) return sync(request, env);

    if (path === '/' && read) return landing(request);
    if (path === '/~build' && read) return buildInfo(request);
    if (path === '/~ip' && read) return whoami(request);
    if (path === '/~relay/allow' && read) return relayAllow(url);
    if (path === '/ads.txt' && read) return new Response(ADS_TXT, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });

    if (path.startsWith('/a/~w/')) return wisp(request, path.slice(6));
    if (path === '/a' || path.startsWith('/a/')) return removed(request, path);

    const target = new URL(path + url.search, LUMEN);
    const res = await fetch(new Request(target.toString(), {
      method: request.method,
      headers: request.headers,
      body: read ? undefined : request.body,
      redirect: 'manual'
    }));
    const keep = KEEP_AN_HOUR.test(path) ? 3600 : KEEP_TEN_MINUTES.test(path) ? 600 : 0;
    const out = keep ? keepFor(res, keep) : res;
    return isByod(request, url) || (await fromRelay(request.headers)) ? markByod(out) : out;
  }
};

// Lumen's files come from Lumen with "check again every time", so every page (and every page opened in the proxy)
// asked for them again. Browsers may keep these for a while instead; each request they skip is one the router
// doesn't count against the daily limit.
//  An hour: Scramjet's and Ultraviolet's own files, which only change when they're upgraded, and Scramjet's
//   service worker sj-sw.js. Lumen registers that worker with updateViaCache: 'all' (Scramjet/lumen-scramjet.js),
//   so the browser's check for a newer one, after every page opened in the proxy, is answered from this copy.
//   After a change, a browser can keep the old copy for up to an hour.
//  Ten minutes: Lumen's own loaders and settings for them, which change with Lumen more often.
const KEEP_AN_HOUR = /^\/LumenProxy\/(sj-sw\.js|Scramjet\/(scramjet(_bundled)?\.(js|mjs|wasm)|(Controller|transport)\/[\w.-]+\.m?js)|uv\/uv\.(bundle|client|handler|sw)\.js)$/;
const KEEP_TEN_MINUTES = /^\/LumenProxy\/(Scramjet\/lumen-scramjet\.js|uv\/(lumen-uv|uv\.config)\.js)$/;
function keepFor(res, seconds) {
  if (res.status !== 200 && res.status !== 304) return res;
  const out = new Response(res.body, res);
  out.headers.set('cache-control', 'public, max-age=' + seconds);
  return out;
}

// Someone else's domain (a custom hostname), as opposed to ours, a workers.dev address, this computer, or a request
// from one of our CloudFront links (those arrive with x-amz-cf-id and our own name as the host).
function isByod(request, url) {
  const host = url.hostname.toLowerCase();
  if (request.headers.has('x-amz-cf-id') || /^(localhost|127\.0\.0\.1)$/.test(host) || host.endsWith('.workers.dev')) return false;
  return !SYNC_DOMAINS.some(d => host === d || host.endsWith('.' + d));
}
function markByod(res) {
  if (!(res.headers.get('content-type') || '').includes('text/html')) return res;
  return new HTMLRewriter().on('head', {
    element(e) { e.prepend('<meta name="lumen-host" content="byod">', { html: true }); }
  }).transform(res);
}

// Wisp through this site: /a/~w/ is a WebSocket passed straight on to one of our Wisp servers, so a school filter
// that blocks the wisp addresses (or WebSockets to them) but allows poop.skin still lets sites load.
// Lumen uses this route first on a mirror and as its last fallback on our own domains.
// Each connection goes to a server picked at random by weight, the same split Lumen uses when it connects
// directly (WISP_POOL in robotlegocatman/lumen, LumenProxy/Scramjet/lumen-scramjet.js): keep the two in step.
// If that server doesn't take the WebSocket, the other one is tried, so one server being down doesn't break
// the route.
const WISP_SERVERS = [
  { url: 'https://wisp.moderncentral.net/wisp/', weight: 2 },  // Mac mini
  { url: 'https://wisp2.moderncentral.net/wisp/', weight: 3 }, // Oracle Cloud
];
function wispOrder() {
  const pool = WISP_SERVERS.slice(), order = [];
  while (pool.length) {
    let r = Math.random() * pool.reduce((n, s) => n + s.weight, 0), i = 0;
    while (i < pool.length - 1 && (r -= pool[i].weight) >= 0) i++;
    order.push(pool.splice(i, 1)[0].url);
  }
  return order;
}
async function wisp(request, rest) {
  if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') {
    return new Response('This address only takes WebSocket connections.', { status: 426, headers: { upgrade: 'websocket', 'content-type': 'text/plain; charset=utf-8' } });
  }
  if (!/^[\w\-\/]*$/.test(rest)) return new Response('Not found', { status: 404 });
  const headers = new Headers(request.headers);
  headers.delete('host');
  let failed = null;
  for (const base of wispOrder()) {
    try {
      const res = await fetch(base + rest, { headers });
      if (res.status === 101) return res;
      if (failed) failed.body?.cancel();
      failed = res;          // e.g. 502/530 from Cloudflare when the server or its tunnel is down
    } catch (err) { /* unreachable: try the next server */ }
  }
  return failed || new Response('The Wisp servers are not responding right now.', { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

async function landing(request) {
  for (const src of LANDING) {
    try {
      const res = await fetch(src, { cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true } });
      if (!res.ok) continue;
      return new Response(request.method === 'HEAD' ? null : res.body, {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate' }
      });
    } catch (err) { /* try the next source */ }
  }
  // GitHub unreachable: still let people in.
  return new Response('<!DOCTYPE html><meta charset="utf-8"><title>Choose a browser</title><body style="background:#050507;color:#eee;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0"><p><a style="color:#60a5fa" href="/LumenProxy/">Lumen</a></p>', {
    headers: { 'content-type': 'text/html; charset=utf-8' }
  });
}

// Achromatize (Achroma) is gone. A browser that still has its service worker (scope /a/, cache "ld-1") asks for
// the worker's script again when someone opens it, or after a day; it gets this one instead. It deletes that
// cache, unregisters itself and sends open Achromatize tabs to the landing page.
const KILL_SWITCH = `self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.delete('ld-1').catch(function () {}).then(function () {
    return self.registration.unregister();
  }).then(function () {
    return self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  }).then(function (list) {
    list.forEach(function (c) { if (new URL(c.url).pathname.indexOf('/a/') === 0) c.navigate('/').catch(function () {}); });
  }));
});
`;
const NO_STORE = { 'cache-control': 'no-store' };
function removed(request, path) {
  if (path === '/a/updater.js' || request.headers.get('service-worker') === 'script') {
    return new Response(KILL_SWITCH, { headers: { ...NO_STORE, 'content-type': 'text/javascript; charset=utf-8' } });
  }
  if (request.headers.get('sec-fetch-mode') === 'navigate' || request.headers.get('sec-fetch-dest') === 'document') {
    return new Response(null, { status: 307, headers: { ...NO_STORE, location: '/' } });
  }
  return new Response('Achromatize has been removed.', { status: 410, headers: { ...NO_STORE, 'content-type': 'text/plain; charset=utf-8' } });
}

// The landing card's corner: the latest commit of robotlegocatman/lumen, read here so it shows where GitHub
// is blocked. GitHub's answer is cached for two minutes.
const BUILD_REPOS = { lumen: 'robotlegocatman/lumen' };
async function buildInfo(request) {
  const repo = BUILD_REPOS[new URL(request.url).searchParams.get('repo') || 'lumen'];
  const json = (body, status) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json', 'cache-control': status === 200 ? 'public, max-age=120' : 'no-store' }
  });
  if (!repo) return json({ error: 'unknown repo' }, 404);
  let sha = null;
  try {
    const r = await fetch('https://github.com/' + repo + '.git/info/refs?service=git-upload-pack', {
      headers: { 'user-agent': 'git/2.47.0' }, cf: { cacheTtl: 120, cacheEverything: true }
    });
    if (r.ok) { const m = (await r.text()).match(/([0-9a-f]{40}) refs\/heads\/main\n/); if (m) sha = m[1]; }
  } catch (err) { /* try the API */ }
  if (!sha) {
    try {
      const r = await fetch('https://api.github.com/repos/' + repo + '/commits/main', {
        headers: { 'user-agent': 'poop-skin-router', accept: 'application/vnd.github.sha' }, cf: { cacheTtl: 120, cacheEverything: true }
      });
      if (r.ok) { const t = (await r.text()).trim(); if (/^[0-9a-f]{40}$/.test(t)) sha = t; }
    } catch (err) { /* give up */ }
  }
  return sha ? json({ sha, repo }, 200) : json({ error: 'GitHub unreachable' }, 502);
}

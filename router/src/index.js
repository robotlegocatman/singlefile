/* fancy-unit-4afd: the poop.skin router. It runs on every name under poop.skin, moderncentral.net, unitreview.website,
 * spellingdrills.site, notecardhub.space and graphingnotes.online (wildcard
 * routes; existing moderncentral.net subdomains are excluded routes) and on trymy.poop.skin (custom domain).
 *
 *   /            -> the landing page (landing/index.html in this repo, read from GitHub)
 *   /a/...       -> Achromatize, from the singlefile Worker (index.svg at /a/, updater.js at /a/updater.js)
 *   /~chat/...   -> Lumen's chat server (accounts and live rooms), in this Worker: see chat.js
 *   /~sync/...   -> Lumen's settings sync (one sign-in and settings for every link), in this Worker: see sync.js
 *   anything else -> Lumen, forwarded unchanged to the plain-feather Worker (as before)
 *
 * Achromatize lives under /a/ so its service worker (scope /a/) never touches Lumen's paths.
 */

import { chat, LumenChat } from './chat.js';
import { sync } from './sync.js';
export { LumenChat };

const LUMEN = 'https://plain-feather-4c3e.accaltaccalt6.workers.dev';
const ACHROMATIZE = 'https://singlefile.elliotloveslemonade.workers.dev';
// Through the service binding (env.ACHROMATIZE) a request to the singlefile Worker isn't counted as a second
// request against the free plan's daily limit, as a fetch to its public address is.
const achromatize = (env, url, init) => env.ACHROMATIZE ? env.ACHROMATIZE.fetch(url, init) : fetch(url, init);
const LANDING = [
  'https://raw.githubusercontent.com/robotlegocatman/singlefile/main/landing/index.html',
  'https://cdn.jsdelivr.net/gh/robotlegocatman/singlefile@main/landing/index.html'
];
const CACHE_SECONDS = 300;
const ACHROMATIZE_FILES = ['/', '/index.svg', '/updater.js'];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const read = request.method === 'GET' || request.method === 'HEAD';

    if (path.startsWith('/~chat/')) return chat(request, env);
    if (path.startsWith('/~sync/')) return sync(request, env);

    if (path === '/' && read) return landing(request);

    if (path.startsWith('/a/~w/')) return wisp(request, path.slice(6));
    // Outside servers through our domain (Achroma's API, Lumin), scrambled; any method, with its body.
    if (path.startsWith('/a/~x/') || path === '/a/~ai/chat') {
      return achromatize(env, ACHROMATIZE + path.slice(2), { method: request.method, headers: request.headers, body: read ? undefined : request.body });
    }
    // A game moved onto our domain (/a/~g/...) that asks for a root path of Achroma's server.
    if (path.startsWith('/games/v1/')) {
      const headers = new Headers(request.headers);
      headers.delete('host');
      headers.delete('cookie');
      return fetch('https://api.spf50krem.com' + path + url.search, { method: request.method, headers, body: read ? undefined : request.body });
    }
    if (path === '/a') return new Response(null, { status: 307, headers: { location: '/a/' + url.search } });
    if (path.startsWith('/a/')) {
      const rest = path.slice(2);
      if (read && (ACHROMATIZE_FILES.includes(rest) || rest.startsWith('/~mirror/') || rest.startsWith('/~d/') || rest.startsWith('/~i/') || rest === '/~build')) {
        return achromatize(env, ACHROMATIZE + rest + url.search, { method: request.method, headers: request.headers });
      }
      // Once Achromatize's service worker is installed it answers /a/ itself; this is a first visit to a deep link.
      if (request.headers.get('sec-fetch-mode') === 'navigate') return new Response(null, { status: 307, headers: { location: '/a/' } });
      return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }

    const target = new URL(path + url.search, LUMEN);
    return fetch(new Request(target.toString(), {
      method: request.method,
      headers: request.headers,
      body: read ? undefined : request.body,
      redirect: 'manual'
    }));
  }
};

// Wisp through this site: /a/~w/ is a WebSocket passed straight on to our Wisp server, so a school filter
// that blocks wisp.moderncentral.net (or WebSockets to it) but allows poop.skin still lets sites load.
// Achromatize tries this route and the direct one and keeps whichever answers first.
const WISP = 'https://wisp.moderncentral.net/wisp/';
function wisp(request, rest) {
  if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') {
    return new Response('This address only takes WebSocket connections.', { status: 426, headers: { upgrade: 'websocket', 'content-type': 'text/plain; charset=utf-8' } });
  }
  if (!/^[\w\-\/]*$/.test(rest)) return new Response('Not found', { status: 404 });
  const headers = new Headers(request.headers);
  headers.delete('host');
  return fetch(WISP + rest, { headers });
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
  return new Response('<!DOCTYPE html><meta charset="utf-8"><title>Choose a browser</title><body style="background:#050507;color:#eee;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0"><p><a style="color:#60a5fa" href="/LumenProxy/">Lumen</a> &nbsp;·&nbsp; <a style="color:#a78bfa" href="/a/">Achromatize</a></p>', {
    headers: { 'content-type': 'text/html; charset=utf-8' }
  });
}

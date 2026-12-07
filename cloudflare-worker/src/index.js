/* singlefile: serves the achromatize loader straight from the GitHub repo, so a push updates the site.
 *
 * The site is only two files: index.svg (the loader page, served at "/") and updater.js (the service
 * worker it installs). After the first visit, updater.js downloads Achroma itself and serves every
 * other path in the browser, so this Worker only needs those two.
 * Files come from raw.githubusercontent.com (jsDelivr if GitHub is down) with the right content type,
 * cached at Cloudflare's edge for CACHE_SECONDS, so a push shows up within about 5 minutes.
 */

const REPO = 'robotlegocatman/singlefile';
const BRANCH = 'main';
const ORIGINS = [
  `https://raw.githubusercontent.com/${REPO}/${BRANCH}`,
  `https://cdn.jsdelivr.net/gh/${REPO}@${BRANCH}`
];
const CACHE_SECONDS = 300;

const FILES = {
  '/': ['/index.svg', 'image/svg+xml'],
  '/index.svg': ['/index.svg', 'image/svg+xml'],
  '/updater.js': ['/updater.js', 'text/javascript; charset=utf-8']
};

// Mirror of Achroma's build files, so they come from this domain when a school filter blocks or
// alters them on Achroma's own hosts. updater.js asks for /~mirror/<commit>/<file> (or main/m.json).
// Every file is checked against the signed manifest's SHA-256 in the browser, so a mirror can't change
// anything. Sent as application/octet-stream so filters don't rewrite them as web pages.
const ACHROMA_REPO = 'achroma-ubg/svg';
async function mirror(request, rest) {
  const m = /^\/~mirror\/([0-9a-f]{40}|main)\/(.+)$/.exec(rest);
  if (!m || m[2].split('/').some(s => s === '..' || s === '.' || s === '')) {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  const [, ref, file] = m;
  const pinned = ref !== 'main'; // a commit never changes, so it can be cached for a long time
  const sources = [
    `https://raw.githubusercontent.com/${ACHROMA_REPO}/${ref}/${file}`,
    `https://cdn.jsdelivr.net/gh/${ACHROMA_REPO}@${ref}/${file}`
  ];
  let upstream = null;
  for (const src of sources) {
    try {
      upstream = await fetch(src, { cf: { cacheTtl: pinned ? 2592000 : 60, cacheEverything: true } });
      if (upstream.ok) break;
    } catch (err) { upstream = null; }
  }
  if (!upstream || !upstream.ok) {
    const status = upstream && upstream.status === 404 ? 404 : 502;
    return new Response('Mirror could not get ' + file, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' } });
  }
  const headers = new Headers({
    'content-type': 'application/octet-stream',
    'access-control-allow-origin': '*',
    'cache-control': pinned ? 'public, max-age=31536000, immutable' : 'public, max-age=60'
  });
  const len = upstream.headers.get('content-length');
  if (len) headers.set('content-length', len);
  return new Response(request.method === 'HEAD' ? null : upstream.body, { status: 200, headers });
}

// Scrambled mirror: /~d/<token>, token = base64url(("<ref>/<file>") XOR KEY), answered with the file's bytes
// XOR KEY (byte i ^ KEY[i % 32]). Filters that read names or contents see only noise. updater.js has the
// same key (MKEY) and unscrambles before checking the hash.
const KEY = new Uint8Array([189,243,221,44,25,236,67,208,161,40,162,161,71,178,233,138,80,55,220,96,137,21,157,80,238,156,7,167,111,239,6,185]);
const KEY32 = new Uint32Array(KEY.buffer.slice(0));

// First source that answers 200, cached at the edge for ttl seconds; otherwise a 404/502 response.
async function fetchFirst(sources, ttl) {
  let last = null;
  for (const src of sources) {
    try {
      last = await fetch(src, { cf: { cacheTtl: ttl, cacheEverything: true } });
      if (last.ok) return last;
    } catch (err) { last = null; }
  }
  return new Response('Mirror could not get it', { status: last && last.status === 404 ? 404 : 502, headers: { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' } });
}

function scramble(buf) {
  const b = new Uint8Array(buf);
  const words = b.length >>> 2;
  const w = new Uint32Array(b.buffer, b.byteOffset, words); // 4 bytes at a time keeps CPU low on 4 MB files
  for (let i = 0; i < words; i++) w[i] ^= KEY32[i & 7];
  for (let i = words << 2; i < b.length; i++) b[i] ^= KEY[i & 31];
  return b;
}

async function scrambled(request, token, ctx) {
  const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  let rest;
  try {
    const bin = atob(token.replace(/-/g, '+').replace(/_/g, '/'));
    const b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i) ^ KEY[i & 31];
    rest = new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch (err) { return notFound(); }
  const badPath = f => f.split('/').some(s => s === '..' || s === '.' || s === '');
  // Two kinds of token:
  //   "<commit|main>/<file>"      a file of Achroma's build (achroma-ubg/svg), checked against the manifest
  //   "@<repo>@<ref>/<file>"      another achroma-ubg repo that Achroma loads from jsDelivr at runtime, like
  //                               its engine (achroma-ubg/engine@latest: transport client, runtime, wasm)
  const m = /^([0-9a-f]{40}|main)\/(.+)$/.exec(rest);
  const e = /^@([\w.-]+)@([\w.-]+)\/(.+)$/.exec(rest);
  let maxAge, upstreamFetch;
  if (m && !badPath(m[2])) {
    maxAge = m[1] !== 'main' ? 31536000 : 0; // a commit never changes
    upstreamFetch = () => mirror(new Request(request.url), '/~mirror/' + rest);
  } else if (e && !badPath(e[3])) {
    const [, repo, ref, file] = e;
    const pinnedRef = /^[0-9a-f]{40}$/.test(ref);
    maxAge = pinnedRef ? 31536000 : 3600; // "latest" and branches move, so only an hour
    upstreamFetch = () => fetchFirst([
      `https://cdn.jsdelivr.net/gh/achroma-ubg/${repo}@${ref}/${file}`,
      `https://fastly.jsdelivr.net/gh/achroma-ubg/${repo}@${ref}/${file}`,
      `https://raw.githubusercontent.com/achroma-ubg/${repo}/${ref === 'latest' ? 'HEAD' : ref}/${file}`
    ], pinnedRef ? 2592000 : 3600);
  } else return notFound();
  const cache = caches.default;
  const key = new Request(new URL(request.url).origin + '/~d/' + token);
  if (maxAge) {
    const hit = await cache.match(key);
    if (hit) return request.method === 'HEAD' ? new Response(null, { headers: hit.headers }) : hit;
  }
  const upstream = await upstreamFetch();
  if (!upstream.ok) return upstream;
  const body = scramble(await upstream.arrayBuffer());
  const res = new Response(body, { status: 200, headers: {
    'content-type': 'application/octet-stream',
    'access-control-allow-origin': '*',
    'cache-control': maxAge >= 31536000 ? 'public, max-age=31536000, immutable' : maxAge ? 'public, max-age=' + maxAge : 'no-store'
  } });
  if (maxAge && ctx) ctx.waitUntil(cache.put(key, res.clone()));
  return request.method === 'HEAD' ? new Response(null, { headers: res.headers }) : res;
}

// Outside servers through our domain: /~x/<token>, token = the full address scrambled like /~d/ tokens.
// Used by updater.js when a school filter blocks Achroma's API (game info, thumbnails, the games
// themselves) or the Lumin game catalog. Only these hosts are forwarded. Method, body and headers pass
// through. Small text replies (HTML, JS, JSON...) come back scrambled (x-achromatize-s: 1, real type in
// x-achromatize-type) so filters can't read them; images, big files and streams pass through untouched
// to keep the Worker's CPU low.
const OUTSIDE_HOSTS = new Set(['api.spf50krem.com', 'api.tuplantaforma.com', 'api.fotograflar.com', 'api.shor.ch', 'api.tenspot.net', 'api.rymconstrucciones.cl', 'api.bsfa.info', 'api.jurematoz.com', 'api.whatastupididea.com', 'api.alcrb.ru', 'api.shredstreet.com', 'api.garnier-audebourg.org', 'api.fysiomotion.se', 'api.sexualidadesrosario.com.ar', 'api.vaizer.cl', 'ach-api.duckdns.org', 'classwork90.duckdns.org', 'mathclass10.duckdns.org', 'notesbox17.duckdns.org', 'studyhall42.duckdns.org', 'mathstudies.gcorecdn.com', 'd3830kezgbmpki.cloudfront.net', 'd309zhak1ulf.cloudfront.net', 'd3j0d35yiktvmz.cloudfront.net', 'bikesense.org']);
const outsideHost = h => OUTSIDE_HOSTS.has(h) || /(^|\.)luminsdk\.com$/i.test(h);
const DROP_REQUEST = /^(host|cookie|cf-.*|x-forwarded-.*|x-real-ip|true-client-ip|cdn-loop)$/i;
const DROP_RESPONSE = /^(set-cookie|content-encoding|content-length|transfer-encoding|connection|keep-alive|content-security-policy.*|x-frame-options|strict-transport-security|nel|report-to|alt-svc)$/i;

function readToken(token) {
  const bin = atob(token.replace(/-/g, '+').replace(/_/g, '/'));
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i) ^ KEY[i & 31];
  return new TextDecoder('utf-8', { fatal: true }).decode(b);
}

// /~i/<token>: a picture from any site (tab favicons, shortcut icons), for Achroma's screens where a school
// filter blocks the site itself. Images only: pages, scripts and other text are refused, and the reply is
// sandboxed so an SVG can't run anything on our domain.
const ICON_MAX = 2 * 1024 * 1024;
function iconType(b, type) {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  if (/^image\//i.test(type)) return type;
  const head = new TextDecoder().decode(b.subarray(0, 256)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return null;
}
async function icon(request, token) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  let target;
  try { target = new URL(readToken(token)); } catch (err) { return new Response('Not found', { status: 404 }); }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return new Response('Not found', { status: 404 });
  let res;
  try {
    res = await fetch(target.href, {
      headers: { accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8', 'user-agent': request.headers.get('user-agent') || 'Mozilla/5.0' },
      redirect: 'follow', cf: { cacheTtl: 86400, cacheEverything: true }
    });
  } catch (err) {
    return new Response('Could not reach ' + target.hostname, { status: 502 });
  }
  if (!res.ok) return new Response(null, { status: res.status === 404 ? 404 : 502 });
  if (Number(res.headers.get('content-length') || 0) > ICON_MAX) return new Response('Too big', { status: 413 });
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > ICON_MAX) return new Response('Too big', { status: 413 });
  const type = iconType(buf, res.headers.get('content-type') || '');
  if (!type) return new Response('Not an image', { status: 415 });
  return new Response(request.method === 'HEAD' ? null : buf, {
    headers: {
      'content-type': type,
      'cache-control': 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    }
  });
}

// /~build[?repo=achromatize|lumen]: the latest commit of robotlegocatman/singlefile (Achromatize itself, the default)
// or robotlegocatman/lumen on GitHub, for Achromatize's home corner and the landing page's cards. Read from git's
// own ref list (no API rate limit), with the GitHub API as a backup. Only these two repos.
const BUILD_REPOS = { achromatize: 'robotlegocatman/singlefile', lumen: 'robotlegocatman/lumen' };
async function buildInfo(request) {
  const name = new URL(request.url).searchParams.get('repo') || 'achromatize';
  const repo = BUILD_REPOS[name];
  if (!repo) return new Response(JSON.stringify({ error: 'unknown repo' }), { status: 404, headers: { 'content-type': 'application/json' } });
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
        headers: { 'user-agent': 'achromatize', accept: 'application/vnd.github.sha' }, cf: { cacheTtl: 120, cacheEverything: true }
      });
      if (r.ok) { const t = (await r.text()).trim(); if (/^[0-9a-f]{40}$/.test(t)) sha = t; }
    } catch (err) { /* give up */ }
  }
  if (!sha) return new Response(JSON.stringify({ error: 'GitHub unreachable' }), { status: 502, headers: { 'content-type': 'application/json' } });
  return new Response(JSON.stringify({ sha, repo }), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=120' } });
}

async function outside(request, token) {
  let target;
  try { target = new URL(readToken(token)); } catch (err) { return new Response('Not found', { status: 404 }); }
  if (target.protocol !== 'https:' || !outsideHost(target.hostname)) return new Response('Not found', { status: 404 });
  const headers = new Headers();
  for (const [k, v] of request.headers) if (!DROP_REQUEST.test(k)) headers.set(k, v);
  const read = request.method === 'GET' || request.method === 'HEAD';
  const body = read ? undefined : await request.arrayBuffer();
  let res;
  try {
    res = await fetch(target.href, { method: request.method, headers, body, redirect: 'follow' });
  } catch (err) {
    return new Response('Could not reach ' + target.hostname, { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  const out = new Headers();
  for (const [k, v] of res.headers) if (!DROP_RESPONSE.test(k)) out.set(k, v);
  out.set('cache-control', 'no-store');
  const type = res.headers.get('content-type') || '';
  const len = Number(res.headers.get('content-length') || -1);
  const empty = request.method === 'HEAD' || [204, 205, 304].includes(res.status);
  const texty = /^(text\/(html|javascript|css|plain|xml)|application\/(json|javascript|xml|xhtml\+xml|manifest\+json))/i.test(type) && !/event-stream/i.test(type);
  // Text without a length is read whole too, unless it might be a stream; HTML/JS/JSON replies are small.
  if (!empty && texty && (len < 0 ? true : len <= 4 * 1024 * 1024)) {
    out.set('x-achromatize-s', '1');
    out.set('x-achromatize-type', type);
    out.set('content-type', 'application/octet-stream');
    return new Response(scramble(await res.arrayBuffer()), { status: res.status, headers: out });
  }
  return new Response(empty ? null : res.body, { status: res.status, headers: out });
}

// AI for Achromatize's AI page. Achroma's own AI server (api.../api/ai/chat) answers every message with
// "No response — try rephrasing that.", so updater.js sends that request here instead: POST /~ai/chat
// with Achroma's body ({messages}). The answer comes from Workers AI and goes back in the stream format
// Achroma's page reads (data: {"delta": "..."} lines, then data: {"done": true, ...}), scrambled like /~x/.
// Only requests from our own pages are taken (Origin and a header), and the chat is capped, so the
// account's Workers AI allowance isn't open to everyone.
const AI_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const AI_SYSTEM = 'You are Achromatize AI, a helpful, friendly assistant. Answer clearly. Use Markdown when it helps (lists, code blocks).';
const ourOrigin = o => /^https:\/\/([a-z0-9-]+\.)*(?:poop\.skin|moderncentral\.net|unitreview\.website|spellingdrills\.site|notecardhub\.space|graphingnotes\.online)$/i.test(o) || o === 'https://singlefile.elliotloveslemonade.workers.dev';

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(p => (p && (p.text || (typeof p === 'string' ? p : ''))) || '').join('\n');
  return content == null ? '' : String(content);
}

async function aiChat(request, env, ctx) {
  if (request.method !== 'POST') return new Response('POST only', { status: 405 });
  if (!ourOrigin(request.headers.get('origin') || '') || request.headers.get('x-achromatize') !== '1') {
    return new Response('Forbidden', { status: 403 });
  }
  let input;
  try { input = await request.json(); } catch (err) { return new Response('Bad JSON', { status: 400 }); }
  // Last 24 messages, 24k characters at most, newest kept.
  let messages = (Array.isArray(input.messages) ? input.messages : [])
    .filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({ role: m.role, content: textOf(m.content).slice(0, 12000) }))
    .filter(m => m.content.trim())
    .slice(-24);
  let total = 0;
  for (let i = messages.length - 1; i >= 0; i--) { total += messages[i].content.length; if (total > 24000) { messages = messages.slice(i + 1); break; } }
  if (!messages.length) return new Response('No message', { status: 400 });

  const enc = new TextEncoder();
  let pos = 0;
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  // Each line is scrambled as it's written: byte i ^ KEY[i % 32], counting across the whole reply.
  const send = async obj => {
    const b = enc.encode('data: ' + JSON.stringify(obj) + '\n\n');
    for (let i = 0; i < b.length; i++) b[i] ^= KEY[(pos + i) & 31];
    pos += b.length;
    await writer.write(b);
  };
  ctx.waitUntil((async () => {
    let produced = 0;
    try {
      const stream = await env.AI.run(AI_MODEL, { messages: [{ role: 'system', content: AI_SYSTEM }, ...messages], stream: true, max_tokens: 2048 });
      const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let cut;
        while ((cut = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, cut).trim();
          buf = buf.slice(cut + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          let j;
          try { j = JSON.parse(data); } catch (err) { continue; }
          const piece = typeof j.response === 'string' ? j.response : (j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content) || '';
          if (piece) { produced += piece.length; await send({ delta: piece }); }
        }
      }
      if (!produced) await send({ delta: 'No response — try rephrasing that.' });
      await send({ done: true, truncated: false, model: 'achromatize-ai' });
    } catch (err) {
      await send({ delta: 'The AI is busy right now (' + (err && err.message || 'error') + '). Try again in a minute.' });
      await send({ done: true, truncated: false, model: 'achromatize-ai' });
    } finally {
      try { await writer.close(); } catch (err) {}
    }
  })());
  return new Response(readable, { status: 200, headers: {
    'content-type': 'application/octet-stream',
    'x-achromatize-s': '1',
    'x-achromatize-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store'
  } });
}

// Wisp through this Worker (/~w/), the same tunnel the poop.skin router has at /a/~w/.
const WISP = 'https://wisp.moderncentral.net/wisp/';

export default {
  async fetch(request, env, ctx) {
    const p = new URL(request.url).pathname;
    if (p.startsWith('/~x/')) return outside(request, p.slice(4));
    if (p === '/~ai/chat') return aiChat(request, env, ctx);
    if (p.startsWith('/~i/')) return icon(request, p.slice(4));
    if (p === '/~build') return buildInfo(request);
    if (p.startsWith('/~w/')) {
      const rest = p.slice(4);
      if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket' || !/^[\w\-\/]*$/.test(rest)) {
        return new Response('This address only takes WebSocket connections.', { status: 426, headers: { upgrade: 'websocket' } });
      }
      const headers = new Headers(request.headers);
      headers.delete('host');
      return fetch(WISP + rest, { headers });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
    }
    const pathname = new URL(request.url).pathname;
    if (pathname.startsWith('/~d/')) return scrambled(request, pathname.slice(4), ctx);
    if (pathname.startsWith('/~mirror/')) return mirror(request, pathname);
    const entry = FILES[pathname];
    // Any other path: a first visit to a deep link, before the service worker is installed. Start at "/".
    if (!entry) return new Response(null, { status: 307, headers: { location: '/' } });

    let upstream = null;
    for (const origin of ORIGINS) {
      try {
        upstream = await fetch(origin + entry[0], { cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true } });
        if (upstream.ok) break;
      } catch (err) {
        upstream = null; // network error: try the next origin
      }
    }
    if (!upstream || !upstream.ok) {
      return new Response('Could not reach GitHub right now. Try again in a minute.', { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    // Fresh headers: GitHub's (text/plain, CSP sandbox, X-Frame-Options: deny, ...) would block the page.
    const headers = new Headers({ 'content-type': entry[1], 'cache-control': 'public, max-age=0, must-revalidate' });
    const etag = upstream.headers.get('etag');
    if (etag) headers.set('etag', etag);
    return new Response(request.method === 'HEAD' ? null : upstream.body, { status: 200, headers });
  }
};

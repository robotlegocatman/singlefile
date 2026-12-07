// A mirror of trymy.poop.skin for Deno Deploy (<app>.<org>.deno.net): every request and WebSocket is passed
// straight through, so the landing page, Lumen (pages, chat, proxying) and Achromatize all work at the
// mirror's own address. Run locally with: deno run --allow-net --allow-env main.ts
//
// Environment:
//   ORIGIN       where to pass requests (default https://trymy.poop.skin)
//   MIRROR_KEY   the router's MIRROR_KEY secret. With it, chat sees each visitor's own address instead of the
//                mirror's (sign-up and login limits are per address). Without it, everything still works.
//   PORT         local port (default 8000; Deno Deploy ignores it)

const ORIGIN = (Deno.env.get('ORIGIN') || 'https://trymy.poop.skin').replace(/\/+$/, '');
const MIRROR_KEY = Deno.env.get('MIRROR_KEY') || '';
const HOP = ['host', 'connection', 'keep-alive', 'upgrade', 'transfer-encoding', 'te', 'trailer', 'proxy-authorization', 'proxy-connection',
  'x-lumen-mirror-key', 'x-lumen-client-ip', 'cf-connecting-ip', 'x-forwarded-for', 'x-real-ip', 'forwarded'];

function upstreamHeaders(req: Request, ip: string): Headers {
  const h = new Headers(req.headers);
  for (const k of HOP) h.delete(k);
  for (const k of [...h.keys()]) if (k.startsWith('sec-websocket-')) h.delete(k);
  // Only compression Deno's fetch unpacks (not zstd), since the body is passed on unpacked.
  h.set('accept-encoding', 'gzip, deflate, br');
  if (MIRROR_KEY && ip) { h.set('x-lumen-mirror-key', MIRROR_KEY); h.set('x-lumen-client-ip', ip); }
  return h;
}

// Pass a WebSocket through: messages wait until the server side is open, and either side closing closes both.
// (Chat sockets sign in with a ticket in the address, so they don't need the visitor's address passed on.)
function relaySocket(req: Request, target: string): Response {
  const protocols = (req.headers.get('sec-websocket-protocol') || '').split(',').map(s => s.trim()).filter(Boolean);
  const { socket, response } = Deno.upgradeWebSocket(req, protocols.length ? { protocol: protocols[0] } : {});
  const upstream = new WebSocket(target.replace(/^http/, 'ws'), protocols);
  upstream.binaryType = 'arraybuffer';
  socket.binaryType = 'arraybuffer';
  const waiting: (string | ArrayBuffer)[] = [];
  const closeBoth = (code = 1000, reason = '') => {
    const c = code === 1005 || code === 1006 || code < 1000 ? 1000 : code;
    try { if (socket.readyState < 2) socket.close(c, reason); } catch { /* already closed */ }
    try { if (upstream.readyState < 2) upstream.close(c, reason); } catch { /* already closed */ }
  };
  socket.onmessage = e => { if (upstream.readyState === 1) upstream.send(e.data); else waiting.push(e.data); };
  upstream.onopen = () => { for (const m of waiting.splice(0)) upstream.send(m); };
  upstream.onmessage = e => { if (socket.readyState === 1) socket.send(e.data); };
  socket.onclose = e => closeBoth(e.code, e.reason);
  upstream.onclose = e => closeBoth(e.code, e.reason);
  socket.onerror = () => closeBoth(1011);
  upstream.onerror = () => closeBoth(1011);
  return response;
}

Deno.serve({ port: Number(Deno.env.get('PORT') || 8000) }, async (req, info) => {
  const url = new URL(req.url);
  const target = ORIGIN + url.pathname + url.search;
  const ip = (info.remoteAddr as Deno.NetAddr).hostname || '';
  if ((req.headers.get('upgrade') || '').toLowerCase() === 'websocket') return relaySocket(req, target);

  const read = req.method === 'GET' || req.method === 'HEAD';
  let res: Response;
  try {
    res = await fetch(target, { method: req.method, headers: upstreamHeaders(req, ip), body: read ? undefined : req.body, redirect: 'manual' });
  } catch {
    return new Response('The site is not answering right now. Try again in a moment.', { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  const headers = new Headers(res.headers);
  // fetch already unpacked the body, so these no longer describe it.
  headers.delete('content-encoding');
  headers.delete('content-length');
  // Redirects to the real site stay on the mirror.
  const loc = headers.get('location');
  if (loc && loc.startsWith(ORIGIN)) headers.set('location', loc.slice(ORIGIN.length) || '/');
  return new Response(req.method === 'HEAD' ? null : res.body, { status: res.status, statusText: res.statusText, headers });
});

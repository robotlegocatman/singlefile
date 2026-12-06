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

export default {
  async fetch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
    }
    const entry = FILES[new URL(request.url).pathname];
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

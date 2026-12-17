/* Request counts for the insights page (/LumenProxy/insights/ in the Lumen repo), for the owner and the Admin
 * role: GET /~chat/insights (chat.js checks who's asking, then calls insights() here).
 *
 * The numbers come from Cloudflare's GraphQL analytics, read with the CF_ANALYTICS_TOKEN secret: an API token with
 * Account Analytics: Read and Zone Analytics: Read (nothing else). Without it the page explains how to add it (in the dashboard: fancy-unit-4afd → Settings → Variables and Secrets).
 * Answers are kept for a minute, so reloading the page doesn't ask Cloudflare again.
 *
 * Only the router (this Worker) counts against the free plan's 100,000 requests a day, which reset at 00:00 UTC.
 * Some names under our domains skip it (excluded routes or other Workers); they aren't counted in "areas".
 */

const ACCOUNT = '8d7dd8ac4fe3c42550889cfdb1900e19';
const ZONES = {
  '5b318b033669730dfb74e315a9419ab2': 'moderncentral.net',
  'bd3aa0ecbd918d9d7a3c5893e5438dc4': 'poop.skin',
  'ceb3bf33377a2d439581ca0f1b70c5e6': 'unitreview.website',
  'b68bbee962e4620d6d1e348d46b2de1a': 'spellingdrills.site',
  '69ee79e53e3f5a896e49976f2181d5d6': 'notecardhub.space',
  '4c1cf3ad9463e11daa4c5e7d37e7a52f': 'graphingnotes.online'
  // Not yet: lumenproxy.app c038f037be99d63d56cb7804c0020a16, lumenproxy.me 167bff87df447a53e0fc73dee07ce3f8,
  // lumenproxy.tech 419b3f39dd4b914f474476dec527b9a8. Add them once CF_ANALYTICS_TOKEN covers those zones (a token
  // limited to the zones above would make the whole query fail).
};
const DAILY_LIMIT = 100000;
const ROUTER = 'fancy-unit-4afd';

// Names that don't run the router (Worker routes with no Worker, or another Worker's custom domain), and the
// bare poop.skin / moderncentral.net, which the wildcard routes don't cover. Keep in step with the zones' routes.
const MC_SKIP = new Set(['www', 'wisp', 'wisp2', 'mcdash', 'm', 'autodiscover', 'onestopshop', 'www.onestopshop', 'static.funnel', 'ftp',
  'ssh3d', 'kappa', 'static', 'mainsail', 'ah', 'chowclicker']);
function runsRouter(host) {
  host = host.toLowerCase();
  if (host.endsWith('.poop.skin')) return !/^(www|serve)\.poop\.skin$/.test(host);
  if (host.endsWith('.moderncentral.net')) return !MC_SKIP.has(host.slice(0, -'.moderncentral.net'.length));
  return /(^|\.)(unitreview\.website|spellingdrills\.site|notecardhub\.space|graphingnotes\.online|lumenproxy\.(app|me|tech)|seattleschools\.(online|shop|store))$/.test(host);
}

function area(path) {
  if (path.startsWith('/cdn-cgi/')) return null; // Cloudflare's own files: no Worker runs
  if (path.startsWith('/~chat/')) return 'Chat';
  if (path.startsWith('/~sync/')) return 'Settings sync';
  if (path.startsWith('/a/~w/')) return 'Wisp relay';
  if (path === '/a' || path.startsWith('/a/')) return 'Old Achromatize (removed)';
  if (path === '/' || path === '/~build') return 'Landing page';
  if (path.startsWith('/LumenProxy/')) return 'Lumen pages and files';
  return 'Other (passed on to Lumen)';
}

// A path for the "most asked for" list: long or one-off parts (proxied addresses, file keys) are cut short.
function shortPath(path) {
  if (path.startsWith('/~chat/file/')) return '/~chat/file/…';
  if (/^\/LumenProxy\/(sj|uv\/service|gh)\//.test(path)) return path.split('/').slice(0, 3).join('/') + '/…';
  return path.length > 80 ? path.slice(0, 79) + '…' : path;
}

const QUERY = `query($a:String!,$today:Time!,$now:Time!,$day:Time!,$week:Date!,$z:[String!]){viewer{
  accounts(filter:{accountTag:$a}){
    today: workersInvocationsAdaptive(limit:100, filter:{datetime_geq:$today, datetime_leq:$now}){sum{requests errors} dimensions{scriptName}}
    hours: workersInvocationsAdaptive(limit:500, filter:{datetime_geq:$day, datetime_leq:$now, scriptName:"${ROUTER}"}, orderBy:[datetimeHour_ASC]){sum{requests} dimensions{datetimeHour}}
    days: workersInvocationsAdaptive(limit:100, filter:{date_geq:$week, scriptName:"${ROUTER}"}, orderBy:[date_ASC]){sum{requests} dimensions{date}}
  }
  zones(filter:{zoneTag_in:$z}){ zoneTag
    httpRequestsAdaptiveGroups(limit:5000, filter:{datetime_geq:$today, datetime_leq:$now}, orderBy:[count_DESC]){count dimensions{clientRequestHTTPHost clientRequestPath edgeResponseStatus}}
  }}}`;

// How much the chat's file bucket (R2, binding FILES) holds, as Cloudflare measures it (about every 30 minutes),
// read with the same token. null when it can't be read (no token, or the token lacks the permission).
const R2_BUCKET = 'lumen-chat-files';
const R2_QUERY = `query($a:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$a}){
  r2StorageAdaptiveGroups(limit:1, filter:{datetime_geq:$from, datetime_leq:$to, bucketName:"${R2_BUCKET}"}, orderBy:[datetime_DESC]){max{payloadSize metadataSize objectCount} dimensions{datetime}}
}}}`;
let keptR2 = null; // { at, data }

export async function r2Storage(env) {
  if (!env.CF_ANALYTICS_TOKEN) return null;
  if (keptR2 && Date.now() - keptR2.at < 5 * 60000) return keptR2.data;
  const now = new Date();
  try {
    const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + env.CF_ANALYTICS_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ query: R2_QUERY, variables: { a: ACCOUNT, from: new Date(now - 3 * 86400e3).toISOString(), to: now.toISOString() } })
    });
    const out = await res.json().catch(() => null);
    const g = out && out.data && out.data.viewer.accounts[0] && out.data.viewer.accounts[0].r2StorageAdaptiveGroups[0];
    if (!res.ok || !g) return null;
    const data = { bytes: g.max.payloadSize + g.max.metadataSize, objects: g.max.objectCount, measuredAt: g.dimensions.datetime };
    keptR2 = { at: Date.now(), data };
    return data;
  } catch (e) { return null; }
}

// Workers AI neurons used per day (UTC) for the whole account, for Lumen AI's part of the insights page (ai.js).
// The free plan gives 10,000 a day. null when it can't be read.
const AI_QUERY = `query($a:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$a}){
  aiInferenceAdaptiveGroups(limit:100, filter:{datetime_geq:$from, datetime_leq:$to}){count sum{totalNeurons} dimensions{date}}
}}}`;
let keptAi = null; // { at, data }

export async function aiNeurons(env) {
  if (!env.CF_ANALYTICS_TOKEN) return null;
  if (keptAi && Date.now() - keptAi.at < 5 * 60000) return keptAi.data;
  const now = Date.now(), from = Math.floor(now / 86400e3) * 86400e3 - 13 * 86400e3;
  try {
    const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + env.CF_ANALYTICS_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ query: AI_QUERY, variables: { a: ACCOUNT, from: new Date(from).toISOString(), to: new Date(now).toISOString() } })
    });
    const out = await res.json().catch(() => null);
    const acct = out && out.data && out.data.viewer.accounts[0];
    if (!res.ok || !acct) return null;
    const byDay = {};
    for (const g of acct.aiInferenceAdaptiveGroups) {
      const d = byDay[g.dimensions.date] || (byDay[g.dimensions.date] = { neurons: 0, requests: 0 });
      d.neurons += g.sum.totalNeurons; d.requests += g.count;
    }
    const today = new Date(now).toISOString().slice(0, 10);
    const data = { today: Math.round((byDay[today] || { neurons: 0 }).neurons), free: 10000,
      days: Object.entries(byDay).map(([day, d]) => ({ day, neurons: Math.round(d.neurons), requests: d.requests })) };
    keptAi = { at: Date.now(), data };
    return data;
  } catch (e) { return null; }
}

let kept = null; // { at, data }

export async function insights(env) {
  if (!env.CF_ANALYTICS_TOKEN) return { setup: true };
  if (kept && Date.now() - kept.at < 60000) return kept.data;

  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = new Date(now - 24 * 3600e3);
  const week = new Date(today - 13 * 86400e3).toISOString().slice(0, 10);
  const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + env.CF_ANALYTICS_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: {
      a: ACCOUNT, today: today.toISOString(), now: now.toISOString(), day: day.toISOString(), week, z: Object.keys(ZONES)
    } })
  });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out || !out.data || (out.errors && out.errors.length)) {
    const why = out && out.errors && out.errors[0] ? out.errors[0].message : 'HTTP ' + res.status;
    return { error: 'Cloudflare didn’t give the numbers (' + why + '). Check that the CF_ANALYTICS_TOKEN token has Account Analytics: Read and Zone Analytics: Read.' };
  }
  const acc = out.data.viewer.accounts[0] || { today: [], hours: [], days: [] };

  const workers = acc.today.map(r => ({ name: r.dimensions.scriptName, requests: r.sum.requests, errors: r.sum.errors }))
    .sort((a, b) => b.requests - a.requests);
  const used = workers.reduce((n, w) => n + w.requests, 0);

  // Every hour of the last 24, with 0 where nothing ran (also while the limit was hit).
  const perHour = new Map(acc.hours.map(r => [r.dimensions.datetimeHour, r.sum.requests]));
  const hours = [];
  const firstHour = Math.floor(day.getTime() / 3600e3) * 3600e3 + 3600e3;
  for (let t = firstHour; t <= now.getTime(); t += 3600e3) {
    const key = new Date(t).toISOString().replace('.000Z', 'Z');
    hours.push({ hour: key, requests: perHour.get(key) || 0 });
  }
  const perDay = new Map(acc.days.map(r => [r.dimensions.date, r.sum.requests]));
  const days = [];
  for (let t = today - 13 * 86400e3; t <= today.getTime(); t += 86400e3) {
    const d = new Date(t).toISOString().slice(0, 10);
    days.push({ date: d, requests: perDay.get(d) || 0 });
  }

  const areas = {}, domains = {}, paths = {};
  let limited = 0;
  for (const z of out.data.viewer.zones) {
    for (const g of z.httpRequestsAdaptiveGroups) {
      const { clientRequestHTTPHost: host, clientRequestPath: path, edgeResponseStatus: status } = g.dimensions;
      if (!runsRouter(host)) continue;
      const a = area(path);
      if (!a) continue;
      if (status === 429) { limited += g.count; continue; } // refused by the daily limit: the router never ran
      areas[a] = (areas[a] || 0) + g.count;
      domains[ZONES[z.zoneTag]] = (domains[ZONES[z.zoneTag]] || 0) + g.count;
      const p = shortPath(path);
      paths[p] = (paths[p] || 0) + g.count;
    }
  }
  const list = (o, n) => Object.entries(o).map(([name, requests]) => ({ name, requests })).sort((a, b) => b.requests - a.requests).slice(0, n);

  const data = {
    at: now.toISOString(),
    limit: DAILY_LIMIT,
    resetAt: new Date(today.getTime() + 86400e3).toISOString(),
    used,
    workers,
    hours,
    days,
    areas: list(areas, 20),
    domains: list(domains, 20),
    paths: list(paths, 15),
    limited
  };
  kept = { at: Date.now(), data };
  return data;
}

/* Google Analytics numbers for the insights page (/LumenProxy/insights/ in the Lumen repo), for the owner and the
 * Admin role: GET /~chat/insights/ga (chat.js checks who's asking, then calls analytics() here).
 *
 * Lumen's page sends visits to one GA4 property (the Google tag in LumenProxy/index.html). This reads them back
 * with Google's Analytics Data API, signed in as a Google Cloud service account that has Viewer access to the
 * property. Two Worker secrets, both added in the dashboard (fancy-unit-4afd → Settings → Variables and Secrets):
 *   GA_PROPERTY_ID   the property's number (Analytics → Admin → Property details), not the G-… measurement ID
 *   GA_SERVICE_KEY   the service account's JSON key file, pasted whole
 * Without them the page shows the setup steps. Answers are kept for two minutes. Calls to Google are subrequests,
 * so they don't count against the Workers daily request limit.
 */

const KEEP_MS = 2 * 60 * 1000;
const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';

let kept = null;   // { at, key, data }
let token = null;  // { value, until, email }

export async function analytics(env) {
  const property = String(env.GA_PROPERTY_ID || '').trim().replace(/^properties\//, '');
  if (!env.GA_SERVICE_KEY || !property) return { setup: true, missing: [!property && 'GA_PROPERTY_ID', !env.GA_SERVICE_KEY && 'GA_SERVICE_KEY'].filter(Boolean) };
  if (!/^\d{5,15}$/.test(property)) return { error: 'GA_PROPERTY_ID should be the property’s number (Admin → Property details), not the G-… measurement ID.' };
  if (kept && kept.key === property && Date.now() - kept.at < KEEP_MS) return kept.data;

  let key;
  try { key = JSON.parse(env.GA_SERVICE_KEY); } catch (e) { key = null; }
  if (!key || !key.client_email || !key.private_key) return { error: 'GA_SERVICE_KEY isn’t a service account’s JSON key. Paste the whole downloaded .json file.' };

  try {
    const auth = await accessToken(key);
    const base = 'https://analyticsdata.googleapis.com/v1beta/properties/' + property;
    const days7 = [{ startDate: '6daysAgo', endDate: 'today' }];
    const [batch, now, nowPages] = await Promise.all([
      google(auth, base + ':batchRunReports', { requests: [
        { dateRanges: [{ startDate: 'today', endDate: 'today', name: 'today' }, { startDate: '6daysAgo', endDate: 'today', name: 'week' },
          { startDate: '27daysAgo', endDate: 'today', name: 'month' }],
          metrics: [{ name: 'activeUsers' }, { name: 'newUsers' }, { name: 'sessions' }, { name: 'screenPageViews' }] },
        { dateRanges: [{ startDate: '13daysAgo', endDate: 'today' }], dimensions: [{ name: 'date' }],
          metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }], orderBys: [{ dimension: { dimensionName: 'date' } }] },
        { dateRanges: days7, dimensions: [{ name: 'hostName' }], metrics: [{ name: 'activeUsers' }], limit: 12,
          orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }] },
        { dateRanges: days7, dimensions: [{ name: 'country' }], metrics: [{ name: 'activeUsers' }], limit: 10,
          orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }] },
        { dateRanges: days7, dimensions: [{ name: 'deviceCategory' }], metrics: [{ name: 'activeUsers' }],
          orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }] }
      ] }),
      google(auth, base + ':runRealtimeReport', { metrics: [{ name: 'activeUsers' }] }),
      google(auth, base + ':runRealtimeReport', { dimensions: [{ name: 'minutesAgo' }], metrics: [{ name: 'activeUsers' }], limit: 30 })
    ]);
    const [totals, daily, hosts, countries, devices] = batch.reports || [];

    const num = (row, i = 0) => Number(row && row.metricValues && row.metricValues[i] && row.metricValues[i].value) || 0;
    const dim = (row, i = 0) => (row && row.dimensionValues && row.dimensionValues[i] && row.dimensionValues[i].value) || '';
    // With several date ranges, each row says which one it is in a dateRange dimension.
    const range = {};
    for (const r of (totals && totals.rows) || []) {
      const name = dim(r, Math.max(0, (totals.dimensionHeaders || []).findIndex(h => h.name === 'dateRange')));
      range[name] = { users: num(r, 0), newUsers: num(r, 1), sessions: num(r, 2), views: num(r, 3) };
    }
    const zero = { users: 0, newUsers: 0, sessions: 0, views: 0 };

    // Every day of the last 14, with 0 where GA has no row.
    const perDay = new Map(((daily && daily.rows) || []).map(r => [dim(r), { users: num(r, 0), views: num(r, 1) }]));
    const zone = (daily && daily.metadata && daily.metadata.timeZone) || (totals && totals.metadata && totals.metadata.timeZone) || 'UTC';
    const days = [];
    const todayThere = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const t0 = Date.parse(todayThere + 'T00:00:00Z');
    for (let i = 13; i >= 0; i--) {
      const d = new Date(t0 - i * 86400e3).toISOString().slice(0, 10);
      const v = perDay.get(d.replace(/-/g, '')) || { users: 0, views: 0 };
      days.push({ date: d, users: v.users, views: v.views });
    }
    const list = rep => ((rep && rep.rows) || []).map(r => ({ name: dim(r) || '(not set)', users: num(r) }));

    // Users per minute for the last 30 minutes (0 = this minute), oldest first.
    const perMinute = new Map(((nowPages && nowPages.rows) || []).map(r => [Number(dim(r)), num(r)]));
    const minutes = [];
    for (let m = 29; m >= 0; m--) minutes.push({ minutesAgo: m, users: perMinute.get(m) || 0 });

    const data = {
      at: new Date().toISOString(),
      property,
      timeZone: zone,
      now: num(now && now.rows && now.rows[0]),
      minutes,
      today: range.today || zero,
      week: range.week || zero,
      month: range.month || zero,
      days,
      hosts: list(hosts),
      countries: list(countries),
      devices: list(devices)
    };
    kept = { at: Date.now(), key: property, data };
    return data;
  } catch (e) {
    return { error: String(e && e.message || e) };
  }
}

async function google(auth, url, body) {
  const res = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + auth, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => null);
  if (res.ok && out) return out;
  const why = (out && out.error && out.error.message) || 'HTTP ' + res.status;
  if (res.status === 403 && /permission/i.test(why)) throw new Error('Google Analytics said no: ' + why + ' Add the service account (' + (token && token.email) + ') to the property as a Viewer (Admin → Property access management).');
  if (res.status === 403 && /has not been used|disabled|not enabled/i.test(why)) throw new Error('Turn on the “Google Analytics Data API” in the service account’s Google Cloud project, then wait a few minutes. (' + why + ')');
  throw new Error('Google Analytics said: ' + why);
}

// A one-hour access token for the service account (JWT signed with its key), kept until shortly before it ends.
async function accessToken(key) {
  if (token && token.email === key.client_email && Date.now() < token.until) return token.value;
  const now = Math.floor(Date.now() / 1000);
  const b64 = s => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unsigned = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' +
    b64(JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const der = Uint8Array.from(atob(String(key.private_key).replace(/-----[^-]+-----|\s|\\n/g, '')), c => c.charCodeAt(0));
  let signer;
  try { signer = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']); }
  catch (e) { throw new Error('The private key in GA_SERVICE_KEY couldn’t be read. Paste the whole downloaded .json file.'); }
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signer, new TextEncoder().encode(unsigned)));
  const jwt = unsigned + '.' + b64(String.fromCharCode(...sig));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + jwt
  });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out || !out.access_token) {
    throw new Error('Google didn’t accept the service account key (' + ((out && (out.error_description || out.error)) || 'HTTP ' + res.status) + '). Make a new JSON key and paste it again.');
  }
  token = { value: out.access_token, until: Date.now() + (Number(out.expires_in) || 3600) * 1000 - 120e3, email: key.client_email };
  return token.value;
}

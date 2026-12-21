/* Adsterra ad revenue for the insights page (/LumenProxy/insights/ in the Lumen repo), for the owner only:
 * GET /~chat/insights/ads (chat.js checks who's asking, then calls adsterra() here).
 *
 * Reads Adsterra's Publisher API (https://api3.adsterratools.com/publisher; spec at
 * docs.adsterratools.com/public/v3/publishers-api/) with an API token in one Worker secret, added in the dashboard
 * (fancy-unit-4afd → Settings → Variables and Secrets):
 *   ADSTERRA_API_KEY   Adsterra → Settings → API → Generate new token (shown once; it lasts a year)
 * Without it the page shows the setup steps. Adsterra updates its numbers every so often (dbLastUpdateTime), so
 * answers are kept 10 minutes. Calls to Adsterra are subrequests, so they don't count against the Workers daily
 * request limit. Adsterra allows 5 stats requests at once; this makes 3 (and 2 list requests).
 * Dates are UTC days, as Adsterra's stats are.
 */

const BASE = 'https://api3.adsterratools.com/publisher';
const KEEP_MS = 10 * 60 * 1000;

let kept = null;   // { at, key, data }

export async function adsterra(env) {
  const key = String(env.ADSTERRA_API_KEY || '').trim();
  if (!key) return { setup: true };
  if (kept && kept.key === key && Date.now() - kept.at < KEEP_MS) return kept.data;

  const day = ago => new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10);
  const today = day(0), yesterday = day(1), from7 = day(6), from30 = day(29);
  try {
    const [byDate, byDomain, byPlacement, domains, placements] = await Promise.all([
      get(key, '/stats.json?start_date=' + from30 + '&finish_date=' + today + '&group_by=date'),
      get(key, '/stats.json?start_date=' + from7 + '&finish_date=' + today + '&group_by=domain'),
      get(key, '/stats.json?start_date=' + from7 + '&finish_date=' + today + '&group_by=placement'),
      get(key, '/domains.json'),
      get(key, '/placements.json'),
    ]);

    // Every day of the last 30, with zeros for days Adsterra has nothing for.
    const seen = new Map(items(byDate).map(x => [String(x.date), x]));
    const days = [];
    for (let i = 29; i >= 0; i--) {
      const d = day(i), x = seen.get(d) || {};
      days.push({ date: d, revenue: money(x.revenue), impressions: num(x.impression), clicks: num(x.clicks), cpm: money(x.cpm) });
    }
    const sum = list => ({
      revenue: money(list.reduce((n, x) => n + x.revenue, 0)),
      impressions: list.reduce((n, x) => n + x.impressions, 0),
    });

    const domainName = new Map(items(domains).map(d => [String(d.id), String(d.title || d.id)]));
    const byName = (list, name) => {
      const m = new Map();
      for (const x of list) {
        const n = name(x), o = m.get(n) || { name: n, revenue: 0, impressions: 0 };
        o.revenue += Number(x.revenue) || 0; o.impressions += num(x.impression);
        m.set(n, o);
      }
      return [...m.values()].map(o => ({ ...o, revenue: money(o.revenue) })).sort((a, b) => b.revenue - a.revenue || b.impressions - a.impressions);
    };
    // Ad units are named like Popunder_1 and 728x90_1 in Adsterra; one row per kind, all domains together.
    const unitKind = new Map(items(placements).map(p => [String(p.id), kind(p.alias || p.title)]));

    const data = {
      at: Date.now(),
      updated: byDate.dbLastUpdateTime || null,   // Adsterra's own time (its server's clock) of its last update
      today: sum(days.slice(-1)), yesterday: sum(days.filter(d => d.date === yesterday)),
      week: sum(days.filter(d => d.date >= from7)), month: sum(days),
      days,
      domains: byName(items(byDomain), x => domainName.get(String(x.domain)) || 'Website ' + x.domain),
      formats: byName(items(byPlacement), x => unitKind.get(String(x.placement)) || 'Ad unit ' + x.placement),
    };
    kept = { at: Date.now(), key, data };
    return data;
  } catch (e) {
    return { error: e.message || 'Couldn’t read Adsterra.' };
  }
}

async function get(key, path) {
  let r;
  try { r = await fetch(BASE + path, { headers: { 'X-API-Key': key, accept: 'application/json' } }); }
  catch (e) { throw new Error('Couldn’t reach Adsterra.'); }
  if (r.status === 401) throw new Error('Adsterra didn’t accept the ADSTERRA_API_KEY secret. Make a new token (Adsterra → Settings → API) and replace the secret.');
  if (r.status === 403) throw new Error('The Adsterra token has expired or was revoked. Make a new one (Adsterra → Settings → API) and replace ADSTERRA_API_KEY.');
  if (r.status === 429) throw new Error('Adsterra is busy (too many requests at once). Try again in a minute.');
  if (!r.ok) throw new Error('Adsterra answered ' + r.status + '.');
  return r.json();
}

const items = j => (j && Array.isArray(j.items) ? j.items : []);
const num = v => Math.round(Number(v) || 0);
const money = v => Math.round((Number(v) || 0) * 1000) / 1000;   // dollars, to a tenth of a cent

function kind(alias) {
  const a = String(alias || '').replace(/_\d+$/, '');
  if (/^\d+x\d+$/.test(a)) return 'Banner ' + a.replace('x', '×');
  return { Popunder: 'Popunder', SocialBar: 'Social Bar', NativeBanner: 'Native Banner', Smartlink: 'Smartlink' }[a] || a || 'Other';
}

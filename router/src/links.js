/* CloudFront links: Amazon CloudFront distributions (dxxxxxxxxxxxxx.cloudfront.net) set up in front of this router,
 * each one more address for Lumen on a domain that filters rarely block. CloudFront passes every request on unchanged
 * (no caching, all headers except Host), so a link works like any of our own names: Lumen, chat, sync.
 *
 * Add each new distribution's domain name to CLOUDFRONT_LINKS. Only listed ones may use settings sync (sync.js):
 * sync hands out tickets to a browser's saved sign-in, and anyone can make a CloudFront address.
 *
 * Behind CloudFront the router sees CloudFront's address, not the visitor's. The visitor's comes in a header that
 * CloudFront sets (CloudFront-Viewer-Address, or the last X-Forwarded-For entry it added); it is believed only when
 * the request really comes from one of CloudFront's addresses (Amazon's published list, kept for a day).
 */

export const CLOUDFRONT_LINKS = [
  'dff6qg3zspaq1.cloudfront.net',   // lumen-link-1 (AWS account 231261799199, distribution EPEMFHRHPZYED)
  'd2ok1qffa9dq4l.cloudfront.net',  // lumen-link-2 (origin lumen.unitreview.website, distribution E14LU41UYAOKEO)
  'd30uuioi1bfkeo.cloudfront.net',  // lumen-link-3 (origin lumen.graphingnotes.online, distribution E2L77VTYN52DDO)
];

export const isCloudFrontLink = host => CLOUDFRONT_LINKS.includes(String(host || '').toLowerCase());

import { relayVisitor } from './relay.js';

const RANGES_URL = 'https://d7uri8nf7uskq.cloudfront.net/tools/list-cloudfront-ips';
const DAY = 24 * 3600;
let ranges = null; // { until, list: [[net, mask], ...] }

const v4 = ip => {
  const p = String(ip).split('.');
  if (p.length !== 4 || !p.every(x => /^\d{1,3}$/.test(x) && +x < 256)) return null;
  return ((+p[0] << 24) | (+p[1] << 16) | (+p[2] << 8) | +p[3]) >>> 0;
};

async function cloudFrontRanges() {
  if (ranges && Date.now() < ranges.until) return ranges.list;
  let list = ranges ? ranges.list : [];
  try {
    const res = await fetch(RANGES_URL, { cf: { cacheTtl: DAY, cacheEverything: true } });
    if (res.ok) {
      const j = await res.json();
      const cidrs = [].concat(j.CLOUDFRONT_GLOBAL_IP_LIST || [], j.CLOUDFRONT_REGIONAL_EDGE_IP_LIST || []);
      const parsed = [];
      for (const c of cidrs) {
        const [ip, bits] = String(c).split('/');
        const n = v4(ip), b = Number(bits);
        if (n === null || !(b >= 0 && b <= 32)) continue;
        const mask = b === 0 ? 0 : (0xffffffff << (32 - b)) >>> 0;
        parsed.push([(n & mask) >>> 0, mask]);
      }
      if (parsed.length) list = parsed;
    }
  } catch (e) { /* keep the last list */ }
  ranges = { until: Date.now() + (list.length ? DAY * 1000 : 60 * 1000), list };
  return list;
}

export async function fromCloudFront(ip) {
  const n = v4(ip);
  if (n === null) return false;
  return (await cloudFrontRanges()).some(([net, mask]) => ((n & mask) >>> 0) === net);
}

const IP_RE = /^[0-9a-fA-F.:]{2,45}$/;

// The visitor's address when this request came through CloudFront, or '' when it didn't (or it can't be told).
export async function cloudFrontVisitor(headers) {
  if (!headers.get('x-amz-cf-id') && !headers.get('cloudfront-viewer-address')) return '';
  const edge = headers.get('cf-connecting-ip') || '';
  if (!(await fromCloudFront(edge))) return '';
  // "198.51.100.10:46532": the address, then the port after the last colon.
  const viewer = (headers.get('cloudfront-viewer-address') || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (IP_RE.test(viewer)) return viewer;
  // CloudFront adds the visitor's address at the end of X-Forwarded-For (Cloudflare may add CloudFront's after it).
  const xff = (headers.get('x-forwarded-for') || '').split(',').map(s => s.trim()).filter(Boolean);
  if (xff.length && xff[xff.length - 1] === edge) xff.pop();
  const last = xff[xff.length - 1] || '';
  return IP_RE.test(last) ? last : '';
}

// GET /~ip: the address the router counts this visitor as, and where it read it from (to check a link works right).
export async function whoami(request) {
  const h = request.headers;
  const cf = await cloudFrontVisitor(h);
  const relayed = cf ? '' : await relayVisitor(h);
  const from = relayed ? 'relay' : !cf ? 'direct'
    : (h.get('cloudfront-viewer-address') || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '') === cf ? 'cloudfront-viewer-address' : 'x-forwarded-for';
  return new Response(JSON.stringify({ ip: cf || relayed || h.get('cf-connecting-ip') || '', from, cloudfront: !!h.get('x-amz-cf-id') }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });
}

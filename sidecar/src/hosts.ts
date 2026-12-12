// Telling a page's own addresses from other parties'.

/** Second-level names that are sold under, in country domains: "example.co.uk" is one site, not a part of "co.uk". */
const SOLD_UNDER = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'or', 'ne', 'go', 'gob', 'nom', 'ltd', 'plc', 'me', 'sch']);

/** Hosts where each name under them belongs to someone else. */
const SHARED = ['github.io', 'vercel.app', 'netlify.app', 'pages.dev', 'web.app', 'firebaseapp.com', 'herokuapp.com', 'webflow.io', 'framer.app', 'framer.website', 'myshopify.com', 'cloudfront.net', 'amazonaws.com', 'azureedge.net', 'b-cdn.net', 'workers.dev', 'fly.dev', 'onrender.com'];

/**
 * The name a site is registered under: "cdn.shop.example.co.uk" gives
 * "example.co.uk". A rule of thumb, not the full public list of suffixes:
 * enough to tell a site's own hosts from another party's.
 */
export function siteOf(host: string): string {
  const name = host.toLowerCase().replace(/\.$/, '');
  if (/^[\d.]+$/.test(name) || name.includes(':')) return name;
  const labels = name.split('.');
  if (labels.length <= 2) return name;
  for (const shared of SHARED) {
    if (name.endsWith(`.${shared}`)) return labels.slice(-(shared.split('.').length + 1)).join('.');
  }
  const tld = labels[labels.length - 1];
  const second = labels[labels.length - 2];
  return labels.slice(tld.length === 2 && SOLD_UNDER.has(second) ? -3 : -2).join('.');
}

/** The host of an address, or an empty string when it has none (a data: address, say). */
export function hostOf(address: string): string {
  try {
    const url = new URL(address);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.host.toLowerCase() : '';
  } catch {
    return '';
  }
}

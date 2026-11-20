const SKIP_EXTENSIONS = new Set([
  '.pdf', '.jpg', '.jpeg', '.png', '.gif', '.svg',
  '.css', '.js', '.woff', '.woff2',
]);

const SKIP_PROTOCOLS = ['mailto:', 'tel:', 'javascript:'];

export function canonicalizeUrl(raw: string): string {
  const url = new URL(raw);

  // Lowercase host
  url.hostname = url.hostname.toLowerCase();

  // Strip default ports
  if ((url.protocol === 'https:' && url.port === '443') ||
      (url.protocol === 'http:' && url.port === '80')) {
    url.port = '';
  }

  // Strip query parameters
  url.search = '';

  // Strip fragment
  url.hash = '';

  // Normalize trailing slash (keep root /)
  if (url.pathname !== '/' && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.slice(0, -1);
  }

  return url.toString();
}

export function isSameOrigin(url: string, seedUrl: string): boolean {
  try {
    const target = new URL(url);
    const seed = new URL(seedUrl);
    return (
      target.protocol === seed.protocol &&
      target.hostname.toLowerCase() === seed.hostname.toLowerCase() &&
      (target.port || defaultPort(target.protocol)) === (seed.port || defaultPort(seed.protocol))
    );
  } catch {
    return false;
  }
}

/**
 * True when a URL belongs to the crawl. Without subdomains that means the
 * seed's own origin. With them, any host under the seed's host also counts,
 * on the same scheme and port. A leading "www." on the seed is ignored, so
 * starting at www.example.com covers example.com and docs.example.com.
 */
export function isInScope(url: string, seedUrl: string, includeSubdomains: boolean): boolean {
  if (isSameOrigin(url, seedUrl)) return true;
  if (!includeSubdomains) return false;
  try {
    const target = new URL(url);
    const seed = new URL(seedUrl);
    if (target.protocol !== seed.protocol) return false;
    if ((target.port || defaultPort(target.protocol)) !== (seed.port || defaultPort(seed.protocol))) return false;

    const base = seed.hostname.toLowerCase().replace(/^www\./, '');
    const host = target.hostname.toLowerCase();
    return host === base || host.endsWith(`.${base}`);
  } catch {
    return false;
  }
}

function defaultPort(protocol: string): string {
  if (protocol === 'https:') return '443';
  if (protocol === 'http:') return '80';
  return '';
}

export function shouldSkipUrl(href: string): boolean {
  // Fragment-only
  if (href.startsWith('#')) return true;

  // Skip protocols
  const lower = href.toLowerCase();
  for (const proto of SKIP_PROTOCOLS) {
    if (lower.startsWith(proto)) return true;
  }

  // Skip asset extensions
  try {
    const url = new URL(href);
    const ext = url.pathname.substring(url.pathname.lastIndexOf('.')).toLowerCase();
    if (SKIP_EXTENSIONS.has(ext)) return true;
  } catch {
    // If it can't be parsed as a URL, skip it
  }

  return false;
}

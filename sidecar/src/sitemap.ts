// Sitemap discovery: reads the sitemaps a site advertises (robots.txt
// `Sitemap:` lines, falling back to /sitemap.xml) and returns the page URLs
// they list, following sitemap index files.

/** Most sitemap files fetched for one crawl, across all index levels. */
const MAX_SITEMAP_FILES = 20;
/** How many levels of sitemap index to follow below the starting files. */
const MAX_INDEX_DEPTH = 2;

export interface ParsedSitemap {
  /** Page URLs from a <urlset>. */
  pages: string[];
  /** Child sitemap URLs from a <sitemapindex>. */
  sitemaps: string[];
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

function extractLocs(xml: string): string[] {
  const locs: string[] = [];
  // Only unprefixed <loc>: prefixed ones (<image:loc>, <video:loc>) are media
  // attached to a page, not pages. Values may be CDATA-wrapped.
  const pattern = /<loc\s*>([\s\S]*?)<\/loc\s*>/gi;
  for (const match of xml.matchAll(pattern)) {
    const raw = match[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim();
    if (raw) locs.push(decodeXmlEntities(raw));
  }
  return locs;
}

export function parseSitemap(xml: string): ParsedSitemap {
  // Plain-text sitemaps list one URL per line
  if (!/<(?:[\w-]+:)?(?:urlset|sitemapindex)[\s>]/i.test(xml)) {
    const pages = xml
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^https?:\/\//i.test(line));
    return { pages, sitemaps: [] };
  }

  const locs = extractLocs(xml);
  return /<(?:[\w-]+:)?sitemapindex[\s>]/i.test(xml)
    ? { pages: [], sitemaps: locs }
    : { pages: locs, sitemaps: [] };
}

export interface DiscoverOptions {
  /** Origin being crawled, e.g. "https://example.com". */
  origin: string;
  /** Sitemap URLs advertised in robots.txt, if any. */
  robotsSitemaps: string[];
  /** Fetches a sitemap's text, or null when it is missing or unreadable. */
  fetchSitemap: (url: string) => Promise<string | null>;
  /** Stop collecting once this many page URLs have been found. */
  maxUrls: number;
  signal?: AbortSignal;
}

function sameOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

/**
 * Returns the page URLs listed in the site's sitemaps, in document order.
 * Only sitemap files on the crawled origin are fetched, so session cookies are
 * never sent to another host.
 */
export async function discoverSitemapUrls(opts: DiscoverOptions): Promise<string[]> {
  const { origin, fetchSitemap, maxUrls, signal } = opts;
  const starting = opts.robotsSitemaps.length > 0 ? opts.robotsSitemaps : [`${origin}/sitemap.xml`];

  const pending: { url: string; depth: number }[] = starting.map((url) => ({ url, depth: 0 }));
  const fetched = new Set<string>();
  const pages: string[] = [];
  const seenPages = new Set<string>();

  while (pending.length > 0 && fetched.size < MAX_SITEMAP_FILES && pages.length < maxUrls) {
    if (signal?.aborted) break;
    const { url, depth } = pending.shift()!;
    if (fetched.has(url) || !sameOrigin(url, origin)) continue;
    fetched.add(url);

    let text: string | null;
    try {
      text = await fetchSitemap(url);
    } catch {
      text = null;
    }
    if (text === null) continue;

    const parsed = parseSitemap(text);
    for (const page of parsed.pages) {
      if (pages.length >= maxUrls) break;
      if (seenPages.has(page)) continue;
      seenPages.add(page);
      pages.push(page);
    }
    if (depth < MAX_INDEX_DEPTH) {
      for (const child of parsed.sitemaps) pending.push({ url: child, depth: depth + 1 });
    }
  }

  return pages;
}

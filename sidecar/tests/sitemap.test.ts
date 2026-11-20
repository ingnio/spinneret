import { describe, it, expect, vi } from 'vitest';
import { parseSitemap, discoverSitemapUrls } from '../src/sitemap.js';

const urlset = (...urls: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls
    .map((u) => `<url><loc>${u}</loc><lastmod>2026-01-01</lastmod></url>`)
    .join('')}</urlset>`;
const index = (...urls: string[]) =>
  `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls
    .map((u) => `<sitemap><loc>${u}</loc></sitemap>`)
    .join('')}</sitemapindex>`;

describe('parseSitemap', () => {
  it('reads page URLs from a urlset', () => {
    expect(parseSitemap(urlset('https://example.com/a', 'https://example.com/b'))).toEqual({
      pages: ['https://example.com/a', 'https://example.com/b'],
      sitemaps: [],
    });
  });

  it('reads child sitemaps from a sitemap index', () => {
    expect(parseSitemap(index('https://example.com/s1.xml'))).toEqual({
      pages: [],
      sitemaps: ['https://example.com/s1.xml'],
    });
  });

  it('decodes entities, trims whitespace and unwraps CDATA', () => {
    const xml = `<urlset>
      <url><loc>
        https://example.com/search?a=1&amp;b=2
      </loc></url>
      <url><loc><![CDATA[https://example.com/c?x=1&y=2]]></loc></url>
    </urlset>`;
    expect(parseSitemap(xml).pages).toEqual([
      'https://example.com/search?a=1&b=2',
      'https://example.com/c?x=1&y=2',
    ]);
  });

  it('ignores image and video locations attached to a page', () => {
    const xml = `<urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
      <url><loc>https://example.com/a</loc><image:image><image:loc>https://example.com/a.png</image:loc></image:image></url>
    </urlset>`;
    expect(parseSitemap(xml).pages).toEqual(['https://example.com/a']);
  });

  it('reads plain-text sitemaps', () => {
    expect(parseSitemap('https://example.com/a\n\nnot a url\nhttps://example.com/b\n').pages).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ]);
  });

  it('returns nothing for HTML or junk', () => {
    expect(parseSitemap('<html><body>Not found</body></html>')).toEqual({ pages: [], sitemaps: [] });
  });
});

describe('discoverSitemapUrls', () => {
  const origin = 'https://example.com';
  const run = (files: Record<string, string>, robotsSitemaps: string[] = [], maxUrls = 500) => {
    const fetchSitemap = vi.fn().mockImplementation(async (url: string) => files[url] ?? null);
    return discoverSitemapUrls({ origin, robotsSitemaps, fetchSitemap, maxUrls }).then((pages) => ({
      pages,
      fetchSitemap,
    }));
  };

  it('falls back to /sitemap.xml when robots.txt lists none', async () => {
    const { pages, fetchSitemap } = await run({ 'https://example.com/sitemap.xml': urlset('https://example.com/a') });
    expect(fetchSitemap).toHaveBeenCalledWith('https://example.com/sitemap.xml');
    expect(pages).toEqual(['https://example.com/a']);
  });

  it('uses the sitemaps from robots.txt instead of the default', async () => {
    const { pages, fetchSitemap } = await run(
      { 'https://example.com/custom.xml': urlset('https://example.com/a') },
      ['https://example.com/custom.xml'],
    );
    expect(fetchSitemap).toHaveBeenCalledTimes(1);
    expect(pages).toEqual(['https://example.com/a']);
  });

  it('follows sitemap index files and de-duplicates pages', async () => {
    const { pages } = await run({
      'https://example.com/sitemap.xml': index('https://example.com/s1.xml', 'https://example.com/s2.xml'),
      'https://example.com/s1.xml': urlset('https://example.com/a', 'https://example.com/b'),
      'https://example.com/s2.xml': urlset('https://example.com/b', 'https://example.com/c'),
    });
    expect(pages).toEqual(['https://example.com/a', 'https://example.com/b', 'https://example.com/c']);
  });

  it('never fetches sitemap files from another origin', async () => {
    const { pages, fetchSitemap } = await run(
      { 'https://example.com/sitemap.xml': index('https://evil.test/s.xml') },
      ['https://example.com/sitemap.xml', 'https://cdn.other.test/sitemap.xml'],
    );
    expect(fetchSitemap).toHaveBeenCalledTimes(1);
    expect(pages).toEqual([]);
  });

  it('survives self-referencing indexes and missing files', async () => {
    const { pages, fetchSitemap } = await run({
      'https://example.com/sitemap.xml': index('https://example.com/sitemap.xml', 'https://example.com/gone.xml'),
    });
    expect(pages).toEqual([]);
    expect(fetchSitemap).toHaveBeenCalledTimes(2);
  });

  it('stops at the URL limit', async () => {
    const urls = Array.from({ length: 50 }, (_, i) => `https://example.com/p${i}`);
    const { pages } = await run({ 'https://example.com/sitemap.xml': urlset(...urls) }, [], 10);
    expect(pages).toHaveLength(10);
  });

  it('treats a fetch error as a missing sitemap', async () => {
    const fetchSitemap = vi.fn().mockRejectedValue(new Error('boom'));
    await expect(discoverSitemapUrls({ origin, robotsSitemaps: [], fetchSitemap, maxUrls: 10 })).resolves.toEqual([]);
  });
});

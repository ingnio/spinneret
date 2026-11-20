import { describe, it, expect } from 'vitest';
import { parseRobots, isAllowed, ALLOW_ALL } from '../src/robots.js';

const allowed = (robotsTxt: string, path: string) =>
  isAllowed(parseRobots(robotsTxt), `https://example.com${path}`);

describe('parseRobots / isAllowed', () => {
  it('allows everything when there are no rules', () => {
    expect(isAllowed(ALLOW_ALL, 'https://example.com/anything')).toBe(true);
    expect(allowed('', '/anything')).toBe(true);
  });

  it('applies the wildcard group', () => {
    const txt = 'User-agent: *\nDisallow: /private/';
    expect(allowed(txt, '/private/page')).toBe(false);
    expect(allowed(txt, '/public')).toBe(true);
  });

  it('prefers the spinneret group over the wildcard group', () => {
    const txt = [
      'User-agent: *',
      'Disallow: /',
      '',
      'User-agent: Spinneret',
      'Disallow: /admin',
    ].join('\n');
    expect(allowed(txt, '/page')).toBe(true);
    expect(allowed(txt, '/admin/users')).toBe(false);
  });

  it('ignores groups for other crawlers', () => {
    const txt = 'User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /tmp';
    expect(allowed(txt, '/page')).toBe(true);
    expect(allowed(txt, '/tmp/x')).toBe(false);
  });

  it('shares rules between consecutive user-agent lines', () => {
    const txt = 'User-agent: Googlebot\nUser-agent: *\nDisallow: /shared';
    expect(allowed(txt, '/shared')).toBe(false);
  });

  it('merges multiple groups for the same agent', () => {
    const txt = 'User-agent: *\nDisallow: /a\n\nUser-agent: *\nDisallow: /b';
    expect(allowed(txt, '/a')).toBe(false);
    expect(allowed(txt, '/b')).toBe(false);
  });

  it('lets the longest match win, with Allow winning ties', () => {
    const txt = 'User-agent: *\nDisallow: /docs\nAllow: /docs/public';
    expect(allowed(txt, '/docs/private')).toBe(false);
    expect(allowed(txt, '/docs/public/page')).toBe(true);

    const tie = 'User-agent: *\nDisallow: /page\nAllow: /page';
    expect(allowed(tie, '/page')).toBe(true);
  });

  it('supports * wildcards and $ end anchors', () => {
    const txt = 'User-agent: *\nDisallow: /*.pdf$\nDisallow: /search*sort=';
    expect(allowed(txt, '/files/report.pdf')).toBe(false);
    expect(allowed(txt, '/files/report.pdf.html')).toBe(true);
    expect(allowed(txt, '/search?q=x&sort=asc')).toBe(false);
    expect(allowed(txt, '/search?q=x')).toBe(true);
  });

  it('matches against the query string', () => {
    const txt = 'User-agent: *\nDisallow: /*?preview=';
    expect(allowed(txt, '/post?preview=1')).toBe(false);
    expect(allowed(txt, '/post')).toBe(true);
  });

  it('treats an empty Disallow as allow-all', () => {
    expect(allowed('User-agent: *\nDisallow:', '/anything')).toBe(true);
  });

  it('treats regex metacharacters in paths literally', () => {
    const txt = 'User-agent: *\nDisallow: /a.b(c)';
    expect(allowed(txt, '/a.b(c)')).toBe(false);
    expect(allowed(txt, '/aXb(c)')).toBe(true);
  });

  it('ignores comments, unknown fields and is case-insensitive on field names', () => {
    const txt = '# comment\nUSER-AGENT: * # everyone\nSitemap: https://example.com/sitemap.xml\nDISALLOW: /x # hidden';
    expect(allowed(txt, '/x')).toBe(false);
  });

  it('always allows robots.txt itself', () => {
    expect(allowed('User-agent: *\nDisallow: /', '/robots.txt')).toBe(true);
    expect(allowed('User-agent: *\nDisallow: /', '/')).toBe(false);
  });

  it('reads Crawl-delay for the matching group', () => {
    expect(parseRobots('User-agent: *\nCrawl-delay: 2.5\nDisallow:').crawlDelayMs).toBe(2500);
    expect(parseRobots('User-agent: Googlebot\nCrawl-delay: 10').crawlDelayMs).toBeNull();
    expect(parseRobots('User-agent: *\nCrawl-delay: soon').crawlDelayMs).toBeNull();
  });

  it('collects Sitemap lines regardless of group', () => {
    const txt = 'Sitemap: https://example.com/a.xml\nUser-agent: Googlebot\nDisallow: /\nSITEMAP: https://example.com/b.xml';
    expect(parseRobots(txt).sitemaps).toEqual(['https://example.com/a.xml', 'https://example.com/b.xml']);
    expect(parseRobots('User-agent: *\nDisallow:').sitemaps).toEqual([]);
  });
});

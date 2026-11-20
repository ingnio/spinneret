import { describe, it, expect, vi, beforeEach } from 'vitest';
import { crawl, type CrawlDeps } from '../src/crawl.js';
import type { CrawlCommand } from '../src/protocol.js';

// Helper to create a mock page that returns the given links
function mockPage(links: string[], status = 200) {
  const gotoResponse = { status: () => status };
  return {
    goto: vi.fn().mockResolvedValue(gotoResponse),
    $$eval: vi.fn().mockResolvedValue(links),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

// Helper to create mock deps
function makeDeps(
  pagesByUrl: Record<string, ReturnType<typeof mockPage>>,
  redirects?: Record<string, string>,
): CrawlDeps {
  const fallbackPage = mockPage([], 404);
  return {
    newPage: vi.fn().mockImplementation(async () => {
      let lastUrl = '';
      // Return a page that routes goto calls based on the URL
      const page = {
        goto: vi.fn().mockImplementation(async (url: string) => {
          // Simulate redirect: store the final URL
          lastUrl = redirects?.[url] ?? url;
          const mapped = pagesByUrl[url] ?? fallbackPage;
          return mapped.goto();
        }),
        url: () => lastUrl,
        $$eval: vi.fn().mockImplementation(async (_sel: string, _fn: unknown) => {
          const gotoUrl = page.goto.mock.calls.at(-1)?.[0] as string;
          const mapped = pagesByUrl[gotoUrl] ?? fallbackPage;
          return mapped.$$eval();
        }),
        close: vi.fn().mockResolvedValue(undefined),
      };
      return page;
    }),
  };
}

describe('crawl', () => {
  it('discovers the seed page and its direct links', async () => {
    const pages = {
      'https://example.com/': mockPage(['https://example.com/about', 'https://example.com/contact']),
      'https://example.com/about': mockPage([]),
      'https://example.com/contact': mockPage([]),
    };
    const deps = makeDeps(pages);
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    const cmd: CrawlCommand = {
      id: 'req-1',
      type: 'crawl',
      url: 'https://example.com/',
      maxDepth: null,
      maxPages: 500,
      concurrency: 5,
      cookies: [],
    };

    await crawl(cmd, emit, deps);

    const discovered = emitted.filter((m: any) => m.type === 'page-discovered');
    const complete = emitted.find((m: any) => m.type === 'crawl-complete') as any;

    // Seed + 2 children = 3 discovered pages
    expect(discovered).toHaveLength(3);
    expect(complete.total).toBe(3);
    expect(complete.stoppedEarly).toBe(false);
  });

  it('respects maxPages limit', async () => {
    const pages = {
      'https://example.com/': mockPage([
        'https://example.com/a',
        'https://example.com/b',
        'https://example.com/c',
      ]),
      'https://example.com/a': mockPage([]),
      'https://example.com/b': mockPage([]),
      'https://example.com/c': mockPage([]),
    };
    const deps = makeDeps(pages);
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    await crawl({
      id: 'req-1', type: 'crawl', url: 'https://example.com/',
      maxDepth: null, maxPages: 2, concurrency: 1, cookies: [],
    }, emit, deps);

    const complete = emitted.find((m: any) => m.type === 'crawl-complete') as any;
    expect(complete.total).toBe(2);
    expect(complete.stoppedEarly).toBe(true);
  });

  it('respects maxDepth limit', async () => {
    const pages = {
      'https://example.com/': mockPage(['https://example.com/a']),
      'https://example.com/a': mockPage(['https://example.com/b']),
      'https://example.com/b': mockPage(['https://example.com/c']),
      'https://example.com/c': mockPage([]),
    };
    const deps = makeDeps(pages);
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    await crawl({
      id: 'req-1', type: 'crawl', url: 'https://example.com/',
      maxDepth: 1, maxPages: 500, concurrency: 1, cookies: [],
    }, emit, deps);

    const discovered = emitted.filter((m: any) => m.type === 'page-discovered');
    // Depth 0: seed, Depth 1: /a — /b is at depth 2, excluded
    expect(discovered).toHaveLength(2);
  });

  it('skips non-same-origin links', async () => {
    const pages = {
      'https://example.com/': mockPage([
        'https://example.com/about',
        'https://other.com/external',
        'https://blog.example.com/post',
      ]),
      'https://example.com/about': mockPage([]),
    };
    const deps = makeDeps(pages);
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    await crawl({
      id: 'req-1', type: 'crawl', url: 'https://example.com/',
      maxDepth: null, maxPages: 500, concurrency: 1, cookies: [],
    }, emit, deps);

    const discovered = emitted.filter((m: any) => m.type === 'page-discovered');
    const urls = discovered.map((m: any) => m.url);
    expect(urls).not.toContain('https://other.com/external');
    expect(urls).not.toContain('https://blog.example.com/post');
  });

  it('deduplicates URLs after canonicalization', async () => {
    const pages = {
      'https://example.com/': mockPage([
        'https://example.com/about',
        'https://example.com/about/',
        'https://example.com/about#section',
        'https://example.com/about?ref=1',
      ]),
      'https://example.com/about': mockPage([]),
    };
    const deps = makeDeps(pages);
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    await crawl({
      id: 'req-1', type: 'crawl', url: 'https://example.com/',
      maxDepth: null, maxPages: 500, concurrency: 1, cookies: [],
    }, emit, deps);

    const discovered = emitted.filter((m: any) => m.type === 'page-discovered');
    // Seed + /about (only once, despite 4 variations)
    expect(discovered).toHaveLength(2);
  });

  it('skips asset extension URLs', async () => {
    const pages = {
      'https://example.com/': mockPage([
        'https://example.com/about',
        'https://example.com/logo.png',
        'https://example.com/style.css',
        'https://example.com/app.js',
      ]),
      'https://example.com/about': mockPage([]),
    };
    const deps = makeDeps(pages);
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    await crawl({
      id: 'req-1', type: 'crawl', url: 'https://example.com/',
      maxDepth: null, maxPages: 500, concurrency: 1, cookies: [],
    }, emit, deps);

    const discovered = emitted.filter((m: any) => m.type === 'page-discovered');
    const urls = discovered.map((m: any) => m.url);
    expect(urls).not.toContain('https://example.com/logo.png');
    expect(urls).not.toContain('https://example.com/style.css');
    expect(urls).not.toContain('https://example.com/app.js');
  });

  it('emits page-unreachable for failed pages', async () => {
    const pages = {
      'https://example.com/': mockPage(['https://example.com/broken']),
      'https://example.com/broken': mockPage([], 404),
    };
    const deps = makeDeps(pages);
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    await crawl({
      id: 'req-1', type: 'crawl', url: 'https://example.com/',
      maxDepth: null, maxPages: 500, concurrency: 1, cookies: [],
    }, emit, deps);

    const unreachable = emitted.filter((m: any) => m.type === 'page-unreachable');
    expect(unreachable).toHaveLength(1);
    expect((unreachable[0] as any).url).toBe('https://example.com/broken');
  });

  it('includes parentUrl in page-discovered messages', async () => {
    const pages = {
      'https://example.com/': mockPage(['https://example.com/about']),
      'https://example.com/about': mockPage([]),
    };
    const deps = makeDeps(pages);
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    await crawl({
      id: 'req-1', type: 'crawl', url: 'https://example.com/',
      maxDepth: null, maxPages: 500, concurrency: 1, cookies: [],
    }, emit, deps);

    const about = emitted.find((m: any) => m.type === 'page-discovered' && (m as any).url === 'https://example.com/about') as any;
    expect(about.parentUrl).toBe('https://example.com/');
    expect(about.depth).toBe(1);
  });

  it('deduplicates pages that redirect to already-seen URLs', async () => {
    const pages = {
      'https://example.com/': mockPage(['https://example.com/old', 'https://example.com/about']),
      'https://example.com/old': mockPage(['https://example.com/other']),
      'https://example.com/about': mockPage([]),
    };
    // /old redirects to /about (which is already seen)
    const redirects = {
      'https://example.com/old': 'https://example.com/about',
    };
    const deps = makeDeps(pages, redirects);
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    await crawl({
      id: 'req-1', type: 'crawl', url: 'https://example.com/',
      maxDepth: null, maxPages: 500, concurrency: 1, cookies: [],
    }, emit, deps);

    const discovered = emitted.filter((m: any) => m.type === 'page-discovered');
    // Seed + /old + /about = 3 discovered, but /old's links should be skipped
    // because it redirected to /about which is already seen
    const urls = discovered.map((m: any) => m.url);
    expect(urls).not.toContain('https://example.com/other');
  });

  it('supports cancellation', async () => {
    // Create a deep chain so crawl doesn't finish immediately
    const pages: Record<string, ReturnType<typeof mockPage>> = {
      'https://example.com/': mockPage(['https://example.com/a']),
    };
    for (let i = 0; i < 50; i++) {
      const current = `https://example.com/${String.fromCharCode(97 + i)}`;
      const next = `https://example.com/${String.fromCharCode(97 + i + 1)}`;
      pages[current] = mockPage([next]);
    }
    const deps = makeDeps(pages);
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    const abortController = new AbortController();
    // Cancel after a very short time
    setTimeout(() => abortController.abort(), 10);

    await crawl({
      id: 'req-1', type: 'crawl', url: 'https://example.com/',
      maxDepth: null, maxPages: 500, concurrency: 1, cookies: [],
    }, emit, deps, abortController.signal);

    const complete = emitted.find((m: any) => m.type === 'crawl-complete') as any;
    expect(complete).toBeDefined();
    // Should have stopped before visiting all 50+ pages
    expect(complete.total).toBeLessThan(50);
  });

  describe('robots.txt', () => {
    const pages = () => ({
      'https://example.com/': mockPage(['https://example.com/about', 'https://example.com/private/a', 'https://example.com/private/b']),
      'https://example.com/about': mockPage([]),
      'https://example.com/private/a': mockPage([]),
      'https://example.com/private/b': mockPage([]),
    });
    const baseCmd: CrawlCommand = {
      id: 'req-1',
      type: 'crawl',
      url: 'https://example.com/',
      maxDepth: null,
      maxPages: 500,
      concurrency: 5,
      cookies: [],
    };
    const run = async (cmd: CrawlCommand, robotsTxt: string | null | Error) => {
      const fetchRobots = vi.fn().mockImplementation(async () => {
        if (robotsTxt instanceof Error) throw robotsTxt;
        return robotsTxt;
      });
      const deps = { ...makeDeps(pages()), fetchRobots };
      const emitted: any[] = [];
      await crawl(cmd, (json) => emitted.push(JSON.parse(json)), deps);
      return { emitted, fetchRobots, deps };
    };
    const urlsOf = (emitted: any[]) =>
      emitted.filter((m) => m.type === 'page-discovered').map((m) => m.url);

    it('skips disallowed links and reports how many', async () => {
      const { emitted, fetchRobots, deps } = await run(
        { ...baseCmd, respectRobots: true },
        'User-agent: *\nDisallow: /private/',
      );

      expect(fetchRobots).toHaveBeenCalledWith('https://example.com');
      expect(urlsOf(emitted)).toEqual(['https://example.com/', 'https://example.com/about']);
      const complete = emitted.find((m) => m.type === 'crawl-complete');
      expect(complete.total).toBe(2);
      expect(complete.robotsSkipped).toBe(2);
      // Disallowed pages are never requested: seed + /about only
      expect(deps.newPage).toHaveBeenCalledTimes(2);
    });

    it('ignores robots.txt when the setting is off', async () => {
      const { emitted, fetchRobots } = await run(baseCmd, 'User-agent: *\nDisallow: /');

      expect(fetchRobots).not.toHaveBeenCalled();
      expect(urlsOf(emitted)).toHaveLength(4);
      expect(emitted.find((m) => m.type === 'crawl-complete').robotsSkipped).toBe(0);
    });

    it('reports an error and crawls nothing when the start URL is disallowed', async () => {
      const { emitted, deps } = await run(
        { ...baseCmd, respectRobots: true },
        'User-agent: *\nDisallow: /',
      );

      expect(emitted).toHaveLength(1);
      expect(emitted[0].type).toBe('error');
      expect(emitted[0].error).toContain('robots.txt');
      expect(deps.newPage).not.toHaveBeenCalled();
    });

    it('allows everything when robots.txt is missing or unreadable', async () => {
      for (const robotsTxt of [null, new Error('network down')]) {
        const { emitted } = await run({ ...baseCmd, respectRobots: true }, robotsTxt);
        expect(urlsOf(emitted)).toHaveLength(4);
      }
    });
  });

  describe('sitemaps', () => {
    const sitemapXml = (...urls: string[]) =>
      `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>`;
    const pages = () => ({
      'https://example.com/': mockPage(['https://example.com/about']),
      'https://example.com/about': mockPage([]),
      'https://example.com/orphan': mockPage(['https://example.com/orphan/child']),
      'https://example.com/orphan/child': mockPage([]),
      'https://example.com/private/x': mockPage([]),
    });
    const baseCmd: CrawlCommand = {
      id: 'req-1',
      type: 'crawl',
      url: 'https://example.com/',
      maxDepth: null,
      maxPages: 500,
      concurrency: 5,
      cookies: [],
      useSitemap: true,
    };
    const run = async (cmd: CrawlCommand, files: Record<string, string>, robotsTxt: string | null = null) => {
      const fetchSitemap = vi.fn().mockImplementation(async (url: string) => files[url] ?? null);
      const fetchRobots = vi.fn().mockResolvedValue(robotsTxt);
      const emitted: any[] = [];
      await crawl(cmd, (json) => emitted.push(JSON.parse(json)), { ...makeDeps(pages()), fetchRobots, fetchSitemap });
      return { emitted, fetchSitemap, fetchRobots };
    };
    const discovered = (emitted: any[]) => emitted.filter((m) => m.type === 'page-discovered');

    it('finds unlinked pages through the sitemap and crawls their links', async () => {
      const { emitted } = await run(baseCmd, {
        'https://example.com/sitemap.xml': sitemapXml(
          'https://example.com/about',
          'https://example.com/orphan',
          'https://other.test/elsewhere',
          'https://example.com/file.pdf',
        ),
      });

      const urls = discovered(emitted).map((m) => m.url);
      expect(urls).toEqual(expect.arrayContaining([
        'https://example.com/',
        'https://example.com/about',
        'https://example.com/orphan',
        'https://example.com/orphan/child',
      ]));
      expect(urls).toHaveLength(4);

      const orphan = discovered(emitted).find((m) => m.url === 'https://example.com/orphan');
      expect(orphan).toMatchObject({ depth: 1, parentUrl: 'https://example.com/' });
      const child = discovered(emitted).find((m) => m.url === 'https://example.com/orphan/child');
      expect(child).toMatchObject({ depth: 2, parentUrl: 'https://example.com/orphan' });

      const complete = emitted.find((m) => m.type === 'crawl-complete');
      expect(complete.total).toBe(4);
      expect(complete.sitemapPages).toBe(2);
    });

    it('uses the sitemap named in robots.txt even when robots rules are not applied', async () => {
      const { emitted, fetchSitemap } = await run(
        baseCmd,
        { 'https://example.com/map.xml': sitemapXml('https://example.com/orphan', 'https://example.com/private/x') },
        'User-agent: *\nDisallow: /private/\nSitemap: https://example.com/map.xml',
      );

      expect(fetchSitemap).toHaveBeenCalledWith('https://example.com/map.xml');
      expect(fetchSitemap).not.toHaveBeenCalledWith('https://example.com/sitemap.xml');
      // respectRobots is off, so the disallowed sitemap entry is still crawled
      expect(discovered(emitted).map((m) => m.url)).toContain('https://example.com/private/x');
    });

    it('drops sitemap entries robots.txt disallows when rules are respected', async () => {
      const { emitted } = await run(
        { ...baseCmd, respectRobots: true },
        { 'https://example.com/sitemap.xml': sitemapXml('https://example.com/orphan', 'https://example.com/private/x') },
        'User-agent: *\nDisallow: /private/',
      );

      expect(discovered(emitted).map((m) => m.url)).not.toContain('https://example.com/private/x');
      expect(emitted.find((m) => m.type === 'crawl-complete').robotsSkipped).toBe(1);
    });

    it('respects the page limit and the setting being off', async () => {
      const files = {
        'https://example.com/sitemap.xml': sitemapXml(
          ...Array.from({ length: 20 }, (_, i) => `https://example.com/p${i}`),
        ),
      };
      const limited = await run({ ...baseCmd, maxPages: 5 }, files);
      expect(discovered(limited.emitted)).toHaveLength(5);
      expect(limited.emitted.find((m) => m.type === 'crawl-complete').stoppedEarly).toBe(true);

      const off = await run({ ...baseCmd, useSitemap: false }, files);
      expect(off.fetchSitemap).not.toHaveBeenCalled();
      expect(off.fetchRobots).not.toHaveBeenCalled();
      expect(discovered(off.emitted)).toHaveLength(2);
      expect(off.emitted.find((m) => m.type === 'crawl-complete').sitemapPages).toBe(0);
    });
  });

  describe('include / exclude patterns', () => {
    const pages = () => ({
      'https://example.com/': mockPage([
        'https://example.com/docs/intro',
        'https://example.com/blog/post',
        'https://example.com/pricing',
      ]),
      'https://example.com/docs/intro': mockPage(['https://example.com/docs/archive/old', 'https://example.com/docs/api']),
      'https://example.com/docs/api': mockPage([]),
      'https://example.com/docs/archive/old': mockPage([]),
      'https://example.com/blog/post': mockPage(['https://example.com/docs/hidden']),
      'https://example.com/pricing': mockPage([]),
      'https://example.com/docs/hidden': mockPage([]),
    });
    const baseCmd: CrawlCommand = {
      id: 'req-1',
      type: 'crawl',
      url: 'https://example.com/',
      maxDepth: null,
      maxPages: 500,
      concurrency: 5,
      cookies: [],
    };
    const run = async (cmd: CrawlCommand, extraDeps: Partial<CrawlDeps> = {}) => {
      const deps = { ...makeDeps(pages()), ...extraDeps };
      const emitted: any[] = [];
      await crawl(cmd, (json) => emitted.push(JSON.parse(json)), deps);
      return {
        urls: emitted.filter((m) => m.type === 'page-discovered').map((m) => m.url).sort(),
        complete: emitted.find((m) => m.type === 'crawl-complete'),
        deps,
      };
    };

    it('keeps only included pages, but always crawls the start URL', async () => {
      const { urls, complete, deps } = await run({ ...baseCmd, includePatterns: ['/docs/'] });

      expect(urls).toEqual([
        'https://example.com/',
        'https://example.com/docs/api',
        'https://example.com/docs/archive/old',
        'https://example.com/docs/intro',
      ]);
      // /blog/post and /pricing were filtered out and never requested
      expect(complete.patternSkipped).toBe(2);
      expect(deps.newPage).toHaveBeenCalledTimes(4);
    });

    it('leaves out excluded pages and does not follow them', async () => {
      const { urls, complete } = await run({ ...baseCmd, excludePatterns: ['/blog/', 'archive'] });

      expect(urls).toEqual([
        'https://example.com/',
        'https://example.com/docs/api',
        'https://example.com/docs/intro',
        'https://example.com/pricing',
      ]);
      // /docs/hidden is only linked from the excluded blog post
      expect(urls).not.toContain('https://example.com/docs/hidden');
      expect(complete.patternSkipped).toBe(2);
    });

    it('combines include and exclude, with exclude winning', async () => {
      const { urls } = await run({ ...baseCmd, includePatterns: ['/docs/'], excludePatterns: ['/docs/archive/'] });
      expect(urls).toEqual([
        'https://example.com/',
        'https://example.com/docs/api',
        'https://example.com/docs/intro',
      ]);
    });

    it('filters pages that come from the sitemap', async () => {
      const fetchSitemap = vi.fn().mockResolvedValue(
        '<urlset><url><loc>https://example.com/docs/hidden</loc></url><url><loc>https://example.com/blog/post</loc></url></urlset>',
      );
      const { urls, complete } = await run(
        { ...baseCmd, useSitemap: true, includePatterns: ['/docs/'] },
        { fetchSitemap, fetchRobots: vi.fn().mockResolvedValue(null) },
      );
      expect(urls).toContain('https://example.com/docs/hidden');
      expect(urls).not.toContain('https://example.com/blog/post');
      expect(complete.sitemapPages).toBe(1);
    });

    it('reports zero filtered links when no patterns are set', async () => {
      const { urls, complete } = await run({ ...baseCmd, includePatterns: [], excludePatterns: [] });
      expect(urls).toHaveLength(7);
      expect(complete.patternSkipped).toBe(0);
    });
  });

  describe('subdomains', () => {
    const pages = () => ({
      'https://example.com/': mockPage([
        'https://blog.example.com/',
        'https://docs.example.com/guide',
        'https://other.test/',
      ]),
      'https://blog.example.com/': mockPage(['https://blog.example.com/post', 'https://blog.example.com/drafts/x']),
      'https://blog.example.com/post': mockPage([]),
      'https://blog.example.com/drafts/x': mockPage([]),
      'https://docs.example.com/guide': mockPage([]),
    });
    const baseCmd: CrawlCommand = {
      id: 'req-1',
      type: 'crawl',
      url: 'https://example.com/',
      maxDepth: null,
      maxPages: 500,
      concurrency: 5,
      cookies: [],
    };
    const run = async (cmd: CrawlCommand, robotsByOrigin: Record<string, string> = {}) => {
      const fetchRobots = vi.fn().mockImplementation(async (origin: string) => robotsByOrigin[origin] ?? null);
      const emitted: any[] = [];
      await crawl(cmd, (json) => emitted.push(JSON.parse(json)), { ...makeDeps(pages()), fetchRobots });
      return {
        urls: emitted.filter((m) => m.type === 'page-discovered').map((m) => m.url).sort(),
        complete: emitted.find((m) => m.type === 'crawl-complete'),
        fetchRobots,
      };
    };

    it('stays on the start host by default', async () => {
      const { urls } = await run(baseCmd);
      expect(urls).toEqual(['https://example.com/']);
    });

    it('follows links onto subdomains when enabled, but not other sites', async () => {
      const { urls } = await run({ ...baseCmd, includeSubdomains: true });
      expect(urls).toEqual([
        'https://blog.example.com/',
        'https://blog.example.com/drafts/x',
        'https://blog.example.com/post',
        'https://docs.example.com/guide',
        'https://example.com/',
      ]);
    });

    it('applies each subdomain\'s own robots.txt, fetched once per host', async () => {
      const { urls, complete, fetchRobots } = await run(
        { ...baseCmd, includeSubdomains: true, respectRobots: true },
        {
          'https://example.com': 'User-agent: *\nDisallow:',
          'https://blog.example.com': 'User-agent: *\nDisallow: /drafts/',
          'https://docs.example.com': 'User-agent: *\nDisallow: /',
        },
      );

      expect(urls).toEqual([
        'https://blog.example.com/',
        'https://blog.example.com/post',
        'https://example.com/',
      ]);
      expect(complete.robotsSkipped).toBe(2);
      const origins = fetchRobots.mock.calls.map((call) => call[0]).sort();
      expect(origins).toEqual(['https://blog.example.com', 'https://docs.example.com', 'https://example.com']);
    });
  });
});

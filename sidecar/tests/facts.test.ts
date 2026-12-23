import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { clip, watchPage } from '../src/facts.js';
import { SPINNERET_VERSION, mergeManifest, parseManifest } from '../src/manifest.js';
import { takeScreenshots, type ScreenshotDeps } from '../src/screenshot.js';
import { renderRunReport } from '../src/run-report.js';
import { registerExtras, type PageExtras } from '../src/extras.js';

/** A stand-in for a browser page that lets a test fire its events. */
function fakePage() {
  const handlers = new Map<string, ((arg: any) => void)[]>();
  return {
    on: (event: string, handler: (arg: any) => void) => {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    fire: (event: string, arg: unknown) => (handlers.get(event) ?? []).forEach((h) => h(arg)),
  };
}

describe('clip', () => {
  it('flattens whitespace and shortens long text', () => {
    expect(clip('  a\n\n  b\tc ')).toBe('a b c');
    const long = clip('x'.repeat(500));
    expect(long).toHaveLength(300);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('watchPage', () => {
  const pageUrl = 'https://example.com/page';

  it('reports nothing for a clean page', () => {
    const page = fakePage();
    const read = watchPage(page, pageUrl);
    page.fire('console', { type: () => 'log', text: () => 'hello' });
    page.fire('response', { status: () => 200, url: () => 'https://example.com/app.js' });
    expect(read()).toEqual({});
  });

  it('collects console errors and uncaught exceptions', () => {
    const page = fakePage();
    const read = watchPage(page, pageUrl);
    page.fire('console', { type: () => 'error', text: () => 'Failed to load widget' });
    page.fire('console', { type: () => 'warning', text: () => 'deprecated' });
    page.fire('pageerror', new Error('x is not defined'));

    expect(read().consoleErrors).toEqual({ count: 2, messages: ['Failed to load widget', 'x is not defined'] });
  });

  it('collects failed and error-status sub-resources, but not the page itself or aborted requests', () => {
    const page = fakePage();
    const read = watchPage(page, pageUrl);
    page.fire('requestfailed', { url: () => 'https://cdn.test/a.js', failure: () => ({ errorText: 'net::ERR_NAME_NOT_RESOLVED' }) });
    page.fire('requestfailed', { url: () => 'https://cdn.test/b.js', failure: () => ({ errorText: 'net::ERR_ABORTED' }) });
    page.fire('response', { status: () => 404, url: () => 'https://example.com/missing.png' });
    page.fire('response', { status: () => 500, url: () => pageUrl });

    expect(read().failedRequests).toEqual({
      count: 2,
      items: [
        { url: 'https://cdn.test/a.js', reason: 'net::ERR_NAME_NOT_RESOLVED' },
        { url: 'https://example.com/missing.png', reason: 'HTTP 404' },
      ],
    });
  });

  it('lists at most ten of each but keeps the true count', () => {
    const page = fakePage();
    const read = watchPage(page, pageUrl);
    for (let i = 0; i < 25; i++) page.fire('console', { type: () => 'error', text: () => `error ${i}` });

    const { consoleErrors } = read();
    expect(consoleErrors?.count).toBe(25);
    expect(consoleErrors?.messages).toHaveLength(10);
  });

  it('copes with a page that cannot report events', () => {
    expect(watchPage({}, pageUrl)()).toEqual({});
  });
});

describe('manifest metadata', () => {
  it('stamps the tool version, which matches package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(SPINNERET_VERSION).toBe(pkg.version);
    expect(mergeManifest(null, [], 'now').generator).toEqual({ name: 'spinneret', version: pkg.version });
  });

  it('keeps capture settings and page facts through a save and reload', () => {
    const capture = {
      viewports: [1280],
      chunkHeight: null,
      screenshotDelay: 2,
      scrollBeforeCapture: true,
      hideCookieBanners: true,
      hideSelectors: ['#chat'],
      scrollVideo: false,
      scrollVideoSpeed: 'normal',
      headless: true,
    };
    const entry = {
      url: 'https://example.com/',
      viewport: 1280,
      files: ['index.png'],
      capturedAt: '2026-11-20T10:00:00.000Z',
      image: { width: 1280, height: 2400, bytes: 51234 },
      page: { status: 200, title: 'Home', h1: 'Welcome', loadMs: 412 },
    };
    const reloaded = parseManifest(JSON.stringify(mergeManifest(null, [entry], 'now', [], capture)));

    expect(reloaded?.capture).toEqual(capture);
    expect(reloaded?.entries[0]).toEqual(entry);
    // A later capture without settings of its own keeps the earlier ones
    expect(mergeManifest(reloaded, [], 'later').capture).toEqual(capture);
  });
});

describe('page facts in a capture', () => {
  // A minimal valid PNG header for a 1280x2400 image
  const png = Buffer.alloc(24);
  png.writeUInt32BE(0x89504e47, 0);
  png.writeUInt32BE(0x0d0a1a0a, 4);
  png.write('IHDR', 12, 'latin1');
  png.writeUInt32BE(1280, 16);
  png.writeUInt32BE(2400, 20);

  const run = async (opts: { finalUrl?: string; domFails?: boolean; extras?: PageExtras } = {}) => {
    let written = '';
    const deps: ScreenshotDeps = {
      newPage: vi.fn().mockImplementation(async () => {
        const page = fakePage();
        return {
          ...page,
          setViewportSize: vi.fn().mockResolvedValue(undefined),
          goto: vi.fn().mockImplementation(async () => {
            page.fire('console', { type: () => 'error', text: () => 'boom' });
            page.fire('response', { status: () => 404, url: () => 'https://example.com/logo.png' });
            return { status: () => 200 };
          }),
          url: () => opts.finalUrl ?? 'https://example.com/old',
          evaluate: vi.fn().mockImplementation(async (fn: { name: string }) => {
            if (fn.name !== 'collectDomFacts') return undefined;
            if (opts.domFails) throw new Error('context destroyed');
            return { title: 'Old page', h1: 'Hello', wordCount: 120, links: { internal: 4, external: 1 } };
          }),
          screenshot: vi.fn().mockResolvedValue(png),
          close: vi.fn().mockResolvedValue(undefined),
        };
      }),
      writeFile: vi.fn().mockResolvedValue(undefined),
      ensureDir: vi.fn().mockResolvedValue(undefined),
      existingFiles: new Set<string>(),
      ...(opts.extras ? { extras: opts.extras } : {}),
      manifest: {
        read: vi.fn().mockResolvedValue(null),
        write: vi.fn().mockImplementation(async (_path: string, text: string) => {
          written = text;
        }),
      },
    };
    const emitted: any[] = [];
    await takeScreenshots(
      {
        id: 'req-f',
        type: 'screenshot',
        urls: ['https://example.com/old'],
        outputDir: '/tmp/output',
        cookies: [{ name: 'session', value: 'secret-token', domain: 'example.com' }],
        screenshotDelay: 0,
        scrollBeforeCapture: true,
        hideCookieBanners: true,
        hideSelectors: [' #chat '],
      },
      (json) => emitted.push(JSON.parse(json)),
      deps,
    );
    return { manifest: JSON.parse(written), raw: written, emitted };
  };

  it('records what the page said, how it loaded and what went wrong', async () => {
    const { manifest } = await run({ finalUrl: 'https://example.com/new' });
    const entry = manifest.entries[0];

    expect(entry.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(entry.image).toEqual({ width: 1280, height: 2400, bytes: 24 });
    expect(entry.page).toMatchObject({
      finalUrl: 'https://example.com/new',
      status: 200,
      title: 'Old page',
      h1: 'Hello',
      wordCount: 120,
      links: { internal: 4, external: 1 },
      consoleErrors: { count: 1, messages: ['boom'] },
      failedRequests: { count: 1, items: [{ url: 'https://example.com/logo.png', reason: 'HTTP 404' }] },
    });
    expect(entry.page.loadMs).toBeGreaterThanOrEqual(0);
  });

  it('says which page it is opening before reporting how it went', async () => {
    const { emitted } = await run();
    const types = emitted.map((m) => m.type);

    expect(emitted.find((m) => m.type === 'screenshot-started')).toMatchObject({ id: 'req-f', url: 'https://example.com/old' });
    expect(types.indexOf('screenshot-started')).toBeLessThan(types.indexOf('screenshot-progress'));
  });

  it('leaves finalUrl out when there was no redirect', async () => {
    const { manifest } = await run();
    expect(manifest.entries[0].page.finalUrl).toBeUndefined();
  });

  it('records the capture settings but never cookies', async () => {
    const { manifest, raw } = await run();

    expect(manifest.generator.name).toBe('spinneret');
    expect(manifest.capture).toEqual({
      viewports: [1280],
      chunkHeight: null,
      screenshotDelay: 0,
      scrollBeforeCapture: true,
      byScreen: false,
      hideCookieBanners: true,
      passGates: false,
      hideSelectors: ['#chat'],
      scrollVideo: false,
      scrollVideoSpeed: 'normal',
      headless: true,
    });
    expect(raw).not.toContain('secret-token');
    expect(raw).not.toContain('session');
  });

  it('records only its own fields about a page when there is no add-on', async () => {
    const { manifest } = await run();
    expect(Object.keys(manifest.entries[0]).sort()).toEqual(['capturedAt', 'files', 'image', 'page', 'url', 'viewport']);
  });

  it('adds what an add-on records, but never over a field of its own', async () => {
    const watched: string[] = [];
    const extras: PageExtras = {
      watch: (page) => {
        watched.push(typeof page.on);
        return async (pageUrl) => ({ sections: [{ tag: 'section' }], nothing: undefined, url: 'https://elsewhere.example/', seenAt: pageUrl });
      },
    };
    const { manifest } = await run({ extras });

    // The add-on was handed the page before it went anywhere
    expect(watched).toEqual(['function']);
    expect(manifest.entries[0].sections).toEqual([{ tag: 'section' }]);
    expect(manifest.entries[0].seenAt).toBe('https://example.com/old');
    expect(manifest.entries[0]).not.toHaveProperty('nothing');
    expect(manifest.entries[0].url).toBe('https://example.com/old');
    expect(manifest.entries[0].page.title).toBe('Old page');
  });

  it('uses the registered add-on when none is handed over', async () => {
    registerExtras({ watch: () => async () => ({ tech: [{ name: 'Astro' }] }) });
    try {
      const { manifest } = await run();
      expect(manifest.entries[0].tech).toEqual([{ name: 'Astro' }]);
    } finally {
      registerExtras(null);
    }
  });

  it('still captures the page when an add-on fails', async () => {
    const { manifest, emitted } = await run({ extras: { watch: () => async () => { throw new Error('add-on broke'); } } });
    expect(emitted.find((m) => m.type === 'screenshot-progress').status).toBe('done');
    expect(manifest.entries[0].page.title).toBe('Old page');
  });

  it('still captures the page when its facts cannot be read', async () => {
    const { manifest, emitted } = await run({ domFails: true });
    expect(emitted.find((m) => m.type === 'screenshot-progress').status).toBe('done');
    expect(manifest.entries[0].page.title).toBeUndefined();
    expect(manifest.entries[0].page.status).toBe(200);
  });
});

describe('report use of page facts', () => {
  it('shows the page title and flags pages that loaded with problems', () => {
    const html = renderRunReport({
      version: 1,
      capturedAt: '2026-11-20T10:00:00.000Z',
      entries: [
        {
          url: 'https://example.com/',
          viewport: 1280,
          files: ['index.png'],
          page: { title: 'Home <Example>', consoleErrors: { count: 2, messages: [] }, failedRequests: { count: 1, items: [] } },
        },
        { url: 'https://example.com/about', viewport: 1280, files: ['about.png'], page: { title: 'About' } },
      ],
    });

    expect(html).toContain('<p class="page-title">Home &lt;Example&gt;</p>');
    expect(html).toContain('<li class="warn">2 console errors</li><li class="warn">1 failed request</li>');
    expect(html.match(/<article class="card"[^>]* data-issues>/g)).toHaveLength(1);
  });
});

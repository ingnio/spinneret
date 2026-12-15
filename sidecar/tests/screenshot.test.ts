import { describe, it, expect, vi } from 'vitest';
import { takeScreenshots, type ScreenshotDeps } from '../src/screenshot.js';
import type { ScreenshotCommand } from '../src/protocol.js';

function makeDeps(opts?: {
  failUrls?: Set<string>;
  imageSize?: { width: number; height: number };
}): ScreenshotDeps {
  const failUrls = opts?.failUrls ?? new Set();
  return {
    newPage: vi.fn().mockImplementation(async () => ({
      setViewportSize: vi.fn().mockResolvedValue(undefined),
      goto: vi.fn().mockImplementation(async (url: string) => {
        if (failUrls.has(url)) throw new Error('Navigation timeout');
        return { status: () => 200 };
      }),
      screenshot: vi.fn().mockResolvedValue(Buffer.from('fake-png')),
      close: vi.fn().mockResolvedValue(undefined),
    })),
    writeFile: vi.fn().mockResolvedValue(undefined),
    ensureDir: vi.fn().mockResolvedValue(undefined),
    existingFiles: new Set<string>(),
    ...(opts?.imageSize ? {
      getImageSize: vi.fn().mockResolvedValue(opts.imageSize),
      cropImage: vi.fn().mockResolvedValue(Buffer.from('cropped')),
    } : {}),
  };
}

describe('takeScreenshots', () => {
  it('screenshots a single URL and emits done', async () => {
    const deps = makeDeps();
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    const cmd: ScreenshotCommand = {
      id: 'req-2',
      type: 'screenshot',
      urls: ['https://example.com/about'],
      outputDir: '/tmp/output',
      cookies: [],
    };

    await takeScreenshots(cmd, emit, deps);

    const progress = emitted.filter((m: any) => m.type === 'screenshot-progress');
    expect(progress).toHaveLength(1);
    expect((progress[0] as any).status).toBe('done');
    expect((progress[0] as any).file).toBe('about.png');

    const complete = emitted.find((m: any) => m.type === 'screenshot-complete');
    expect(complete).toBeDefined();
  });

  it('emits failed status when navigation fails', async () => {
    const deps = makeDeps({ failUrls: new Set(['https://example.com/broken']) });
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    const cmd: ScreenshotCommand = {
      id: 'req-2',
      type: 'screenshot',
      urls: ['https://example.com/broken'],
      outputDir: '/tmp/output',
      cookies: [],
    };

    await takeScreenshots(cmd, emit, deps);

    const progress = emitted.filter((m: any) => m.type === 'screenshot-progress');
    expect(progress).toHaveLength(1);
    expect((progress[0] as any).status).toBe('failed');
    expect((progress[0] as any).error).toContain('Navigation timeout');
  });

  it('continues after a failed page', async () => {
    const deps = makeDeps({ failUrls: new Set(['https://example.com/broken']) });
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    const cmd: ScreenshotCommand = {
      id: 'req-2',
      type: 'screenshot',
      urls: [
        'https://example.com/about',
        'https://example.com/broken',
        'https://example.com/contact',
      ],
      outputDir: '/tmp/output',
      cookies: [],
    };

    await takeScreenshots(cmd, emit, deps);

    const progress = emitted.filter((m: any) => m.type === 'screenshot-progress');
    expect(progress).toHaveLength(3);

    const done = progress.filter((m: any) => m.status === 'done');
    const failed = progress.filter((m: any) => m.status === 'failed');
    expect(done).toHaveLength(2);
    expect(failed).toHaveLength(1);
  });

  it('saves PNGs to outputDir with correct filenames', async () => {
    const deps = makeDeps();
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    const cmd: ScreenshotCommand = {
      id: 'req-2',
      type: 'screenshot',
      urls: ['https://example.com/', 'https://example.com/about/team'],
      outputDir: '/tmp/output',
      cookies: [],
    };

    await takeScreenshots(cmd, emit, deps);

    expect(deps.writeFile).toHaveBeenCalledTimes(2);
    const paths = (deps.writeFile as any).mock.calls.map((c: any[]) => c[0]);
    expect(paths).toContain('/tmp/output/index.png');
    expect(paths).toContain('/tmp/output/about-team.png');
  });

  it('deduplicates filenames when URLs produce the same name', async () => {
    const deps = makeDeps();
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    const cmd: ScreenshotCommand = {
      id: 'req-2',
      type: 'screenshot',
      urls: ['https://example.com/about', 'https://example.com/about'],
      outputDir: '/tmp/output',
      cookies: [],
    };

    await takeScreenshots(cmd, emit, deps);

    const progress = emitted.filter((m: any) => m.type === 'screenshot-progress' && m.status === 'done');
    const files = progress.map((m: any) => m.file);
    expect(files[0]).toBe('about.png');
    expect(files[1]).toBe('about-2.png');
  });

  it('sets viewport to 1280x800', async () => {
    let capturedViewport: { width: number; height: number } | null = null;
    const deps: ScreenshotDeps = {
      newPage: vi.fn().mockImplementation(async () => ({
        setViewportSize: vi.fn().mockImplementation(async (size: { width: number; height: number }) => {
          capturedViewport = size;
        }),
        goto: vi.fn().mockResolvedValue({ status: () => 200 }),
        screenshot: vi.fn().mockResolvedValue(Buffer.from('fake-png')),
        close: vi.fn().mockResolvedValue(undefined),
      })),
      writeFile: vi.fn().mockResolvedValue(undefined),
      ensureDir: vi.fn().mockResolvedValue(undefined),
      existingFiles: new Set(),
    };
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    await takeScreenshots({
      id: 'req-2', type: 'screenshot',
      urls: ['https://example.com/about'],
      outputDir: '/tmp/output', cookies: [],
    }, emit, deps);

    expect(capturedViewport).toEqual({ width: 1280, height: 800 });
  });

  it('splits screenshot into chunks when chunkHeight is set', async () => {
    const deps = makeDeps({ imageSize: { width: 1280, height: 3000 } });
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    const cmd: ScreenshotCommand = {
      id: 'req-3',
      type: 'screenshot',
      urls: ['https://example.com/long-page'],
      outputDir: '/tmp/output',
      cookies: [],
      chunkHeight: 1000,
    };

    await takeScreenshots(cmd, emit, deps);

    // cropImage called 3 times with correct regions
    expect(deps.cropImage).toHaveBeenCalledTimes(3);
    const calls = (deps.cropImage as any).mock.calls;
    expect(calls[0][1]).toEqual({ left: 0, top: 0, width: 1280, height: 1000 });
    expect(calls[1][1]).toEqual({ left: 0, top: 1000, width: 1280, height: 1000 });
    expect(calls[2][1]).toEqual({ left: 0, top: 2000, width: 1280, height: 1000 });

    expect(deps.writeFile).toHaveBeenCalledTimes(3);
    const paths = (deps.writeFile as any).mock.calls.map((c: any[]) => c[0]);
    expect(paths[0]).toBe('/tmp/output/long-page-chunk-1.png');
    expect(paths[1]).toBe('/tmp/output/long-page-chunk-2.png');
    expect(paths[2]).toBe('/tmp/output/long-page-chunk-3.png');

    const progress = emitted.filter((m: any) => m.type === 'screenshot-progress');
    expect(progress).toHaveLength(1);
    expect((progress[0] as any).status).toBe('done');
    expect((progress[0] as any).file).toContain(', ');
  });

  it('does not chunk when page fits within chunkHeight', async () => {
    const deps = makeDeps({ imageSize: { width: 1280, height: 800 } });
    const emitted: unknown[] = [];
    const emit = (json: string) => emitted.push(JSON.parse(json));

    const cmd: ScreenshotCommand = {
      id: 'req-4',
      type: 'screenshot',
      urls: ['https://example.com/short'],
      outputDir: '/tmp/output',
      cookies: [],
      chunkHeight: 1000,
    };

    await takeScreenshots(cmd, emit, deps);

    expect(deps.writeFile).toHaveBeenCalledTimes(1);
    const progress = emitted.filter((m: any) => m.type === 'screenshot-progress');
    expect(progress).toHaveLength(1);
    expect((progress[0] as any).file).toBe('short.png');
  });

  describe('hiding elements', () => {
    const baseCmd: ScreenshotCommand = {
      id: 'req-9',
      type: 'screenshot',
      urls: ['https://example.com/about'],
      outputDir: '/tmp/output',
      cookies: [],
    };
    const runWithPage = async (cmd: ScreenshotCommand, evaluate = vi.fn().mockResolvedValue(1)) => {
      const calls: string[] = [];
      const deps = makeDeps();
      deps.newPage = vi.fn().mockImplementation(async () => ({
        setViewportSize: vi.fn().mockResolvedValue(undefined),
        goto: vi.fn().mockResolvedValue({ status: () => 200 }),
        evaluate: vi.fn().mockImplementation(async (fn: unknown, arg: unknown) => {
          if (['collectDomFacts', 'collectStructure', 'collectTechSignals', 'collectTokenSignals', 'collectComponents', 'collectFontSignals'].includes((fn as { name?: string }).name ?? '')) return {};
          calls.push('evaluate');
          return evaluate(fn, arg);
        }),
        screenshot: vi.fn().mockImplementation(async () => {
          calls.push('screenshot');
          return Buffer.from('fake-png');
        }),
        close: vi.fn().mockResolvedValue(undefined),
      }));
      const emitted: any[] = [];
      await takeScreenshots(cmd, (json) => emitted.push(JSON.parse(json)), deps);
      return { calls, evaluate, emitted };
    };

    it('hides the given selectors before taking the screenshot', async () => {
      const { calls, evaluate } = await runWithPage({ ...baseCmd, hideSelectors: ['#promo', ' .chat-widget '] });

      expect(calls).toEqual(['evaluate', 'screenshot']);
      expect(evaluate.mock.calls[0][1]).toEqual(['#promo', '.chat-widget']);
    });

    it('adds the built-in cookie banner selectors when enabled', async () => {
      const { evaluate } = await runWithPage({ ...baseCmd, hideCookieBanners: true, hideSelectors: ['#promo'] });

      const selectors = evaluate.mock.calls.find((call) => (call[0] as { name: string }).name === 'hideElementsInPage')![1] as string[];
      expect(selectors).toContain('#onetrust-consent-sdk');
      expect(selectors).toContain('#promo');
    });

    it('also hides what is laid over the page, before the listed selectors and after', async () => {
      const { evaluate } = await runWithPage({ ...baseCmd, hideCookieBanners: true });
      expect(evaluate.mock.calls.map((call) => (call[0] as { name: string }).name)).toEqual(['hideOverlaysInPage', 'hideElementsInPage', 'hideOverlaysInPage']);
    });

    it('presses what was asked for, in order, before anything is hidden or captured', async () => {
      const { calls, evaluate } = await runWithPage({ ...baseCmd, clicks: [' Enter site ', '', '#age-yes'], hideSelectors: ['#promo'] });

      expect(calls.at(-1)).toBe('screenshot');
      expect(evaluate.mock.calls.map((call) => [(call[0] as { name: string }).name, call[1]])).toEqual([
        ['clickInPage', 'Enter site'],
        ['clickInPage', '#age-yes'],
        ['hideElementsInPage', ['#promo']],
      ]);
    });

    it('does not touch the page when there is nothing to hide', async () => {
      const { calls } = await runWithPage({ ...baseCmd, hideCookieBanners: false, hideSelectors: ['  '] });
      expect(calls).toEqual(['screenshot']);
    });

    it('still captures the page when hiding fails', async () => {
      const { calls, emitted } = await runWithPage(
        { ...baseCmd, hideSelectors: ['#promo'] },
        vi.fn().mockRejectedValue(new Error('Execution context was destroyed')),
      );

      expect(calls).toEqual(['evaluate', 'screenshot']);
      expect(emitted.find((m) => m.type === 'screenshot-progress').status).toBe('done');
    });
  });

  it('puts the host in filenames only when the run spans several hosts', async () => {
    const run = async (urls: string[]) => {
      const emitted: any[] = [];
      await takeScreenshots(
        { id: 'req-h', type: 'screenshot', urls, outputDir: '/tmp/output', cookies: [] },
        (json) => emitted.push(JSON.parse(json)),
        makeDeps(),
      );
      return emitted.filter((m) => m.type === 'screenshot-progress').map((m) => m.file);
    };

    expect(await run(['https://example.com/about', 'https://example.com/team'])).toEqual(['about.png', 'team.png']);
    expect(await run(['https://example.com/about', 'https://blog.example.com/about'])).toEqual([
      'example.com-about.png',
      'blog.example.com-about.png',
    ]);
  });

  describe('scrolling before capture', () => {
    const baseCmd: ScreenshotCommand = {
      id: 'req-s',
      type: 'screenshot',
      urls: ['https://example.com/long'],
      outputDir: '/tmp/output',
      cookies: [],
    };
    const runWithPage = async (cmd: ScreenshotCommand, evaluate = vi.fn().mockResolvedValue(undefined)) => {
      const calls: string[] = [];
      const deps = makeDeps();
      deps.newPage = vi.fn().mockImplementation(async () => ({
        setViewportSize: vi.fn().mockResolvedValue(undefined),
        goto: vi.fn().mockResolvedValue({ status: () => 200 }),
        evaluate: vi.fn().mockImplementation(async (fn: { name: string }, arg: unknown) => {
          if (fn.name === 'collectDomFacts' || fn.name === 'collectStructure' || fn.name === 'collectTechSignals' || fn.name === 'collectTokenSignals' || fn.name === 'collectComponents' || fn.name === 'collectFontSignals') return {};
          calls.push(fn.name);
          return evaluate(fn, arg);
        }),
        screenshot: vi.fn().mockImplementation(async () => {
          calls.push('screenshot');
          return Buffer.from('fake-png');
        }),
        close: vi.fn().mockResolvedValue(undefined),
      }));
      const emitted: any[] = [];
      await takeScreenshots(cmd, (json) => emitted.push(JSON.parse(json)), deps);
      return { calls, evaluate, emitted };
    };

    it('scrolls, then hides, then captures', async () => {
      const { calls, evaluate } = await runWithPage({
        ...baseCmd,
        scrollBeforeCapture: true,
        hideSelectors: ['#promo'],
      });

      expect(calls).toEqual(['scrollThroughPage', 'hideElementsInPage', 'screenshot']);
      expect(evaluate.mock.calls[0][1]).toMatchObject({ stepPauseMs: expect.any(Number), maxHeightPx: expect.any(Number) });
    });

    it('does not scroll unless asked', async () => {
      const { calls } = await runWithPage(baseCmd);
      expect(calls).toEqual(['screenshot']);
    });

    it('still captures the page when scrolling fails', async () => {
      const { calls, emitted } = await runWithPage(
        { ...baseCmd, scrollBeforeCapture: true },
        vi.fn().mockRejectedValue(new Error('Execution context was destroyed')),
      );

      expect(calls).toEqual(['scrollThroughPage', 'screenshot']);
      expect(emitted.find((m) => m.type === 'screenshot-progress').status).toBe('done');
    });
  });

  describe('capturing screen by screen', () => {
    const baseCmd: ScreenshotCommand = {
      id: 'req-t',
      type: 'screenshot',
      urls: ['https://example.com/long'],
      outputDir: '/tmp/output',
      cookies: [],
      captureByScreen: true,
    };
    // A page 2000px tall in an 800px viewport; image sizes are read from the fake buffers' text
    const run = async (
      cmd: ScreenshotCommand,
      opts: { pageHeight?: number; fullHeight?: number; failAt?: number; inner?: boolean; bare?: { full: number; joined: number } } = {},
    ) => {
      const pageHeight = opts.pageHeight ?? 2000;
      const shots: boolean[] = [];
      const steps: { top: number; hidePinned: boolean }[] = [];
      const deps = makeDeps();
      deps.newPage = vi.fn().mockImplementation(async () => ({
        setViewportSize: vi.fn().mockResolvedValue(undefined),
        goto: vi.fn().mockResolvedValue({ status: () => 200 }),
        evaluate: vi.fn().mockImplementation(async (fn: { name: string }, arg: { top: number; hidePinned: boolean }) => {
          if (fn.name === 'scrollThroughPage') return { height: pageHeight, steps: 3, inner: Boolean(opts.inner) };
          if (fn.name !== 'showScreen') return {};
          if (opts.failAt === steps.length) throw new Error('Execution context was destroyed');
          steps.push({ top: arg.top, hidePinned: arg.hidePinned });
          // What scrolls is 700px tall under a 100px bar the page keeps in place
          if (opts.inner) return { scrollTop: Math.min(arg.top, pageHeight - 700), pageHeight, viewportHeight: 800, frameTop: 100, frameHeight: 700, inner: true };
          return { scrollTop: Math.min(arg.top, pageHeight - 800), pageHeight, viewportHeight: 800 };
        }),
        screenshot: vi.fn().mockImplementation(async ({ fullPage }: { fullPage: boolean }) => {
          shots.push(fullPage);
          return Buffer.from(fullPage ? `full:${opts.fullHeight ?? pageHeight}` : 'screen');
        }),
        close: vi.fn().mockResolvedValue(undefined),
      }));
      deps.getImageSize = vi.fn().mockImplementation(async (buffer: Buffer) => ({
        width: 1280,
        height: Number(buffer.toString().split(':')[1]),
      }));
      deps.stitchImages = vi.fn().mockImplementation(async (_tiles, size: { height: number }) => Buffer.from(`joined:${size.height}`));
      if (opts.bare) {
        deps.measureEmpty = vi.fn().mockImplementation(async (buffer: Buffer) => {
          const [kind, height] = buffer.toString().split(':');
          return { share: kind === 'full' ? opts.bare!.full : opts.bare!.joined, height: Number(height) };
        });
      }
      const emitted: any[] = [];
      await takeScreenshots(cmd, (json) => emitted.push(JSON.parse(json)), deps);
      const saved = (deps.writeFile as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[1])).filter((text) => /^(full|joined):/.test(text));
      return { shots, steps, saved, deps, emitted };
    };

    it('shoots each screen, hiding pinned bars after the first, and saves the joined image', async () => {
      const { steps, saved, deps } = await run(baseCmd);

      // Three screens, then a last call that puts the page back as it was
      expect(steps).toEqual([
        { top: 0, hidePinned: false },
        { top: 800, hidePinned: true },
        { top: 1600, hidePinned: true },
        { top: 0, hidePinned: false },
      ]);
      const tiles = (deps.stitchImages as ReturnType<typeof vi.fn>).mock.calls[0][0];
      // The last screen can only scroll to 1200, so its top 400 rows repeat the one before
      expect(tiles.map((t: any) => [t.top, t.cropTop, t.height])).toEqual([[0, 0, 800], [800, 0, 800], [1600, 400, 400]]);
      expect(saved).toEqual(['joined:2000']);
    });

    it('takes one full-page shot unless asked', async () => {
      const { shots, steps, saved } = await run({ ...baseCmd, captureByScreen: false });
      expect(shots).toEqual([true]);
      expect(steps).toEqual([]);
      expect(saved).toEqual(['full:2000']);
    });

    it('keeps the full-page shot when the screens cover much less of the page', async () => {
      // The document is one screen tall but the full-page shot is not: it scrolls inside something
      const { saved } = await run(baseCmd, { pageHeight: 800, fullHeight: 6000 });
      expect(saved).toEqual(['full:6000']);
    });

    it('goes screen by screen unasked when the page scrolls inside an element', async () => {
      // The document is one screen tall; what scrolls inside it is 2000px
      const { saved, deps } = await run(
        { ...baseCmd, captureByScreen: false, scrollBeforeCapture: true },
        { pageHeight: 2000, fullHeight: 800, inner: true },
      );
      const tiles = (deps.stitchImages as ReturnType<typeof vi.fn>).mock.calls[0][0];
      // The bar above once, then what scrolls under it
      expect(tiles.map((t: any) => [t.top, t.cropTop, t.height])).toEqual([[0, 0, 100], [100, 100, 700], [800, 100, 700], [1500, 200, 600]]);
      expect(saved).toEqual(['joined:2100']);
    });

    it('tries a mostly bare page screen by screen and keeps that when it shows more', async () => {
      const { saved, steps } = await run({ ...baseCmd, captureByScreen: false, autoByScreen: true }, { pageHeight: 6000, bare: { full: 0.8, joined: 0.1 } });
      expect(steps.length).toBeGreaterThan(1);
      expect(saved).toEqual(['joined:6000']);
    });

    it('keeps the full-page shot when screen by screen is as bare', async () => {
      const { saved } = await run({ ...baseCmd, captureByScreen: false, autoByScreen: true }, { pageHeight: 6000, bare: { full: 0.8, joined: 0.7 } });
      expect(saved).toEqual(['full:6000']);
    });

    it('does not try again a page that is not bare, or one too short to matter', async () => {
      const full = await run({ ...baseCmd, captureByScreen: false, autoByScreen: true }, { pageHeight: 6000, bare: { full: 0.1, joined: 0 } });
      expect(full.steps).toEqual([]);
      const short = await run({ ...baseCmd, captureByScreen: false, autoByScreen: true }, { pageHeight: 1600, bare: { full: 0.9, joined: 0 } });
      expect(short.steps).toEqual([]);
    });

    it('keeps the full-page shot when a screen fails', async () => {
      const { saved, emitted } = await run(baseCmd, { failAt: 1 });
      expect(saved).toEqual(['full:2000']);
      expect(emitted.find((m) => m.type === 'screenshot-progress').status).toBe('done');
    });
  });

  describe('manifest', () => {
    const run = async (cmd: Partial<ScreenshotCommand>, existing: string | null = null, imageSize?: { width: number; height: number }) => {
      const written: Record<string, string> = {};
      const deps = makeDeps(imageSize ? { imageSize } : undefined);
      deps.manifest = {
        read: vi.fn().mockResolvedValue(existing),
        write: vi.fn().mockImplementation(async (path: string, text: string) => {
          written[path] = text;
        }),
      };
      await takeScreenshots(
        { id: 'req-m', type: 'screenshot', urls: [], outputDir: '/tmp/output', cookies: [], ...cmd },
        () => {},
        deps,
      );
      const text = written['/tmp/output/manifest.json'];
      return { manifest: text ? JSON.parse(text) : null, deps };
    };

    it('records each page with its viewport and file', async () => {
      const { manifest } = await run({ urls: ['https://example.com/', 'https://example.com/about'] });

      expect(manifest.version).toBe(1);
      expect(manifest.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(manifest.entries).toMatchObject([
        { url: 'https://example.com/', viewport: 1280, files: ['index.png'] },
        { url: 'https://example.com/about', viewport: 1280, files: ['about.png'] },
      ]);
    });

    it('uses viewport subfolders and lists every chunk', async () => {
      const { manifest } = await run(
        { urls: ['https://example.com/long'], viewports: [1280, 375], chunkHeight: 1000 },
        null,
        { width: 1280, height: 2500 },
      );

      expect(manifest.entries).toMatchObject([
        { url: 'https://example.com/long', viewport: 1280, files: ['1280/long-chunk-1.png', '1280/long-chunk-2.png', '1280/long-chunk-3.png'] },
        { url: 'https://example.com/long', viewport: 375, files: ['375/long-chunk-1.png', '375/long-chunk-2.png', '375/long-chunk-3.png'] },
      ]);
    });

    it('keeps earlier entries and replaces a page that was captured again', async () => {
      const existing = JSON.stringify({
        version: 1,
        capturedAt: '2026-01-01T00:00:00.000Z',
        entries: [
          { url: 'https://example.com/', viewport: 1280, files: ['index.png'] },
          { url: 'https://example.com/about', viewport: 1280, files: ['old-about.png'] },
        ],
      });
      const { manifest } = await run({ urls: ['https://example.com/about'] }, existing);

      expect(manifest.entries).toMatchObject([
        { url: 'https://example.com/', viewport: 1280, files: ['index.png'] },
        { url: 'https://example.com/about', viewport: 1280, files: ['about.png'] },
      ]);
    });

    it('leaves failed pages out and writes nothing when every page failed', async () => {
      const deps = makeDeps({ failUrls: new Set(['https://example.com/broken']) });
      const write = vi.fn();
      deps.manifest = { read: vi.fn().mockResolvedValue(null), write };
      await takeScreenshots(
        { id: 'req-m', type: 'screenshot', urls: ['https://example.com/broken'], outputDir: '/tmp/output', cookies: [] },
        () => {},
        deps,
      );
      expect(write).not.toHaveBeenCalled();
    });
  });

  describe('HTML report', () => {
    const run = async (cmd: Partial<ScreenshotCommand>, failUrls: string[] = []) => {
      const deps = makeDeps({ failUrls: new Set(failUrls) });
      deps.manifest = { read: vi.fn().mockResolvedValue(null), write: vi.fn().mockResolvedValue(undefined) };
      deps.writeReport = vi.fn().mockResolvedValue('index.html');
      const emitted: any[] = [];
      await takeScreenshots(
        { id: 'req-r', type: 'screenshot', urls: ['https://example.com/'], outputDir: '/tmp/output', cookies: [], ...cmd },
        (json) => emitted.push(JSON.parse(json)),
        deps,
      );
      return { deps, emitted, types: emitted.map((m) => m.type) };
    };

    it('writes the report after the screenshots and announces it', async () => {
      const { deps, emitted, types } = await run({ htmlReport: true });

      expect(deps.writeReport).toHaveBeenCalledTimes(1);
      const [dir, manifest, opts] = (deps.writeReport as any).mock.calls[0];
      expect(dir).toBe('/tmp/output');
      expect(manifest.entries).toMatchObject([{ url: 'https://example.com/', viewport: 1280, files: ['index.png'] }]);
      expect(opts).toEqual({ pdfFile: null });
      expect(emitted.find((m) => m.type === 'screenshot-report')).toMatchObject({ file: 'index.html' });
      expect(types.indexOf('screenshot-report')).toBeLessThan(types.indexOf('screenshot-complete'));
    });

    it('is skipped unless asked for, and when nothing was captured', async () => {
      const off = await run({});
      expect(off.deps.writeReport).not.toHaveBeenCalled();

      const allFailed = await run({ htmlReport: true }, ['https://example.com/']);
      expect(allFailed.deps.writeReport).not.toHaveBeenCalled();
      expect(allFailed.types).toContain('screenshot-complete');
    });

    it('passes failures along and survives a report error', async () => {
      const deps = makeDeps({ failUrls: new Set(['https://example.com/broken']) });
      deps.writeReport = vi.fn().mockRejectedValue(new Error('disk full'));
      const emitted: any[] = [];
      await takeScreenshots(
        {
          id: 'req-r',
          type: 'screenshot',
          urls: ['https://example.com/', 'https://example.com/broken'],
          outputDir: '/tmp/output',
          cookies: [],
          htmlReport: true,
        },
        (json) => emitted.push(JSON.parse(json)),
        deps,
      );

      const manifest = (deps.writeReport as any).mock.calls[0][1];
      expect(manifest.failed).toEqual([{ url: 'https://example.com/broken', viewport: 1280, error: 'Navigation timeout' }]);
      expect(emitted.some((m) => m.type === 'screenshot-report')).toBe(false);
      expect(emitted.at(-1).type).toBe('screenshot-complete');
    });
  });

  describe('scroll video', () => {
    const run = async (cmd: Partial<ScreenshotCommand>, opts: { failUrls?: string[]; noScreencast?: boolean; glideFails?: boolean } = {}) => {
      const calls: string[] = [];
      const starts: any[] = [];
      const glides: any[] = [];
      const deps = makeDeps({ failUrls: new Set(opts.failUrls ?? []) });
      const failUrls = new Set(opts.failUrls ?? []);
      deps.manifest = { read: vi.fn().mockResolvedValue(null), write: vi.fn().mockResolvedValue(undefined) };
      deps.newPage = vi.fn().mockImplementation(async () => ({
        setViewportSize: vi.fn().mockResolvedValue(undefined),
        goto: vi.fn().mockImplementation(async (url: string) => {
          if (failUrls.has(url)) throw new Error('Navigation timeout');
          return { status: () => 200 };
        }),
        evaluate: vi.fn().mockImplementation(async (fn: { name: string }, arg: unknown) => {
          if (fn.name === 'collectDomFacts' || fn.name === 'collectStructure' || fn.name === 'collectTechSignals' || fn.name === 'collectTokenSignals' || fn.name === 'collectComponents' || fn.name === 'collectFontSignals') return {};
          calls.push(fn.name);
          if (fn.name === 'glideDownPage') {
            glides.push(arg);
            if (opts.glideFails) throw new Error('page crashed');
          }
          return undefined;
        }),
        screenshot: vi.fn().mockImplementation(async () => {
          calls.push('screenshot');
          return Buffer.from('fake-png');
        }),
        ...(opts.noScreencast
          ? {}
          : {
              screencast: {
                start: vi.fn().mockImplementation(async (o: unknown) => {
                  calls.push('record-start');
                  starts.push(o);
                }),
                stop: vi.fn().mockImplementation(async () => {
                  calls.push('record-stop');
                }),
              },
            }),
        close: vi.fn().mockResolvedValue(undefined),
      }));
      const emitted: any[] = [];
      await takeScreenshots(
        { id: 'req-v', type: 'screenshot', urls: ['https://example.com/about'], outputDir: '/tmp/output', cookies: [], ...cmd },
        (json) => emitted.push(JSON.parse(json)),
        deps,
      );
      const written = (deps.manifest!.write as any).mock.calls[0]?.[1];
      return { calls, starts, glides, emitted, deps, manifest: written ? JSON.parse(written) : null };
    };

    it('records after the screenshot, on a second visit, and lists the video in the manifest', async () => {
      const { calls, starts, glides, emitted, deps, manifest } = await run({ scrollVideo: true });

      expect(calls).toEqual(['screenshot', 'record-start', 'glideDownPage', 'record-stop']);
      expect(deps.newPage).toHaveBeenCalledTimes(2);
      expect(starts[0]).toEqual({ path: '/tmp/output/about.webm', size: { width: 1280, height: 800 } });
      expect(glides[0]).toMatchObject({ pxPerSecond: 500 });
      expect(emitted.find((m) => m.type === 'screenshot-video')).toMatchObject({ status: 'done', file: 'about.webm' });
      expect(manifest.entries).toMatchObject([
        { url: 'https://example.com/about', viewport: 1280, files: ['about.png'], video: 'about.webm' },
      ]);
    });

    it('uses the chosen speed and a folder per viewport', async () => {
      const { starts, glides, manifest } = await run({ scrollVideo: true, scrollVideoSpeed: 'fast', viewports: [1280, 375] });

      expect(glides.map((g) => g.pxPerSecond)).toEqual([1000, 1000]);
      expect(starts.map((s) => s.path)).toEqual(['/tmp/output/1280/about.webm', '/tmp/output/375/about.webm']);
      expect(starts[1].size).toEqual({ width: 375, height: 800 });
      expect(manifest.entries.map((e: any) => e.video)).toEqual(['1280/about.webm', '375/about.webm']);
    });

    it('records nothing unless asked, or when the screenshot failed', async () => {
      const off = await run({});
      expect(off.calls).toEqual(['screenshot']);
      expect(off.manifest.entries[0].video).toBeUndefined();

      const failed = await run({ scrollVideo: true }, { failUrls: ['https://example.com/about'] });
      expect(failed.calls).toEqual([]);
      expect(failed.emitted.some((m) => m.type === 'screenshot-video')).toBe(false);
    });

    it('reports a failed video without losing the screenshot, and always stops recording', async () => {
      const crashed = await run({ scrollVideo: true }, { glideFails: true });
      expect(crashed.calls).toEqual(['screenshot', 'record-start', 'glideDownPage', 'record-stop']);
      expect(crashed.emitted.find((m) => m.type === 'screenshot-video')).toMatchObject({ status: 'failed', error: 'page crashed' });
      expect(crashed.emitted.find((m) => m.type === 'screenshot-progress').status).toBe('done');
      expect(crashed.manifest.entries[0].video).toBeUndefined();

      const unsupported = await run({ scrollVideo: true }, { noScreencast: true });
      expect(unsupported.emitted.find((m) => m.type === 'screenshot-video').status).toBe('failed');
      expect(unsupported.emitted.at(-1).type).toBe('screenshot-complete');
    });
  });
});

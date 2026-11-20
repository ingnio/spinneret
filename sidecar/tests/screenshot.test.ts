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

      const selectors = evaluate.mock.calls[0][1] as string[];
      expect(selectors).toContain('#onetrust-consent-sdk');
      expect(selectors).toContain('#promo');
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
      expect(manifest.entries).toEqual([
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

      expect(manifest.entries).toEqual([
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

      expect(manifest.entries).toEqual([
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
});

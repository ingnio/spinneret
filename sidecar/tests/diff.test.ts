import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { compareImages, diffRuns, DiffError } from '../src/diff.js';
import { mergeManifest, parseManifest, type ManifestEntry } from '../src/manifest.js';

type Rect = { left: number; top: number; width: number; height: number; color: string };

/** A white PNG with optional coloured rectangles. */
async function png(width: number, height: number, rects: Rect[] = []): Promise<Buffer> {
  const overlays = await Promise.all(
    rects.map(async (r) => ({
      input: await sharp({ create: { width: r.width, height: r.height, channels: 4, background: r.color } }).png().toBuffer(),
      left: r.left,
      top: r.top,
    })),
  );
  return sharp({ create: { width, height, channels: 4, background: '#ffffff' } }).composite(overlays).png().toBuffer();
}

describe('compareImages', () => {
  it('reports no change for identical pictures', async () => {
    const image = await png(100, 80, [{ left: 10, top: 10, width: 30, height: 20, color: '#336699' }]);
    const result = await compareImages(image, await png(100, 80, [{ left: 10, top: 10, width: 30, height: 20, color: '#336699' }]));

    expect(result.changedPixels).toBe(0);
    expect(result.ratio).toBe(0);
    expect(result.sizeChanged).toBe(false);
  });

  it('counts the pixels of a changed region', async () => {
    const before = await png(100, 100);
    const after = await png(100, 100, [{ left: 20, top: 20, width: 10, height: 10, color: '#cc0000' }]);
    const result = await compareImages(before, after);

    expect(result.changedPixels).toBe(100);
    expect(result.ratio).toBeCloseTo(0.01, 5);
    const meta = await sharp(result.diffPng).metadata();
    expect([meta.width, meta.height]).toEqual([100, 100]);
  });

  it('ignores colour differences too small to see', async () => {
    const before = await png(50, 50, [{ left: 0, top: 0, width: 50, height: 50, color: '#808080' }]);
    const after = await png(50, 50, [{ left: 0, top: 0, width: 50, height: 50, color: '#828282' }]);
    expect((await compareImages(before, after)).changedPixels).toBe(0);
  });

  it('treats the extra area of a taller page as changed, even when it is blank', async () => {
    const result = await compareImages(await png(100, 100), await png(100, 150));

    expect(result.sizeChanged).toBe(true);
    expect([result.width, result.height]).toEqual([100, 150]);
    expect(result.changedPixels).toBe(100 * 50);
  });
});

describe('manifest helpers', () => {
  it('rejects text that is not a manifest', () => {
    expect(parseManifest('not json')).toBeNull();
    expect(parseManifest('{"version":2,"entries":[]}')).toBeNull();
    expect(parseManifest('[]')).toBeNull();
  });

  it('drops malformed entries but keeps good ones', () => {
    const parsed = parseManifest(
      JSON.stringify({ version: 1, capturedAt: 'x', entries: [{ url: 'https://a.test/', viewport: 1280, files: ['a.png'] }, { url: 5 }] }),
    );
    expect(parsed?.entries).toEqual([{ url: 'https://a.test/', viewport: 1280, files: ['a.png'] }]);
  });

  it('merges by URL and viewport', () => {
    const merged = mergeManifest(
      { version: 1, capturedAt: 'old', entries: [{ url: 'https://a.test/', viewport: 1280, files: ['a.png'] }] },
      [
        { url: 'https://a.test/', viewport: 1280, files: ['a-new.png'] },
        { url: 'https://a.test/', viewport: 375, files: ['375/a.png'] },
      ],
      'now',
    );
    expect(merged.capturedAt).toBe('now');
    expect(merged.entries).toEqual([
      { url: 'https://a.test/', viewport: 1280, files: ['a-new.png'] },
      { url: 'https://a.test/', viewport: 375, files: ['375/a.png'] },
    ]);
  });
});

describe('diffRuns', () => {
  let root: string;
  let oldDir: string;
  let newDir: string;

  async function writeRun(dir: string, pages: { entry: ManifestEntry; images: Buffer[] }[]) {
    await mkdir(dir, { recursive: true });
    for (const page of pages) {
      for (let i = 0; i < page.entry.files.length; i++) {
        const target = join(dir, page.entry.files[i]);
        await mkdir(join(target, '..'), { recursive: true });
        await writeFile(target, page.images[i]);
      }
    }
    await writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({ version: 1, capturedAt: '2026-11-01T10:00:00.000Z', entries: pages.map((p) => p.entry) }),
    );
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'spinneret-diff-'));
    oldDir = join(root, 'old run');
    newDir = join(root, 'new run');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const entry = (path: string, files: string[], viewport = 1280): ManifestEntry => ({
    url: `https://example.com${path}`,
    viewport,
    files,
  });

  it('classifies pages and writes a report', async () => {
    const same = await png(200, 200, [{ left: 0, top: 0, width: 200, height: 40, color: '#222222' }]);
    await writeRun(oldDir, [
      { entry: entry('/', ['index.png']), images: [same] },
      { entry: entry('/pricing', ['pricing.png']), images: [await png(200, 200)] },
      { entry: entry('/old-page', ['old-page.png']), images: [await png(200, 200)] },
    ]);
    await writeRun(newDir, [
      // Same page saved under a different filename: matched by URL, not name
      { entry: entry('/', ['home-renamed.png']), images: [same] },
      { entry: entry('/pricing', ['pricing.png']), images: [await png(200, 200, [{ left: 50, top: 50, width: 60, height: 60, color: '#cc0000' }])] },
      { entry: entry('/new-page', ['new-page.png']), images: [await png(200, 200)] },
    ]);

    const seen: string[] = [];
    const result = await diffRuns({ oldDir, newDir, onProgress: (_d, _t, page) => seen.push(page.status) });

    expect(result.counts).toEqual({ changed: 1, unchanged: 1, added: 1, removed: 1 });
    expect(result.pages.map((p) => [p.status, p.url])).toEqual([
      ['changed', 'https://example.com/pricing'],
      ['added', 'https://example.com/new-page'],
      ['removed', 'https://example.com/old-page'],
      ['unchanged', 'https://example.com/'],
    ]);
    expect(seen).toHaveLength(4);

    const pricing = result.pages[0];
    expect(pricing.ratio).toBeCloseTo((60 * 60) / (200 * 200), 4);
    expect(pricing.diffs).toHaveLength(1);
    await expect(stat(join(result.reportDir, pricing.diffs[0]!))).resolves.toBeTruthy();

    expect(result.reportDir).toBe(join(newDir, 'diff-report'));
    const html = await readFile(result.reportFile, 'utf8');
    expect(html).toContain('3 of 4 pages differ');
    expect(html).toContain('https://example.com/pricing');
    // Relative, URL-encoded links back to both run folders
    expect(html).toContain('../../old%20run/pricing.png');
    expect(html).toContain('../pricing.png');
    expect(JSON.parse(await readFile(join(result.reportDir, 'diff.json'), 'utf8')).counts.changed).toBe(1);
  });

  it('treats viewports as separate pages and honours the threshold', async () => {
    const tiny = [{ left: 0, top: 0, width: 4, height: 4, color: '#cc0000' }];
    await writeRun(oldDir, [
      { entry: entry('/', ['1280/index.png'], 1280), images: [await png(200, 200)] },
      { entry: entry('/', ['375/index.png'], 375), images: [await png(100, 200)] },
    ]);
    await writeRun(newDir, [
      { entry: entry('/', ['1280/index.png'], 1280), images: [await png(200, 200, tiny)] },
      { entry: entry('/', ['375/index.png'], 375), images: [await png(100, 200)] },
    ]);

    // 16 differing pixels is under the default floor of 100
    const lenient = await diffRuns({ oldDir, newDir, reportDir: join(root, 'r1') });
    expect(lenient.counts).toMatchObject({ changed: 0, unchanged: 2 });

    const strict = await diffRuns({ oldDir, newDir, reportDir: join(root, 'r2'), minPixels: 0 });
    expect(strict.counts).toMatchObject({ changed: 1, unchanged: 1 });
    expect(strict.pages[0].viewport).toBe(1280);
    expect(strict.pages[0].changedPixels).toBe(16);
  });

  it('flags a page whose height or chunk count changed', async () => {
    await writeRun(oldDir, [
      { entry: entry('/grow', ['grow.png']), images: [await png(200, 200)] },
      { entry: entry('/chunks', ['c-1.png']), images: [await png(200, 200)] },
    ]);
    await writeRun(newDir, [
      { entry: entry('/grow', ['grow.png']), images: [await png(200, 300)] },
      { entry: entry('/chunks', ['c-1.png', 'c-2.png']), images: [await png(200, 200), await png(200, 200)] },
    ]);

    const result = await diffRuns({ oldDir, newDir });
    expect(result.counts.changed).toBe(2);
    expect(result.pages.every((p) => p.sizeChanged)).toBe(true);
  });

  it('explains when a folder has no manifest', async () => {
    await mkdir(oldDir, { recursive: true });
    await writeRun(newDir, []);
    await expect(diffRuns({ oldDir, newDir })).rejects.toThrow(DiffError);
    await expect(diffRuns({ oldDir, newDir })).rejects.toThrow(/manifest\.json/);
  });

  it('catches a small change on a very long page, and lets --threshold raise the bar', async () => {
    // A 20x10 edit on a 1280x20000 page is 0.0008% of it
    const edit = [{ left: 100, top: 9000, width: 20, height: 10, color: '#cc0000' }];
    await writeRun(oldDir, [{ entry: entry('/long', ['long.png']), images: [await png(1280, 20000)] }]);
    await writeRun(newDir, [{ entry: entry('/long', ['long.png']), images: [await png(1280, 20000, edit)] }]);

    const byDefault = await diffRuns({ oldDir, newDir, reportDir: join(root, 'r1') });
    expect(byDefault.counts.changed).toBe(1);
    expect(byDefault.pages[0].changedPixels).toBe(200);

    const tolerant = await diffRuns({ oldDir, newDir, reportDir: join(root, 'r2'), threshold: 0.001 });
    expect(tolerant.counts.changed).toBe(0);
  });
});

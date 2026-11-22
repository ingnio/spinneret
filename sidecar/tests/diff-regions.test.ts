import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { compareFacts, compareImages, diffRuns, focusRegion } from '../src/diff.js';
import type { ManifestEntry } from '../src/manifest.js';

type Rect = { left: number; top: number; width: number; height: number; color: string };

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

describe('changed regions', () => {
  it('finds no regions when nothing changed', async () => {
    const image = await png(200, 200);
    expect((await compareImages(image, await png(200, 200))).regions).toEqual([]);
  });

  it('boxes each separate change, in reading order', async () => {
    const before = await png(800, 600);
    const after = await png(800, 600, [
      { left: 600, top: 400, width: 40, height: 40, color: '#cc0000' },
      { left: 40, top: 40, width: 100, height: 20, color: '#0044cc' },
    ]);
    const { regions } = await compareImages(before, after);

    expect(regions).toHaveLength(2);
    // Top-left change first
    expect(regions[0]).toMatchObject({ pixels: 2000 });
    expect(regions[1]).toMatchObject({ pixels: 1600 });
    // Each box contains its change, snapped out to the 16px grid
    expect(regions[0].x).toBeLessThanOrEqual(40);
    expect(regions[0].x + regions[0].width).toBeGreaterThanOrEqual(140);
    expect(regions[1].y).toBeLessThanOrEqual(400);
    expect(regions[1].y + regions[1].height).toBeGreaterThanOrEqual(440);
    expect(regions[1].x % 16).toBe(0);
  });

  it('joins nearby changes, such as the words of one line, into a single box', async () => {
    const before = await png(800, 200);
    const words = [0, 1, 2, 3].map((i) => ({ left: 100 + i * 60, top: 80, width: 40, height: 16, color: '#111111' }));
    const { regions } = await compareImages(before, await png(800, 200, words));

    expect(regions).toHaveLength(1);
    expect(regions[0].width).toBeGreaterThanOrEqual(220);
  });

  it('boxes the extra area when a page grows', async () => {
    const { regions, before, after, width, height } = await compareImages(await png(400, 300), await png(400, 500));

    expect([width, height]).toEqual([400, 500]);
    expect(before).toEqual({ width: 400, height: 300 });
    expect(after).toEqual({ width: 400, height: 500 });
    expect(regions).toHaveLength(1);
    expect(regions[0]).toMatchObject({ x: 0, width: 400 });
    expect(regions[0].y).toBeLessThanOrEqual(300);
    expect(regions[0].y + regions[0].height).toBe(500);
  });

  it('cuts matching previews of a region from both images', async () => {
    const before = await png(800, 600);
    const after = await png(800, 600, [{ left: 300, top: 200, width: 100, height: 100, color: '#cc0000' }]);
    const cmp = await compareImages(before, after);
    const focus = focusRegion(cmp.regions, cmp.width, cmp.height)!;
    const crops = await cmp.crop(focus, 640, 480);

    const [b, a] = await Promise.all([sharp(crops.before).metadata(), sharp(crops.after).metadata()]);
    expect([b.width, b.height]).toEqual([a.width, a.height]);
    expect(b.format).toBe('jpeg');
    expect(b.width).toBeLessThanOrEqual(640);
    // The before crop is blank; the after crop contains the red block
    const red = async (buf: Buffer) => (await sharp(buf).stats()).channels[1].min;
    expect(await red(crops.before)).toBeGreaterThan(200);
    expect(await red(crops.after)).toBeLessThan(60);
  });
});

describe('focusRegion', () => {
  const region = (x: number, y: number, width: number, height: number, pixels = width * height) => ({ x, y, width, height, pixels });

  it('returns nothing when there are no regions', () => {
    expect(focusRegion([], 1280, 800)).toBeNull();
  });

  it('pads a small change to a readable preview and stays inside the image', () => {
    const focus = focusRegion([region(0, 0, 32, 16)], 1280, 4000)!;
    expect(focus.x).toBe(0);
    expect(focus.y).toBe(0);
    expect(focus.width).toBeGreaterThanOrEqual(480);
    expect(focus.height).toBeGreaterThanOrEqual(300);
  });

  it('covers every change when they sit close together', () => {
    const focus = focusRegion([region(100, 100, 50, 50), region(400, 300, 50, 50)], 1280, 4000)!;
    expect(focus.x).toBeLessThanOrEqual(100);
    expect(focus.y).toBeLessThanOrEqual(100);
    expect(focus.x + focus.width).toBeGreaterThanOrEqual(450);
    expect(focus.y + focus.height).toBeGreaterThanOrEqual(350);
  });

  it('shows the largest change when they are far apart', () => {
    const focus = focusRegion([region(0, 0, 100, 20, 500), region(200, 6000, 300, 200, 40000)], 1280, 8000)!;
    expect(focus.y).toBeGreaterThan(5000);
    expect(focus.height).toBeLessThanOrEqual(1280);
  });
});

describe('compareFacts', () => {
  it('reports nothing when the facts match or a run recorded none', () => {
    const facts = { title: 'Home', status: 200, h1: 'Welcome', wordCount: 100 };
    expect(compareFacts(facts, { ...facts })).toEqual([]);
    expect(compareFacts(undefined, facts)).toEqual([]);
    expect(compareFacts(facts, undefined)).toEqual([]);
  });

  it('reports content changes with both values', () => {
    const changes = compareFacts(
      { title: 'Pricing', status: 200, h1: 'Plans', description: null },
      { title: 'Pricing and plans', status: 404, h1: 'Plans', description: 'New' },
    );
    expect(changes).toEqual([
      { field: 'status', label: 'HTTP status', before: '200', after: '404', kind: 'content' },
      { field: 'title', label: 'Title', before: 'Pricing', after: 'Pricing and plans', kind: 'content' },
      { field: 'description', label: 'Description', before: '(none)', after: 'New', kind: 'content' },
    ]);
  });

  it('reports errors appearing or clearing, and word count as context only', () => {
    const changes = compareFacts(
      { wordCount: 100, images: { total: 3, missingAlt: 0, broken: 0 } },
      { wordCount: 140, images: { total: 3, missingAlt: 0, broken: 2 }, consoleErrors: { count: 3, messages: [] } },
    );
    expect(changes).toEqual([
      { field: 'consoleErrors', label: 'Console errors', before: '0', after: '3', kind: 'issue' },
      { field: 'brokenImages', label: 'Broken images', before: '0', after: '2', kind: 'issue' },
      { field: 'wordCount', label: 'Words', before: '100', after: '140', kind: 'info' },
    ]);
  });

  it('ignores a field that only one run recorded, and load time', () => {
    expect(compareFacts({ status: 200, loadMs: 10 }, { status: 200, loadMs: 900, title: 'Now recorded' })).toEqual([]);
  });
});

describe('diffRuns with regions and facts', () => {
  let root: string;
  let oldDir: string;
  let newDir: string;

  async function writeRun(dir: string, pages: { entry: ManifestEntry; image: Buffer }[]) {
    await mkdir(dir, { recursive: true });
    for (const page of pages) await writeFile(join(dir, page.entry.files[0]), page.image);
    await writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({ version: 1, capturedAt: '2026-11-01T10:00:00.000Z', entries: pages.map((p) => p.entry) }),
    );
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'spinneret-diff2-'));
    oldDir = join(root, 'before');
    newDir = join(root, 'after');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('writes focus previews and regions for a visual change', async () => {
    const entry: ManifestEntry = { url: 'https://example.com/pricing', viewport: 1280, files: ['pricing.png'], page: { title: 'Pricing' } };
    await writeRun(oldDir, [{ entry, image: await png(1280, 1600) }]);
    await writeRun(newDir, [
      { entry, image: await png(1280, 1600, [{ left: 200, top: 900, width: 300, height: 120, color: '#cc0000' }]) },
    ]);

    const result = await diffRuns({ oldDir, newDir });
    const page = result.pages[0];

    expect(page.status).toBe('changed');
    expect(page.visualChange).toBe(true);
    expect(page.title).toBe('Pricing');
    expect(page.regions[0]).toHaveLength(1);
    expect(page.sizes[0]).toMatchObject({ width: 1280, height: 1600 });
    expect(page.focus?.file).toBe(0);
    // The preview is cut around the change, not the top of the page
    expect(page.focus!.region.y).toBeGreaterThan(700);
    const beforeCrop = await sharp(join(result.reportDir, page.focus!.before)).metadata();
    const afterCrop = await sharp(join(result.reportDir, page.focus!.after)).metadata();
    expect([beforeCrop.width, beforeCrop.height]).toEqual([afterCrop.width, afterCrop.height]);

    const html = await readFile(result.reportFile, 'utf8');
    expect(html).toContain(`src="${page.focus!.before}"`);
    expect(html).toContain('<b>1280px</b> 1.76%, 1 area');
    expect(html).toContain('1 of 1 page differs.');
    expect(html).toContain('<p class="page-title">Pricing</p>');
  });

  it('marks a page changed when only its recorded facts differ', async () => {
    const image = await png(400, 300);
    const base = { url: 'https://example.com/about', viewport: 1280, files: ['about.png'] };
    await writeRun(oldDir, [{ entry: { ...base, page: { title: 'About', status: 200, wordCount: 50 } }, image }]);
    await writeRun(newDir, [{ entry: { ...base, page: { title: 'About us', status: 200, wordCount: 50 } }, image }]);

    const result = await diffRuns({ oldDir, newDir });
    const page = result.pages[0];

    expect(page.status).toBe('changed');
    expect(page.visualChange).toBe(false);
    expect(page.changedPixels).toBe(0);
    expect(page.focus).toBeUndefined();
    expect(page.factChanges).toEqual([{ field: 'title', label: 'Title', before: 'About', after: 'About us', kind: 'content' }]);

    const html = await readFile(result.reportFile, 'utf8');
    expect(html).toContain('The screenshots are identical');
    expect(html).toContain('<span>Title</span><div><del>About</del><b aria-hidden="true">&#8594;</b><ins>About us</ins></div>');
    expect(html).toContain('<b>1280px</b> looks the same');
  });

  it('leaves a page unchanged when only context such as word count differs', async () => {
    const image = await png(400, 300);
    const base = { url: 'https://example.com/', viewport: 1280, files: ['index.png'] };
    await writeRun(oldDir, [{ entry: { ...base, page: { title: 'Home', wordCount: 50, loadMs: 20 } }, image }]);
    await writeRun(newDir, [{ entry: { ...base, page: { title: 'Home', wordCount: 55, loadMs: 900 } }, image }]);

    const result = await diffRuns({ oldDir, newDir });
    expect(result.pages[0].status).toBe('unchanged');
    expect(result.pages[0].factChanges).toEqual([]);
    expect(result.counts).toEqual({ changed: 0, unchanged: 1, added: 0, removed: 0 });
  });

  it('groups a page viewed at two widths into one card and previews added pages', async () => {
    const wide: ManifestEntry = { url: 'https://example.com/', viewport: 1280, files: ['1280-index.png'] };
    const narrow: ManifestEntry = { url: 'https://example.com/', viewport: 375, files: ['375-index.png'] };
    const fresh: ManifestEntry = { url: 'https://example.com/new', viewport: 1280, files: ['new.png'] };
    const change = [{ left: 20, top: 20, width: 80, height: 40, color: '#cc0000' }];
    await writeRun(oldDir, [
      { entry: wide, image: await png(1280, 800) },
      { entry: narrow, image: await png(375, 800) },
    ]);
    await writeRun(newDir, [
      { entry: wide, image: await png(1280, 800, change) },
      { entry: narrow, image: await png(375, 800) },
      { entry: fresh, image: await png(1280, 2000) },
    ]);

    const result = await diffRuns({ oldDir, newDir });
    const html = await readFile(result.reportFile, 'utf8');

    expect(html.match(/<article class="card/g)).toHaveLength(2);
    expect(html).toContain('2 of 2 pages differ.');
    // Both widths are offered on the one card
    expect(html).toContain('<b>1280px</b> 0.31%, 1 area');
    expect(html).toContain('<b>375px</b> no change');
    const added = result.pages.find((p) => p.status === 'added')!;
    const thumb = await sharp(join(result.reportDir, added.thumb!)).metadata();
    expect([thumb.width, thumb.height]).toEqual([720, 450]);
    expect(html).toContain(`src="${added.thumb}"`);
  });
});

describe('text fingerprint', () => {
  it('reports an edit even when the word count is the same', () => {
    expect(compareFacts({ textHash: 'aaaa0001', wordCount: 120 }, { textHash: 'aaaa0002', wordCount: 120 })).toEqual([
      { field: 'text', label: 'Page text', before: '120 words', after: '120 words, edited', kind: 'content' },
    ]);
    expect(compareFacts({ textHash: 'aaaa0001', wordCount: 120 }, { textHash: 'aaaa0002', wordCount: 131 })).toEqual([
      { field: 'text', label: 'Page text', before: '120 words', after: '131 words', kind: 'content' },
    ]);
  });

  it('says nothing when the fingerprints match', () => {
    expect(compareFacts({ textHash: 'aaaa0001', wordCount: 120 }, { textHash: 'aaaa0001', wordCount: 120 })).toEqual([]);
  });
});

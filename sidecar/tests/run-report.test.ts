import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { makeThumbnail, renderRunReport, writeRunReport } from '../src/run-report.js';
import { mergeManifest, type Manifest } from '../src/manifest.js';

const png = (width: number, height: number, background = '#336699') =>
  sharp({ create: { width, height, channels: 4, background } }).png().toBuffer();

const manifest = (entries: Manifest['entries'], failed?: Manifest['failed']): Manifest => ({
  version: 1,
  capturedAt: '2026-11-20T08:30:00.000Z',
  entries,
  ...(failed ? { failed } : {}),
});

describe('renderRunReport', () => {
  it('lists each page once with its viewports side by side', () => {
    const html = renderRunReport(
      manifest([
        { url: 'https://example.com/pricing', viewport: 375, files: ['375/pricing.png'] },
        { url: 'https://example.com/', viewport: 1280, files: ['1280/index.png'] },
        { url: 'https://example.com/pricing', viewport: 1280, files: ['1280/pricing.png'] },
        { url: 'https://example.com/', viewport: 375, files: ['375/index.png'] },
      ]),
    );

    expect(html.match(/<article class="card"/g)).toHaveLength(2);
    expect(html).toContain('<h1>example.com</h1>');
    expect(html).toContain('Captured 2026-11-20 08:30 UTC');
    expect(html).toContain('<strong>2</strong>pages');
    expect(html).toContain('1280px, 375px');
    // Sorted by URL, larger viewport first within a page
    expect(html.indexOf('1280/index.png')).toBeLessThan(html.indexOf('375/index.png'));
    expect(html.indexOf('375/index.png')).toBeLessThan(html.indexOf('1280/pricing.png'));
    // The path is shown, linked to the live page
    expect(html).toContain('<a class="url" href="https://example.com/pricing">/pricing</a>');
  });

  it('uses previews when given, and links every chunk of a split page', () => {
    const html = renderRunReport(
      manifest([{ url: 'https://example.com/long', viewport: 1280, files: ['long-chunk-1.png', 'long-chunk-2.png'] }]),
      { thumbFor: (file) => `thumbs/${file.replace('.png', '.jpg')}`, pdfFile: 'screenshots.pdf' },
    );

    expect(html).toContain('src="thumbs/long-chunk-1.jpg"');
    expect(html).toContain('<a href="long-chunk-1.png"><img');
    expect(html).toContain('<a href="long-chunk-2.png">part 2</a>');
    expect(html).toContain('<a href="screenshots.pdf">Open the PDF</a>');
  });

  it('shows hosts when the run spans several, and lists failures', () => {
    const html = renderRunReport(
      manifest(
        [
          { url: 'https://example.com/about', viewport: 1280, files: ['example.com-about.png'] },
          { url: 'https://blog.example.com/about', viewport: 1280, files: ['blog.example.com-about.png'] },
        ],
        [{ url: 'https://example.com/broken', viewport: 1280, error: 'HTTP 500' }],
      ),
    );

    expect(html).toContain('<h1>2 sites</h1>');
    expect(html).toContain('>blog.example.com/about</a>');
    expect(html).toContain('Failed (1)');
    expect(html).toContain('HTTP 500');
  });

  it('offers the scroll video when a page has one', () => {
    const html = renderRunReport(
      manifest([
        { url: 'https://example.com/', viewport: 1280, files: ['index.png'], video: 'index.webm' },
        { url: 'https://example.com/about', viewport: 1280, files: ['about.png'] },
      ]),
    );

    expect(html.match(/data-video/g)).toHaveLength(2); // one link, one mention in the script
    expect(html).toContain('<a class="play" href="index.webm" data-video>');
    expect(html).toContain('<strong>1</strong>scroll videos');
  });

  it('escapes text and encodes file links', () => {
    const html = renderRunReport(
      manifest([{ url: 'https://example.com/a?b=<script>&c="d"', viewport: 1280, files: ['odd name #1.png'] }]),
    );

    expect(html).not.toContain('<script>&c');
    expect(html).toContain('href="odd%20name%20%231.png"');
  });
});

describe('manifest failures', () => {
  it('keeps a failure until the page is captured', () => {
    const first = mergeManifest(null, [{ url: 'https://a.test/', viewport: 1280, files: ['index.png'] }], 't1', [
      { url: 'https://a.test/slow', viewport: 1280, error: 'Timeout' },
    ]);
    expect(first.failed).toEqual([{ url: 'https://a.test/slow', viewport: 1280, error: 'Timeout' }]);

    const stillFailing = mergeManifest(first, [], 't2', [{ url: 'https://a.test/slow', viewport: 1280, error: 'HTTP 503' }]);
    expect(stillFailing.failed).toEqual([{ url: 'https://a.test/slow', viewport: 1280, error: 'HTTP 503' }]);
    expect(stillFailing.entries).toHaveLength(1);

    const retried = mergeManifest(stillFailing, [{ url: 'https://a.test/slow', viewport: 1280, files: ['slow.png'] }], 't3');
    expect(retried.failed).toBeUndefined();
    expect(retried.entries).toHaveLength(2);
  });
});

describe('writeRunReport', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spinneret-report-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('makes cropped previews and writes index.html', async () => {
    await mkdir(join(dir, '1280'), { recursive: true });
    await writeFile(join(dir, '1280', 'index.png'), await png(1280, 4000));
    await writeFile(join(dir, 'small.png'), await png(200, 100));

    const file = await writeRunReport(
      dir,
      manifest([
        { url: 'https://example.com/', viewport: 1280, files: ['1280/index.png'] },
        { url: 'https://example.com/small', viewport: 200, files: ['small.png'] },
      ]),
    );

    expect(file).toBe('index.html');
    const html = await readFile(join(dir, 'index.html'), 'utf8');
    expect(html).toContain('src="thumbs/1280/index.jpg"');
    expect(html).toContain('src="thumbs/small.jpg"');

    // A tall page is scaled to preview width and cropped to its top
    const tall = await sharp(join(dir, 'thumbs', '1280', 'index.jpg')).metadata();
    expect([tall.width, tall.height, tall.format]).toEqual([480, 600, 'jpeg']);
    // A small screenshot is never enlarged
    const small = await sharp(join(dir, 'thumbs', 'small.jpg')).metadata();
    expect([small.width, small.height]).toEqual([200, 100]);
  });

  it('falls back to the full image when a screenshot is missing', async () => {
    const file = await writeRunReport(dir, manifest([{ url: 'https://example.com/', viewport: 1280, files: ['gone.png'] }]));

    const html = await readFile(join(dir, file), 'utf8');
    expect(html).toContain('src="gone.png"');
    await expect(stat(join(dir, 'thumbs', 'gone.jpg'))).rejects.toThrow();
  });

  it('thumbnails keep their size small', async () => {
    const thumb = await makeThumbnail(await png(1280, 3000));
    expect(thumb.length).toBeLessThan(50_000);
  });
});

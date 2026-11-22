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
    expect(html).toContain('<strong>2</strong><span>pages</span>');
    expect(html).toContain('<strong>4</strong><span>screenshots</span>');
    expect(html).toContain('viewports: 1280px, 375px');
    // Sorted by URL, larger viewport first within a page
    expect(html.indexOf('1280/index.png')).toBeLessThan(html.indexOf('375/index.png'));
    expect(html.indexOf('375/index.png')).toBeLessThan(html.indexOf('1280/pricing.png'));
    // Desktop is the main preview, with the phone width beside it
    expect(html.match(/class="stage pair"/g)).toHaveLength(2);
    expect(html).toContain('class="shot wide" href="1280/index.png" data-lb data-vp="1280"');
    expect(html).toContain('class="shot phone" href="375/index.png" data-lb data-vp="375"');
    // The path is shown, linked to the live page
    expect(html).toContain('<a class="url" href="https://example.com/pricing">/pricing</a>');
  });

  it('uses previews when given, and links every chunk of a split page', () => {
    const html = renderRunReport(
      manifest([{ url: 'https://example.com/long', viewport: 1280, files: ['long-chunk-1.png', 'long-chunk-2.png'] }]),
      { thumbFor: (file) => `thumbs/${file.replace('.png', '.jpg')}`, pdfFile: 'screenshots.pdf' },
    );

    expect(html).toContain('src="thumbs/long-chunk-1.jpg"');
    expect(html).toContain('href="long-chunk-1.png" data-lb data-vp="1280"');
    expect(html).toContain('<a href="long-chunk-2.png">part 2</a>');
    expect(html).toContain('<a class="pill link" href="screenshots.pdf">Open the PDF</a>');
    // A single desktop viewport has no phone beside it
    expect(html).not.toContain('class="stage pair"');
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
    expect(html).toContain('<li class="bad"><strong>1</strong><span>failed to capture</span></li>');
  });

  it('offers the scroll video when a page has one', () => {
    const html = renderRunReport(
      manifest([
        { url: 'https://example.com/', viewport: 1280, files: ['index.png'], video: 'index.webm' },
        { url: 'https://example.com/about', viewport: 1280, files: ['about.png'] },
      ]),
    );

    expect(html.match(/<a class="play"/g)).toHaveLength(1);
    expect(html).toContain('<a class="play" href="index.webm" data-video data-vp="1280">');
    expect(html).toContain('<strong>1</strong><span>scroll video</span>');
  });

  it('summarises what was learned about each page', () => {
    const html = renderRunReport(
      manifest([
        {
          url: 'https://example.com/',
          viewport: 1280,
          files: ['index.png'],
          page: {
            status: 200,
            loadMs: 300,
            title: 'Home',
            wordCount: 1240,
            description: 'Welcome page',
            h1: 'Hello',
            h1Count: 2,
            links: { internal: 12, external: 3 },
            images: { total: 8, missingAlt: 2, broken: 1 },
            consoleErrors: { count: 2, messages: ['boom', 'bang'] },
          },
        },
        { url: 'https://example.com/gone', viewport: 1280, files: ['gone.png'], page: { status: 404, loadMs: 100 } },
        { url: 'https://example.com/ok', viewport: 1280, files: ['ok.png'], page: { status: 200, loadMs: 200 } },
      ]),
    );

    expect(html).toContain('<li class="ok">200</li><li>300 ms</li><li>1,240 words</li>');
    expect(html).toContain('<li class="warn">2 console errors</li>');
    expect(html).toContain('<li class="warn">1 broken image</li>');
    expect(html).toContain('<li class="bad">404</li>');
    expect(html).toContain('<dt>Main heading</dt><dd>Hello (2 H1s on the page)</dd>');
    expect(html).toContain('<dt>Images</dt><dd>8 total, 2 missing alt text, 1 broken</dd>');
    expect(html).toContain('<li>boom</li><li>bang</li>');
    // Summary: median of 300, 100 and 200, and two pages flagged
    expect(html).toContain('<strong>200 ms</strong><span>median load time</span>');
    expect(html).toContain('<li class="flag"><strong>2</strong><span>pages with issues</span></li>');
    expect(html).toContain('Issues only (2)');
    expect(html.match(/<article class="card"[^>]* data-issues>/g)).toHaveLength(2);
  });

  it('leaves out the issue filter and facts when a run has none', () => {
    const html = renderRunReport(manifest([{ url: 'https://example.com/', viewport: 1280, files: ['index.png'] }]));
    expect(html).not.toContain('id="issues"');
    expect(html).not.toContain('with issues');
    expect(html).not.toContain('<details>');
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
    expect([tall.width, tall.height, tall.format]).toEqual([720, 450, 'jpeg']);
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

  it('gives phone-width captures a tall preview', async () => {
    const phone = await sharp(await makeThumbnail(await png(375, 3000), 375)).metadata();
    expect([phone.width, phone.height]).toEqual([240, 480]);
  });
});

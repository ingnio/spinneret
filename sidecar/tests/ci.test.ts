import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { diffRuns, matchMode, type DiffResult, type PageDiff } from '../src/diff.js';
import type { Manifest, ManifestEntry } from '../src/manifest.js';
import { renderJUnit, renderMarkdownSummary } from '../src/ci-output.js';
import { configFromJson, extractConfigFlag, loadConfig } from '../src/config.js';
import { parseCliArgs, parseDiffArgs, parseInstallArgs, UsageError } from '../src/cli-args.js';
import { main } from '../src/cli.js';

async function png(width: number, height: number, band?: string): Promise<Buffer> {
  const overlays = band
    ? [{ input: await sharp({ create: { width, height: 40, channels: 4, background: band } }).png().toBuffer(), left: 0, top: 0 }]
    : [];
  return sharp({ create: { width, height, channels: 4, background: '#ffffff' } }).composite(overlays).png().toBuffer();
}

const manifestOf = (urls: string[]): Manifest => ({
  version: 1,
  capturedAt: '2026-11-01T10:00:00.000Z',
  entries: urls.map((url) => ({ url, viewport: 1280, files: ['x.png'] })),
});

describe('matchMode', () => {
  it('pairs by address when both runs are of the same host', () => {
    expect(matchMode(manifestOf(['https://a.test/']), manifestOf(['https://a.test/x']))).toBe('url');
  });

  it('pairs by path when each run is of a single, different host', () => {
    expect(matchMode(manifestOf(['https://a.test/']), manifestOf(['https://preview.b.test/']))).toBe('path');
    // A different port is a different host too: localhost before and after
    expect(matchMode(manifestOf(['http://localhost:3000/']), manifestOf(['http://localhost:3001/']))).toBe('path');
  });

  it('stays with addresses when a run spans several hosts', () => {
    expect(matchMode(manifestOf(['https://a.test/', 'https://docs.a.test/']), manifestOf(['https://b.test/']))).toBe('url');
    expect(matchMode(manifestOf([]), manifestOf(['https://b.test/']))).toBe('url');
  });
});

describe('diffRuns across two hosts', () => {
  let root: string;

  async function writeRun(dir: string, entries: (ManifestEntry & { image: Buffer })[]) {
    await mkdir(dir, { recursive: true });
    for (const { image, ...entry } of entries) await writeFile(join(dir, entry.files[0]), image);
    await writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({
        version: 1,
        capturedAt: '2026-11-01T10:00:00.000Z',
        entries: entries.map(({ image: _image, ...entry }) => entry),
      }),
    );
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'spinneret-ci-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('matches production against a preview deployment by path', async () => {
    const page = (host: string, path: string, image: Buffer): ManifestEntry & { image: Buffer } => ({
      url: `https://${host}${path}`,
      viewport: 1280,
      files: [`${path.replace(/\W+/g, '') || 'index'}.png`],
      image,
      // Each page points at itself on its own host, which is not a change
      page: { finalUrl: `https://${host}${path}`, canonical: `https://${host}${path}`, title: 'Same' } as ManifestEntry['page'],
    });
    await writeRun(join(root, 'prod'), [
      page('example.com', '/', await png(200, 200)),
      page('example.com', '/pricing', await png(200, 200)),
      page('example.com', '/old', await png(200, 200)),
    ]);
    await writeRun(join(root, 'preview'), [
      page('pr-12.preview.test', '/', await png(200, 200)),
      page('pr-12.preview.test', '/pricing', await png(200, 200, '#cc0000')),
      page('pr-12.preview.test', '/new', await png(200, 200)),
    ]);

    const result = await diffRuns({ oldDir: join(root, 'prod'), newDir: join(root, 'preview') });

    expect(result.matchedBy).toBe('path');
    expect(result.counts).toEqual({ changed: 1, unchanged: 1, added: 1, removed: 1 });
    const status = (path: string) => result.pages.find((p) => new URL(p.url).pathname === path)?.status;
    expect(status('/')).toBe('unchanged');
    expect(status('/pricing')).toBe('changed');
    expect(status('/new')).toBe('added');
    expect(status('/old')).toBe('removed');
    // The changed page is reported for its picture, not for its own address
    expect(result.pages.find((p) => p.status === 'changed')?.factChanges).toEqual([]);
  });
});

const pageDiff = (over: Partial<PageDiff>): PageDiff => ({
  url: 'https://example.com/',
  viewport: 1280,
  status: 'unchanged',
  ratio: 0,
  changedPixels: 0,
  sizeChanged: false,
  visualChange: false,
  before: ['a.png'],
  after: ['a.png'],
  diffs: [null],
  sizes: [null],
  regions: [[]],
  factChanges: [],
  ...over,
});

const resultOf = (pages: PageDiff[]): DiffResult => {
  const counts = { changed: 0, unchanged: 0, added: 0, removed: 0 };
  for (const page of pages) counts[page.status]++;
  return {
    oldDir: '/runs/before',
    newDir: '/runs/after',
    reportDir: '/runs/after/diff-report',
    reportFile: '/runs/after/diff-report/index.html',
    oldCapturedAt: '2026-11-01T10:00:00.000Z',
    newCapturedAt: '2026-11-02T10:00:00.000Z',
    minPixels: 20,
    threshold: 0,
    matchedBy: 'url',
    pages,
    counts,
  };
};

const region = { x: 0, y: 0, width: 32, height: 16, pixels: 300 };
const mixed = resultOf([
  pageDiff({
    url: 'https://example.com/pricing',
    status: 'changed',
    ratio: 0.0412,
    changedPixels: 5000,
    visualChange: true,
    regions: [[region, region]],
    factChanges: [{ field: 'title', label: 'Title', before: 'Pricing | Old', after: 'Pricing <New>', kind: 'content' }],
  }),
  pageDiff({ url: 'https://example.com/pricing', viewport: 375, status: 'unchanged' }),
  pageDiff({ url: 'https://example.com/new', status: 'added', before: [] }),
  pageDiff({ url: 'https://example.com/gone', status: 'removed', after: [] }),
  pageDiff({ url: 'https://example.com/', status: 'unchanged' }),
]);

describe('renderMarkdownSummary', () => {
  it('says so plainly when nothing differs', () => {
    const text = renderMarkdownSummary(resultOf([pageDiff({}), pageDiff({ url: 'https://example.com/about' })]));
    expect(text).toContain('No differences across 2 pages.');
    expect(text).not.toContain('|');
  });

  it('counts pages, not page-and-width pairs, and lists what differs', () => {
    const text = renderMarkdownSummary(mixed);
    expect(text).toContain('**3 of 4 pages differ.**');
    expect(text).toContain('| 1 | 1 | 1 | 1 |');
    expect(text).toContain('| `/new` | added |');
    expect(text).toContain('| `/gone` | removed |');
    expect(text).not.toContain('| `/` |');
  });

  it('describes a change and keeps table cells intact', () => {
    const row = renderMarkdownSummary(mixed)
      .split('\n')
      .find((line) => line.startsWith('| `/pricing`'))!;
    expect(row).toContain('1280px: 4.12% of pixels, 2 areas');
    // A pipe in a page title must not start a new column
    expect(row).toContain('Title: Pricing \\| Old → Pricing <New>');
    expect(row).not.toContain('375px');
  });
});

describe('renderJUnit', () => {
  it('writes one test case per page and width, failing those that differ', () => {
    const xml = renderJUnit(mixed);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<testsuites name="Spinneret visual comparison" tests="5" failures="3">');
    expect(xml.match(/<testcase /g)).toHaveLength(5);
    expect(xml.match(/<failure /g)).toHaveLength(3);
    expect(xml).toContain('<testcase classname="spinneret.375px" name="/pricing @375px"/>');
    expect(xml).toContain('<failure type="added" message="Page is new in this run">');
    expect(xml).toContain('<failure type="removed" message="Page is missing from this run">');
  });

  it('escapes page text', () => {
    const xml = renderJUnit(mixed);
    expect(xml).toContain('Pricing &lt;New&gt;');
    expect(xml).not.toContain('<New>');
  });
});

describe('settings file', () => {
  it('turns keys into flags, in either spelling', () => {
    const config = configFromJson(
      {
        $schema: 'ignored',
        url: 'https://example.com',
        maxPages: 40,
        'max-depth': 3,
        viewport: [1280, 375],
        exclude: ['/blog/', '/tag/'],
        video: true,
        pdf: false,
        diff: { threshold: 0.5, summary: 'out/summary.md' },
      },
      'spinneret.json',
    );
    expect(config.url).toBe('https://example.com');
    expect(config.captureArgs).toEqual([
      '--max-pages', '40',
      '--max-depth', '3',
      '--viewport', '1280,375',
      '--exclude', '/blog/',
      '--exclude', '/tag/',
      '--video',
    ]);
    expect(config.diffArgs).toEqual(['--threshold', '0.5', '--summary', 'out/summary.md']);
  });

  it('refuses unknown options and wrong kinds of value', () => {
    expect(() => configFromJson({ maxPagez: 4 }, 'f')).toThrow(/unknown option "maxPagez"/);
    expect(() => configFromJson({ video: 'yes' }, 'f')).toThrow(/must be true or false/);
    expect(() => configFromJson({ diff: { video: true } }, 'f')).toThrow(/f \(diff\): unknown option "video"/);
    expect(() => configFromJson([], 'f')).toThrow(UsageError);
  });

  it('refuses secrets', () => {
    expect(() => configFromJson({ cookie: ['session=abc'] }, 'f')).toThrow(/cannot be set in a file/);
    expect(() => configFromJson({ loginPassword: 'hunter2' }, 'f')).toThrow(/SPINNERET_LOGIN_PASSWORD/);
  });

  it('supplies defaults that the command line overrides', () => {
    const { url, captureArgs } = configFromJson(
      { url: 'https://example.com', maxPages: 40, viewport: [1280, 375], exclude: ['/blog/'] },
      'f',
    );
    const fromFile = parseCliArgs([], {}, { url, args: captureArgs });
    expect(fromFile.url).toBe('https://example.com/');
    expect(fromFile.crawl.maxPages).toBe(40);
    expect(fromFile.screenshot.viewports).toEqual([1280, 375]);

    const overridden = parseCliArgs(['https://other.test', '--max-pages', '5', '--exclude', '/tag/'], {}, { url, args: captureArgs });
    expect(overridden.url).toBe('https://other.test/');
    expect(overridden.crawl.maxPages).toBe(5);
    // Lists add up: the file's patterns and the command line's
    expect(overridden.crawl.excludePatterns).toEqual(['/blog/', '/tag/']);
  });

  it('finds --config in the arguments', () => {
    expect(extractConfigFlag(['diff', '--config', 'ci.json', 'a', 'b'])).toEqual({ rest: ['diff', 'a', 'b'], path: 'ci.json', disabled: false });
    expect(extractConfigFlag(['--config=ci.json', 'https://x.test'])).toEqual({ rest: ['https://x.test'], path: 'ci.json', disabled: false });
    expect(extractConfigFlag(['--no-config', 'https://x.test'])).toEqual({ rest: ['https://x.test'], path: null, disabled: true });
    expect(() => extractConfigFlag(['--config'])).toThrow(UsageError);
  });

  describe('on disk', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'spinneret-config-'));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it('is optional unless asked for by name', async () => {
      expect(await loadConfig(null, dir)).toBeNull();
      await expect(loadConfig('missing.json', dir)).rejects.toThrow(/Could not read/);
    });

    it('reads spinneret.json from the current folder', async () => {
      await writeFile(join(dir, 'spinneret.json'), '﻿{ "url": "https://example.com", "subdomains": true }');
      const config = await loadConfig(null, dir);
      expect(config?.url).toBe('https://example.com');
      expect(config?.captureArgs).toEqual(['--subdomains']);
    });

    it('explains broken JSON', async () => {
      await writeFile(join(dir, 'spinneret.json'), '{ "url": ');
      await expect(loadConfig(null, dir)).rejects.toThrow(/is not valid JSON/);
    });
  });
});

describe('diff and install arguments', () => {
  it('takes summary and JUnit files, with defaults from a settings file', () => {
    const opts = parseDiffArgs(['a', 'b', '--junit', 'r.xml'], ['--summary', 's.md', '--threshold', '1']);
    expect(opts.summaryFile).toBe('s.md');
    expect(opts.junitFile).toBe('r.xml');
    expect(opts.threshold).toBeCloseTo(0.01);
    expect(parseDiffArgs(['a', 'b']).summaryFile).toBeNull();
  });

  it('parses install options', () => {
    expect(parseInstallArgs([])).toEqual({ help: false, full: false, withDeps: false, quiet: false });
    expect(parseInstallArgs(['--full', '--with-deps', '-q'])).toEqual({ help: false, full: true, withDeps: true, quiet: true });
    expect(() => parseInstallArgs(['chromium'])).toThrow(UsageError);
  });
});

describe('spinneret diff output files', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'spinneret-out-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('writes the summary and JUnit files next to the report', async () => {
    for (const [name, band] of [['before', undefined], ['after', '#cc0000']] as const) {
      const dir = join(root, name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'index.png'), await png(200, 200, band));
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({
          version: 1,
          capturedAt: '2026-11-01T10:00:00.000Z',
          entries: [{ url: 'https://example.com/', viewport: 1280, files: ['index.png'] }],
        }),
      );
    }
    const summary = join(root, 'out', 'summary.md');
    const junit = join(root, 'out', 'results.xml');

    const code = await main(['diff', join(root, 'before'), join(root, 'after'), '-q', '--no-config', '--summary', summary, '--junit', junit]);

    expect(code).toBe(1);
    expect(await readFile(summary, 'utf8')).toContain('**1 of 1 page differ.**');
    expect(await readFile(junit, 'utf8')).toContain('failures="1"');
  });
});

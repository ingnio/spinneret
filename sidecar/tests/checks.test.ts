import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { checkPage, checkRun, parseFailOn, CHECK_RULES, type CheckRule } from '../src/checks.js';
import type { PageFacts } from '../src/facts.js';
import { parseDiffArgs, UsageError } from '../src/cli-args.js';
import { configFromJson } from '../src/config.js';
import { main } from '../src/cli.js';

const ALL = new Set(Object.keys(CHECK_RULES) as CheckRule[]);
const URL_ = 'https://example.com/pricing';
const healthy: PageFacts = { status: 200, title: 'Pricing', h1: 'Pricing', robots: null, wordCount: 400 };
const run = (before: PageFacts | undefined, after: PageFacts, rules = ALL) => checkPage(rules, URL_, before, after);
const rulesHit = (before: PageFacts | undefined, after: PageFacts) => run(before, after).map((f) => f.rule);

describe('checkPage', () => {
  it('passes a page that is as healthy as before', () => {
    expect(run(healthy, { ...healthy, title: 'Pricing 2027', wordCount: 380 })).toEqual([]);
  });

  it('fails on new errors and names the first one', () => {
    const failures = run(
      { ...healthy, consoleErrors: { count: 1, messages: ['old noise'] } },
      {
        ...healthy,
        consoleErrors: { count: 3, messages: ['old noise', 'TypeError: cart is undefined'] },
        failedRequests: { count: 1, items: [{ url: 'https://example.com/app.js', reason: '404' }] },
        images: { total: 4, missingAlt: 0, broken: 2 },
      },
    );
    expect(failures.map((f) => f.message)).toEqual([
      'Console errors went from 1 to 3: TypeError: cart is undefined',
      'Failed requests went from 0 to 1',
      'Broken images went from 0 to 2',
    ]);
    expect(failures.every((f) => f.rule === 'errors' && f.url === URL_)).toBe(true);
  });

  it('does not fail on errors that were already there, or that went away', () => {
    const noisy = { ...healthy, consoleErrors: { count: 2, messages: ['a', 'b'] } };
    expect(run(noisy, noisy)).toEqual([]);
    expect(run(noisy, healthy)).toEqual([]);
  });

  it('fails when a page starts answering with an error', () => {
    expect(run(healthy, { ...healthy, status: 500 })).toEqual([{ rule: 'status', url: URL_, message: 'Status went from 200 to 500' }]);
    // Already broken before this release: not this release's doing
    expect(run({ ...healthy, status: 404 }, { ...healthy, status: 404 })).toEqual([]);
    expect(run({ ...healthy, status: 500 }, healthy)).toEqual([]);
  });

  it('fails on a new or changed redirect', () => {
    expect(run(healthy, { ...healthy, finalUrl: '/login' })[0].message).toBe('Now redirects to /login');
    expect(run({ ...healthy, finalUrl: '/a' }, { ...healthy, finalUrl: '/b' })[0].message).toBe('Redirect changed from /a to /b');
    expect(run({ ...healthy, finalUrl: '/a' }, { ...healthy, finalUrl: '/a' })).toEqual([]);
    // A redirect that was removed is the page being served directly again
    expect(run({ ...healthy, finalUrl: '/a' }, healthy)).toEqual([]);
  });

  it('fails when noindex appears', () => {
    expect(rulesHit(healthy, { ...healthy, robots: 'NOINDEX, nofollow' })).toEqual(['noindex']);
    expect(rulesHit({ ...healthy, robots: 'noindex' }, { ...healthy, robots: 'noindex' })).toEqual([]);
    expect(rulesHit(healthy, { ...healthy, robots: 'index, follow' })).toEqual([]);
  });

  it('fails when a page empties out', () => {
    expect(run(healthy, { ...healthy, title: '  ', h1: null, wordCount: 12 }).map((f) => f.message)).toEqual([
      'Lost its title',
      'Lost its main heading',
      'Lost most of its text: 400 words down to 12 words',
    ]);
    // A trim is not a collapse, and a page that was always short cannot collapse
    expect(run(healthy, { ...healthy, wordCount: 200 })).toEqual([]);
    expect(run({ ...healthy, wordCount: 30 }, { ...healthy, wordCount: 2 })).toEqual([]);
  });

  it('does not treat a fact one run never recorded as lost', () => {
    const older: PageFacts = { status: 200 };
    expect(run(older, { status: 200, title: '', h1: null })).toEqual([]);
  });

  it('holds a new page only to what needs no baseline', () => {
    const fresh: PageFacts = { status: 503, title: '', h1: null, robots: 'noindex', finalUrl: '/x', consoleErrors: { count: 1, messages: ['boom'] } };
    expect(run(undefined, fresh).map((f) => f.message)).toEqual(['New page has 1 console error: boom', 'New page answers with status 503']);
  });

  it('checks only what was asked for', () => {
    const broken = { ...healthy, status: 500, robots: 'noindex' };
    expect(run(healthy, broken, new Set<CheckRule>(['noindex'])).map((f) => f.rule)).toEqual(['noindex']);
    expect(run(healthy, broken, new Set<CheckRule>())).toEqual([]);
  });
});

describe('checkRun', () => {
  const none = { failOn: [] as CheckRule[], protect: [] as string[], maxChanged: null };
  const page = (path: string, status: 'changed' | 'unchanged' | 'added' | 'removed') => ({ url: `https://example.com${path}`, status });

  it('reports a removed page once however many widths it had', () => {
    const result = checkRun({ ...none, failOn: ['removed'] }, [page('/old', 'removed'), page('/old', 'removed'), page('/', 'unchanged')], []);
    expect(result.failures).toEqual([{ rule: 'removed', url: 'https://example.com/old', message: 'Page is gone' }]);
  });

  it('drops the same failure repeated across widths', () => {
    const failure = { rule: 'status' as const, url: URL_, message: 'Status went from 200 to 500' };
    expect(checkRun({ ...none, failOn: ['status'] }, [], [failure, { ...failure }]).failures).toEqual([failure]);
  });

  it('fails when a protected page changes in any way', () => {
    const pages = [page('/checkout', 'unchanged'), page('/checkout', 'changed'), page('/legal/terms', 'removed'), page('/blog', 'changed'), page('/legal/privacy', 'unchanged')];
    const result = checkRun({ ...none, protect: ['/checkout', '/legal/'] }, pages, []);
    expect(result.failures).toEqual([
      { rule: 'protect', url: 'https://example.com/checkout', message: 'Protected page changed' },
      { rule: 'protect', url: 'https://example.com/legal/terms', message: 'Protected page was removed' },
    ]);
  });

  it('fails when more pages differ than the limit, counting pages not widths', () => {
    const pages = [page('/a', 'changed'), page('/a', 'changed'), page('/b', 'added'), page('/c', 'unchanged')];
    expect(checkRun({ ...none, maxChanged: 2 }, pages, []).failures).toEqual([]);
    const over = checkRun({ ...none, maxChanged: 1 }, pages, []).failures;
    expect(over).toHaveLength(1);
    expect(over[0].rule).toBe('max-changed');
    expect(over[0].message).toContain('2 pages differ, more than the limit of 1');
  });
});

describe('fail-on options', () => {
  it('reads a list, in the order the conditions are documented', () => {
    expect(parseFailOn(['status,errors', ' Removed '])).toEqual(['errors', 'status', 'removed']);
    expect(parseFailOn(['all'])).toEqual(Object.keys(CHECK_RULES));
    expect(parseFailOn([])).toEqual([]);
    expect(() => parseFailOn(['errors,typos'])).toThrow(/does not know "typos"/);
  });

  it('is parsed from the command line', () => {
    expect(parseDiffArgs(['a', 'b']).checks).toBeNull();
    expect(parseDiffArgs(['a', 'b', '--fail-on', 'errors,status', '--protect', '/checkout', '--max-changed', '10']).checks).toEqual({
      failOn: ['errors', 'status'],
      protect: ['/checkout'],
      maxChanged: 10,
    });
    expect(parseDiffArgs(['a', 'b', '--max-changed', '0']).checks).toEqual({ failOn: [], protect: [], maxChanged: 0 });
    expect(() => parseDiffArgs(['a', 'b', '--fail-on', 'nonsense'])).toThrow(UsageError);
    expect(() => parseDiffArgs(['a', 'b', '--max-changed', '-1'])).toThrow(UsageError);
  });

  it('can live in the settings file', () => {
    const { diffArgs } = configFromJson({ diff: { failOn: ['errors', 'removed'], protect: ['/checkout'], maxChanged: 25 } }, 'f');
    expect(parseDiffArgs(['a', 'b'], diffArgs).checks).toEqual({ failOn: ['errors', 'removed'], protect: ['/checkout'], maxChanged: 25 });
  });
});

describe('spinneret diff --fail-on', () => {
  let root: string;
  const white = () => sharp({ create: { width: 200, height: 200, channels: 4, background: '#ffffff' } }).png().toBuffer();

  async function writeRun(name: string, pages: Record<string, PageFacts>) {
    const dir = join(root, name);
    await mkdir(dir, { recursive: true });
    const entries = [];
    for (const [path, facts] of Object.entries(pages)) {
      const file = `${path.replace(/\W+/g, '') || 'index'}.png`;
      await writeFile(join(dir, file), await white());
      entries.push({ url: `https://example.com${path}`, viewport: 1280, files: [file], page: facts });
    }
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({ version: 1, capturedAt: '2026-11-01T10:00:00.000Z', entries }));
    return dir;
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'spinneret-checks-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('exits 4 when a condition is hit, and says so in every output', async () => {
    const before = await writeRun('before', { '/': healthy, '/cart': healthy });
    const after = await writeRun('after', { '/': healthy, '/cart': { ...healthy, status: 500 } });
    const summary = join(root, 'summary.md');
    const junit = join(root, 'results.xml');

    const code = await main(['diff', before, after, '-q', '--no-config', '--fail-on', 'status,errors', '--summary', summary, '--junit', junit]);

    expect(code).toBe(4);
    const md = await readFile(summary, 'utf8');
    expect(md).toContain('### 1 check failed');
    expect(md).toContain('| status | `/cart` | Status went from 200 to 500 |');
    const xml = await readFile(junit, 'utf8');
    expect(xml).toContain('<testsuite name="spinneret checks" tests="2" failures="1"');
    expect(xml).toContain('<testcase classname="spinneret.checks" name="errors"/>');
    expect(xml).toContain('<failure type="status" message="Status went from 200 to 500">');
    const result = JSON.parse(await readFile(join(after, 'diff-report', 'diff.json'), 'utf8'));
    expect(result.checks.failures).toHaveLength(1);
    const html = await readFile(join(after, 'diff-report', 'index.html'), 'utf8');
    expect(html).toContain('1 check failed');
  });

  it('exits as before when the conditions pass', async () => {
    const before = await writeRun('before', { '/': healthy });
    const sameAgain = await writeRun('after', { '/': healthy });
    expect(await main(['diff', before, sameAgain, '-q', '--no-config', '--fail-on', 'all'])).toBe(0);

    const edited = await writeRun('edited', { '/': { ...healthy, title: 'New title' } });
    // The page differs, but nothing a release should never do happened
    expect(await main(['diff', before, edited, '-q', '--no-config', '--fail-on', 'all'])).toBe(1);
    const html = await readFile(join(edited, 'diff-report', 'index.html'), 'utf8');
    expect(html).toContain('All checks passed');
  });

  it('exits 4 for a protected page even when no rule is named', async () => {
    const before = await writeRun('before', { '/checkout': healthy });
    const after = await writeRun('after', { '/checkout': { ...healthy, title: 'Checkout!' } });
    expect(await main(['diff', before, after, '-q', '--no-config', '--protect', '/checkout'])).toBe(4);
  });
});

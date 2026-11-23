import { describe, it, expect, vi, beforeEach } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/path', () => ({
  homeDir: async () => 'C:\\Users\\me',
  join: async (...parts: string[]) => parts.join('\\'),
}));

import { formatDuration, normalizeUrl, plural, sectionOf, settingsSummary, syncService } from '../lib/format';
import { explainError } from '../lib/errors';
import { joinPath, newRunDir, parentDir, startCrawl, startScreenshots, whole } from '../lib/tauri';
import { loadSettings, saveSettings } from '../lib/settingsStorage';
import { appReducer, defaultSettings, initialState, type AppState, type PageNode } from '../context/AppContext';

const page = (url: string, status: PageNode['status'] = 'discovered'): PageNode => ({ url, depth: 0, parentUrl: '', status });
const withPages = (urls: string[], extra: Partial<AppState> = {}): AppState => ({
  ...initialState,
  crawlStatus: 'complete',
  pages: new Map(urls.map((url) => [url, page(url)])),
  ...extra,
});

describe('normalizeUrl', () => {
  it('fills in https for an address typed without it', () => {
    expect(normalizeUrl('example.com')).toBe('https://example.com/');
    expect(normalizeUrl('  www.example.com/pricing ')).toBe('https://www.example.com/pricing');
  });

  it('uses http for this computer and private networks', () => {
    expect(normalizeUrl('localhost:3000')).toBe('http://localhost:3000/');
    expect(normalizeUrl('127.0.0.1:8780')).toBe('http://127.0.0.1:8780/');
    expect(normalizeUrl('192.168.1.20/admin')).toBe('http://192.168.1.20/admin');
  });

  it('keeps a scheme that was given', () => {
    expect(normalizeUrl('http://example.com')).toBe('http://example.com/');
  });

  it('refuses what cannot be a site', () => {
    for (const bad of ['', '   ', 'not a site', 'example', 'ftp://example.com', 'file:///C:/x']) {
      expect(normalizeUrl(bad), bad).toBeNull();
    }
  });
});

describe('syncService', () => {
  it('names the service that uploads a folder', () => {
    expect(syncService('C:\\Users\\me\\OneDrive\\Documents\\Spinneret')).toBe('OneDrive');
    expect(syncService('C:\\Users\\me\\OneDrive - Contoso\\Shots')).toBe('OneDrive');
    expect(syncService('C:\\Users\\me\\Dropbox')).toBe('Dropbox');
    expect(syncService('/Users/me/Library/Mobile Documents/x')).toBe('iCloud Drive');
  });

  it('says nothing for an ordinary folder, or one merely named like a service', () => {
    expect(syncService('E:\\Captures\\Spinneret')).toBeNull();
    expect(syncService('E:\\OneDriveBackups\\x')).toBeNull();
    expect(syncService('')).toBeNull();
  });
});

describe('small formatters', () => {
  it('counts in words', () => {
    expect(plural(1, 'page')).toBe('1 page');
    expect(plural(0, 'page')).toBe('0 pages');
    expect(plural(2, 'match', 'matches')).toBe('2 matches');
    expect(plural(1500, 'page')).toBe('1,500 pages');
  });

  it('gives a duration its natural units', () => {
    expect(formatDuration(4_400)).toBe('4 s');
    expect(formatDuration(70_000)).toBe('1 min 10 s');
    expect(formatDuration(3_720_000)).toBe('1 h 2 min');
    expect(formatDuration(-5)).toBe('0 s');
  });

  it('puts a page in the section of its first folder', () => {
    const seed = 'https://example.com/';
    expect(sectionOf('https://example.com/', seed)).toBe('/');
    expect(sectionOf('https://example.com/blog', seed)).toBe('/blog/');
    expect(sectionOf('https://example.com/blog/a/b', seed)).toBe('/blog/');
    expect(sectionOf('https://docs.example.com/guide/x', seed)).toBe('docs.example.com/guide/');
    expect(sectionOf('not a url', seed)).toBe('/');
  });
});

describe('settingsSummary', () => {
  it('describes the defaults without marking anything as changed', () => {
    const items = settingsSummary(defaultSettings);
    expect(items.map((i) => i.label)).toEqual(['Up to 500 pages', 'Desktop', 'HTML report']);
    expect(items.some((i) => i.changed)).toBe(false);
  });

  it('marks what differs from the defaults, and where to change it', () => {
    const items = settingsSummary({
      ...defaultSettings,
      maxPages: 1,
      viewports: [1280, 375],
      htmlReport: false,
      scrollVideo: true,
      headless: false,
      excludePatterns: '/blog/\n/tag/',
      respectRobots: false,
    });
    const byLabel = Object.fromEntries(items.map((i) => [i.label, i]));
    expect(byLabel['Up to 1 page']).toMatchObject({ tab: 'crawl', changed: true });
    expect(byLabel['2 URL filters']).toMatchObject({ tab: 'crawl', changed: true });
    expect(byLabel['Ignoring robots.txt'].changed).toBe(true);
    expect(byLabel['Desktop, Mobile']).toMatchObject({ tab: 'capture', changed: true });
    expect(byLabel['Scroll video']).toMatchObject({ tab: 'output', changed: true });
    expect(byLabel['Browser visible']).toMatchObject({ tab: 'access', changed: true });
  });

  it('says so when nothing but screenshots will be written', () => {
    const labels = settingsSummary({ ...defaultSettings, htmlReport: false }).map((i) => i.label);
    expect(labels).toContain('Screenshots only');
  });

  it('leaves crawl and access settings out once the crawl is done', () => {
    const items = settingsSummary({ ...defaultSettings, headless: false, maxPages: 3 }, 'capture');
    expect(items.map((i) => i.tab)).toEqual(['capture', 'output']);
  });
});

describe('explainError', () => {
  it('explains common failures in plain words and keeps the original', () => {
    const cases: [string, RegExp][] = [
      ['page.goto: net::ERR_NAME_NOT_RESOLVED at https://exmaple.com/', /could not be found/],
      ['net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9/', /refused the connection/],
      ['page.goto: Timeout 30000ms exceeded.', /too long/],
      ['net::ERR_CERT_AUTHORITY_INVALID', /certificate/],
      ["EACCES: permission denied, mkdir 'C:\\Program Files\\x'", /not allowed to write/],
      ['ENOSPC: no space left on device, write', /disk is full/],
      ['HTTP 429', /limiting/],
      ['HTTP 503', /server error/],
      ['Login failed: no password field', /Signing in did not work/],
    ];
    for (const [raw, expected] of cases) {
      const { message, detail } = explainError(raw);
      expect(message, raw).toMatch(expected);
      expect(detail, raw).toBe(raw);
    }
  });

  it('passes an already plain message through, without a detail', () => {
    expect(explainError('Error: This no longer exists: E:\\runs\\x')).toEqual({ message: 'This no longer exists: E:\\runs\\x' });
  });

  it('accepts whatever a catch block can receive', () => {
    expect(explainError(new Error('ENOSPC: full')).message).toMatch(/disk is full/);
    expect(explainError(undefined).message).toMatch(/no reason was given/);
    expect(explainError({}).message).toBeTruthy();
    expect(explainError('x'.repeat(900)).message.length).toBeLessThanOrEqual(300);
  });
});

describe('what is sent to the engine', () => {
  beforeEach(() => invoke.mockReset().mockResolvedValue('req-1'));

  it('brings a number back within bounds, whatever was typed', () => {
    expect(whole(7.6, 1, 20, 5)).toBe(8);
    expect(whole(-3, 1, 20, 5)).toBe(1);
    expect(whole(999, 1, 20, 5)).toBe(20);
    expect(whole(Number.NaN, 1, 20, 5)).toBe(5);
    expect(whole('12', 1, 20, 5)).toBe(5);
  });

  it('never asks for a crawl with values the engine would reject', async () => {
    await startCrawl('https://example.com/', -2, 0, 99, [], true, '', '', '', -50, 2.7, true, true, false, [], []);
    expect(invoke).toHaveBeenCalledWith(
      'start_crawl',
      expect.objectContaining({ maxDepth: 0, maxPages: 1, concurrency: 20, requestDelayMs: 0, maxRetries: 3, loginUrl: null, loginPassword: null }),
    );
  });

  it('never asks for a capture with values the engine would reject', async () => {
    await startScreenshots(['https://example.com/'], 'E:\\out', {
      ...defaultSettings,
      viewports: [],
      screenshotDelay: -4,
      chunkHeight: 5,
      maxRetries: 50,
      hideSelectors: ' #chat \n\n .popup ',
    });
    expect(invoke).toHaveBeenCalledWith(
      'start_screenshots',
      expect.objectContaining({ viewports: [1280], screenshotDelay: 0, chunkHeight: 100, maxRetries: 10, hideSelectors: ['#chat', '.popup'] }),
    );
  });

  it('works out folders for runs', async () => {
    expect(parentDir('E:\\runs\\example.com-1\\')).toBe('E:\\runs');
    expect(parentDir('/home/me/runs/x')).toBe('/home/me/runs');
    expect(joinPath('E:\\runs\\x\\', 'index.html')).toBe('E:\\runs\\x\\index.html');
    expect(joinPath('/runs/x', 'index.html')).toBe('/runs/x/index.html');
    expect(await newRunDir('E:\\runs', 'https://example.com/a')).toMatch(/^E:\\runs\\example\.com-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/);
    // With no folder chosen, runs go in the home folder, which sync services leave alone
    const fallback = await newRunDir('', 'https://example.com/');
    expect(fallback).toMatch(/^C:\\Users\\me\\Spinneret\\example\.com-/);
    expect(syncService(fallback)).toBeNull();
  });
});

describe('saved settings', () => {
  beforeEach(() => localStorage.clear());

  it('keeps settings between sessions, but never the password or cookies', () => {
    saveSettings({
      ...defaultSettings,
      maxPages: 42,
      outputBaseDir: 'E:\\runs',
      loginPassword: 'hunter2',
      cookies: [{ name: 'session', value: 'secret-token', domain: 'example.com' }],
    });
    const raw = localStorage.getItem('spinneret.settings.v1') ?? '';
    expect(raw).not.toContain('hunter2');
    expect(raw).not.toContain('secret-token');
    expect(loadSettings(defaultSettings)).toMatchObject({ maxPages: 42, outputBaseDir: 'E:\\runs', loginPassword: '', cookies: [] });
  });

  it('falls back to the defaults when what was saved is damaged', () => {
    localStorage.setItem('spinneret.settings.v1', '{not json');
    expect(loadSettings(defaultSettings)).toEqual(defaultSettings);
    localStorage.setItem('spinneret.settings.v1', JSON.stringify({ maxPages: 'lots', viewports: [], htmlReport: false }));
    expect(loadSettings(defaultSettings)).toEqual({ ...defaultSettings, htmlReport: false });
  });
});

describe('app state', () => {
  const urls = ['https://example.com/', 'https://example.com/blog/a', 'https://example.com/blog/b'];

  it('selects and deselects several pages at once, never an unreachable one', () => {
    let state = withPages(urls);
    state = { ...state, pages: new Map(state.pages).set('https://example.com/dead', page('https://example.com/dead', 'unreachable')) };
    state = appReducer(state, { type: 'SELECT_MANY', urls: [...urls, 'https://example.com/dead', 'https://elsewhere.test/'] });
    expect([...state.selection].sort()).toEqual([...urls].sort());
    state = appReducer(state, { type: 'DESELECT_MANY', urls: urls.slice(1) });
    expect([...state.selection]).toEqual([urls[0]]);
  });

  it('drops a page from the selection when it turns out not to open', () => {
    let state = appReducer({ ...initialState, crawlStatus: 'crawling' }, { type: 'PAGE_DISCOVERED', page: page(urls[0]) });
    expect(state.selection.has(urls[0])).toBe(true);
    state = appReducer(state, { type: 'PAGE_UNREACHABLE', url: urls[0], reason: 'net::ERR_NAME_NOT_RESOLVED' });
    expect(state.selection.size).toBe(0);
    expect(state.pages.get(urls[0])).toMatchObject({ status: 'unreachable', reason: 'net::ERR_NAME_NOT_RESOLVED' });
  });

  it('goes back to the page list after a capture with everything intact', () => {
    let state = withPages(urls, { selection: new Set(urls), outputDir: 'E:\\out' });
    state = appReducer(state, { type: 'START_SCREENSHOTS' });
    state = appReducer(state, { type: 'SCREENSHOT_COMPLETE' });
    state = appReducer(state, { type: 'BACK_TO_PAGES' });
    expect(state.screenshotStatus).toBe('idle');
    expect(state.crawlStatus).toBe('complete');
    expect(state.selection.size).toBe(3);
    expect(state.outputDir).toBe('E:\\out');
  });

  it('shows which page is being captured, then how it went', () => {
    let state = withPages(urls, { selection: new Set(urls.slice(0, 2)) });
    state = appReducer(state, { type: 'START_SCREENSHOTS' });
    expect(state.captureStartedAt).not.toBeNull();
    state = appReducer(state, { type: 'SCREENSHOT_STARTED', url: urls[0] });
    expect(state.screenshotProgress.get(urls[0])?.status).toBe('in-progress');
    state = appReducer(state, { type: 'SCREENSHOT_PROGRESS', url: urls[0], status: 'done', file: 'index.png' });
    // A late "started" must not undo a result
    state = appReducer(state, { type: 'SCREENSHOT_STARTED', url: urls[0] });
    expect(state.screenshotProgress.get(urls[0])?.status).toBe('done');
  });

  it('does not leave a page "capturing" once the run is stopped', () => {
    let state = withPages(urls, { selection: new Set(urls) });
    state = appReducer(state, { type: 'START_SCREENSHOTS' });
    state = appReducer(state, { type: 'SCREENSHOT_STARTED', url: urls[1] });
    state = appReducer(state, { type: 'SCREENSHOT_COMPLETE' });
    expect([...state.screenshotProgress.values()].map((v) => v.status)).toEqual(['pending', 'pending', 'pending']);
    expect(state.captureFinishedAt).not.toBeNull();
  });

  it('leaves an error without losing the address or the pages found', () => {
    let state = withPages(urls, { url: 'https://example.com/' });
    state = appReducer(state, { type: 'SIDECAR_ERROR', error: 'boom' });
    expect(state.crawlStatus).toBe('error');
    state = appReducer(state, { type: 'DISMISS_ERROR' });
    expect(state).toMatchObject({ crawlStatus: 'complete', screenshotStatus: 'idle', lastError: '', url: 'https://example.com/' });
    expect(state.pages.size).toBe(3);

    // With nothing found, back means back to the address box
    let empty: AppState = { ...initialState, url: 'https://exmaple.com/' };
    empty = appReducer(empty, { type: 'CRAWL_ERROR', error: 'net::ERR_NAME_NOT_RESOLVED' });
    empty = appReducer(empty, { type: 'DISMISS_ERROR' });
    expect(empty).toMatchObject({ crawlStatus: 'idle', url: 'https://exmaple.com/' });
  });

  it('keeps the address and settings for the next crawl', () => {
    const settings = { ...defaultSettings, maxPages: 7 };
    const state = appReducer(withPages(urls, { url: 'https://example.com/', settings, outputDir: 'E:\\out' }), { type: 'RESET' });
    expect(state).toMatchObject({ url: 'https://example.com/', crawlStatus: 'idle', outputDir: '' });
    expect(state.settings.maxPages).toBe(7);
    expect(state.pages.size).toBe(0);
  });

  it('ends whatever was running when the engine stops, keeping what it had done', () => {
    let state = withPages(urls, { selection: new Set(urls), crawlStatus: 'crawling', engine: { status: 'ready' } });
    state = appReducer(state, { type: 'ENGINE_LOST', error: 'The capture engine stopped unexpectedly.' });
    expect(state.engine).toEqual({ status: 'error', error: 'The capture engine stopped unexpectedly.' });
    expect(state.crawlStatus).toBe('cancelled');
    expect(state.pages.size).toBe(3);

    let capturing = appReducer(withPages(urls, { selection: new Set(urls) }), { type: 'START_SCREENSHOTS' });
    capturing = appReducer(capturing, { type: 'SCREENSHOT_PROGRESS', url: urls[0], status: 'done', file: 'a.png' });
    capturing = appReducer(capturing, { type: 'SCREENSHOT_STARTED', url: urls[1] });
    capturing = appReducer(capturing, { type: 'COMPARE_START', oldDir: 'a', newDir: 'b' });
    capturing = appReducer(capturing, { type: 'ENGINE_LOST', error: 'gone' });
    expect(capturing.screenshotStatus).toBe('complete');
    expect(capturing.screenshotProgress.get(urls[0])?.status).toBe('done');
    expect(capturing.screenshotProgress.get(urls[1])?.status).toBe('pending');
    expect(capturing.compare.status).toBe('error');

    // A crawl that had found nothing goes back to the address box
    const nothing = appReducer({ ...initialState, crawlStatus: 'crawling' }, { type: 'ENGINE_LOST', error: 'gone' });
    expect(nothing.crawlStatus).toBe('idle');
  });

  it('follows a comparison from start to result, or to its failure', () => {
    let state = appReducer(initialState, { type: 'COMPARE_START', oldDir: 'a', newDir: 'b' });
    state = appReducer(state, { type: 'COMPARE_PROGRESS', done: 3, total: 10 });
    expect(state.compare).toMatchObject({ status: 'running', done: 3, total: 10, oldDir: 'a', newDir: 'b' });
    const counts = { changed: 1, added: 0, removed: 0, unchanged: 9 };
    expect(appReducer(state, { type: 'COMPARE_DONE', reportFile: 'b\\diff-report\\index.html', counts }).compare).toMatchObject({
      status: 'done',
      counts,
    });
    expect(appReducer(state, { type: 'COMPARE_ERROR', error: 'no manifest' }).compare).toMatchObject({ status: 'error', error: 'no manifest' });
    // Progress that arrives after the end changes nothing
    const done = appReducer(state, { type: 'COMPARE_CLEAR' });
    expect(appReducer(done, { type: 'COMPARE_PROGRESS', done: 9, total: 10 }).compare.status).toBe('idle');
  });

  it('ignores a list of runs that is for a folder no longer shown', () => {
    const run = { dir: 'E:\\a\\x', name: 'x', capturedAt: '2026-11-01T00:00:00Z', host: 'example.com', pages: 1, viewports: [1280], failed: 0, hasReport: true };
    let state = appReducer(initialState, { type: 'RUNS_LOADING', dir: 'E:\\a' });
    state = appReducer(state, { type: 'RUNS_LOADING', dir: 'E:\\b' });
    state = appReducer(state, { type: 'RUNS_LOADED', dir: 'E:\\a', runs: [run] });
    expect(state.runs).toEqual([]);
    state = appReducer(state, { type: 'RUNS_LOADED', dir: 'E:\\b', runs: [run] });
    expect(state).toMatchObject({ runs: [run], runsLoading: false });
  });

  it('shows a notice and clears it', () => {
    let state = appReducer(initialState, { type: 'NOTICE', notice: { message: 'Could not open that.' } });
    expect(state.notice?.message).toBe('Could not open that.');
    state = appReducer(state, { type: 'NOTICE_CLEAR' });
    expect(state.notice).toBeNull();
  });
});

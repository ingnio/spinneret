import { describe, it, expect } from 'vitest';
import { parseCliArgs, parseDiffArgs, UsageError } from '../src/cli-args.js';

describe('parseCliArgs', () => {
  it('uses the same defaults as the app for a bare URL', () => {
    const opts = parseCliArgs(['https://example.com']);

    expect(opts.url).toBe('https://example.com/');
    expect(opts.mapOnly).toBe(false);
    expect(opts.outDir).toBeNull();
    expect(opts.crawl).toMatchObject({
      url: 'https://example.com/',
      maxDepth: null,
      maxPages: 500,
      concurrency: 5,
      headless: true,
      requestDelayMs: 0,
      maxRetries: 2,
      respectRobots: true,
      useSitemap: true,
      includeSubdomains: false,
      includePatterns: [],
      excludePatterns: [],
    });
    expect(opts.screenshot).toMatchObject({
      viewports: [1280],
      chunkHeight: null,
      screenshotDelay: 2,
      exportPdf: false,
      htmlReport: true,
      scrollBeforeCapture: true,
      captureByScreen: false,
      scrollVideo: false,
      scrollVideoSpeed: 'normal',
      hideCookieBanners: true,
      hideSelectors: [],
      clicks: [],
    });
  });

  it('maps every option onto the commands', () => {
    const opts = parseCliArgs([
      'https://example.com/docs/',
      '-o', 'shots',
      '--json', '--pdf', '--headed',
      '--max-depth', '3', '--max-pages', '50', '--concurrency', '2',
      '--delay', '250', '--retries', '0',
      '--include', '/docs/', '--include', '/api/', '--exclude', 'print',
      '--subdomains', '--no-sitemap', '--ignore-robots',
      '--viewport', '1280, 375', '--split-height', '2000', '--screenshot-delay', '0.5',
      '--hide', '#chat', '--hide', '.popup, .modal', '--click', 'Enter site', '--click', '#age-yes', '--keep-cookie-banners', '--no-scroll', '--by-screen', '--no-auto-screen', '--no-gates', '--no-report', '--video', '--video-speed', 'slow',
    ]);

    expect(opts.outDir).toBe('shots');
    expect(opts.json).toBe(true);
    expect(opts.crawl).toMatchObject({
      maxDepth: 3,
      maxPages: 50,
      concurrency: 2,
      headless: false,
      requestDelayMs: 250,
      maxRetries: 0,
      respectRobots: false,
      useSitemap: false,
      includeSubdomains: true,
      includePatterns: ['/docs/', '/api/'],
      excludePatterns: ['print'],
    });
    expect(opts.screenshot).toMatchObject({
      viewports: [1280, 375],
      chunkHeight: 2000,
      screenshotDelay: 0.5,
      exportPdf: true,
      htmlReport: false,
      headless: false,
      requestDelayMs: 250,
      maxRetries: 0,
      scrollBeforeCapture: false,
      captureByScreen: true,
      scrollVideo: true,
      scrollVideoSpeed: 'slow',
      hideCookieBanners: false,
      hideSelectors: ['#chat', '.popup, .modal'],
      clicks: ['Enter site', '#age-yes'],
    });
  });

  it('scopes cookies to the start host and keeps = in values', () => {
    const opts = parseCliArgs(['https://app.example.com/x', '--cookie', 'session=abc=def', '--cookie', 'theme=dark']);
    const expected = [
      { name: 'session', value: 'abc=def', domain: 'app.example.com' },
      { name: 'theme', value: 'dark', domain: 'app.example.com' },
    ];
    expect(opts.crawl.cookies).toEqual(expected);
    expect(opts.screenshot.cookies).toEqual(expected);
  });

  it('takes the login password from the environment only', () => {
    const args = ['https://example.com', '--login-url', 'https://example.com/login', '--login-user', 'sam'];

    expect(parseCliArgs(args, { SPINNERET_LOGIN_PASSWORD: 'test-value' }).crawl).toMatchObject({
      loginUrl: 'https://example.com/login',
      loginUsername: 'sam',
      loginPassword: 'test-value',
    });
    expect(() => parseCliArgs(args, {})).toThrow(/SPINNERET_LOGIN_PASSWORD/);
    expect(() => parseCliArgs(['https://example.com', '--login-user', 'sam'], {})).toThrow(/together/);
    expect(parseCliArgs(['https://example.com'], { SPINNERET_LOGIN_PASSWORD: 'x' }).crawl.loginPassword).toBeUndefined();
  });

  it('returns help without needing a URL', () => {
    expect(parseCliArgs(['--help']).help).toBe(true);
    expect(parseCliArgs(['-h', 'https://example.com']).help).toBe(true);
  });

  it.each([
    [[], /Missing the URL/],
    [['https://a.test', 'https://b.test'], /one URL/],
    [['example.com'], /not a valid URL/],
    [['ftp://example.com'], /Only http and https/],
    [['https://example.com', '--max-pages', '0'], /--max-pages/],
    [['https://example.com', '--max-depth', 'deep'], /--max-depth/],
    [['https://example.com', '--viewport', '1280,wide'], /--viewport/],
    [['https://example.com', '--viewport', '99999'], /7680/],
    [['https://example.com', '--screenshot-delay', '-1'], /--screenshot-delay/],
    [['https://example.com', '--cookie', 'novalue'], /name=value/],
    [['https://example.com', '--map-only', '--pdf'], /--map-only/],
    [['https://example.com', '--video', '--video-speed', 'warp'], /--video-speed/],
    [['https://example.com', '--video-speed', 'fast'], /together with --video/],
    [['https://example.com', '-q', '-v'], /cannot be combined/],
    [['https://example.com', '--bogus'], /bogus/],
  ])('rejects %j', (args, message) => {
    expect(() => parseCliArgs(args as string[])).toThrow(UsageError);
    expect(() => parseCliArgs(args as string[])).toThrow(message as RegExp);
  });
});

describe('parseDiffArgs', () => {
  it('takes the old and new folders with default threshold', () => {
    expect(parseDiffArgs(['monday', 'friday'])).toEqual({
      help: false,
      oldDir: 'monday',
      newDir: 'friday',
      outDir: null,
      threshold: 0,
      json: false,
      quiet: false,
      summaryFile: null,
      junitFile: null,
      checks: null,
    });
  });

  it('reads the threshold as a percentage', () => {
    const opts = parseDiffArgs(['a', 'b', '--threshold', '2.5', '-o', 'report', '--json', '-q']);
    expect(opts).toMatchObject({ threshold: 0.025, outDir: 'report', json: true, quiet: true });
    expect(parseDiffArgs(['a', 'b', '--threshold', '0']).threshold).toBe(0);
  });

  it.each([
    [['only-one'], /two folders/],
    [['a', 'b', 'c'], /two folders/],
    [['a', 'b', '--threshold', 'lots'], /--threshold/],
    [['a', 'b', '--threshold', '150'], /--threshold/],
    [['a', 'b', '--nope'], /nope/],
  ])('rejects %j', (args, message) => {
    expect(() => parseDiffArgs(args as string[])).toThrow(UsageError);
    expect(() => parseDiffArgs(args as string[])).toThrow(message as RegExp);
  });
});

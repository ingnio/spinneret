import { createInterface } from 'node:readline';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { parseCommand, serializeResponse, type Command, type CookieParam } from './protocol.js';
import { crawl, type CrawlDeps } from './crawl.js';
import { takeScreenshots, type ScreenshotDeps } from './screenshot.js';
import { writeRunReport } from './run-report.js';
import { installBrowser, isMissingBrowser, type SetupProgress } from './browsers.js';
import { listRuns } from './runs.js';
import { diffRuns } from './diff.js';

function emit(line: string): void {
  process.stdout.write(line + '\n');
}

let logEnabled = true;

/** The CLI silences engine logging unless --verbose is given. */
export function setLogEnabled(enabled: boolean): void {
  logEnabled = enabled;
}

function log(...args: unknown[]): void {
  if (logEnabled) console.error('[sidecar]', ...args);
}

let activeCrawlAbort: AbortController | null = null;
let activeScreenshotAbort: AbortController | null = null;
let browser: Browser | null = null;
let context: BrowserContext | null = null;
let currentHeadless: boolean = true;

// Derive a UA string that matches the bundled Chromium version exactly.
// Playwright's default UA contains "HeadlessChrome" when running headless,
// which is an obvious bot signal — we replace it with the regular "Chrome"
// token while keeping the real version number, so UA and Sec-CH-UA Client
// Hints stay in sync with the actual binary.
function buildUserAgent(b: Browser): string {
  const version = b.version(); // e.g. "131.0.6778.85"
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`;
}

/**
 * Makes sure a browser is running in the wanted mode. Returns true when it
 * had to do something (start, or download and start), having reported each
 * step through `onSetup` so the app can show what it is waiting for.
 */
async function ensureBrowser(headless: boolean, onSetup?: (progress: SetupProgress) => void): Promise<boolean> {
  if (browser && headless === currentHeadless) return false;

  // Close existing browser if headless mode changed
  if (browser) {
    log(`Switching browser mode: headless=${headless}`);
    if (context) await context.close();
    await browser.close();
    browser = null;
    context = null;
  }

  onSetup?.({ stage: 'starting' });
  try {
    browser = await chromium.launch({ headless });
  } catch (err) {
    if (!isMissingBrowser(err)) throw err;
    // First run, or first use of the visible browser: fetch it, then start it
    const kind = headless ? 'chromium-headless-shell' : 'chromium';
    log(`Browser not installed; downloading ${kind}...`);
    await installBrowser(kind, (progress) => onSetup?.(progress));
    log('Browser downloaded.');
    onSetup?.({ stage: 'starting' });
    browser = await chromium.launch({ headless });
  }
  const started = browser;
  started.on('disconnected', () => {
    if (browser !== started) return;
    log('Browser closed or crashed; it will be started again when next needed.');
    browser = null;
    context = null;
  });
  const userAgent = buildUserAgent(browser);
  context = await browser.newContext({
    userAgent,
    viewport: { width: 1280, height: 800 },
    locale: 'en-US',
  });
  currentHeadless = headless;
  log(`Browser initialized (headless=${headless}, ua=${userAgent}).`);
  return true;
}

/** Runs ensureBrowser, relaying its progress and a final "ready" to the caller. */
async function ensureBrowserReporting(headless: boolean, id: string, send: (json: string) => void): Promise<void> {
  const worked = await ensureBrowser(headless, (progress) =>
    send(serializeResponse({ id, type: 'setup-progress', ...progress })),
  );
  if (worked) send(serializeResponse({ id, type: 'setup-complete' }));
}

async function performLogin(loginUrl: string, username: string, password: string): Promise<void> {
  if (!context) return;

  const page = await context.newPage();
  try {
    log(`Logging in at ${loginUrl}...`);
    await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });

    // Find username field — try common selectors in priority order
    const usernameSelectors = [
      'input[name="email"]',
      'input[type="email"]',
      'input[name="username"]',
      'input[name="user"]',
      'input[name="login"]',
      'input[type="text"]:not([name="password"])',
    ];

    let usernameField = null;
    for (const sel of usernameSelectors) {
      usernameField = await page.$(sel);
      if (usernameField) break;
    }

    if (!usernameField) {
      throw new Error('Could not find username/email field on login page');
    }

    // Find password field
    const passwordField = await page.$('input[type="password"]');
    if (!passwordField) {
      throw new Error('Could not find password field on login page');
    }

    // Fill credentials
    await usernameField.fill(username);
    await passwordField.fill(password);

    // Submit — try clicking a submit button, fall back to pressing Enter
    const submitButton = await page.$(
      'button[type="submit"], input[type="submit"], button:has-text("Log in"), button:has-text("Sign in"), button:has-text("Login"), button:has-text("Submit")',
    );

    const currentUrl = page.url();

    if (submitButton) {
      await submitButton.click();
    } else {
      await passwordField.press('Enter');
    }

    // Wait for navigation away from login page
    try {
      await page.waitForURL((url) => url.href !== currentUrl, { timeout: 15_000 });
    } catch {
      // Some logins stay on same URL (SPA) — just wait for load below
    }
    await page.waitForLoadState('load', { timeout: 15_000 });
    log(`Login completed. Current URL: ${page.url()}`);
  } finally {
    await page.close();
  }
}

async function applyCookies(cookies: CookieParam[]): Promise<void> {
  if (!context || cookies.length === 0) return;
  await context.addCookies(
    cookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path ?? '/',
    })),
  );
  log(`Applied ${cookies.length} cookie(s)`);
}

// Fetch robots.txt through the browser context so it shares the session's
// cookies and user agent. A missing file (4xx) or a failed request means the
// site publishes no rules.
async function fetchRobots(origin: string): Promise<string | null> {
  if (!context) return null;
  try {
    const response = await context.request.get(`${origin}/robots.txt`, { timeout: 10_000 });
    if (!response.ok()) {
      log(`robots.txt: HTTP ${response.status()} — no rules applied`);
      return null;
    }
    return await response.text();
  } catch (err) {
    log('robots.txt fetch failed — no rules applied:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

// Sitemaps can be large and are often gzipped on disk (sitemap.xml.gz), which
// the HTTP layer does not unpack because it isn't a transfer encoding.
const MAX_SITEMAP_BYTES = 50 * 1024 * 1024;

async function fetchSitemap(url: string): Promise<string | null> {
  if (!context) return null;
  try {
    const response = await context.request.get(url, { timeout: 15_000 });
    if (!response.ok()) return null;
    let body = await response.body();
    if (body.length >= 2 && body[0] === 0x1f && body[1] === 0x8b) {
      body = gunzipSync(body, { maxOutputLength: MAX_SITEMAP_BYTES });
    }
    if (body.length > MAX_SITEMAP_BYTES) return null;
    return body.toString('utf8');
  } catch (err) {
    log(`sitemap fetch failed (${url}):`, err instanceof Error ? err.message : String(err));
    return null;
  }
}

function getCrawlDeps(): CrawlDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { newPage: () => context!.newPage() as any, fetchRobots, fetchSitemap };
}

function getScreenshotDeps(outputDir: string): ScreenshotDeps {
  let existingFiles: Set<string>;
  try {
    existingFiles = new Set(readdirSync(outputDir));
  } catch {
    existingFiles = new Set();
  }
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    newPage: () => context!.newPage() as any,
    writeFile: (path: string, data: Buffer) => writeFile(path, data),
    ensureDir: (dir: string) => mkdir(dir, { recursive: true }).then(() => {}),
    existingFiles,
    manifest: {
      read: (path: string) => readFile(path, 'utf8').catch(() => null),
      write: (path: string, text: string) => writeFile(path, text, 'utf8'),
    },
    writeReport: writeRunReport,
  };
}

/** Closes the browser. Safe to call more than once. */
export async function shutdown(): Promise<void> {
  const openContext = context;
  const openBrowser = browser;
  context = null;
  browser = null;
  try {
    if (openContext) await openContext.close();
    if (openBrowser) await openBrowser.close();
  } catch {
    // Already closed or crashed — nothing left to release
  }
}

export async function handleCommand(
  cmd: Command,
  send: (json: string) => void,
  deps?: { crawlDeps?: CrawlDeps; screenshotDeps?: (outputDir: string) => ScreenshotDeps },
): Promise<void> {
  switch (cmd.type) {
    case 'ping':
      send(serializeResponse({ id: cmd.id, type: 'pong' }));
      break;

    case 'prepare':
      try {
        await ensureBrowser(cmd.headless !== false, (progress) =>
          send(serializeResponse({ id: cmd.id, type: 'setup-progress', ...progress })),
        );
        send(serializeResponse({ id: cmd.id, type: 'setup-complete' }));
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        log('Browser setup failed:', error);
        send(serializeResponse({ id: cmd.id, type: 'error', error }));
      }
      break;

    case 'crawl': {
      if (!deps?.crawlDeps) {
        log(`Crawl headless=${cmd.headless}`);
        await ensureBrowserReporting(cmd.headless !== false, cmd.id, send);
        await applyCookies(cmd.cookies);
        if (cmd.loginUrl && cmd.loginUsername && cmd.loginPassword) {
          try {
            await performLogin(cmd.loginUrl, cmd.loginUsername, cmd.loginPassword);
          } catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            log('Login failed:', error);
            send(serializeResponse({ id: cmd.id, type: 'error', error: `Login failed: ${error}` }));
            return;
          }
        }
      }
      const crawlDeps = deps?.crawlDeps ?? getCrawlDeps();
      if (!context && !deps?.crawlDeps) {
        send(serializeResponse({ id: cmd.id, type: 'error', error: 'Browser not initialized' }));
        return;
      }
      activeCrawlAbort = new AbortController();
      try {
        await crawl(cmd, send, crawlDeps, activeCrawlAbort.signal);
      } finally {
        activeCrawlAbort = null;
      }
      break;
    }

    case 'cancel-crawl':
      // Nothing to stop means it finished a moment ago, which is what was wanted
      activeCrawlAbort?.abort();
      break;

    case 'screenshot': {
      if (!deps?.screenshotDeps) {
        await ensureBrowserReporting(cmd.headless !== false, cmd.id, send);
        await applyCookies(cmd.cookies);
      }
      const screenshotDeps = deps?.screenshotDeps
        ? deps.screenshotDeps(cmd.outputDir)
        : getScreenshotDeps(cmd.outputDir);
      if (!context && !deps?.screenshotDeps) {
        send(serializeResponse({ id: cmd.id, type: 'error', error: 'Browser not initialized' }));
        return;
      }
      activeScreenshotAbort = new AbortController();
      try {
        await takeScreenshots(cmd, send, screenshotDeps, activeScreenshotAbort.signal);
      } finally {
        activeScreenshotAbort = null;
      }
      break;
    }

    // Neither of these needs the browser: they read and compare files on disk
    case 'list-runs':
      send(serializeResponse({ id: cmd.id, type: 'runs', dir: cmd.dir, runs: await listRuns(cmd.dir) }));
      break;

    case 'diff':
      try {
        const result = await diffRuns({
          oldDir: cmd.oldDir,
          newDir: cmd.newDir,
          onProgress: (done, total) => send(serializeResponse({ id: cmd.id, type: 'diff-progress', done, total })),
        });
        // Counted in pages, as a person would: a page that changed at any
        // width is one changed page, however many widths were captured
        const byUrl = new Map<string, Set<string>>();
        for (const page of result.pages) {
          byUrl.set(page.url, (byUrl.get(page.url) ?? new Set()).add(page.status));
        }
        const pages = { changed: 0, added: 0, removed: 0, unchanged: 0 };
        for (const statuses of byUrl.values()) {
          pages[statuses.size === 1 ? ([...statuses][0] as keyof typeof pages) : 'changed']++;
        }
        send(serializeResponse({ id: cmd.id, type: 'diff-complete', reportFile: result.reportFile, ...pages }));
      } catch (err) {
        send(serializeResponse({ id: cmd.id, type: 'error', error: err instanceof Error ? err.message : String(err) }));
      }
      break;

    case 'cancel-screenshots':
      activeScreenshotAbort?.abort();
      break;
  }
}

if (process.env.SPINNERET_SIDECAR_MAIN === '1') {
  // The browser is started on request (the "prepare" command), not here, so
  // the app can show its window and report progress straight away.
  log('Sidecar ready.');

  const rl = createInterface({ input: process.stdin, terminal: false });

  rl.on('line', async (line: string) => {
    if (!line.trim()) return;
    // The failure is reported against the command that caused it, so the app
    // can show it where that command was asked for
    let id = 'unknown';
    try {
      const cmd = parseCommand(line);
      id = cmd.id;
      log('Received command:', cmd.type, cmd.id);
      await handleCommand(cmd, emit);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      log('Error processing command:', error);
      activeCrawlAbort = null;
      activeScreenshotAbort = null;
      emit(serializeResponse({ id, type: 'error', error }));
    }
  });

  // A stray failure in the background must not take the whole engine down:
  // log it and carry on, so the app stays usable
  process.on('unhandledRejection', (reason) => {
    log('Unhandled rejection:', reason instanceof Error ? (reason.stack ?? reason.message) : String(reason));
  });
  process.on('uncaughtException', (err) => {
    log('Uncaught exception:', err.stack ?? err.message);
  });

  rl.on('close', async () => {
    log('stdin closed, cleaning up...');
    await shutdown();
    log('Browser closed, exiting.');
    process.exit(0);
  });
}

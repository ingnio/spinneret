import { createInterface } from 'node:readline';
import { writeFile, mkdir } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { parseCommand, serializeResponse, type Command } from './protocol.js';
import { crawl, type CrawlDeps } from './crawl.js';
import { takeScreenshots, type ScreenshotDeps } from './screenshot.js';

function emit(line: string): void {
  process.stdout.write(line + '\n');
}

function log(...args: unknown[]): void {
  console.error('[sidecar]', ...args);
}

let activeCrawlAbort: AbortController | null = null;
let browser: Browser | null = null;
let context: BrowserContext | null = null;

function getCrawlDeps(): CrawlDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { newPage: () => context!.newPage() as any };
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
  };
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

    case 'crawl': {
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
      if (activeCrawlAbort) {
        activeCrawlAbort.abort();
      } else {
        send(serializeResponse({ id: cmd.id, type: 'error', error: 'No active crawl to cancel' }));
      }
      break;

    case 'screenshot': {
      const screenshotDeps = deps?.screenshotDeps
        ? deps.screenshotDeps(cmd.outputDir)
        : getScreenshotDeps(cmd.outputDir);
      if (!context && !deps?.screenshotDeps) {
        send(serializeResponse({ id: cmd.id, type: 'error', error: 'Browser not initialized' }));
        return;
      }
      await takeScreenshots(cmd, send, screenshotDeps);
      break;
    }
  }
}

if (process.env.SPINNERET_SIDECAR_MAIN === '1') {
  log('Sidecar starting...');

  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 },
    locale: 'en-US',
  });
  log('Browser initialized.');

  const rl = createInterface({ input: process.stdin, terminal: false });

  rl.on('line', async (line: string) => {
    if (!line.trim()) return;
    try {
      const cmd = parseCommand(line);
      log('Received command:', cmd.type, cmd.id);
      await handleCommand(cmd, emit);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      log('Error processing command:', error);
      emit(serializeResponse({ id: 'unknown', type: 'error', error }));
    }
  });

  rl.on('close', async () => {
    log('stdin closed, cleaning up...');
    if (context) await context.close();
    if (browser) await browser.close();
    log('Browser closed, exiting.');
    process.exit(0);
  });
}

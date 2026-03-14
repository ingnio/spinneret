import { createInterface } from 'node:readline';
import { parseCommand, serializeResponse, type Command } from './protocol.js';
import { crawl, type CrawlDeps } from './crawl.js';

function emit(line: string): void {
  process.stdout.write(line + '\n');
}

function log(...args: unknown[]): void {
  console.error('[sidecar]', ...args);
}

// Track active crawl for cancellation
let activeCrawlAbort: AbortController | null = null;

export function createBrowserDeps(context: { newPage: () => Promise<any> }): CrawlDeps {
  return { newPage: () => context.newPage() };
}

export async function handleCommand(
  cmd: Command,
  send: (json: string) => void,
  deps?: { crawlDeps?: CrawlDeps },
): Promise<void> {
  switch (cmd.type) {
    case 'ping':
      send(serializeResponse({ id: cmd.id, type: 'pong' }));
      break;

    case 'crawl': {
      if (!deps?.crawlDeps) {
        send(serializeResponse({ id: cmd.id, type: 'error', error: 'Browser not initialized' }));
        return;
      }
      activeCrawlAbort = new AbortController();
      try {
        await crawl(cmd, send, deps.crawlDeps, activeCrawlAbort.signal);
      } finally {
        activeCrawlAbort = null;
      }
      break;
    }

    case 'cancel-crawl':
      // Only signal abort — the crawl function itself emits crawl-complete
      // with the accurate count when it detects the abort signal.
      if (activeCrawlAbort) {
        activeCrawlAbort.abort();
      } else {
        send(serializeResponse({ id: cmd.id, type: 'error', error: 'No active crawl to cancel' }));
      }
      break;

    case 'screenshot':
      // Stub — implemented in Task 9
      send(serializeResponse({ id: cmd.id, type: 'error', error: 'Screenshot not yet implemented' }));
      break;
  }
}

if (process.env.SPINNERET_SIDECAR_MAIN === '1') {
  log('Sidecar starting...');

  // In production, we'd initialize Playwright here:
  // const browser = await chromium.launch();
  // const context = await browser.newContext();
  // const deps = { crawlDeps: createBrowserDeps(context) };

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

  rl.on('close', () => {
    log('stdin closed, exiting.');
    process.exit(0);
  });
}

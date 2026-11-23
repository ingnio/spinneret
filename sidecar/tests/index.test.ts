import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleCommand } from '../src/index.js';
import type { CrawlCommand, CancelCrawlCommand, PingCommand, ScreenshotCommand } from '../src/protocol.js';

describe('handleCommand', () => {
  let emitted: string[];
  let emit: (json: string) => void;

  beforeEach(() => {
    emitted = [];
    emit = (json: string) => emitted.push(json);
  });

  it('responds to ping with pong', async () => {
    const cmd: PingCommand = { id: 'health-1', type: 'ping' };
    await handleCommand(cmd, emit);
    expect(emitted).toHaveLength(1);
    expect(JSON.parse(emitted[0])).toEqual({ id: 'health-1', type: 'pong' });
  });

  it('delegates crawl to deps when provided', async () => {
    const crawlDeps = {
      newPage: vi.fn().mockImplementation(async () => ({
        goto: vi.fn().mockResolvedValue({ status: () => 200 }),
        url: vi.fn().mockReturnValue('https://example.com'),
        $$eval: vi.fn().mockResolvedValue([]),
        close: vi.fn().mockResolvedValue(undefined),
      })),
    };
    const cmd: CrawlCommand = {
      id: 'req-1', type: 'crawl', url: 'https://example.com',
      maxDepth: null, maxPages: 100, concurrency: 5, cookies: [],
    };
    await handleCommand(cmd, emit, { crawlDeps });
    const msgs = emitted.map((e) => JSON.parse(e));
    const complete = msgs.find((m: any) => m.type === 'crawl-complete');
    expect(complete).toBeDefined();
  });

  it('delegates screenshot to deps when provided', async () => {
    const screenshotDeps = () => ({
      newPage: vi.fn().mockImplementation(async () => ({
        setViewportSize: vi.fn().mockResolvedValue(undefined),
        goto: vi.fn().mockResolvedValue({ status: () => 200 }),
        screenshot: vi.fn().mockResolvedValue(Buffer.from('fake')),
        close: vi.fn().mockResolvedValue(undefined),
      })),
      writeFile: vi.fn().mockResolvedValue(undefined),
      ensureDir: vi.fn().mockResolvedValue(undefined),
      existingFiles: new Set<string>(),
    });
    const cmd: ScreenshotCommand = {
      id: 'req-2', type: 'screenshot',
      urls: ['https://example.com/about'],
      outputDir: '/tmp/output', cookies: [],
    };
    await handleCommand(cmd, emit, { screenshotDeps });
    const msgs = emitted.map((e) => JSON.parse(e));
    const complete = msgs.find((m: any) => m.type === 'screenshot-complete');
    expect(complete).toBeDefined();
  });

  it('treats stopping when nothing is running as already done, not as an error', async () => {
    // Happens when Stop is clicked just as the work finishes by itself
    const cmd: CancelCrawlCommand = { id: 'req-1', type: 'cancel-crawl' };
    await handleCommand(cmd, emit);
    await handleCommand({ id: 'req-2', type: 'cancel-screenshots' }, emit);
    expect(emitted).toEqual([]);
  });
});

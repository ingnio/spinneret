import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleCommand } from '../src/index.js';
import type { PingCommand, CrawlCommand, CancelCrawlCommand, ScreenshotCommand } from '../src/protocol.js';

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

  it('returns error for crawl when no deps or browser', async () => {
    const cmd: CrawlCommand = {
      id: 'req-1', type: 'crawl', url: 'https://example.com',
      maxDepth: null, maxPages: 100, concurrency: 5, cookies: [],
    };
    await handleCommand(cmd, emit);
    const msg = JSON.parse(emitted[0]);
    expect(msg.type).toBe('error');
    expect(msg.error).toContain('Browser not initialized');
  });

  it('returns error for screenshot when no deps or browser', async () => {
    const cmd: ScreenshotCommand = {
      id: 'req-2', type: 'screenshot',
      urls: ['https://example.com/about'],
      outputDir: '/tmp/output', cookies: [],
    };
    await handleCommand(cmd, emit);
    const msg = JSON.parse(emitted[0]);
    expect(msg.type).toBe('error');
    expect(msg.error).toContain('Browser not initialized');
  });

  it('returns error for cancel-crawl when no crawl is active', async () => {
    const cmd: CancelCrawlCommand = { id: 'req-1', type: 'cancel-crawl' };
    await handleCommand(cmd, emit);
    const msg = JSON.parse(emitted[0]);
    expect(msg.type).toBe('error');
    expect(msg.error).toContain('No active crawl');
  });
});

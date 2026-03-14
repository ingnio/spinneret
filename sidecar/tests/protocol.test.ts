import { describe, it, expect } from 'vitest';
import {
  parseCommand,
  serializeResponse,
  type CrawlCommand,
  type ScreenshotCommand,
  type PingCommand,
  type CancelCrawlCommand,
  type PageDiscoveredResponse,
  type CrawlCompleteResponse,
  type ErrorResponse,
} from '../src/protocol.js';

describe('parseCommand', () => {
  it('parses a valid crawl command', () => {
    const input = JSON.stringify({
      id: 'req-1',
      type: 'crawl',
      url: 'https://example.com',
      maxDepth: 3,
      maxPages: 500,
      concurrency: 5,
      cookies: [],
    });
    const cmd = parseCommand(input);
    expect(cmd).toEqual({
      id: 'req-1',
      type: 'crawl',
      url: 'https://example.com',
      maxDepth: 3,
      maxPages: 500,
      concurrency: 5,
      cookies: [],
    });
  });

  it('parses a crawl command with null maxDepth (unlimited)', () => {
    const input = JSON.stringify({
      id: 'req-1',
      type: 'crawl',
      url: 'https://example.com',
      maxDepth: null,
      maxPages: 500,
      concurrency: 5,
      cookies: [],
    });
    const cmd = parseCommand(input) as CrawlCommand;
    expect(cmd.maxDepth).toBeNull();
  });

  it('parses a screenshot command', () => {
    const input = JSON.stringify({
      id: 'req-2',
      type: 'screenshot',
      urls: ['https://example.com/about'],
      outputDir: '/tmp/output',
      cookies: [],
    });
    const cmd = parseCommand(input) as ScreenshotCommand;
    expect(cmd.type).toBe('screenshot');
    expect(cmd.urls).toEqual(['https://example.com/about']);
    expect(cmd.outputDir).toBe('/tmp/output');
  });

  it('parses a ping command', () => {
    const input = JSON.stringify({ id: 'health-1', type: 'ping' });
    const cmd = parseCommand(input) as PingCommand;
    expect(cmd.type).toBe('ping');
    expect(cmd.id).toBe('health-1');
  });

  it('parses a cancel-crawl command', () => {
    const input = JSON.stringify({ id: 'req-1', type: 'cancel-crawl' });
    const cmd = parseCommand(input) as CancelCrawlCommand;
    expect(cmd.type).toBe('cancel-crawl');
  });

  it('throws on invalid JSON', () => {
    expect(() => parseCommand('not json')).toThrow();
  });

  it('throws on unknown command type', () => {
    const input = JSON.stringify({ id: 'x', type: 'unknown' });
    expect(() => parseCommand(input)).toThrow('Unknown command type: unknown');
  });

  it('parses crawl command with cookies', () => {
    const input = JSON.stringify({
      id: 'req-1',
      type: 'crawl',
      url: 'https://example.com',
      maxDepth: null,
      maxPages: 100,
      concurrency: 3,
      cookies: [
        { name: 'session', value: 'abc123', domain: 'example.com', path: '/' },
        { name: 'token', value: 'xyz', domain: 'example.com' },
      ],
    });
    const cmd = parseCommand(input) as CrawlCommand;
    expect(cmd.cookies).toHaveLength(2);
    expect(cmd.cookies[0]).toEqual({
      name: 'session',
      value: 'abc123',
      domain: 'example.com',
      path: '/',
    });
    expect(cmd.cookies[1].path).toBeUndefined();
  });
});

describe('serializeResponse', () => {
  it('serializes a page-discovered response to JSON string', () => {
    const response: PageDiscoveredResponse = {
      id: 'req-1',
      type: 'page-discovered',
      url: 'https://example.com/about',
      depth: 1,
      parentUrl: 'https://example.com',
    };
    const result = serializeResponse(response);
    expect(result).toBe(JSON.stringify(response));
    expect(result).not.toContain('\n');
  });

  it('serializes a crawl-complete response', () => {
    const response: CrawlCompleteResponse = {
      id: 'req-1',
      type: 'crawl-complete',
      total: 42,
      stoppedEarly: false,
    };
    const result = serializeResponse(response);
    const parsed = JSON.parse(result);
    expect(parsed.total).toBe(42);
    expect(parsed.stoppedEarly).toBe(false);
  });

  it('serializes an error response', () => {
    const response: ErrorResponse = {
      id: 'req-1',
      type: 'error',
      error: 'Something went wrong',
    };
    const result = serializeResponse(response);
    const parsed = JSON.parse(result);
    expect(parsed.type).toBe('error');
    expect(parsed.error).toBe('Something went wrong');
  });
});

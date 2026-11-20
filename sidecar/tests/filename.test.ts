import { describe, it, expect } from 'vitest';
import { urlToFilename, urlToFilenameDeduped } from '../src/filename.js';

describe('urlToFilename', () => {
  it('converts root path to index', () => {
    expect(urlToFilename('https://example.com/')).toBe('index');
    expect(urlToFilename('https://example.com')).toBe('index');
  });

  it('joins path segments with hyphens', () => {
    expect(urlToFilename('https://example.com/about/our-team')).toBe('about-our-team');
  });

  it('handles single path segment', () => {
    expect(urlToFilename('https://example.com/about')).toBe('about');
  });

  it('strips query parameters and fragments', () => {
    expect(urlToFilename('https://example.com/about?ref=1#top')).toBe('about');
  });

  it('replaces invalid filesystem characters with _', () => {
    expect(urlToFilename('https://example.com/page<1>:2')).toBe('page_1__2');
  });

  it('handles Windows reserved names by appending _', () => {
    expect(urlToFilename('https://example.com/CON')).toBe('CON_');
    expect(urlToFilename('https://example.com/prn')).toBe('prn_');
    expect(urlToFilename('https://example.com/AUX')).toBe('AUX_');
    expect(urlToFilename('https://example.com/NUL')).toBe('NUL_');
    expect(urlToFilename('https://example.com/COM1')).toBe('COM1_');
    expect(urlToFilename('https://example.com/LPT9')).toBe('LPT9_');
  });

  it('truncates to 150 characters', () => {
    const longPath = '/' + 'a'.repeat(200);
    const result = urlToFilename(`https://example.com${longPath}`);
    expect(result.length).toBeLessThanOrEqual(150);
  });

  it('handles trailing slash', () => {
    expect(urlToFilename('https://example.com/about/')).toBe('about');
  });
});

describe('urlToFilenameDeduped', () => {
  it('returns base filename when no collision', () => {
    const used = new Set<string>();
    expect(urlToFilenameDeduped('https://example.com/about', used)).toBe('about.png');
    expect(used.has('about.png')).toBe(true);
  });

  it('appends -2 on first collision', () => {
    const used = new Set(['about.png']);
    expect(urlToFilenameDeduped('https://example.com/about', used)).toBe('about-2.png');
    expect(used.has('about-2.png')).toBe(true);
  });

  it('appends -3 on second collision', () => {
    const used = new Set(['about.png', 'about-2.png']);
    expect(urlToFilenameDeduped('https://example.com/about', used)).toBe('about-3.png');
  });

  it('tracks all generated names to prevent future collisions', () => {
    const used = new Set<string>();
    const first = urlToFilenameDeduped('https://example.com/about', used);
    const second = urlToFilenameDeduped('https://example.com/about', used);
    expect(first).toBe('about.png');
    expect(second).toBe('about-2.png');
  });
});

describe('host-prefixed filenames', () => {
  it('prefixes the host when asked', () => {
    expect(urlToFilename('https://docs.example.com/guide/intro', true)).toBe('docs.example.com-guide-intro');
    expect(urlToFilename('https://Example.com/', true)).toBe('example.com-index');
  });

  it('makes a port safe for filenames', () => {
    expect(urlToFilename('http://docs.localhost:8765/about', true)).toBe('docs.localhost_8765-about');
  });

  it('keeps the same path on two hosts apart', () => {
    const used = new Set<string>();
    expect(urlToFilenameDeduped('https://example.com/about', used, true)).toBe('example.com-about.png');
    expect(urlToFilenameDeduped('https://blog.example.com/about', used, true)).toBe('blog.example.com-about.png');
  });
});

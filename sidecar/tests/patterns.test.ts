import { describe, it, expect } from 'vitest';
import { createUrlFilter } from '../src/patterns.js';

const u = (path: string) => `https://example.com${path}`;

describe('createUrlFilter', () => {
  it('allows everything and reports inactive when no patterns are set', () => {
    const filter = createUrlFilter([], ['  ']);
    expect(filter.active).toBe(false);
    expect(filter.allows(u('/anything'))).toBe(true);
    expect(createUrlFilter().allows(u('/x'))).toBe(true);
  });

  it('include patterns starting with / match from the start of the path', () => {
    const filter = createUrlFilter(['/docs/']);
    expect(filter.active).toBe(true);
    expect(filter.allows(u('/docs/intro'))).toBe(true);
    expect(filter.allows(u('/blog/docs/intro'))).toBe(false);
    expect(filter.allows(u('/'))).toBe(false);
  });

  it('patterns without a leading / match anywhere', () => {
    const filter = createUrlFilter([], ['print', '?page=']);
    expect(filter.allows(u('/article/print'))).toBe(false);
    expect(filter.allows(u('/list?page=2'))).toBe(false);
    expect(filter.allows(u('/article'))).toBe(true);
  });

  it('supports * wildcards and a trailing $ anchor', () => {
    const filter = createUrlFilter(['/*/guide*'], ['.html$']);
    expect(filter.allows(u('/en/guide-start'))).toBe(true);
    expect(filter.allows(u('/en/guide.html'))).toBe(false);
    expect(filter.allows(u('/en/guide.html?x=1'))).toBe(true);
    expect(filter.allows(u('/guide'))).toBe(false);
  });

  it('exclude wins over include', () => {
    const filter = createUrlFilter(['/docs/'], ['/docs/archive/']);
    expect(filter.allows(u('/docs/intro'))).toBe(true);
    expect(filter.allows(u('/docs/archive/2019'))).toBe(false);
  });

  it('matches any of several include patterns', () => {
    const filter = createUrlFilter(['/docs/', '/api/']);
    expect(filter.allows(u('/api/v1'))).toBe(true);
    expect(filter.allows(u('/pricing'))).toBe(false);
  });

  it('is case-insensitive and treats regex characters literally', () => {
    const filter = createUrlFilter(['/Docs/(v1)']);
    expect(filter.allows(u('/docs/(v1)/intro'))).toBe(true);
    expect(filter.allows(u('/docs/v1/intro'))).toBe(false);
  });

  it('matches against the query string', () => {
    const filter = createUrlFilter([], ['utm_']);
    expect(filter.allows(u('/page?utm_source=x'))).toBe(false);
    expect(filter.allows(u('/page'))).toBe(true);
  });

  it('rejects unparseable URLs when a filter is active', () => {
    expect(createUrlFilter(['/docs/']).allows('not a url')).toBe(false);
  });
});

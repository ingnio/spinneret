import { describe, it, expect } from 'vitest';
import { canonicalizeUrl, isInScope, isSameOrigin, shouldSkipUrl } from '../src/url.js';

describe('canonicalizeUrl', () => {
  it('returns the URL unchanged when already canonical', () => {
    expect(canonicalizeUrl('https://example.com/about')).toBe('https://example.com/about');
  });

  it('strips fragment', () => {
    expect(canonicalizeUrl('https://example.com/about#section')).toBe('https://example.com/about');
  });

  it('strips query parameters', () => {
    expect(canonicalizeUrl('https://example.com/about?ref=home&utm=123')).toBe('https://example.com/about');
  });

  it('strips both query and fragment', () => {
    expect(canonicalizeUrl('https://example.com/page?a=1#top')).toBe('https://example.com/page');
  });

  it('removes trailing slash on paths', () => {
    expect(canonicalizeUrl('https://example.com/about/')).toBe('https://example.com/about');
  });

  it('preserves root path as /', () => {
    expect(canonicalizeUrl('https://example.com/')).toBe('https://example.com/');
    expect(canonicalizeUrl('https://example.com')).toBe('https://example.com/');
  });

  it('lowercases host', () => {
    expect(canonicalizeUrl('https://Example.COM/About')).toBe('https://example.com/About');
  });

  it('strips default port 443 for https', () => {
    expect(canonicalizeUrl('https://example.com:443/about')).toBe('https://example.com/about');
  });

  it('strips default port 80 for http', () => {
    expect(canonicalizeUrl('http://example.com:80/about')).toBe('http://example.com/about');
  });

  it('preserves non-default ports', () => {
    expect(canonicalizeUrl('https://example.com:8080/about')).toBe('https://example.com:8080/about');
  });

  it('handles paths with multiple segments', () => {
    expect(canonicalizeUrl('https://example.com/a/b/c/')).toBe('https://example.com/a/b/c');
  });
});

describe('isSameOrigin', () => {
  const seed = 'https://example.com/';

  it('returns true for same origin', () => {
    expect(isSameOrigin('https://example.com/about', seed)).toBe(true);
  });

  it('returns false for different host', () => {
    expect(isSameOrigin('https://other.com/about', seed)).toBe(false);
  });

  it('returns false for subdomain', () => {
    expect(isSameOrigin('https://blog.example.com/about', seed)).toBe(false);
  });

  it('returns false for different scheme', () => {
    expect(isSameOrigin('http://example.com/about', seed)).toBe(false);
  });

  it('returns false for different port', () => {
    expect(isSameOrigin('https://example.com:8080/about', seed)).toBe(false);
  });

  it('handles seed with non-default port', () => {
    const seedWithPort = 'https://example.com:8080/';
    expect(isSameOrigin('https://example.com:8080/about', seedWithPort)).toBe(true);
    expect(isSameOrigin('https://example.com/about', seedWithPort)).toBe(false);
  });
});

describe('shouldSkipUrl', () => {
  it('skips mailto links', () => {
    expect(shouldSkipUrl('mailto:user@example.com')).toBe(true);
  });

  it('skips tel links', () => {
    expect(shouldSkipUrl('tel:+1234567890')).toBe(true);
  });

  it('skips fragment-only links', () => {
    expect(shouldSkipUrl('#section')).toBe(true);
  });

  it('skips common asset extensions', () => {
    expect(shouldSkipUrl('https://example.com/logo.png')).toBe(true);
    expect(shouldSkipUrl('https://example.com/style.css')).toBe(true);
    expect(shouldSkipUrl('https://example.com/app.js')).toBe(true);
    expect(shouldSkipUrl('https://example.com/doc.pdf')).toBe(true);
    expect(shouldSkipUrl('https://example.com/photo.jpg')).toBe(true);
    expect(shouldSkipUrl('https://example.com/photo.jpeg')).toBe(true);
    expect(shouldSkipUrl('https://example.com/icon.gif')).toBe(true);
    expect(shouldSkipUrl('https://example.com/icon.svg')).toBe(true);
    expect(shouldSkipUrl('https://example.com/font.woff')).toBe(true);
    expect(shouldSkipUrl('https://example.com/font.woff2')).toBe(true);
  });

  it('does not skip normal page URLs', () => {
    expect(shouldSkipUrl('https://example.com/about')).toBe(false);
    expect(shouldSkipUrl('https://example.com/products/widget')).toBe(false);
  });

  it('skips javascript: links', () => {
    expect(shouldSkipUrl('javascript:void(0)')).toBe(true);
  });
});

describe('isInScope', () => {
  const seed = 'https://example.com/';

  it('matches only the seed origin when subdomains are off', () => {
    expect(isInScope('https://example.com/about', seed, false)).toBe(true);
    expect(isInScope('https://blog.example.com/about', seed, false)).toBe(false);
  });

  it('includes subdomains at any depth when on', () => {
    expect(isInScope('https://blog.example.com/about', seed, true)).toBe(true);
    expect(isInScope('https://a.b.example.com/', seed, true)).toBe(true);
    expect(isInScope('https://example.com/about', seed, true)).toBe(true);
  });

  it('does not match lookalike or unrelated hosts', () => {
    expect(isInScope('https://notexample.com/', seed, true)).toBe(false);
    expect(isInScope('https://example.com.evil.test/', seed, true)).toBe(false);
    expect(isInScope('https://other.com/', seed, true)).toBe(false);
  });

  it('ignores a leading www on the seed', () => {
    const wwwSeed = 'https://www.example.com/';
    expect(isInScope('https://example.com/', wwwSeed, true)).toBe(true);
    expect(isInScope('https://docs.example.com/', wwwSeed, true)).toBe(true);
    expect(isInScope('https://example.com/', wwwSeed, false)).toBe(false);
  });

  it('does not widen to sibling hosts when the seed is itself a subdomain', () => {
    const docsSeed = 'https://docs.example.com/';
    expect(isInScope('https://v2.docs.example.com/', docsSeed, true)).toBe(true);
    expect(isInScope('https://blog.example.com/', docsSeed, true)).toBe(false);
    expect(isInScope('https://example.com/', docsSeed, true)).toBe(false);
  });

  it('requires the same scheme and port', () => {
    expect(isInScope('http://blog.example.com/', seed, true)).toBe(false);
    expect(isInScope('https://blog.example.com:8443/', seed, true)).toBe(false);
    expect(isInScope('http://docs.localhost:8765/', 'http://localhost:8765/', true)).toBe(true);
  });
});

import { describe, it, expect } from 'vitest';
import { hostOf, siteOf } from '../src/hosts.js';
import { knownService, watchServices } from '../src/services.js';

describe('siteOf', () => {
  it('gives the name a host is registered under', () => {
    expect(siteOf('www.example.com')).toBe('example.com');
    expect(siteOf('cdn.shop.example.co.uk')).toBe('example.co.uk');
    expect(siteOf('example.com')).toBe('example.com');
    expect(siteOf('me.github.io')).toBe('me.github.io');
    expect(siteOf('d111abc.cloudfront.net')).toBe('d111abc.cloudfront.net');
    expect(siteOf('127.0.0.1')).toBe('127.0.0.1');
  });
});

describe('hostOf', () => {
  it('is empty for what has no host', () => {
    expect(hostOf('https://Example.com/a?b')).toBe('example.com');
    expect(hostOf('data:image/png;base64,AAAA')).toBe('');
    expect(hostOf('not an address')).toBe('');
  });
});

describe('knownService', () => {
  it('knows a service by its host or by the name the host is under', () => {
    expect(knownService('www.googletagmanager.com')).toEqual({ name: 'Google Tag Manager', kind: 'tags' });
    expect(knownService('js.stripe.com')).toEqual({ name: 'Stripe', kind: 'payments' });
    expect(knownService('fonts.gstatic.com')).toEqual({ name: 'Google Fonts', kind: 'fonts' });
    expect(knownService('widget.intercom.io')).toEqual({ name: 'Intercom', kind: 'chat' });
    expect(knownService('d111abc.cloudfront.net')).toEqual({ name: 'Amazon CloudFront', kind: 'hosting' });
    expect(knownService('cdn.someone-else.net')).toBeNull();
  });
});

describe('watchServices', () => {
  const run = (responses: [url: string, type: string, length?: string][], pageUrl = 'https://www.example.com/') => {
    let handler: (res: unknown) => void = () => {};
    const read = watchServices({ on: (_event, h) => { handler = h; } });
    for (const [url, type, length] of responses) {
      handler({ url: () => url, headers: () => (length ? { 'content-length': length } : {}), request: () => ({ resourceType: () => type }) });
    }
    return read(pageUrl);
  };

  it('lists the other parties a page called, known services first, and leaves out the site itself', () => {
    const parties = run([
      ['https://www.example.com/', 'document', '9000'],
      ['https://assets.example.com/app.js', 'script', '50000'],
      ['https://cdn.unknown-vendor.io/a.js', 'script', '100'],
      ['https://cdn.unknown-vendor.io/b.js', 'script', '100'],
      ['https://api.unknown-vendor.io/track', 'xhr'],
      ['https://www.googletagmanager.com/gtm.js?id=GTM-1', 'script', '80000'],
      ['https://www.google-analytics.com/g/collect', 'ping'],
      ['https://js.stripe.com/v3/', 'script', '120000'],
      ['https://m.stripe.network/inner.html', 'document', '500'],
      ['data:image/png;base64,AAAA', 'image'],
    ]);
    expect(parties).toEqual([
      { name: 'Stripe', kind: 'payments', domain: 'stripe.com', hosts: ['js.stripe.com', 'm.stripe.network'], requests: 2, bytes: 120500, types: ['document', 'script'] },
      { name: 'Google Analytics', kind: 'analytics', domain: 'google-analytics.com', hosts: ['www.google-analytics.com'], requests: 1, bytes: 0, types: ['ping'] },
      { name: 'Google Tag Manager', kind: 'tags', domain: 'googletagmanager.com', hosts: ['www.googletagmanager.com'], requests: 1, bytes: 80000, types: ['script'] },
      { domain: 'unknown-vendor.io', hosts: ['api.unknown-vendor.io', 'cdn.unknown-vendor.io'], requests: 3, bytes: 200, types: ['script', 'xhr'] },
    ]);
  });

  it('goes by where the page ended up, so a redirect to another name is not its own third party', () => {
    const parties = run([['https://open.spotify.com/', 'document'], ['https://www.spotify.com/', 'document']], 'https://open.spotify.com/');
    expect(parties).toEqual([]);
  });

  it('takes a second name that starts with the site\'s own as the site', () => {
    const parties = run([['https://b.stripecdn.com/a.js', 'script'], ['https://images.stripeassets.com/a.png', 'image'], ['https://js.stripe.network/x', 'script']], 'https://stripe.com/');
    expect(parties).toEqual([]);
    expect(run([['https://cdn.shopify.com/a.js', 'script']], 'https://shop.com/')).toMatchObject([{ name: 'Shopify' }]);
  });

  it('is empty for a page that cannot be watched', () => {
    expect(watchServices({})('https://example.com/')).toEqual([]);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { cleanTechSignals, detectTech, watchTech, type TechFinding, type TechSignals } from '../src/tech.js';

const signals = (over: Partial<TechSignals> = {}): TechSignals => ({
  generators: [],
  resources: [],
  globals: [],
  versions: {},
  markers: [],
  inlineCss: '',
  utilityShare: 0,
  variantClasses: 0,
  ...over,
});

const named = (findings: TechFinding[], name: string) => findings.find((f) => f.name === name);

describe('detectTech', () => {
  it('finds nothing on a plain page', () => {
    expect(detectTech(signals())).toEqual([]);
    expect(detectTech(null)).toEqual([]);
  });

  it('names a Next.js site, its version, and React under it', () => {
    const found = detectTech(
      signals({
        globals: ['__NEXT_DATA__', 'next'],
        versions: { next: '15.1.0' },
        resources: ['https://example.com/_next/static/chunks/main.js'],
        markers: ['react-fiber'],
      }),
      { headers: { 'x-vercel-id': 'iad1::abc', server: 'Vercel' } },
    );
    expect(named(found, 'Next.js')).toMatchObject({ category: 'framework', version: '15.1.0', confidence: 'high' });
    expect(named(found, 'React')).toMatchObject({ category: 'framework', confidence: 'high' });
    expect(named(found, 'Vercel')).toMatchObject({ category: 'hosting', evidence: 'sends the x-vercel-id header' });
  });

  it('does not take a global called next for Next.js', () => {
    expect(detectTech(signals({ globals: ['next'], versions: { next: '1.4.5' }, markers: ['react-fiber'] })).map((f) => f.name)).toEqual(['React']);
  });

  it('does not take another value called next for the Next.js version', () => {
    const found = detectTech(signals({ resources: ['https://example.com/_next/static/css/a.css'], versions: { next: '1.4.5' } }));
    expect(named(found, 'Next.js')).toBeDefined();
    expect(named(found, 'Next.js')?.version).toBeUndefined();
  });

  it('gives Bootstrap no version from its variable names', () => {
    const found = detectTech(signals({ inlineCss: ':root{--bs-gutter-x:1.5rem}' }));
    expect(named(found, 'Bootstrap')).toMatchObject({ confidence: 'high' });
    expect(named(found, 'Bootstrap')?.version).toBeUndefined();
    expect(named(detectTech(signals(), { stylesheets: ['/*! Bootstrap  v5.3.3 */'] }), 'Bootstrap')?.version).toBe('5.3.3');
  });

  it('adds the framework another is built on when the page does not show it', () => {
    const found = detectTech(signals({ resources: ['https://example.com/_nuxt/entry.js'] }));
    expect(named(found, 'Nuxt')).toBeDefined();
    expect(named(found, 'Vue')).toMatchObject({ evidence: 'Nuxt is built on it' });
    expect(found.filter((f) => f.name === 'Vue')).toHaveLength(1);
  });

  it('reads a version from a generator tag', () => {
    const found = detectTech(signals({ generators: ['Astro v5.1.3', 'WordPress 6.7'] }));
    expect(named(found, 'Astro')).toMatchObject({ version: '5.1.3', evidence: 'generator tag "Astro v5.1.3"' });
    expect(named(found, 'WordPress')).toMatchObject({ category: 'cms', version: '6.7' });
  });

  it('names site builders from what only they load', () => {
    expect(named(detectTech(signals({ markers: ['webflow'] })), 'Webflow')?.category).toBe('builder');
    expect(named(detectTech(signals({ resources: ['https://framerusercontent.com/sites/abc/script.mjs'] })), 'Framer')?.confidence).toBe('high');
    expect(named(detectTech(signals({ resources: ['https://cdn.shopify.com/s/files/1/theme.css'] })), 'Shopify')?.category).toBe('commerce');
  });

  describe('Tailwind', () => {
    it('reads the version from the stylesheet when it is stated', () => {
      const found = detectTech(signals(), { stylesheets: ['/*! tailwindcss v4.1.3 | MIT License | https://tailwindcss.com */ @layer theme{:root{--color-red-500:red}}'] });
      expect(named(found, 'Tailwind CSS')).toMatchObject({ version: '4.1.3', confidence: 'high' });
    });

    it('tells version 4 by its theme layer when no version is stated', () => {
      const found = detectTech(signals({ inlineCss: '@layer theme, base, components, utilities; .x{--tw-ring-color:red}' }));
      expect(named(found, 'Tailwind CSS')).toMatchObject({ version: '4', confidence: 'high' });
    });

    it('names it without a version from its variables alone', () => {
      const found = detectTech(signals({ inlineCss: '*,::before,::after{--tw-border-spacing-x:0;--tw-translate-x:0}' }));
      expect(named(found, 'Tailwind CSS')).toMatchObject({ confidence: 'high' });
      expect(named(found, 'Tailwind CSS')?.version).toBeUndefined();
    });

    it('is only likely when all there is to go on is class names', () => {
      const found = detectTech(signals({ utilityShare: 0.62, variantClasses: 40 }));
      expect(named(found, 'Tailwind CSS')).toMatchObject({ confidence: 'medium', evidence: '62% of class names are utility classes' });
      expect(named(detectTech(signals({ utilityShare: 0.62, variantClasses: 2 })), 'Tailwind CSS')).toBeUndefined();
    });
  });

  describe('shadcn/ui', () => {
    const theme = ':root{--background:#fff;--foreground:#000;--primary-foreground:#fff;--muted-foreground:#666;--popover:#fff;--ring:#000;--radius:.5rem}';

    it('is likely with its theme variables and the components it is built on', () => {
      expect(named(detectTech(signals({ inlineCss: theme, markers: ['radix'] })), 'shadcn/ui')).toMatchObject({ category: 'ui', confidence: 'medium' });
      expect(named(detectTech(signals({ inlineCss: theme, markers: ['data-slot'] })), 'shadcn/ui')?.confidence).toBe('medium');
    });

    it('is a guess from the theme variables alone, and never certain', () => {
      expect(named(detectTech(signals({ inlineCss: theme })), 'shadcn/ui')?.confidence).toBe('low');
    });

    it('is not named for a page that only uses a few of those names', () => {
      expect(named(detectTech(signals({ inlineCss: ':root{--background:#fff;--foreground:#000}', markers: ['radix'] })), 'shadcn/ui')).toBeUndefined();
      expect(named(detectTech(signals({ markers: ['radix'] })), 'Radix UI')).toBeDefined();
    });
  });

  it('names services from the addresses a page loads', () => {
    const found = detectTech(
      signals({
        resources: [
          'https://www.googletagmanager.com/gtm.js',
          'https://js.stripe.com/v3/',
          'https://fonts.gstatic.com/s/inter/v13/a.woff2',
          'https://widget.intercom.io/widget/abc',
        ],
      }),
    );
    expect(found.map((f) => f.name)).toEqual(['Google Fonts', 'Google Tag Manager', 'Intercom', 'Stripe']);
    expect(named(found, 'Stripe')?.evidence).toBe('loads js.stripe.com/v3/');
  });

  it('reads server software and its version from the headers', () => {
    const found = detectTech(signals(), { headers: { server: 'nginx/1.25.3', 'x-powered-by': 'PHP/8.2.1', 'cf-ray': '8abc-IAD' } });
    expect(found.map((f) => f.name)).toEqual(['Cloudflare', 'nginx', 'PHP']);
    expect(named(found, 'PHP')?.version).toBe('8.2.1');
  });

  it('lists findings by category', () => {
    const found = detectTech(
      signals({ globals: ['gsap', '__NEXT_DATA__'], versions: { gsap: '3.12.5' }, resources: ['https://cdn.segment.com/analytics.js'] }),
      { headers: { 'x-vercel-id': 'x' } },
    );
    expect(found.map((f) => f.category)).toEqual(['framework', 'framework', 'animation', 'hosting', 'analytics']);
    expect(named(found, 'GSAP')?.version).toBe('3.12.5');
  });
});

describe('cleanTechSignals', () => {
  it('is nothing for junk or an empty page', () => {
    expect(cleanTechSignals(undefined)).toBeNull();
    expect(cleanTechSignals({})).toBeNull();
    expect(cleanTechSignals('x')).toBeNull();
  });

  it('keeps what has the right shape and drops the rest', () => {
    const clean = cleanTechSignals({
      generators: ['Astro v5', 7],
      resources: ['https://a.com/x.js', null],
      globals: 'nope',
      versions: { react: '19.0.0', evil: '<script>', three: 170 },
      markers: ['radix'],
      inlineCss: 42,
      utilityShare: 7,
      variantClasses: -1,
    });
    expect(clean).toEqual({
      generators: ['Astro v5'],
      resources: ['https://a.com/x.js'],
      globals: [],
      versions: { react: '19.0.0' },
      markers: ['radix'],
      inlineCss: '',
      utilityShare: 0,
      variantClasses: 0,
    });
  });
});

describe('watchTech', () => {
  const fakePage = () => {
    const handlers = new Map<string, (arg: unknown) => void>();
    return {
      on: (event: string, handler: (arg: unknown) => void) => handlers.set(event, handler),
      fire: (event: string, arg: unknown) => handlers.get(event)?.(arg),
    };
  };
  const response = (type: string, over: Record<string, unknown> = {}) => ({
    status: () => 200,
    headers: () => ({}),
    request: () => ({ resourceType: () => type, isNavigationRequest: () => type === 'document', frame: () => ({ parentFrame: () => null }) }),
    ...over,
  });

  it("keeps the page's own headers, not a redirect's or a frame's", async () => {
    const page = fakePage();
    const read = watchTech(page);
    page.fire('response', response('document', { status: () => 301, headers: () => ({ server: 'redirector' }) }));
    page.fire('response', response('document', { headers: () => ({ Server: 'Vercel', 'x-vercel-id': 'abc' }) }));
    page.fire('response', {
      ...response('document', { headers: () => ({ server: 'frame' }) }),
      request: () => ({ resourceType: () => 'document', isNavigationRequest: () => true, frame: () => ({ parentFrame: () => ({}) }) }),
    });
    expect((await read()).headers).toEqual({ server: 'Vercel', 'x-vercel-id': 'abc' });
  });

  it('reads the stylesheets, and gets by when one cannot be read', async () => {
    const page = fakePage();
    const read = watchTech(page);
    page.fire('response', response('stylesheet', { text: async () => '/*! tailwindcss v4.0.0 */' }));
    page.fire('response', response('stylesheet', { text: async () => Promise.reject(new Error('gone')) }));
    page.fire('response', response('script', { text: vi.fn() }));
    expect((await read()).stylesheets).toEqual(['/*! tailwindcss v4.0.0 */']);
  });

  it('gives back nothing from a page that reports no responses', async () => {
    expect(await watchTech({})()).toEqual({ headers: {}, stylesheets: [] });
    const page = fakePage();
    const read = watchTech(page);
    page.fire('response', { status: () => 200, url: () => 'https://example.com/logo.png' });
    expect(await read()).toEqual({ headers: {}, stylesheets: [] });
  });
});

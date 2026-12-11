// What a page is built with: its framework, site builder, styling and
// component libraries, hosting, and the outside services it loads.
//
// Two steps. While the page is open, `collectTechSignals` gathers raw signs in
// the browser and `watchTech` notes the response headers and the stylesheets
// from outside it. `detectTech` then turns those into named findings. The
// rules live in this file only, so they can be tested without a browser.
//
// A finding is only ever as sure as its evidence. Some tools announce
// themselves (a generator tag, a script path only they use) and are marked
// "high". Others leave no signature and are inferred from habits, such as
// shadcn/ui, which is code copied into a project: those are "medium" or "low",
// and whatever reads the manifest should say "likely" for them.

export type TechCategory =
  | 'framework'
  | 'builder'
  | 'cms'
  | 'commerce'
  | 'css'
  | 'ui'
  | 'animation'
  | 'fonts'
  | 'hosting'
  | 'server'
  | 'analytics'
  | 'service';

export interface TechFinding {
  name: string;
  category: TechCategory;
  /** When the page says which version it runs. */
  version?: string;
  confidence: 'high' | 'medium' | 'low';
  /** What gave it away, in a few words. */
  evidence: string;
}

/** Raw signs read in the page. Nothing here is a conclusion. */
export interface TechSignals {
  /** Contents of <meta name="generator">. */
  generators: string[];
  /** Addresses of what the page loaded or points at, without query strings. */
  resources: string[];
  /** Names from a fixed list of globals that exist on the page. */
  globals: string[];
  /** Versions the page's own libraries report, by a short name such as "react". */
  versions: Record<string, string>;
  /** Names from a fixed list of DOM signs that are present. */
  markers: string[];
  /** Text of the page's <style> elements, shortened. */
  inlineCss: string;
  /** Share of class names that look like utility classes with a variant or scale, 0 to 1. */
  utilityShare: number;
  /** How many class names carry a variant prefix such as "md:" or "hover:". */
  variantClasses: number;
}

const MAX_RESOURCES = 500;
const MAX_INLINE_CSS = 1_000_000;
const MAX_SHEETS = 10;
// A large site's one stylesheet can pass half a megabyte, with its theme at the end
const MAX_SHEET_CHARS = 2_000_000;

/**
 * Runs in the page. Self-contained, with no named inner functions, because it
 * is serialised and sent to the browser.
 */
export function collectTechSignals(): TechSignals {
  const globals = window as unknown as Record<string, any>;

  const generators: string[] = [];
  for (const el of Array.from(document.querySelectorAll('meta[name="generator" i]'))) {
    const content = (el.getAttribute('content') ?? '').trim();
    if (content) generators.push(content.slice(0, 120));
  }

  // Everything the page loaded, plus what its markup points at
  const seen = new Set<string>();
  const addresses: string[] = [];
  for (const entry of performance.getEntriesByType('resource')) addresses.push(entry.name);
  for (const el of Array.from(document.querySelectorAll('script[src], link[href], iframe[src], img[src], source[src], video[src]'))) {
    addresses.push((el as HTMLScriptElement).src || (el as HTMLLinkElement).href || '');
  }
  for (const address of addresses) {
    if (seen.size >= 500) break;
    if (!/^https?:/i.test(address)) continue;
    const bare = address.split(/[?#]/)[0].slice(0, 240);
    seen.add(bare);
  }

  const globalNames = [
    '__NEXT_DATA__', 'next', '__next_f', '__NUXT__', '$nuxt', '__remixContext', '__reactRouterContext',
    '___gatsby', 'Shopify', 'Webflow', 'wp', 'Drupal', 'wixBiSession', 'jQuery', 'React', 'Vue', '__VUE__',
    'Alpine', 'htmx', 'Turbo', 'Livewire', 'gsap', 'ScrollTrigger', 'lenis', 'ScrollMagic', 'lottie',
    'bodymovin', '__THREE__', 'Swiper', 'bootstrap', 'ng', 'Ember', 'Backbone', '_$HY', '__SENTRY__',
    'Sentry', 'dataLayer', 'gtag', 'posthog', 'mixpanel', 'amplitude', 'plausible', 'fathom', 'hj',
    'clarity', 'heap', 'Intercom', '$crisp', 'drift', 'zE', '_hsq', 'Stripe', 'fbq', 'twq', 'klaviyo',
    'OneTrust', 'Cookiebot', 'Calendly', 'grecaptcha', 'hcaptcha', 'turnstile', 'Typekit', 'Mage',
    'BCData', 'DD_RUM', 'Clerk', 'rive',
  ];
  const foundGlobals: string[] = [];
  for (const name of globalNames) {
    try {
      if (globals[name] !== undefined && globals[name] !== null) foundGlobals.push(name);
    } catch {
      // A getter that throws tells us nothing
    }
  }
  try {
    if (globals.Static && globals.Static.SQUARESPACE_CONTEXT) foundGlobals.push('SQUARESPACE_CONTEXT');
    if (globals.analytics && (globals.analytics.initialize || globals.analytics.invoked)) foundGlobals.push('segment');
    for (const key of Object.keys(globals)) {
      if (/^__sveltekit_/.test(key)) {
        foundGlobals.push('__sveltekit');
        break;
      }
    }
  } catch {
    // As above
  }

  const versions: Record<string, string> = {};
  const candidates: [string, unknown][] = [];
  try { candidates.push(['next', globals.next && globals.next.version]); } catch { /* not there */ }
  try { candidates.push(['react', globals.React && globals.React.version]); } catch { /* not there */ }
  try { candidates.push(['vue', globals.Vue && globals.Vue.version]); } catch { /* not there */ }
  try { candidates.push(['jquery', globals.jQuery && globals.jQuery.fn && globals.jQuery.fn.jquery]); } catch { /* not there */ }
  try { candidates.push(['gsap', globals.gsap && globals.gsap.version]); } catch { /* not there */ }
  try { candidates.push(['three', globals.__THREE__]); } catch { /* not there */ }
  try { candidates.push(['alpine', globals.Alpine && globals.Alpine.version]); } catch { /* not there */ }
  try { candidates.push(['htmx', globals.htmx && globals.htmx.version]); } catch { /* not there */ }
  try { candidates.push(['bootstrap', globals.bootstrap && globals.bootstrap.Tooltip && globals.bootstrap.Tooltip.VERSION]); } catch { /* not there */ }
  try { candidates.push(['lenis', globals.lenis && globals.lenis.version]); } catch { /* not there */ }
  try {
    const angular = document.querySelector('[ng-version]');
    candidates.push(['angular', angular && angular.getAttribute('ng-version')]);
    const vueApp = document.querySelector('[data-v-app]') as unknown as { __vue_app__?: { version?: string } } | null;
    if (!globals.Vue) candidates.push(['vue', vueApp && vueApp.__vue_app__ && vueApp.__vue_app__.version]);
  } catch {
    // Not there
  }
  for (const [name, value] of candidates) {
    if ((typeof value === 'string' || typeof value === 'number') && /^[\w.+-]{1,24}$/.test(String(value))) versions[name] = String(value);
  }

  const selectors: [string, string][] = [
    ['next-root', '#__next'],
    ['nuxt-root', '#__nuxt'],
    ['gatsby-root', '#___gatsby'],
    ['astro-island', 'astro-island'],
    ['sveltekit', '[data-sveltekit-preload-data], [data-sveltekit-reload], [data-sveltekit-preload-code]'],
    ['angular', '[ng-version]'],
    ['vue-app', '[data-v-app]'],
    ['react-root', '[data-reactroot]'],
    ['qwik', '[q\\:container]'],
    ['alpine', '[x-data]'],
    ['htmx', '[hx-get], [hx-post], [hx-boost], [data-hx-get]'],
    ['stimulus', '[data-controller]'],
    ['livewire', '[wire\\:id], [wire\\:snapshot]'],
    ['inertia', '#app[data-page]'],
    ['liveview', '[data-phx-main]'],
    ['rails', 'meta[name="csrf-param"]'],
    ['webflow', 'html[data-wf-site]'],
    ['framer', '[data-framer-name], [data-framer-component-type], #__framer-badge-container'],
    ['wix', '#SITE_CONTAINER, [data-mesh-id]'],
    ['squarespace', '.sqs-block, .sqs-layout'],
    ['shopify', '[id^="shopify-section"]'],
    ['elementor', '.elementor'],
    ['woocommerce', '.woocommerce, .woocommerce-page'],
    ['hubspot', '[class*="hs_cos_wrapper"]'],
    ['docusaurus', '#__docusaurus'],
    ['vitepress', '#VPContent, .VPNav'],
    ['radix', '[data-radix-collection-item], [data-radix-popper-content-wrapper], [id^="radix-"], [data-radix-scroll-area-viewport]'],
    ['headlessui', '[data-headlessui-state], [id^="headlessui-"]'],
    ['data-slot', '[data-slot]'],
    ['react-aria', '[data-rac]'],
    ['mui', '[class*="MuiBox-root"], [class*="MuiButton"], [class*="MuiTypography"], [class*="MuiContainer"]'],
    ['chakra', '[class*="chakra-"]'],
    ['mantine', '[class*="mantine-"]'],
    ['antd', '[class*="ant-btn"], [class*="ant-layout"], [class*="ant-row"]'],
    ['emotion', 'style[data-emotion]'],
    ['styled-components', 'style[data-styled], style[data-styled-components]'],
    ['lucide', 'svg.lucide'],
    ['fontawesome', '.fa-solid, .fa-brands, .fa-regular, .fas, .fab, svg[data-prefix^="fa"]'],
    ['swiper', '.swiper, .swiper-container'],
    ['splide', '.splide'],
    ['aos', '[data-aos]'],
    ['locomotive', '[data-scroll-container]'],
    ['barba', '[data-barba]'],
    ['lottie', 'lottie-player, dotlottie-player, dotlottie-wc'],
    ['spline', 'spline-viewer'],
    ['model-viewer', 'model-viewer'],
    ['projection-id', '[data-projection-id]'],
    ['webflow-interactions', '[data-w-id]'],
    ['lenis', 'html.lenis'],
    ['svelte-class', '[class*="svelte-"]'],
    ['intercom', '#intercom-container, .intercom-lightweight-app'],
  ];
  const markers: string[] = [];
  for (const [name, selector] of selectors) {
    try {
      if (document.querySelector(selector) !== null) markers.push(name);
    } catch {
      // A selector this browser does not accept
    }
  }

  // Signs that sit on elements rather than in a selector, and the class names
  let reactFiber = false;
  let vueInstance = false;
  let astroScoped = false;
  let vueScoped = false;
  let classTokens = 0;
  let utilityTokens = 0;
  let variantTokens = 0;
  const elements = Array.from(document.querySelectorAll('body, body *')).slice(0, 2500);
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (i < 400) {
      if (!reactFiber) {
        for (const key in el) {
          if (key.startsWith('__reactFiber$') || key.startsWith('__reactContainer$') || key.startsWith('__reactProps$')) {
            reactFiber = true;
            break;
          }
        }
      }
      const loose = el as unknown as { __vue__?: unknown; __vue_app__?: unknown; __vueParentComponent?: unknown };
      if (loose.__vue__ || loose.__vue_app__ || loose.__vueParentComponent) vueInstance = true;
      for (const attr of Array.from(el.attributes)) {
        if (attr.name.startsWith('data-astro-cid-')) astroScoped = true;
        else if (/^data-v-[0-9a-f]{6,}$/.test(attr.name)) vueScoped = true;
      }
    }
    const classes = typeof el.className === 'string' ? el.className : (el.getAttribute('class') ?? '');
    if (!classes) continue;
    for (const token of classes.split(/\s+/)) {
      if (!token) continue;
      classTokens++;
      const colon = token.lastIndexOf(':');
      const hasVariant = colon > 0 && /^(sm|md|lg|xl|2xl|max-(sm|md|lg|xl)|hover|focus|focus-visible|focus-within|active|disabled|dark|group-hover|peer-[\w-]+|first|last|before|after|placeholder|motion-(safe|reduce)|data-\[[^\]]+\]|aria-[\w-]+|supports-\[[^\]]+\]|\[[^\]]+\]|min-\[[^\]]+\]|max-\[[^\]]+\])(:|$)/.test(token);
      const base = colon > 0 ? token.slice(colon + 1) : token;
      if (hasVariant) variantTokens++;
      if (
        hasVariant ||
        /^-?(p|m|w|h|gap|inset|top|right|bottom|left|z|size|space|basis|leading|tracking|opacity|scale|rotate|translate|duration|delay|order|col-span|row-span|grid-cols|grid-rows|min-w|max-w|min-h|max-h|rounded|border|text|bg|font|shadow|ring|blur)[xytrblse]?-(\[.+\]|\d+(\.5)?(\/\d+)?|px|full|screen|auto|none|xs|sm|md|lg|xl|[2-9]xl)$/.test(base) ||
        /^(flex|grid|block|inline-flex|inline-block|hidden|relative|absolute|fixed|sticky|items-(start|center|end|baseline|stretch)|justify-(start|center|end|between|around|evenly)|flex-(col|row|wrap|1|none)|overflow-(hidden|auto|x-auto|y-auto)|whitespace-nowrap|truncate|sr-only|antialiased|uppercase|underline|shrink-0|grow|isolate|pointer-events-none|select-none|transition(-(all|colors|opacity|transform))?)$/.test(base)
      ) {
        utilityTokens++;
      }
    }
  }
  if (reactFiber) markers.push('react-fiber');
  if (vueInstance) markers.push('vue-instance');
  if (astroScoped) markers.push('astro-scoped');
  if (vueScoped) markers.push('vue-scoped');

  let inlineCss = '';
  for (const style of Array.from(document.querySelectorAll('style'))) {
    if (inlineCss.length >= 1000000) break;
    inlineCss += (style.textContent ?? '').slice(0, 1000000 - inlineCss.length) + '\n';
  }

  return {
    generators,
    resources: Array.from(seen),
    globals: foundGlobals,
    versions,
    markers,
    inlineCss,
    utilityShare: classTokens > 0 ? Math.round((utilityTokens / classTokens) * 1000) / 1000 : 0,
    variantClasses: variantTokens,
  };
}

/** Keeps only what has the right shape, so a page cannot write junk into the manifest. */
export function cleanTechSignals(value: unknown): TechSignals | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Partial<Record<keyof TechSignals, unknown>>;
  const strings = (list: unknown, max: number, length: number): string[] =>
    Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string').slice(0, max).map((s) => s.slice(0, length)) : [];
  const versions: Record<string, string> = {};
  if (typeof raw.versions === 'object' && raw.versions !== null) {
    for (const [name, version] of Object.entries(raw.versions as Record<string, unknown>)) {
      if (typeof version === 'string' && /^[\w.+-]{1,24}$/.test(version)) versions[name] = version;
    }
  }
  const signals: TechSignals = {
    generators: strings(raw.generators, 10, 120),
    resources: strings(raw.resources, MAX_RESOURCES, 240),
    globals: strings(raw.globals, 200, 60),
    versions,
    markers: strings(raw.markers, 200, 60),
    inlineCss: typeof raw.inlineCss === 'string' ? raw.inlineCss.slice(0, MAX_INLINE_CSS) : '',
    utilityShare: typeof raw.utilityShare === 'number' && raw.utilityShare >= 0 && raw.utilityShare <= 1 ? raw.utilityShare : 0,
    variantClasses: typeof raw.variantClasses === 'number' && raw.variantClasses >= 0 ? raw.variantClasses : 0,
  };
  const empty =
    signals.generators.length + signals.resources.length + signals.globals.length + signals.markers.length === 0 &&
    !signals.inlineCss;
  return empty ? null : signals;
}

/** What is seen of a page from outside it. */
export interface TechObserved {
  /** Response headers of the page itself, names in lower case. */
  headers: Record<string, string>;
  /** Text of the stylesheets the page loaded, shortened. */
  stylesheets: string[];
}

/** A page that reports its responses. */
export interface TechObservablePage {
  on?: (event: string, handler: (arg: any) => void) => unknown;
}

/**
 * Starts noting the page's response headers and reading its stylesheets, which
 * hold signs the page itself cannot show (a stylesheet from another origin
 * cannot be read from inside the page). Call before navigating; the function
 * returned waits briefly for the stylesheets and gives back what was seen.
 */
export function watchTech(page: TechObservablePage): () => Promise<TechObserved> {
  let headers: Record<string, string> = {};
  const sheets: Promise<string>[] = [];

  if (page.on) {
    page.on('response', (res) => {
      try {
        const request = res?.request?.();
        const type = String(request?.resourceType?.() ?? '');
        if (type === 'document' && request?.isNavigationRequest?.() && !request?.frame?.()?.parentFrame?.()) {
          const status = Number(res?.status?.() ?? 0);
          // A redirect's headers describe the redirect, not the page
          if (status < 300 || status >= 400) headers = { ...(res?.headers?.() ?? {}) };
        } else if (type === 'stylesheet' && sheets.length < MAX_SHEETS && typeof res?.text === 'function') {
          sheets.push(
            Promise.resolve(res.text())
              .then((text: unknown) => (typeof text === 'string' ? text.slice(0, MAX_SHEET_CHARS) : ''))
              .catch(() => ''),
          );
        }
      } catch {
        // A response that cannot be inspected is skipped
      }
    });
  }

  return async () => {
    const timeout = new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 4000));
    const stylesheets = (await Promise.race([Promise.all(sheets), timeout])).filter((text) => text.length > 0);
    const clean: Record<string, string> = {};
    for (const [name, value] of Object.entries(headers)) {
      if (typeof value === 'string') clean[name.toLowerCase()] = value.slice(0, 300);
    }
    return { headers: clean, stylesheets };
  };
}

// ─── Rules ──────────────────────────────────────────────────────────────────

type Hit = { evidence: string; version?: string; confidence?: TechFinding['confidence'] };

interface Seen {
  signals: TechSignals;
  headers: Record<string, string>;
  /** Every stylesheet's text and the inline styles, as one string. */
  css: string;
  /** First loaded address matching the pattern. */
  loads: (pattern: RegExp) => Hit | null;
  global: (...names: string[]) => Hit | null;
  marker: (...names: string[]) => Hit | null;
  generator: (pattern: RegExp) => Hit | null;
  header: (name: string, pattern?: RegExp) => Hit | null;
  style: (pattern: RegExp, what: string) => Hit | null;
}

interface Rule {
  name: string;
  category: TechCategory;
  /** Short name in `versions`, when the page reports one. */
  version?: string;
  /** Whether a reported version can be this tool's, for a name other code also uses. */
  plausible?: (version: string) => boolean;
  find: (seen: Seen) => Hit | null;
}

function shortAddress(address: string): string {
  try {
    const url = new URL(address);
    const path = url.pathname.length > 40 ? `${url.pathname.slice(0, 40)}…` : url.pathname;
    return `${url.host}${path}`;
  } catch {
    return address.slice(0, 60);
  }
}

const medium = (hit: Hit | null): Hit | null => (hit ? { ...hit, confidence: 'medium' } : null);
const low = (hit: Hit | null): Hit | null => (hit ? { ...hit, confidence: 'low' } : null);

/** The styling variables shadcn/ui's themes define. Other projects use some of these names; few use all. */
const SHADCN_VARIABLES = ['--background', '--foreground', '--primary-foreground', '--muted-foreground', '--popover', '--ring', '--radius'];

const RULES: Rule[] = [
  // Frameworks
  {
    name: 'Next.js', category: 'framework', version: 'next',
    // Sites have run Next.js since version 9 or so; a lower number is some other `next`
    plausible: (version) => Number.parseInt(version, 10) >= 9,
    // A global called `next` is not enough: other code uses the name too
    find: (s) => s.global('__NEXT_DATA__', '__next_f') ?? s.loads(/\/_next\/static\//) ?? s.header('x-powered-by', /next\.js/i) ?? medium(s.marker('next-root')),
  },
  { name: 'Nuxt', category: 'framework', find: (s) => s.global('__NUXT__', '$nuxt') ?? s.loads(/\/_nuxt\//) ?? s.marker('nuxt-root') },
  { name: 'Remix', category: 'framework', find: (s) => s.global('__remixContext') },
  { name: 'React Router', category: 'framework', find: (s) => s.global('__reactRouterContext') },
  { name: 'Gatsby', category: 'framework', find: (s) => s.marker('gatsby-root') ?? s.generator(/^gatsby\b\s*v?([\d.]+)?/i) ?? s.loads(/\/page-data\/.*page-data\.json$/) },
  {
    name: 'Astro', category: 'framework',
    find: (s) => s.generator(/^astro\b\s*v?([\d.]+)?/i) ?? s.marker('astro-island', 'astro-scoped') ?? s.loads(/\/_astro\//),
  },
  { name: 'SvelteKit', category: 'framework', find: (s) => s.global('__sveltekit') ?? s.marker('sveltekit') ?? s.loads(/\/_app\/immutable\//) },
  { name: 'Svelte', category: 'framework', find: (s) => s.marker('svelte-class') },
  { name: 'Angular', category: 'framework', version: 'angular', find: (s) => s.marker('angular') },
  { name: 'Vue', category: 'framework', version: 'vue', find: (s) => s.global('__VUE__', 'Vue') ?? s.marker('vue-app', 'vue-instance', 'vue-scoped') },
  { name: 'React', category: 'framework', version: 'react', find: (s) => s.marker('react-fiber', 'react-root') ?? s.global('React') },
  { name: 'Qwik', category: 'framework', find: (s) => s.marker('qwik') },
  { name: 'Solid', category: 'framework', find: (s) => s.global('_$HY') },
  { name: 'Alpine.js', category: 'framework', version: 'alpine', find: (s) => s.global('Alpine') ?? s.marker('alpine') },
  { name: 'htmx', category: 'framework', version: 'htmx', find: (s) => s.global('htmx') ?? s.marker('htmx') },
  { name: 'Hotwire Turbo', category: 'framework', find: (s) => s.global('Turbo') },
  { name: 'Stimulus', category: 'framework', find: (s) => medium(s.marker('stimulus')) },
  { name: 'Livewire', category: 'framework', find: (s) => s.global('Livewire') ?? s.marker('livewire') },
  { name: 'Inertia', category: 'framework', find: (s) => s.marker('inertia') },
  { name: 'Phoenix LiveView', category: 'framework', find: (s) => s.marker('liveview') },
  { name: 'Ruby on Rails', category: 'framework', find: (s) => medium(s.marker('rails')) },
  { name: 'Ember', category: 'framework', find: (s) => s.global('Ember') },
  { name: 'jQuery', category: 'framework', version: 'jquery', find: (s) => s.global('jQuery') },
  { name: 'Docusaurus', category: 'framework', find: (s) => s.generator(/^docusaurus\b\s*v?([\d.]+)?/i) ?? s.marker('docusaurus') },
  { name: 'VitePress', category: 'framework', find: (s) => s.generator(/^vitepress\b\s*v?([\d.]+)?/i) ?? s.marker('vitepress') },
  { name: 'Hugo', category: 'framework', find: (s) => s.generator(/^hugo\b\s*v?([\d.]+)?/i) },
  { name: 'Jekyll', category: 'framework', find: (s) => s.generator(/^jekyll\b\s*v?([\d.]+)?/i) },
  { name: 'Eleventy', category: 'framework', find: (s) => s.generator(/^eleventy\b\s*v?([\d.]+)?/i) },

  // Site builders
  { name: 'Webflow', category: 'builder', find: (s) => s.marker('webflow') ?? s.generator(/^webflow/i) ?? s.global('Webflow') ?? s.loads(/website-files\.com\//) },
  { name: 'Framer', category: 'builder', find: (s) => s.generator(/^framer\b/i) ?? s.loads(/framerusercontent\.com\/sites\//) ?? s.loads(/framerusercontent\.com\//) ?? medium(s.marker('framer')) },
  { name: 'Wix', category: 'builder', find: (s) => s.generator(/^wix\.com/i) ?? s.loads(/static\.parastorage\.com\//) ?? s.global('wixBiSession') ?? s.header('x-wix-request-id') ?? medium(s.marker('wix')) },
  { name: 'Squarespace', category: 'builder', find: (s) => s.global('SQUARESPACE_CONTEXT') ?? s.loads(/squarespace-cdn\.com\/|static1\.squarespace\.com\//) ?? s.marker('squarespace') },
  { name: 'Carrd', category: 'builder', find: (s) => s.loads(/\.carrd\.co\//) },
  { name: 'Bubble', category: 'builder', find: (s) => s.loads(/bubble\.io\/|cdn\.bubble\.io/) },
  { name: 'Tilda', category: 'builder', find: (s) => s.loads(/tildacdn\.(com|net)\//) },
  { name: 'Readymag', category: 'builder', find: (s) => s.loads(/readymag\.com\//) },
  { name: 'Unbounce', category: 'builder', find: (s) => s.loads(/unbounce\.com\//) },
  { name: 'Super', category: 'builder', find: (s) => s.loads(/\bsuper\.so\//) },

  // Content and shops
  { name: 'WordPress', category: 'cms', find: (s) => s.generator(/^wordpress\b\s*([\d.]+)?/i) ?? s.loads(/\/wp-(content|includes)\//) ?? medium(s.global('wp')) },
  { name: 'Elementor', category: 'cms', find: (s) => s.generator(/^elementor\b\s*([\d.]+)?/i) ?? s.marker('elementor') },
  { name: 'Ghost', category: 'cms', find: (s) => s.generator(/^ghost\b\s*([\d.]+)?/i) },
  { name: 'Drupal', category: 'cms', find: (s) => s.generator(/^drupal\b\s*([\d.]+)?/i) ?? s.global('Drupal') ?? s.header('x-generator', /drupal/i) },
  { name: 'HubSpot CMS', category: 'cms', find: (s) => s.generator(/^hubspot/i) ?? s.marker('hubspot') },
  { name: 'Contentful', category: 'cms', find: (s) => medium(s.loads(/ctfassets\.net\//)) },
  { name: 'Sanity', category: 'cms', find: (s) => medium(s.loads(/cdn\.sanity\.io\//)) },
  { name: 'Prismic', category: 'cms', find: (s) => medium(s.loads(/(images|static)\.prismic\.io\/|cdn\.prismic\.io\//)) },
  { name: 'Storyblok', category: 'cms', find: (s) => medium(s.loads(/a\.storyblok\.com\//)) },
  { name: 'DatoCMS', category: 'cms', find: (s) => medium(s.loads(/datocms-assets\.com\//)) },
  { name: 'Shopify', category: 'commerce', find: (s) => s.global('Shopify') ?? s.header('x-shopify-stage') ?? s.header('x-shopid') ?? s.loads(/cdn\.shopify\.com\//) ?? s.marker('shopify') },
  { name: 'WooCommerce', category: 'commerce', find: (s) => s.generator(/^woocommerce\b\s*([\d.]+)?/i) ?? s.marker('woocommerce') },
  { name: 'BigCommerce', category: 'commerce', find: (s) => s.global('BCData') ?? s.loads(/bigcommerce\.com\//) },
  { name: 'Magento', category: 'commerce', find: (s) => s.global('Mage') },

  // Styling
  {
    name: 'Tailwind CSS', category: 'css',
    find: (s) => {
      const banner = /tailwindcss v(\d+\.\d+\.\d+)/.exec(s.css);
      if (banner) return { evidence: `stylesheet says "tailwindcss v${banner[1]}"`, version: banner[1] };
      // Version 4 writes its theme into a named layer and registers its variables;
      // version 3 sets them all on a universal rule.
      if (/@layer theme/.test(s.css) && /--tw-/.test(s.css)) return { evidence: 'stylesheet has a theme layer and --tw- variables', version: '4' };
      if (/@property --tw-/.test(s.css)) return { evidence: 'stylesheet registers --tw- variables', version: '4' };
      if (/--tw-(ring-offset-shadow|translate-x|border-spacing-x)/.test(s.css)) return { evidence: 'stylesheet sets --tw- variables' };
      if (s.signals.variantClasses >= 8 && s.signals.utilityShare >= 0.3) {
        return { evidence: `${Math.round(s.signals.utilityShare * 100)}% of class names are utility classes`, confidence: 'medium' };
      }
      return null;
    },
  },
  { name: 'Bootstrap', category: 'css', version: 'bootstrap', find: (s) => s.style(/Bootstrap\s+v(\d+\.\d+\.\d+)/, 'stylesheet says "Bootstrap"') ?? s.global('bootstrap') ?? s.style(/--bs-(?:primary|body-bg|gutter-x)/, 'stylesheet sets --bs- variables') },
  { name: 'Bulma', category: 'css', find: (s) => s.style(/bulma\.io\s+v(\d+\.\d+\.\d+)/, 'stylesheet says "bulma.io"') ?? s.style(/--bulma-/, 'stylesheet sets --bulma- variables') },
  { name: 'daisyUI', category: 'css', find: (s) => s.style(/daisyUI\s+(\d+\.\d+\.\d+)/i, 'stylesheet says "daisyUI"') ?? s.style(/--fallback-b1|--color-base-100/, 'stylesheet sets daisyUI theme variables') },
  { name: 'Emotion', category: 'css', find: (s) => s.marker('emotion') },
  { name: 'styled-components', category: 'css', find: (s) => s.marker('styled-components') },

  // Component libraries
  { name: 'Radix UI', category: 'ui', find: (s) => s.marker('radix') },
  {
    // Copied-in code with no signature of its own: inferred from its usual theme
    // variables together with the primitives it is built on.
    name: 'shadcn/ui', category: 'ui',
    find: (s) => {
      const named = SHADCN_VARIABLES.filter((name) => new RegExp(`${name}\\s*:`).test(s.css)).length;
      if (named < SHADCN_VARIABLES.length - 1) return null;
      const primitives = s.signals.markers.includes('radix') || s.signals.markers.includes('data-slot');
      return primitives
        ? { evidence: 'its theme variables, with Radix or data-slot components', confidence: 'medium' }
        : { evidence: 'its theme variables', confidence: 'low' };
    },
  },
  { name: 'Headless UI', category: 'ui', find: (s) => s.marker('headlessui') },
  { name: 'React Aria', category: 'ui', find: (s) => s.marker('react-aria') },
  { name: 'MUI', category: 'ui', find: (s) => s.marker('mui') },
  { name: 'Chakra UI', category: 'ui', find: (s) => s.style(/--chakra-/, 'stylesheet sets --chakra- variables') ?? s.marker('chakra') },
  { name: 'Mantine', category: 'ui', find: (s) => s.style(/--mantine-/, 'stylesheet sets --mantine- variables') ?? s.marker('mantine') },
  { name: 'Ant Design', category: 'ui', find: (s) => s.marker('antd') },
  { name: 'Lucide', category: 'ui', find: (s) => s.marker('lucide') },
  { name: 'Font Awesome', category: 'ui', find: (s) => s.loads(/fontawesome\.com\/|font-awesome/i) ?? s.style(/Font Awesome (?:Free |Pro )?(\d+\.\d+\.\d+)/, 'stylesheet says "Font Awesome"') ?? s.marker('fontawesome') },

  // Motion and 3D
  { name: 'GSAP', category: 'animation', version: 'gsap', find: (s) => s.global('gsap') ?? s.loads(/\/gsap(\.min)?\.js|gsap@/) },
  { name: 'ScrollTrigger', category: 'animation', find: (s) => s.global('ScrollTrigger') ?? s.loads(/ScrollTrigger(\.min)?\.js/) },
  { name: 'Lenis', category: 'animation', version: 'lenis', find: (s) => s.global('lenis') ?? s.marker('lenis') },
  { name: 'Locomotive Scroll', category: 'animation', find: (s) => s.marker('locomotive') },
  { name: 'ScrollMagic', category: 'animation', find: (s) => s.global('ScrollMagic') },
  { name: 'AOS', category: 'animation', find: (s) => s.marker('aos') },
  { name: 'Motion', category: 'animation', find: (s) => medium(s.marker('projection-id')) },
  { name: 'Webflow Interactions', category: 'animation', find: (s) => s.marker('webflow-interactions') },
  { name: 'Barba.js', category: 'animation', find: (s) => s.marker('barba') },
  { name: 'Swiper', category: 'animation', find: (s) => s.global('Swiper') ?? s.marker('swiper') },
  { name: 'Splide', category: 'animation', find: (s) => s.marker('splide') },
  { name: 'Lottie', category: 'animation', find: (s) => s.global('lottie', 'bodymovin') ?? s.marker('lottie') ?? s.loads(/lottie(-player|-web)?(\.min)?\.js|\.lottie$/) },
  { name: 'Rive', category: 'animation', find: (s) => s.global('rive') ?? s.loads(/rive-app|\.riv$/) },
  { name: 'Three.js', category: 'animation', version: 'three', find: (s) => s.global('__THREE__') ?? s.loads(/\/three(\.module)?(\.min)?\.js|three@/) },
  { name: 'Spline', category: 'animation', find: (s) => s.marker('spline') ?? s.loads(/prod\.spline\.design\//) },
  { name: 'model-viewer', category: 'animation', find: (s) => s.marker('model-viewer') },

  // Fonts
  { name: 'Google Fonts', category: 'fonts', find: (s) => s.loads(/fonts\.(googleapis|gstatic)\.com\//) },
  { name: 'Adobe Fonts', category: 'fonts', find: (s) => s.loads(/use\.typekit\.net\/|p\.typekit\.net\//) ?? s.global('Typekit') },
  { name: 'Fontshare', category: 'fonts', find: (s) => s.loads(/api\.fontshare\.com\/|cdn\.fontshare\.com\//) },
  { name: 'Bunny Fonts', category: 'fonts', find: (s) => s.loads(/fonts\.bunny\.net\//) },

  // Hosting and delivery
  { name: 'Vercel', category: 'hosting', find: (s) => s.header('x-vercel-id') ?? s.header('server', /^vercel$/i) },
  { name: 'Netlify', category: 'hosting', find: (s) => s.header('x-nf-request-id') ?? s.header('server', /^netlify/i) },
  { name: 'Cloudflare', category: 'hosting', find: (s) => s.header('cf-ray') ?? s.header('server', /^cloudflare$/i) },
  { name: 'Amazon CloudFront', category: 'hosting', find: (s) => s.header('x-amz-cf-id') },
  { name: 'Fastly', category: 'hosting', find: (s) => s.header('x-fastly-request-id') ?? s.header('x-served-by', /^cache-/) },
  { name: 'Akamai', category: 'hosting', find: (s) => s.header('server', /akamai/i) ?? s.header('x-akamai-transformed') },
  { name: 'GitHub Pages', category: 'hosting', find: (s) => s.header('x-github-request-id') ?? s.header('server', /^github\.com$/i) },
  { name: 'Fly.io', category: 'hosting', find: (s) => s.header('fly-request-id') },
  { name: 'Render', category: 'hosting', find: (s) => s.header('x-render-origin-server') },
  { name: 'Heroku', category: 'hosting', find: (s) => s.header('via', /vegur|heroku/i) },
  { name: 'Kinsta', category: 'hosting', find: (s) => s.header('x-kinsta-cache') },
  { name: 'WP Engine', category: 'hosting', find: (s) => s.header('x-powered-by', /wp engine/i) },
  { name: 'Google Cloud', category: 'hosting', find: (s) => s.header('server', /^google frontend$/i) ?? s.header('x-cloud-trace-context') },

  // Server software
  { name: 'nginx', category: 'server', find: (s) => s.header('server', /^nginx/i) },
  { name: 'Apache', category: 'server', find: (s) => s.header('server', /^apache/i) },
  { name: 'Express', category: 'server', find: (s) => s.header('x-powered-by', /^express$/i) },
  { name: 'PHP', category: 'server', find: (s) => s.header('x-powered-by', /^php(?:\/([\d.]+))?/i) },
  { name: 'ASP.NET', category: 'server', find: (s) => s.header('x-powered-by', /asp\.net/i) ?? s.header('x-aspnet-version') },

  // Analytics and marketing
  { name: 'Google Tag Manager', category: 'analytics', find: (s) => s.loads(/googletagmanager\.com\/gtm\.js/) },
  { name: 'Google Analytics', category: 'analytics', find: (s) => s.loads(/google-analytics\.com\/|googletagmanager\.com\/gtag\/js/) ?? s.global('gtag') },
  { name: 'Segment', category: 'analytics', find: (s) => s.loads(/cdn\.segment\.com\//) ?? s.global('segment') },
  { name: 'PostHog', category: 'analytics', find: (s) => s.global('posthog') ?? s.loads(/posthog\.com\/|\/posthog(\.min)?\.js/) },
  { name: 'Mixpanel', category: 'analytics', find: (s) => s.global('mixpanel') ?? s.loads(/cdn\.mxpnl\.com\//) },
  { name: 'Amplitude', category: 'analytics', find: (s) => s.global('amplitude') ?? s.loads(/cdn\.amplitude\.com\//) },
  { name: 'Plausible', category: 'analytics', find: (s) => s.global('plausible') ?? s.loads(/plausible\.io\/js\//) },
  { name: 'Fathom', category: 'analytics', find: (s) => s.global('fathom') ?? s.loads(/cdn\.usefathom\.com\//) },
  { name: 'Vercel Analytics', category: 'analytics', find: (s) => s.loads(/\/_vercel\/(insights|speed-insights)\/|va\.vercel-scripts\.com\//) },
  { name: 'Hotjar', category: 'analytics', find: (s) => s.global('hj') ?? s.loads(/static\.hotjar\.com\//) },
  { name: 'Microsoft Clarity', category: 'analytics', find: (s) => s.global('clarity') ?? s.loads(/clarity\.ms\//) },
  { name: 'Heap', category: 'analytics', find: (s) => s.global('heap') ?? s.loads(/cdn\.heapanalytics\.com\//) },
  { name: 'Meta Pixel', category: 'analytics', find: (s) => s.global('fbq') ?? s.loads(/connect\.facebook\.net\//) },
  { name: 'LinkedIn Insight', category: 'analytics', find: (s) => s.loads(/snap\.licdn\.com\//) },
  { name: 'X Pixel', category: 'analytics', find: (s) => s.global('twq') ?? s.loads(/static\.ads-twitter\.com\//) },
  { name: 'HubSpot', category: 'analytics', find: (s) => s.loads(/js\.hs-scripts\.com\/|js\.hs-analytics\.net\//) ?? s.global('_hsq') },
  { name: 'Klaviyo', category: 'analytics', find: (s) => s.global('klaviyo') ?? s.loads(/static\.klaviyo\.com\//) },
  { name: 'Optimizely', category: 'analytics', find: (s) => s.loads(/cdn\.optimizely\.com\//) },
  { name: 'VWO', category: 'analytics', find: (s) => s.loads(/dev\.visualwebsiteoptimizer\.com\//) },

  // Other services
  { name: 'Sentry', category: 'service', find: (s) => s.global('__SENTRY__', 'Sentry') ?? s.loads(/browser\.sentry-cdn\.com\/|\.ingest\.(us\.|de\.)?sentry\.io\//) },
  { name: 'Datadog RUM', category: 'service', find: (s) => s.global('DD_RUM') ?? s.loads(/datadoghq-browser-agent\.com\//) },
  { name: 'Intercom', category: 'service', find: (s) => s.global('Intercom') ?? s.loads(/widget\.intercom\.io\//) ?? s.marker('intercom') },
  { name: 'Crisp', category: 'service', find: (s) => s.global('$crisp') ?? s.loads(/client\.crisp\.chat\//) },
  { name: 'Drift', category: 'service', find: (s) => s.global('drift') ?? s.loads(/js\.driftt\.com\//) },
  { name: 'Zendesk', category: 'service', find: (s) => s.global('zE') ?? s.loads(/static\.zdassets\.com\//) },
  { name: 'Stripe', category: 'service', find: (s) => s.loads(/js\.stripe\.com\//) ?? s.global('Stripe') },
  { name: 'Clerk', category: 'service', find: (s) => s.global('Clerk') ?? s.loads(/clerk\.(accounts\.dev|com)\/|\/npm\/@clerk\//) },
  { name: 'Supabase', category: 'service', find: (s) => medium(s.loads(/\.supabase\.co\//)) },
  { name: 'Firebase', category: 'service', find: (s) => s.loads(/gstatic\.com\/firebasejs\/|firebaseio\.com\/|firebaseapp\.com\//) },
  { name: 'Algolia', category: 'service', find: (s) => s.loads(/algolia\.net\/|algolianet\.com\/|\/npm\/(algoliasearch|@docsearch)/) },
  { name: 'Cloudinary', category: 'service', find: (s) => s.loads(/res\.cloudinary\.com\//) },
  { name: 'imgix', category: 'service', find: (s) => s.loads(/\.imgix\.net\//) },
  { name: 'Mux', category: 'service', find: (s) => s.loads(/stream\.mux\.com\/|image\.mux\.com\//) },
  { name: 'Wistia', category: 'service', find: (s) => s.loads(/fast\.wistia\.(com|net)\//) },
  { name: 'Vimeo', category: 'service', find: (s) => s.loads(/player\.vimeo\.com\//) },
  { name: 'YouTube', category: 'service', find: (s) => s.loads(/youtube(-nocookie)?\.com\/embed\//) },
  { name: 'Calendly', category: 'service', find: (s) => s.global('Calendly') ?? s.loads(/assets\.calendly\.com\//) },
  { name: 'Typeform', category: 'service', find: (s) => s.loads(/embed\.typeform\.com\//) },
  { name: 'reCAPTCHA', category: 'service', find: (s) => s.global('grecaptcha') ?? s.loads(/google\.com\/recaptcha\/|gstatic\.com\/recaptcha\//) },
  { name: 'hCaptcha', category: 'service', find: (s) => s.global('hcaptcha') ?? s.loads(/hcaptcha\.com\//) },
  { name: 'Cloudflare Turnstile', category: 'service', find: (s) => s.global('turnstile') ?? s.loads(/challenges\.cloudflare\.com\/turnstile\//) },
  { name: 'OneTrust', category: 'service', find: (s) => s.global('OneTrust') ?? s.loads(/cdn\.cookielaw\.org\//) },
  { name: 'Cookiebot', category: 'service', find: (s) => s.global('Cookiebot') ?? s.loads(/consent\.cookiebot\.com\//) },
];

/** Frameworks that are built on another one, which is then in use too. */
const BUILT_ON: Record<string, string> = {
  'Next.js': 'React',
  Remix: 'React',
  'React Router': 'React',
  Gatsby: 'React',
  Docusaurus: 'React',
  Nuxt: 'Vue',
  VitePress: 'Vue',
  SvelteKit: 'Svelte',
};

const CATEGORY_ORDER: TechCategory[] = [
  'framework', 'builder', 'cms', 'commerce', 'css', 'ui', 'animation', 'fonts', 'hosting', 'server', 'analytics', 'service',
];

/**
 * Names what a page is built with, from the signs gathered while it was open.
 * Listed by category, in the order the rules are written.
 */
export function detectTech(signals: TechSignals | null, observed: Partial<TechObserved> = {}): TechFinding[] {
  const safe: TechSignals = signals ?? {
    generators: [], resources: [], globals: [], versions: {}, markers: [], inlineCss: '', utilityShare: 0, variantClasses: 0,
  };
  const headers = observed.headers ?? {};
  const css = [...(observed.stylesheets ?? []), safe.inlineCss].join('\n');

  const seen: Seen = {
    signals: safe,
    headers,
    css,
    loads: (pattern) => {
      const address = safe.resources.find((r) => pattern.test(r));
      return address ? { evidence: `loads ${shortAddress(address)}` } : null;
    },
    global: (...names) => {
      const name = names.find((n) => safe.globals.includes(n));
      return name ? { evidence: `page defines ${name}` } : null;
    },
    marker: (...names) => {
      const name = names.find((n) => safe.markers.includes(n));
      return name ? { evidence: `markup has its ${name} sign` } : null;
    },
    generator: (pattern) => {
      for (const content of safe.generators) {
        const match = pattern.exec(content);
        if (match) return { evidence: `generator tag "${content}"`, ...(match[1] ? { version: match[1] } : {}) };
      }
      return null;
    },
    header: (name, pattern) => {
      const value = headers[name];
      if (value === undefined) return null;
      if (!pattern) return { evidence: `sends the ${name} header` };
      const match = pattern.exec(value);
      return match ? { evidence: `${name}: ${value.slice(0, 60)}`, ...(match[1] ? { version: match[1] } : {}) } : null;
    },
    style: (pattern, what) => {
      const match = pattern.exec(css);
      return match ? { evidence: what, ...(match[1] ? { version: match[1] } : {}) } : null;
    },
  };

  const findings: TechFinding[] = [];
  for (const rule of RULES) {
    let hit: Hit | null = null;
    try {
      hit = rule.find(seen);
    } catch {
      // One bad rule must not cost the rest
    }
    if (!hit) continue;
    const reported = rule.version ? safe.versions[rule.version] : undefined;
    const version = hit.version ?? (reported && (rule.plausible?.(reported) ?? true) ? reported : undefined);
    findings.push({
      name: rule.name,
      category: rule.category,
      ...(version ? { version } : {}),
      confidence: hit.confidence ?? 'high',
      evidence: hit.evidence,
    });
  }

  for (const [name, base] of Object.entries(BUILT_ON)) {
    if (!findings.some((f) => f.name === name) || findings.some((f) => f.name === base)) continue;
    const version = safe.versions[base.toLowerCase()];
    findings.push({ name: base, category: 'framework', ...(version ? { version } : {}), confidence: 'high', evidence: `${name} is built on it` });
  }

  return findings.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category));
}

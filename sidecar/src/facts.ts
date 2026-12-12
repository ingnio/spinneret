// Facts about a page that are free to collect while it is open for a
// screenshot. They go into manifest.json so a run can be searched, audited and
// triaged without opening every image.

/** What the page says about itself, read from the DOM. */
export interface DomFacts {
  title: string;
  description: string | null;
  canonical: string | null;
  lang: string | null;
  /** Content of <meta name="robots">, e.g. "noindex, nofollow". */
  robots: string | null;
  /** Text of the first <h1>, and how many there are. */
  h1: string | null;
  h1Count: number;
  /** Open Graph title and image: what shows when the page is shared. */
  ogTitle: string | null;
  ogImage: string | null;
  /** Whether the page declares a mobile viewport. */
  hasViewportMeta: boolean;
  /** Approximate count of visible words. */
  wordCount: number;
  /**
   * Fingerprint of the page's visible text. Two captures with the same value
   * show the same words, so a comparison can catch an edit too small to
   * register as a visual change, such as one digit in a price.
   */
  textHash: string;
  links: { internal: number; external: number };
  images: { total: number; missingAlt: number; broken: number };
  forms: number;
  /** Full scrollable size of the page in CSS pixels. */
  pageWidth: number;
  pageHeight: number;
}

/** How the page loaded, observed from outside it. */
export interface LoadFacts {
  /** How long a loading screen was waited for before capturing, when one was up. */
  loadingScreenMs?: number;
  /** The loading screen was still up when the wait ran out: the capture may show it. */
  loadingScreenStayed?: boolean;
  /** Words of each way in that was pressed on an opening screen ("Enter"). */
  entered?: string[];
  /** Address after redirects, when it differs from the one requested. */
  finalUrl?: string;
  status?: number;
  /** Time from requesting the page until it was ready to read, in milliseconds. */
  loadMs?: number;
  /** Console errors and uncaught exceptions. `count` is the true total. */
  consoleErrors?: { count: number; messages: string[] };
  /** Sub-resources that failed to load or returned 4xx/5xx. */
  failedRequests?: { count: number; items: { url: string; reason: string }[] };
}

export type PageFacts = Partial<DomFacts> & LoadFacts;

/** Longest text kept for any one message or field. */
const MAX_TEXT = 300;
/** How many console messages and failed requests are listed per page. */
const MAX_LISTED = 10;

export function clip(text: string, max = MAX_TEXT): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/**
 * Runs in the page. Self-contained, with no named inner functions, because it
 * is serialised and sent to the browser.
 */
export function collectDomFacts(): DomFacts {
  const meta = new Map<string, string>();
  for (const el of Array.from(document.querySelectorAll('meta[name], meta[property]'))) {
    const key = (el.getAttribute('name') ?? el.getAttribute('property') ?? '').toLowerCase();
    const value = el.getAttribute('content');
    if (key && value !== null && !meta.has(key)) meta.set(key, value.trim());
  }

  let internal = 0;
  let external = 0;
  for (const a of Array.from(document.querySelectorAll('a[href]'))) {
    const href = (a as HTMLAnchorElement).href;
    if (!/^https?:/i.test(href)) continue;
    try {
      if (new URL(href).host === location.host) internal++;
      else external++;
    } catch {
      // Not a usable link
    }
  }

  const images = Array.from(document.images);
  const h1s = Array.from(document.querySelectorAll('h1'));
  const firstH1 = h1s.length > 0 ? (h1s[0].textContent ?? '').replace(/\s+/g, ' ').trim() : null;
  const text = document.body ? document.body.innerText : '';
  // FNV-1a over the text with whitespace collapsed
  const normalised = text.replace(/\s+/g, ' ').trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalised.length; i++) {
    hash ^= normalised.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const scroller = document.scrollingElement ?? document.documentElement;
  // A page that scrolls inside an element that fills the window is as tall as
  // what scrolls there, with whatever sits above and below it
  let pageHeight = scroller.scrollHeight;
  if (pageHeight <= window.innerHeight + 1 && document.body && document.body.scrollHeight <= window.innerHeight + 1) {
    let tallest = 0;
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*')).slice(0, 5000)) {
      if (el.scrollHeight <= el.clientHeight + 50 || el.scrollHeight <= tallest) continue;
      if (el.clientHeight < window.innerHeight * 0.5 || el.clientWidth < window.innerWidth * 0.5) continue;
      if (!/auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) continue;
      tallest = el.scrollHeight;
      pageHeight = Math.max(window.innerHeight, window.innerHeight - el.clientHeight + el.scrollHeight);
    }
  }
  const canonical = document.querySelector('link[rel="canonical"]');

  return {
    title: document.title.replace(/\s+/g, ' ').trim().slice(0, 300),
    description: (meta.get('description') ?? null)?.slice(0, 300) ?? null,
    canonical: canonical ? (canonical as HTMLLinkElement).href : null,
    lang: document.documentElement.getAttribute('lang'),
    robots: meta.get('robots') ?? null,
    h1: firstH1 === null ? null : firstH1.slice(0, 300),
    h1Count: h1s.length,
    ogTitle: (meta.get('og:title') ?? null)?.slice(0, 300) ?? null,
    ogImage: meta.get('og:image') ?? null,
    hasViewportMeta: meta.has('viewport'),
    wordCount: text.split(/\s+/).filter(Boolean).length,
    textHash: (hash >>> 0).toString(16).padStart(8, '0'),
    links: { internal, external },
    images: {
      total: images.length,
      missingAlt: images.filter((img) => !img.hasAttribute('alt')).length,
      broken: images.filter((img) => img.complete && img.naturalWidth === 0 && img.getAttribute('src')).length,
    },
    forms: document.forms.length,
    pageWidth: scroller.scrollWidth,
    pageHeight,
  };
}

/** A page that can report console and network events. */
export interface ObservablePage {
  on?: (event: string, handler: (arg: any) => void) => unknown;
}

/**
 * Starts recording a page's errors and failed sub-resources. Call before
 * navigating; read the result once the page has been captured.
 */
export function watchPage(page: ObservablePage, pageUrl: string): () => Pick<LoadFacts, 'consoleErrors' | 'failedRequests'> {
  let errorCount = 0;
  const messages: string[] = [];
  let failedCount = 0;
  const failed: { url: string; reason: string }[] = [];

  const noteError = (text: string) => {
    errorCount++;
    if (messages.length < MAX_LISTED) messages.push(clip(text));
  };
  const noteFailure = (url: string, reason: string) => {
    // The page's own failure is reported as the capture failing, not here
    if (url === pageUrl) return;
    failedCount++;
    if (failed.length < MAX_LISTED) failed.push({ url: clip(url, 500), reason: clip(reason, 120) });
  };

  if (page.on) {
    page.on('console', (msg) => {
      if (msg?.type?.() === 'error') noteError(String(msg.text?.() ?? ''));
    });
    page.on('pageerror', (err) => noteError(String(err?.message ?? err)));
    page.on('requestfailed', (req) => {
      const reason = String(req?.failure?.()?.errorText ?? 'failed');
      // Requests the page itself cancels (aborted fetches, navigations) are noise
      if (/ERR_ABORTED/.test(reason)) return;
      noteFailure(String(req?.url?.() ?? ''), reason);
    });
    page.on('response', (res) => {
      const status = Number(res?.status?.() ?? 0);
      if (status >= 400) noteFailure(String(res?.url?.() ?? ''), `HTTP ${status}`);
    });
  }

  return () => ({
    ...(errorCount > 0 ? { consoleErrors: { count: errorCount, messages } } : {}),
    ...(failedCount > 0 ? { failedRequests: { count: failedCount, items: failed } } : {}),
  });
}

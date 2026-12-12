// Scrolling a page from top to bottom before it is captured, so content that
// only loads or appears when scrolled into view (lazy images, scroll-triggered
// reveals) is present in a full-page screenshot.
//
// What scrolls is usually the document. On some pages it is <body>, and on
// others an element that fills the window while the document stays one screen
// tall; the page is then captured screen by screen (see stitch.ts).

export interface ScrollOptions {
  /** Pause after each step, giving observers and lazy loaders time to react. */
  stepPauseMs: number;
  /** Give up scrolling after this long, e.g. on pages that keep growing. */
  maxDurationMs: number;
  /** Don't scroll past this height. Guards against infinite-scroll feeds. */
  maxHeightPx: number;
  /** How long to wait afterwards for images that started loading. */
  imageWaitMs: number;
}

export const DEFAULT_SCROLL_OPTIONS: ScrollOptions = {
  stepPauseMs: 120,
  maxDurationMs: 15_000,
  maxHeightPx: 60_000,
  imageWaitMs: 5_000,
};

/**
 * Runs in the page. Steps down the page, returns to the top, then waits for
 * images that began loading along the way.
 *
 * It must stay self-contained: it is serialised and sent to the browser, so it
 * cannot call other functions from this module, and it avoids named inner
 * functions because some bundlers wrap those in helpers the page doesn't have.
 */
export async function scrollThroughPage(opts: ScrollOptions): Promise<{ height: number; steps: number; inner: boolean }> {
  const started = Date.now();
  // Some pages scroll <body> and leave the document itself one screen tall
  const root = document.scrollingElement ?? document.documentElement;
  const body = document.body;
  let scroller: Element =
    root.scrollHeight <= window.innerHeight + 1 && body && body.scrollHeight > window.innerHeight + 1 ? body : root;
  // Others scroll inside an element that fills the window, and neither of those moves
  let inner = false;
  if (scroller.scrollHeight <= window.innerHeight + 1 && body) {
    for (const el of Array.from(body.querySelectorAll<HTMLElement>('*')).slice(0, 5000)) {
      if (el.scrollHeight <= el.clientHeight + 50) continue;
      if (el.clientHeight < window.innerHeight * 0.5 || el.clientWidth < window.innerWidth * 0.5) continue;
      if (!/auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) continue;
      if (inner && el.scrollHeight <= scroller.scrollHeight) continue;
      scroller = el;
      inner = true;
    }
  }
  // A page that snaps to its sections would not stop where it is told to
  if (inner) (scroller as HTMLElement).style.setProperty('scroll-snap-type', 'none', 'important');
  const step = Math.max(200, Math.floor(window.innerHeight * 0.8));
  let position = 0;
  let steps = 0;

  // The height is re-read every step because lazy content makes pages grow
  while (Date.now() - started < opts.maxDurationMs) {
    const bottom = Math.min(scroller.scrollHeight, opts.maxHeightPx) - (inner ? scroller.clientHeight : window.innerHeight);
    if (position >= bottom) break;
    position = Math.min(position + step, bottom);
    scroller.scrollTo({ top: position, behavior: 'instant' });
    steps++;
    await new Promise((resolve) => setTimeout(resolve, opts.stepPauseMs));
  }

  scroller.scrollTo({ top: 0, behavior: 'instant' });

  const loading = Array.from(document.images).filter((img) => !img.complete);
  if (loading.length > 0) {
    await Promise.race([
      Promise.all(
        loading.map(
          (img) =>
            new Promise((resolve) => {
              img.addEventListener('load', resolve, { once: true });
              img.addEventListener('error', resolve, { once: true });
            }),
        ),
      ),
      new Promise((resolve) => setTimeout(resolve, opts.imageWaitMs)),
    ]);
  }

  // Let the page settle back at the top (sticky headers, scroll listeners)
  await new Promise((resolve) => setTimeout(resolve, 150));

  return { height: scroller.scrollHeight, steps, inner };
}

export type ScrollVideoSpeed = 'slow' | 'normal' | 'fast';

/** Glide speeds in CSS pixels per second. */
export const GLIDE_SPEEDS: Record<ScrollVideoSpeed, number> = { slow: 250, normal: 500, fast: 1000 };

export interface GlideOptions {
  pxPerSecond: number;
  /** Pause at the top before moving and at the bottom before stopping. */
  holdMs: number;
  /** Stop gliding after this long, however much page is left. */
  maxDurationMs: number;
  /** Don't glide past this height. Guards against infinite-scroll feeds. */
  maxHeightPx: number;
}

export const DEFAULT_GLIDE_OPTIONS: Omit<GlideOptions, 'pxPerSecond'> = {
  holdMs: 800,
  maxDurationMs: 120_000,
  maxHeightPx: 60_000,
};

/**
 * Runs in the page while it is being recorded. Scrolls from the top to the
 * bottom at a constant speed, one step per animation frame, holding briefly
 * at each end. Self-contained for the same reason as scrollThroughPage.
 */
export async function glideDownPage(opts: GlideOptions): Promise<{ height: number; durationMs: number }> {
  const scroller = document.scrollingElement ?? document.documentElement;
  window.scrollTo({ top: 0, behavior: 'instant' });
  await new Promise((resolve) => setTimeout(resolve, opts.holdMs));

  const started = performance.now();
  for (;;) {
    const elapsed = performance.now() - started;
    // Re-read the height each frame: lazy content makes pages grow mid-glide
    const bottom = Math.max(0, Math.min(scroller.scrollHeight, opts.maxHeightPx) - window.innerHeight);
    const target = Math.min((elapsed / 1000) * opts.pxPerSecond, bottom);
    window.scrollTo({ top: target, behavior: 'instant' });
    if (target >= bottom || elapsed >= opts.maxDurationMs) break;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }

  await new Promise((resolve) => setTimeout(resolve, opts.holdMs));
  return { height: scroller.scrollHeight, durationMs: performance.now() - started };
}

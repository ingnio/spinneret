// Scrolling a page from top to bottom before it is captured, so content that
// only loads or appears when scrolled into view (lazy images, scroll-triggered
// reveals) is present in a full-page screenshot.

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
export async function scrollThroughPage(opts: ScrollOptions): Promise<{ height: number; steps: number }> {
  const started = Date.now();
  const scroller = document.scrollingElement ?? document.documentElement;
  const step = Math.max(200, Math.floor(window.innerHeight * 0.8));
  let position = 0;
  let steps = 0;

  // The height is re-read every step because lazy content makes pages grow
  while (Date.now() - started < opts.maxDurationMs) {
    const bottom = Math.min(scroller.scrollHeight, opts.maxHeightPx) - window.innerHeight;
    if (position >= bottom) break;
    position = Math.min(position + step, bottom);
    window.scrollTo({ top: position, behavior: 'instant' });
    steps++;
    await new Promise((resolve) => setTimeout(resolve, opts.stepPauseMs));
  }

  window.scrollTo({ top: 0, behavior: 'instant' });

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

  return { height: scroller.scrollHeight, steps };
}

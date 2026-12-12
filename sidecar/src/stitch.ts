// Capturing a page one screen at a time and joining the shots.
//
// A full-page screenshot is taken with the page scrolled to the top. Pages
// that only draw what is on screen (scroll-driven reveals, content mounted and
// unmounted as it enters and leaves view) come out with bare stretches where
// their sections should be. Scrolling to each screen in turn and shooting just
// the viewport captures them as a visitor sees them.
//
// It is also the only way to capture a page that scrolls inside an element
// that fills the window: the document is one screen tall, so a full-page shot
// is one screen. There the element is the frame: its screens are joined, with
// whatever the page keeps above and below it (a header, a player bar) once.

import sharp from 'sharp';

export interface StitchOptions {
  /** Pause on each screen before it is shot, so reveals can run. */
  pauseMs: number;
  /** Don't capture past this height. Guards against infinite-scroll feeds. */
  maxHeightPx: number;
  /** Use the joined image only if it is at least this share of the full-page shot's height. */
  minHeightShare: number;
}

export const DEFAULT_STITCH_OPTIONS: StitchOptions = {
  pauseMs: 500,
  maxHeightPx: 60_000,
  minHeightShare: 0.9,
};

export interface ScreenStep {
  /** Page position to bring to the top of the viewport, in CSS pixels. */
  top: number;
  pauseMs: number;
  /** Hide headers and other bars that stay in place while the page scrolls. */
  hidePinned: boolean;
}

export interface ScreenState {
  /** Where the page actually ended up; less than asked for near the bottom. */
  scrollTop: number;
  pageHeight: number;
  viewportHeight: number;
  /**
   * Where what scrolls sits in the viewport and how tall it is, when the page
   * scrolls inside an element. Absent for a page that scrolls as a whole.
   */
  frameTop?: number;
  frameHeight?: number;
  /** Set when what scrolls is narrower than the window: what is beside it stays put. */
  frameLeft?: number;
  frameWidth?: number;
  /** The page scrolls inside an element, not as a whole. */
  inner?: boolean;
}

/**
 * How much of a full-page shot is one bare stretch: the longest run of rows
 * that are a single flat colour, as a share of the image's height.
 */
export type MeasureEmpty = (image: Buffer) => Promise<{ share: number; height: number }>;

export const measureEmpty: MeasureEmpty = async (image) => {
  const meta = await sharp(image, { limitInputPixels: false }).metadata();
  const height = meta.height ?? 0;
  if (height === 0) return { share: 0, height };
  const rows = Math.max(1, Math.min(4000, Math.round(height / 8)));
  const width = 48;
  const { data, info } = await sharp(image, { limitInputPixels: false })
    .resize({ width, height: rows, fit: 'fill', kernel: 'nearest' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let longest = 0;
  let run = 0;
  for (let y = 0; y < rows; y++) {
    let low = 255;
    let high = 0;
    for (let x = 0; x < width; x++) {
      const value = data[(y * width + x) * info.channels];
      if (value < low) low = value;
      if (value > high) high = value;
    }
    run = high - low <= 6 ? run + 1 : 0;
    if (run > longest) longest = run;
  }
  return { share: longest / rows, height };
};

/**
 * Runs in the page. Scrolls to one screen and reports where the page is.
 *
 * Bars that stay put while the page scrolls (a fixed header, a stuck sub-menu,
 * a chat button) would otherwise repeat in every shot, so on request they are
 * hidden; each call first puts back what the previous one hid. Tall pinned
 * elements are left alone: those are scroll scenes, and are the content.
 *
 * Self-contained for the same reason as scrollThroughPage in scroll.ts.
 */
export async function showScreen(step: ScreenStep): Promise<ScreenState> {
  const MARK = 'data-spinneret-pinned';
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${MARK}]`))) {
    const saved = JSON.parse(el.getAttribute(MARK) ?? '[]') as string[];
    el.removeAttribute(MARK);
    ['visibility', 'transition'].forEach((property, i) => {
      if (saved[i * 2]) el.style.setProperty(property, saved[i * 2], saved[i * 2 + 1]);
      else el.style.removeProperty(property);
    });
  }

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
  scroller.scrollTo({ top: step.top, behavior: 'instant' });
  await new Promise((resolve) => setTimeout(resolve, step.pauseMs));

  if (step.hidePinned) {
    const tallest = window.innerHeight * 0.4;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const position = getComputedStyle(el).position;
      if (position !== 'fixed' && position !== 'sticky') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0 || rect.height > tallest) continue;
      if (rect.bottom <= 0 || rect.top >= window.innerHeight) continue;
      if (position === 'sticky') {
        // Only hide it while it is stuck: where it would sit unpinned differs from where it is
        const value = el.style.getPropertyValue('position');
        const priority = el.style.getPropertyPriority('position');
        el.style.setProperty('position', 'static', 'important');
        const unpinnedTop = el.getBoundingClientRect().top;
        if (value) el.style.setProperty('position', value, priority);
        else el.style.removeProperty('position');
        if (Math.abs(unpinnedTop - rect.top) < 1) continue;
      }
      el.setAttribute(
        MARK,
        JSON.stringify([
          el.style.getPropertyValue('visibility'),
          el.style.getPropertyPriority('visibility'),
          el.style.getPropertyValue('transition'),
          el.style.getPropertyPriority('transition'),
        ]),
      );
      // Without this a transition on visibility would keep the bar in the shot
      el.style.setProperty('transition', 'none', 'important');
      el.style.setProperty('visibility', 'hidden', 'important');
    }
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  }

  if (!inner) return { scrollTop: scroller.scrollTop, pageHeight: scroller.scrollHeight, viewportHeight: window.innerHeight };
  const frame = scroller.getBoundingClientRect();
  const frameTop = Math.max(0, Math.round(frame.top + scroller.clientTop));
  const narrow = scroller.clientWidth < window.innerWidth - 40;
  return {
    ...(narrow ? { frameLeft: Math.max(0, Math.round(frame.left + scroller.clientLeft)), frameWidth: scroller.clientWidth } : {}),
    scrollTop: scroller.scrollTop,
    pageHeight: scroller.scrollHeight,
    viewportHeight: window.innerHeight,
    frameTop,
    frameHeight: Math.min(scroller.clientHeight, window.innerHeight - frameTop),
    inner: true,
  };
}

/**
 * The part of a viewport shot that shows the page from `top` down: how far
 * into the shot it starts, and how many rows of it to keep. Null when the page
 * did not scroll far enough for the shot to show `top` at all. On a page that
 * scrolls inside an element, `top` and `pageHeight` are of what scrolls, and the
 * rows are those of the element within the shot.
 */
export function screenRegion(top: number, state: ScreenState, pageHeight: number): { cropTop: number; height: number } | null {
  const frameHeight = state.frameHeight ?? state.viewportHeight;
  const offset = Math.round(top - state.scrollTop);
  if (offset < 0 || offset >= frameHeight) return null;
  const height = Math.min(frameHeight - offset, Math.round(pageHeight - top));
  return height > 0 ? { cropTop: (state.frameTop ?? 0) + offset, height } : null;
}

/** One viewport shot and the rows of it that go into the joined image. All in CSS pixels. */
export interface Tile {
  input: Buffer;
  /** Where the kept rows go in the joined image. */
  top: number;
  cropTop: number;
  height: number;
  /** The columns to keep, when not the whole width of the shot. */
  left?: number;
  width?: number;
}

export type StitchImages = (tiles: Tile[], size: { viewportHeight: number; height: number }) => Promise<Buffer>;

/** Joins the kept rows of each shot into one image. */
export const stitchImages: StitchImages = async (tiles, size) => {
  const meta = await sharp(tiles[0].input).metadata();
  const width = meta.width ?? 0;
  // Shots are in device pixels; everything else here is in CSS pixels
  const scale = (meta.height ?? size.viewportHeight) / size.viewportHeight;
  const height = Math.round(size.height * scale);
  const pieces = await Promise.all(
    tiles.map(async (tile) => {
      const top = Math.round(tile.top * scale);
      const left = Math.min(Math.round((tile.left ?? 0) * scale), width - 1);
      const region = {
        left,
        top: Math.round(tile.cropTop * scale),
        width: tile.width === undefined ? width - left : Math.min(Math.round(tile.width * scale), width - left),
        height: Math.min(Math.round(tile.height * scale), height - top),
      };
      return { input: await sharp(tile.input).extract(region).toBuffer(), left, top };
    }),
  );
  return sharp({ create: { width, height, channels: 3, background: '#ffffff' }, limitInputPixels: false })
    .composite(pieces)
    .png()
    .toBuffer();
};

interface ScreenPage {
  evaluate?: <Arg, Result>(fn: (arg: Arg) => Result, arg: Arg) => Promise<Result>;
  screenshot: (opts: { fullPage: boolean; animations?: 'disabled' | 'allow' }) => Promise<Buffer>;
}

/**
 * Shoots the page screen by screen. Returns the shots and the height they
 * cover, or null when the page could not be scrolled all the way down, in
 * which case the caller keeps the ordinary full-page shot.
 */
export async function captureScreens(
  page: ScreenPage,
  opts: StitchOptions = DEFAULT_STITCH_OPTIONS,
): Promise<{ tiles: Tile[]; height: number; viewportHeight: number } | null> {
  if (!page.evaluate) return null;
  const tiles: Tile[] = [];
  let top = 0;
  let pageHeight = 0;
  let viewportHeight = 0;
  // Where what scrolls sits in the viewport; the whole of it unless the page scrolls inside an element
  let frameTop = 0;
  let below = 0;
  try {
    for (;;) {
      const state = await page.evaluate(showScreen, { top, pauseMs: opts.pauseMs, hidePinned: tiles.length > 0 });
      // Read each time: lazy content makes pages grow as they are scrolled
      pageHeight = Math.min(state.pageHeight, opts.maxHeightPx);
      viewportHeight = state.viewportHeight;
      frameTop = state.frameTop ?? 0;
      below = Math.max(0, viewportHeight - frameTop - (state.frameHeight ?? viewportHeight));
      const region = screenRegion(top, state, pageHeight);
      if (!region) break;
      const input = await page.screenshot({ fullPage: false, animations: 'disabled' });
      // What the page keeps above what scrolls, once, from the first shot
      if (tiles.length === 0 && frameTop > 0) tiles.push({ input, top: 0, cropTop: 0, height: frameTop });
      // What stays put beside what scrolls is shown with the first screen only,
      // as pinned bars are; after that just the columns that moved
      const columns = tiles.length > 0 && state.frameWidth !== undefined ? { left: state.frameLeft ?? 0, width: state.frameWidth } : {};
      tiles.push({ input, top: frameTop + top, ...region, ...columns });
      top += region.height;
      if (top >= pageHeight) break;
    }
  } finally {
    // Put back what was hidden and return to the top, as the page was found
    try {
      await page.evaluate(showScreen, { top: 0, pauseMs: 150, hidePinned: false });
    } catch {
      // Page navigated away — nothing to put back
    }
  }
  if (tiles.length === 0 || top < pageHeight) return null;
  // And what it keeps below, from the last
  if (below > 0) tiles.push({ input: tiles[tiles.length - 1].input, top: frameTop + top, cropTop: viewportHeight - below, height: below });
  return { tiles, height: frameTop + top + below, viewportHeight };
}

// Getting past what stands between loading a page and seeing it: a loading
// screen that counts up while the page's files arrive, and an opening screen
// that waits for the visitor to press "Enter".
//
// A fixed wait after load catches some loading screens and misses others; a
// page captured behind one is a counter on a blank sheet. So after the wait,
// the page is asked what is in front of it:
//   - a loading screen is waited out, for as long as it stays up and no longer
//     than the limit. One is known by what it says ("Loading", "52%"), by what
//     the page calls it, or by its words changing from one look to the next;
//   - an opening screen has its way in pressed, once or twice (some ask
//     "with sound or without?" and then "enter").
// Anything else is left alone. Nothing is pressed on an ordinary page: only
// inside a sheet that covers the window, or on a page that is one screen with
// a few words on it.

export interface GateState {
  /** A loading screen is up. */
  loading: boolean;
  /** Text of a way in that could be pressed, or that was pressed when asked to. */
  enter: string | null;
  /**
   * What the sheet in front of the page says, when there is one; null when
   * there is none. A sheet whose words keep changing is counting up.
   */
  cover: string | null;
}

export interface GateOptions {
  /** Longest to wait for loading screens, all told. */
  maxWaitMs: number;
  /** How often to look. */
  pollMs: number;
  /** Pause after pressing a way in, and after a loading screen goes, for the page to arrive. */
  settleMs: number;
  /** Most ways in to press on one page. */
  maxPresses: number;
  /**
   * How long to keep looking at a sheet in front of the page that says nothing
   * of loading and offers no way in: some show their way in only once the page
   * behind is ready.
   */
  sheetWaitMs: number;
}

export const DEFAULT_GATE_OPTIONS: GateOptions = { maxWaitMs: 20_000, pollMs: 500, settleMs: 1500, maxPresses: 2, sheetWaitMs: 4000 };

/**
 * Runs in the page. Says whether a loading screen is up and whether there is a
 * way in to press, and with `press` presses it.
 *
 * What is in front is found by asking the browser what sits at the middle of
 * the window, then looking up from there for things laid over the window. One
 * holding the page's own navigation, a main heading or much text is the page,
 * not something in front of it. Of those left, the way in is looked for from
 * the innermost out, and the outermost is the sheet.
 *
 * Self-contained, with no named inner functions: it is serialised and sent to
 * the browser.
 */
export function readGate(opts: { press: boolean }): GateState {
  const LOADING_NAME = /pre-?load|(?:^|[-_\s])load(?:er|ing)(?:$|[-_\s])|splash|intro-?(?:screen|overlay)|curtain/i;
  const LOADING_TEXT = /^(?:loading|chargement|laden|cargando|caricamento|please wait|one moment)\b|^\D{0,12}\d{1,3}\s*%?\D{0,12}$/i;
  // A bare verb only from this short list; the others need what they open ("explore the site")
  const ENTER =
    /^(?:(?:click|tap|press)\s+)?(?:here\s+)?(?:to\s+)?(?:(?:enter|begin|start|skip)(?:\s+(?:the|your|our|my|a))?(?:\s+(?:site|website|studio|experience|journey|intro|world|story|now|here))?|(?:explore|launch|discover|continue to|proceed to|view)(?:\s+(?:the|your|our|my|a))?\s+(?:site|website|studio|experience|journey|world|story))(?:\s+with(?:out)?\s+(?:sound|audio|music))?$|^(?:with|without|no)\s+(?:sound|audio|music)$|^(?:sound|audio|music)\s+(?:on|off)$|^(?:click|tap)\s+anywhere(?:\s+to\s+\w+)?$/i;
  const QUIET = /without|no sound|no audio|off|skip/i;
  const viewWidth = window.innerWidth;
  const viewHeight = window.innerHeight;
  const state: GateState = { loading: false, enter: null, cover: null };
  if (!document.body) return state;

  // What is laid over the window, innermost first
  const covers: HTMLElement[] = [];
  for (let el = document.elementFromPoint(viewWidth / 2, viewHeight / 2) as HTMLElement | null; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.position !== 'fixed' && style.position !== 'absolute') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < viewWidth * 0.85 || rect.height < viewHeight * 0.85) continue;
    if (Number(style.opacity) < 0.05 || style.visibility === 'hidden') continue;
    // The page itself, built inside one pinned element
    if ((el.innerText ?? '').replace(/\s+/g, ' ').trim().length > 400 || el.querySelector('main, nav, h1, [role="main"], [role="navigation"]')) break;
    covers.push(el);
  }
  const cover = covers.length > 0 ? covers[covers.length - 1] : null;
  const coverText = cover ? (cover.innerText ?? '').replace(/\s+/g, ' ').trim() : '';
  if (cover) state.cover = coverText.slice(0, 120);

  if (cover) {
    const names = [cover, ...Array.from(cover.querySelectorAll('*')).slice(0, 40)].map((el) => `${el.id} ${typeof el.className === 'string' ? el.className : ''}`).join(' ');
    state.loading = LOADING_TEXT.test(coverText) || (LOADING_NAME.test(names) && coverText.length <= 80);
  }
  // Pages also say so on themselves: <html class="is-loading">
  const root = `${document.documentElement.className} ${document.body.className}`;
  const flagged = /(?:^|\s)(?:is-)?(?:loading|preloading)(?:\s|$)/i.test(root);

  // A way in: inside the sheet, or anywhere on a page that is one screen and a few words
  const words = (document.body.innerText ?? '').split(/\s+/).filter(Boolean).length;
  const scroller = document.scrollingElement ?? document.documentElement;
  const bare = scroller.scrollHeight <= viewHeight * 1.3 && words < 60;
  let way: HTMLElement | null = null;
  let wayText = '';
  for (const scope of cover ? [cover] : bare ? [document.body] : []) {
    for (const el of Array.from(scope.querySelectorAll<HTMLElement>('*')).slice(0, 3000)) {
      const text = (el.innerText ?? '').replace(/\s+/g, ' ').replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').trim();
      if (text.length < 4 || text.length > 40 || !ENTER.test(text)) continue;
      // Never a form's button, nor a link that leaves the site
      if (el.closest('form') || el.matches('input, [type="submit"]')) continue;
      const link = el.closest('a[href]') as HTMLAnchorElement | null;
      if (link && link.origin !== location.origin) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8 || rect.bottom <= 0 || rect.top >= viewHeight || rect.right <= 0 || rect.left >= viewWidth) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.05) continue;
      // The innermost element with the words; of two ways in, the quiet one
      if (way && !way.contains(el) && !(QUIET.test(text) && !QUIET.test(wayText))) continue;
      way = el;
      wayText = text;
    }
  }

  // A loading screen with a way in on it has finished loading
  if (way) {
    state.loading = false;
    state.enter = wayText.slice(0, 40);
    if (opts.press) {
      const rect = way.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, view: window, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
      // Some pages listen for the press, some for the release, most for the click
      way.dispatchEvent(new PointerEvent('pointerdown', at));
      way.dispatchEvent(new MouseEvent('mousedown', at));
      way.dispatchEvent(new PointerEvent('pointerup', at));
      way.dispatchEvent(new MouseEvent('mouseup', at));
      way.click();
    }
  } else if (flagged && !state.loading) {
    state.loading = true;
  }
  return state;
}

interface GatePage {
  evaluate?: <Arg, Result>(fn: (arg: Arg) => Result, arg: Arg) => Promise<Result>;
}

export interface GateResult {
  /** How long a loading screen was waited for. */
  waitedMs: number;
  /** Words of each way in that was pressed. */
  entered: string[];
  /** The loading screen was still up when the limit was reached. */
  timedOut: boolean;
}

/**
 * Waits out a loading screen and presses the way in of an opening screen.
 * A page that cannot be asked, or stops answering, is left as it is.
 */
export async function passGates(
  page: GatePage,
  opts: GateOptions = DEFAULT_GATE_OPTIONS,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<GateResult> {
  const result: GateResult = { waitedMs: 0, entered: [], timedOut: false };
  if (!page.evaluate) return result;
  let failures = 0;
  let lastCover: string | null = null;
  let sheetMs = 0;
  for (;;) {
    let state: GateState;
    let changed = false;
    try {
      state = await page.evaluate(readGate, { press: false });
      // A sheet with no way in is watched for a while: one whose words change is
      // counting up, and one that stays the same may yet show its way in
      const cover = state?.cover ?? null;
      const sheet = cover !== null && !state.enter && result.entered.length === 0;
      changed = sheet && (cover !== lastCover || sheetMs < opts.sheetWaitMs);
      if (sheet) sheetMs = cover !== lastCover ? 0 : sheetMs + opts.pollMs;
      lastCover = cover;
    } catch {
      // Pressing a way in can load another page; give it a moment, then ask again
      if (++failures > 3) break;
      await sleep(opts.pollMs);
      continue;
    }
    if (state?.loading || changed) {
      if (result.waitedMs >= opts.maxWaitMs) {
        result.timedOut = true;
        break;
      }
      await sleep(opts.pollMs);
      result.waitedMs += opts.pollMs;
      continue;
    }
    if (state?.enter && result.entered.length < opts.maxPresses) {
      try {
        const pressed = await page.evaluate(readGate, { press: true });
        if (!pressed?.enter) break;
        result.entered.push(pressed.enter);
      } catch {
        // It was pressed and the page went elsewhere
        result.entered.push(state.enter);
      }
      await sleep(opts.settleMs);
      continue;
    }
    break;
  }
  // What was behind fades or slides in once the screen in front goes
  if (result.waitedMs > 0 && result.entered.length === 0) await sleep(opts.settleMs);
  return result;
}

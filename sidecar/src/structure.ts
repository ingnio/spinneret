// How a page is put together: the full-width sections it is made of, and
// signs of how it is styled. Collected while the page is open for its
// screenshot, because the layout cannot be recovered from the image later.
//
// Nothing here is a judgement. Sections carry no label such as "pricing", and
// the style signals are counts and colours; naming them is left to whatever
// reads the manifest.

/** One full-width block of a page, in the order it appears. */
export interface PageSection {
  /**
   * Position and size in CSS pixels, measured from the top left of the page.
   * Multiply by `image.width / page.pageWidth` for pixels on the screenshot.
   */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Element name in lower case, e.g. "section", "header", "div". */
  tag: string;
  role?: string;
  id?: string;
  /** The element's class attribute, shortened. */
  classes?: string;
  /** Accessible name from aria-label or aria-labelledby. */
  label?: string;
  /** Stays in place while the page scrolls, like a pinned navigation bar. */
  fixed?: true;
  /** The first heading inside the block. */
  heading?: { level: number; text: string };
  /** The start of the block's visible text. */
  text: string;
  words: number;
  /** The block's own background colour, when it sets one. */
  background?: string;
  backgroundImage?: true;
  counts: {
    headings: number;
    links: number;
    buttons: number;
    images: number;
    svgs: number;
    videos: number;
    inputs: number;
    listItems: number;
    /** Expandable items (<details>), as used by most FAQ lists. */
    details: number;
    quotes: number;
    /** Amounts of money in the text, such as "$49". */
    prices: number;
    /** Headings, summaries and buttons that end with a question mark. */
    questions: number;
    /** Size of the largest group of look-alike siblings, such as a row of cards. */
    repeats: number;
  };
}

/** Signs of how the page is styled, including ones a still image cannot show. */
export interface StyleSignals {
  /** The page's own background and text colour. */
  background: string;
  color: string;
  dark: boolean;
  /** Background colours in use, largest first. `weight` is a rough share of the painted area. */
  palette: { color: string; weight: number }[];
  /** Font families in use for text, most used first. */
  fonts: string[];
  /** Largest text size on the page, in CSS pixels. */
  maxFontSize: number;
  /** Elements with a CSS animation. */
  animated: number;
  /** Elements whose animation follows the scroll position. */
  scrollDriven: number;
  /** Elements that stick in place while the page scrolls. */
  sticky: number;
  scrollSnap: boolean;
  /** Elements that blur what is behind them (the "glass" look). */
  backdropBlur: number;
  gradients: number;
  /** Elements set up for 3D transforms. */
  depth3d: number;
  canvases: number;
  videos: number;
  autoplayVideos: number;
  svgs: number;
  iframes: number;
  /** Images covering a good part of the screen. */
  largeImages: number;
  /** Animation, scrolling and 3D libraries recognised on the page. */
  libraries: string[];
}

export interface PageStructure {
  sections: PageSection[];
  style: StyleSignals;
}

/**
 * Runs in the page. Self-contained, with no named inner functions, because it
 * is serialised and sent to the browser.
 *
 * Sections are found by walking down from <body>: an element that only wraps
 * other blocks is opened up, and one that holds content of its own is kept
 * whole. Wrappers are told apart by size (most of the page) or by holding
 * several blocks that each have their own main heading.
 */
export function collectStructure(): PageStructure {
  const MAX_SECTIONS = 80;
  const MAX_SAMPLED = 4000;
  const scroller = document.scrollingElement ?? document.documentElement;
  const viewWidth = document.documentElement.clientWidth || window.innerWidth;
  const viewHeight = window.innerHeight;
  // A page that scrolls inside an element that fills the window is as tall as
  // what scrolls there, with whatever sits above and below it
  let pageHeight = scroller.scrollHeight;
  let scrollsInside: Element | null = null;
  if (pageHeight <= viewHeight + 1 && document.body && document.body.scrollHeight <= viewHeight + 1) {
    let tallest = 0;
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*')).slice(0, 5000)) {
      if (el.scrollHeight <= el.clientHeight + 50 || el.scrollHeight <= tallest) continue;
      if (el.clientHeight < viewHeight * 0.5 || el.clientWidth < window.innerWidth * 0.5) continue;
      if (!/auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) continue;
      tallest = el.scrollHeight;
      scrollsInside = el;
      pageHeight = Math.max(viewHeight, viewHeight - el.clientHeight + el.scrollHeight);
    }
  }
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'BR']);
  const WRAPPERS = new Set(['DIV', 'MAIN', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'NAV', 'ASIDE']);
  const KEPT_WHOLE = new Set(['HEADER', 'NAV', 'FOOTER', 'ASIDE']);

  // --- Sections ---
  const found: { el: Element; fixed: boolean }[] = [];
  const stack: { el: Element; depth: number }[] = document.body ? [{ el: document.body, depth: 0 }] : [];
  while (stack.length > 0 && found.length < MAX_SECTIONS) {
    const { el, depth } = stack.pop()!;
    const isBody = el === document.body;
    const rect = el.getBoundingClientRect();

    // An element with `display: contents` draws no box of its own, so its
    // children are treated as children of the element above it. Frameworks
    // often wrap a whole page in one, which would otherwise hide everything.
    const childNodes: ChildNode[] = [];
    const pending: ChildNode[] = Array.from(el.childNodes).reverse();
    while (pending.length > 0) {
      const node = pending.pop()!;
      if (node.nodeType === 1 && !SKIPPED.has((node as Element).tagName) && getComputedStyle(node as Element).display === 'contents') {
        pending.push(...Array.from(node.childNodes).reverse());
      } else {
        childNodes.push(node);
      }
    }

    const kids: Element[] = [];
    let ownText = false;
    let contentHeight = 0;
    for (const node of childNodes) {
      if (node.nodeType === 3) {
        if ((node.textContent ?? '').trim().length > 0) ownText = true;
        continue;
      }
      if (node.nodeType !== 1) continue;
      const kid = node as Element;
      if (SKIPPED.has(kid.tagName)) continue;
      const style = getComputedStyle(kid);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const box = kid.getBoundingClientRect();
      if (box.width < 1 || box.height < 8) continue;
      if (style.position === 'fixed') {
        // Pinned bars are part of the page; floating widgets are not
        if (kid.tagName === 'HEADER' || kid.tagName === 'NAV' || kid.querySelector('nav')) found.push({ el: kid, fixed: true });
        continue;
      }
      const isWrapper = WRAPPERS.has(kid.tagName) || kid.tagName.includes('-');
      if (!isWrapper) contentHeight += box.height;
      kids.push(kid);
    }
    // A stray paragraph beside large blocks does not make a wrapper a section
    const ownContent = ownText || contentHeight >= Math.max(16, rect.height * 0.15);

    const wide = kids.filter((k) => k.getBoundingClientRect().width >= viewWidth * 0.6);
    const headed = wide.filter((k) => k.querySelector('h1, h2') !== null).length;
    // What the page scrolls inside is one screen tall itself, and so is all that holds it
    const pageSized = isBody || rect.height >= pageHeight * 0.6 || (scrollsInside !== null && el.contains(scrollsInside));
    const opens =
      !ownContent &&
      depth < 12 &&
      (isBody ? kids.length > 0 : wide.length > 0 && !KEPT_WHOLE.has(el.tagName)) &&
      (pageSized || (headed >= 2 && rect.height > viewHeight));

    if (opens) {
      // Pushed in reverse so they come off the stack in page order
      for (let i = kids.length - 1; i >= 0; i--) stack.push({ el: kids[i], depth: depth + 1 });
    } else if (!isBody || kids.length > 0 || ownContent) {
      found.push({ el, fixed: false });
    }
  }

  const sections: PageSection[] = [];
  for (const { el, fixed } of found) {
    const rect = el.getBoundingClientRect();
    if (rect.height < 8) continue;
    const style = getComputedStyle(el);
    const text = ((el as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim();
    // A block with nothing to see in it (no text, picture, control or
    // background image) is spacing between sections, not a section.
    const empty =
      text === '' &&
      style.backgroundImage === 'none' &&
      el.querySelector('img, picture, svg, video, iframe, canvas, input, textarea, select, button, [role="img"]') === null &&
      !Array.from(el.querySelectorAll('*'))
        .slice(0, 400)
        .some((inner) => getComputedStyle(inner).backgroundImage !== 'none');
    if (empty) continue;
    const headingEl = /^H[1-6]$/.test(el.tagName) ? el : el.querySelector('h1, h2, h3, h4, h5, h6');
    // innerText keeps the space a line break stands for; textContent would not
    const headingText = headingEl
      ? ((headingEl as HTMLElement).innerText ?? headingEl.textContent ?? '').replace(/\s+/g, ' ').trim()
      : '';
    const labelledBy = el.getAttribute('aria-labelledby');
    const label = (
      el.getAttribute('aria-label') ??
      (labelledBy ? (document.getElementById(labelledBy.split(/\s+/)[0])?.textContent ?? '') : '')
    )
      .replace(/\s+/g, ' ')
      .trim();
    const classes = (el.getAttribute('class') ?? '').replace(/\s+/g, ' ').trim();

    // The largest group of siblings that share a tag and class
    let repeats = 0;
    const inner = Array.from(el.querySelectorAll('*')).slice(0, 400);
    for (const parent of [el, ...inner]) {
      if (parent.children.length < 3) continue;
      const groups = new Map<string, number>();
      for (const child of Array.from(parent.children)) {
        if ((child as HTMLElement).offsetHeight < 40) continue;
        const key = `${child.tagName}.${child.getAttribute('class') ?? ''}`;
        groups.set(key, (groups.get(key) ?? 0) + 1);
      }
      for (const size of groups.values()) if (size >= 3 && size > repeats) repeats = size;
    }

    const background = style.backgroundColor;
    const hasBackground = background !== 'transparent' && !/,\s*0\)$/.test(background);
    sections.push({
      x: Math.round(rect.left + scrollX),
      y: Math.round(rect.top + scrollY),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      tag: el.tagName.toLowerCase(),
      ...(el.getAttribute('role') ? { role: el.getAttribute('role')!.slice(0, 40) } : {}),
      ...(el.id ? { id: el.id.slice(0, 80) } : {}),
      ...(classes ? { classes: classes.slice(0, 160) } : {}),
      ...(label ? { label: label.slice(0, 120) } : {}),
      ...(fixed ? { fixed: true as const } : {}),
      ...(headingEl && headingText ? { heading: { level: Number(headingEl.tagName[1]), text: headingText.slice(0, 160) } } : {}),
      text: text.slice(0, 240),
      words: text ? text.split(' ').length : 0,
      ...(hasBackground ? { background } : {}),
      ...(style.backgroundImage !== 'none' ? { backgroundImage: true as const } : {}),
      counts: {
        headings: el.querySelectorAll('h1, h2, h3, h4, h5, h6').length,
        links: el.querySelectorAll('a[href]').length,
        buttons: el.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"]').length,
        images: el.querySelectorAll('img, picture').length,
        svgs: el.querySelectorAll('svg').length,
        videos: el.querySelectorAll('video, iframe').length,
        inputs: el.querySelectorAll('input:not([type="hidden"]), textarea, select').length,
        listItems: el.querySelectorAll('li').length,
        details: el.querySelectorAll('details').length,
        quotes: el.querySelectorAll('blockquote, q').length,
        prices: (text.match(/[$€£¥₹]\s?\d[\d,.]*|\d[\d,.]*\s?(?:USD|EUR|GBP|AUD|CAD)\b/g) ?? []).length,
        questions: Array.from(el.querySelectorAll('h2, h3, h4, h5, h6, summary, dt, button')).filter((q) =>
          (q.textContent ?? '').trim().endsWith('?'),
        ).length,
        repeats,
      },
    });
  }
  sections.sort((a, b) => a.y - b.y || a.x - b.x);

  // --- Style signals ---
  let animated = 0;
  let scrollDriven = 0;
  let sticky = 0;
  let backdropBlur = 0;
  let gradients = 0;
  let depth3d = 0;
  let maxFontSize = 0;
  const areaByColor = new Map<string, number>();
  const textByFont = new Map<string, number>();

  const bodyStyle = document.body ? getComputedStyle(document.body) : null;
  const rootStyle = getComputedStyle(document.documentElement);
  let pageBackground = 'rgb(255, 255, 255)';
  for (const candidate of [bodyStyle?.backgroundColor, rootStyle.backgroundColor]) {
    if (candidate && candidate !== 'transparent' && !/,\s*0\)$/.test(candidate)) {
      pageBackground = candidate;
      break;
    }
  }
  areaByColor.set(pageBackground, viewWidth * pageHeight);

  for (const el of Array.from(document.querySelectorAll('body *')).slice(0, MAX_SAMPLED)) {
    if (SKIPPED.has(el.tagName)) continue;
    const style = getComputedStyle(el);
    if (style.display === 'none') continue;
    if (style.animationName && style.animationName !== 'none') animated++;
    const timeline = (style as unknown as { animationTimeline?: string }).animationTimeline;
    if (timeline && /scroll|view|--/.test(timeline)) scrollDriven++;
    if (style.position === 'sticky') sticky++;
    const blur = style.backdropFilter || (style as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter;
    if (blur && blur !== 'none') backdropBlur++;
    if (style.backgroundImage.includes('gradient(')) gradients++;
    if (style.transformStyle === 'preserve-3d' || (style.perspective && style.perspective !== 'none')) depth3d++;

    const area = ((el as HTMLElement).offsetWidth || 0) * ((el as HTMLElement).offsetHeight || 0);
    const color = style.backgroundColor;
    if (area >= 2500 && color !== 'transparent' && !/,\s*0\)$/.test(color)) {
      areaByColor.set(color, (areaByColor.get(color) ?? 0) + area);
    }

    let ownText = 0;
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === 3) ownText += (node.textContent ?? '').trim().length;
    }
    if (ownText > 0 && area > 0) {
      const size = parseFloat(style.fontSize);
      if (size > maxFontSize) maxFontSize = size;
      const family = style.fontFamily.split(',')[0].replace(/["']/g, '').trim();
      if (family) textByFont.set(family, (textByFont.get(family) ?? 0) + ownText);
    }
  }

  const totalArea = Array.from(areaByColor.values()).reduce((sum, a) => sum + a, 0) || 1;
  const palette = Array.from(areaByColor.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([color, area]) => ({ color, weight: Math.round((area / totalArea) * 100) / 100 }))
    .filter((entry) => entry.weight >= 0.01);
  const fonts = Array.from(textByFont.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([family]) => family.slice(0, 60));

  const channels = (pageBackground.match(/[\d.]+/g) ?? ['255', '255', '255']).slice(0, 3).map(Number);
  const brightness = (0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]) / 255;

  const globals = window as unknown as Record<string, unknown>;
  const libraries: string[] = [];
  const known: [string, boolean][] = [
    ['gsap', Boolean(globals.gsap)],
    ['scrolltrigger', Boolean(globals.ScrollTrigger)],
    ['lenis', Boolean(globals.lenis) || document.documentElement.classList.contains('lenis')],
    ['locomotive-scroll', document.querySelector('[data-scroll-container]') !== null],
    ['aos', document.querySelector('[data-aos]') !== null],
    ['scrollmagic', Boolean(globals.ScrollMagic)],
    ['webflow-interactions', document.querySelector('[data-w-id]') !== null],
    ['framer', document.querySelector('[data-framer-name], [data-framer-component-type]') !== null],
    ['swiper', document.querySelector('.swiper, .swiper-container') !== null],
    ['lottie', Boolean(globals.lottie) || document.querySelector('lottie-player, dotlottie-player') !== null],
    ['three', Boolean(globals.__THREE__) || document.querySelector('canvas[data-engine^="three" i]') !== null],
    ['babylon', document.querySelector('canvas[data-engine^="babylon" i]') !== null],
    ['spline', document.querySelector('spline-viewer') !== null],
    ['model-viewer', document.querySelector('model-viewer') !== null],
  ];
  for (const [name, present] of known) if (present) libraries.push(name);

  const scrollSnap = [rootStyle.scrollSnapType, bodyStyle?.scrollSnapType].some((v) => Boolean(v) && v !== 'none');
  const largeArea = viewWidth * viewHeight * 0.15;

  return {
    sections,
    style: {
      background: pageBackground,
      color: bodyStyle?.color ?? rootStyle.color,
      dark: brightness < 0.4,
      palette,
      fonts,
      maxFontSize: Math.round(maxFontSize),
      animated,
      scrollDriven,
      sticky,
      scrollSnap,
      backdropBlur,
      gradients,
      depth3d,
      canvases: document.querySelectorAll('canvas').length,
      videos: document.querySelectorAll('video').length,
      autoplayVideos: document.querySelectorAll('video[autoplay]').length,
      svgs: document.querySelectorAll('svg').length,
      iframes: document.querySelectorAll('iframe').length,
      largeImages: Array.from(document.images).filter((img) => img.offsetWidth * img.offsetHeight >= largeArea).length,
      libraries,
    },
  };
}

/** Keeps only what has the right shape, so a page cannot write junk into the manifest. */
export function cleanStructure(value: unknown): Partial<PageStructure> {
  if (typeof value !== 'object' || value === null) return {};
  const raw = value as Partial<PageStructure>;
  const sections = Array.isArray(raw.sections)
    ? raw.sections.filter((s) => typeof s === 'object' && s !== null && typeof s.y === 'number' && typeof s.height === 'number')
    : [];
  const style = typeof raw.style === 'object' && raw.style !== null ? raw.style : undefined;
  return { ...(sections.length > 0 ? { sections } : {}), ...(style ? { style } : {}) };
}

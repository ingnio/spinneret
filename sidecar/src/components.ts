// The parts a page's sections are built from: buttons, forms, tables, cards,
// pricing cards and testimonials. Found while the page is open for its
// screenshot, with where each one is, so it can be cut from the image.
//
// Unlike sections, these carry a kind. Some kinds are plain facts (a <table>
// is a table); the rest are rules of thumb, such as "several look-alike boxes
// that each show a price are pricing cards". `alike` and the text are kept so
// whatever reads the manifest can judge again.
//
// `collectComponents` finds them in the browser. `cleanComponents` checks what
// came back and can be tested without one.

export const COMPONENT_KINDS = ['button', 'form', 'table', 'card', 'pricing-card', 'testimonial'] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

/** How one component is drawn. Lengths are CSS pixels; colours are `#rrggbb` or `#rrggbbaa`. */
export interface ComponentStyle {
  /** Corner radius. 9999 stands for fully round. */
  radius: number;
  /** Top, right, bottom, left. */
  padding: [number, number, number, number];
  /** Its own fill, when it has one. */
  background?: string;
  color?: string;
  /** Border colour, when it has a border. */
  border?: string;
  borderWidth?: number;
  shadow?: true;
  fontSize: number;
  fontWeight: number;
  /** The first font family named. */
  fontFamily?: string;
}

export interface PageComponent {
  kind: ComponentKind;
  /**
   * Position and size in CSS pixels, measured from the top left of the page.
   * Multiply by `image.width / page.pageWidth` for pixels on the screenshot.
   */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Element name in lower case, e.g. "button", "a", "div". */
  tag: string;
  /** The start of its visible text. */
  text: string;
  /** How many like it sit side by side, itself included. 1 when it stands alone. */
  alike: number;
  style: ComponentStyle;
}

/**
 * Runs in the page. Self-contained, with no named inner functions, because it
 * is serialised and sent to the browser.
 *
 * Candidates are gathered kind by kind, then each is checked in one pass: it
 * must be on show, standing still, within the page's width, clear of anything
 * pinned over the page (a cookie banner, a chat button) and not a part of one
 * already taken.
 */
export function collectComponents(): PageComponent[] {
  const LIMITS: Record<string, number> = { table: 4, form: 4, 'pricing-card': 4, testimonial: 6, card: 6, button: 8 };
  const MAX_SCANNED = 6000;
  const viewWidth = document.documentElement.clientWidth || window.innerWidth;
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  // An amount of money, but not a figure such as "$100M" from a customer story
  const PRICE = /[$€£¥]\s?\d[\d,.]*(?![\d,.]|\s?(?:[kmbt]\b|million|billion|trillion|%))|\d\s?(?:€|USD|EUR|GBP)\b/i;
  // Words a plan is sold with: without one, prices side by side are not a pricing table
  const BILLED = /\b(?:per|a)\s?(?:month|year|user|seat|member)\b|\/\s?(?:mo|month|yr|year|user|seat)\b|\bmonthly\b|\bbilled\b|\bfree forever\b|\bfree plan\b/i;
  const BANNER = /\bcookies?\b|\bconsent\b|\baccept all\b|\breject all\b|\bgot it\b|\bprivacy (?:settings|preferences)\b/i;

  // What is pinned over the page and is not its header: crops must stay clear of it
  const pinned: DOMRect[] = [];
  if (document.body) {
    for (const el of Array.from(document.body.querySelectorAll('*')).slice(0, MAX_SCANNED)) {
      const position = getComputedStyle(el).position;
      if (position !== 'fixed') continue;
      if (el.tagName === 'HEADER' || el.tagName === 'NAV' || el.querySelector('nav')) continue;
      const rect = el.getBoundingClientRect();
      // A full-screen layer that lets clicks through is a backdrop, not a banner
      if (rect.width < 8 || rect.height < 8 || rect.width * rect.height > viewWidth * window.innerHeight * 0.9) continue;
      pinned.push(rect);
    }
  }

  const candidates: { el: Element; kind: string; alike: number }[] = [];

  // --- Tables ---
  for (const el of Array.from(document.querySelectorAll('table, [role="table"], [role="grid"]'))) {
    if (el.querySelectorAll('tr, [role="row"]').length >= 2) candidates.push({ el, kind: 'table', alike: 1 });
  }

  // --- Forms ---
  for (const el of Array.from(document.querySelectorAll('form'))) {
    if (el.getAttribute('role') === 'search' || el.closest('[role="search"]')) continue;
    const fields = Array.from(el.querySelectorAll('input, textarea, select')).filter((field) => {
      const type = (field.getAttribute('type') ?? 'text').toLowerCase();
      return type !== 'hidden' && type !== 'submit' && type !== 'button' && type !== 'search' && (field as HTMLElement).offsetWidth > 0;
    });
    if (fields.length > 0) candidates.push({ el, kind: 'form', alike: 1 });
  }

  // --- Quotes marked up as quotes ---
  for (const quote of Array.from(document.querySelectorAll('blockquote'))) {
    // The quote and who said it usually share a small box: climb while the box adds little
    let el: Element = quote;
    const own = ((quote as HTMLElement).innerText ?? '').trim().length;
    for (let up = 0; up < 3 && el.parentElement && el.parentElement !== document.body; up++) {
      const parent = el.parentElement;
      const all = ((parent as HTMLElement).innerText ?? '').trim().length;
      if (all > own + 120 || parent.getBoundingClientRect().width > 720 || parent.querySelectorAll('blockquote').length > 1) break;
      el = parent;
    }
    if (own >= 40) candidates.push({ el, kind: 'testimonial', alike: 1 });
  }

  // --- Rows and grids of look-alike boxes: pricing cards, testimonials, cards ---
  const groups: Record<string, number> = { 'pricing-card': 0, testimonial: 0, card: 0 };
  for (const parent of Array.from(document.querySelectorAll('div, ul, ol, section')).slice(0, MAX_SCANNED)) {
    const kids = Array.from(parent.children);
    if (kids.length < 2 || kids.length > 16) continue;
    const boxes = kids.filter((kid) => {
      if (kid.tagName !== kids[0].tagName) return false;
      const rect = kid.getBoundingClientRect();
      if (rect.width < 200 || rect.width > 640 || rect.height < 120 || rect.height > 1100) return false;
      return ((kid as HTMLElement).innerText ?? '').trim().length > 20;
    });
    if (boxes.length < 2) continue;
    const widths = boxes.map((kid) => kid.getBoundingClientRect().width);
    if (Math.max(...widths) - Math.min(...widths) > 24) continue;

    let priced = 0;
    let billed = false;
    let quoting = 0;
    let edged = 0;
    for (const kid of boxes) {
      const text = ((kid as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim();
      if (PRICE.test(text) && kid.querySelector('a, button')) priced++;
      if (BILLED.test(text)) billed = true;

      // Someone's words: a quote element, or a small face beside a few lines with no heading
      const words = text.split(' ').length;
      let face = false;
      for (const img of Array.from(kid.querySelectorAll('img')).slice(0, 6)) {
        const size = img.getBoundingClientRect();
        if (size.width >= 16 && size.width <= 72 && Math.abs(size.width - size.height) <= 4) face = true;
      }
      const heading = kid.querySelector('h1, h2, h3, h4') !== null;
      if (kid.querySelector('blockquote, q') || (face && words >= 10 && words <= 160 && !heading) || /^[“"«]/.test(text)) quoting++;

      // Drawn as a box: the item or the one element it wraps has a fill, a border or a shadow
      let box: Element | null = kid;
      for (let depth = 0; depth < 3 && box; depth++) {
        const style = getComputedStyle(box);
        const filled = style.backgroundColor !== 'transparent' && !/[,/]\s*0\)$/.test(style.backgroundColor);
        if (filled || parseFloat(style.borderTopWidth) > 0 || style.boxShadow !== 'none' || style.backgroundImage !== 'none') {
          edged++;
          break;
        }
        box = box.children.length === 1 ? box.children[0] : null;
      }
    }

    const kind = priced >= 2 && billed ? 'pricing-card' : quoting >= Math.ceil(boxes.length / 2) ? 'testimonial' : 'card';
    // Plain cards need more to go on: three or more, every one drawn as a box
    if (kind === 'card' && (boxes.length < 3 || edged < boxes.length)) continue;
    if (groups[kind] >= (kind === 'pricing-card' ? 1 : 3)) continue;
    groups[kind]++;
    for (const kid of boxes.slice(0, kind === 'pricing-card' ? 4 : 2)) candidates.push({ el: kid, kind, alike: boxes.length });
  }

  // --- Buttons: one of each look ---
  for (const el of Array.from(document.querySelectorAll('button, a, [role="button"], input[type="submit"]')).slice(0, MAX_SCANNED)) {
    const style = getComputedStyle(el);
    const filled = style.backgroundColor !== 'transparent' && !/[,/]\s*0\)$/.test(style.backgroundColor);
    if (!filled && !(parseFloat(style.borderTopWidth) > 0) && style.backgroundImage === 'none') continue;
    candidates.push({ el, kind: 'button', alike: 1 });
  }

  // --- One pass over the candidates ---
  const taken: { el: Element; kind: string }[] = [];
  const looks = new Set<string>();
  const counts: Record<string, number> = {};
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const components: PageComponent[] = [];

  for (const { el, kind, alike } of candidates) {
    if ((counts[kind] ?? 0) >= LIMITS[kind]) continue;
    const rect = el.getBoundingClientRect();
    const text = (((el as HTMLElement).innerText ?? (el as HTMLInputElement).value ?? '') as string).replace(/\s+/g, ' ').trim();

    // Size, by kind
    if (rect.left < 0 || rect.right > viewWidth + 2 || rect.width < 8 || rect.height < 8) continue;
    if (kind === 'button') {
      if (rect.height < 28 || rect.height > 72 || rect.width < 60 || rect.width > 400) continue;
      if (text.length < 2 || text.length > 40 || BANNER.test(text)) continue;
    } else if (kind === 'table') {
      if (rect.width < 300 || rect.height < 100 || rect.height > 1600) continue;
    } else if (kind === 'form') {
      if (rect.width < 200 || rect.height < 36 || rect.height > 1200) continue;
    } else if (rect.width < 200 || rect.height < 80 || rect.height > 1100 || text.length < 20) {
      continue;
    }

    // On show, all the way up, and not part of something pinned over the page
    let shown = true;
    for (let up: Element | null = el; up && up !== document.documentElement; up = up.parentElement) {
      const style = getComputedStyle(up);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.2) shown = false;
      if (style.position === 'fixed' && !(up.tagName === 'HEADER' || up.tagName === 'NAV' || up.querySelector('nav'))) shown = false;
      // A strip that never stops moving is somewhere else by the time the screenshot is taken
      if (style.animationName !== 'none' && style.animationIterationCount === 'infinite' && up !== el) shown = false;
      if (!shown) break;
    }
    if (!shown) continue;
    if (pinned.some((p) => rect.left < p.right && rect.right > p.left && rect.top < p.bottom && rect.bottom > p.top)) continue;
    if (kind !== 'button' && BANNER.test(text.slice(0, 200)) && text.length < 400) continue;

    // Not one already taken, nor inside or around one. Buttons may sit inside anything.
    if (kind !== 'button' && taken.some((t) => t.kind !== 'button' && (t.el === el || t.el.contains(el) || el.contains(t.el)))) continue;

    // Where its look is read from: itself, or the one box it wraps
    let drawn: Element = el;
    if (kind !== 'button') {
      let box: Element | null = el;
      for (let depth = 0; depth < 3 && box; depth++) {
        const style = getComputedStyle(box);
        const filled = style.backgroundColor !== 'transparent' && !/[,/]\s*0\)$/.test(style.backgroundColor);
        if (filled || parseFloat(style.borderTopWidth) > 0 || style.boxShadow !== 'none') {
          drawn = box;
          break;
        }
        box = box.children.length === 1 ? box.children[0] : null;
      }
    }
    const style = getComputedStyle(drawn);
    const drawnRect = drawn.getBoundingClientRect();
    const rawRadius = parseFloat(style.borderTopLeftRadius) || 0;
    const radius = rawRadius >= Math.min(drawnRect.width, drawnRect.height) / 2 - 0.5 && rawRadius > 0 ? 9999 : Math.round(rawRadius);
    const borderWidth = Math.round(parseFloat(style.borderTopWidth) || 0);

    if (kind === 'button') {
      const look = [style.backgroundColor, style.color, radius, borderWidth ? style.borderTopColor : '', Math.round(parseFloat(style.fontSize))].join('|');
      if (looks.has(look)) continue;
      looks.add(look);
    }

    // Colours as hex. Painting one pixel lets the browser convert any notation.
    const colors: (string | undefined)[] = [];
    for (const raw of [style.backgroundColor, style.color, borderWidth ? style.borderTopColor : '']) {
      let code: string | undefined;
      if (raw && context) {
        try {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = '#000000';
          context.fillStyle = raw;
          context.fillRect(0, 0, 1, 1);
          const pixel = context.getImageData(0, 0, 1, 1).data;
          const alpha = pixel[3] / 255;
          if (alpha > 0) {
            // The canvas holds colour multiplied by alpha; undo that
            code = '#';
            for (let i = 0; i < 3; i++) code += Math.min(255, Math.round(pixel[i] / alpha)).toString(16).padStart(2, '0');
            if (pixel[3] < 255) code += pixel[3].toString(16).padStart(2, '0');
          }
        } catch {
          // Left out
        }
      }
      colors.push(code);
    }

    const family = style.fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '');
    components.push({
      kind: kind as ComponentKind,
      x: Math.round(rect.left + scrollX),
      y: Math.round(rect.top + scrollY),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      tag: el.tagName.toLowerCase(),
      text: text.slice(0, 200),
      alike,
      style: {
        radius,
        padding: [
          Math.round(parseFloat(style.paddingTop) || 0),
          Math.round(parseFloat(style.paddingRight) || 0),
          Math.round(parseFloat(style.paddingBottom) || 0),
          Math.round(parseFloat(style.paddingLeft) || 0),
        ],
        ...(colors[0] ? { background: colors[0] } : {}),
        ...(colors[1] ? { color: colors[1] } : {}),
        ...(colors[2] ? { border: colors[2], borderWidth } : {}),
        ...(style.boxShadow !== 'none' ? { shadow: true as const } : {}),
        fontSize: Math.round(parseFloat(style.fontSize) || 0),
        fontWeight: Math.round(Number(style.fontWeight) || 400),
        ...(family ? { fontFamily: family.slice(0, 80) } : {}),
      },
    });
    taken.push({ el, kind });
    counts[kind] = (counts[kind] ?? 0) + 1;
  }

  // Top to bottom, as they appear
  components.sort((a, b) => a.y - b.y || a.x - b.x);
  return components;
}

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;
const MAX_COMPONENTS = 40;

/** Keeps only well-formed components: the page is not trusted to send them. */
export function cleanComponents(value: unknown): PageComponent[] {
  if (!Array.isArray(value)) return [];
  const whole = (v: unknown, max: number): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null;
  const components: PageComponent[] = [];
  for (const item of value) {
    if (components.length >= MAX_COMPONENTS) break;
    if (typeof item !== 'object' || item === null) continue;
    const raw = item as Record<string, unknown>;
    if (!COMPONENT_KINDS.includes(raw.kind as ComponentKind)) continue;
    const x = whole(raw.x, 100_000);
    const y = whole(raw.y, 1_000_000);
    const width = whole(raw.width, 10_000);
    const height = whole(raw.height, 10_000);
    if (x === null || y === null || !width || !height) continue;
    const style = (typeof raw.style === 'object' && raw.style !== null ? raw.style : {}) as Record<string, unknown>;
    const padding = Array.isArray(style.padding) && style.padding.length === 4 ? style.padding.map((p) => whole(p, 1000) ?? 0) : [0, 0, 0, 0];
    const color = (v: unknown): string | undefined => (typeof v === 'string' && HEX.test(v) ? v : undefined);
    const background = color(style.background);
    const text = color(style.color);
    const border = color(style.border);
    const family = typeof style.fontFamily === 'string' ? style.fontFamily.replace(/[^\w .\-]/g, '').trim().slice(0, 80) : '';
    components.push({
      kind: raw.kind as ComponentKind,
      x,
      y,
      width,
      height,
      tag: typeof raw.tag === 'string' && /^[a-z][a-z0-9-]{0,40}$/.test(raw.tag) ? raw.tag : 'div',
      text: typeof raw.text === 'string' ? raw.text.slice(0, 200) : '',
      alike: Math.max(1, whole(raw.alike, 100) ?? 1),
      style: {
        radius: whole(style.radius, 9999) ?? 0,
        padding: padding as [number, number, number, number],
        ...(background ? { background } : {}),
        ...(text ? { color: text } : {}),
        ...(border ? { border, borderWidth: whole(style.borderWidth, 100) ?? 1 } : {}),
        ...(style.shadow === true ? { shadow: true as const } : {}),
        fontSize: whole(style.fontSize, 500) ?? 0,
        fontWeight: whole(style.fontWeight, 1000) ?? 400,
        ...(family ? { fontFamily: family } : {}),
      },
    });
  }
  return components;
}

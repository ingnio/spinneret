// A page's design tokens: the colours, type styles, spacing, corner radii and
// shadows it is built from.
//
// Two sources. Many sites declare their system as CSS custom properties on the
// root element, and those are recorded by the names the site gave them. Every
// site also shows its system in use, so the values on the page are counted:
// one used many times is part of the system, one used once is not.
//
// `collectTokenSignals` does the counting in the browser. `buildTokens` turns
// the counts into the short lists the manifest keeps, and can be tested
// without a browser. Nothing is named here beyond where it was found: a colour
// is "used for text", not "the brand colour".

/** A colour and how much of its kind of use it accounts for, 0 to 1. */
export interface TokenColor {
  /** `#rrggbb`, or `#rrggbbaa` when it is partly see-through. */
  color: string;
  share: number;
}

export interface TokenType {
  /** In CSS pixels. */
  size: number;
  weight: number;
  /** In CSS pixels; absent when the font's own line height is used. */
  lineHeight?: number;
  family: string;
  /** In CSS pixels, when it is set. */
  letterSpacing?: number;
  /** The element this style is most used on, such as "h1", "p" or "button". */
  use: string;
  /** Share of the page's text set in it, 0 to 1. */
  share: number;
}

export interface TokenVariable {
  name: string;
  value: string;
  /** The value as `#rrggbb` or `#rrggbbaa`, when it is a colour. */
  color?: string;
}

export interface DesignTokens {
  colors: {
    /** By amount of text. */
    text: TokenColor[];
    /** By area painted. */
    background: TokenColor[];
    /** Backgrounds of buttons and button-like links, by how many. */
    action: TokenColor[];
    /** By how many borders. */
    border: TokenColor[];
  };
  /** Text styles, largest first. */
  type: TokenType[];
  /** Gaps, padding and margins in CSS pixels, smallest first. `base` is the unit most are multiples of. */
  spacing: { base?: number; values: { value: number; count: number }[] };
  /** Corner radii in CSS pixels, smallest first. 9999 stands for fully round. */
  radii: { value: number; count: number }[];
  shadows: { value: string; count: number }[];
  /** Custom properties declared for the whole page, by the site's own names. */
  variables: TokenVariable[];
}

/** Counts made in the page. Colours are as the browser states them; `hex` gives each as hex. */
export interface TokenSignals {
  text: [string, number][];
  background: [string, number][];
  action: [string, number][];
  border: [string, number][];
  type: { size: number; weight: number; lineHeight: number; family: string; letterSpacing: number; chars: number; tags: [string, number][] }[];
  spacing: [number, number][];
  radii: [number, number][];
  shadows: [string, number][];
  variables: [string, string][];
  hex: Record<string, string>;
}

/**
 * Runs in the page. Self-contained, with no named inner functions, because it
 * is serialised and sent to the browser.
 */
export function collectTokenSignals(): TokenSignals {
  const MAX_SAMPLED = 5000;
  const text = new Map<string, number>();
  const background = new Map<string, number>();
  const action = new Map<string, number>();
  const border = new Map<string, number>();
  const spacing = new Map<number, number>();
  const radii = new Map<number, number>();
  const shadows = new Map<string, number>();
  const type = new Map<string, { size: number; weight: number; lineHeight: number; family: string; letterSpacing: number; chars: number; tags: Map<string, number> }>();
  const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'BR']);
  const NAMED = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'A', 'BUTTON', 'LI', 'LABEL', 'SMALL', 'BLOCKQUOTE', 'CODE', 'PRE', 'FIGCAPTION', 'INPUT']);

  const rootStyle = getComputedStyle(document.documentElement);
  const bodyStyle = document.body ? getComputedStyle(document.body) : null;
  const pageArea =
    (document.documentElement.clientWidth || window.innerWidth) * (document.scrollingElement ?? document.documentElement).scrollHeight;
  let pageBackground = '';
  for (const candidate of [bodyStyle?.backgroundColor, rootStyle.backgroundColor]) {
    if (candidate && candidate !== 'transparent' && !/[,/]\s*0\)$/.test(candidate)) {
      pageBackground = candidate;
      break;
    }
  }
  let largestFill = 0;

  for (const el of Array.from(document.querySelectorAll('body *')).slice(0, MAX_SAMPLED)) {
    if (SKIPPED.has(el.tagName)) continue;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const width = (el as HTMLElement).offsetWidth || 0;
    const height = (el as HTMLElement).offsetHeight || 0;
    const area = width * height;
    if (area === 0) continue;

    const fill = style.backgroundColor;
    const filled = fill !== 'transparent' && !/[,/]\s*0\)$/.test(fill);
    if (filled && area >= 2500) {
      background.set(fill, (background.get(fill) ?? 0) + area);
      if (area > largestFill) largestFill = area;
    }
    if (filled && area >= 400 && area <= 60000 && height <= 90 && el.matches('button, [role="button"], input[type="submit"], a')) {
      action.set(fill, (action.get(fill) ?? 0) + 1);
    }

    for (const side of ['Top', 'Bottom'] as const) {
      const lineWidth = parseFloat(style[`border${side}Width`]);
      const lineColor = style[`border${side}Color`];
      if (lineWidth > 0 && style[`border${side}Style`] !== 'none' && lineColor !== 'transparent' && !/[,/]\s*0\)$/.test(lineColor)) {
        border.set(lineColor, (border.get(lineColor) ?? 0) + 1);
      }
    }

    const radius = style.borderTopLeftRadius;
    if (radius && radius !== '0px' && (filled || parseFloat(style.borderTopWidth) > 0 || style.overflow !== 'visible' || style.boxShadow !== 'none')) {
      let value = parseFloat(radius);
      if (radius.includes('%')) value = (value / 100) * Math.min(width, height);
      // Round all the way, whatever number was written to get there
      if (value >= Math.min(width, height) / 2 - 0.5) value = 9999;
      else value = Math.round(value * 2) / 2;
      if (value > 0) radii.set(value, (radii.get(value) ?? 0) + 1);
    }

    if (style.boxShadow && style.boxShadow !== 'none' && style.boxShadow.length <= 240) {
      shadows.set(style.boxShadow, (shadows.get(style.boxShadow) ?? 0) + 1);
    }

    const lengths = [style.paddingTop, style.paddingBottom, style.paddingLeft, style.paddingRight, style.marginTop, style.marginBottom];
    if (/flex|grid/.test(style.display)) lengths.push(style.rowGap, style.columnGap);
    for (const length of lengths) {
      if (!length || !length.endsWith('px')) continue;
      const value = Math.round(parseFloat(length) * 2) / 2;
      if (value > 0 && value <= 320) spacing.set(value, (spacing.get(value) ?? 0) + 1);
    }

    let ownText = 0;
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === 3) ownText += (node.textContent ?? '').trim().length;
    }
    if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'submit') ownText += (el as HTMLInputElement).value.length;
    if (ownText === 0) continue;

    text.set(style.color, (text.get(style.color) ?? 0) + ownText);
    const size = Math.round(parseFloat(style.fontSize) * 2) / 2;
    const weight = parseInt(style.fontWeight, 10) || 400;
    const lineHeight = style.lineHeight.endsWith('px') ? Math.round(parseFloat(style.lineHeight) * 2) / 2 : 0;
    const letterSpacing = style.letterSpacing.endsWith('px') ? Math.round(parseFloat(style.letterSpacing) * 100) / 100 : 0;
    const family = style.fontFamily.split(',')[0].replace(/["']/g, '').trim().slice(0, 60);
    if (!size || !family) continue;
    const key = `${size}|${weight}|${lineHeight}|${letterSpacing}|${family}`;
    let entry = type.get(key);
    if (!entry) {
      entry = { size, weight, lineHeight, family, letterSpacing, chars: 0, tags: new Map() };
      type.set(key, entry);
    }
    entry.chars += ownText;
    const named = NAMED.has(el.tagName) ? el : el.closest('h1, h2, h3, h4, h5, h6, button, a, p, li, label, blockquote, code, pre, figcaption');
    const tag = named ? named.tagName.toLowerCase() : 'other';
    entry.tags.set(tag, (entry.tags.get(tag) ?? 0) + ownText);
  }

  // The page's own background shows unless one element covers nearly all of it
  if (pageBackground && largestFill < pageArea * 0.8) background.set(pageBackground, (background.get(pageBackground) ?? 0) + pageArea);

  // Custom properties in force on the root element, by the site's own names
  const names = new Set<string>();
  try {
    const map = (document.documentElement as unknown as { computedStyleMap?: () => Iterable<[string, unknown]> }).computedStyleMap?.();
    if (map) {
      for (const [name] of map) {
        if (name.startsWith('--')) names.add(name);
      }
    }
  } catch {
    // An older browser: the stylesheets below still say
  }
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch {
      // A stylesheet from another origin cannot be read
    }
    if (!rules) continue;
    const pending: CSSRule[] = Array.from(rules);
    for (let i = 0; i < pending.length && i < 20000; i++) {
      const rule = pending[i] as CSSStyleRule & { cssRules?: CSSRuleList };
      // Layers and media blocks hold the rules that matter
      if (rule.cssRules && !rule.selectorText) pending.push(...Array.from(rule.cssRules));
      if (!rule.selectorText || !rule.style || !/(^|,)\s*(:root|html|body)\b/.test(rule.selectorText)) continue;
      for (let j = 0; j < rule.style.length; j++) {
        if (rule.style[j].startsWith('--')) names.add(rule.style[j]);
      }
    }
  }
  const variables: [string, string][] = [];
  const colorValues = new Map<string, string>();
  // Names a tool made up for its own use start with an underscore or a digit: those go last
  const ordered = Array.from(names).sort((a, b) => Number(/^--[_\d]/.test(a)) - Number(/^--[_\d]/.test(b)) || a.localeCompare(b));
  for (const name of ordered) {
    if (variables.length >= 500) break;
    // Tailwind's working variables are plumbing, not design choices
    if (name.startsWith('--tw-')) continue;
    const value = rootStyle.getPropertyValue(name).trim();
    if (!value || value.length > 200) continue;
    variables.push([name, value]);
    // shadcn/ui before version 4 wrote colours as bare hue, saturation and lightness
    const asColor = /^[\d.]+(deg)?[\s,]+[\d.]+%[\s,]+[\d.]+%$/.test(value) ? `hsl(${value})` : value;
    if (!/^[\d.\s-]+$/.test(asColor) && CSS.supports('color', asColor)) colorValues.set(value, asColor);
  }

  // Every colour as hex. Painting one pixel lets the browser convert any notation.
  const hex: Record<string, string> = {};
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const wanted = new Map<string, string>(colorValues);
  for (const counted of [text, background, action, border]) {
    for (const raw of counted.keys()) wanted.set(raw, raw);
  }
  for (const [raw, paintable] of wanted) {
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 1;
    const plain = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+%?))?\s*\)$/.exec(paintable);
    if (plain) {
      r = Math.round(Number(plain[1]));
      g = Math.round(Number(plain[2]));
      b = Math.round(Number(plain[3]));
      if (plain[4]) a = plain[4].endsWith('%') ? parseFloat(plain[4]) / 100 : Number(plain[4]);
    } else if (context) {
      try {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = '#000000';
        context.fillStyle = paintable;
        context.fillRect(0, 0, 1, 1);
        const pixel = context.getImageData(0, 0, 1, 1).data;
        r = pixel[0];
        g = pixel[1];
        b = pixel[2];
        a = pixel[3] / 255;
      } catch {
        continue;
      }
    } else continue;
    if (a <= 0.02) continue;
    let code = '#';
    for (const channel of a >= 0.995 ? [r, g, b] : [r, g, b, Math.round(a * 255)]) {
      code += Math.max(0, Math.min(255, channel)).toString(16).padStart(2, '0');
    }
    hex[raw] = code;
  }

  return {
    text: Array.from(text),
    background: Array.from(background),
    action: Array.from(action),
    border: Array.from(border),
    type: Array.from(type.values()).map((t) => ({ ...t, tags: Array.from(t.tags) })),
    spacing: Array.from(spacing),
    radii: Array.from(radii),
    shadows: Array.from(shadows),
    variables,
    hex,
  };
}

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

function pairs<K extends 'string' | 'number'>(value: unknown, key: K): [K extends 'string' ? string : number, number][] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (p): p is [never, number] => Array.isArray(p) && p.length === 2 && typeof p[0] === key && typeof p[1] === 'number' && Number.isFinite(p[1]) && p[1] > 0,
  );
}

/** Colours of one kind of use: merged where two notations are one colour, as shares, the small ones dropped. */
function colorList(counted: [string, number][], hex: Record<string, string>, max: number, least: number): TokenColor[] {
  const byHex = new Map<string, number>();
  for (const [raw, amount] of counted) {
    const code = hex[raw];
    if (typeof code === 'string' && HEX.test(code)) byHex.set(code, (byHex.get(code) ?? 0) + amount);
  }
  const total = Array.from(byHex.values()).reduce((sum, n) => sum + n, 0) || 1;
  return Array.from(byHex)
    .map(([color, amount]) => ({ color, share: round(amount / total, 3) }))
    .filter((c) => c.share >= least)
    .sort((a, b) => b.share - a.share)
    .slice(0, max);
}

/** The unit most spacing values are multiples of, when there clearly is one. */
function spacingBase(values: { value: number; count: number }[]): number | undefined {
  const total = values.reduce((sum, v) => sum + v.count, 0);
  if (total === 0) return undefined;
  for (const base of [8, 4]) {
    // 2 and 6 are allowed as the half steps most scales have
    const fitting = values.filter((v) => v.value % base === 0 || (base === 4 && (v.value === 2 || v.value === 6))).reduce((sum, v) => sum + v.count, 0);
    if (fitting / total >= 0.8) return base;
  }
  return undefined;
}

/**
 * The page's tokens, from the counts made in it. Null when there is nothing
 * worth keeping. Anything misshapen is left out, so a page cannot write junk
 * into the manifest.
 */
export function buildTokens(value: unknown): DesignTokens | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Partial<Record<keyof TokenSignals, unknown>>;
  const hex: Record<string, string> = {};
  if (typeof raw.hex === 'object' && raw.hex !== null) {
    for (const [name, code] of Object.entries(raw.hex as Record<string, unknown>)) {
      if (typeof code === 'string' && HEX.test(code)) hex[name] = code;
    }
  }

  const colors = {
    text: colorList(pairs(raw.text, 'string'), hex, 8, 0.01),
    background: colorList(pairs(raw.background, 'string'), hex, 8, 0.01),
    action: colorList(pairs(raw.action, 'string'), hex, 5, 0.05),
    border: colorList(pairs(raw.border, 'string'), hex, 5, 0.05),
  };

  // Type: one entry per size, weight, line height, spacing and family
  const styles = (Array.isArray(raw.type) ? raw.type : []).filter(
    (t): t is TokenSignals['type'][number] =>
      typeof t === 'object' && t !== null &&
      typeof t.size === 'number' && t.size > 0 && t.size <= 1000 &&
      typeof t.weight === 'number' && typeof t.lineHeight === 'number' && typeof t.letterSpacing === 'number' &&
      typeof t.family === 'string' && t.family.length > 0 &&
      typeof t.chars === 'number' && t.chars > 0,
  ); // prettier-ignore
  const allChars = styles.reduce((sum, t) => sum + t.chars, 0) || 1;
  const type: TokenType[] = styles
    .map((t) => {
      const tags = pairs(t.tags, 'string').sort((a, b) => b[1] - a[1]);
      const use = tags[0]?.[0] ?? 'other';
      return {
        size: t.size,
        weight: t.weight,
        ...(t.lineHeight > 0 ? { lineHeight: t.lineHeight } : {}),
        family: t.family.slice(0, 60),
        ...(t.letterSpacing !== 0 ? { letterSpacing: t.letterSpacing } : {}),
        use: /^[a-z0-9]{1,12}$/.test(use) ? use : 'other',
        share: round(t.chars / allChars, 3),
      };
    })
    // A heading is short, so it counts however little of the text it is
    .filter((t) => t.share >= 0.005 || (/^h[1-3]$/.test(t.use) && t.share > 0))
    .sort((a, b) => b.share - a.share)
    .slice(0, 16)
    .sort((a, b) => b.size - a.size || b.weight - a.weight);

  const spacingValues = pairs(raw.spacing, 'number')
    .filter(([px, count]) => px <= 320 && count >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([px, count]) => ({ value: px, count }))
    .sort((a, b) => a.value - b.value);
  const base = spacingBase(spacingValues);

  const radii = pairs(raw.radii, 'number')
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([px, count]) => ({ value: Math.min(px, 9999), count }))
    .sort((a, b) => a.value - b.value);

  // Frameworks stack see-through placeholder layers on a shadow: those are dropped
  const shadowCounts = new Map<string, number>();
  for (const [shadow, count] of pairs(raw.shadows, 'string')) {
    if (shadow.length > 240) continue;
    const layers = shadow
      .split(/,(?![^(]*\))/)
      .map((layer) => layer.trim())
      .filter((layer) => !/^(rgba\([^)]*,\s*0\)|[a-z]+\([^)]*\/\s*0\)|transparent)\s/.test(layer) && !/^\S+\([^)]*\)\s+0px 0px 0px 0px$/.test(layer));
    if (layers.length === 0) continue;
    const kept = layers.join(', ');
    shadowCounts.set(kept, (shadowCounts.get(kept) ?? 0) + count);
  }
  const shadows = Array.from(shadowCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([shadow, count]) => ({ value: shadow, count }));

  const variables: TokenVariable[] = [];
  for (const entry of Array.isArray(raw.variables) ? raw.variables : []) {
    if (variables.length >= 400) break;
    if (!Array.isArray(entry) || typeof entry[0] !== 'string' || typeof entry[1] !== 'string') continue;
    const [name, declared] = entry as [string, string];
    if (!/^--[\w-]{1,80}$/.test(name) || !declared || declared.length > 200) continue;
    variables.push({ name, value: declared, ...(hex[declared] ? { color: hex[declared] } : {}) });
  }

  const measured = colors.text.length + colors.background.length + type.length + spacingValues.length + radii.length + shadows.length;
  if (measured === 0 && variables.length === 0) return null;
  return {
    colors,
    type,
    spacing: { ...(base ? { base } : {}), values: spacingValues },
    radii,
    shadows,
    variables,
  };
}

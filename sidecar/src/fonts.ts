// A page's fonts in full: each family it sets text in, where its files come
// from, what the files say about themselves, and how much of the page it sets.
//
// Design tokens (tokens.ts) record the text styles as the stylesheet names
// them. That name is often not the font's: a build tool renames "Inter" to
// "__Inter_d65c78", and a site may call a licensed face "Brand Sans". So three
// things are put together here:
//   - what the page says: its @font-face rules, and which family each run of
//     text was actually drawn in;
//   - what the browser fetched: each font file, its host, format and size;
//   - what the files say: the family's own name, who made it, and whether it
//     is a variable font and along which axes.

import { brotliDecompressSync, inflateSync } from 'node:zlib';
import { hostOf, siteOf } from './hosts.js';

export interface FontAxis {
  /** Four letters: "wght" for weight, "wdth" for width, "opsz" for optical size and so on. */
  tag: string;
  min: number;
  max: number;
}

export interface PageFont {
  /** As the page's styles name it, tidied of what build tools add. */
  family: string;
  /** The font's own name, read from its file. Absent when no file could be read. */
  name?: string;
  /** Who made it, as the file states. */
  maker?: string;
  /** The maker's four-letter mark in the file, when it has one. */
  vendor?: string;
  /**
   * "Google Fonts", "Adobe Fonts" and the like; "self-hosted" from the site's
   * own name; "another host"; "embedded" in the stylesheet; "system" for a font
   * of the visitor's own; "not loaded" for one the page declares but did not
   * fetch, so its text was drawn in something else.
   */
  source: string;
  /** Where the files came from, when not the site itself. */
  host?: string;
  /** Weights text is set in, lightest first. */
  weights: number[];
  italic: boolean;
  variable: boolean;
  axes?: FontAxis[];
  /** "woff2", "woff", "ttf", "otf". */
  formats: string[];
  /** Files fetched for it. */
  files: number;
  /** Their size together, as the responses stated it. */
  bytes: number;
  /** The font-display its rules ask for. */
  display?: string;
  /** Share of the page's text set in it, 0 to 1. */
  share: number;
  /** What it is used for. */
  roles: ('heading' | 'body')[];
}

/** What is read in the page. Nothing here is a conclusion. */
export interface FontSignals {
  /** Text counted by the family it was drawn in. */
  used: { family: string; loaded: boolean; weights: number[]; italic: boolean; chars: number; headingChars: number }[];
  /** Text of the page's own <style> elements that declare fonts, shortened. */
  inlineCss: string;
  base: string;
}

/**
 * Runs in the page. Self-contained, with no named inner functions, because it
 * is serialised and sent to the browser.
 *
 * A run of text is counted under the first family in its list that the page
 * has loaded a font for. When none is, the browser fell back to a font of the
 * visitor's own, and the run is counted under the first family named.
 */
export function collectFontSignals(): FontSignals {
  const MAX_NODES = 6000;
  const loaded = new Set<string>();
  try {
    document.fonts.forEach((face) => {
      if (face.status === 'loaded') loaded.add(face.family.replace(/["']/g, '').trim().toLowerCase());
    });
  } catch {
    // No font list in this browser: every run counts under its first family
  }

  const used = new Map<string, { family: string; loaded: boolean; weights: Set<number>; italic: boolean; chars: number; headingChars: number }>();
  if (document.body) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let scanned = 0;
    for (let node = walker.nextNode(); node && scanned < MAX_NODES; node = walker.nextNode()) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      const el = node.parentElement;
      if (text.length === 0 || !el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
      scanned++;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const families = style.fontFamily.split(',').map((name) => name.replace(/["']/g, '').trim()).filter(Boolean);
      if (families.length === 0) continue;
      const hit = families.find((name) => loaded.has(name.toLowerCase()));
      const family = (hit ?? families[0]).slice(0, 80);
      const key = family.toLowerCase();
      let entry = used.get(key);
      if (!entry) {
        entry = { family, loaded: hit !== undefined, weights: new Set(), italic: false, chars: 0, headingChars: 0 };
        used.set(key, entry);
      }
      entry.weights.add(parseInt(style.fontWeight, 10) || 400);
      if (style.fontStyle !== 'normal') entry.italic = true;
      entry.chars += text.length;
      if (el.closest('h1, h2, h3')) entry.headingChars += text.length;
    }
  }

  let inlineCss = '';
  for (const el of Array.from(document.querySelectorAll('style'))) {
    const text = el.textContent ?? '';
    if (text.includes('@font-face') && inlineCss.length < 400_000) inlineCss += `${text.slice(0, 200_000)}\n`;
  }

  return {
    used: Array.from(used.values()).map((entry) => ({ ...entry, weights: Array.from(entry.weights).sort((a, b) => a - b) })),
    inlineCss,
    base: document.baseURI,
  };
}

/** Checks what came back from the page, which is not to be trusted as typed. */
export function cleanFontSignals(value: unknown): FontSignals | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<FontSignals>;
  if (!Array.isArray(raw.used)) return null;
  const used = raw.used
    .filter((u) => u && typeof u.family === 'string' && u.family.length > 0 && Number.isFinite(u.chars))
    .slice(0, 40)
    .map((u) => ({
      family: u.family.slice(0, 80),
      loaded: Boolean(u.loaded),
      weights: (Array.isArray(u.weights) ? u.weights : []).filter((w) => Number.isFinite(w)).slice(0, 12),
      italic: Boolean(u.italic),
      chars: Math.max(0, u.chars),
      headingChars: Math.max(0, Number.isFinite(u.headingChars) ? u.headingChars : 0),
    }));
  return { used, inlineCss: typeof raw.inlineCss === 'string' ? raw.inlineCss : '', base: typeof raw.base === 'string' ? raw.base : '' };
}

// ─── What the browser fetched ───────────────────────────────────────────────

export interface FontObserved {
  /** Stylesheets the page loaded, with where each came from. */
  stylesheets: { url: string; text: string }[];
  files: { url: string; bytes: number; type: string; body: Buffer | null }[];
}

/** A page that reports its responses. */
export interface FontObservablePage {
  on?: (event: string, handler: (arg: any) => void) => unknown;
}

const MAX_SHEETS = 15;
const MAX_SHEET_CHARS = 2_000_000;
const MAX_FILES = 40;
/** Files opened to read their names; the rest are only counted. */
const MAX_READ = 16;
const MAX_FILE_BYTES = 4_000_000;

/**
 * Starts noting the stylesheets and font files the page loads. Call before
 * navigating; the function returned waits briefly for them and gives back
 * what was seen.
 */
export function watchFonts(page: FontObservablePage): () => Promise<FontObserved> {
  const sheets: Promise<{ url: string; text: string }>[] = [];
  const files: Promise<FontObserved['files'][number]>[] = [];

  if (page.on) {
    page.on('response', (res) => {
      try {
        const type = String(res?.request?.()?.resourceType?.() ?? '');
        const url = String(res?.url?.() ?? '');
        if (type === 'stylesheet' && sheets.length < MAX_SHEETS && typeof res?.text === 'function') {
          sheets.push(
            Promise.resolve(res.text())
              .then((text: unknown) => ({ url, text: typeof text === 'string' ? text.slice(0, MAX_SHEET_CHARS) : '' }))
              .catch(() => ({ url, text: '' })),
          );
        } else if (type === 'font' && files.length < MAX_FILES && !url.startsWith('data:')) {
          const headers = (res?.headers?.() ?? {}) as Record<string, string>;
          const length = Number(headers['content-length']);
          const stated = Number.isFinite(length) && length > 0 ? length : 0;
          const read = files.length < MAX_READ && stated <= MAX_FILE_BYTES && typeof res?.body === 'function';
          files.push(
            (read ? Promise.resolve(res.body()) : Promise.resolve(null))
              .then((body: unknown) => (Buffer.isBuffer(body) ? body : null))
              .catch(() => null)
              .then((body: Buffer | null) => ({ url, bytes: stated || (body?.length ?? 0), type: String(headers['content-type'] ?? ''), body })),
          );
        }
      } catch {
        // A response that cannot be inspected is skipped
      }
    });
  }

  return async () => {
    const wait = <T>(all: Promise<T[]>) => Promise.race([all, new Promise<T[]>((resolve) => setTimeout(() => resolve([]), 4000))]);
    const [stylesheets, fetched] = await Promise.all([wait(Promise.all(sheets)), wait(Promise.all(files))]);
    return { stylesheets: stylesheets.filter((sheet) => sheet.text.length > 0), files: fetched };
  };
}

// ─── What a stylesheet declares ─────────────────────────────────────────────

export interface FontFaceRule {
  family: string;
  /** One weight, or a range such as "100 900" for a variable font. */
  weight?: string;
  style?: string;
  display?: string;
  /** Addresses of its files, made absolute. */
  urls: string[];
  /** Its file is written into the stylesheet itself. */
  embedded: boolean;
}

/** The @font-face rules in a stylesheet's text. `base` is where the stylesheet came from. */
export function parseFontFaces(css: string, base: string): FontFaceRule[] {
  const rules: FontFaceRule[] = [];
  for (const match of css.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    const block = match[1];
    // Addresses first, and out of the way: one written into the sheet holds semicolons
    const urls: string[] = [];
    let embedded = false;
    const rest = block.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (_all, double?: string, single?: string, bare?: string) => {
      const address = (double ?? single ?? bare ?? '').trim();
      if (address.startsWith('data:')) embedded = true;
      else if (address) {
        try {
          urls.push(new URL(address, base || undefined).href);
        } catch {
          // An address that cannot be read is left out
        }
      }
      return 'url()';
    });
    const prop = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(rest)?.[1]?.trim();
    const family = prop('font-family')?.replace(/["']/g, '').trim();
    if (!family) continue;
    rules.push({
      family: family.slice(0, 80),
      ...(prop('font-weight') ? { weight: prop('font-weight')!.slice(0, 20) } : {}),
      ...(prop('font-style') ? { style: prop('font-style')!.slice(0, 30) } : {}),
      ...(prop('font-display') ? { display: prop('font-display')!.slice(0, 20) } : {}),
      urls,
      embedded,
    });
    if (rules.length >= 400) break;
  }
  return rules;
}

// ─── What a font file says ──────────────────────────────────────────────────

export interface FontFileFacts {
  /** The family's name, preferring the one that covers all its weights. */
  name?: string;
  maker?: string;
  vendor?: string;
  /** Present for a variable font. */
  axes?: FontAxis[];
}

/** Table names a WOFF2 file refers to by number. */
const WOFF2_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT',
  'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH',
  'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar',
  'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];

/** The tables of a font file that say what it is, whatever it is wrapped in. Missing ones are absent. */
function fontTables(file: Buffer): Map<string, Buffer> {
  const wanted = new Set(['name', 'OS/2', 'fvar']);
  const tables = new Map<string, Buffer>();
  const signature = file.toString('latin1', 0, 4);

  if (signature === 'wOF2') {
    if (file.toString('latin1', 4, 8) === 'ttcf') return tables; // a collection of several fonts: not read
    const count = file.readUInt16BE(12);
    let at = 48;
    const entries: { tag: string; length: number }[] = [];
    const base128 = () => {
      let value = 0;
      for (let i = 0; i < 5; i++) {
        const byte = file.readUInt8(at++);
        value = value * 128 + (byte & 0x7f);
        if ((byte & 0x80) === 0) return value;
      }
      throw new Error('bad length');
    };
    for (let i = 0; i < count; i++) {
      const flags = file.readUInt8(at++);
      let tag: string;
      if ((flags & 0x3f) === 0x3f) {
        tag = file.toString('latin1', at, at + 4);
        at += 4;
      } else {
        tag = WOFF2_TAGS[flags & 0x3f];
      }
      const version = flags >> 6;
      const original = base128();
      // Outlines are stored reworked unless marked 3; other tables only when marked
      const reworked = tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0;
      entries.push({ tag, length: reworked ? base128() : original });
    }
    const data = brotliDecompressSync(file.subarray(at, at + file.readUInt32BE(20)));
    let offset = 0;
    for (const entry of entries) {
      if (wanted.has(entry.tag)) tables.set(entry.tag, data.subarray(offset, offset + entry.length));
      offset += entry.length;
    }
    return tables;
  }

  if (signature === 'wOFF') {
    const count = file.readUInt16BE(12);
    for (let i = 0; i < count; i++) {
      const at = 44 + i * 20;
      const tag = file.toString('latin1', at, at + 4);
      if (!wanted.has(tag)) continue;
      const offset = file.readUInt32BE(at + 4);
      const packed = file.readUInt32BE(at + 8);
      const original = file.readUInt32BE(at + 12);
      const bytes = file.subarray(offset, offset + packed);
      tables.set(tag, packed < original ? inflateSync(bytes) : bytes);
    }
    return tables;
  }

  // A bare TrueType or OpenType file
  if (signature === 'OTTO' || signature === 'true' || file.readUInt32BE(0) === 0x00010000) {
    const count = file.readUInt16BE(4);
    for (let i = 0; i < count; i++) {
      const at = 12 + i * 16;
      const tag = file.toString('latin1', at, at + 4);
      if (!wanted.has(tag)) continue;
      const offset = file.readUInt32BE(at + 8);
      tables.set(tag, file.subarray(offset, offset + file.readUInt32BE(at + 12)));
    }
  }
  return tables;
}

/** Reads a font file's own account of itself. Null when the file is not one that can be read. */
export function readFontFile(file: Buffer): FontFileFacts | null {
  try {
    if (file.length < 48) return null;
    const tables = fontTables(file);
    const facts: FontFileFacts = {};

    const name = tables.get('name');
    if (name && name.length >= 6) {
      const count = name.readUInt16BE(2);
      const strings = name.readUInt16BE(4);
      const found = new Map<number, string>();
      for (let i = 0; i < count; i++) {
        const at = 6 + i * 12;
        if (at + 12 > name.length) break;
        const platform = name.readUInt16BE(at);
        const language = name.readUInt16BE(at + 4);
        const id = name.readUInt16BE(at + 6);
        if (![1, 8, 9, 16].includes(id)) continue;
        const bytes = name.subarray(strings + name.readUInt16BE(at + 10), strings + name.readUInt16BE(at + 10) + name.readUInt16BE(at + 8));
        let text: string;
        if (platform === 3 || platform === 0) {
          // Two bytes a letter, high byte first
          text = Buffer.from(bytes.subarray(0, bytes.length & ~1)).swap16().toString('utf16le');
        } else if (platform === 1) {
          text = bytes.toString('latin1');
        } else continue;
        text = text.replace(/\s+/g, ' ').trim();
        // English where there is a choice; otherwise the first one found
        const english = (platform === 3 && language === 0x409) || (platform === 1 && language === 0);
        if (text && (english || !found.has(id))) found.set(id, text.slice(0, 80));
      }
      // 16 names the whole family; 1 can be one weight of it ("Inter SemiBold")
      const family = found.get(16) ?? found.get(1);
      // Some files have their names blanked out: "." is not one
      if (family && /[\p{L}]{2}/u.test(family)) facts.name = family;
      const maker = found.get(8) ?? found.get(9);
      if (maker && /[\p{L}]{2}/u.test(maker)) facts.maker = maker;
    }

    const os2 = tables.get('OS/2');
    if (os2 && os2.length >= 62) {
      const vendor = os2.toString('latin1', 58, 62).replace(/[^\x21-\x7e]/g, '').trim();
      // Tools that do not know the maker write these
      if (vendor && !/^(NONE|UKWN|PfEd|pyrs|XXXX|\?+)$/i.test(vendor)) facts.vendor = vendor;
    }

    const fvar = tables.get('fvar');
    if (fvar && fvar.length >= 16) {
      const start = fvar.readUInt16BE(4);
      const count = fvar.readUInt16BE(8);
      const size = fvar.readUInt16BE(10);
      const axes: FontAxis[] = [];
      for (let i = 0; i < count && i < 16; i++) {
        const at = start + i * size;
        if (at + 16 > fvar.length) break;
        // Values are whole and sixteenths-of-sixteenths: 16.16 fixed point
        axes.push({ tag: fvar.toString('latin1', at, at + 4), min: fvar.readInt32BE(at + 4) / 65536, max: fvar.readInt32BE(at + 12) / 65536 });
      }
      if (axes.length > 0) facts.axes = axes;
    }

    return facts.name || facts.maker || facts.vendor || facts.axes ? facts : null;
  } catch {
    return null;
  }
}

// ─── Putting it together ────────────────────────────────────────────────────

/** Services that hand out fonts, by where the files come from. */
const FONT_HOSTS: [RegExp, string][] = [
  [/(^|\.)fonts\.gstatic\.com$|(^|\.)fonts\.googleapis\.com$/, 'Google Fonts'],
  [/(^|\.)typekit\.(net|com)$/, 'Adobe Fonts'],
  [/(^|\.)fonts\.bunny\.net$/, 'Bunny Fonts'],
  [/(^|\.)fontshare\.com$/, 'Fontshare'],
  [/(^|\.)fonts\.net$|(^|\.)fonts\.com$/, 'Monotype Fonts'],
  [/(^|\.)typography\.com$/, 'Hoefler&Co'],
  [/(^|\.)cdnfonts\.com$/, 'CDN Fonts'],
  [/(^|\.)fontawesome\.com$/, 'Font Awesome'],
  [/(^|\.)rsms\.me$/, 'rsms.me'],
  [/(^|\.)jsdelivr\.net$|(^|\.)unpkg\.com$/, 'a public library store'],
];

/**
 * A family's name without what tools add to it: next/font writes "Inter" as
 * "__Inter_d65c78" and its stand-in as "__Inter_Fallback_d65c78".
 */
export function tidyFamily(family: string): string {
  const built = /^__(.+?)_[0-9a-f]{6,}$/i.exec(family.trim());
  return (built ? built[1].replace(/_/g, ' ') : family).replace(/["']/g, '').replace(/\s+/g, ' ').trim();
}

const formatOf = (url: string, type: string): string => {
  const ext = /\.(woff2|woff|ttf|otf|eot)(?:$|[?#])/i.exec(url)?.[1]?.toLowerCase();
  if (ext) return ext;
  return /woff2/.test(type) ? 'woff2' : /woff/.test(type) ? 'woff' : /ttf|truetype/.test(type) ? 'ttf' : /otf|opentype/.test(type) ? 'otf' : '';
};

const MAX_FONTS = 12;

/**
 * The page's fonts, by how much text each sets. A family the page declares but
 * neither sets text in nor fetched a file for is left out, as are the stand-in
 * families build tools add to hold a place while the real font loads.
 */
export function buildFonts(signals: FontSignals | null, observed: Partial<FontObserved>, pageUrl: string): PageFont[] {
  type Family = {
    family: string;
    rules: FontFaceRule[];
    files: FontObserved['files'];
    facts: FontFileFacts[];
    used?: FontSignals['used'][number];
  };
  const families = new Map<string, Family>();
  const keyOf = (family: string) => tidyFamily(family).toLowerCase();
  const familyOf = (family: string): Family => {
    const key = keyOf(family);
    let entry = families.get(key);
    if (!entry) {
      entry = { family: tidyFamily(family), rules: [], files: [], facts: [] };
      families.set(key, entry);
    }
    return entry;
  };

  // What is declared, and by which address each family's files are known
  const byUrl = new Map<string, Family>();
  const sheets = [...(observed.stylesheets ?? []), ...(signals?.inlineCss ? [{ url: signals.base || pageUrl, text: signals.inlineCss }] : [])];
  for (const sheet of sheets) {
    for (const rule of parseFontFaces(sheet.text, sheet.url)) {
      const entry = familyOf(rule.family);
      entry.rules.push(rule);
      for (const url of rule.urls) if (!byUrl.has(url)) byUrl.set(url, entry);
    }
  }

  // What was fetched, under the family that declared it or the one the file names
  for (const file of observed.files ?? []) {
    const facts = file.body ? readFontFile(file.body) : null;
    const entry = byUrl.get(file.url) ?? (facts?.name ? familyOf(facts.name) : null);
    if (!entry) continue;
    entry.files.push(file);
    if (facts) entry.facts.push(facts);
  }

  for (const used of signals?.used ?? []) {
    const entry = familyOf(used.family);
    if (!entry.used) entry.used = { ...used };
    else {
      // Two names that tidy to one: "__Inter_abc" in one stylesheet and "Inter" in another
      entry.used = {
        ...entry.used,
        loaded: entry.used.loaded || used.loaded,
        weights: [...new Set([...entry.used.weights, ...used.weights])].sort((a, b) => a - b),
        italic: entry.used.italic || used.italic,
        chars: entry.used.chars + used.chars,
        headingChars: entry.used.headingChars + used.headingChars,
      };
    }
  }

  const total = [...families.values()].reduce((sum, entry) => sum + (entry.used?.chars ?? 0), 0);
  const totalHeading = [...families.values()].reduce((sum, entry) => sum + (entry.used?.headingChars ?? 0), 0);
  const own = siteOf(hostOf(pageUrl));
  const fonts: PageFont[] = [];

  for (const entry of families.values()) {
    const chars = entry.used?.chars ?? 0;
    if (chars === 0 && entry.files.length === 0) continue;
    // A stand-in cut from a font already on the visitor's machine
    if (/\bfallback$/i.test(entry.family) && entry.files.length === 0) continue;

    const hosts = [...new Set(entry.files.map((file) => hostOf(file.url)).filter(Boolean))];
    const embedded = entry.rules.some((rule) => rule.embedded);
    const declared = entry.rules.length > 0;
    let source = 'system';
    let host: string | undefined;
    if (hosts.length > 0) {
      const service = hosts.map((h) => FONT_HOSTS.find(([pattern]) => pattern.test(h))?.[1]).find(Boolean);
      const elsewhere = hosts.find((h) => siteOf(h) !== own);
      source = service ?? (elsewhere ? 'another host' : 'self-hosted');
      if (elsewhere) host = elsewhere;
    } else if (embedded) source = 'embedded';
    else if (declared && entry.used?.loaded) source = 'self-hosted';
    else if (declared) source = 'not loaded';

    const axes = entry.facts.find((facts) => facts.axes)?.axes;
    // Without a file to read, a weight given as a range says the same thing
    const ranged = entry.rules.some((rule) => /^\s*\d+\s+\d+\s*$/.test(rule.weight ?? ''));
    const formats = [...new Set(entry.files.map((file) => formatOf(file.url, file.type)).filter(Boolean))];
    const name = entry.facts.find((facts) => facts.name)?.name;
    const maker = entry.facts.find((facts) => facts.maker)?.maker;
    const vendor = entry.facts.find((facts) => facts.vendor)?.vendor;
    const display = entry.rules.find((rule) => rule.display)?.display;
    const roles: PageFont['roles'] = [];
    const headingChars = entry.used?.headingChars ?? 0;
    if (totalHeading > 0 && headingChars / totalHeading >= 0.3) roles.push('heading');
    if (total - totalHeading > 0 && (chars - headingChars) / (total - totalHeading) >= 0.3) roles.push('body');

    fonts.push({
      family: entry.family,
      ...(name && name.toLowerCase() !== entry.family.toLowerCase() ? { name } : {}),
      ...(maker ? { maker } : {}),
      ...(vendor ? { vendor } : {}),
      source,
      ...(host ? { host } : {}),
      weights: entry.used?.weights ?? [],
      italic: entry.used?.italic ?? false,
      variable: Boolean(axes) || ranged,
      ...(axes ? { axes } : {}),
      formats,
      files: entry.files.length,
      bytes: entry.files.reduce((sum, file) => sum + file.bytes, 0),
      ...(display ? { display } : {}),
      share: total > 0 ? Math.round((chars / total) * 1000) / 1000 : 0,
      roles,
    });
  }

  return fonts.sort((a, b) => b.share - a.share || b.files - a.files || a.family.localeCompare(b.family)).slice(0, MAX_FONTS);
}

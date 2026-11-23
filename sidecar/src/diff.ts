// Comparison of two capture runs. Pages are matched by URL and viewport
// through each run's manifest, compared pixel by pixel, and the differing
// pixels are grouped into regions so the report can show where a page changed.
// What each run learned about a page (title, status, errors) is compared too.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve, basename } from 'node:path';
import sharp from 'sharp';
import pixelmatch from 'pixelmatch';
import { MANIFEST_FILENAME, entryKey, parseManifest, type Manifest, type ManifestEntry } from './manifest.js';
import type { PageFacts } from './facts.js';
import { renderDiffReport } from './diff-report.js';
import { checkPage, checkRun, type CheckFailure, type CheckOptions, type CheckResult } from './checks.js';

/** A rectangle of the page where pixels differ, in image pixels. */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Differing pixels inside the rectangle. */
  pixels: number;
}

export interface ImageComparison {
  /** Size of the canvas both images were placed on: the larger of each side. */
  width: number;
  height: number;
  changedPixels: number;
  /** Share of pixels that differ, 0 to 1. */
  ratio: number;
  /** True when the two images had different dimensions. */
  sizeChanged: boolean;
  before: { width: number; height: number };
  after: { width: number; height: number };
  /** Where the differences are, largest first. */
  regions: Region[];
  /** PNG with differing pixels highlighted over a faded copy of the page. */
  diffPng: Buffer;
  /** Cuts the same rectangle out of both images, as JPEGs sized for a preview. */
  crop: (region: Region, maxWidth: number, maxHeight: number) => Promise<{ before: Buffer; after: Buffer }>;
}

export interface CompareOptions {
  /**
   * Per-pixel colour sensitivity passed to pixelmatch, 0 (exact) to 1.
   * The default ignores anti-aliasing and font-rendering noise.
   */
  pixelTolerance?: number;
}

// Filler for the area one image has and the other lacks. A loud opaque colour
// that page content is very unlikely to match, so the extra area counts as
// changed. (Transparent filler would be blended to white and match blank page.)
const PAD = { r: 255, g: 0, b: 255, alpha: 1 };
/** What the missing area looks like in previews, where magenta would mislead. */
const PREVIEW_PAD = { r: 42, g: 42, b: 49, alpha: 1 };
const DIFF_COLOR: [number, number, number] = [230, 0, 90];

/** Differences are grouped on a grid of this many pixels. */
const CELL = 16;
/** Cells this close together join one region, so a line of text is one box. */
const JOIN_DISTANCE = 2;
const MAX_REGIONS = 24;

async function toCanvas(image: Buffer, width: number, height: number, background: typeof PAD) {
  const meta = await sharp(image).metadata();
  return sharp(image).ensureAlpha().extend({
    top: 0,
    left: 0,
    right: Math.max(0, width - (meta.width ?? 0)),
    bottom: Math.max(0, height - (meta.height ?? 0)),
    background,
  });
}

/**
 * Groups the highlighted pixels of a pixelmatch output into rectangles.
 * Exported for tests.
 */
export function findRegions(diff: Buffer, width: number, height: number): Region[] {
  const cols = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const counts = new Uint32Array(cols * rows);

  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / CELL) * cols;
    let i = y * width * 4;
    for (let x = 0; x < width; x++, i += 4) {
      if (diff[i] === DIFF_COLOR[0] && diff[i + 1] === DIFF_COLOR[1] && diff[i + 2] === DIFF_COLOR[2]) {
        counts[row + Math.floor(x / CELL)]++;
      }
    }
  }

  const seen = new Uint8Array(cols * rows);
  const regions: Region[] = [];
  const stack: number[] = [];

  for (let start = 0; start < counts.length; start++) {
    if (counts[start] === 0 || seen[start]) continue;
    let minC = cols, maxC = 0, minR = rows, maxR = 0, pixels = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const cell = stack.pop()!;
      const c = cell % cols;
      const r = (cell - c) / cols;
      pixels += counts[cell];
      if (c < minC) minC = c;
      if (c > maxC) maxC = c;
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      for (let dr = -JOIN_DISTANCE; dr <= JOIN_DISTANCE; dr++) {
        const nr = r + dr;
        if (nr < 0 || nr >= rows) continue;
        for (let dc = -JOIN_DISTANCE; dc <= JOIN_DISTANCE; dc++) {
          const nc = c + dc;
          if (nc < 0 || nc >= cols) continue;
          const next = nr * cols + nc;
          if (counts[next] > 0 && !seen[next]) {
            seen[next] = 1;
            stack.push(next);
          }
        }
      }
    }
    const x = minC * CELL;
    const y = minR * CELL;
    regions.push({
      x,
      y,
      width: Math.min(width, (maxC + 1) * CELL) - x,
      height: Math.min(height, (maxR + 1) * CELL) - y,
      pixels,
    });
  }

  // Boxes that overlap after grouping read as one change
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < regions.length; i++) {
      for (let j = i + 1; j < regions.length; j++) {
        const a = regions[i];
        const b = regions[j];
        if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) {
          const x = Math.min(a.x, b.x);
          const y = Math.min(a.y, b.y);
          regions[i] = {
            x,
            y,
            width: Math.max(a.x + a.width, b.x + b.width) - x,
            height: Math.max(a.y + a.height, b.y + b.height) - y,
            pixels: a.pixels + b.pixels,
          };
          regions.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }

  // Reading order in the report; the biggest are kept if there are too many
  return regions
    .sort((a, b) => b.pixels - a.pixels)
    .slice(0, MAX_REGIONS)
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

export async function compareImages(before: Buffer, after: Buffer, opts: CompareOptions = {}): Promise<ImageComparison> {
  const [a, b] = await Promise.all([sharp(before).metadata(), sharp(after).metadata()]);
  const beforeSize = { width: a.width ?? 0, height: a.height ?? 0 };
  const afterSize = { width: b.width ?? 0, height: b.height ?? 0 };
  const width = Math.max(beforeSize.width, afterSize.width);
  const height = Math.max(beforeSize.height, afterSize.height);
  const sizeChanged = beforeSize.width !== afterSize.width || beforeSize.height !== afterSize.height;

  const [rawBefore, rawAfter] = await Promise.all([
    toCanvas(before, width, height, PAD).then((s) => s.raw().toBuffer()),
    toCanvas(after, width, height, PAD).then((s) => s.raw().toBuffer()),
  ]);
  const diff = Buffer.alloc(width * height * 4);

  const changedPixels = pixelmatch(rawBefore, rawAfter, diff, width, height, {
    threshold: opts.pixelTolerance ?? 0.1,
    includeAA: false,
    alpha: 0.25,
    diffColor: DIFF_COLOR,
    // Anti-aliased edges are ignored in the count; draw them faintly so they
    // don't read as changes in the highlighted image.
    aaColor: [200, 200, 200],
  });

  const regions = changedPixels > 0 ? findRegions(diff, width, height) : [];
  const diffPng = await sharp(diff, { raw: { width, height, channels: 4 } }).png().toBuffer();

  const crop = async (region: Region, maxWidth: number, maxHeight: number) => {
    const cut = async (image: Buffer) => {
      // Lay the image on the shared canvas first, then cut: two sharp passes,
      // because extend and extract do not compose in one.
      const laid = await (await toCanvas(image, width, height, PREVIEW_PAD)).png().toBuffer();
      return sharp(laid)
        .extract({ left: region.x, top: region.y, width: region.width, height: region.height })
        .resize({ width: maxWidth, height: maxHeight, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 86 })
        .toBuffer();
    };
    const [beforeCrop, afterCrop] = await Promise.all([cut(before), cut(after)]);
    return { before: beforeCrop, after: afterCrop };
  };

  return {
    width,
    height,
    changedPixels,
    ratio: width * height === 0 ? 0 : changedPixels / (width * height),
    sizeChanged,
    before: beforeSize,
    after: afterSize,
    regions,
    diffPng,
    crop,
  };
}

/**
 * The part of the page a preview should show: every change if they sit close
 * together, otherwise the largest one. Padded for context and kept to a shape
 * that reads well as a thumbnail.
 */
export function focusRegion(regions: Region[], width: number, height: number): Region | null {
  if (regions.length === 0) return null;
  const left = Math.min(...regions.map((r) => r.x));
  const top = Math.min(...regions.map((r) => r.y));
  const right = Math.max(...regions.map((r) => r.x + r.width));
  const bottom = Math.max(...regions.map((r) => r.y + r.height));
  const pixels = regions.reduce((n, r) => n + r.pixels, 0);
  const union: Region = { x: left, y: top, width: right - left, height: bottom - top, pixels };

  // Too tall a union would shrink the changes to nothing in a thumbnail
  const maxHeight = Math.round(width * 0.75);
  const biggest = regions.reduce((best, r) => (r.pixels > best.pixels ? r : best));
  let focus = union.height <= maxHeight ? union : biggest;
  if (focus.height > maxHeight) focus = { ...focus, height: maxHeight };

  const pad = 48;
  const minWidth = Math.min(width, 480);
  const minHeight = Math.min(height, 300);
  let x = focus.x - pad;
  let y = focus.y - pad;
  let w = focus.width + pad * 2;
  let h = focus.height + pad * 2;
  if (w < minWidth) {
    x -= Math.floor((minWidth - w) / 2);
    w = minWidth;
  }
  if (h < minHeight) {
    y -= Math.floor((minHeight - h) / 2);
    h = minHeight;
  }
  w = Math.min(w, width);
  h = Math.min(h, height);
  x = Math.max(0, Math.min(x, width - w));
  y = Math.max(0, Math.min(y, height - h));
  return { x, y, width: w, height: h, pixels: focus.pixels };
}

export type PageStatus = 'changed' | 'unchanged' | 'added' | 'removed';

/** One thing a run recorded about a page that differs from the other run. */
export interface FactChange {
  field: string;
  label: string;
  before: string;
  after: string;
  /**
   * content: what the page says changed. issue: errors appeared or cleared.
   * info: context only, never enough to mark a page changed.
   */
  kind: 'content' | 'issue' | 'info';
}

const show = (value: unknown): string => (value === undefined || value === null || value === '' ? '(none)' : String(value));

/** Compares what two runs recorded about the same page. Exported for tests. */
export function compareFacts(before: PageFacts | undefined, after: PageFacts | undefined): FactChange[] {
  if (!before || !after) return [];
  const changes: FactChange[] = [];

  const content: [keyof PageFacts, string][] = [
    ['status', 'HTTP status'],
    ['finalUrl', 'Redirects to'],
    ['title', 'Title'],
    ['h1', 'Main heading'],
    ['description', 'Description'],
    ['canonical', 'Canonical'],
    ['robots', 'Robots'],
  ];
  for (const [field, label] of content) {
    const a = before[field];
    const b = after[field];
    // A fact only one run recorded says nothing about the page itself
    if (!(field in before) || !(field in after)) continue;
    if (show(a) !== show(b)) changes.push({ field, label, before: show(a), after: show(b), kind: 'content' });
  }

  const issues: [string, string, number | undefined, number | undefined][] = [
    ['consoleErrors', 'Console errors', before.consoleErrors?.count, after.consoleErrors?.count],
    ['failedRequests', 'Failed requests', before.failedRequests?.count, after.failedRequests?.count],
    ['brokenImages', 'Broken images', before.images?.broken, after.images?.broken],
  ];
  for (const [field, label, a, b] of issues) {
    if ((a ?? 0) !== (b ?? 0)) changes.push({ field, label, before: String(a ?? 0), after: String(b ?? 0), kind: 'issue' });
  }

  const words = (n: number | undefined) => (n === undefined ? 'text' : `${n.toLocaleString('en-US')} word${n === 1 ? '' : 's'}`);
  if (before.textHash && after.textHash) {
    // Both runs fingerprinted the text: any edit counts, however small it looks
    if (before.textHash !== after.textHash) {
      const same = before.wordCount === after.wordCount;
      changes.push({
        field: 'text',
        label: 'Page text',
        before: words(before.wordCount),
        after: same ? `${words(after.wordCount)}, edited` : words(after.wordCount),
        kind: 'content',
      });
    }
  } else if (before.wordCount !== undefined && after.wordCount !== undefined && before.wordCount !== after.wordCount) {
    changes.push({ field: 'wordCount', label: 'Words', before: String(before.wordCount), after: String(after.wordCount), kind: 'info' });
  }
  return changes;
}

export interface PageDiff {
  url: string;
  viewport: number;
  status: PageStatus;
  /** The page's title in the newer run that has it. */
  title?: string;
  /** Largest changed share across the page's files, 0 to 1. */
  ratio: number;
  /** Most differing pixels in any one of the page's files. */
  changedPixels: number;
  sizeChanged: boolean;
  /** True when the screenshots differ, as opposed to only the recorded facts. */
  visualChange: boolean;
  /** Files in the old run, relative to it. Empty for added pages. */
  before: string[];
  /** Files in the new run, relative to it. Empty for removed pages. */
  after: string[];
  /**
   * Highlight images written to the report folder, relative to it. One slot
   * per compared file; null where that file did not change.
   */
  diffs: (string | null)[];
  /** Per compared file: the canvas both images sit on and each image's size. */
  sizes: ({ width: number; height: number; before: { width: number; height: number }; after: { width: number; height: number } } | null)[];
  /** Per compared file: where the differences are. */
  regions: Region[][];
  /** Before and after previews of the changed area, relative to the report folder. */
  focus?: { before: string; after: string; file: number; region: Region };
  /** Preview of an added or removed page, relative to the report folder. */
  thumb?: string;
  /** Differences in what the two runs recorded about the page. */
  factChanges: FactChange[];
}

export interface DiffResult {
  oldDir: string;
  newDir: string;
  reportDir: string;
  reportFile: string;
  oldCapturedAt: string;
  newCapturedAt: string;
  /** A page counts as changed when more than this many pixels differ... */
  minPixels: number;
  /** ...and more than this share of its pixels (0 to 1). */
  threshold: number;
  /**
   * How pages were paired. "path" when each run captured a single, different
   * host (production against a preview deployment, say), so only the part of
   * the address after the host could be compared.
   */
  matchedBy: 'url' | 'path';
  pages: PageDiff[];
  counts: Record<PageStatus, number>;
  /** Fail conditions that were asked for, and which of them were hit. */
  checks?: CheckResult;
}

export interface DiffOptions extends CompareOptions {
  oldDir: string;
  newDir: string;
  /** Where the report and diff images go. Defaults to <newDir>/diff-report. */
  reportDir?: string;
  /**
   * Differing pixels a page may have and still count as unchanged. An
   * absolute count, because a share of the page would hide a reworded
   * sentence on a long page. Default 20: captures are repeatable, so even a
   * single changed character is a real difference.
   */
  minPixels?: number;
  /**
   * Additional bar as a share of the page's pixels (0 to 1), for sites with
   * noisy content. Default 0, meaning only minPixels applies.
   */
  threshold?: number;
  onProgress?: (done: number, total: number, page: PageDiff) => void;
  /** Fail conditions to evaluate. Left out, nothing is checked. */
  checks?: CheckOptions;
}

export class DiffError extends Error {}

async function loadManifest(dir: string): Promise<Manifest> {
  let text: string;
  try {
    text = await readFile(join(dir, MANIFEST_FILENAME), 'utf8');
  } catch {
    throw new DiffError(
      `${dir} has no ${MANIFEST_FILENAME}. Runs can only be compared if both were captured with a version of Spinneret that writes one.`,
    );
  }
  const manifest = parseManifest(text);
  if (!manifest) throw new DiffError(`${join(dir, MANIFEST_FILENAME)} is not a valid Spinneret manifest.`);
  return manifest;
}

function safeBase(entry: ManifestEntry): string {
  const { host, pathname } = new URL(entry.url);
  const path = pathname.replace(/^\/+|\/+$/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-') || 'index';
  return `${entry.viewport}-${host.replace(/[^a-zA-Z0-9._-]+/g, '_')}-${path}`.slice(0, 140);
}

/** A small top-of-page preview for pages that exist in only one run. */
async function pageThumb(image: Buffer, viewport: number): Promise<Buffer> {
  const [width, maxHeight] = viewport < 600 ? [240, 480] : [720, 450];
  const { data, info } = await sharp(image).resize({ width, withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
  const cut = info.height > maxHeight ? sharp(data).extract({ left: 0, top: 0, width: info.width, height: maxHeight }) : sharp(data);
  return cut.flatten({ background: '#ffffff' }).jpeg({ quality: 84 }).toBuffer();
}

const hostsOf = (manifest: Manifest): Set<string> => {
  const hosts = new Set<string>();
  for (const entry of manifest.entries) {
    try {
      hosts.add(new URL(entry.url).host);
    } catch {
      // An entry with an unreadable address just takes no part in the decision
    }
  }
  return hosts;
};

/**
 * Two runs of one site on different hosts (production and a preview
 * deployment) share no addresses, so they are paired by path instead.
 * Exported for tests.
 */
export function matchMode(oldManifest: Manifest, newManifest: Manifest): 'url' | 'path' {
  const oldHosts = hostsOf(oldManifest);
  const newHosts = hostsOf(newManifest);
  if (oldHosts.size !== 1 || newHosts.size !== 1) return 'url';
  return [...oldHosts][0] === [...newHosts][0] ? 'url' : 'path';
}

function pathKey(entry: ManifestEntry): string {
  try {
    const { pathname, search } = new URL(entry.url);
    return `${entry.viewport}|${pathname}${search}`;
  } catch {
    return entryKey(entry);
  }
}

/**
 * Drops the run's own host from the addresses a page recorded, so a page
 * that points at itself on each host is not reported as changed.
 */
function withoutOwnHost(entry: ManifestEntry): PageFacts | undefined {
  if (!entry.page) return entry.page;
  let origin: string;
  try {
    origin = new URL(entry.url).origin;
  } catch {
    return entry.page;
  }
  const strip = (value: string | null | undefined) =>
    typeof value === 'string' && value.startsWith(origin) ? value.slice(origin.length) || '/' : value;
  return {
    ...entry.page,
    ...('finalUrl' in entry.page ? { finalUrl: strip(entry.page.finalUrl) as typeof entry.page.finalUrl } : {}),
    ...('canonical' in entry.page ? { canonical: strip(entry.page.canonical) as typeof entry.page.canonical } : {}),
  };
}

export async function diffRuns(opts: DiffOptions): Promise<DiffResult> {
  const oldDir = resolve(opts.oldDir);
  const newDir = resolve(opts.newDir);
  const reportDir = resolve(opts.reportDir ?? join(newDir, 'diff-report'));
  const threshold = opts.threshold ?? 0;
  const minPixels = opts.minPixels ?? 20;
  const isChange = (pixels: number, ratio: number) => pixels > minPixels && ratio > threshold;

  const [oldManifest, newManifest] = await Promise.all([loadManifest(oldDir), loadManifest(newDir)]);
  const matchedBy = matchMode(oldManifest, newManifest);
  const keyOf = matchedBy === 'path' ? pathKey : entryKey;
  const oldByKey = new Map(oldManifest.entries.map((e) => [keyOf(e), e]));
  const newByKey = new Map(newManifest.entries.map((e) => [keyOf(e), e]));

  await mkdir(reportDir, { recursive: true });

  const keys = [...new Set([...newByKey.keys(), ...oldByKey.keys()])];
  const pages: PageDiff[] = [];
  const rules = new Set(opts.checks?.failOn ?? []);
  const pageFailures: CheckFailure[] = [];
  // Compared across two hosts, a page's own host is not part of what it says
  const factsOf = (e: ManifestEntry) => (matchedBy === 'path' ? withoutOwnHost(e) : e.page);
  const usedNames = new Set<string>();
  const unique = (name: string): string => {
    let candidate = name;
    for (let n = 2; usedNames.has(candidate); n++) candidate = name.replace(/(\.[a-z]+)$/, `-v${n}$1`);
    usedNames.add(candidate);
    return candidate;
  };

  for (const key of keys) {
    const before = oldByKey.get(key);
    const after = newByKey.get(key);
    const entry = (after ?? before)!;
    const base = safeBase(entry);
    const page: PageDiff = {
      url: entry.url,
      viewport: entry.viewport,
      status: 'unchanged',
      ...(after?.page?.title || before?.page?.title ? { title: after?.page?.title || before?.page?.title } : {}),
      ratio: 0,
      changedPixels: 0,
      sizeChanged: false,
      visualChange: false,
      before: before?.files ?? [],
      after: after?.files ?? [],
      diffs: [],
      sizes: [],
      regions: [],
      factChanges: [],
    };

    if (after && rules.size > 0) {
      pageFailures.push(...checkPage(rules, entry.url, before ? (factsOf(before) ?? {}) : undefined, factsOf(after)));
    }

    if (!before || !after) {
      page.status = before ? 'removed' : 'added';
      const dir = before ? oldDir : newDir;
      try {
        const name = unique(`${base}-${page.status}.jpg`);
        await writeFile(join(reportDir, name), await pageThumb(await readFile(join(dir, entry.files[0])), entry.viewport));
        page.thumb = name;
      } catch {
        // The report links the full screenshot instead
      }
    } else {
      // Chunked pages are compared piece by piece. A different number of
      // chunks means the page changed height, which is a change in itself.
      const pairs = Math.min(before.files.length, after.files.length);
      if (before.files.length !== after.files.length) {
        page.sizeChanged = true;
        page.ratio = 1;
      }
      page.diffs = new Array<string | null>(pairs).fill(null);
      page.sizes = new Array(pairs).fill(null);
      page.regions = Array.from({ length: pairs }, () => []);
      let focusPixels = 0;

      for (let i = 0; i < pairs; i++) {
        const [oldImage, newImage] = await Promise.all([
          readFile(join(oldDir, before.files[i])),
          readFile(join(newDir, after.files[i])),
        ]);
        // Identical bytes are identical images: skip the decode
        if (oldImage.equals(newImage)) continue;

        const cmp = await compareImages(oldImage, newImage, opts);
        page.ratio = Math.max(page.ratio, cmp.ratio);
        page.changedPixels = Math.max(page.changedPixels, cmp.changedPixels);
        page.sizeChanged = page.sizeChanged || cmp.sizeChanged;
        page.sizes[i] = { width: cmp.width, height: cmp.height, before: cmp.before, after: cmp.after };

        if (isChange(cmp.changedPixels, cmp.ratio) || cmp.sizeChanged) {
          const suffix = pairs > 1 ? `-${i + 1}` : '';
          const name = unique(`${base}${suffix}.png`);
          await writeFile(join(reportDir, name), cmp.diffPng);
          page.diffs[i] = name;
          page.regions[i] = cmp.regions;

          // Preview the part with the most change
          const region = focusRegion(cmp.regions, cmp.width, cmp.height);
          if (region && cmp.changedPixels > focusPixels) {
            focusPixels = cmp.changedPixels;
            const crops = await cmp.crop(region, 640, 480);
            const beforeName = unique(`${base}${suffix}-focus-before.jpg`);
            const afterName = unique(`${base}${suffix}-focus-after.jpg`);
            await writeFile(join(reportDir, beforeName), crops.before);
            await writeFile(join(reportDir, afterName), crops.after);
            page.focus = { before: beforeName, after: afterName, file: i, region };
          }
        }
      }

      page.visualChange = isChange(page.changedPixels, page.ratio) || page.sizeChanged;
      page.factChanges = compareFacts(factsOf(before), factsOf(after));
      const factsMatter = page.factChanges.some((c) => c.kind !== 'info');
      if (page.visualChange || factsMatter) page.status = 'changed';
      // Context-only differences are not worth reporting on an unchanged page
      if (page.status === 'unchanged') page.factChanges = [];
    }

    pages.push(page);
    opts.onProgress?.(pages.length, keys.length, page);
  }

  // Biggest changes first, then added, removed, unchanged
  const order: Record<PageStatus, number> = { changed: 0, added: 1, removed: 2, unchanged: 3 };
  pages.sort(
    (x, y) => order[x.status] - order[y.status] || y.ratio - x.ratio || x.url.localeCompare(y.url) || y.viewport - x.viewport,
  );

  const counts: Record<PageStatus, number> = { changed: 0, unchanged: 0, added: 0, removed: 0 };
  for (const page of pages) counts[page.status]++;

  const result: DiffResult = {
    oldDir,
    newDir,
    reportDir,
    reportFile: join(reportDir, 'index.html'),
    oldCapturedAt: oldManifest.capturedAt,
    newCapturedAt: newManifest.capturedAt,
    minPixels,
    threshold,
    matchedBy,
    pages,
    counts,
    ...(opts.checks ? { checks: checkRun(opts.checks, pages, pageFailures) } : {}),
  };

  await writeFile(result.reportFile, renderDiffReport(result, { oldName: basename(oldDir), newName: basename(newDir) }));
  await writeFile(join(reportDir, 'diff.json'), JSON.stringify(result, null, 2));
  return result;
}

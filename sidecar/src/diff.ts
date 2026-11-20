// Visual comparison of two capture runs. Pages are matched by URL and
// viewport through each run's manifest, then compared pixel by pixel.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve, basename } from 'node:path';
import sharp from 'sharp';
import pixelmatch from 'pixelmatch';
import { MANIFEST_FILENAME, entryKey, parseManifest, type Manifest, type ManifestEntry } from './manifest.js';
import { renderDiffReport } from './diff-report.js';

export interface ImageComparison {
  width: number;
  height: number;
  changedPixels: number;
  /** Share of pixels that differ, 0 to 1. */
  ratio: number;
  /** True when the two images had different dimensions. */
  sizeChanged: boolean;
  /** PNG with differing pixels highlighted over a faded copy of the page. */
  diffPng: Buffer;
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

async function toRgba(image: Buffer, width: number, height: number): Promise<Buffer> {
  const meta = await sharp(image).metadata();
  return sharp(image)
    .ensureAlpha()
    .extend({
      top: 0,
      left: 0,
      right: Math.max(0, width - (meta.width ?? 0)),
      bottom: Math.max(0, height - (meta.height ?? 0)),
      background: PAD,
    })
    .raw()
    .toBuffer();
}

export async function compareImages(before: Buffer, after: Buffer, opts: CompareOptions = {}): Promise<ImageComparison> {
  const [a, b] = await Promise.all([sharp(before).metadata(), sharp(after).metadata()]);
  const width = Math.max(a.width ?? 0, b.width ?? 0);
  const height = Math.max(a.height ?? 0, b.height ?? 0);
  const sizeChanged = a.width !== b.width || a.height !== b.height;

  const [rawBefore, rawAfter] = await Promise.all([toRgba(before, width, height), toRgba(after, width, height)]);
  const diff = Buffer.alloc(width * height * 4);

  const changedPixels = pixelmatch(rawBefore, rawAfter, diff, width, height, {
    threshold: opts.pixelTolerance ?? 0.1,
    includeAA: false,
    alpha: 0.25,
    diffColor: [230, 0, 90],
    // Anti-aliased edges are ignored in the count; draw them faintly so they
    // don't read as changes in the highlighted image.
    aaColor: [200, 200, 200],
  });

  const diffPng = await sharp(diff, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { width, height, changedPixels, ratio: changedPixels / (width * height), sizeChanged, diffPng };
}

export type PageStatus = 'changed' | 'unchanged' | 'added' | 'removed';

export interface PageDiff {
  url: string;
  viewport: number;
  status: PageStatus;
  /** Largest changed share across the page's files, 0 to 1. */
  ratio: number;
  /** Most differing pixels in any one of the page's files. */
  changedPixels: number;
  sizeChanged: boolean;
  /** Files in the old run, relative to it. Empty for added pages. */
  before: string[];
  /** Files in the new run, relative to it. Empty for removed pages. */
  after: string[];
  /**
   * Diff images written to the report folder, relative to it. One slot per
   * compared file; null where that file did not change.
   */
  diffs: (string | null)[];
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
  pages: PageDiff[];
  counts: Record<PageStatus, number>;
}

export interface DiffOptions extends CompareOptions {
  oldDir: string;
  newDir: string;
  /** Where the report and diff images go. Defaults to <newDir>/diff-report. */
  reportDir?: string;
  /**
   * Differing pixels a page may have and still count as unchanged. An
   * absolute count, because a share of the page would hide a reworded
   * sentence on a long page. Default 100.
   */
  minPixels?: number;
  /**
   * Additional bar as a share of the page's pixels (0 to 1), for sites with
   * noisy content. Default 0, meaning only minPixels applies.
   */
  threshold?: number;
  onProgress?: (done: number, total: number, page: PageDiff) => void;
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

function safeName(entry: ManifestEntry, index: number, chunks: number): string {
  const { host, pathname } = new URL(entry.url);
  const path = pathname.replace(/^\/+|\/+$/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-') || 'index';
  const base = `${entry.viewport}-${host.replace(/[^a-zA-Z0-9._-]+/g, '_')}-${path}`.slice(0, 140);
  return chunks > 1 ? `${base}-${index + 1}.png` : `${base}.png`;
}

export async function diffRuns(opts: DiffOptions): Promise<DiffResult> {
  const oldDir = resolve(opts.oldDir);
  const newDir = resolve(opts.newDir);
  const reportDir = resolve(opts.reportDir ?? join(newDir, 'diff-report'));
  const threshold = opts.threshold ?? 0;
  const minPixels = opts.minPixels ?? 100;
  const isChange = (pixels: number, ratio: number) => pixels > minPixels && ratio > threshold;

  const [oldManifest, newManifest] = await Promise.all([loadManifest(oldDir), loadManifest(newDir)]);
  const oldByKey = new Map(oldManifest.entries.map((e) => [entryKey(e), e]));
  const newByKey = new Map(newManifest.entries.map((e) => [entryKey(e), e]));

  await mkdir(reportDir, { recursive: true });

  const keys = [...new Set([...newByKey.keys(), ...oldByKey.keys()])];
  const pages: PageDiff[] = [];
  const usedNames = new Set<string>();

  for (const key of keys) {
    const before = oldByKey.get(key);
    const after = newByKey.get(key);
    const entry = (after ?? before)!;
    const page: PageDiff = {
      url: entry.url,
      viewport: entry.viewport,
      status: 'unchanged',
      ratio: 0,
      changedPixels: 0,
      sizeChanged: false,
      before: before?.files ?? [],
      after: after?.files ?? [],
      diffs: [],
    };

    if (!before) {
      page.status = 'added';
    } else if (!after) {
      page.status = 'removed';
    } else {
      // Chunked pages are compared piece by piece. A different number of
      // chunks means the page changed height, which is a change in itself.
      const pairs = Math.min(before.files.length, after.files.length);
      if (before.files.length !== after.files.length) {
        page.sizeChanged = true;
        page.ratio = 1;
      }
      page.diffs = new Array<string | null>(pairs).fill(null);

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

        if (isChange(cmp.changedPixels, cmp.ratio) || cmp.sizeChanged) {
          let name = safeName(entry, i, pairs);
          for (let n = 2; usedNames.has(name); n++) name = name.replace(/(-\d+)?\.png$/, `-v${n}.png`);
          usedNames.add(name);
          await writeFile(join(reportDir, name), cmp.diffPng);
          page.diffs[i] = name;
        }
      }

      if (isChange(page.changedPixels, page.ratio) || page.sizeChanged) page.status = 'changed';
    }

    pages.push(page);
    opts.onProgress?.(pages.length, keys.length, page);
  }

  // Biggest changes first, then added, removed, unchanged
  const order: Record<PageStatus, number> = { changed: 0, added: 1, removed: 2, unchanged: 3 };
  pages.sort(
    (x, y) => order[x.status] - order[y.status] || y.ratio - x.ratio || x.url.localeCompare(y.url) || x.viewport - y.viewport,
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
    pages,
    counts,
  };

  await writeFile(result.reportFile, renderDiffReport(result, { oldName: basename(oldDir), newName: basename(newDir) }));
  await writeFile(join(reportDir, 'diff.json'), JSON.stringify(result, null, 2));
  return result;
}

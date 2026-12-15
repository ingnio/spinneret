// Each capture run records which file came from which page in manifest.json,
// so two runs can be compared by URL and viewport rather than by filename.

import type { PageComponent } from './components.js';
import type { PageFacts } from './facts.js';
import type { PageSection, StyleSignals } from './structure.js';
import type { TechFinding } from './tech.js';
import type { PageFont } from './fonts.js';
import type { ThirdParty } from './services.js';
import type { DesignTokens } from './tokens.js';

export const MANIFEST_FILENAME = 'manifest.json';

/** Written into each manifest. Kept equal to package.json by a test. */
export const SPINNERET_VERSION = '0.2.0';

/** The capture settings a run used. Never includes cookies or login details. */
export interface CaptureSettings {
  viewports: number[];
  chunkHeight: number | null;
  screenshotDelay: number;
  scrollBeforeCapture: boolean;
  /** Absent in manifests written before screen-by-screen capture existed. */
  byScreen?: boolean;
  hideCookieBanners: boolean;
  /** Absent in manifests written before loading and opening screens were handled. */
  passGates?: boolean;
  hideSelectors: string[];
  /** What was asked to be pressed before capturing. Absent in manifests written before that existed. */
  clicks?: string[];
  scrollVideo: boolean;
  scrollVideoSpeed: string;
  headless: boolean;
}

export interface ManifestEntry {
  url: string;
  /** Viewport width in pixels. */
  viewport: number;
  /** Paths relative to the run folder, using forward slashes. One per chunk. */
  files: string[];
  /** Scroll video of the page, relative to the run folder, when one was recorded. */
  video?: string;
  /** When this page was captured, as an ISO timestamp. */
  capturedAt?: string;
  /** Pixel size and file size of the full screenshot, before any splitting. */
  image?: { width: number; height: number; bytes: number };
  /** What was learned about the page while it was open. */
  page?: PageFacts;
  /** The full-width blocks the page is made of, top to bottom. Unlabelled. */
  sections?: PageSection[];
  /** Signs of how the page is styled, such as colours, fonts and motion. */
  style?: StyleSignals;
  /** What the page is built with, as far as it shows: framework, styling, hosting and so on. */
  tech?: TechFinding[];
  /** The colours, type styles, spacing, corner radii and shadows the page is built from. */
  tokens?: DesignTokens;
  /** Its fonts in full, by how much text each sets. Absent in older manifests. */
  fonts?: PageFont[];
  /** Other parties the page called, known services first. Absent in older manifests. */
  thirdParties?: ThirdParty[];
  /** Buttons, forms, tables, cards, pricing cards and testimonials found on the page, top to bottom. */
  components?: PageComponent[];
}

export interface ManifestFailure {
  url: string;
  viewport: number;
  error: string;
}

export interface Manifest {
  version: 1;
  /** ISO timestamp of the most recent capture into this folder. */
  capturedAt: string;
  /** Which tool and version wrote the file. */
  generator?: { name: string; version: string };
  /** Settings of the most recent capture into this folder. */
  capture?: CaptureSettings;
  entries: ManifestEntry[];
  /** Pages that could not be captured and have not succeeded since. */
  failed?: ManifestFailure[];
}

export function entryKey(entry: { url: string; viewport: number }): string {
  return `${entry.viewport}|${entry.url}`;
}

/** Returns null for anything that isn't a manifest this version understands. */
export function parseManifest(text: string): Manifest | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const candidate = data as Partial<Manifest>;
  if (candidate.version !== 1 || !Array.isArray(candidate.entries)) return null;

  const entries = candidate.entries.filter(
    (e): e is ManifestEntry =>
      typeof e === 'object' &&
      e !== null &&
      typeof e.url === 'string' &&
      typeof e.viewport === 'number' &&
      Array.isArray(e.files) &&
      e.files.every((f) => typeof f === 'string') &&
      (e.video === undefined || typeof e.video === 'string'),
  );
  const failed = (Array.isArray(candidate.failed) ? candidate.failed : []).filter(
    (f): f is ManifestFailure =>
      typeof f === 'object' && f !== null && typeof f.url === 'string' && typeof f.viewport === 'number' && typeof f.error === 'string',
  );
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  return {
    version: 1,
    capturedAt: typeof candidate.capturedAt === 'string' ? candidate.capturedAt : '',
    ...(isObject(candidate.generator) ? { generator: candidate.generator as Manifest['generator'] } : {}),
    ...(isObject(candidate.capture) ? { capture: candidate.capture as CaptureSettings } : {}),
    entries,
    ...(failed.length > 0 ? { failed } : {}),
  };
}

/**
 * Adds a run's entries to what the folder already holds. A page captured
 * again (for example when failed pages are retried) replaces its old entry.
 */
export function mergeManifest(
  existing: Manifest | null,
  entries: ManifestEntry[],
  capturedAt: string,
  failures: ManifestFailure[] = [],
  capture?: CaptureSettings,
): Manifest {
  const byKey = new Map<string, ManifestEntry>();
  for (const entry of existing?.entries ?? []) byKey.set(entryKey(entry), entry);
  for (const entry of entries) byKey.set(entryKey(entry), entry);

  // A failure stands until that page is captured; a later failure replaces
  // the earlier message.
  const failedByKey = new Map<string, ManifestFailure>();
  for (const failure of existing?.failed ?? []) failedByKey.set(entryKey(failure), failure);
  for (const failure of failures) failedByKey.set(entryKey(failure), failure);
  for (const entry of entries) failedByKey.delete(entryKey(entry));
  const failed = [...failedByKey.values()];

  const settings = capture ?? existing?.capture;
  return {
    version: 1,
    capturedAt,
    generator: { name: 'spinneret', version: SPINNERET_VERSION },
    ...(settings ? { capture: settings } : {}),
    entries: [...byKey.values()],
    ...(failed.length > 0 ? { failed } : {}),
  };
}

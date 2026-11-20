// Each capture run records which file came from which page in manifest.json,
// so two runs can be compared by URL and viewport rather than by filename.

export const MANIFEST_FILENAME = 'manifest.json';

export interface ManifestEntry {
  url: string;
  /** Viewport width in pixels. */
  viewport: number;
  /** Paths relative to the run folder, using forward slashes. One per chunk. */
  files: string[];
  /** Scroll video of the page, relative to the run folder, when one was recorded. */
  video?: string;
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
  return {
    version: 1,
    capturedAt: typeof candidate.capturedAt === 'string' ? candidate.capturedAt : '',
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

  return { version: 1, capturedAt, entries: [...byKey.values()], ...(failed.length > 0 ? { failed } : {}) };
}

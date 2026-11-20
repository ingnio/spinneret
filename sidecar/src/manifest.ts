// Each capture run records which file came from which page in manifest.json,
// so two runs can be compared by URL and viewport rather than by filename.

export const MANIFEST_FILENAME = 'manifest.json';

export interface ManifestEntry {
  url: string;
  /** Viewport width in pixels. */
  viewport: number;
  /** Paths relative to the run folder, using forward slashes. One per chunk. */
  files: string[];
}

export interface Manifest {
  version: 1;
  /** ISO timestamp of the most recent capture into this folder. */
  capturedAt: string;
  entries: ManifestEntry[];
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
      e.files.every((f) => typeof f === 'string'),
  );
  return {
    version: 1,
    capturedAt: typeof candidate.capturedAt === 'string' ? candidate.capturedAt : '',
    entries,
  };
}

/**
 * Adds a run's entries to what the folder already holds. A page captured
 * again (for example when failed pages are retried) replaces its old entry.
 */
export function mergeManifest(existing: Manifest | null, entries: ManifestEntry[], capturedAt: string): Manifest {
  const byKey = new Map<string, ManifestEntry>();
  for (const entry of existing?.entries ?? []) byKey.set(entryKey(entry), entry);
  for (const entry of entries) byKey.set(entryKey(entry), entry);
  return { version: 1, capturedAt, entries: [...byKey.values()] };
}

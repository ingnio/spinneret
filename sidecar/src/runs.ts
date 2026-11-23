// Finds the capture runs kept in a folder, so the app can list them and offer
// two for comparison.

import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { MANIFEST_FILENAME, parseManifest } from './manifest.js';

export interface RunInfo {
  /** Full path of the run's folder. */
  dir: string;
  /** The folder's own name. */
  name: string;
  /** When the run was last captured into, as an ISO timestamp. */
  capturedAt: string;
  /** The site the run is of: the host most of its pages are on. */
  host: string;
  pages: number;
  /** Screen widths captured, widest first. */
  viewports: number[];
  /** Pages that could not be captured. */
  failed: number;
  /** Whether the folder holds an HTML report (index.html). */
  hasReport: boolean;
}

const MAX_RUNS = 300;

/** Describes the run in `dir`, or null when the folder is not a run. */
export async function describeRun(dir: string, name: string): Promise<RunInfo | null> {
  let text: string;
  try {
    text = await readFile(join(dir, MANIFEST_FILENAME), 'utf8');
  } catch {
    return null;
  }
  const manifest = parseManifest(text);
  if (!manifest || manifest.entries.length === 0) return null;

  const hosts = new Map<string, number>();
  const urls = new Set<string>();
  const viewports = new Set<number>();
  for (const entry of manifest.entries) {
    urls.add(entry.url);
    viewports.add(entry.viewport);
    try {
      const host = new URL(entry.url).host;
      hosts.set(host, (hosts.get(host) ?? 0) + 1);
    } catch {
      // An entry without a usable address still counts as a page
    }
  }
  const host = [...hosts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  const hasReport = await stat(join(dir, 'index.html')).then(
    (s) => s.isFile(),
    () => false,
  );

  return {
    dir,
    name,
    capturedAt: manifest.capturedAt,
    host,
    pages: urls.size,
    viewports: [...viewports].sort((a, b) => b - a),
    failed: new Set((manifest.failed ?? []).map((f) => f.url)).size,
    hasReport,
  };
}

/**
 * The runs directly inside `baseDir`, newest first. A folder that is missing
 * or unreadable has no runs; that is not an error.
 */
export async function listRuns(baseDir: string): Promise<RunInfo[]> {
  let names: string[];
  try {
    const entries = await readdir(baseDir, { withFileTypes: true });
    names = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
  const runs = (await Promise.all(names.map((name) => describeRun(join(baseDir, name), name)))).filter(
    (run): run is RunInfo => run !== null,
  );
  runs.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt) || b.name.localeCompare(a.name));
  return runs.slice(0, MAX_RUNS);
}

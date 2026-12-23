import { invoke } from '@tauri-apps/api/core';
import { homeDir, join } from '@tauri-apps/api/path';
import { check } from '@tauri-apps/plugin-updater';
import type { CookieEntry, Settings } from '../context/AppContext';

/** A whole number within bounds, whatever was typed into the field. */
export function whole(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, number));
}

/** Starts the browser, downloading it on a first run. Progress arrives as sidecar events. */
export async function prepareEngine(headless: boolean): Promise<string> {
  return invoke('prepare_engine', { headless });
}

/** A newer version of the app that has been released. */
export interface AvailableUpdate {
  version: string;
  /**
   * Downloads the update, then installs it: the app closes as the installer
   * starts, and opens again when it is done. `onProgress` is told how far the
   * download has got, from 0 to 1, or null while the size is not known.
   */
  install(onProgress: (fraction: number | null) => void): Promise<void>;
}

/** Asks whether a newer version has been released. Null when this one is the newest. */
export async function findUpdate(): Promise<AvailableUpdate | null> {
  // A development build has no installer to replace
  if (import.meta.env.DEV) return null;
  const update = await check({ timeout: 15_000 });
  if (!update) return null;
  return {
    version: update.version,
    async install(onProgress) {
      let total: number | null = null;
      let received = 0;
      await update.download((event) => {
        if (event.event === 'Started') {
          total = event.data.contentLength ?? null;
          onProgress(total ? 0 : null);
        } else if (event.event === 'Progress') {
          received += event.data.chunkLength;
          // Kept just short of 1, which is said once the whole file is in
          onProgress(total ? Math.min(0.99, received / total) : null);
        }
      });
      onProgress(1);
      // The installer cannot replace the engine's files while it is running
      await invoke('stop_engine');
      try {
        await update.install();
      } catch (err) {
        // Not updated after all, so the engine is needed again
        await prepareEngine(true).catch(() => undefined);
        throw err;
      }
    },
  };
}

export async function startCrawl(
  url: string,
  maxDepth: number | null,
  maxPages: number,
  concurrency: number,
  cookies: CookieEntry[],
  headless: boolean,
  loginUrl: string | null,
  loginUsername: string | null,
  loginPassword: string | null,
  requestDelayMs: number,
  maxRetries: number,
  respectRobots: boolean,
  useSitemap: boolean,
  includeSubdomains: boolean,
  includePatterns: string[],
  excludePatterns: string[],
): Promise<string> {
  return invoke('start_crawl', {
    url,
    maxDepth: maxDepth === null ? null : whole(maxDepth, 0, 1000, 0),
    maxPages: whole(maxPages, 1, 100_000, 500),
    concurrency: whole(concurrency, 1, 20, 5),
    cookies,
    headless,
    loginUrl: loginUrl || null,
    loginUsername: loginUsername || null,
    loginPassword: loginPassword || null,
    requestDelayMs: whole(requestDelayMs, 0, 60_000, 0),
    maxRetries: whole(maxRetries, 0, 10, 2),
    respectRobots,
    useSitemap,
    includeSubdomains,
    includePatterns,
    excludePatterns,
  });
}

/** Splits a patterns text field into a list: one pattern per line, or comma-separated. */
export function splitPatterns(text: string): string[] {
  return text
    .split(/[\r\n,]+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

/** Splits a text field into non-empty lines. CSS selectors may contain commas, so only new lines separate them. */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export async function startScreenshots(urls: string[], outputDir: string, settings: Settings): Promise<string> {
  return invoke('start_screenshots', {
    urls,
    outputDir,
    cookies: settings.cookies,
    chunkHeight: settings.chunkHeight === null ? null : whole(settings.chunkHeight, 100, 100_000, 2000),
    screenshotDelay: Number.isFinite(settings.screenshotDelay) ? Math.min(30, Math.max(0, settings.screenshotDelay)) : 0,
    viewports: settings.viewports.length > 0 ? settings.viewports : [1280],
    exportPdf: settings.exportPdf,
    headless: settings.headless,
    requestDelayMs: whole(settings.requestDelayMs, 0, 60_000, 0),
    maxRetries: whole(settings.maxRetries, 0, 10, 2),
    scrollVideo: settings.scrollVideo,
    scrollVideoSpeed: settings.scrollVideoSpeed,
    htmlReport: settings.htmlReport,
    scrollBeforeCapture: settings.scrollBeforeCapture,
    hideCookieBanners: settings.hideCookieBanners,
    hideSelectors: splitLines(settings.hideSelectors),
  });
}

export async function cancelCrawl(): Promise<void> {
  return invoke('cancel_crawl');
}

export async function cancelScreenshots(): Promise<void> {
  return invoke('cancel_screenshots');
}

export async function selectOutputDir(): Promise<string | null> {
  return invoke('select_output_dir');
}

/** Asks for the runs kept in a folder. The answer arrives as a "runs" event. */
export async function listRuns(dir: string): Promise<string> {
  return invoke('list_runs', { dir });
}

/** Compares two runs. Progress and the result arrive as events. */
export async function compareRuns(oldDir: string, newDir: string): Promise<string> {
  return invoke('compare_runs', { oldDir, newDir });
}

/** Opens a folder in Explorer, or a file in its default app (a report in the browser). */
export async function openPath(path: string): Promise<void> {
  return invoke('open_folder', { path });
}

/**
 * The folder new runs go in when none was chosen: Spinneret in the home
 * folder. Not Documents, which OneDrive commonly takes over and uploads; the
 * home folder itself is left alone, so captures stay on this computer.
 */
export async function defaultRunsDir(): Promise<string> {
  return join(await homeDir(), 'Spinneret');
}

/** The folder a run of `url` started now would be saved in. */
export async function newRunDir(baseDir: string, url: string): Promise<string> {
  const host = new URL(url).hostname;
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return join(baseDir || (await defaultRunsDir()), `${host}-${timestamp}`);
}

/** The folder that holds `path`. */
export function parentDir(path: string): string {
  return path.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]+$/, '');
}

export function joinPath(dir: string, name: string): string {
  const separator = dir.includes('\\') ? '\\' : '/';
  return `${dir.replace(/[\\/]+$/, '')}${separator}${name}`;
}

import { invoke } from '@tauri-apps/api/core';
import type { CookieEntry, Settings } from '../context/AppContext';

/** Starts the browser, downloading it on a first run. Progress arrives as sidecar events. */
export async function prepareEngine(headless: boolean): Promise<string> {
  return invoke('prepare_engine', { headless });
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
    maxDepth,
    maxPages,
    concurrency,
    cookies,
    headless,
    loginUrl: loginUrl || null,
    loginUsername: loginUsername || null,
    loginPassword: loginPassword || null,
    requestDelayMs,
    maxRetries,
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
    chunkHeight: settings.chunkHeight,
    screenshotDelay: settings.screenshotDelay,
    viewports: settings.viewports,
    exportPdf: settings.exportPdf,
    headless: settings.headless,
    requestDelayMs: settings.requestDelayMs,
    maxRetries: settings.maxRetries,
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

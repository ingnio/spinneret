import { invoke } from '@tauri-apps/api/core';
import type { CookieEntry } from '../context/AppContext';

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

export async function startScreenshots(
  urls: string[],
  outputDir: string,
  cookies: CookieEntry[],
  chunkHeight: number | null,
  screenshotDelay: number,
  viewports: number[],
  exportPdf: boolean,
  headless: boolean,
  requestDelayMs: number,
  maxRetries: number,
): Promise<string> {
  return invoke('start_screenshots', { urls, outputDir, cookies, chunkHeight, screenshotDelay, viewports, exportPdf, headless, requestDelayMs, maxRetries });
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

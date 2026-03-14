import { invoke } from '@tauri-apps/api/core';
import type { CookieEntry } from '../context/AppContext';

export async function startCrawl(
  url: string,
  maxDepth: number | null,
  maxPages: number,
  concurrency: number,
  cookies: CookieEntry[],
): Promise<string> {
  return invoke('start_crawl', {
    url,
    maxDepth,
    maxPages,
    concurrency,
    cookies,
  });
}

export async function startScreenshots(
  urls: string[],
  outputDir: string,
  cookies: CookieEntry[],
): Promise<string> {
  return invoke('start_screenshots', { urls, outputDir, cookies });
}

export async function cancelCrawl(): Promise<void> {
  return invoke('cancel_crawl');
}

export async function selectOutputDir(): Promise<string | null> {
  return invoke('select_output_dir');
}

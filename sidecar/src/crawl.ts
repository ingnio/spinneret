import { canonicalizeUrl, isSameOrigin, shouldSkipUrl } from './url.js';
import { serializeResponse, type CrawlCommand } from './protocol.js';

export interface CrawlDeps {
  newPage: () => Promise<{
    goto: (url: string, opts?: { waitUntil?: string; timeout?: number }) => Promise<{ status: () => number } | null>;
    url: () => string;
    $$eval: (selector: string, fn: (els: Element[]) => string[]) => Promise<string[]>;
    close: () => Promise<void>;
  }>;
}

interface QueueEntry {
  url: string;
  depth: number;
  parentUrl: string;
}

export async function crawl(
  cmd: CrawlCommand,
  emit: (json: string) => void,
  deps: CrawlDeps,
  signal?: AbortSignal,
): Promise<void> {
  const seedUrl = canonicalizeUrl(cmd.url);
  const seen = new Set<string>([seedUrl]);
  const queue: QueueEntry[] = [{ url: seedUrl, depth: 0, parentUrl: '' }];
  let totalDiscovered = 0;
  let stoppedEarly = false;

  // Emit the seed as discovered
  emit(serializeResponse({
    id: cmd.id,
    type: 'page-discovered',
    url: seedUrl,
    depth: 0,
    parentUrl: '',
  }));
  totalDiscovered++;

  let queueIndex = 0;

  while (queueIndex < queue.length) {
    if (signal?.aborted) break;
    if (totalDiscovered >= cmd.maxPages) {
      stoppedEarly = true;
      break;
    }

    // Process a batch of concurrent pages
    const batchSize = Math.min(cmd.concurrency, queue.length - queueIndex);
    const batch = queue.slice(queueIndex, queueIndex + batchSize);
    queueIndex += batchSize;

    const results = await Promise.allSettled(
      batch.map(async (entry) => {
        if (signal?.aborted) return [];

        const page = await deps.newPage();
        try {
          const response = await page.goto(entry.url, {
            waitUntil: 'domcontentloaded',
            timeout: 15_000,
          });

          if (!response || response.status() >= 400) {
            emit(serializeResponse({
              id: cmd.id,
              type: 'page-unreachable',
              url: entry.url,
              reason: response ? `HTTP ${response.status()}` : 'No response',
            }));
            return [];
          }

          // Use the final URL after redirects as the canonical URL
          const finalUrl = canonicalizeUrl(page.url());
          if (finalUrl !== entry.url && seen.has(finalUrl)) {
            // Redirect landed on an already-seen page — skip link extraction
            return [];
          }
          if (finalUrl !== entry.url) {
            seen.add(finalUrl);
          }

          // Extract links
          const hrefs = await page.$$eval(
            'a[href]',
            (els: Element[]) => els.map((el) => (el as HTMLAnchorElement).href),
          );
          return hrefs;
        } catch (err) {
          emit(serializeResponse({
            id: cmd.id,
            type: 'page-unreachable',
            url: entry.url,
            reason: err instanceof Error ? err.message : String(err),
          }));
          return [];
        } finally {
          await page.close();
        }
      }),
    );

    // Process discovered links
    for (let i = 0; i < results.length; i++) {
      if (signal?.aborted) break;
      const result = results[i];
      if (result.status !== 'fulfilled') continue;

      const hrefs = result.value;
      const parentUrl = batch[i].url;
      const childDepth = batch[i].depth + 1;

      for (const href of hrefs) {
        if (signal?.aborted) break;
        if (totalDiscovered >= cmd.maxPages) {
          stoppedEarly = true;
          break;
        }

        if (shouldSkipUrl(href)) continue;

        let canonical: string;
        try {
          canonical = canonicalizeUrl(href);
        } catch {
          continue; // Invalid URL
        }

        if (!isSameOrigin(canonical, seedUrl)) continue;
        if (seen.has(canonical)) continue;
        if (cmd.maxDepth !== null && childDepth > cmd.maxDepth) continue;

        seen.add(canonical);
        totalDiscovered++;

        emit(serializeResponse({
          id: cmd.id,
          type: 'page-discovered',
          url: canonical,
          depth: childDepth,
          parentUrl,
        }));

        queue.push({ url: canonical, depth: childDepth, parentUrl });
      }
    }
  }

  emit(serializeResponse({
    id: cmd.id,
    type: 'crawl-complete',
    total: totalDiscovered,
    stoppedEarly,
  }));
}

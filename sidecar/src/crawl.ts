import { canonicalizeUrl, isInScope, shouldSkipUrl } from './url.js';
import { serializeResponse, type CrawlCommand } from './protocol.js';
import { gotoWithRetry } from './retry.js';
import { ALLOW_ALL, isAllowed, parseRobots, type RobotsRules } from './robots.js';
import { discoverSitemapUrls } from './sitemap.js';
import { createUrlFilter } from './patterns.js';

// Upper bound on a site's Crawl-delay so a hostile or mistaken value can't
// stall a crawl indefinitely.
const MAX_CRAWL_DELAY_MS = 30_000;

export interface CrawlDeps {
  newPage: () => Promise<{
    goto: (url: string, opts?: { waitUntil?: string; timeout?: number }) => Promise<{ status: () => number } | null>;
    url: () => string;
    $$eval: (selector: string, fn: (els: Element[]) => string[]) => Promise<string[]>;
    close: () => Promise<void>;
  }>;
  /**
   * Returns the robots.txt body for an origin, or null when the site has none
   * or it can't be fetched (in which case everything is allowed).
   */
  fetchRobots?: (origin: string) => Promise<string | null>;
  /** Returns a sitemap file's text, or null when it is missing or unreadable. */
  fetchSitemap?: (url: string) => Promise<string | null>;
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
  let robotsSkipped = 0;
  let patternSkipped = 0;

  const inScope = (url: string) => isInScope(url, seedUrl, cmd.includeSubdomains === true);

  // The start URL is always crawled; the patterns decide which of the pages
  // found from it are kept.
  const urlFilter = createUrlFilter(cmd.includePatterns, cmd.excludePatterns);

  const origin = new URL(seedUrl).origin;
  const useSitemap = Boolean(cmd.useSitemap && deps.fetchSitemap);

  // robots.txt is read for its rules and for the sitemaps it advertises
  let robotsFile: RobotsRules = ALLOW_ALL;
  if ((cmd.respectRobots || useSitemap) && deps.fetchRobots) {
    try {
      const text = await deps.fetchRobots(origin);
      if (text !== null) robotsFile = parseRobots(text);
    } catch {
      // Unreadable robots.txt — treat as absent
    }
  }

  const robots: RobotsRules = cmd.respectRobots ? robotsFile : ALLOW_ALL;
  if (cmd.respectRobots) {
    if (!isAllowed(robots, seedUrl)) {
      emit(serializeResponse({
        id: cmd.id,
        type: 'error',
        error: `robots.txt disallows crawling ${seedUrl}. Turn off "Respect robots.txt" in Settings (--ignore-robots on the command line) to crawl it anyway.`,
      }));
      return;
    }
  }

  // Emit the seed as discovered
  emit(serializeResponse({
    id: cmd.id,
    type: 'page-discovered',
    url: seedUrl,
    depth: 0,
    parentUrl: '',
  }));
  totalDiscovered++;

  // Each host publishes its own robots.txt, so with subdomains in scope the
  // rules are fetched once per origin, the first time a link points there.
  const robotsByOrigin = new Map<string, Promise<RobotsRules>>([[origin, Promise.resolve(robots)]]);
  const robotsFor = (url: string): Promise<RobotsRules> => {
    if (!cmd.respectRobots || !deps.fetchRobots) return Promise.resolve(ALLOW_ALL);
    const urlOrigin = new URL(url).origin;
    let rules = robotsByOrigin.get(urlOrigin);
    if (!rules) {
      rules = deps
        .fetchRobots(urlOrigin)
        .then((text) => (text === null ? ALLOW_ALL : parseRobots(text)))
        .catch(() => ALLOW_ALL);
      robotsByOrigin.set(urlOrigin, rules);
    }
    return rules;
  };

  // Honour the site's Crawl-delay when it asks for more than the user's setting
  const requestDelayMs = Math.max(
    0,
    cmd.requestDelayMs ?? 0,
    Math.min(robots.crawlDelayMs ?? 0, MAX_CRAWL_DELAY_MS),
  );
  const maxRetries = Math.max(0, cmd.maxRetries ?? 0);
  // When throttling is enabled, cap concurrency to reduce burst pressure on
  // rate-limited servers — otherwise the delay only spaces *batches* apart,
  // not individual requests within a batch.
  const effectiveConcurrency = requestDelayMs > 0
    ? Math.min(cmd.concurrency, 2)
    : cmd.concurrency;

  // Seed the queue with pages the site's sitemaps list, so pages that nothing
  // links to are still found. They sit one level below the start page.
  let sitemapPages = 0;
  if (useSitemap && (cmd.maxDepth === null || cmd.maxDepth >= 1)) {
    const listed = await discoverSitemapUrls({
      origin,
      robotsSitemaps: robotsFile.sitemaps,
      fetchSitemap: deps.fetchSitemap!,
      maxUrls: cmd.maxPages * 2,
      signal,
    });

    for (const href of listed) {
      if (signal?.aborted || totalDiscovered >= cmd.maxPages) break;
      if (shouldSkipUrl(href)) continue;

      let canonical: string;
      try {
        canonical = canonicalizeUrl(href);
      } catch {
        continue;
      }
      if (!inScope(canonical) || seen.has(canonical)) continue;

      seen.add(canonical);
      if (!urlFilter.allows(canonical)) {
        patternSkipped++;
        continue;
      }
      if (!isAllowed(await robotsFor(canonical), canonical)) {
        robotsSkipped++;
        continue;
      }

      totalDiscovered++;
      sitemapPages++;
      emit(serializeResponse({
        id: cmd.id,
        type: 'page-discovered',
        url: canonical,
        depth: 1,
        parentUrl: seedUrl,
      }));
      queue.push({ url: canonical, depth: 1, parentUrl: seedUrl });
    }
  }

  let queueIndex = 0;

  while (queueIndex < queue.length) {
    if (signal?.aborted) break;
    if (totalDiscovered >= cmd.maxPages) {
      stoppedEarly = true;
      break;
    }

    // Process a batch of concurrent pages
    const batchSize = Math.min(effectiveConcurrency, queue.length - queueIndex);
    const batch = queue.slice(queueIndex, queueIndex + batchSize);
    queueIndex += batchSize;

    const results = await Promise.allSettled(
      batch.map(async (entry) => {
        if (signal?.aborted) return [];

        const page = await deps.newPage();
        try {
          const result = await gotoWithRetry(
            page,
            entry.url,
            { waitUntil: 'domcontentloaded', timeout: 15_000 },
            { delayMs: requestDelayMs, maxRetries, signal },
          );

          if (!result.ok) {
            emit(serializeResponse({
              id: cmd.id,
              type: 'page-unreachable',
              url: entry.url,
              reason: result.error ?? 'Unknown error',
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

        if (!inScope(canonical)) continue;
        if (seen.has(canonical)) continue;
        if (cmd.maxDepth !== null && childDepth > cmd.maxDepth) continue;

        if (!urlFilter.allows(canonical)) {
          seen.add(canonical);
          patternSkipped++;
          continue;
        }

        if (!isAllowed(await robotsFor(canonical), canonical)) {
          seen.add(canonical);
          robotsSkipped++;
          continue;
        }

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
    robotsSkipped,
    sitemapPages,
    patternSkipped,
  }));
}

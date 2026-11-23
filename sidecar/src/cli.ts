// Command-line front end for the Spinneret engine. It builds the same crawl
// and screenshot commands the desktop app sends and runs them in-process.

import { join, resolve } from 'node:path';
import { handleCommand, setLogEnabled, shutdown } from './index.js';
import { HELP_TEXT, parseCliArgs, parseDiffArgs, UsageError, type CliOptions, type DiffCliOptions } from './cli-args.js';
import { diffRuns, DiffError } from './diff.js';
import type { Response } from './protocol.js';

interface PageResult {
  url: string;
  depth: number;
  parentUrl: string;
}

interface ScreenshotResult {
  url: string;
  viewport?: number;
  status: 'done' | 'failed';
  file?: string;
  error?: string;
}

function defaultOutDir(startUrl: string): string {
  const host = new URL(startUrl).hostname;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `spinneret-${host}-${stamp}`;
}

async function run(opts: CliOptions): Promise<number> {
  const progress = (line: string) => {
    if (!opts.quiet) process.stderr.write(line + '\n');
  };
  setLogEnabled(opts.verbose);

  // A first run downloads the browser; without this the command would sit silent
  let lastSetup = '';
  const reportSetup = (msg: { stage: string; label?: string; percent?: number; size?: string }) => {
    if (msg.stage !== 'downloading') return;
    const line =
      msg.percent === undefined
        ? `Downloading ${msg.label ?? 'the browser'} (first run only)`
        : `  ${msg.label ?? 'browser'}: ${msg.percent}% of ${msg.size}`;
    if (line !== lastSetup) progress(line);
    lastSetup = line;
  };

  // --- Crawl
  const pages: PageResult[] = [];
  const unreachable: { url: string; reason: string }[] = [];
  let crawlError: string | null = null;
  let summary = { stoppedEarly: false, robotsSkipped: 0, sitemapPages: 0, patternSkipped: 0 };

  progress(`Crawling ${opts.url}`);
  await handleCommand({ id: 'cli-crawl', type: 'crawl', ...opts.crawl }, (json) => {
    const msg = JSON.parse(json) as Response;
    switch (msg.type) {
      case 'page-discovered':
        pages.push({ url: msg.url, depth: msg.depth, parentUrl: msg.parentUrl });
        progress(`  found ${msg.url}`);
        break;
      case 'page-unreachable':
        unreachable.push({ url: msg.url, reason: msg.reason });
        progress(`  unreachable ${msg.url} (${msg.reason})`);
        break;
      case 'setup-progress':
        reportSetup(msg);
        break;
      case 'crawl-complete':
        summary = {
          stoppedEarly: msg.stoppedEarly,
          robotsSkipped: msg.robotsSkipped ?? 0,
          sitemapPages: msg.sitemapPages ?? 0,
          patternSkipped: msg.patternSkipped ?? 0,
        };
        break;
      case 'error':
        crawlError = msg.error;
        break;
    }
  });

  if (crawlError) {
    process.stderr.write(`Error: ${crawlError}\n`);
    return 1;
  }

  const unreachableUrls = new Set(unreachable.map((u) => u.url));
  const reachable = pages.filter((p) => !unreachableUrls.has(p.url));

  const notes: string[] = [];
  if (summary.sitemapPages > 0) notes.push(`${summary.sitemapPages} from the sitemap`);
  if (summary.robotsSkipped > 0) notes.push(`${summary.robotsSkipped} skipped by robots.txt`);
  if (summary.patternSkipped > 0) notes.push(`${summary.patternSkipped} left out by filters`);
  if (unreachable.length > 0) notes.push(`${unreachable.length} unreachable`);
  if (summary.stoppedEarly) notes.push('stopped at the page limit');
  progress(`${reachable.length} page${reachable.length === 1 ? '' : 's'} found${notes.length ? ` (${notes.join(', ')})` : ''}`);

  // --- Screenshots
  const screenshots: ScreenshotResult[] = [];
  let outputDir: string | null = null;
  let pdf: { status: string; file?: string; error?: string } | null = null;
  let report: string | null = null;
  let videos = 0;
  let videoFailures = 0;
  let screenshotError: string | null = null;

  if (!opts.mapOnly && reachable.length > 0) {
    outputDir = resolve(opts.outDir ?? defaultOutDir(opts.url));
    const total = reachable.length * (opts.screenshot.viewports?.length ?? 1);
    progress(`Capturing ${total} screenshot${total === 1 ? '' : 's'} into ${outputDir}`);

    await handleCommand(
      { id: 'cli-shots', type: 'screenshot', urls: reachable.map((p) => p.url), outputDir, ...opts.screenshot },
      (json) => {
        const msg = JSON.parse(json) as Response;
        switch (msg.type) {
          case 'screenshot-progress':
            screenshots.push({
              url: msg.url,
              viewport: msg.viewport,
              status: msg.status,
              file: msg.file,
              error: msg.error,
            });
            progress(
              msg.status === 'done'
                ? `  [${screenshots.length}/${total}] ${msg.url} -> ${msg.file}`
                : `  [${screenshots.length}/${total}] FAILED ${msg.url} (${msg.error})`,
            );
            break;
          case 'screenshot-pdf':
            if (msg.status !== 'generating') pdf = { status: msg.status, file: msg.file, error: msg.error };
            break;
          case 'setup-progress':
            reportSetup(msg);
            break;
          case 'screenshot-video':
            progress(
              msg.status === 'done'
                ? `        video ${msg.url} -> ${msg.file}`
                : `        video FAILED ${msg.url} (${msg.error})`,
            );
            if (msg.status === 'done') videos++;
            else videoFailures++;
            break;
          case 'screenshot-report':
            report = msg.file;
            break;
          case 'error':
            screenshotError = msg.error;
            break;
        }
      },
    );
  }

  const failed = screenshots.filter((s) => s.status === 'failed');
  if (report && outputDir) progress(`Report: ${join(outputDir, report)}`);

  // --- Results on stdout
  if (opts.json) {
    process.stdout.write(
      JSON.stringify(
        {
          startUrl: opts.url,
          pages: reachable,
          unreachable,
          ...summary,
          ...(outputDir ? { outputDir, screenshots, ...(pdf ? { pdf } : {}), ...(report ? { report } : {}), ...(opts.screenshot.scrollVideo ? { videos, videoFailures } : {}) } : {}),
        },
        null,
        2,
      ) + '\n',
    );
  } else if (opts.mapOnly) {
    for (const page of reachable) process.stdout.write(page.url + '\n');
  } else if (outputDir) {
    process.stdout.write(outputDir + '\n');
  }

  if (screenshotError) {
    process.stderr.write(`Error: ${screenshotError}\n`);
    return 1;
  }
  if (failed.length > 0) {
    progress(`${failed.length} screenshot${failed.length === 1 ? '' : 's'} failed`);
    return 1;
  }
  if (videoFailures > 0) {
    progress(`${videoFailures} scroll video${videoFailures === 1 ? '' : 's'} failed`);
    return 1;
  }
  if (pdf && (pdf as { status: string }).status === 'failed') {
    process.stderr.write(`Error: PDF export failed: ${(pdf as { error?: string }).error ?? 'unknown error'}\n`);
    return 1;
  }
  return 0;
}

async function runDiff(opts: DiffCliOptions): Promise<number> {
  const progress = (line: string) => {
    if (!opts.quiet) process.stderr.write(line + '\n');
  };

  let result;
  try {
    result = await diffRuns({
      oldDir: opts.oldDir,
      newDir: opts.newDir,
      reportDir: opts.outDir ?? undefined,
      threshold: opts.threshold,
      onProgress: (done, total, page) => {
        const detail = page.status === 'changed' ? ` (${(page.ratio * 100).toFixed(2)}%)` : '';
        progress(`  [${done}/${total}] ${page.status}${detail} ${page.url} @${page.viewport}px`);
      },
    });
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return err instanceof DiffError ? 3 : 1;
  }

  const { counts } = result;
  progress(
    `${counts.changed} changed, ${counts.added} added, ${counts.removed} removed, ${counts.unchanged} unchanged`,
  );
  process.stdout.write((opts.json ? JSON.stringify(result, null, 2) : result.reportFile) + '\n');
  return counts.changed + counts.added + counts.removed > 0 ? 1 : 0;
}

export async function main(argv: string[]): Promise<number> {
  if (argv[0] === 'diff') {
    let diffOpts: DiffCliOptions;
    try {
      diffOpts = parseDiffArgs(argv.slice(1));
    } catch (err) {
      if (err instanceof UsageError) {
        process.stderr.write(`${err.message}\n\nRun with --help for usage.\n`);
        return 2;
      }
      throw err;
    }
    if (diffOpts.help) {
      process.stdout.write(HELP_TEXT);
      return 0;
    }
    return runDiff(diffOpts);
  }

  let opts: CliOptions;
  try {
    opts = parseCliArgs(argv, process.env);
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(`${err.message}\n\nRun with --help for usage.\n`);
      return 2;
    }
    throw err;
  }

  if (opts.help) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  process.once('SIGINT', () => {
    process.stderr.write('\nInterrupted\n');
    void shutdown().finally(() => process.exit(130));
  });

  try {
    return await run(opts);
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  } finally {
    await shutdown();
  }
}

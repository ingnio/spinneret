// The browser Spinneret drives is not shipped inside the installer. It is
// downloaded the first time it is needed, using Playwright's own installer so
// the build always matches the Playwright version in use.

import { spawn } from 'node:child_process';
// Aliased: the packaged bundle's banner already declares `createRequire`
import { createRequire as moduleRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** What the app shows while the engine gets ready. */
export interface SetupProgress {
  stage: 'starting' | 'downloading';
  /** What is being downloaded, e.g. "Chrome Headless Shell". */
  label?: string;
  /** 0 to 100, when known. */
  percent?: number;
  /** Total download size as Playwright reports it, e.g. "123.8 MiB". */
  size?: string;
}

/** Headless crawling needs only the small shell; watching it needs the full browser. */
export type BrowserKind = 'chromium-headless-shell' | 'chromium';

/** True when a launch failed because the browser has not been downloaded yet. */
export function isMissingBrowser(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /Executable doesn't exist|please run.*playwright install/i.test(message);
}

/**
 * Reads the installer's output a line at a time and turns it into progress.
 * The installer downloads several things in turn (the browser, then small
 * support files); each "Downloading X" line starts a new one.
 */
export function createInstallParser(onProgress: (progress: SetupProgress) => void) {
  let label: string | undefined;
  return (line: string): void => {
    // Strip terminal colour codes
    const text = line.replace(/\u001b\[[0-9;]*m/g, '');
    const started = /^Downloading (.+?) \(playwright /.exec(text);
    if (started) {
      // Drop the version number: "Chrome Headless Shell 159.0.8154.6" -> "Chrome Headless Shell"
      label = started[1].replace(/\s+\d[\d.]*$/, '');
      onProgress({ stage: 'downloading', label });
      return;
    }
    const progress = /(\d+)% of (([\d.]+) ([KMG])iB)/.exec(text);
    if (progress) {
      // Support files are a megabyte or two and done in a blink: a percentage
      // for them would only be noise after the browser's own.
      const megabytes = Number(progress[3]) * (progress[4] === 'G' ? 1024 : progress[4] === 'K' ? 1 / 1024 : 1);
      if (megabytes < 10) return;
      onProgress({ stage: 'downloading', label, percent: Number(progress[1]), size: progress[2] });
    }
  };
}

/**
 * Downloads a browser into PLAYWRIGHT_BROWSERS_PATH (or Playwright's default
 * location when that is unset, as in development).
 */
export function installBrowser(
  kind: BrowserKind,
  onProgress: (progress: SetupProgress) => void,
  options: { withDeps?: boolean } = {},
): Promise<void> {
  const resolver = moduleRequire(import.meta.url);
  const cli = join(dirname(resolver.resolve('playwright-core/package.json')), 'cli.js');
  const parse = createInstallParser(onProgress);

  return new Promise((resolve, reject) => {
    // Playwright stays quiet about what it is downloading when npm's log level
    // is "silent" (as under `npm run -s`); the name of the download is wanted.
    const env = { ...process.env };
    delete env.npm_config_loglevel;
    // --with-deps also installs the system libraries the browser links against
    const args = [cli, 'install', ...(options.withDeps ? ['--with-deps'] : []), kind];
    const child = spawn(process.execPath, args, { env, windowsHide: true });
    let pending = '';
    let lastLine = '';
    const feed = (chunk: Buffer) => {
      pending += chunk.toString('utf8');
      const lines = pending.split(/\r?\n|\r/);
      pending = lines.pop() ?? '';
      for (const line of lines) {
        // Keep the most recent line that names a failure, not the stack
        // trace lines that follow it
        const trimmed = line.trim();
        if (/error|failed|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i.test(trimmed) && !trimmed.startsWith('at ')) {
          lastLine = trimmed;
        }
        parse(line);
      }
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', (err) => reject(new Error(`Could not start the browser download: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else {
        const detail = lastLine.replace(/\u001b\[[0-9;]*m/g, '').replace(/^Error:\s*/, '').slice(0, 300);
        reject(
          new Error(
            `The browser download failed${detail ? `: ${detail}` : ''}. Check your internet connection and try again.`,
          ),
        );
      }
    });
  });
}

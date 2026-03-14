import { posix } from 'node:path';
import { serializeResponse, type ScreenshotCommand } from './protocol.js';
import { urlToFilenameDeduped } from './filename.js';

export interface ScreenshotDeps {
  newPage: () => Promise<{
    setViewportSize: (size: { width: number; height: number }) => Promise<void>;
    goto: (url: string, opts?: { waitUntil?: string; timeout?: number }) => Promise<any>;
    screenshot: (opts: { path: string; fullPage: boolean }) => Promise<Buffer>;
    close: () => Promise<void>;
  }>;
  writeFile: (path: string, data: Buffer) => Promise<void>;
  ensureDir: (path: string) => Promise<void>;
  existingFiles: Set<string>;
}

const VIEWPORT = { width: 1280, height: 800 };
const PAGE_TIMEOUT = 30_000;

export async function takeScreenshots(
  cmd: ScreenshotCommand,
  emit: (json: string) => void,
  deps: ScreenshotDeps,
): Promise<void> {
  // Ensure output directory exists
  await deps.ensureDir(cmd.outputDir);

  // Track used filenames (include any pre-existing files in output dir)
  const usedNames = new Set<string>(deps.existingFiles);

  for (const url of cmd.urls) {
    const page = await deps.newPage();
    try {
      await page.setViewportSize(VIEWPORT);

      await page.goto(url, {
        waitUntil: 'networkidle',
        timeout: PAGE_TIMEOUT,
      });

      const filename = urlToFilenameDeduped(url, usedNames);
      const outputPath = posix.join(cmd.outputDir, filename);

      const buffer = await page.screenshot({ path: outputPath, fullPage: true });
      await deps.writeFile(outputPath, buffer);

      emit(serializeResponse({
        id: cmd.id,
        type: 'screenshot-progress',
        url,
        status: 'done',
        file: filename,
      }));
    } catch (err) {
      emit(serializeResponse({
        id: cmd.id,
        type: 'screenshot-progress',
        url,
        status: 'failed',
        error: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      await page.close();
    }
  }

  emit(serializeResponse({ id: cmd.id, type: 'screenshot-complete' }));
}

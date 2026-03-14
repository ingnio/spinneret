import { posix } from 'node:path';
import sharp from 'sharp';
import { serializeResponse, type ScreenshotCommand } from './protocol.js';
import { urlToFilenameDeduped } from './filename.js';

export interface ScreenshotDeps {
  newPage: () => Promise<{
    setViewportSize: (size: { width: number; height: number }) => Promise<void>;
    goto: (url: string, opts?: { waitUntil?: string; timeout?: number }) => Promise<any>;
    screenshot: (opts: { path?: string; fullPage: boolean }) => Promise<Buffer>;
    close: () => Promise<void>;
  }>;
  writeFile: (path: string, data: Buffer) => Promise<void>;
  ensureDir: (path: string) => Promise<void>;
  existingFiles: Set<string>;
  getImageSize?: (buffer: Buffer) => Promise<{ width: number; height: number }>;
  cropImage?: (buffer: Buffer, region: { left: number; top: number; width: number; height: number }) => Promise<Buffer>;
}

const VIEWPORT = { width: 1280, height: 800 };
const PAGE_TIMEOUT = 30_000;

async function defaultGetImageSize(buffer: Buffer): Promise<{ width: number; height: number }> {
  const meta = await sharp(buffer).metadata();
  return { width: meta.width ?? 0, height: meta.height ?? 0 };
}

async function defaultCropImage(
  buffer: Buffer,
  region: { left: number; top: number; width: number; height: number },
): Promise<Buffer> {
  return sharp(buffer).extract(region).png().toBuffer();
}

export async function takeScreenshots(
  cmd: ScreenshotCommand,
  emit: (json: string) => void,
  deps: ScreenshotDeps,
  signal?: AbortSignal,
): Promise<void> {
  // Ensure output directory exists
  await deps.ensureDir(cmd.outputDir);

  // Track used filenames (include any pre-existing files in output dir)
  const usedNames = new Set<string>(deps.existingFiles);
  const chunkHeight = cmd.chunkHeight && cmd.chunkHeight > 0 ? cmd.chunkHeight : null;

  for (const url of cmd.urls) {
    if (signal?.aborted) break;
    const page = await deps.newPage();
    try {
      await page.setViewportSize(VIEWPORT);

      await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: PAGE_TIMEOUT,
      });

      // Wait for content to render (configurable delay in seconds)
      const delayMs = ((cmd.screenshotDelay ?? 0) * 1000) || 0;
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }

      // Take one full-page screenshot
      const fullBuffer = await page.screenshot({ fullPage: true });
      const crop = deps.cropImage ?? defaultCropImage;
      const getSize = deps.getImageSize ?? defaultGetImageSize;

      if (chunkHeight) {
        const { width: imgWidth, height: imgHeight } = await getSize(fullBuffer);
        const chunks = Math.ceil(imgHeight / chunkHeight);

        if (chunks <= 1) {
          const filename = urlToFilenameDeduped(url, usedNames);
          const outputPath = posix.join(cmd.outputDir, filename);
          await deps.writeFile(outputPath, fullBuffer);

          emit(serializeResponse({
            id: cmd.id,
            type: 'screenshot-progress',
            url,
            status: 'done',
            file: filename,
          }));
        } else {
          const baseFilename = urlToFilenameDeduped(url, usedNames);
          const baseName = baseFilename.replace(/\.png$/, '');
          const files: string[] = [];
          for (let i = 0; i < chunks; i++) {
            const top = i * chunkHeight;
            const height = Math.min(chunkHeight, imgHeight - top);
            const chunkFilename = `${baseName}-chunk-${i + 1}.png`;
            usedNames.add(chunkFilename);
            const outputPath = posix.join(cmd.outputDir, chunkFilename);
            const chunkBuffer = await crop(fullBuffer, { left: 0, top, width: imgWidth, height });
            await deps.writeFile(outputPath, chunkBuffer);
            files.push(chunkFilename);
          }

          emit(serializeResponse({
            id: cmd.id,
            type: 'screenshot-progress',
            url,
            status: 'done',
            file: files.join(', '),
          }));
        }
      } else {
        const filename = urlToFilenameDeduped(url, usedNames);
        const outputPath = posix.join(cmd.outputDir, filename);
        await deps.writeFile(outputPath, fullBuffer);

        emit(serializeResponse({
          id: cmd.id,
          type: 'screenshot-progress',
          url,
          status: 'done',
          file: filename,
        }));
      }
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

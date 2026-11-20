import { posix } from 'node:path';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { serializeResponse, type ScreenshotCommand } from './protocol.js';
import { urlToFilenameDeduped } from './filename.js';
import { gotoWithRetry, type GotoLikePage } from './retry.js';
import { hideElementsInPage, resolveHideSelectors } from './hide.js';
import { DEFAULT_SCROLL_OPTIONS, scrollThroughPage } from './scroll.js';
import { MANIFEST_FILENAME, mergeManifest, parseManifest, type ManifestEntry } from './manifest.js';

export interface ScreenshotDeps {
  newPage: () => Promise<{
    setViewportSize: (size: { width: number; height: number }) => Promise<void>;
    goto: (url: string, opts?: { waitUntil?: string; timeout?: number }) => Promise<any>;
    screenshot: (opts: { path?: string; fullPage: boolean; animations?: 'disabled' | 'allow' }) => Promise<Buffer>;
    evaluate?: <Arg, Result>(fn: (arg: Arg) => Result, arg: Arg) => Promise<Result>;
    close: () => Promise<void>;
  }>;
  writeFile: (path: string, data: Buffer) => Promise<void>;
  ensureDir: (path: string) => Promise<void>;
  existingFiles: Set<string>;
  getImageSize?: (buffer: Buffer) => Promise<{ width: number; height: number }>;
  cropImage?: (buffer: Buffer, region: { left: number; top: number; width: number; height: number }) => Promise<Buffer>;
  readFile?: (path: string) => Promise<Buffer>;
  /**
   * Reads and writes the run's manifest.json. When absent no manifest is kept.
   * `read` returns null if the file does not exist yet.
   */
  manifest?: {
    read: (path: string) => Promise<string | null>;
    write: (path: string, text: string) => Promise<void>;
  };
}

const DEFAULT_VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 800;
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
  const viewports = cmd.viewports && cmd.viewports.length > 0
    ? cmd.viewports
    : [DEFAULT_VIEWPORT_WIDTH];
  const multiViewport = viewports.length > 1;
  const chunkHeight = cmd.chunkHeight && cmd.chunkHeight > 0 ? cmd.chunkHeight : null;
  const requestDelayMs = Math.max(0, cmd.requestDelayMs ?? 0);
  const maxRetries = Math.max(0, cmd.maxRetries ?? 0);
  const allSavedFiles: string[] = [];
  // When the run spans several hosts (subdomains), put the host in each filename
  const hosts = new Set<string>();
  for (const url of cmd.urls) {
    try {
      hosts.add(new URL(url).host);
    } catch {
      // Unparseable URLs fail later, at navigation
    }
  }
  const multiHost = hosts.size > 1;

  // Which files each page produced, for manifest.json
  const manifestEntries: ManifestEntry[] = [];
  const recordFiles = (url: string, viewport: number, dir: string, filenames: string[]) => {
    const prefix = dir === cmd.outputDir ? '' : `${posix.basename(dir)}/`;
    manifestEntries.push({ url, viewport, files: filenames.map((name) => prefix + name) });
  };
  const hideSelectors = resolveHideSelectors(cmd.hideCookieBanners, cmd.hideSelectors);

  // Outer loop: viewports — minimizes viewport switching
  for (const vpWidth of viewports) {
    if (signal?.aborted) break;

    // When multiple viewports, use subdirectories per width
    const vpOutputDir = multiViewport
      ? posix.join(cmd.outputDir, String(vpWidth))
      : cmd.outputDir;

    await deps.ensureDir(vpOutputDir);
    const usedNames = new Set<string>(deps.existingFiles);

    for (const url of cmd.urls) {
      if (signal?.aborted) break;
      const page = await deps.newPage();
      try {
        await page.setViewportSize({ width: vpWidth, height: VIEWPORT_HEIGHT });

        const gotoResult = await gotoWithRetry(
          page as unknown as GotoLikePage,
          url,
          { waitUntil: 'domcontentloaded', timeout: PAGE_TIMEOUT },
          { delayMs: requestDelayMs, maxRetries, signal },
        );
        if (!gotoResult.ok) {
          throw new Error(gotoResult.error ?? 'Navigation failed');
        }

        const delayMs = ((cmd.screenshotDelay ?? 0) * 1000) || 0;
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }

        // Scroll once the page has had its delay to start up, so its lazy
        // loaders and scroll observers are listening. Like hiding below, a
        // failure here must not cost the screenshot.
        if (cmd.scrollBeforeCapture && page.evaluate) {
          try {
            await page.evaluate(scrollThroughPage, DEFAULT_SCROLL_OPTIONS);
          } catch {
            // Page navigated or blocked evaluation — capture it as it is
          }
        }

        // Hide after the delay so banners that appear late are caught too.
        // A failure here must not cost the screenshot.
        if (hideSelectors.length > 0 && page.evaluate) {
          try {
            await page.evaluate(hideElementsInPage, hideSelectors);
          } catch {
            // Page navigated or blocked evaluation — capture it as it is
          }
        }

        // Animations are frozen at their end state so two runs of an unchanged
        // page produce the same image.
        const fullBuffer = await page.screenshot({ fullPage: true, animations: 'disabled' });
        const crop = deps.cropImage ?? defaultCropImage;
        const getSize = deps.getImageSize ?? defaultGetImageSize;

        const progressBase: { id: string; type: 'screenshot-progress'; url: string; viewport?: number } = {
          id: cmd.id,
          type: 'screenshot-progress',
          url,
        };
        if (multiViewport) progressBase.viewport = vpWidth;

        if (chunkHeight) {
          const { width: imgWidth, height: imgHeight } = await getSize(fullBuffer);
          const chunks = Math.ceil(imgHeight / chunkHeight);

          if (chunks <= 1) {
            const filename = urlToFilenameDeduped(url, usedNames, multiHost);
            const outputPath = posix.join(vpOutputDir, filename);
            await deps.writeFile(outputPath, fullBuffer);
            allSavedFiles.push(outputPath);

            recordFiles(url, vpWidth, vpOutputDir, [filename]);
            emit(serializeResponse({ ...progressBase, status: 'done', file: filename }));
          } else {
            const baseFilename = urlToFilenameDeduped(url, usedNames, multiHost);
            const baseName = baseFilename.replace(/\.png$/, '');
            const files: string[] = [];
            for (let i = 0; i < chunks; i++) {
              const top = i * chunkHeight;
              const height = Math.min(chunkHeight, imgHeight - top);
              const chunkFilename = `${baseName}-chunk-${i + 1}.png`;
              usedNames.add(chunkFilename);
              const outputPath = posix.join(vpOutputDir, chunkFilename);
              const chunkBuffer = await crop(fullBuffer, { left: 0, top, width: imgWidth, height });
              await deps.writeFile(outputPath, chunkBuffer);
              allSavedFiles.push(outputPath);
              files.push(chunkFilename);
            }

            recordFiles(url, vpWidth, vpOutputDir, files);
            emit(serializeResponse({ ...progressBase, status: 'done', file: files.join(', ') }));
          }
        } else {
          const filename = urlToFilenameDeduped(url, usedNames, multiHost);
          const outputPath = posix.join(vpOutputDir, filename);
          await deps.writeFile(outputPath, fullBuffer);
          allSavedFiles.push(outputPath);

          recordFiles(url, vpWidth, vpOutputDir, [filename]);
          emit(serializeResponse({ ...progressBase, status: 'done', file: filename }));
        }
      } catch (err) {
        const progressBase: { id: string; type: 'screenshot-progress'; url: string; viewport?: number } = {
          id: cmd.id,
          type: 'screenshot-progress',
          url,
        };
        if (multiViewport) progressBase.viewport = vpWidth;
        emit(serializeResponse({
          ...progressBase,
          status: 'failed',
          error: err instanceof Error ? err.message : String(err),
        }));
      } finally {
        await page.close();
      }
    }
  }

  // Record what was captured so runs can be compared later. Entries already
  // in the folder are kept, so retrying failed pages adds to the manifest.
  if (deps.manifest && manifestEntries.length > 0) {
    try {
      const manifestPath = posix.join(cmd.outputDir, MANIFEST_FILENAME);
      const existingText = await deps.manifest.read(manifestPath);
      const existing = existingText === null ? null : parseManifest(existingText);
      const manifest = mergeManifest(existing, manifestEntries, new Date().toISOString());
      await deps.manifest.write(manifestPath, JSON.stringify(manifest, null, 2));
    } catch {
      // The screenshots themselves are saved; a missing manifest only
      // prevents this run from being compared.
    }
  }

  // PDF export
  if (cmd.exportPdf && allSavedFiles.length > 0) {
    emit(serializeResponse({ id: cmd.id, type: 'screenshot-pdf', status: 'generating' }));
    try {
      const read = deps.readFile ?? ((p: string) => readFile(p));
      const pdfDoc = await PDFDocument.create();

      for (const filePath of allSavedFiles) {
        const imgBytes = await read(filePath);
        const img = await pdfDoc.embedPng(imgBytes);
        const page = pdfDoc.addPage([img.width, img.height]);
        page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
      }

      const pdfBytes = await pdfDoc.save();
      const pdfFilename = 'screenshots.pdf';
      const pdfPath = posix.join(cmd.outputDir, pdfFilename);
      await deps.writeFile(pdfPath, Buffer.from(pdfBytes));

      emit(serializeResponse({ id: cmd.id, type: 'screenshot-pdf', status: 'done', file: pdfFilename }));
    } catch (err) {
      emit(serializeResponse({
        id: cmd.id,
        type: 'screenshot-pdf',
        status: 'failed',
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }

  emit(serializeResponse({ id: cmd.id, type: 'screenshot-complete' }));
}

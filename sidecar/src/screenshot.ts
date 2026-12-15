import { posix } from 'node:path';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { serializeResponse, type ScreenshotCommand } from './protocol.js';
import { urlToFilename, urlToFilenameDeduped } from './filename.js';
import { gotoWithRetry, type GotoLikePage } from './retry.js';
import { hideElementsInPage, hideOverlaysInPage, resolveHideSelectors } from './hide.js';
import { DEFAULT_GLIDE_OPTIONS, DEFAULT_SCROLL_OPTIONS, GLIDE_SPEEDS, glideDownPage, scrollThroughPage } from './scroll.js';
import { MANIFEST_FILENAME, mergeManifest, parseManifest, type CaptureSettings, type Manifest, type ManifestEntry, type ManifestFailure } from './manifest.js';
import { collectDomFacts, watchPage, type DomFacts, type PageFacts } from './facts.js';
import { cleanStructure, collectStructure, type PageStructure } from './structure.js';
import { cleanComponents, collectComponents, type PageComponent } from './components.js';
import { buildTokens, collectTokenSignals, type DesignTokens } from './tokens.js';
import { cleanTechSignals, collectTechSignals, detectTech, watchTech, type TechFinding } from './tech.js';
import { buildFonts, cleanFontSignals, collectFontSignals, watchFonts, type PageFont } from './fonts.js';
import { watchServices, type ThirdParty } from './services.js';
import { passGates, type GateResult } from './gates.js';
import { CLICK_SETTLE_MS, clickInPage, resolveClicks } from './click.js';
import { DEFAULT_STITCH_OPTIONS, captureScreens, measureEmpty, stitchImages, type MeasureEmpty, type StitchImages } from './stitch.js';

export interface ScreenshotDeps {
  newPage: () => Promise<{
    setViewportSize: (size: { width: number; height: number }) => Promise<void>;
    goto: (url: string, opts?: { waitUntil?: string; timeout?: number }) => Promise<any>;
    screenshot: (opts: { path?: string; fullPage: boolean; animations?: 'disabled' | 'allow' }) => Promise<Buffer>;
    evaluate?: <Arg, Result>(fn: (arg: Arg) => Result, arg: Arg) => Promise<Result>;
    /** Current address, used to notice redirects. */
    url?: () => string;
    /** Subscribes to console and network events, for the page facts. */
    on?: (event: string, handler: (arg: any) => void) => unknown;
    /** Records the page to a video file between start and stop. */
    screencast?: {
      start: (opts: { path: string; size: { width: number; height: number } }) => Promise<unknown>;
      stop: () => Promise<void>;
    };
    close: () => Promise<void>;
  }>;
  writeFile: (path: string, data: Buffer) => Promise<void>;
  ensureDir: (path: string) => Promise<void>;
  existingFiles: Set<string>;
  getImageSize?: (buffer: Buffer) => Promise<{ width: number; height: number }>;
  cropImage?: (buffer: Buffer, region: { left: number; top: number; width: number; height: number }) => Promise<Buffer>;
  /** Joins screen-by-screen shots into one image. Defaults to sharp. */
  stitchImages?: StitchImages;
  /** How much of a full-page shot is one bare stretch. Defaults to sharp. */
  measureEmpty?: MeasureEmpty;
  readFile?: (path: string) => Promise<Buffer>;
  /**
   * Reads and writes the run's manifest.json. When absent no manifest is kept.
   * `read` returns null if the file does not exist yet.
   */
  manifest?: {
    read: (path: string) => Promise<string | null>;
    write: (path: string, text: string) => Promise<void>;
  };
  /**
   * Writes the run's HTML report and returns its filename, relative to the
   * run folder. When absent no report is written.
   */
  writeReport?: (outputDir: string, manifest: Manifest, opts: { pdfFile: string | null }) => Promise<string>;
}

/** Reads a PNG's pixel size from its header, without decoding the image. */
function pngSize(buffer: Buffer): { width: number; height: number } | null {
  const isPng = buffer.length >= 24 && buffer.readUInt32BE(0) === 0x89504e47 && buffer.toString('latin1', 12, 16) === 'IHDR';
  return isPng ? { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) } : null;
}

const DEFAULT_VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 800;
const PAGE_TIMEOUT = 30_000;
// How long the page goes on hiding what opens over it, once the last look is done
const OVERLAY_WATCH_MS = 120_000;
/** A full-page shot is tried again screen by screen when one bare stretch is this share of it … */
const BARE_SHARE = 0.3;
/** … and at least this many screens long. */
const BARE_SCREENS = 2;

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
  const manifestFailures: ManifestFailure[] = [];
  const folderPrefix = (dir: string) => (dir === cmd.outputDir ? '' : `${posix.basename(dir)}/`);
  const recordFiles = (url: string, viewport: number, dir: string, filenames: string[]) => {
    manifestEntries.push({ url, viewport, files: filenames.map((name) => folderPrefix(dir) + name) });
  };
  const hideSelectors = resolveHideSelectors(cmd.hideCookieBanners, cmd.hideSelectors);
  const clicks = resolveClicks(cmd.clicks);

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
      emit(serializeResponse({ id: cmd.id, type: 'screenshot-started', url, ...(multiViewport ? { viewport: vpWidth } : {}) }));
      const page = await deps.newPage();
      try {
        await page.setViewportSize({ width: vpWidth, height: VIEWPORT_HEIGHT });

        // Listen for errors and failed sub-resources from the first request
        const readEvents = watchPage(page, url);
        // And for what the page is built with: its headers and stylesheets
        const readTech = watchTech(page);
        // Its font files, and every other party it calls
        const readFonts = watchFonts(page);
        const readServices = watchServices(page);
        const requestedAt = Date.now();
        const gotoResult = await gotoWithRetry(
          page as unknown as GotoLikePage,
          url,
          { waitUntil: 'domcontentloaded', timeout: PAGE_TIMEOUT },
          { delayMs: requestDelayMs, maxRetries, signal },
        );
        if (!gotoResult.ok) {
          throw new Error(gotoResult.error ?? 'Navigation failed');
        }
        const loadMs = Math.max(0, Date.now() - requestedAt - requestDelayMs);

        const delayMs = ((cmd.screenshotDelay ?? 0) * 1000) || 0;
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }

        // A loading screen is waited out and an opening screen's way in is
        // pressed, so the page behind is what gets captured.
        let gates: GateResult | null = null;
        if (cmd.passGates) {
          try {
            gates = await passGates(page);
          } catch {
            // Capture it as it is
          }
        }

        // What was asked to be pressed, in the order given, each with a moment
        // for the page to answer. One that is not there is passed over.
        if (clicks.length > 0 && page.evaluate) {
          for (const wanted of clicks) {
            try {
              const pressed = await page.evaluate(clickInPage, wanted);
              if (pressed !== null) await new Promise((r) => setTimeout(r, CLICK_SETTLE_MS));
            } catch {
              // Pressing it may have loaded another page; give that a moment too
              await new Promise((r) => setTimeout(r, CLICK_SETTLE_MS));
            }
          }
        }

        // A popup that opened over the page can stop it from scrolling, so
        // those go first. A failure here must not cost the screenshot.
        if (cmd.hideCookieBanners && page.evaluate) {
          try {
            await page.evaluate(hideOverlaysInPage, undefined);
          } catch {
            // Page navigated or blocked evaluation — capture it as it is
          }
        }

        // Scroll once the page has had its delay to start up, so its lazy
        // loaders and scroll observers are listening. Like hiding below, a
        // failure here must not cost the screenshot.
        let scrollsInside = false;
        if (cmd.scrollBeforeCapture && page.evaluate) {
          try {
            const scrolled = await page.evaluate(scrollThroughPage, DEFAULT_SCROLL_OPTIONS);
            // The document is one screen tall and the page moves inside an element
            scrollsInside = Boolean(scrolled?.inner);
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
        // And again what is laid over the page, for what opened while it was
        // scrolled; and a watch is left for what opens before the screenshot is done
        if (cmd.hideCookieBanners && page.evaluate) {
          try {
            await page.evaluate(hideOverlaysInPage, { forMs: OVERLAY_WATCH_MS, selectors: hideSelectors });
          } catch {
            // As above
          }
        }

        // Facts about the page, read as it stands for the screenshot
        let domFacts: Partial<DomFacts> = {};
        if (page.evaluate) {
          try {
            domFacts = (await page.evaluate(collectDomFacts, undefined)) ?? {};
          } catch {
            // The screenshot matters more than its metadata
          }
        }

        // Where its sections are and how it is styled, for the same moment
        let structure: Partial<PageStructure> = {};
        if (page.evaluate) {
          try {
            structure = cleanStructure(await page.evaluate(collectStructure, undefined));
          } catch {
            // As above
          }
        }

        // The parts its sections are built from: buttons, forms, cards and the like
        let components: PageComponent[] = [];
        if (page.evaluate) {
          try {
            components = cleanComponents(await page.evaluate(collectComponents, undefined));
          } catch {
            // As above
          }
        }

        // Its design tokens: the colours, type, spacing, corners and shadows in use
        let tokens: DesignTokens | null = null;
        if (page.evaluate) {
          try {
            tokens = buildTokens(await page.evaluate(collectTokenSignals, undefined));
          } catch {
            // As above
          }
        }

        // Its fonts in full: where each comes from, what its files say, how much text it sets
        let fonts: PageFont[] = [];
        if (page.evaluate) {
          try {
            const signals = cleanFontSignals(await page.evaluate(collectFontSignals, undefined));
            fonts = buildFonts(signals, await readFonts(), page.url?.() || url);
          } catch {
            // As above
          }
        }

        // The other parties it calls: analytics, chat, payments and the like
        let thirdParties: ThirdParty[] = [];
        try {
          thirdParties = readServices(page.url?.() || url);
        } catch {
          // As above
        }

        // What it is built with: framework, styling, hosting and the like
        let tech: TechFinding[] = [];
        if (page.evaluate) {
          try {
            const signals = cleanTechSignals(await page.evaluate(collectTechSignals, undefined));
            tech = detectTech(signals, await readTech());
          } catch {
            // As above
          }
        }

        // Animations are frozen at their end state so two runs of an unchanged
        // page produce the same image.
        const crop = deps.cropImage ?? defaultCropImage;
        const getSize = deps.getImageSize ?? defaultGetImageSize;

        // Screen by screen first, for pages that only draw what is on screen.
        // Like scrolling, a failure here must not cost the screenshot.
        // A page that scrolls inside an element has no other way to be captured whole.
        let stitched: Buffer | null = null;
        if (cmd.captureByScreen || scrollsInside) {
          try {
            const screens = await captureScreens(page);
            if (screens) stitched = await (deps.stitchImages ?? stitchImages)(screens.tiles, screens);
          } catch {
            // Keep the full-page shot below
          }
        }

        let fullBuffer = await page.screenshot({ fullPage: true, animations: 'disabled' });
        if (stitched) {
          // A joined image much shorter than the full-page shot means the page
          // scrolls somewhere the screens could not follow
          const [joined, whole] = await Promise.all([getSize(stitched), getSize(fullBuffer)]);
          if (joined.height >= whole.height * DEFAULT_STITCH_OPTIONS.minHeightShare) fullBuffer = stitched;
        } else if (cmd.autoByScreen && !cmd.captureByScreen && page.evaluate) {
          // A long shot that is mostly one bare stretch is a page that only
          // draws what is on screen. Try it screen by screen, and keep that
          // when it shows more. A failure here keeps the full-page shot.
          try {
            const measure = deps.measureEmpty ?? measureEmpty;
            const bare = await measure(fullBuffer);
            if (bare.share >= BARE_SHARE && bare.height * bare.share >= BARE_SCREENS * VIEWPORT_HEIGHT) {
              const screens = await captureScreens(page);
              if (screens) {
                const joined = await (deps.stitchImages ?? stitchImages)(screens.tiles, screens);
                const [size, joinedBare] = await Promise.all([getSize(joined), measure(joined)]);
                if (size.height >= bare.height * DEFAULT_STITCH_OPTIONS.minHeightShare && joinedBare.share <= bare.share * 0.6) fullBuffer = joined;
              }
            }
          } catch {
            // Keep the full-page shot
          }
        }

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

        // Attach what was learned to the entry just recorded for this page
        const recorded = manifestEntries.at(-1);
        if (recorded?.url === url && recorded.viewport === vpWidth) {
          const finalUrl = page.url?.();
          const facts: PageFacts = {
            ...(finalUrl && finalUrl !== url ? { finalUrl } : {}),
            ...(gotoResult.status !== undefined ? { status: gotoResult.status } : {}),
            loadMs,
            ...domFacts,
            ...readEvents(),
            ...(gates && gates.waitedMs > 0 ? { loadingScreenMs: gates.waitedMs } : {}),
            ...(gates?.timedOut ? { loadingScreenStayed: true } : {}),
            ...(gates && gates.entered.length > 0 ? { entered: gates.entered } : {}),
          };
          recorded.capturedAt = new Date().toISOString();
          const size = pngSize(fullBuffer);
          if (size) recorded.image = { ...size, bytes: fullBuffer.length };
          recorded.page = facts;
          if (structure.sections) recorded.sections = structure.sections;
          if (structure.style) recorded.style = structure.style;
          if (tech.length > 0) recorded.tech = tech;
          if (tokens) recorded.tokens = tokens;
          if (fonts.length > 0) recorded.fonts = fonts;
          if (thirdParties.length > 0) recorded.thirdParties = thirdParties;
          if (components.length > 0) recorded.components = components;
        }
      } catch (err) {
        const progressBase: { id: string; type: 'screenshot-progress'; url: string; viewport?: number } = {
          id: cmd.id,
          type: 'screenshot-progress',
          url,
        };
        if (multiViewport) progressBase.viewport = vpWidth;
        const error = err instanceof Error ? err.message : String(err);
        manifestFailures.push({ url, viewport: vpWidth, error });
        emit(serializeResponse({
          ...progressBase,
          status: 'failed',
          error,
        }));
      } finally {
        await page.close();
      }

      // Scroll video: a second visit, so the page's own animations and lazy
      // loading play as they would for a visitor. Skipped for pages whose
      // screenshot failed, and never allowed to fail the run.
      const captured = manifestEntries.at(-1);
      if (cmd.scrollVideo && !signal?.aborted && captured?.url === url && captured.viewport === vpWidth) {
        const videoBase: { id: string; type: 'screenshot-video'; url: string; viewport?: number } = {
          id: cmd.id,
          type: 'screenshot-video',
          url,
        };
        if (multiViewport) videoBase.viewport = vpWidth;

        const videoPage = await deps.newPage();
        try {
          if (!videoPage.screencast || !videoPage.evaluate) throw new Error('Video recording is not available');
          await videoPage.setViewportSize({ width: vpWidth, height: VIEWPORT_HEIGHT });
          const gotoResult = await gotoWithRetry(
            videoPage as unknown as GotoLikePage,
            url,
            { waitUntil: 'domcontentloaded', timeout: PAGE_TIMEOUT },
            { delayMs: requestDelayMs, maxRetries, signal },
          );
          if (!gotoResult.ok) throw new Error(gotoResult.error ?? 'Navigation failed');

          const settleMs = ((cmd.screenshotDelay ?? 0) * 1000) || 0;
          if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs));
          if (hideSelectors.length > 0) {
            await videoPage.evaluate(hideElementsInPage, hideSelectors).catch(() => 0);
          }

          let videoName = `${urlToFilename(url, multiHost)}.webm`;
          for (let n = 2; usedNames.has(videoName); n++) videoName = `${urlToFilename(url, multiHost)}-${n}.webm`;
          usedNames.add(videoName);

          await videoPage.screencast.start({
            path: posix.join(vpOutputDir, videoName),
            size: { width: vpWidth, height: VIEWPORT_HEIGHT },
          });
          try {
            await videoPage.evaluate(glideDownPage, {
              ...DEFAULT_GLIDE_OPTIONS,
              pxPerSecond: GLIDE_SPEEDS[cmd.scrollVideoSpeed ?? 'normal'] ?? GLIDE_SPEEDS.normal,
            });
          } finally {
            await videoPage.screencast.stop();
          }

          captured.video = folderPrefix(vpOutputDir) + videoName;
          emit(serializeResponse({ ...videoBase, status: 'done', file: videoName }));
        } catch (err) {
          emit(serializeResponse({
            ...videoBase,
            status: 'failed',
            error: err instanceof Error ? err.message : String(err),
          }));
        } finally {
          await videoPage.close();
        }
      }
    }
  }

  // Record what was captured so runs can be compared later. Entries already
  // in the folder are kept, so retrying failed pages adds to the manifest.
  let manifest: Manifest | null = null;
  if (manifestEntries.length > 0 || manifestFailures.length > 0) {
    const capturedAt = new Date().toISOString();
    const captureSettings: CaptureSettings = {
      viewports,
      chunkHeight,
      screenshotDelay: cmd.screenshotDelay ?? 0,
      scrollBeforeCapture: Boolean(cmd.scrollBeforeCapture),
      byScreen: Boolean(cmd.captureByScreen),
      hideCookieBanners: Boolean(cmd.hideCookieBanners),
      passGates: Boolean(cmd.passGates),
      hideSelectors: (cmd.hideSelectors ?? []).map((s) => s.trim()).filter(Boolean),
      ...(clicks.length > 0 ? { clicks } : {}),
      scrollVideo: Boolean(cmd.scrollVideo),
      scrollVideoSpeed: cmd.scrollVideoSpeed ?? 'normal',
      headless: cmd.headless !== false,
    };
    manifest = mergeManifest(null, manifestEntries, capturedAt, manifestFailures, captureSettings);
    if (deps.manifest) {
      try {
        const manifestPath = posix.join(cmd.outputDir, MANIFEST_FILENAME);
        const existingText = await deps.manifest.read(manifestPath);
        const existing = existingText === null ? null : parseManifest(existingText);
        manifest = mergeManifest(existing, manifestEntries, capturedAt, manifestFailures, captureSettings);
        // Nothing captured, now or before: leave no manifest behind
        if (manifest.entries.length > 0) {
          await deps.manifest.write(manifestPath, JSON.stringify(manifest, null, 2));
        }
      } catch {
        // The screenshots themselves are saved; a missing manifest only
        // prevents this run from being compared.
      }
    }
  }

  // PDF export
  let savedPdf: string | null = null;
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

      savedPdf = pdfFilename;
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

  // HTML report: written last so it can link the PDF. Never fatal.
  if (cmd.htmlReport && deps.writeReport && manifest && manifest.entries.length > 0) {
    try {
      const file = await deps.writeReport(cmd.outputDir, manifest, { pdfFile: savedPdf });
      emit(serializeResponse({ id: cmd.id, type: 'screenshot-report', file }));
    } catch {
      // The screenshots are saved; only the index page is missing
    }
  }

  emit(serializeResponse({ id: cmd.id, type: 'screenshot-complete' }));
}

// A browsable index.html for one capture run: every page with a preview per
// viewport, linking to the full screenshots.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import sharp from 'sharp';
import type { Manifest, ManifestEntry } from './manifest.js';
import { BASE_CSS, esc, when } from './report-shared.js';

export const REPORT_FILENAME = 'index.html';
const THUMB_DIR = 'thumbs';
const THUMB_WIDTH = 480;
/** Previews show the top of the page, cropped to at most this height. */
const THUMB_MAX_HEIGHT = 600;

export interface RunReportOptions {
  /** PDF of the run, relative to the run folder, if one was exported. */
  pdfFile?: string | null;
  /** Preview image for a screenshot, both relative to the run folder. */
  thumbFor?: (file: string) => string | undefined;
}

function link(relativePath: string): string {
  return relativePath.split('/').map(encodeURIComponent).join('/');
}

function pagePath(url: string, showHost: boolean): string {
  try {
    const parsed = new URL(url);
    return (showHost ? parsed.host : '') + parsed.pathname;
  } catch {
    return url;
  }
}

/** The page's own title, from whichever viewport recorded one. */
function pageTitleLine(entries: ManifestEntry[]): string {
  const title = entries.map((e) => e.page?.title).find((t) => t);
  return title ? `<p class="page-title">${esc(title)}</p>` : '';
}

/** A badge for pages that loaded with errors, worst case across viewports. */
function problems(entries: ManifestEntry[]): string {
  const errors = Math.max(0, ...entries.map((e) => e.page?.consoleErrors?.count ?? 0));
  const failed = Math.max(0, ...entries.map((e) => e.page?.failedRequests?.count ?? 0));
  const notes: string[] = [];
  if (errors > 0) notes.push(`${errors} console error${errors === 1 ? '' : 's'}`);
  if (failed > 0) notes.push(`${failed} failed request${failed === 1 ? '' : 's'}`);
  return notes.length > 0 ? `<span class="badge changed" title="Details are in manifest.json">${esc(notes.join(' · '))}</span>` : '';
}

function figure(entry: ManifestEntry, opts: RunReportOptions): string {
  const first = entry.files[0];
  const preview = opts.thumbFor?.(first) ?? first;
  const parts =
    entry.files.length > 1
      ? `<span class="parts">${entry.files
          .map((file, i) => `<a href="${esc(link(file))}">part ${i + 1}</a>`)
          .join(' ')}</span>`
      : '';
  const video = entry.video
    ? `<a class="play" href="${esc(link(entry.video))}" data-video>&#9654; Scroll video</a>`
    : '';
  return `<figure><figcaption>${entry.viewport}px ${parts}${video}</figcaption><a href="${esc(link(first))}"><img loading="lazy" src="${esc(link(preview))}" alt="${esc(entry.url)} at ${entry.viewport}px"></a></figure>`;
}

export function renderRunReport(manifest: Manifest, opts: RunReportOptions = {}): string {
  // One card per page, with its viewports side by side
  const byUrl = new Map<string, ManifestEntry[]>();
  for (const entry of manifest.entries) {
    const list = byUrl.get(entry.url) ?? [];
    list.push(entry);
    byUrl.set(entry.url, list);
  }
  const urls = [...byUrl.keys()].sort((a, b) => a.localeCompare(b));

  const hosts = new Set<string>();
  for (const url of urls) {
    try {
      hosts.add(new URL(url).host);
    } catch {
      // Listed by its raw text instead
    }
  }
  const showHost = hosts.size > 1;
  const viewports = [...new Set(manifest.entries.map((e) => e.viewport))].sort((a, b) => b - a);
  const failed = manifest.failed ?? [];
  const title = hosts.size === 1 ? [...hosts][0] : `${hosts.size} sites`;

  const cards = urls.map((url) => {
    const entries = byUrl.get(url)!.sort((a, b) => b.viewport - a.viewport);
    return `<article class="card" data-url="${esc(url.toLowerCase())}">
  <header><h3><a class="url" href="${esc(url)}">${esc(pagePath(url, showHost))}</a></h3>${problems(entries)}</header>
  ${pageTitleLine(entries)}
  <div class="shots">${entries.map((entry) => figure(entry, opts)).join('')}</div>
</article>`;
  });

  const failedSection =
    failed.length === 0
      ? ''
      : `<h2>Failed (${failed.length})</h2>
<details open><summary>Pages that could not be captured</summary>
<ul>${failed
          .map((f) => `<li><span class="url">${esc(f.url)}</span> <span class="vp">${f.viewport}px</span> — ${esc(f.error)}</li>`)
          .join('')}</ul></details>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spinneret capture: ${esc(title)}</title>
<style>${BASE_CSS}
.toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; margin: 1.5rem 0 0; }
.toolbar input { flex: 1; min-width: 14rem; max-width: 28rem; padding: .5rem .75rem; font: inherit; color: var(--text); background: var(--card); border: 1px solid var(--line); border-radius: 6px; }
.toolbar a { font-weight: 600; }
a { color: inherit; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(${viewports.length > 1 ? 560 : 300}px, 1fr)); gap: 1rem; margin-top: 1.5rem; align-items: start; }
.cards .card { margin: 0; }
.card[hidden] { display: none; }
.page-title { margin: -.5rem 0 .75rem; color: var(--muted); font-size: .85rem; overflow-wrap: anywhere; }
.parts { margin-left: .5rem; }
.parts a { margin-right: .35rem; }
.play { float: right; font-weight: 600; text-decoration: none; }
figure video { display: block; width: 100%; max-height: 520px; border: 1px solid var(--line); border-radius: 4px; background: #000; }
figure a { max-height: 360px; }
#none { display: none; color: var(--muted); margin-top: 1.5rem; }
</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<p class="meta">Captured ${esc(when(manifest.capturedAt))} with Spinneret</p>
<ul class="summary">
  <li><strong>${urls.length}</strong>page${urls.length === 1 ? '' : 's'}</li>
  <li><strong>${viewports.length}</strong>viewport${viewports.length === 1 ? '' : 's'}<br><span class="vp">${viewports.map((v) => `${v}px`).join(', ')}</span></li>
  <li><strong>${manifest.entries.reduce((n, e) => n + e.files.length, 0)}</strong>screenshots</li>
  ${manifest.entries.some((e) => e.video) ? `<li><strong>${manifest.entries.filter((e) => e.video).length}</strong>scroll videos</li>` : ''}
  ${failed.length > 0 ? `<li class="removed"><strong>${failed.length}</strong>failed</li>` : ''}
</ul>
<div class="toolbar">
  <input id="filter" type="search" placeholder="Filter pages by URL…" aria-label="Filter pages by URL">
  ${opts.pdfFile ? `<a href="${esc(link(opts.pdfFile))}">Open the PDF</a>` : ''}
</div>
<p class="meta" style="margin-top:.75rem">Previews show the top of each page. Click one to open the full screenshot.</p>
<div class="cards">
${cards.join('\n')}
</div>
<p id="none">No pages match that filter.</p>
${failedSection}
</main>
<script>
  const filter = document.getElementById('filter');
  const cards = [...document.querySelectorAll('.card[data-url]')];
  filter.addEventListener('input', () => {
    const q = filter.value.trim().toLowerCase();
    let shown = 0;
    for (const card of cards) {
      const match = card.dataset.url.includes(q);
      card.hidden = !match;
      if (match) shown++;
    }
    document.getElementById('none').style.display = shown === 0 ? 'block' : 'none';
  });
  // Play a scroll video in place of its preview. Without script the link
  // still opens the file.
  document.addEventListener('click', (event) => {
    const play = event.target.closest('a[data-video]');
    if (!play) return;
    event.preventDefault();
    const figure = play.closest('figure');
    const existing = figure.querySelector('video');
    if (existing) { existing.paused ? existing.play() : existing.pause(); return; }
    const video = document.createElement('video');
    video.src = play.href;
    video.controls = true;
    video.autoplay = true;
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    figure.querySelector('a:not(.play):not(.parts a)').replaceWith(video);
  });
</script>
</body>
</html>
`;
}

/** Builds a small JPEG of the top of a screenshot. */
export async function makeThumbnail(image: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(image)
    .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
  const cropped =
    info.height > THUMB_MAX_HEIGHT
      ? sharp(data).extract({ left: 0, top: 0, width: info.width, height: THUMB_MAX_HEIGHT })
      : sharp(data);
  return cropped.flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer();
}

/**
 * Writes index.html and its preview images into the run folder. Returns the
 * report's filename. A preview that can't be made falls back to the full image.
 */
export async function writeRunReport(outputDir: string, manifest: Manifest, opts: { pdfFile?: string | null } = {}): Promise<string> {
  const thumbs = new Map<string, string>();

  for (const entry of manifest.entries) {
    const file = entry.files[0];
    if (!file || thumbs.has(file)) continue;
    try {
      const thumbPath = `${THUMB_DIR}/${file.replace(/\.png$/i, '')}.jpg`;
      const target = join(outputDir, thumbPath);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, await makeThumbnail(await readFile(join(outputDir, file))));
      thumbs.set(file, thumbPath);
    } catch {
      // The report links the full screenshot for this one instead
    }
  }

  const html = renderRunReport(manifest, { pdfFile: opts.pdfFile, thumbFor: (file) => thumbs.get(file) });
  await writeFile(join(outputDir, REPORT_FILENAME), html, 'utf8');
  return REPORT_FILENAME;
}

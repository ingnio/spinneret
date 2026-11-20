// Renders the result of a run comparison as a single self-contained HTML page.

import { join, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DiffResult, PageDiff } from './diff.js';
import { BASE_CSS, esc, when } from './report-shared.js';

/**
 * Link from the report to a screenshot. Relative when the folders share a
 * drive, so the report keeps working if they are moved together.
 */
export function linkTo(reportDir: string, target: string): string {
  const rel = relative(reportDir, target);
  if (!isAbsolute(rel)) return rel.split('\\').join('/').split('/').map(encodeURIComponent).join('/');
  return pathToFileURL(target).href;
}

function percent(ratio: number): string {
  const pct = ratio * 100;
  if (pct === 0) return '0%';
  if (pct < 0.01) return '<0.01%';
  return `${pct < 10 ? pct.toFixed(2) : pct.toFixed(1)}%`;
}

function shot(href: string, label: string): string {
  return `<figure><figcaption>${esc(label)}</figcaption><a href="${esc(href)}"><img loading="lazy" src="${esc(href)}" alt="${esc(label)}"></a></figure>`;
}

function pageTitle(page: PageDiff): string {
  return `<span class="url">${esc(page.url)}</span> <span class="vp">${page.viewport}px</span>`;
}

function changedCard(page: PageDiff, result: DiffResult): string {
  const rows: string[] = [];
  const pieces = Math.max(page.before.length, page.after.length);
  for (let i = 0; i < pieces; i++) {
    const cells: string[] = [];
    const suffix = pieces > 1 ? ` (part ${i + 1})` : '';
    if (page.before[i]) cells.push(shot(linkTo(result.reportDir, join(result.oldDir, page.before[i])), `Before${suffix}`));
    if (page.after[i]) cells.push(shot(linkTo(result.reportDir, join(result.newDir, page.after[i])), `After${suffix}`));
    const diffFile = page.diffs[i];
    if (diffFile) cells.push(shot(encodeURIComponent(diffFile), `Difference${suffix}`));
    rows.push(`<div class="shots">${cells.join('')}</div>`);
  }

  const notes = [`${percent(page.ratio)} of pixels changed`];
  if (page.changedPixels > 0) notes[0] += ` (${page.changedPixels.toLocaleString('en-US')} px)`;
  if (page.sizeChanged) notes.push('page size changed');

  return `<article class="card">
  <header><h3>${pageTitle(page)}</h3><span class="badge changed">${esc(notes.join(' · '))}</span></header>
  ${rows.join('\n  ')}
</article>`;
}

function singleCard(page: PageDiff, result: DiffResult): string {
  const added = page.status === 'added';
  const files = added ? page.after : page.before;
  const dir = added ? result.newDir : result.oldDir;
  const cells = files.map((file, i) =>
    shot(linkTo(result.reportDir, join(dir, file)), files.length > 1 ? `Part ${i + 1}` : added ? 'New page' : 'Removed page'),
  );
  return `<article class="card">
  <header><h3>${pageTitle(page)}</h3><span class="badge ${page.status}">${added ? 'added' : 'removed'}</span></header>
  <div class="shots">${cells.join('')}</div>
</article>`;
}

export function renderDiffReport(result: DiffResult, names: { oldName: string; newName: string }): string {
  const changed = result.pages.filter((p) => p.status === 'changed');
  const added = result.pages.filter((p) => p.status === 'added');
  const removed = result.pages.filter((p) => p.status === 'removed');
  const unchanged = result.pages.filter((p) => p.status === 'unchanged');
  const different = changed.length + added.length + removed.length;

  const sections: string[] = [];
  if (changed.length > 0) {
    sections.push(`<h2>Changed (${changed.length})</h2>\n${changed.map((p) => changedCard(p, result)).join('\n')}`);
  }
  if (added.length > 0) {
    sections.push(`<h2>Added (${added.length})</h2>\n${added.map((p) => singleCard(p, result)).join('\n')}`);
  }
  if (removed.length > 0) {
    sections.push(`<h2>Removed (${removed.length})</h2>\n${removed.map((p) => singleCard(p, result)).join('\n')}`);
  }
  if (unchanged.length > 0) {
    sections.push(`<h2>Unchanged (${unchanged.length})</h2>
<details><summary>Show the ${unchanged.length} unchanged page${unchanged.length === 1 ? '' : 's'}</summary>
<ul>${unchanged.map((p) => `<li>${pageTitle(p)}</li>`).join('')}</ul></details>`);
  }

  const verdict =
    different === 0
      ? 'No visual differences found.'
      : `${different} of ${result.pages.length} page${result.pages.length === 1 ? '' : 's'} differ${different === 1 ? 's' : ''}.`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spinneret comparison: ${esc(names.oldName)} → ${esc(names.newName)}</title>
<style>${BASE_CSS}</style>
</head>
<body>
<main>
<h1>Visual comparison</h1>
<p class="meta">Before: <code>${esc(result.oldDir)}</code> (${esc(when(result.oldCapturedAt))})</p>
<p class="meta">After: <code>${esc(result.newDir)}</code> (${esc(when(result.newCapturedAt))})</p>
<ul class="summary">
  <li class="changed"><strong>${changed.length}</strong>changed</li>
  <li class="added"><strong>${added.length}</strong>added</li>
  <li class="removed"><strong>${removed.length}</strong>removed</li>
  <li><strong>${unchanged.length}</strong>unchanged</li>
</ul>
<p class="verdict">${esc(verdict)}</p>
<p class="meta">Tall screenshots are cropped here. Click any image to open it at full size.</p>
<p class="meta">A page counts as changed when more than ${result.minPixels} pixels differ${
    result.threshold > 0 ? ` and more than ${esc(percent(result.threshold))} of the page` : ''
  }, or its size changed.</p>
${sections.join('\n')}
</main>
</body>
</html>
`;
}

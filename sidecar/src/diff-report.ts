// Renders the result of a run comparison as a single self-contained HTML page.

import { join, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DiffResult, PageDiff } from './diff.js';

/**
 * Link from the report to a screenshot. Relative when the folders share a
 * drive, so the report keeps working if they are moved together.
 */
export function linkTo(reportDir: string, target: string): string {
  const rel = relative(reportDir, target);
  if (!isAbsolute(rel)) return rel.split('\\').join('/').split('/').map(encodeURIComponent).join('/');
  return pathToFileURL(target).href;
}

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function percent(ratio: number): string {
  const pct = ratio * 100;
  if (pct === 0) return '0%';
  if (pct < 0.01) return '<0.01%';
  return `${pct < 10 ? pct.toFixed(2) : pct.toFixed(1)}%`;
}

function when(iso: string): string {
  if (!iso) return 'unknown time';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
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

const CSS = `
:root { color-scheme: light dark; --bg: #f6f6f4; --card: #fff; --text: #1d1d1f; --muted: #6b6b6f; --line: #e2e2de;
  --changed: #b45309; --changed-bg: #fef3c7; --added: #15803d; --added-bg: #dcfce7; --removed: #b91c1c; --removed-bg: #fee2e2; --same: #4b5563; --same-bg: #e5e7eb; }
@media (prefers-color-scheme: dark) { :root { --bg: #111113; --card: #1b1b1f; --text: #e8e6e3; --muted: #9a9894; --line: #2c2c31;
  --changed: #fbbf24; --changed-bg: #3a2c08; --added: #4ade80; --added-bg: #0f2e1a; --removed: #f87171; --removed-bg: #3b1212; --same: #b4b4b8; --same-bg: #2a2a2f; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 2rem; background: var(--bg); color: var(--text); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 1400px; margin: 0 auto; }
h1 { font-size: 1.5rem; margin: 0 0 .25rem; }
h2 { font-size: 1.1rem; margin: 2.25rem 0 .75rem; }
h3 { font-size: .95rem; margin: 0; font-weight: 600; overflow-wrap: anywhere; }
.meta { color: var(--muted); margin: 0; }
.meta code { font-size: .85em; }
.summary { display: flex; flex-wrap: wrap; gap: .75rem; margin: 1.5rem 0 0; padding: 0; list-style: none; }
.summary li { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: .75rem 1.1rem; min-width: 8rem; }
.summary strong { display: block; font-size: 1.6rem; line-height: 1.2; }
.summary .changed strong { color: var(--changed); } .summary .added strong { color: var(--added); } .summary .removed strong { color: var(--removed); }
.verdict { margin: 1.25rem 0 0; font-weight: 600; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 1rem; margin-bottom: 1rem; }
.card header { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; margin-bottom: .75rem; }
.vp { color: var(--muted); font-weight: 400; white-space: nowrap; }
.badge { flex-shrink: 0; font-size: .8rem; font-weight: 600; padding: .15rem .6rem; border-radius: 999px; white-space: nowrap; }
.badge.changed { color: var(--changed); background: var(--changed-bg); } .badge.added { color: var(--added); background: var(--added-bg); }
.badge.removed { color: var(--removed); background: var(--removed-bg); } .badge.unchanged { color: var(--same); background: var(--same-bg); }
.shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: .75rem; }
.shots + .shots { margin-top: .75rem; }
figure { margin: 0; min-width: 0; }
figcaption { font-size: .8rem; color: var(--muted); margin-bottom: .25rem; }
/* Tall screenshots are cropped to a preview; the link opens the full image.
   A nested scroll box here would trap the mouse wheel while reading the report. */
figure a { display: block; width: fit-content; max-width: 100%; max-height: 520px; overflow: hidden; border: 1px solid var(--line); border-radius: 4px; background: #fff; }
/* Never scale a screenshot up: a phone-width capture stays phone-width */
figure img { display: block; max-width: 100%; height: auto; }
details { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: .75rem 1rem; }
summary { cursor: pointer; font-weight: 600; }
details ul { margin: .75rem 0 0; padding-left: 1.2rem; }
details li { overflow-wrap: anywhere; }
`;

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
<style>${CSS}</style>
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

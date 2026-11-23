// Comparison results in the shapes build pipelines read: a Markdown summary
// for a pull request or job page, and JUnit XML so a CI system can list each
// page as a test.

import type { DiffResult, PageDiff, PageStatus } from './diff.js';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function pathOf(url: string): string {
  try {
    const { pathname, search } = new URL(url);
    return pathname + search;
  } catch {
    return url;
  }
}

/** Pages grouped by address, worst status first within the result's own order. */
function byAddress(result: DiffResult): { url: string; status: PageStatus; pages: PageDiff[] }[] {
  const groups = new Map<string, PageDiff[]>();
  for (const page of result.pages) {
    const list = groups.get(page.url) ?? [];
    list.push(page);
    groups.set(page.url, list);
  }
  const rank: Record<PageStatus, number> = { changed: 0, added: 1, removed: 2, unchanged: 3 };
  return [...groups.entries()]
    .map(([url, pages]) => ({
      url,
      pages: [...pages].sort((a, b) => b.viewport - a.viewport),
      status: pages.map((p) => p.status).sort((a, b) => rank[a] - rank[b])[0],
    }))
    .sort((a, b) => rank[a.status] - rank[b.status]);
}

/** What changed on one page at one width, in a few words. */
function describe(page: PageDiff): string {
  const parts: string[] = [];
  if (page.visualChange) {
    const areas = page.regions.reduce((n, r) => n + r.length, 0);
    const share = page.ratio >= 0.9995 ? '100%' : `${(page.ratio * 100).toFixed(page.ratio < 0.001 ? 3 : 2)}%`;
    parts.push(`${share} of pixels${areas > 0 ? `, ${plural(areas, 'area')}` : ''}`);
    if (page.sizeChanged) parts.push('page size changed');
  }
  for (const change of page.factChanges) {
    if (change.kind === 'info') continue;
    parts.push(`${change.label}: ${change.before} → ${change.after}`);
  }
  return parts.join('; ');
}

// Markdown table cells: keep pipes and line breaks from breaking the row
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

/** At most this many differing pages are listed; the report has the rest. */
const SUMMARY_LIMIT = 50;

/** The fail conditions that were hit, or a line saying none were. */
function checksSection(result: DiffResult): string[] {
  if (!result.checks) return [];
  const { failures } = result.checks;
  if (failures.length === 0) return ['**Checks passed.**', ''];
  const lines = [`### ${failures.length} check${failures.length === 1 ? '' : 's'} failed`, '', '| Check | Page | Problem |', '| --- | --- | --- |'];
  for (const failure of failures.slice(0, SUMMARY_LIMIT)) {
    lines.push(`| ${failure.rule} | ${failure.url ? `\`${cell(pathOf(failure.url))}\`` : ''} | ${cell(failure.message)} |`);
  }
  if (failures.length > SUMMARY_LIMIT) lines.push('', `…and ${failures.length - SUMMARY_LIMIT} more.`);
  lines.push('');
  return lines;
}

export function renderMarkdownSummary(result: DiffResult): string {
  const groups = byAddress(result);
  const differing = groups.filter((g) => g.status !== 'unchanged');
  const count = (status: PageStatus) => groups.filter((g) => g.status === status).length;
  const lines: string[] = [];

  lines.push('## Spinneret visual comparison', '');
  lines.push(...checksSection(result));
  if (differing.length === 0) {
    lines.push(`No differences across ${plural(groups.length, 'page')}.`, '');
    return lines.join('\n');
  }

  lines.push(`**${differing.length} of ${plural(groups.length, 'page')} differ.**`, '');
  lines.push('| Changed | Added | Removed | Unchanged |', '| ---: | ---: | ---: | ---: |');
  lines.push(`| ${count('changed')} | ${count('added')} | ${count('removed')} | ${count('unchanged')} |`, '');

  lines.push('| Page | Status | What changed |', '| --- | --- | --- |');
  for (const group of differing.slice(0, SUMMARY_LIMIT)) {
    let detail = '';
    if (group.status === 'changed') {
      detail = group.pages
        .filter((p) => p.status === 'changed')
        .map((p) => `${p.viewport}px: ${describe(p) || 'changed'}`)
        .join('<br>');
    }
    lines.push(`| \`${cell(pathOf(group.url))}\` | ${group.status} | ${cell(detail)} |`);
  }
  if (differing.length > SUMMARY_LIMIT) {
    lines.push('', `…and ${differing.length - SUMMARY_LIMIT} more. The full report lists every page.`);
  }
  lines.push('', 'Open `index.html` in the comparison report for before and after images.', '');
  return lines.join('\n');
}

const xml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Characters XML 1.0 does not allow at all
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/**
 * One test case per page and width. Changed, added and removed pages are
 * failures, so a CI system shows them the way it shows a failing test.
 */
export function renderJUnit(result: DiffResult): string {
  const failures = result.pages.filter((p) => p.status !== 'unchanged').length;
  const lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
  // Filled in at the end, once the checks suite has been counted too
  const rootAt = lines.push('') - 1;
  let totalTests = result.pages.length;
  let totalFailures = failures;
  lines.push(
    `  <testsuite name="spinneret diff" tests="${result.pages.length}" failures="${failures}" errors="0" skipped="0" timestamp="${xml(result.newCapturedAt)}">`,
  );
  for (const page of result.pages) {
    const name = `${pathOf(page.url)} @${page.viewport}px`;
    const open = `    <testcase classname="spinneret.${page.viewport}px" name="${xml(name)}"`;
    if (page.status === 'unchanged') {
      lines.push(`${open}/>`);
      continue;
    }
    const message =
      page.status === 'changed'
        ? describe(page) || 'changed'
        : page.status === 'added'
          ? 'Page is new in this run'
          : 'Page is missing from this run';
    lines.push(`${open}>`);
    lines.push(`      <failure type="${page.status}" message="${xml(message)}">${xml(page.url)}</failure>`);
    lines.push('    </testcase>');
  }
  lines.push('  </testsuite>');

  // The fail conditions get a suite of their own, so they stand apart from
  // pages that merely look different
  if (result.checks) {
    const { failures, options } = result.checks;
    const asked = [...options.failOn, ...(options.protect.length > 0 ? ['protect'] : []), ...(options.maxChanged !== null ? ['max-changed'] : [])];
    const passed = asked.filter((rule) => !failures.some((f) => f.rule === rule));
    totalTests += failures.length + passed.length;
    totalFailures += failures.length;
    lines.push(
      `  <testsuite name="spinneret checks" tests="${failures.length + passed.length}" failures="${failures.length}" errors="0" skipped="0" timestamp="${xml(result.newCapturedAt)}">`,
    );
    for (const rule of passed) lines.push(`    <testcase classname="spinneret.checks" name="${xml(rule)}"/>`);
    for (const failure of failures) {
      const name = `${failure.rule}${failure.url ? ` ${pathOf(failure.url)}` : ''}`;
      lines.push(`    <testcase classname="spinneret.checks" name="${xml(name)}">`);
      lines.push(`      <failure type="${xml(failure.rule)}" message="${xml(failure.message)}">${xml(failure.url)}</failure>`);
      lines.push('    </testcase>');
    }
    lines.push('  </testsuite>');
  }

  lines[rootAt] = `<testsuites name="Spinneret visual comparison" tests="${totalTests}" failures="${totalFailures}">`;
  lines.push('</testsuites>', '');
  return lines.join('\n');
}

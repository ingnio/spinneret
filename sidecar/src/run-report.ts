// A browsable index.html for one capture run: a gallery of every page with
// its viewports, what was learned about it, and a built-in viewer for the
// full screenshots. The file is self-contained and makes no network requests.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import sharp from 'sharp';
import type { Manifest, ManifestEntry } from './manifest.js';
import { esc, when } from './report-shared.js';

export const REPORT_FILENAME = 'index.html';
const THUMB_DIR = 'thumbs';
/** Viewports narrower than this are shown as a phone beside the main preview. */
const PHONE_MAX_WIDTH = 600;
/** Preview sizes: [width, height]. Previews show the top of the page. */
const WIDE_THUMB: [number, number] = [720, 450];
const PHONE_THUMB: [number, number] = [240, 480];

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

function plural(n: number, word: string): string {
  return `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** Worst case across a page's viewports. */
function issueCounts(entries: ManifestEntry[]): { errors: number; failed: number; brokenImages: number } {
  return {
    errors: Math.max(0, ...entries.map((e) => e.page?.consoleErrors?.count ?? 0)),
    failed: Math.max(0, ...entries.map((e) => e.page?.failedRequests?.count ?? 0)),
    brokenImages: Math.max(0, ...entries.map((e) => e.page?.images?.broken ?? 0)),
  };
}

function statusClass(status: number | undefined): string {
  if (status === undefined) return '';
  if (status >= 400) return 'bad';
  if (status >= 300) return 'warn';
  return 'ok';
}

/** A screenshot preview that opens the full image in the viewer. */
function shot(entry: ManifestEntry, url: string, cls: string, opts: RunReportOptions): string {
  const first = entry.files[0];
  const preview = opts.thumbFor?.(first) ?? first;
  return `<a class="shot ${cls}" href="${esc(link(first))}" data-lb data-vp="${entry.viewport}" title="Open the ${entry.viewport}px screenshot"><img loading="lazy" src="${esc(link(preview))}" alt="${esc(url)} at ${entry.viewport}px"></a>`;
}

function fileLinks(entries: ManifestEntry[]): string {
  const items: string[] = [];
  for (const entry of entries) {
    const parts =
      entry.files.length > 1
        ? ` <span class="parts">${entry.files.map((file, i) => `<a href="${esc(link(file))}">part ${i + 1}</a>`).join(' ')}</span>`
        : '';
    const video = entry.video
      ? ` <a class="play" href="${esc(link(entry.video))}" data-video data-vp="${entry.viewport}">&#9654; video</a>`
      : '';
    items.push(`<span class="vpl"><a href="${esc(link(entry.files[0]))}" data-lb-open data-vp="${entry.viewport}">${entry.viewport}px</a>${parts}${video}</span>`);
  }
  return `<p class="files">${items.join('')}</p>`;
}

function detailRows(entries: ManifestEntry[]): string {
  const facts = entries.map((e) => e.page).find((p) => p && Object.keys(p).length > 0);
  if (!facts) return '';
  const rows: [string, string][] = [];
  const add = (label: string, value: string | null | undefined) => {
    if (value !== null && value !== undefined && value !== '') rows.push([label, esc(value)]);
  };
  add('Redirected to', facts.finalUrl);
  add('Description', facts.description);
  add('Main heading', facts.h1 ? `${facts.h1}${(facts.h1Count ?? 1) > 1 ? ` (${facts.h1Count} H1s on the page)` : ''}` : null);
  add('Canonical', facts.canonical);
  add('Language', facts.lang);
  add('Robots', facts.robots);
  add('Shared title', facts.ogTitle);
  if (facts.links) add('Links', `${facts.links.internal} internal, ${facts.links.external} external`);
  if (facts.images) {
    const notes = [`${facts.images.total} total`];
    if (facts.images.missingAlt) notes.push(`${facts.images.missingAlt} missing alt text`);
    if (facts.images.broken) notes.push(`${facts.images.broken} broken`);
    add('Images', notes.join(', '));
  }
  if (facts.pageWidth && facts.pageHeight) add('Page size', `${facts.pageWidth} × ${facts.pageHeight} px`);
  if (facts.hasViewportMeta === false) add('Mobile viewport', 'Not declared');
  // Named with their version; one that is inferred rather than announced is marked as likely
  const tech = entries.map((e) => e.tech).find((t) => t && t.length > 0);
  if (tech) {
    add(
      'Built with',
      tech
        .filter((t) => t.category !== 'analytics' && t.category !== 'service')
        .map((t) => `${t.name}${t.version ? ` ${t.version}` : ''}${t.confidence === 'high' ? '' : ' (likely)'}`)
        .join(', '),
    );
    add(
      'Services',
      tech
        .filter((t) => t.category === 'analytics' || t.category === 'service')
        .map((t) => t.name)
        .join(', '),
    );
  }

  const lists: string[] = [];
  if (facts.consoleErrors?.count) {
    lists.push(
      `<dt>Console errors (${facts.consoleErrors.count})</dt><dd><ul>${facts.consoleErrors.messages.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></dd>`,
    );
  }
  if (facts.failedRequests?.count) {
    lists.push(
      `<dt>Failed requests (${facts.failedRequests.count})</dt><dd><ul>${facts.failedRequests.items
        .map((f) => `<li><span class="mono">${esc(f.url)}</span> <span class="dim">${esc(f.reason)}</span></li>`)
        .join('')}</ul></dd>`,
    );
  }
  if (rows.length === 0 && lists.length === 0) return '';
  return `<details><summary>Page details</summary><dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}${lists.join('')}</dl></details>`;
}

function card(url: string, entries: ManifestEntry[], showHost: boolean, opts: RunReportOptions): string {
  // Largest viewport is the main preview; a phone-width one sits beside it
  const sorted = [...entries].sort((a, b) => b.viewport - a.viewport);
  const main = sorted[0];
  const phone = sorted.length > 1 && sorted[sorted.length - 1].viewport < PHONE_MAX_WIDTH ? sorted[sorted.length - 1] : null;
  const mainIsPhone = sorted.length === 1 && main.viewport < PHONE_MAX_WIDTH;

  const facts = sorted.map((e) => e.page).find((p) => p && Object.keys(p).length > 0);
  const title = sorted.map((e) => e.page?.title).find((t) => t);
  const issues = issueCounts(sorted);
  const hasIssues = issues.errors + issues.failed + issues.brokenImages > 0 || (facts?.status ?? 200) >= 400;

  const chips: string[] = [];
  if (facts?.status !== undefined) chips.push(`<li class="${statusClass(facts.status)}">${facts.status}</li>`);
  if (facts?.loadMs !== undefined) chips.push(`<li>${facts.loadMs.toLocaleString('en-US')} ms</li>`);
  if (facts?.wordCount !== undefined) chips.push(`<li>${plural(facts.wordCount, 'word')}</li>`);
  if (issues.errors > 0) chips.push(`<li class="warn">${plural(issues.errors, 'console error')}</li>`);
  if (issues.failed > 0) chips.push(`<li class="warn">${plural(issues.failed, 'failed request')}</li>`);
  if (issues.brokenImages > 0) chips.push(`<li class="warn">${plural(issues.brokenImages, 'broken image')}</li>`);

  const search = `${url} ${title ?? ''}`.toLowerCase();
  return `<article class="card" data-search="${esc(search)}" data-url="${esc(url)}" data-title="${esc(title ?? '')}"${hasIssues ? ' data-issues' : ''}>
  <div class="stage${phone ? ' pair' : ''}${mainIsPhone ? ' solo-phone' : ''}">
    ${shot(main, url, mainIsPhone ? 'phone' : 'wide', opts)}
    ${phone ? shot(phone, url, 'phone', opts) : ''}
  </div>
  <div class="meta">
    <h3><a class="url" href="${esc(url)}">${esc(pagePath(url, showHost))}</a></h3>
    ${title ? `<p class="page-title">${esc(title)}</p>` : ''}
    ${chips.length > 0 ? `<ul class="chips">${chips.join('')}</ul>` : ''}
    ${fileLinks(sorted)}
    ${detailRows(sorted)}
  </div>
</article>`;
}

const CSS = `
:root { color-scheme: light dark;
  --bg: #f4f4f1; --panel: #ffffff; --raised: #f8f8f6; --text: #1b1b1f; --muted: #62626a; --line: #e0e0da;
  --accent: #0b7c8c; --accent-soft: #dff3f6; --gold: #a0721b;
  --ok: #13703f; --ok-bg: #dcf5e6; --warn: #92570a; --warn-bg: #fdefc8; --bad: #b3261e; --bad-bg: #fde0de;
  --shadow: 0 1px 2px rgba(0,0,0,.06), 0 8px 24px rgba(0,0,0,.06); }
@media (prefers-color-scheme: dark) { :root {
  --bg: #0c0c0f; --panel: #15151a; --raised: #1c1c22; --text: #ecebe8; --muted: #a09e99; --line: #2a2a31;
  --accent: #6fdcea; --accent-soft: #12313a; --gold: #d9a84e;
  --ok: #5ee0a0; --ok-bg: #0f2e1f; --warn: #f5c561; --warn-bg: #3a2c08; --bad: #ff8a80; --bad-bg: #3b1513;
  --shadow: 0 1px 2px rgba(0,0,0,.4), 0 12px 32px rgba(0,0,0,.35); } }
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
a { color: inherit; }
.mono { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: .92em; }
.dim { color: var(--muted); }
.wrap { max-width: 1480px; margin: 0 auto; padding: 0 2rem; }

.top { border-bottom: 1px solid var(--line); background: var(--panel); }
.top .wrap { padding-top: 2rem; padding-bottom: 1.75rem; }
.brand { display: flex; align-items: center; gap: .5rem; font-size: .75rem; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--accent); margin: 0 0 .5rem; }
.brand i { width: 8px; height: 8px; border-radius: 50%; background: var(--gold); display: inline-block; }
h1 { font-size: 2rem; line-height: 1.15; letter-spacing: -.02em; margin: 0; overflow-wrap: anywhere; }
.when { color: var(--muted); margin: .35rem 0 0; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr)); gap: .75rem; margin: 1.5rem 0 0; padding: 0; list-style: none; }
.stats li { background: var(--raised); border: 1px solid var(--line); border-radius: 10px; padding: .85rem 1rem; }
.stats strong { display: block; font-size: 1.7rem; line-height: 1.15; letter-spacing: -.02em; }
.stats span { color: var(--muted); font-size: .85rem; }
.stats .flag strong { color: var(--warn); }
.stats .bad strong { color: var(--bad); }

.bar { position: sticky; top: 0; z-index: 5; background: color-mix(in srgb, var(--bg) 88%, transparent); backdrop-filter: blur(10px); border-bottom: 1px solid var(--line); }
.bar .wrap { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; padding-top: .75rem; padding-bottom: .75rem; }
.bar input[type=search] { flex: 1 1 16rem; max-width: 30rem; min-width: 0; height: 2.5rem; padding: 0 .85rem; font: inherit; color: var(--text); background: var(--panel); border: 1px solid var(--line); border-radius: 8px; }
.bar input[type=search]:focus-visible, .pill:focus-visible, .shot:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.pill { height: 2.5rem; padding: 0 .9rem; font: inherit; font-weight: 600; color: var(--text); background: var(--panel); border: 1px solid var(--line); border-radius: 8px; cursor: pointer; }
.pill[aria-pressed=true] { background: var(--warn-bg); border-color: var(--warn); color: var(--warn); }
.pill.link { display: inline-flex; align-items: center; text-decoration: none; }
#count { color: var(--muted); margin-left: auto; font-size: .9rem; }

.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(25rem, 1fr)); gap: 1.25rem; padding: 1.5rem 0 3rem; align-items: start; }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; box-shadow: var(--shadow); }
.card[hidden] { display: none; }
.card[data-issues] { border-color: color-mix(in srgb, var(--warn) 55%, var(--line)); }
.stage { position: relative; background: var(--raised); border-bottom: 1px solid var(--line); padding: 1rem 1rem 0; overflow: hidden; }
.stage.pair { padding-right: 24%; }
.stage.solo-phone { display: flex; justify-content: center; aspect-ratio: 16 / 10.4; }
.shot { display: block; overflow: hidden; background: #fff; border: 1px solid var(--line); box-shadow: 0 6px 20px rgba(0,0,0,.18); transition: transform .15s ease; }
.shot:hover { transform: translateY(-2px); }
/* Previews show the top of the page. The wide one sets the card's height; the
   phone fills its frame. */
.shot img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top center; }
.shot.wide img { height: auto; aspect-ratio: 16 / 10; }
.shot.wide { border-radius: 8px 8px 0 0; border-bottom: none; }
.shot.phone { border-radius: 14px 14px 0 0; border-bottom: none; }
.pair .shot.phone { position: absolute; right: 1rem; bottom: 0; width: 22%; height: 78%; border-width: 3px; border-color: var(--text); }
.solo-phone .shot.phone { width: 34%; height: 100%; border-width: 3px; border-color: var(--text); }
.meta { padding: 1rem 1.1rem 1.1rem; }
.meta h3 { margin: 0; font-size: 1rem; font-weight: 650; overflow-wrap: anywhere; }
.meta h3 a { text-decoration: none; }
.meta h3 a:hover { color: var(--accent); text-decoration: underline; }
.page-title { margin: .15rem 0 0; color: var(--muted); font-size: .9rem; overflow-wrap: anywhere; }
.chips { display: flex; flex-wrap: wrap; gap: .35rem; margin: .7rem 0 0; padding: 0; list-style: none; }
.chips li { font-size: .78rem; font-weight: 600; padding: .12rem .55rem; border-radius: 999px; background: var(--raised); border: 1px solid var(--line); color: var(--muted); white-space: nowrap; }
.chips .ok { color: var(--ok); background: var(--ok-bg); border-color: transparent; }
.chips .warn { color: var(--warn); background: var(--warn-bg); border-color: transparent; }
.chips .bad { color: var(--bad); background: var(--bad-bg); border-color: transparent; }
.files { display: flex; flex-wrap: wrap; gap: .25rem 1rem; margin: .7rem 0 0; font-size: .85rem; color: var(--muted); }
.files a { color: var(--accent); text-decoration: none; font-weight: 600; }
.files a:hover { text-decoration: underline; }
.parts a, .play { margin-left: .4rem; font-weight: 500; }
details { margin-top: .8rem; border-top: 1px solid var(--line); padding-top: .7rem; font-size: .88rem; }
summary { cursor: pointer; color: var(--muted); font-weight: 600; }
dl { display: grid; grid-template-columns: 8.5rem 1fr; gap: .3rem .75rem; margin: .7rem 0 0; }
dt { color: var(--muted); }
dd { margin: 0; overflow-wrap: anywhere; min-width: 0; }
dd ul { margin: 0; padding-left: 1.1rem; }
#none { display: none; color: var(--muted); padding: 2rem 0 3rem; }
.failed { padding-bottom: 3rem; }
.failed h2 { font-size: 1.1rem; margin: 0 0 .6rem; }
.failed ul { margin: 0; padding: 0; list-style: none; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; }
.failed li { padding: .65rem 1rem; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
.failed li:first-child { border-top: none; }
.failed .why { color: var(--bad); }
footer { border-top: 1px solid var(--line); color: var(--muted); font-size: .85rem; }
footer .wrap { padding-top: 1rem; padding-bottom: 1.5rem; }

/* Built-in viewer */
#lb { position: fixed; inset: 0; z-index: 20; display: none; flex-direction: column; background: rgba(8,8,10,.94); color: #ecebe8; }
#lb.open { display: flex; }
#lb header { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; padding: .75rem 1rem; border-bottom: 1px solid #2a2a31; }
#lb .where { min-width: 0; flex: 1 1 14rem; }
#lb .where b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#lb .where span { color: #a09e99; font-size: .85rem; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#lb button, #lb .open-file { height: 2.4rem; min-width: 2.4rem; padding: 0 .8rem; font: inherit; font-weight: 600; color: #ecebe8; background: #1c1c22; border: 1px solid #34343c; border-radius: 8px; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; justify-content: center; }
#lb button:hover, #lb .open-file:hover { border-color: #6fdcea; }
#lb button[aria-pressed=true] { background: #12313a; border-color: #6fdcea; color: #6fdcea; }
#lb .vps { display: flex; gap: .35rem; }
#lb .view { flex: 1; overflow: auto; padding: 1.25rem; text-align: center; }
#lb .view img, #lb .view video { max-width: 100%; height: auto; border-radius: 6px; box-shadow: 0 10px 40px rgba(0,0,0,.6); background: #fff; }
#lb .view video { max-height: 100%; background: #000; }
@media (max-width: 720px) { .wrap { padding: 0 1rem; } .cards { grid-template-columns: 1fr; } h1 { font-size: 1.5rem; } }
`;

const SCRIPT = `
(() => {
  const cards = [...document.querySelectorAll('.card')];
  const filter = document.getElementById('filter');
  const issuesBtn = document.getElementById('issues');
  const count = document.getElementById('count');
  const none = document.getElementById('none');
  const apply = () => {
    const q = filter.value.trim().toLowerCase();
    const onlyIssues = issuesBtn && issuesBtn.getAttribute('aria-pressed') === 'true';
    let shown = 0;
    for (const card of cards) {
      const match = card.dataset.search.includes(q) && (!onlyIssues || card.hasAttribute('data-issues'));
      card.hidden = !match;
      if (match) shown++;
    }
    count.textContent = shown === cards.length ? cards.length + (cards.length === 1 ? ' page' : ' pages') : 'Showing ' + shown + ' of ' + cards.length;
    none.style.display = shown === 0 ? 'block' : 'none';
  };
  filter.addEventListener('input', apply);
  if (issuesBtn) issuesBtn.addEventListener('click', () => {
    issuesBtn.setAttribute('aria-pressed', issuesBtn.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
    apply();
  });
  apply();

  // Viewer: full screenshots and videos without leaving the report
  const lb = document.getElementById('lb');
  const view = lb.querySelector('.view');
  const nameEl = lb.querySelector('.where b');
  const subEl = lb.querySelector('.where span');
  const vps = lb.querySelector('.vps');
  const openFile = lb.querySelector('.open-file');
  let current = null;
  let lastFocus = null;
  const visibleCards = () => cards.filter((c) => !c.hidden);
  const sources = (card) => {
    const out = [];
    for (const a of card.querySelectorAll('.files [data-lb-open]')) out.push({ vp: a.dataset.vp, href: a.href, kind: 'image' });
    for (const a of card.querySelectorAll('.files [data-video]')) out.push({ vp: a.dataset.vp, href: a.href, kind: 'video' });
    return out;
  };
  const show = (card, vp, kind) => {
    const all = sources(card);
    const item = all.find((s) => s.vp === vp && s.kind === kind) || all.find((s) => s.kind === kind) || all[0];
    if (!item) return;
    current = { card, vp: item.vp, kind: item.kind };
    nameEl.textContent = card.querySelector('h3').textContent;
    subEl.textContent = card.dataset.title || card.dataset.url;
    openFile.href = item.href;
    view.textContent = '';
    const el = document.createElement(item.kind === 'video' ? 'video' : 'img');
    el.src = item.href;
    if (item.kind === 'video') { el.controls = true; el.autoplay = true; el.loop = true; el.muted = true; el.playsInline = true; }
    else el.alt = card.dataset.url + ' at ' + item.vp + 'px';
    view.appendChild(el);
    view.scrollTop = 0;
    vps.textContent = '';
    for (const s of all) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = (s.kind === 'video' ? '\\u25B6 ' : '') + s.vp + 'px';
      b.setAttribute('aria-pressed', String(s.vp === item.vp && s.kind === item.kind));
      b.addEventListener('click', () => show(card, s.vp, s.kind));
      vps.appendChild(b);
    }
  };
  const open = (card, vp, kind) => {
    lastFocus = document.activeElement;
    lb.classList.add('open');
    document.body.style.overflow = 'hidden';
    show(card, vp, kind);
    lb.querySelector('.close').focus();
  };
  const close = () => {
    lb.classList.remove('open');
    document.body.style.overflow = '';
    view.textContent = '';
    current = null;
    if (lastFocus) lastFocus.focus();
  };
  const step = (delta) => {
    if (!current) return;
    const list = visibleCards();
    const next = list[(list.indexOf(current.card) + delta + list.length) % list.length];
    if (next) show(next, current.vp, 'image');
  };
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('a[data-lb], a[data-lb-open], a[data-video]');
    if (!trigger || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    open(trigger.closest('.card'), trigger.dataset.vp, trigger.hasAttribute('data-video') ? 'video' : 'image');
  });
  lb.querySelector('.close').addEventListener('click', close);
  lb.querySelector('.prev').addEventListener('click', () => step(-1));
  lb.querySelector('.next').addEventListener('click', () => step(1));
  document.addEventListener('keydown', (event) => {
    if (!lb.classList.contains('open')) return;
    if (event.key === 'Escape') close();
    else if (event.key === 'ArrowLeft') step(-1);
    else if (event.key === 'ArrowRight') step(1);
  });
})();
`;

export function renderRunReport(manifest: Manifest, opts: RunReportOptions = {}): string {
  // One card per page, holding all of its viewports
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

  const screenshots = manifest.entries.reduce((n, e) => n + e.files.length, 0);
  const videos = manifest.entries.filter((e) => e.video).length;
  const withIssues = urls.filter((url) => {
    const entries = byUrl.get(url)!;
    const issues = issueCounts(entries);
    return issues.errors + issues.failed + issues.brokenImages > 0 || entries.some((e) => (e.page?.status ?? 200) >= 400);
  }).length;
  const hasFacts = manifest.entries.some((e) => e.page && Object.keys(e.page).length > 0);
  // One load time per page: the main viewport's
  const loadTimes = urls
    .map((url) => [...byUrl.get(url)!].sort((a, b) => b.viewport - a.viewport)[0].page?.loadMs)
    .filter((ms): ms is number => typeof ms === 'number');
  const medianLoad = median(loadTimes);

  const stats = [
    `<li><strong>${urls.length.toLocaleString('en-US')}</strong><span>page${urls.length === 1 ? '' : 's'}</span></li>`,
    `<li><strong>${screenshots.toLocaleString('en-US')}</strong><span>screenshot${screenshots === 1 ? '' : 's'}</span></li>`,
    `<li><strong>${viewports.length}</strong><span>viewport${viewports.length === 1 ? '' : 's'}: ${viewports.map((v) => `${v}px`).join(', ')}</span></li>`,
  ];
  if (videos > 0) stats.push(`<li><strong>${videos}</strong><span>scroll video${videos === 1 ? '' : 's'}</span></li>`);
  if (medianLoad !== null) stats.push(`<li><strong>${medianLoad.toLocaleString('en-US')} ms</strong><span>median load time</span></li>`);
  if (hasFacts) {
    stats.push(`<li class="${withIssues > 0 ? 'flag' : ''}"><strong>${withIssues}</strong><span>page${withIssues === 1 ? '' : 's'} with issues</span></li>`);
  }
  if (failed.length > 0) stats.push(`<li class="bad"><strong>${failed.length}</strong><span>failed to capture</span></li>`);

  const cards = urls.map((url) => card(url, byUrl.get(url)!, showHost, opts));

  const failedSection =
    failed.length === 0
      ? ''
      : `<section class="failed"><h2>Failed (${failed.length})</h2>
<ul>${failed
          .map((f) => `<li><span class="url">${esc(f.url)}</span> <span class="dim">${f.viewport}px</span> <span class="why">${esc(f.error)}</span></li>`)
          .join('')}</ul></section>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spinneret capture: ${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="top"><div class="wrap">
<p class="brand"><i></i>Spinneret capture report</p>
<h1>${esc(title)}</h1>
<p class="when">Captured ${esc(when(manifest.capturedAt))}</p>
<ul class="stats">
  ${stats.join('\n  ')}
</ul>
</div></div>
<div class="bar"><div class="wrap">
  <input id="filter" type="search" placeholder="Filter by address or title…" aria-label="Filter pages by address or title">
  ${withIssues > 0 ? `<button id="issues" class="pill" type="button" aria-pressed="false">Issues only (${withIssues})</button>` : ''}
  ${opts.pdfFile ? `<a class="pill link" href="${esc(link(opts.pdfFile))}">Open the PDF</a>` : ''}
  <span id="count" aria-live="polite"></span>
</div></div>
<main class="wrap">
<div class="cards">
${cards.join('\n')}
</div>
<p id="none">No pages match.</p>
${failedSection}
</main>
<footer><div class="wrap">Click a preview to open the full screenshot. Use the arrow keys to move between pages and Esc to close. Everything here is stored in this folder.</div></footer>
<div id="lb" role="dialog" aria-modal="true" aria-label="Screenshot viewer">
  <header>
    <button class="prev" type="button" aria-label="Previous page">&#8592;</button>
    <button class="next" type="button" aria-label="Next page">&#8594;</button>
    <div class="where"><b></b><span></span></div>
    <div class="vps"></div>
    <a class="open-file" href="#" target="_blank" rel="noopener">Open file</a>
    <button class="close" type="button" aria-label="Close viewer">&#10005;</button>
  </header>
  <div class="view"></div>
</div>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

/**
 * Builds a small JPEG of the top of a screenshot, sized for the slot it fills:
 * a wide frame, or a tall phone frame for narrow viewports.
 */
export async function makeThumbnail(image: Buffer, viewport = 1280): Promise<Buffer> {
  const [width, maxHeight] = viewport < PHONE_MAX_WIDTH ? PHONE_THUMB : WIDE_THUMB;
  const { data, info } = await sharp(image)
    .resize({ width, withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
  const cropped =
    info.height > maxHeight ? sharp(data).extract({ left: 0, top: 0, width: info.width, height: maxHeight }) : sharp(data);
  return cropped.flatten({ background: '#ffffff' }).jpeg({ quality: 84 }).toBuffer();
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
      await writeFile(target, await makeThumbnail(await readFile(join(outputDir, file)), entry.viewport));
      thumbs.set(file, thumbPath);
    } catch {
      // The report links the full screenshot for this one instead
    }
  }

  const html = renderRunReport(manifest, { pdfFile: opts.pdfFile, thumbFor: (file) => thumbs.get(file) });
  await writeFile(join(outputDir, REPORT_FILENAME), html, 'utf8');
  return REPORT_FILENAME;
}

// Renders a run comparison as one self-contained HTML page: a card per page
// showing the area that changed, before and after, and a viewer with side by
// side, slider and highlight modes. It makes no network requests.

import { join, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DiffResult, PageDiff, PageStatus } from './diff.js';
import { esc, when } from './report-shared.js';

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

function pagePath(url: string, showHost: boolean): string {
  try {
    const parsed = new URL(url);
    return (showHost ? parsed.host : '') + parsed.pathname;
  } catch {
    return url;
  }
}

const STATUS_LABEL: Record<PageStatus, string> = { changed: 'Changed', added: 'Added', removed: 'Removed', unchanged: 'Unchanged' };

/** One thing the viewer can show: a viewport of a page, or one part of it. */
interface Variant {
  label: string;
  status: PageStatus;
  note: string;
  before: string | null;
  after: string | null;
  diff: string | null;
  width: number;
  height: number;
  beforeWidth: number;
  afterWidth: number;
  regions: { x: number; y: number; width: number; height: number }[];
}

function variantsOf(page: PageDiff, result: DiffResult): Variant[] {
  const href = (dir: string, file: string | undefined) => (file ? linkTo(result.reportDir, join(dir, file)) : null);
  const parts = Math.max(page.before.length, page.after.length);
  const out: Variant[] = [];

  for (let i = 0; i < parts; i++) {
    const size = page.sizes[i] ?? null;
    const regions = page.regions[i] ?? [];
    const partLabel = parts > 1 ? ` · part ${i + 1}` : '';
    let note: string;
    if (page.status === 'added' || page.status === 'removed') note = STATUS_LABEL[page.status].toLowerCase();
    else if (page.diffs[i]) note = `${percent(page.ratio)}${regions.length > 0 ? `, ${regions.length} area${regions.length === 1 ? '' : 's'}` : ''}`;
    else note = page.status === 'changed' && !page.visualChange ? 'looks the same' : 'no change';

    out.push({
      label: `${page.viewport}px${partLabel}`,
      status: page.status === 'changed' && !page.diffs[i] && page.visualChange ? 'unchanged' : page.status,
      note,
      before: href(result.oldDir, page.before[i]),
      after: href(result.newDir, page.after[i]),
      diff: page.diffs[i] ? encodeURIComponent(page.diffs[i]!) : null,
      width: size?.width ?? 0,
      height: size?.height ?? 0,
      beforeWidth: size?.before.width ?? 0,
      afterWidth: size?.after.width ?? 0,
      regions: regions.map(({ x, y, width, height }) => ({ x, y, width, height })),
    });
  }
  return out;
}

function cardStatus(pages: PageDiff[]): PageStatus {
  if (pages.some((p) => p.status === 'changed')) return 'changed';
  if (pages.every((p) => p.status === 'added')) return 'added';
  if (pages.every((p) => p.status === 'removed')) return 'removed';
  if (pages.every((p) => p.status === 'unchanged')) return 'unchanged';
  return 'changed';
}

/** The fail conditions that were asked for: which were hit, or that all passed. */
function checksBlock(result: DiffResult, showHost: boolean): string {
  if (!result.checks) return '';
  const { failures } = result.checks;
  if (failures.length === 0) return '<section class="checks ok"><h2>All checks passed</h2></section>';
  const items = failures
    .map(
      (f) =>
        `<li><b>${esc(f.rule)}</b> ${f.url ? `<code>${esc(pagePath(f.url, showHost))}</code> ` : ''}${esc(f.message)}</li>`,
    )
    .join('');
  return `<section class="checks"><h2>${failures.length} check${failures.length === 1 ? '' : 's'} failed</h2><ul>${items}</ul></section>`;
}

function card(url: string, pages: PageDiff[], result: DiffResult, showHost: boolean): string {
  const status = cardStatus(pages);
  const title = pages.map((p) => p.title).find((t) => t);
  const sorted = [...pages].sort((a, b) => b.viewport - a.viewport);

  // Preview the widest viewport that shows a change: it is the easiest to recognise
  const lead = sorted.find((p) => p.focus);
  let stage: string;
  if (lead?.focus) {
    stage = `<div class="stage two">
    <figure><figcaption>Before</figcaption><img loading="lazy" src="${esc(encodeURIComponent(lead.focus.before))}" alt="The changed area before, at ${lead.viewport}px"></figure>
    <figure><figcaption>After</figcaption><img loading="lazy" src="${esc(encodeURIComponent(lead.focus.after))}" alt="The changed area after, at ${lead.viewport}px"></figure>
  </div>`;
  } else {
    const withThumb = sorted.find((p) => p.thumb);
    stage = withThumb?.thumb
      ? `<div class="stage one"><figure><img loading="lazy" src="${esc(encodeURIComponent(withThumb.thumb))}" alt="${esc(url)} at ${withThumb.viewport}px"></figure></div>`
      : `<div class="stage none"><p>The screenshots are identical. What changed is listed below.</p></div>`;
  }

  const buttons = sorted
    .flatMap((page) => variantsOf(page, result))
    .map(
      (v) =>
        `<button type="button" class="vp ${v.status}" data-variant="${esc(JSON.stringify(v))}"><b>${esc(v.label)}</b> ${esc(v.note)}</button>`,
    )
    .join('');

  // The same content change shows up at every viewport: list it once
  const seen = new Set<string>();
  const facts = sorted
    .flatMap((p) => p.factChanges)
    .filter((c) => {
      const key = `${c.field}|${c.before}|${c.after}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const factList =
    facts.length === 0
      ? ''
      : `<ul class="facts">${facts
          .map(
            (c) =>
              `<li class="${c.kind}${c.kind === 'issue' ? (Number(c.after) > Number(c.before) ? ' worse' : ' better') : ''}"><span>${esc(c.label)}</span><div><del>${esc(c.before)}</del><b aria-hidden="true">&#8594;</b><ins>${esc(c.after)}</ins></div></li>`,
          )
          .join('')}</ul>`;

  const sizeNote = sorted.some((p) => p.sizeChanged) ? '<li class="info-chip">page size changed</li>' : '';
  const search = `${url} ${title ?? ''}`.toLowerCase();

  return `<article class="card ${status}" data-status="${status}" data-search="${esc(search)}" data-url="${esc(url)}" data-title="${esc(title ?? '')}">
  ${stage}
  <div class="meta">
    <ul class="chips"><li class="status ${status}">${STATUS_LABEL[status]}</li>${sizeNote}</ul>
    <h3><a class="url" href="${esc(url)}">${esc(pagePath(url, showHost))}</a></h3>
    ${title ? `<p class="page-title">${esc(title)}</p>` : ''}
    <div class="vps">${buttons}</div>
    ${factList}
  </div>
</article>`;
}

const CSS = `
:root { color-scheme: light dark;
  --bg: #f4f4f1; --panel: #ffffff; --raised: #f8f8f6; --text: #1b1b1f; --muted: #62626a; --line: #e0e0da;
  --accent: #0b7c8c; --gold: #a0721b;
  --changed: #92570a; --changed-bg: #fdefc8; --added: #13703f; --added-bg: #dcf5e6; --removed: #b3261e; --removed-bg: #fde0de; --same: #55555d; --same-bg: #ebebe7;
  --shadow: 0 1px 2px rgba(0,0,0,.06), 0 8px 24px rgba(0,0,0,.06); }
@media (prefers-color-scheme: dark) { :root {
  --bg: #0c0c0f; --panel: #15151a; --raised: #1c1c22; --text: #ecebe8; --muted: #a09e99; --line: #2a2a31;
  --accent: #6fdcea; --gold: #d9a84e;
  --changed: #f5c561; --changed-bg: #3a2c08; --added: #5ee0a0; --added-bg: #0f2e1f; --removed: #ff8a80; --removed-bg: #3b1513; --same: #b4b4b8; --same-bg: #26262c;
  --shadow: 0 1px 2px rgba(0,0,0,.4), 0 12px 32px rgba(0,0,0,.35); } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
a { color: inherit; }
.wrap { max-width: 1480px; margin: 0 auto; padding: 0 2rem; }
.top { border-bottom: 1px solid var(--line); background: var(--panel); }
.top .wrap { padding-top: 2rem; padding-bottom: 1.75rem; }
.brand { display: flex; align-items: center; gap: .5rem; font-size: .75rem; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--accent); margin: 0 0 .5rem; }
.brand i { width: 8px; height: 8px; border-radius: 50%; background: var(--gold); display: inline-block; }
h1 { font-size: 2rem; line-height: 1.15; letter-spacing: -.02em; margin: 0; overflow-wrap: anywhere; }
.runs { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem .75rem; margin: .5rem 0 0; color: var(--muted); }
.runs b { color: var(--text); font-weight: 600; }
.runs .arrow { color: var(--gold); font-weight: 700; }
.verdict { margin: 1.25rem 0 0; font-size: 1.15rem; font-weight: 650; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr)); gap: .75rem; margin: 1rem 0 0; padding: 0; list-style: none; }
.stats li { background: var(--raised); border: 1px solid var(--line); border-radius: 10px; padding: .85rem 1rem; }
.stats strong { display: block; font-size: 1.7rem; line-height: 1.15; letter-spacing: -.02em; }
.stats span { color: var(--muted); font-size: .85rem; }
.stats .changed strong { color: var(--changed); } .stats .added strong { color: var(--added); } .stats .removed strong { color: var(--removed); }
.rule { color: var(--muted); font-size: .85rem; margin: .9rem 0 0; }
.checks { margin: 1.25rem 0 0; padding: .9rem 1.1rem; border-radius: 10px; border: 1px solid var(--removed); background: var(--removed-bg); }
.checks.ok { border-color: var(--added); background: var(--added-bg); }
.checks h2 { margin: 0; font-size: 1rem; }
.checks ul { margin: .6rem 0 0; padding: 0; list-style: none; display: grid; gap: .35rem; font-size: .9rem; }
.checks li b { display: inline-block; min-width: 6.5rem; color: var(--removed); font-weight: 650; }
.checks li code { font-family: ui-monospace, Consolas, monospace; }

.bar { position: sticky; top: 0; z-index: 5; background: color-mix(in srgb, var(--bg) 88%, transparent); backdrop-filter: blur(10px); border-bottom: 1px solid var(--line); }
.bar .wrap { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; padding-top: .75rem; padding-bottom: .75rem; }
.bar input[type=search] { flex: 1 1 16rem; max-width: 26rem; min-width: 0; height: 2.5rem; padding: 0 .85rem; margin-right: .25rem; font: inherit; color: var(--text); background: var(--panel); border: 1px solid var(--line); border-radius: 8px; }
.pill { height: 2.5rem; padding: 0 .9rem; font: inherit; font-weight: 600; color: var(--muted); background: var(--panel); border: 1px solid var(--line); border-radius: 8px; cursor: pointer; }
.pill[aria-pressed=true] { color: var(--text); border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
#count { color: var(--muted); margin-left: auto; font-size: .9rem; }

.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(30rem, 1fr)); gap: 1.25rem; padding: 1.5rem 0 2rem; align-items: start; }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; box-shadow: var(--shadow); }
.card[hidden] { display: none; }
.stage { background: var(--raised); border-bottom: 1px solid var(--line); padding: 1rem; cursor: zoom-in; }
.stage.two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .75rem; }
.stage figure { margin: 0; min-width: 0; }
.stage figcaption { font-size: .72rem; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); margin-bottom: .4rem; }
.stage img { display: block; width: 100%; height: auto; max-height: 300px; object-fit: cover; object-position: top center; border: 1px solid var(--line); border-radius: 6px; background: #fff; }
.stage.one img { max-height: 320px; }
.stage.one figure { max-width: 70%; margin: 0 auto; }
.stage.none { cursor: default; color: var(--muted); text-align: center; padding: 2.25rem 1.5rem; }
.stage.none p { margin: 0; }
.meta { padding: 1rem 1.1rem 1.1rem; }
.chips { display: flex; flex-wrap: wrap; gap: .35rem; margin: 0 0 .5rem; padding: 0; list-style: none; }
.chips li { font-size: .75rem; font-weight: 700; padding: .12rem .6rem; border-radius: 999px; }
.status.changed { color: var(--changed); background: var(--changed-bg); } .status.added { color: var(--added); background: var(--added-bg); }
.status.removed { color: var(--removed); background: var(--removed-bg); } .status.unchanged { color: var(--same); background: var(--same-bg); }
.info-chip { color: var(--muted); background: var(--raised); border: 1px solid var(--line); }
.meta h3 { margin: 0; font-size: 1rem; font-weight: 650; overflow-wrap: anywhere; }
.meta h3 a { text-decoration: none; } .meta h3 a:hover { color: var(--accent); text-decoration: underline; }
.page-title { margin: .15rem 0 0; color: var(--muted); font-size: .9rem; overflow-wrap: anywhere; }
.vps { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .8rem; }
.vp { font: inherit; font-size: .85rem; color: var(--muted); background: var(--raised); border: 1px solid var(--line); border-radius: 8px; padding: .35rem .7rem; cursor: pointer; }
.vp b { color: var(--text); font-weight: 650; }
.vp:hover { border-color: var(--accent); }
.vp.changed { border-color: color-mix(in srgb, var(--changed) 50%, var(--line)); }
.facts { list-style: none; margin: .9rem 0 0; padding: .7rem 0 0; border-top: 1px solid var(--line); display: grid; gap: .35rem; font-size: .88rem; }
.facts li { display: grid; grid-template-columns: 8rem minmax(0, 1fr); gap: .1rem .75rem; align-items: start; }
.facts span { color: var(--muted); }
.facts div { display: flex; flex-wrap: wrap; align-items: baseline; gap: .25rem .45rem; min-width: 0; }
.facts div b { color: var(--muted); font-weight: 400; }
.facts del, .facts ins { text-decoration: none; overflow-wrap: anywhere; border-radius: 4px; padding: 0 .4rem; min-width: 0; }
.facts del { background: var(--removed-bg); color: var(--removed); }
.facts ins { background: var(--added-bg); color: var(--added); }
/* For error counts, colour says whether things got better or worse */
.facts .issue del { background: var(--same-bg); color: var(--same); }
.facts .worse ins { background: var(--removed-bg); color: var(--removed); }
#none { display: none; color: var(--muted); padding: 1rem 0 2rem; }
.same { padding-bottom: 3rem; }
.same details { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: .75rem 1rem; }
.same summary { cursor: pointer; font-weight: 600; }
.same ul { margin: .75rem 0 0; padding-left: 1.2rem; columns: 22rem; }
.same li { overflow-wrap: anywhere; break-inside: avoid; }
footer { border-top: 1px solid var(--line); color: var(--muted); font-size: .85rem; }
footer .wrap { padding-top: 1rem; padding-bottom: 1.5rem; }

/* Compare viewer */
#lb { position: fixed; inset: 0; z-index: 20; display: none; flex-direction: column; background: rgba(8,8,10,.96); color: #ecebe8; }
#lb.open { display: flex; }
#lb header { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .75rem; padding: .7rem 1rem; border-bottom: 1px solid #2a2a31; }
#lb .where { min-width: 0; flex: 1 1 12rem; }
#lb .where b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#lb .where span { color: #a09e99; font-size: .85rem; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#lb button, #lb .open-file { height: 2.3rem; min-width: 2.3rem; padding: 0 .75rem; font: inherit; font-size: .9rem; font-weight: 600; color: #ecebe8; background: #1c1c22; border: 1px solid #34343c; border-radius: 8px; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; justify-content: center; white-space: nowrap; }
#lb button:hover, #lb .open-file:hover { border-color: #6fdcea; }
#lb button[aria-pressed=true] { background: #12313a; border-color: #6fdcea; color: #6fdcea; }
#lb button:disabled { opacity: .4; cursor: default; }
#lb .group { display: flex; flex-wrap: wrap; gap: .3rem; }
#lb .tools { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .75rem; padding: .55rem 1rem; border-bottom: 1px solid #2a2a31; font-size: .9rem; color: #a09e99; }
#lb .tools label { display: inline-flex; align-items: center; gap: .4rem; cursor: pointer; }
#lb .tools input[type=range] { width: min(26rem, 50vw); accent-color: #6fdcea; }
#lb .view { flex: 1; overflow: auto; padding: 1.25rem; }
.sbs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; align-items: start; max-width: 1800px; margin: 0 auto; }
.sbs h4 { margin: 0 0 .5rem; font-size: .72rem; letter-spacing: .1em; text-transform: uppercase; color: #a09e99; position: sticky; top: -1.25rem; background: rgba(8,8,10,.96); padding: .35rem 0; z-index: 2; }
.canvas { position: relative; width: 100%; margin: 0 auto; background: #2a2a31; border-radius: 6px; overflow: hidden; box-shadow: 0 10px 40px rgba(0,0,0,.6); }
.canvas img { position: absolute; top: 0; left: 0; height: auto; display: block; background: #fff; }
.canvas .clip { position: absolute; inset: 0; clip-path: inset(0 calc(100% - var(--p, 50%)) 0 0); }
.canvas .handle { position: absolute; top: 0; bottom: 0; left: var(--p, 50%); width: 2px; margin-left: -1px; background: #d9a84e; pointer-events: none; z-index: 3; }
.canvas .handle::after { content: "\\2194"; position: sticky; top: 45vh; display: flex; align-items: center; justify-content: center; width: 2.2rem; height: 2.2rem; margin-left: -1.1rem; border-radius: 50%; background: #d9a84e; color: #16130a; font-weight: 700; }
.canvas.swipe { cursor: ew-resize; touch-action: pan-y; }
.canvas .tag { position: absolute; top: .5rem; z-index: 3; font-size: .7rem; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; background: rgba(8,8,10,.8); color: #ecebe8; padding: .15rem .5rem; border-radius: 4px; pointer-events: none; }
.canvas .tag.l { left: .5rem; } .canvas .tag.r { right: .5rem; }
.box { position: absolute; border: 2px solid #e6005a; border-radius: 4px; box-shadow: 0 0 0 1px rgba(255,255,255,.7), 0 0 0 9999px rgba(8,8,10,0); pointer-events: none; z-index: 2; }
.box i { position: absolute; top: -1.35rem; left: -2px; font-style: normal; font-size: .7rem; font-weight: 700; background: #e6005a; color: #fff; padding: 0 .35rem; border-radius: 3px; line-height: 1.3rem; }
.box.flash { animation: flash 1s ease; }
@keyframes flash { 0%, 100% { box-shadow: 0 0 0 1px rgba(255,255,255,.7); } 40% { box-shadow: 0 0 0 1px rgba(255,255,255,.7), 0 0 0 10px rgba(230,0,90,.35); } }
.hide-boxes .box { display: none; }
.solo { max-width: 1500px; margin: 0 auto; }
.empty { color: #a09e99; text-align: center; padding: 3rem 1rem; }
@media (max-width: 760px) { .wrap { padding: 0 1rem; } .cards { grid-template-columns: 1fr; } .sbs { grid-template-columns: 1fr; } h1 { font-size: 1.5rem; } }
@media (prefers-reduced-motion: reduce) { .box.flash { animation: none; } }
`;

const SCRIPT = `
(() => {
  const cards = [...document.querySelectorAll('.card')];
  const filter = document.getElementById('filter');
  const pills = [...document.querySelectorAll('.pill[data-status]')];
  const count = document.getElementById('count');
  const none = document.getElementById('none');
  let wanted = 'all';
  const apply = () => {
    const q = filter.value.trim().toLowerCase();
    let shown = 0;
    for (const card of cards) {
      const match = card.dataset.search.includes(q) && (wanted === 'all' || card.dataset.status === wanted);
      card.hidden = !match;
      if (match) shown++;
    }
    count.textContent = shown === cards.length ? cards.length + (cards.length === 1 ? ' page differs' : ' pages differ') : 'Showing ' + shown + ' of ' + cards.length;
    none.style.display = shown === 0 && cards.length > 0 ? 'block' : 'none';
  };
  filter.addEventListener('input', apply);
  for (const pill of pills) pill.addEventListener('click', () => {
    wanted = pill.dataset.status;
    for (const p of pills) p.setAttribute('aria-pressed', String(p === pill));
    apply();
  });
  apply();

  // ---- Compare viewer
  const lb = document.getElementById('lb');
  const view = lb.querySelector('.view');
  const nameEl = lb.querySelector('.where b');
  const subEl = lb.querySelector('.where span');
  const vpGroup = lb.querySelector('.vp-group');
  const modeButtons = [...lb.querySelectorAll('[data-mode]')];
  const slider = lb.querySelector('#swipe');
  const sliderWrap = lb.querySelector('.swipe-tool');
  const boxesToggle = lb.querySelector('#boxes');
  const nextChange = lb.querySelector('.next-change');
  const openFile = lb.querySelector('.open-file');
  let state = null;
  let lastFocus = null;
  let mode = 'side';
  let regionIndex = -1;

  const variantsOf = (card) => [...card.querySelectorAll('.vp')].map((b) => JSON.parse(b.dataset.variant));
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };

  // Both images sit on one canvas the size of the larger, so they line up
  const canvas = (v, layers, withBoxes) => {
    const c = el('div', 'canvas');
    const w = v.width || 1280, h = v.height || 800;
    c.style.maxWidth = w + 'px';
    c.style.aspectRatio = w + ' / ' + h;
    for (const layer of layers) c.appendChild(layer);
    if (withBoxes) v.regions.forEach((r, i) => {
      const box = el('div', 'box');
      const pad = 8;
      const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad);
      const bw = Math.min(w, r.x + r.width + pad) - x, bh = Math.min(h, r.y + r.height + pad) - y;
      box.style.left = (x / w * 100) + '%'; box.style.top = (y / h * 100) + '%';
      box.style.width = (bw / w * 100) + '%'; box.style.height = (bh / h * 100) + '%';
      box.appendChild(el('i', '', String(i + 1)));
      c.appendChild(box);
    });
    return c;
  };
  const image = (src, widthPx, v, alt) => {
    const img = el('img');
    img.src = src; img.alt = alt;
    // Otherwise pressing on a screenshot and moving starts the browser's own
    // image drag, and the slider stops following the pointer.
    img.draggable = false;
    img.style.width = ((widthPx || v.width || 1) / (v.width || widthPx || 1) * 100) + '%';
    return img;
  };

  const render = () => {
    const v = state.variants[state.index];
    const both = Boolean(v.before && v.after);
    if (!both) mode = v.after ? 'after' : 'before';
    else if (mode === 'highlight' && !v.diff) mode = 'side';
    for (const b of modeButtons) {
      const m = b.dataset.mode;
      b.disabled = (m === 'side' || m === 'swipe') ? !both : m === 'highlight' ? !v.diff : m === 'before' ? !v.before : !v.after;
      b.setAttribute('aria-pressed', String(m === mode));
    }
    sliderWrap.hidden = mode !== 'swipe';
    nextChange.disabled = v.regions.length === 0;
    nextChange.textContent = v.regions.length ? 'Next change (' + v.regions.length + ')' : 'No marked areas';
    openFile.href = (mode === 'before' ? v.before : mode === 'highlight' ? v.diff : v.after) || v.before || '#';
    view.textContent = '';
    view.classList.toggle('hide-boxes', !boxesToggle.checked);
    const url = state.card.dataset.url;

    if (mode === 'side') {
      const grid = el('div', 'sbs');
      const left = el('div'); left.appendChild(el('h4', '', 'Before')); left.appendChild(canvas(v, [image(v.before, v.beforeWidth, v, url + ' before')], true));
      const right = el('div'); right.appendChild(el('h4', '', 'After')); right.appendChild(canvas(v, [image(v.after, v.afterWidth, v, url + ' after')], true));
      grid.appendChild(left); grid.appendChild(right);
      view.appendChild(grid);
    } else if (mode === 'swipe') {
      const clip = el('div', 'clip');
      clip.appendChild(image(v.before, v.beforeWidth, v, url + ' before'));
      const c = canvas(v, [image(v.after, v.afterWidth, v, url + ' after'), clip, el('div', 'handle'), el('span', 'tag l', 'Before'), el('span', 'tag r', 'After')], true);
      c.classList.add('swipe');
      c.style.setProperty('--p', slider.value + '%');
      const drag = (event) => {
        const rect = c.getBoundingClientRect();
        const p = Math.max(0, Math.min(100, (event.clientX - rect.left) / rect.width * 100));
        slider.value = String(p);
        c.style.setProperty('--p', p + '%');
      };
      c.addEventListener('pointerdown', (event) => { c.setPointerCapture(event.pointerId); drag(event); });
      c.addEventListener('pointermove', (event) => { if (event.buttons) drag(event); });
      const holder = el('div', 'solo'); holder.appendChild(c);
      view.appendChild(holder);
    } else {
      const src = mode === 'before' ? v.before : mode === 'highlight' ? v.diff : v.after;
      const holder = el('div', 'solo');
      if (!src) holder.appendChild(el('p', 'empty', 'Nothing to show for this view.'));
      else {
        const widthPx = mode === 'before' ? v.beforeWidth : mode === 'highlight' ? v.width : v.afterWidth;
        if (v.width) holder.appendChild(canvas(v, [image(src, widthPx, v, url + ' ' + mode)], mode !== 'highlight'));
        else { const img = el('img'); img.src = src; img.alt = url; img.style.maxWidth = '100%'; img.style.borderRadius = '6px'; holder.appendChild(img); holder.style.textAlign = 'center'; }
      }
      view.appendChild(holder);
    }

    vpGroup.textContent = '';
    state.variants.forEach((variant, i) => {
      const b = el('button', '', variant.label);
      b.type = 'button';
      b.title = variant.note;
      b.setAttribute('aria-pressed', String(i === state.index));
      b.addEventListener('click', () => { state.index = i; regionIndex = -1; render(); view.scrollTop = 0; });
      vpGroup.appendChild(b);
    });
  };

  const show = (card, index) => {
    const variants = variantsOf(card);
    if (variants.length === 0) return;
    state = { card, variants, index: Math.max(0, Math.min(index, variants.length - 1)) };
    regionIndex = -1;
    nameEl.textContent = card.querySelector('h3').textContent;
    subEl.textContent = card.dataset.title || card.dataset.url;
    render();
    view.scrollTop = 0;
  };
  const open = (card, index) => {
    lastFocus = document.activeElement;
    lb.classList.add('open');
    document.body.style.overflow = 'hidden';
    show(card, index);
    lb.querySelector('.close').focus();
  };
  const close = () => {
    lb.classList.remove('open');
    document.body.style.overflow = '';
    view.textContent = '';
    state = null;
    if (lastFocus) lastFocus.focus();
  };
  const step = (delta) => {
    if (!state) return;
    const list = cards.filter((c) => !c.hidden);
    const next = list[(list.indexOf(state.card) + delta + list.length) % list.length];
    if (next) show(next, state.index);
  };
  // Open on the viewport with the most change
  const leadIndex = (card) => {
    const variants = variantsOf(card);
    const i = variants.findIndex((v) => v.diff);
    return i === -1 ? 0 : i;
  };
  const jump = () => {
    const boxes = [...view.querySelectorAll('.canvas:last-of-type .box, .solo .box')];
    const set = boxes.length ? boxes : [...view.querySelectorAll('.box')];
    const v = state.variants[state.index];
    if (!v.regions.length || !set.length) return;
    regionIndex = (regionIndex + 1) % v.regions.length;
    const target = set[regionIndex % set.length];
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    for (const box of view.querySelectorAll('.box')) if (box.firstChild.textContent === String(regionIndex + 1)) { box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash'); }
  };

  document.addEventListener('click', (event) => {
    const button = event.target.closest('.vp');
    if (button) { const card = button.closest('.card'); open(card, [...card.querySelectorAll('.vp')].indexOf(button)); return; }
    const stage = event.target.closest('.stage');
    if (stage && !stage.classList.contains('none')) { const card = stage.closest('.card'); open(card, leadIndex(card)); }
  });
  for (const b of modeButtons) b.addEventListener('click', () => { mode = b.dataset.mode; render(); });
  slider.addEventListener('input', () => { const c = view.querySelector('.canvas.swipe'); if (c) c.style.setProperty('--p', slider.value + '%'); });
  boxesToggle.addEventListener('change', () => view.classList.toggle('hide-boxes', !boxesToggle.checked));
  nextChange.addEventListener('click', jump);
  lb.querySelector('.close').addEventListener('click', close);
  lb.querySelector('.prev').addEventListener('click', () => step(-1));
  lb.querySelector('.next').addEventListener('click', () => step(1));
  document.addEventListener('keydown', (event) => {
    if (!lb.classList.contains('open')) return;
    const key = event.key;
    // On the slider the arrow keys move it; every other key still works
    const onSlider = event.target === slider;
    if (key === 'Escape') close();
    else if (key === 'ArrowLeft') { if (!onSlider) step(-1); }
    else if (key === 'ArrowRight') { if (!onSlider) step(1); }
    else if (key === 'n' || key === 'N') jump();
    else if (['1', '2', '3', '4', '5'].includes(key)) { const b = modeButtons[Number(key) - 1]; if (b && !b.disabled) { mode = b.dataset.mode; render(); } }
  });
})();
`;

export function renderDiffReport(result: DiffResult, names: { oldName: string; newName: string }): string {
  // One card per page, holding each of its viewports
  const byUrl = new Map<string, PageDiff[]>();
  for (const page of result.pages) {
    const list = byUrl.get(page.url) ?? [];
    list.push(page);
    byUrl.set(page.url, list);
  }

  const hosts = new Set<string>();
  for (const url of byUrl.keys()) {
    try {
      hosts.add(new URL(url).host);
    } catch {
      // Listed by its raw text instead
    }
  }
  // Two runs paired by path are one site seen on two hosts: name it by the
  // newer host and leave hosts out of the page list
  let newHost = '';
  if (result.matchedBy === 'path') {
    const fromNewRun = result.pages.find((p) => p.after.length > 0);
    try {
      newHost = fromNewRun ? new URL(fromNewRun.url).host : '';
    } catch {
      // Falls back to counting hosts below
    }
  }
  const showHost = hosts.size > 1 && !newHost;
  const siteName = newHost || (hosts.size === 1 ? [...hosts][0] : hosts.size === 0 ? 'Comparison' : `${hosts.size} sites`);

  const groups = [...byUrl.entries()].map(([url, pages]) => ({ url, pages, status: cardStatus(pages) }));
  const tally: Record<PageStatus, number> = { changed: 0, added: 0, removed: 0, unchanged: 0 };
  for (const group of groups) tally[group.status]++;

  // Biggest change first, then added, then removed
  const order: Record<PageStatus, number> = { changed: 0, added: 1, removed: 2, unchanged: 3 };
  const differing = groups
    .filter((g) => g.status !== 'unchanged')
    .sort(
      (a, b) =>
        order[a.status] - order[b.status] ||
        Math.max(...b.pages.map((p) => p.ratio)) - Math.max(...a.pages.map((p) => p.ratio)) ||
        a.url.localeCompare(b.url),
    );
  const same = groups.filter((g) => g.status === 'unchanged').sort((a, b) => a.url.localeCompare(b.url));

  const total = groups.length;
  const verdict =
    differing.length === 0
      ? 'No differences found.'
      : `${differing.length} of ${total} page${total === 1 ? '' : 's'} differ${differing.length === 1 ? 's' : ''}.`;

  const pill = (status: string, label: string, n: number, pressed = false) =>
    n > 0 || status === 'all'
      ? `<button class="pill" type="button" data-status="${status}" aria-pressed="${pressed}">${label}${status === 'all' ? '' : ` (${n})`}</button>`
      : '';

  const rule = `A page counts as changed when more than ${result.minPixels} pixels differ${
    result.threshold > 0 ? ` and more than ${esc(percent(result.threshold))} of the page` : ''
  }, its size changed, or its recorded title, heading, status or errors changed.`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spinneret comparison: ${esc(names.oldName)} → ${esc(names.newName)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="top"><div class="wrap">
<p class="brand"><i></i>Spinneret comparison report</p>
<h1>${esc(siteName)}</h1>
<p class="runs"><span><b>${esc(names.oldName)}</b> ${esc(when(result.oldCapturedAt))}</span><span class="arrow" aria-label="compared with">&#8594;</span><span><b>${esc(names.newName)}</b> ${esc(when(result.newCapturedAt))}</span></p>
<p class="verdict">${esc(verdict)}</p>
<ul class="stats">
  <li class="changed"><strong>${tally.changed}</strong><span>changed</span></li>
  <li class="added"><strong>${tally.added}</strong><span>added</span></li>
  <li class="removed"><strong>${tally.removed}</strong><span>removed</span></li>
  <li><strong>${tally.unchanged}</strong><span>unchanged</span></li>
</ul>
<p class="rule">${rule}</p>
${checksBlock(result, showHost)}
</div></div>
<div class="bar"><div class="wrap">
  <input id="filter" type="search" placeholder="Filter by address or title…" aria-label="Filter pages by address or title">
  ${pill('all', 'All', differing.length, true)}${pill('changed', 'Changed', tally.changed)}${pill('added', 'Added', tally.added)}${pill('removed', 'Removed', tally.removed)}
  <span id="count" aria-live="polite"></span>
</div></div>
<main class="wrap">
<div class="cards">
${differing.map((g) => card(g.url, g.pages, result, showHost)).join('\n')}
</div>
<p id="none">No pages match.</p>
${
  same.length === 0
    ? ''
    : `<section class="same"><details><summary>${same.length} unchanged page${same.length === 1 ? '' : 's'}</summary>
<ul>${same.map((g) => `<li>${esc(pagePath(g.url, showHost))}</li>`).join('')}</ul></details></section>`
}
</main>
<footer><div class="wrap">Click a card to compare. In the viewer: 1 to 5 switch view, N jumps to the next change, arrow keys move between pages, Esc closes. Screenshots are read from the two run folders, so keep them alongside this report.</div></footer>
<div id="lb" role="dialog" aria-modal="true" aria-label="Compare viewer">
  <header>
    <button class="prev" type="button" aria-label="Previous page">&#8592;</button>
    <button class="next" type="button" aria-label="Next page">&#8594;</button>
    <div class="where"><b></b><span></span></div>
    <div class="group vp-group" role="group" aria-label="Viewport"></div>
    <a class="open-file" href="#" target="_blank" rel="noopener">Open file</a>
    <button class="close" type="button" aria-label="Close viewer">&#10005;</button>
  </header>
  <div class="tools">
    <div class="group" role="group" aria-label="View">
      <button type="button" data-mode="side">Side by side</button>
      <button type="button" data-mode="swipe">Slider</button>
      <button type="button" data-mode="highlight">Highlight</button>
      <button type="button" data-mode="before">Before</button>
      <button type="button" data-mode="after">After</button>
    </div>
    <span class="swipe-tool" hidden><label>Before <input id="swipe" type="range" min="0" max="100" value="50" step="0.5" aria-label="Slider position"> After</label></span>
    <button type="button" class="next-change">Next change</button>
    <label><input id="boxes" type="checkbox" checked> Mark changed areas</label>
  </div>
  <div class="view"></div>
</div>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

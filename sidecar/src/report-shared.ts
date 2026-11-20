// Pieces shared by the run report and the comparison report.

export function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function when(iso: string): string {
  if (!iso) return 'unknown time';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

/** Stylesheet both reports start from. Light and dark follow the system setting. */
export const BASE_CSS = `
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

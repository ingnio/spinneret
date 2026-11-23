// Fail conditions for a comparison: things a release should never do, as
// opposed to pages that merely look different. A build pipeline can stop on
// these automatically and leave visual changes to a reviewer.

import type { PageFacts } from './facts.js';
import { createUrlFilter } from './patterns.js';

/** The conditions that can be asked for with --fail-on. */
export const CHECK_RULES = {
  errors: 'new console errors, failed requests or broken images',
  status: 'a page that now answers with an error status',
  removed: 'a page that is gone',
  redirects: 'a page that now redirects somewhere else',
  noindex: 'a page newly marked noindex',
  empty: 'a page that lost its title, its main heading or most of its text',
} as const;

export type CheckRule = keyof typeof CHECK_RULES;

export interface CheckOptions {
  /** Conditions to fail on. */
  failOn: CheckRule[];
  /** Paths that must not change at all in this release. */
  protect: string[];
  /** Fail when more than this many pages differ. Null for no limit. */
  maxChanged: number | null;
}

export interface CheckFailure {
  /** The condition that was hit: a rule name, "protect" or "max-changed". */
  rule: CheckRule | 'protect' | 'max-changed';
  /** The page concerned. Empty for failures about the run as a whole. */
  url: string;
  message: string;
}

export interface CheckResult {
  /** What was checked, so a report can say so even when all passed. */
  options: CheckOptions;
  failures: CheckFailure[];
}

/** A page loses "most of its text" at this share, if it had enough to judge. */
const TEXT_COLLAPSE = 0.8;
const MIN_WORDS_TO_JUDGE = 50;

const isError = (status: number | undefined) => status !== undefined && status >= 400;
const hasNoindex = (robots: string | null | undefined) => /\bnoindex\b/i.test(robots ?? '');
const filled = (text: string | null | undefined) => (text ?? '').trim().length > 0;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Checks one page at one width. `before` is undefined for a page that is new
 * in this run: it is still held to the conditions that need no baseline (it
 * must not error), but not to those that describe a change.
 */
export function checkPage(
  rules: ReadonlySet<CheckRule>,
  url: string,
  before: PageFacts | undefined,
  after: PageFacts | undefined,
): CheckFailure[] {
  const failures: CheckFailure[] = [];
  if (!after) return failures;
  const fail = (rule: CheckRule, message: string) => failures.push({ rule, url, message });
  const isNew = before === undefined;
  const was = before ?? {};

  if (rules.has('errors')) {
    const counts: [string, string, number, number][] = [
      ['console error', 'console errors', was.consoleErrors?.count ?? 0, after.consoleErrors?.count ?? 0],
      ['failed request', 'failed requests', was.failedRequests?.count ?? 0, after.failedRequests?.count ?? 0],
      ['broken image', 'broken images', was.images?.broken ?? 0, after.images?.broken ?? 0],
    ];
    for (const [one, many, a, b] of counts) {
      if (b <= a) continue;
      fail('errors', isNew ? `New page has ${b} ${b === 1 ? one : many}` : `${many[0].toUpperCase()}${many.slice(1)} went from ${a} to ${b}`);
    }
    // Say what the first new console error was: it is usually the whole story
    const firstError = after.consoleErrors?.messages?.find((m) => !(was.consoleErrors?.messages ?? []).includes(m));
    const consoleFailure = failures.find((f) => f.message.toLowerCase().includes('console error'));
    if (firstError && consoleFailure) consoleFailure.message += `: ${firstError.slice(0, 160)}`;
  }

  if (rules.has('status') && isError(after.status) && !isError(was.status)) {
    fail('status', isNew ? `New page answers with status ${after.status}` : `Status went from ${was.status ?? 'unknown'} to ${after.status}`);
  }

  // The remaining conditions describe a change, so they need a baseline
  if (isNew) return failures;

  if (rules.has('redirects') && after.finalUrl && after.finalUrl !== was.finalUrl) {
    fail('redirects', was.finalUrl ? `Redirect changed from ${was.finalUrl} to ${after.finalUrl}` : `Now redirects to ${after.finalUrl}`);
  }

  if (rules.has('noindex') && hasNoindex(after.robots) && !hasNoindex(was.robots)) {
    fail('noindex', `Now marked "${after.robots}", which removes it from search results`);
  }

  if (rules.has('empty')) {
    // Only where both runs recorded the fact: an older capture may lack it
    if ('title' in was && 'title' in after && filled(was.title) && !filled(after.title)) fail('empty', 'Lost its title');
    if ('h1' in was && 'h1' in after && filled(was.h1) && !filled(after.h1)) fail('empty', 'Lost its main heading');
    const a = was.wordCount;
    const b = after.wordCount;
    if (a !== undefined && b !== undefined && a >= MIN_WORDS_TO_JUDGE && b <= a * (1 - TEXT_COLLAPSE)) {
      fail('empty', `Lost most of its text: ${plural(a, 'word')} down to ${plural(b, 'word')}`);
    }
  }

  return failures;
}

/** One page of a comparison, as much as the run-level checks need of it. */
export interface CheckedPage {
  url: string;
  status: 'changed' | 'unchanged' | 'added' | 'removed';
}

/**
 * Adds the conditions about the run as a whole to the per-page failures, and
 * drops repeats: a page captured at three widths reports a problem once.
 */
export function checkRun(options: CheckOptions, pages: CheckedPage[], pageFailures: CheckFailure[]): CheckResult {
  const rules = new Set(options.failOn);
  const failures: CheckFailure[] = [];
  const seen = new Set<string>();
  const add = (failure: CheckFailure) => {
    const key = `${failure.rule}|${failure.url}|${failure.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    failures.push(failure);
  };

  // A page is judged by its worst status across the widths it was captured at
  const rank = { changed: 0, added: 1, removed: 2, unchanged: 3 };
  const byUrl = new Map<string, CheckedPage['status']>();
  for (const page of pages) {
    const current = byUrl.get(page.url);
    if (current === undefined || rank[page.status] < rank[current]) byUrl.set(page.url, page.status);
  }

  if (rules.has('removed')) {
    for (const [url, status] of byUrl) {
      if (status === 'removed') add({ rule: 'removed', url, message: 'Page is gone' });
    }
  }
  for (const failure of pageFailures) add(failure);

  const protect = createUrlFilter(options.protect);
  if (protect.active) {
    for (const [url, status] of byUrl) {
      if (status !== 'unchanged' && protect.allows(url)) {
        add({ rule: 'protect', url, message: `Protected page ${status === 'changed' ? 'changed' : `was ${status}`}` });
      }
    }
  }

  if (options.maxChanged !== null) {
    const differing = [...byUrl.values()].filter((status) => status !== 'unchanged').length;
    if (differing > options.maxChanged) {
      add({
        rule: 'max-changed',
        url: '',
        message: `${plural(differing, 'page')} differ, more than the limit of ${options.maxChanged}. A change this wide usually comes from something shared, such as a stylesheet or header.`,
      });
    }
  }

  return { options, failures };
}

/** Parses the value of --fail-on. Throws a plain Error naming what is wrong. */
export function parseFailOn(values: string[]): CheckRule[] {
  const names = values.flatMap((v) => v.split(',')).map((v) => v.trim().toLowerCase()).filter((v) => v.length > 0);
  const all = Object.keys(CHECK_RULES) as CheckRule[];
  const rules = new Set<CheckRule>();
  for (const name of names) {
    if (name === 'all') {
      for (const rule of all) rules.add(rule);
    } else if (name in CHECK_RULES) {
      rules.add(name as CheckRule);
    } else {
      throw new Error(`--fail-on does not know "${name}". Choose from: ${all.join(', ')}, or all`);
    }
  }
  return all.filter((rule) => rules.has(rule));
}

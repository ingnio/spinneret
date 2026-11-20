// robots.txt parsing and matching, following RFC 9309:
// - rules are grouped by user-agent; the group naming our product token wins
//   over the `*` group, and groups for the same agent are merged
// - the longest matching path pattern decides; Allow wins a tie
// - `*` matches any run of characters and a trailing `$` anchors the end
// - anything not matched by a rule is allowed

/** Product token Spinneret identifies as when reading robots.txt groups. */
export const ROBOTS_USER_AGENT = 'spinneret';

interface Rule {
  allow: boolean;
  pattern: string;
  regex: RegExp;
}

export interface RobotsRules {
  rules: Rule[];
  /** Crawl-delay for our group in milliseconds, if the site sets one. */
  crawlDelayMs: number | null;
  /** Sitemap URLs the file advertises. These apply to every crawler. */
  sitemaps: string[];
}

export const ALLOW_ALL: RobotsRules = { rules: [], crawlDelayMs: null, sitemaps: [] };

function patternToRegex(pattern: string): RegExp {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const source = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}${anchored ? '$' : ''}`);
}

interface Group {
  agents: string[];
  rules: Rule[];
  crawlDelayMs: number | null;
}

export function parseRobots(text: string, userAgent = ROBOTS_USER_AGENT): RobotsRules {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let current: Group | null = null;
  // Consecutive user-agent lines share one group; a rule line closes the list.
  let collectingAgents = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    const colon = line.indexOf(':');
    if (colon === -1) continue;

    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === 'user-agent') {
      if (!current || !collectingAgents) {
        current = { agents: [], rules: [], crawlDelayMs: null };
        groups.push(current);
        collectingAgents = true;
      }
      current.agents.push(value.toLowerCase());
      continue;
    }

    if (field === 'sitemap') {
      if (value) sitemaps.push(value);
      continue;
    }

    if (!current) continue;

    if (field === 'allow' || field === 'disallow') {
      collectingAgents = false;
      // An empty Disallow means "nothing is disallowed"
      if (value === '') continue;
      current.rules.push({ allow: field === 'allow', pattern: value, regex: patternToRegex(value) });
    } else if (field === 'crawl-delay') {
      collectingAgents = false;
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds > 0) {
        current.crawlDelayMs = Math.round(seconds * 1000);
      }
    }
  }

  const agent = userAgent.toLowerCase();
  let matching = groups.filter((g) => g.agents.includes(agent));
  if (matching.length === 0) {
    matching = groups.filter((g) => g.agents.includes('*'));
  }

  return {
    rules: matching.flatMap((g) => g.rules),
    crawlDelayMs: matching.reduce<number | null>(
      (max, g) => (g.crawlDelayMs !== null && (max === null || g.crawlDelayMs > max) ? g.crawlDelayMs : max),
      null,
    ),
    sitemaps,
  };
}

export function isAllowed(robots: RobotsRules, url: string): boolean {
  let target: string;
  try {
    const parsed = new URL(url);
    target = parsed.pathname + parsed.search;
  } catch {
    return true;
  }

  // robots.txt itself is always fetchable
  if (target === '/robots.txt') return true;

  let best: Rule | null = null;
  for (const rule of robots.rules) {
    if (!rule.regex.test(target)) continue;
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow && !best.allow)
    ) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

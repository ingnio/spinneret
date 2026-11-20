// Include / exclude URL patterns for narrowing a crawl.
//
// A pattern is matched against the URL's path (plus the query string, though
// the crawler strips queries before filtering):
// - starting with "/" it must match from the start of the path ("/blog/")
// - otherwise it may match anywhere ("print")
// - "*" matches any run of characters
// - a trailing "$" anchors the end ("/*.html$")
// Matching is case-insensitive.

export interface UrlFilter {
  /** True when the URL passes: it matches an include pattern (if any are set) and no exclude pattern. */
  allows: (url: string) => boolean;
  /** False when no patterns are set, so callers can skip the check. */
  active: boolean;
}

function compile(pattern: string): RegExp {
  const anchoredEnd = pattern.endsWith('$') && pattern.length > 1;
  const body = anchoredEnd ? pattern.slice(0, -1) : pattern;
  const anchoredStart = body.startsWith('/');
  const source = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`${anchoredStart ? '^' : ''}${source}${anchoredEnd ? '$' : ''}`, 'i');
}

function clean(patterns: string[] | undefined): string[] {
  return (patterns ?? []).map((p) => p.trim()).filter((p) => p.length > 0);
}

export function createUrlFilter(include?: string[], exclude?: string[]): UrlFilter {
  const includes = clean(include).map(compile);
  const excludes = clean(exclude).map(compile);

  if (includes.length === 0 && excludes.length === 0) {
    return { allows: () => true, active: false };
  }

  return {
    active: true,
    allows: (url: string) => {
      let target: string;
      try {
        const parsed = new URL(url);
        target = parsed.pathname + parsed.search;
      } catch {
        return false;
      }
      if (excludes.some((re) => re.test(target))) return false;
      return includes.length === 0 || includes.some((re) => re.test(target));
    },
  };
}

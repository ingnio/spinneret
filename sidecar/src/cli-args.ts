import { parseArgs } from 'node:util';
import type { CookieParam, CrawlCommand, ScreenshotCommand } from './protocol.js';
import { parseFailOn, type CheckOptions } from './checks.js';

export const HELP_TEXT = `Spinneret — crawl a website and capture full-page screenshots.

Usage:
  spinneret <url> [options]
  spinneret diff <old-run> <new-run> [options]    Compare two capture folders
  spinneret install [options]                     Download the browser ahead of time

Output:
  -o, --out <dir>            Folder for screenshots (default: ./spinneret-<host>-<timestamp>)
      --map-only             Crawl and list the pages found; take no screenshots
      --json                 Print results as JSON on stdout
      --pdf                  Also combine the screenshots into screenshots.pdf
      --no-report            Don't write the index.html gallery of the run
  -q, --quiet                No progress output on stderr
  -v, --verbose              Show the engine's own log lines

Crawl:
      --max-depth <n>        How many links deep to follow (default: unlimited)
      --max-pages <n>        Stop after this many pages (default: 500)
      --concurrency <n>      Pages requested at once (default: 5)
      --delay <ms>           Wait before each request (default: 0)
      --retries <n>          Retries on 403/429/5xx and timeouts (default: 2)
      --include <pattern>    Only keep pages whose path matches (repeatable)
      --exclude <pattern>    Leave out pages whose path matches (repeatable)
      --subdomains           Also crawl subdomains of the start site
      --no-sitemap           Don't read the site's sitemap
      --ignore-robots        Don't apply robots.txt rules

Screenshots:
      --viewport <widths>    Comma-separated widths in px (default: 1280)
      --split-height <px>    Split tall pages into chunks of this height
      --screenshot-delay <s> Wait after load before capturing (default: 2)
      --no-scroll            Don't scroll each page before capturing it
      --by-screen            Capture one screen at a time and join the shots, for
                             pages that only draw what is on screen (slower)
      --no-auto-screen       Don't switch to that by itself when a page comes out
                             mostly bare
      --no-gates             Don't wait out loading screens or press "Enter" on
                             opening screens
      --video                Also record a video of each page scrolling down
      --video-speed <speed>  slow, normal or fast (default: normal)
      --hide <selector>      Hide elements matching a CSS selector (repeatable)
      --click <text>         Press the button or link with these words, or matching
                             this CSS selector, before capturing (repeatable)
      --keep-cookie-banners  Don't hide cookie banners, popups and chat widgets

Session:
      --cookie <name=value>  Send a cookie, scoped to the start host (repeatable)
      --login-url <url>      Log in at this page before crawling
      --login-user <name>    Username or email for the login form
                             The password is read from SPINNERET_LOGIN_PASSWORD
      --headed               Show the browser window

Settings file:
      --config <file>        Read options from this file (default: spinneret.json
                             in the current folder, when there is one)
      --no-config            Ignore spinneret.json

  -h, --help                 Show this help
      --version              Print the version

Patterns: a pattern starting with / matches from the start of the path
(/docs/); anything else matches anywhere (print). * is a wildcard and a
trailing $ matches the end.

Exit codes: 0 success, 1 crawl or screenshot failure, 2 invalid usage.

Comparing runs (spinneret diff):
  -o, --out <dir>            Folder for the report (default: <new-run>/diff-report)
      --threshold <percent>  Only count a page as changed above this share of
                             differing pixels, for noisy sites (default: 0).
                             A page with 20 or fewer differing pixels always
                             counts as unchanged, unless its text changed.
      --fail-on <checks>     Fail on things a release should never do, as a
                             comma-separated list, or "all":
                               errors     new console errors, failed requests
                                          or broken images
                               status     a page that now answers 4xx or 5xx
                               removed    a page that is gone
                               redirects  a page that now redirects elsewhere
                               noindex    a page newly marked noindex
                               empty      a page that lost its title, main
                                          heading or most of its text
      --protect <pattern>    A path that must not change at all (repeatable)
      --max-changed <n>      Fail when more than this many pages differ
      --summary <file>       Also write a Markdown summary, for a pull request
                             or a build's summary page
      --junit <file>         Also write JUnit XML, one test case per page
      --json                 Print the comparison as JSON on stdout
  -q, --quiet                No progress output on stderr
  Writes index.html, diff.json and one highlighted image per changed page.
  Runs of the same site on two different hosts (production and a preview
  deployment) are matched by path.
  Exit codes: 0 no differences, 1 differences found, 2 invalid usage,
  3 the runs could not be compared, 4 a --fail-on, --protect or
  --max-changed condition was hit (whatever else differs).

Getting the browser (spinneret install):
  Spinneret downloads its browser the first time it needs it. In a build
  pipeline, run this first so the download is its own, cacheable step.
      --full                 Also download the full browser used by --headed
      --with-deps            Also install the system libraries the browser
                             needs (Linux; uses the package manager, as root)
  -q, --quiet                No progress output on stderr

Settings file (spinneret.json):
  Any long option, without the dashes, as a JSON key: "max-pages" or
  "maxPages". "url" sets the default start address and "diff" holds options
  for spinneret diff. Options on the command line win. Cookies and the login
  password cannot be set in the file.
    { "url": "https://example.com", "viewport": [1280, 375],
      "exclude": ["/blog/"], "diff": { "threshold": 0.1 } }

Examples:
  spinneret https://example.com --map-only
  spinneret https://example.com -o shots --viewport 1280,375 --pdf
  spinneret https://example.com/docs/ --include /docs/ --max-pages 50 --json
  spinneret diff shots-monday shots-friday
  spinneret diff before after --summary summary.md --junit results.xml
  spinneret diff production staging --fail-on errors,status,removed
`;

/** Thrown for bad command lines; the runner prints the message and exits 2. */
export class UsageError extends Error {}

export interface CliOptions {
  help: boolean;
  url: string;
  outDir: string | null;
  mapOnly: boolean;
  json: boolean;
  quiet: boolean;
  verbose: boolean;
  /** Ready-to-run crawl command (id is filled in by the runner). */
  crawl: Omit<CrawlCommand, 'id' | 'type'>;
  /** Screenshot settings; urls and outputDir are filled in by the runner. */
  screenshot: Omit<ScreenshotCommand, 'id' | 'type' | 'urls' | 'outputDir'>;
}

function wholeNumber(value: string | undefined, flag: string, min: number): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) {
    throw new UsageError(`${flag} needs a whole number of at least ${min}, got "${value}"`);
  }
  return n;
}

function parseCookie(raw: string, domain: string): CookieParam {
  const eq = raw.indexOf('=');
  if (eq < 1) throw new UsageError(`--cookie needs name=value, got "${raw}"`);
  return { name: raw.slice(0, eq).trim(), value: raw.slice(eq + 1), domain };
}

/** Defaults read from a settings file, already in command-line form. */
export interface ArgDefaults {
  url?: string;
  args: string[];
}

export function parseCliArgs(
  argv: string[],
  env: Record<string, string | undefined> = {},
  defaults: ArgDefaults = { args: [] },
): CliOptions {
  let parsed;
  try {
    parsed = parseArgs({
      // Defaults come first: for a repeated option the last value wins, so
      // the command line overrides the file
      args: [...defaults.args, ...argv],
      allowPositionals: true,
      options: {
        out: { type: 'string', short: 'o' },
        'map-only': { type: 'boolean' },
        json: { type: 'boolean' },
        pdf: { type: 'boolean' },
        'no-report': { type: 'boolean' },
        quiet: { type: 'boolean', short: 'q' },
        verbose: { type: 'boolean', short: 'v' },
        'max-depth': { type: 'string' },
        'max-pages': { type: 'string' },
        concurrency: { type: 'string' },
        delay: { type: 'string' },
        retries: { type: 'string' },
        include: { type: 'string', multiple: true },
        exclude: { type: 'string', multiple: true },
        subdomains: { type: 'boolean' },
        'no-sitemap': { type: 'boolean' },
        'ignore-robots': { type: 'boolean' },
        viewport: { type: 'string' },
        'split-height': { type: 'string' },
        'screenshot-delay': { type: 'string' },
        'no-scroll': { type: 'boolean' },
        'by-screen': { type: 'boolean' },
        'no-auto-screen': { type: 'boolean' },
        'no-gates': { type: 'boolean' },
        video: { type: 'boolean' },
        'video-speed': { type: 'string' },
        hide: { type: 'string', multiple: true },
        click: { type: 'string', multiple: true },
        'keep-cookie-banners': { type: 'boolean' },
        cookie: { type: 'string', multiple: true },
        'login-url': { type: 'string' },
        'login-user': { type: 'string' },
        headed: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }

  const { values } = parsed;
  const positionals = parsed.positionals.length === 0 && defaults.url ? [defaults.url] : parsed.positionals;
  const blank = {
    url: '',
    outDir: null,
    mapOnly: false,
    json: false,
    quiet: false,
    verbose: false,
    crawl: { url: '', maxDepth: null, maxPages: 500, concurrency: 5, cookies: [] },
    screenshot: { cookies: [] },
  };
  if (values.help) return { help: true, ...blank };

  if (positionals.length === 0) throw new UsageError('Missing the URL to crawl');
  if (positionals.length > 1) throw new UsageError(`Expected one URL, got ${positionals.length}: ${positionals.join(' ')}`);

  let start: URL;
  try {
    start = new URL(positionals[0]);
  } catch {
    throw new UsageError(`"${positionals[0]}" is not a valid URL (include http:// or https://)`);
  }
  if (start.protocol !== 'http:' && start.protocol !== 'https:') {
    throw new UsageError(`Only http and https URLs can be crawled, got ${start.protocol}//`);
  }

  if (values.quiet && values.verbose) throw new UsageError('--quiet and --verbose cannot be combined');
  if (values['map-only'] && (values.out || values.pdf || values['no-report'] || values.video)) {
    throw new UsageError('--map-only takes no screenshots, so --out, --pdf, --video and --no-report do not apply');
  }

  const videoSpeed = values['video-speed'] ?? 'normal';
  if (videoSpeed !== 'slow' && videoSpeed !== 'normal' && videoSpeed !== 'fast') {
    throw new UsageError(`--video-speed must be slow, normal or fast, got "${videoSpeed}"`);
  }
  if (values['video-speed'] !== undefined && !values.video) {
    throw new UsageError('--video-speed only applies together with --video');
  }

  const viewports = values.viewport
    ? values.viewport.split(',').map((w) => wholeNumber(w.trim(), '--viewport', 200)!)
    : [1280];
  if (viewports.some((w) => w > 7680)) throw new UsageError('--viewport widths cannot exceed 7680');

  let screenshotDelay = 2;
  if (values['screenshot-delay'] !== undefined) {
    screenshotDelay = Number(values['screenshot-delay']);
    if (!Number.isFinite(screenshotDelay) || screenshotDelay < 0) {
      throw new UsageError(`--screenshot-delay needs a number of seconds, got "${values['screenshot-delay']}"`);
    }
  }

  const loginUrl = values['login-url'];
  const loginUser = values['login-user'];
  const loginPassword = env.SPINNERET_LOGIN_PASSWORD;
  if (loginUrl || loginUser) {
    if (!loginUrl || !loginUser) throw new UsageError('--login-url and --login-user must be given together');
    if (!loginPassword) {
      throw new UsageError('Set the SPINNERET_LOGIN_PASSWORD environment variable to use --login-url');
    }
  }

  const cookies = (values.cookie ?? []).map((c) => parseCookie(c, start.hostname));
  const headless = !values.headed;
  const requestDelayMs = wholeNumber(values.delay, '--delay', 0) ?? 0;
  const maxRetries = wholeNumber(values.retries, '--retries', 0) ?? 2;

  return {
    help: false,
    url: start.toString(),
    outDir: values.out ?? null,
    mapOnly: Boolean(values['map-only']),
    json: Boolean(values.json),
    quiet: Boolean(values.quiet),
    verbose: Boolean(values.verbose),
    crawl: {
      url: start.toString(),
      maxDepth: wholeNumber(values['max-depth'], '--max-depth', 1) ?? null,
      maxPages: wholeNumber(values['max-pages'], '--max-pages', 1) ?? 500,
      concurrency: wholeNumber(values.concurrency, '--concurrency', 1) ?? 5,
      cookies,
      headless,
      ...(loginUrl ? { loginUrl, loginUsername: loginUser, loginPassword } : {}),
      requestDelayMs,
      maxRetries,
      respectRobots: !values['ignore-robots'],
      useSitemap: !values['no-sitemap'],
      includeSubdomains: Boolean(values.subdomains),
      includePatterns: values.include ?? [],
      excludePatterns: values.exclude ?? [],
    },
    screenshot: {
      cookies,
      chunkHeight: wholeNumber(values['split-height'], '--split-height', 100) ?? null,
      screenshotDelay,
      viewports,
      exportPdf: Boolean(values.pdf),
      htmlReport: !values['no-report'],
      headless,
      requestDelayMs,
      maxRetries,
      scrollBeforeCapture: !values['no-scroll'],
      captureByScreen: Boolean(values['by-screen']),
      autoByScreen: !values['no-auto-screen'],
      passGates: !values['no-gates'],
      scrollVideo: Boolean(values.video),
      scrollVideoSpeed: videoSpeed,
      hideCookieBanners: !values['keep-cookie-banners'],
      hideSelectors: values.hide ?? [],
      clicks: values.click ?? [],
    },
  };
}

export interface DiffCliOptions {
  help: boolean;
  oldDir: string;
  newDir: string;
  outDir: string | null;
  /** Share of changed pixels, 0 to 1. */
  threshold: number;
  json: boolean;
  quiet: boolean;
  /** Where to write a Markdown summary, if asked for. */
  summaryFile: string | null;
  /** Where to write JUnit XML, if asked for. */
  junitFile: string | null;
  /** Fail conditions to evaluate; null when none were asked for. */
  checks: CheckOptions | null;
}

/** Parses the arguments that follow `spinneret diff`. */
export function parseDiffArgs(argv: string[], defaultArgs: string[] = []): DiffCliOptions {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...defaultArgs, ...argv],
      allowPositionals: true,
      options: {
        out: { type: 'string', short: 'o' },
        threshold: { type: 'string' },
        summary: { type: 'string' },
        junit: { type: 'string' },
        'fail-on': { type: 'string', multiple: true },
        protect: { type: 'string', multiple: true },
        'max-changed': { type: 'string' },
        json: { type: 'boolean' },
        quiet: { type: 'boolean', short: 'q' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }

  const { values, positionals } = parsed;
  const base = { oldDir: '', newDir: '', outDir: null, threshold: 0, json: false, quiet: false, summaryFile: null, junitFile: null, checks: null };
  if (values.help) return { help: true, ...base };

  if (positionals.length !== 2) {
    throw new UsageError(`diff needs two folders, the old run and the new run; got ${positionals.length}`);
  }

  let threshold = 0;
  if (values.threshold !== undefined) {
    const pct = Number(values.threshold);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw new UsageError(`--threshold needs a percentage from 0 to 100, got "${values.threshold}"`);
    }
    threshold = pct / 100;
  }

  let failOn;
  try {
    failOn = parseFailOn(values['fail-on'] ?? []);
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
  const protect = (values.protect ?? []).map((p) => p.trim()).filter((p) => p.length > 0);
  const maxChanged = wholeNumber(values['max-changed'], '--max-changed', 0) ?? null;
  const checks = failOn.length > 0 || protect.length > 0 || maxChanged !== null ? { failOn, protect, maxChanged } : null;

  return {
    help: false,
    oldDir: positionals[0],
    newDir: positionals[1],
    outDir: values.out ?? null,
    threshold,
    json: Boolean(values.json),
    quiet: Boolean(values.quiet),
    summaryFile: values.summary ?? null,
    junitFile: values.junit ?? null,
    checks,
  };
}

export interface InstallCliOptions {
  help: boolean;
  /** Also fetch the full browser that --headed uses. */
  full: boolean;
  /** Also install the system libraries the browser needs (Linux). */
  withDeps: boolean;
  quiet: boolean;
}

/** Parses the arguments that follow `spinneret install`. */
export function parseInstallArgs(argv: string[]): InstallCliOptions {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        full: { type: 'boolean' },
        'with-deps': { type: 'boolean' },
        quiet: { type: 'boolean', short: 'q' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
  const { values, positionals } = parsed;
  if (positionals.length > 0) throw new UsageError(`install takes no arguments, got "${positionals.join(' ')}"`);
  return {
    help: Boolean(values.help),
    full: Boolean(values.full),
    withDeps: Boolean(values['with-deps']),
    quiet: Boolean(values.quiet),
  };
}

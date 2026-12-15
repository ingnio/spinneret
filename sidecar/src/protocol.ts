// --- Cookie type ---

export interface CookieParam {
  name: string;
  value: string;
  domain: string;
  path?: string;
  httpOnly?: boolean;
  secure?: boolean;
}

// --- Inbound commands (Tauri → Sidecar) ---

export interface PingCommand {
  id: string;
  type: 'ping';
}

/** Gets the browser ready, downloading it first if this is the first run. */
export interface PrepareCommand {
  id: string;
  type: 'prepare';
  headless?: boolean;
}

export interface CrawlCommand {
  id: string;
  type: 'crawl';
  url: string;
  maxDepth: number | null;
  maxPages: number;
  concurrency: number;
  cookies: CookieParam[];
  headless?: boolean;
  loginUrl?: string;
  loginUsername?: string;
  loginPassword?: string;
  requestDelayMs?: number;
  maxRetries?: number;
  /** Skip URLs the site's robots.txt disallows. Defaults to off when omitted. */
  respectRobots?: boolean;
  /** Also crawl pages listed in the site's sitemaps. Defaults to off when omitted. */
  useSitemap?: boolean;
  /** Also crawl hosts under the start URL's host (docs.example.com from example.com). */
  includeSubdomains?: boolean;
  /** When set, only pages matching one of these patterns are kept (the start URL always is). */
  includePatterns?: string[];
  /** Pages matching any of these patterns are left out. */
  excludePatterns?: string[];
}

export interface ScreenshotCommand {
  id: string;
  type: 'screenshot';
  urls: string[];
  outputDir: string;
  cookies: CookieParam[];
  chunkHeight?: number | null;
  screenshotDelay?: number;
  viewports?: number[];
  exportPdf?: boolean;
  headless?: boolean;
  requestDelayMs?: number;
  maxRetries?: number;
  /** Also record a video of each page scrolling from top to bottom. */
  scrollVideo?: boolean;
  /** How fast the recorded scroll moves. Defaults to normal. */
  scrollVideoSpeed?: 'slow' | 'normal' | 'fast';
  /** Write an index.html gallery of the run into the output folder. */
  htmlReport?: boolean;
  /** Scroll each page top to bottom first so lazy-loaded content is present. */
  scrollBeforeCapture?: boolean;
  /**
   * Capture each page one screen at a time and join the shots, for pages that
   * only draw what is on screen. Slower than a single full-page shot.
   */
  captureByScreen?: boolean;
  /**
   * Switch to screen-by-screen capture for a page whose full-page shot comes
   * out mostly bare, and keep the joined image when it shows more.
   */
  autoByScreen?: boolean;
  /** Wait out a loading screen and press the way in of an opening screen ("Enter"). */
  passGates?: boolean;
  /** Hide the consent banners of common cookie tools before capturing. */
  hideCookieBanners?: boolean;
  /** Extra CSS selectors to hide before capturing. */
  hideSelectors?: string[];
  /** Buttons or links to press before capturing, each by its words or a CSS selector. */
  clicks?: string[];
}

export interface CancelCrawlCommand {
  id: string;
  type: 'cancel-crawl';
}

export interface CancelScreenshotsCommand {
  id: string;
  type: 'cancel-screenshots';
}

/** Lists the capture runs kept directly inside a folder. */
export interface ListRunsCommand {
  id: string;
  type: 'list-runs';
  dir: string;
}

/** Compares two runs and writes the comparison report into the newer one. */
export interface DiffCommand {
  id: string;
  type: 'diff';
  oldDir: string;
  newDir: string;
}

export type Command =
  | PingCommand
  | PrepareCommand
  | CrawlCommand
  | ScreenshotCommand
  | CancelCrawlCommand
  | CancelScreenshotsCommand
  | ListRunsCommand
  | DiffCommand;

// --- Outbound responses (Sidecar → Tauri) ---

export interface PongResponse {
  id: string;
  type: 'pong';
}

export interface PageDiscoveredResponse {
  id: string;
  type: 'page-discovered';
  url: string;
  depth: number;
  parentUrl: string;
}

export interface PageUnreachableResponse {
  id: string;
  type: 'page-unreachable';
  url: string;
  reason: string;
}

export interface CrawlCompleteResponse {
  id: string;
  type: 'crawl-complete';
  total: number;
  stoppedEarly: boolean;
  /** Links left out of the crawl because robots.txt disallows them. */
  robotsSkipped?: number;
  /** Pages added to the crawl from the site's sitemaps. */
  sitemapPages?: number;
  /** Links left out by the include / exclude patterns. */
  patternSkipped?: number;
}

export interface ScreenshotProgressResponse {
  id: string;
  type: 'screenshot-progress';
  url: string;
  viewport?: number;
  status: 'done' | 'failed';
  file?: string;
  error?: string;
}

/** A page is being opened for its screenshot. Followed by its screenshot-progress. */
export interface ScreenshotStartedResponse {
  id: string;
  type: 'screenshot-started';
  url: string;
  viewport?: number;
}

export interface RunsResponse {
  id: string;
  type: 'runs';
  dir: string;
  runs: import('./runs.js').RunInfo[];
}

export interface DiffProgressResponse {
  id: string;
  type: 'diff-progress';
  done: number;
  total: number;
}

export interface DiffCompleteResponse {
  id: string;
  type: 'diff-complete';
  /** Full path of the comparison report. */
  reportFile: string;
  changed: number;
  added: number;
  removed: number;
  unchanged: number;
}

export interface ScreenshotCompleteResponse {
  id: string;
  type: 'screenshot-complete';
}

export interface ScreenshotPdfResponse {
  id: string;
  type: 'screenshot-pdf';
  status: 'generating' | 'done' | 'failed';
  file?: string;
  error?: string;
}

export interface ScreenshotVideoResponse {
  id: string;
  type: 'screenshot-video';
  url: string;
  viewport?: number;
  status: 'done' | 'failed';
  /** The video's filename within its viewport folder. */
  file?: string;
  error?: string;
}

export interface ScreenshotReportResponse {
  id: string;
  type: 'screenshot-report';
  /** The report's filename, relative to the output folder. */
  file: string;
}

export interface SetupProgressResponse {
  id: string;
  type: 'setup-progress';
  stage: 'starting' | 'downloading';
  label?: string;
  percent?: number;
  size?: string;
}

export interface SetupCompleteResponse {
  id: string;
  type: 'setup-complete';
}

export interface ErrorResponse {
  id: string;
  type: 'error';
  error: string;
}

export type Response =
  | PongResponse
  | PageDiscoveredResponse
  | PageUnreachableResponse
  | CrawlCompleteResponse
  | ScreenshotProgressResponse
  | ScreenshotStartedResponse
  | RunsResponse
  | DiffProgressResponse
  | DiffCompleteResponse
  | ScreenshotCompleteResponse
  | ScreenshotPdfResponse
  | ScreenshotVideoResponse
  | ScreenshotReportResponse
  | SetupProgressResponse
  | SetupCompleteResponse
  | ErrorResponse;

// --- Parsing & Serialization ---

const VALID_COMMAND_TYPES = new Set([
  'ping',
  'prepare',
  'crawl',
  'screenshot',
  'cancel-crawl',
  'cancel-screenshots',
  'list-runs',
  'diff',
]);

export function parseCommand(line: string): Command {
  const parsed = JSON.parse(line);
  if (!VALID_COMMAND_TYPES.has(parsed.type)) {
    throw new Error(`Unknown command type: ${parsed.type}`);
  }
  return parsed as Command;
}

export function serializeResponse(response: Response): string {
  return JSON.stringify(response);
}

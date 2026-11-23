import { createContext, useCallback, useContext, useEffect, useReducer, type Dispatch, type ReactNode } from 'react';
import { loadSettings, saveSettings } from '../lib/settingsStorage';
import { explainError, type Explained } from '../lib/errors';

export interface CookieEntry {
  name: string;
  value: string;
  domain: string;
  path?: string;
}

export interface PageNode {
  url: string;
  depth: number;
  parentUrl: string;
  status: 'discovered' | 'unreachable';
  reason?: string;
}

export interface Settings {
  maxDepth: number | null;
  maxPages: number;
  concurrency: number;
  cookies: CookieEntry[];
  chunkHeight: number | null;
  screenshotDelay: number;
  viewports: number[];
  exportPdf: boolean;
  htmlReport: boolean;
  scrollVideo: boolean;
  scrollVideoSpeed: 'slow' | 'normal' | 'fast';
  headless: boolean;
  loginUrl: string;
  loginUsername: string;
  loginPassword: string;
  requestDelayMs: number;
  maxRetries: number;
  respectRobots: boolean;
  useSitemap: boolean;
  includeSubdomains: boolean;
  /** Raw text of the include box: one pattern per line. */
  includePatterns: string;
  /** Raw text of the exclude box: one pattern per line. */
  excludePatterns: string;
  scrollBeforeCapture: boolean;
  hideCookieBanners: boolean;
  /** Raw text of the hide box: one CSS selector per line. */
  hideSelectors: string;
  /** Folder new runs are saved in, each in its own subfolder. Empty means Spinneret in the home folder. */
  outputBaseDir: string;
}

/** A capture run found on disk. Mirrors the sidecar's RunInfo. */
export interface RunInfo {
  dir: string;
  name: string;
  capturedAt: string;
  host: string;
  pages: number;
  viewports: number[];
  failed: number;
  hasReport: boolean;
}

/** A comparison of two runs, from asking for it to its report. */
export interface CompareState {
  status: 'idle' | 'running' | 'done' | 'error';
  oldDir: string;
  newDir: string;
  done: number;
  total: number;
  reportFile: string;
  counts: { changed: number; added: number; removed: number; unchanged: number };
  error: string;
}

export const idleCompare: CompareState = {
  status: 'idle',
  oldDir: '',
  newDir: '',
  done: 0,
  total: 0,
  reportFile: '',
  counts: { changed: 0, added: 0, removed: 0, unchanged: 0 },
  error: '',
};

export type CrawlStatus = 'idle' | 'crawling' | 'complete' | 'cancelled' | 'error';
export type ScreenshotStatus = 'idle' | 'running' | 'complete' | 'error';
export type PageScreenshotStatus = 'pending' | 'in-progress' | 'done' | 'failed';

/** Whether the browser engine is usable yet, and what it is doing if not. */
export interface EngineState {
  status: 'starting' | 'downloading' | 'ready' | 'error';
  /** What is being downloaded. */
  label?: string;
  percent?: number;
  size?: string;
  error?: string;
}

export interface AppState {
  engine: EngineState;
  /** The capture flow, or the list of past runs. */
  view: 'main' | 'runs';
  /** Runs found in `runsDir` the last time it was read. */
  runs: RunInfo[];
  runsDir: string;
  runsLoading: boolean;
  compare: CompareState;
  /** When the current capture began and ended, in milliseconds since 1970. */
  captureStartedAt: number | null;
  captureFinishedAt: number | null;
  /** Something that did not work but stops nothing, shown at the foot of the window. */
  notice: Explained | null;
  url: string;
  settings: Settings;
  pages: Map<string, PageNode>;
  selection: Set<string>;
  crawlStatus: CrawlStatus;
  crawlStoppedEarly: boolean;
  crawlRobotsSkipped: number;
  crawlSitemapPages: number;
  crawlPatternSkipped: number;
  screenshotStatus: ScreenshotStatus;
  screenshotProgress: Map<string, { status: PageScreenshotStatus; file?: string; error?: string }>;
  pdfStatus: 'idle' | 'generating' | 'done' | 'failed';
  pdfFile: string;
  pdfError: string;
  /** Filename of the run's HTML report inside the output folder, once written. */
  reportFile: string;
  outputDir: string;
  lastError: string;
}

export const defaultSettings: Settings = {
  maxDepth: null,
  maxPages: 500,
  concurrency: 5,
  cookies: [],
  chunkHeight: null,
  screenshotDelay: 2,
  viewports: [1280],
  exportPdf: false,
  htmlReport: true,
  scrollVideo: false,
  scrollVideoSpeed: 'normal',
  headless: true,
  loginUrl: '',
  loginUsername: '',
  loginPassword: '',
  requestDelayMs: 0,
  maxRetries: 2,
  respectRobots: true,
  useSitemap: true,
  includeSubdomains: false,
  includePatterns: '',
  excludePatterns: '',
  scrollBeforeCapture: true,
  hideCookieBanners: true,
  hideSelectors: '',
  outputBaseDir: '',
};

export const initialState: AppState = {
  engine: { status: 'starting' },
  view: 'main',
  runs: [],
  runsDir: '',
  runsLoading: false,
  compare: idleCompare,
  captureStartedAt: null,
  captureFinishedAt: null,
  notice: null,
  url: '',
  settings: defaultSettings,
  pages: new Map(),
  selection: new Set(),
  crawlStatus: 'idle',
  crawlStoppedEarly: false,
  crawlRobotsSkipped: 0,
  crawlSitemapPages: 0,
  crawlPatternSkipped: 0,
  screenshotStatus: 'idle',
  screenshotProgress: new Map(),
  pdfStatus: 'idle',
  pdfFile: '',
  pdfError: '',
  reportFile: '',
  outputDir: '',
  lastError: '',
};

export type Action =
  | { type: 'SET_URL'; url: string }
  | { type: 'SET_SETTINGS'; settings: Partial<Settings> }
  | { type: 'START_CRAWL' }
  | { type: 'PAGE_DISCOVERED'; page: PageNode }
  | { type: 'PAGE_UNREACHABLE'; url: string; reason: string }
  | { type: 'CRAWL_COMPLETE'; total: number; stoppedEarly: boolean; robotsSkipped: number; sitemapPages: number; patternSkipped: number }
  | { type: 'CRAWL_CANCELLED' }
  | { type: 'CRAWL_ERROR'; error: string }
  | { type: 'TOGGLE_PAGE'; url: string }
  | { type: 'SELECT_ALL' }
  | { type: 'DESELECT_ALL' }
  | { type: 'SELECT_MANY'; urls: string[] }
  | { type: 'DESELECT_MANY'; urls: string[] }
  | { type: 'BACK_TO_PAGES' }
  | { type: 'DISMISS_ERROR' }
  | { type: 'SET_VIEW'; view: 'main' | 'runs' }
  | { type: 'RUNS_LOADING'; dir: string }
  | { type: 'RUNS_LOADED'; dir: string; runs: RunInfo[] }
  | { type: 'COMPARE_START'; oldDir: string; newDir: string }
  | { type: 'COMPARE_PROGRESS'; done: number; total: number }
  | { type: 'COMPARE_DONE'; reportFile: string; counts: CompareState['counts'] }
  | { type: 'COMPARE_ERROR'; error: string }
  | { type: 'COMPARE_CLEAR' }
  | { type: 'SCREENSHOT_STARTED'; url: string; viewport?: number }
  | { type: 'SET_OUTPUT_DIR'; dir: string }
  | { type: 'START_SCREENSHOTS' }
  | { type: 'SCREENSHOT_PROGRESS'; url: string; viewport?: number; status: 'done' | 'failed'; file?: string; error?: string }
  | { type: 'SCREENSHOT_COMPLETE' }
  | { type: 'SCREENSHOT_PDF'; status: 'generating' | 'done' | 'failed'; file?: string; error?: string }
  | { type: 'SCREENSHOT_REPORT'; file: string }
  | { type: 'RETRY_FAILED' }
  | { type: 'ENGINE_PROGRESS'; stage: 'starting' | 'downloading'; label?: string; percent?: number; size?: string }
  | { type: 'ENGINE_READY' }
  | { type: 'ENGINE_ERROR'; error: string }
  | { type: 'ENGINE_LOST'; error: string }
  | { type: 'NOTICE'; notice: Explained }
  | { type: 'NOTICE_CLEAR' }
  | { type: 'SIDECAR_ERROR'; error: string }
  | { type: 'RESET' };

export function appReducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'SET_URL':
      return { ...state, url: action.url };

    case 'SET_SETTINGS':
      return { ...state, settings: { ...state.settings, ...action.settings } };

    case 'START_CRAWL': {
      const outputDir = state.outputDir;
      return {
        ...state,
        crawlStatus: 'crawling',
        pages: new Map(),
        selection: new Set(),
        crawlStoppedEarly: false,
        crawlRobotsSkipped: 0,
        crawlSitemapPages: 0,
        crawlPatternSkipped: 0,
        outputDir,
      };
    }

    case 'PAGE_DISCOVERED': {
      const pages = new Map(state.pages);
      pages.set(action.page.url, action.page);
      const selection = new Set(state.selection);
      selection.add(action.page.url);
      return { ...state, pages, selection };
    }

    case 'PAGE_UNREACHABLE': {
      const pages = new Map(state.pages);
      pages.set(action.url, {
        url: action.url,
        depth: 0,
        parentUrl: '',
        status: 'unreachable',
        reason: action.reason,
      });
      // A page that turned out not to open cannot stay selected for capture
      const selection = new Set(state.selection);
      selection.delete(action.url);
      return { ...state, pages, selection };
    }

    case 'CRAWL_COMPLETE':
      return {
        ...state,
        crawlStatus: 'complete',
        crawlStoppedEarly: action.stoppedEarly,
        crawlRobotsSkipped: action.robotsSkipped,
        crawlSitemapPages: action.sitemapPages,
        crawlPatternSkipped: action.patternSkipped,
      };

    case 'CRAWL_CANCELLED':
      return { ...state, crawlStatus: 'cancelled' };

    case 'CRAWL_ERROR':
      return { ...state, crawlStatus: 'error', lastError: action.error };

    case 'TOGGLE_PAGE': {
      const selection = new Set(state.selection);
      if (selection.has(action.url)) {
        selection.delete(action.url);
      } else {
        selection.add(action.url);
      }
      return { ...state, selection };
    }

    case 'SELECT_ALL': {
      const selection = new Set<string>();
      for (const [url, page] of state.pages) {
        if (page.status === 'discovered') selection.add(url);
      }
      return { ...state, selection };
    }

    case 'DESELECT_ALL':
      return { ...state, selection: new Set() };

    case 'SELECT_MANY': {
      const selection = new Set(state.selection);
      for (const url of action.urls) {
        if (state.pages.get(url)?.status === 'discovered') selection.add(url);
      }
      return { ...state, selection };
    }

    case 'DESELECT_MANY': {
      const selection = new Set(state.selection);
      for (const url of action.urls) selection.delete(url);
      return { ...state, selection };
    }

    // Back from the capture to the page list, to capture again or pick other pages
    case 'BACK_TO_PAGES':
      return { ...state, screenshotStatus: 'idle', compare: idleCompare };

    // Leave an error without losing what was already found or typed
    case 'DISMISS_ERROR':
      return {
        ...state,
        crawlStatus: state.pages.size > 0 ? 'complete' : 'idle',
        screenshotStatus: 'idle',
        lastError: '',
      };

    case 'SET_VIEW':
      return { ...state, view: action.view, compare: idleCompare };

    case 'RUNS_LOADING':
      return { ...state, runsLoading: true, runsDir: action.dir, runs: action.dir === state.runsDir ? state.runs : [] };

    case 'RUNS_LOADED':
      // An answer for a folder that is no longer the one being shown is stale
      return action.dir === state.runsDir ? { ...state, runsLoading: false, runs: action.runs } : { ...state, runsLoading: false };

    case 'COMPARE_START':
      return { ...state, compare: { ...idleCompare, status: 'running', oldDir: action.oldDir, newDir: action.newDir } };

    case 'COMPARE_PROGRESS':
      return state.compare.status === 'running'
        ? { ...state, compare: { ...state.compare, done: action.done, total: action.total } }
        : state;

    case 'COMPARE_DONE':
      return { ...state, compare: { ...state.compare, status: 'done', reportFile: action.reportFile, counts: action.counts } };

    case 'COMPARE_ERROR':
      return { ...state, compare: { ...state.compare, status: 'error', error: action.error } };

    case 'COMPARE_CLEAR':
      return { ...state, compare: idleCompare };

    case 'SCREENSHOT_STARTED': {
      const key = action.viewport ? `${action.url}::${action.viewport}` : action.url;
      if (state.screenshotProgress.get(key)?.status !== 'pending') return state;
      const progress = new Map(state.screenshotProgress);
      progress.set(key, { status: 'in-progress' });
      return { ...state, screenshotProgress: progress };
    }

    case 'SET_OUTPUT_DIR':
      return { ...state, outputDir: action.dir };

    case 'START_SCREENSHOTS': {
      const progress = new Map<string, { status: PageScreenshotStatus }>();
      const viewports = state.settings.viewports;
      for (const url of state.selection) {
        for (const vp of viewports) {
          const key = viewports.length > 1 ? `${url}::${vp}` : url;
          progress.set(key, { status: 'pending' });
        }
      }
      return {
        ...state,
        screenshotStatus: 'running',
        screenshotProgress: progress,
        pdfStatus: 'idle',
        pdfFile: '',
        pdfError: '',
        reportFile: '',
        compare: idleCompare,
        captureStartedAt: Date.now(),
        captureFinishedAt: null,
      };
    }

    case 'SCREENSHOT_PROGRESS': {
      const progress = new Map(state.screenshotProgress);
      const key = action.viewport ? `${action.url}::${action.viewport}` : action.url;
      progress.set(key, {
        status: action.status,
        file: action.file,
        error: action.error,
      });
      return { ...state, screenshotProgress: progress };
    }

    case 'SCREENSHOT_COMPLETE': {
      // A capture that was stopped leaves pages that never ran; they are not "in progress"
      const progress = new Map(state.screenshotProgress);
      for (const [key, entry] of progress) {
        if (entry.status === 'in-progress') progress.set(key, { status: 'pending' });
      }
      return {
        ...state,
        screenshotStatus: 'complete',
        screenshotProgress: progress,
        captureFinishedAt: state.captureFinishedAt ?? Date.now(),
      };
    }

    case 'SCREENSHOT_REPORT':
      return { ...state, reportFile: action.file };

    case 'SCREENSHOT_PDF':
      return {
        ...state,
        pdfStatus: action.status,
        pdfFile: action.file ?? state.pdfFile,
        pdfError: action.error ?? '',
      };

    case 'RETRY_FAILED': {
      const progress = new Map(state.screenshotProgress);
      for (const [url, entry] of progress) {
        if (entry.status === 'failed') {
          progress.set(url, { status: 'pending' });
        }
      }
      return {
        ...state,
        screenshotStatus: 'running',
        screenshotProgress: progress,
        pdfStatus: 'idle',
        pdfFile: '',
        pdfError: '',
        reportFile: '',
        compare: idleCompare,
        captureStartedAt: Date.now(),
        captureFinishedAt: null,
      };
    }

    case 'ENGINE_PROGRESS':
      // A "starting" notice with no numbers must not wipe a download's progress
      return {
        ...state,
        engine:
          action.stage === 'downloading'
            ? {
                status: 'downloading',
                label: action.label ?? state.engine.label,
                percent: action.percent,
                // A new download starts without the previous one's size
                size: action.size ?? (action.label && action.label !== state.engine.label ? undefined : state.engine.size),
              }
            : { status: 'starting' },
      };

    case 'ENGINE_READY':
      return { ...state, engine: { status: 'ready' } };

    case 'ENGINE_ERROR':
      return { ...state, engine: { status: 'error', error: action.error } };

    // The engine process stopped. Whatever it was doing is over, but what it
    // had already found or captured is kept, ready for when it is restarted.
    case 'ENGINE_LOST': {
      const progress = new Map(state.screenshotProgress);
      for (const [key, entry] of progress) {
        if (entry.status === 'in-progress') progress.set(key, { status: 'pending' });
      }
      return {
        ...state,
        engine: { status: 'error', error: action.error },
        crawlStatus: state.crawlStatus === 'crawling' ? (state.pages.size > 0 ? 'cancelled' : 'idle') : state.crawlStatus,
        screenshotStatus: state.screenshotStatus === 'running' ? 'complete' : state.screenshotStatus,
        screenshotProgress: progress,
        captureFinishedAt: state.screenshotStatus === 'running' ? Date.now() : state.captureFinishedAt,
        compare:
          state.compare.status === 'running'
            ? { ...state.compare, status: 'error', error: 'The comparison was interrupted. Try it again.' }
            : state.compare,
      };
    }

    case 'NOTICE':
      return { ...state, notice: action.notice };

    case 'NOTICE_CLEAR':
      return { ...state, notice: null };

    case 'SIDECAR_ERROR':
      return { ...state, crawlStatus: 'error', screenshotStatus: 'error', lastError: action.error };

    case 'RESET':
      // The address stays in its box: the next crawl is often of the same site
      return {
        ...initialState,
        url: state.url,
        settings: state.settings,
        engine: state.engine,
        runs: state.runs,
        runsDir: state.runsDir,
      };

    default:
      return state;
  }
}

const AppContext = createContext<AppState>(initialState);
const DispatchContext = createContext<Dispatch<Action>>(() => {});

/** `initial` overrides parts of the starting state; tests use it to open on a given screen. */
export function AppProvider({ children, initial: overrides }: { children: ReactNode; initial?: Partial<AppState> }) {
  const [state, dispatch] = useReducer(appReducer, initialState, (initial) => ({
    ...initial,
    settings: loadSettings(initial.settings),
    ...overrides,
  }));

  useEffect(() => {
    saveSettings(state.settings);
  }, [state.settings]);

  return (
    <AppContext.Provider value={state}>
      <DispatchContext.Provider value={dispatch}>
        {children}
      </DispatchContext.Provider>
    </AppContext.Provider>
  );
}

export function useAppState() {
  return useContext(AppContext);
}

export function useAppDispatch() {
  return useContext(DispatchContext);
}

/**
 * Returns a function for reporting a failure that should not interrupt the
 * person: it shows a short, plain explanation at the foot of the window.
 */
export function useNotify(): (error: unknown) => void {
  const dispatch = useContext(DispatchContext);
  return useCallback(
    (error: unknown) => {
      console.error(error);
      dispatch({ type: 'NOTICE', notice: explainError(error) });
    },
    [dispatch],
  );
}

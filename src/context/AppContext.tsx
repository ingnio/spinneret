import { createContext, useContext, useEffect, useReducer, type Dispatch, type ReactNode } from 'react';
import { loadSettings, saveSettings } from '../lib/settingsStorage';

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
}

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
};

export const initialState: AppState = {
  engine: { status: 'starting' },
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
      return { ...state, pages };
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
      return { ...state, screenshotStatus: 'running', screenshotProgress: progress, pdfStatus: 'idle', pdfFile: '', pdfError: '', reportFile: '' };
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

    case 'SCREENSHOT_COMPLETE':
      return { ...state, screenshotStatus: 'complete' };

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
      return { ...state, screenshotStatus: 'running', screenshotProgress: progress, pdfStatus: 'idle', pdfFile: '', pdfError: '', reportFile: '' };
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

    case 'SIDECAR_ERROR':
      return { ...state, crawlStatus: 'error', screenshotStatus: 'error', lastError: action.error };

    case 'RESET':
      return { ...initialState, settings: state.settings, engine: state.engine };

    default:
      return state;
  }
}

const AppContext = createContext<AppState>(initialState);
const DispatchContext = createContext<Dispatch<Action>>(() => {});

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(appReducer, initialState, (initial) => ({
    ...initial,
    settings: loadSettings(initial.settings),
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

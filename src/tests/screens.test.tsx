import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Dispatch, ReactNode } from 'react';

// The bridge to the desktop shell is replaced, so each test decides what the
// shell answers and can see what the app asked of it
const bridge = vi.hoisted(() => ({
  startCrawl: vi.fn(),
  startScreenshots: vi.fn(),
  cancelCrawl: vi.fn(),
  cancelScreenshots: vi.fn(),
  selectOutputDir: vi.fn(),
  listRuns: vi.fn(),
  compareRuns: vi.fn(),
  openPath: vi.fn(),
  prepareEngine: vi.fn(),
  defaultRunsDir: vi.fn(),
  newRunDir: vi.fn(),
  findUpdate: vi.fn(),
}));
const shell = vi.hoisted(() => ({ handlers: new Map<string, (event: { payload: unknown }) => void>() }));

vi.mock('../lib/tauri', async (original) => ({ ...(await original<typeof import('../lib/tauri')>()), ...bridge }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
    shell.handlers.set(name, handler);
    return () => shell.handlers.delete(name);
  },
}));

import App from '../App';
import { AppProvider, defaultSettings, useAppDispatch, type Action, type AppState, type PageNode, type RunInfo } from '../context/AppContext';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { Notice } from '../components/Notice';
import { UrlInput } from '../screens/UrlInput';
import { SitemapTree } from '../screens/SitemapTree';
import { ScreenshotProgress } from '../screens/ScreenshotProgress';
import { RunsScreen } from '../screens/RunsScreen';

let dispatch: Dispatch<Action>;
function Probe() {
  dispatch = useAppDispatch();
  return null;
}

/** Draws a screen as the app would, starting from the given state. App brings its own notice bar. */
function show(ui: ReactNode, initial: Partial<AppState> = {}, withNotice = true) {
  return render(
    <AppProvider initial={{ engine: { status: 'ready' }, ...initial }}>
      <Probe />
      {ui}
      {withNotice && <Notice />}
    </AppProvider>,
  );
}

/** The offer of a newer version, when one is showing. */
const offer = () => document.querySelector('.update-notice');

/** Lets promises started by a click settle, and the screen redraw. */
const settle = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

const emit = (name: string, payload: unknown) => act(() => shell.handlers.get(name)?.({ payload }));

const SITE = 'https://example.com/';
const page = (path: string, status: PageNode['status'] = 'discovered', reason?: string): [string, PageNode] => {
  const url = `https://example.com${path}`;
  return [url, { url, depth: 1, parentUrl: SITE, status, reason }];
};
const crawled = (paths: string[], extra: Partial<AppState> = {}): Partial<AppState> => {
  const pages = new Map(paths.map((p) => page(p)));
  return { url: SITE, crawlStatus: 'complete', pages, selection: new Set(pages.keys()), outputDir: 'E:\\runs\\example.com-new', ...extra };
};
const PATHS = ['/', '/about', '/blog', '/blog/first', '/blog/second', '/tours', '/tours/cave', '/contact', '/pricing', '/faq'];

const run = (name: string, capturedAt: string, extra: Partial<RunInfo> = {}): RunInfo => ({
  dir: `E:\\runs\\${name}`,
  name,
  capturedAt,
  host: 'example.com',
  pages: 10,
  viewports: [1280],
  failed: 0,
  hasReport: true,
  ...extra,
});

beforeEach(() => {
  localStorage.clear();
  shell.handlers.clear();
  for (const fn of Object.values(bridge)) fn.mockReset().mockResolvedValue(undefined);
  bridge.newRunDir.mockResolvedValue('E:\\runs\\example.com-new');
  bridge.defaultRunsDir.mockResolvedValue('E:\\runs');
  bridge.selectOutputDir.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('first screen', () => {
  it('crawls an address typed without https', async () => {
    show(<UrlInput />);
    fireEvent.change(screen.getByLabelText('Website address'), { target: { value: 'example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /Map Site/ }));
    await settle();

    expect(bridge.startCrawl).toHaveBeenCalledTimes(1);
    expect(bridge.startCrawl.mock.calls[0][0]).toBe(SITE);
    expect(bridge.newRunDir).toHaveBeenCalledWith('', SITE);
  });

  it('says what to type when the address cannot be a site, and crawls nothing', async () => {
    show(<UrlInput />);
    fireEvent.change(screen.getByLabelText('Website address'), { target: { value: 'not a site' } });
    fireEvent.keyDown(screen.getByLabelText('Website address'), { key: 'Enter' });
    await settle();

    expect(screen.getByText(/Enter a web address, such as example.com/)).toBeTruthy();
    expect(bridge.startCrawl).not.toHaveBeenCalled();
  });

  it('shows what the run will do, and marks settings left over from last time', () => {
    show(<UrlInput />, { settings: { ...defaultSettings, maxPages: 1, htmlReport: false, scrollVideo: true } });

    expect(screen.getByRole('button', { name: 'Up to 1 page' }).className).toContain('changed');
    expect(screen.getByRole('button', { name: 'Scroll video' }).className).toContain('changed');
    expect(screen.getByRole('button', { name: 'Desktop' }).className).not.toContain('changed');
  });

  it('opens the settings at the tab a summary item belongs to', () => {
    show(<UrlInput />);
    expect(screen.queryByRole('tablist')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'HTML report' }));
    expect(screen.getByRole('tab', { name: /Output/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Runs folder')).toBeTruthy();
  });

  it('shows the error screen when the crawl cannot start, and comes back with the address kept', async () => {
    bridge.startCrawl.mockRejectedValue('The capture engine is not running.');
    show(<App />, {}, false);
    await settle();
    emit('sidecar-message', { type: 'setup-complete', id: 'prepare-req-1' });

    fireEvent.change(screen.getByLabelText('Website address'), { target: { value: 'example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /Map Site/ }));
    await settle();
    expect(screen.getByText('Something went wrong')).toBeTruthy();
    expect(screen.getByText('The capture engine is not running.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect((screen.getByLabelText('Website address') as HTMLInputElement).value).toBe(SITE);
  });
});

describe('page list', () => {
  it('groups pages by section, with one tick box for each', () => {
    show(<SitemapTree />, crawled(PATHS));

    expect(screen.getByText('10 pages found')).toBeTruthy();
    expect(screen.getByText('3 of 3 pages')).toBeTruthy(); // /blog/
    fireEvent.click(screen.getByLabelText('Select every page in /blog/'));
    expect(screen.getByText('0 of 3 pages')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Capture 7 pages/ })).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Select every page in /blog/'));
    expect(screen.getByRole('button', { name: /Capture 10 pages/ })).toBeTruthy();
  });

  it('finds pages, and selects only what is shown', () => {
    show(<SitemapTree />, crawled(PATHS));
    fireEvent.change(screen.getByLabelText('Find pages'), { target: { value: 'tours' } });

    expect(screen.getByText('2 matches')).toBeTruthy();
    expect(screen.queryByText('/about')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Deselect Shown/ }));
    expect(screen.getByRole('button', { name: /Capture 8 pages/ })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Find pages'), { target: { value: 'zzz' } });
    expect(screen.getByText(/No page matches "zzz"/)).toBeTruthy();
  });

  it('asks before throwing a crawl away', () => {
    show(<SitemapTree />, crawled(PATHS));
    fireEvent.click(screen.getByRole('button', { name: /New Crawl/ }));
    expect(screen.getByText(/Discard these 10 pages\?/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.getByText('10 pages found')).toBeTruthy();
    expect(screen.queryByText(/Discard these/)).toBeNull();
  });

  it('lets widths be changed after the crawl, and counts the screenshots', () => {
    show(<SitemapTree />, crawled(PATHS));
    fireEvent.click(screen.getByRole('button', { name: 'Capture Settings' }));
    // Only what still applies is offered
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Capture', 'Output']);

    fireEvent.click(screen.getByLabelText(/Mobile \(375px\)/));
    expect(screen.getByRole('button', { name: /Capture 10 pages \(20 screenshots\)/ })).toBeTruthy();
  });

  it('starts the capture with the selected pages, folder and settings', async () => {
    show(<SitemapTree />, crawled(['/', '/about']));
    fireEvent.click(screen.getByRole('button', { name: /Capture 2 pages/ }));
    await settle();

    expect(bridge.startScreenshots).toHaveBeenCalledWith(
      [SITE, 'https://example.com/about'],
      'E:\\runs\\example.com-new',
      expect.objectContaining({ viewports: [1280] }),
    );
  });

  it('explains an empty result instead of showing an empty list', () => {
    show(<SitemapTree />, crawled([]));
    expect(screen.getByText(/No pages were found at https:\/\/example.com\//)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Capture 0 pages/ }) as HTMLButtonElement).disabled).toBe(true);
    // Nothing to lose, so no question
    fireEvent.click(screen.getByRole('button', { name: /New Crawl/ }));
    expect(screen.queryByText(/Discard/)).toBeNull();
  });

  it('says the site could not be opened when the start address fails, and offers nothing to capture', () => {
    const pages = new Map([page('/', 'unreachable', 'page.goto: net::ERR_NAME_NOT_RESOLVED at https://example.com/')]);
    show(<SitemapTree />, { url: SITE, crawlStatus: 'complete', pages, selection: new Set(), outputDir: 'E:\\o' });

    expect(screen.getByText('0 pages found')).toBeTruthy();
    expect(screen.getByText(/The site could not be opened, so there\s+is nothing to capture/)).toBeTruthy();
    expect(screen.getByText(/That address could not be found/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Capture 0 pages/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('gives the reason a page could not be opened in plain words', () => {
    const pages = new Map([page('/'), page('/gone', 'unreachable', 'net::ERR_CONNECTION_REFUSED at https://example.com/gone')]);
    show(<SitemapTree />, { url: SITE, crawlStatus: 'complete', pages, selection: new Set([SITE]), outputDir: 'E:\\o' });
    expect(screen.getByText(/refused the connection/)).toBeTruthy();
  });

  it('warns when the folder is one that is uploaded to the cloud', () => {
    show(<SitemapTree />, crawled(PATHS, { outputDir: 'C:\\Users\\me\\OneDrive\\Documents\\Spinneret\\example.com-1' }));
    expect(screen.getByText(/synced by OneDrive/)).toBeTruthy();
  });

  it('will not capture without a folder, and says why', () => {
    show(<SitemapTree />, crawled(PATHS, { outputDir: '' }));
    expect(screen.getByText(/Choose a folder to save the screenshots in/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Capture 10 pages/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says so when the folder picker fails, and stays where it was', async () => {
    bridge.selectOutputDir.mockRejectedValue(new Error('dialog unavailable'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    show(<SitemapTree />, crawled(PATHS));
    fireEvent.click(screen.getByRole('button', { name: /Change/ }));
    await settle();

    expect(within(screen.getByRole('alert')).getByText('dialog unavailable')).toBeTruthy();
    expect(screen.getByText('10 pages found')).toBeTruthy();
  });

  it('keeps the pages found when stopping the crawl fails', async () => {
    bridge.cancelCrawl.mockRejectedValue('The capture engine is not running.');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    show(<SitemapTree />, crawled(PATHS, { crawlStatus: 'crawling' }));
    fireEvent.click(screen.getByRole('button', { name: /Stop Crawl/ }));
    await settle();

    expect(screen.getByText('10 pages found')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Capture 10 pages/ })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('not running');
  });
});

describe('capture screen', () => {
  const finished = (extra: Partial<AppState> = {}): Partial<AppState> => ({
    ...crawled(['/', '/about']),
    screenshotStatus: 'complete',
    screenshotProgress: new Map([
      [SITE, { status: 'done', file: 'index.png' }],
      ['https://example.com/about', { status: 'failed', error: 'page.goto: Timeout 30000ms exceeded.' }],
    ]),
    captureStartedAt: 1_000,
    captureFinishedAt: 71_000,
    reportFile: 'index.html',
    runsDir: 'E:\\runs',
    ...extra,
  });

  it('sums up a finished capture: what was saved, how long it took, what failed and where it is', () => {
    show(<ScreenshotProgress />, finished());

    expect(screen.getByText('Capture finished with failures')).toBeTruthy();
    expect(screen.getByText(/1 screenshot saved in 1 min 10 s\./)).toBeTruthy();
    expect(screen.getByText(/1 failed\./)).toBeTruthy();
    expect(screen.getByText(/took too long to answer/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /E:\\runs\\example\.com-new/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Retry Failed/ })).toBeTruthy();
  });

  it('shows which page is being captured while it runs', () => {
    show(<ScreenshotProgress />, {
      ...crawled(['/', '/about']),
      screenshotStatus: 'running',
      screenshotProgress: new Map([[SITE, { status: 'in-progress' }], ['https://example.com/about', { status: 'pending' }]]),
    });
    expect(screen.getByText('Capturing')).toBeTruthy();
    expect(screen.getByText('capturing')).toBeTruthy();
    expect(screen.getByText('waiting')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Back to Pages/ })).toBeNull();
  });

  it('goes back to the page list with the pages and selection as they were', async () => {
    show(<App />, finished(), false);
    await settle();
    emit('sidecar-message', { type: 'setup-complete', id: 'prepare-req-1' });
    fireEvent.click(screen.getByRole('button', { name: /Back to Pages/ }));

    expect(screen.getByText('2 pages found')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Capture 2 pages/ })).toBeTruthy();
    expect(bridge.startScreenshots).not.toHaveBeenCalled();
  });

  it('opens the report and the folder when asked', async () => {
    show(<ScreenshotProgress />, finished());
    fireEvent.click(screen.getByRole('button', { name: /Open Report/ }));
    fireEvent.click(screen.getByRole('button', { name: /Open Folder/ }));
    await settle();
    expect(bridge.openPath.mock.calls.map((c) => c[0])).toEqual(['E:\\runs\\example.com-new\\index.html', 'E:\\runs\\example.com-new']);
  });

  it('says so when the folder cannot be opened', async () => {
    bridge.openPath.mockRejectedValue('This no longer exists: E:\\runs\\example.com-new');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    show(<ScreenshotProgress />, finished());
    fireEvent.click(screen.getByRole('button', { name: /Open Folder/ }));
    await settle();
    expect(screen.getByRole('alert').textContent).toContain('This no longer exists');
  });

  it('offers a comparison with the last run of the same site, and opens nothing by itself', async () => {
    const earlier = run('example.com-old', '2026-11-01T09:00:00.000Z');
    const other = run('other.test-1', '2026-11-20T09:00:00.000Z', { host: 'other.test' });
    show(<ScreenshotProgress />, finished({ runs: [other, earlier] }));
    await settle();
    expect(bridge.listRuns).toHaveBeenCalledWith('E:\\runs');

    fireEvent.click(screen.getByRole('button', { name: /Compare with the run of/ }));
    await settle();
    expect(bridge.compareRuns).toHaveBeenCalledWith('E:\\runs\\example.com-old', 'E:\\runs\\example.com-new');
    expect(screen.getByText(/Comparing/)).toBeTruthy();

    act(() =>
      dispatch({
        type: 'COMPARE_DONE',
        reportFile: 'E:\\runs\\example.com-new\\diff-report\\index.html',
        counts: { changed: 1, added: 0, removed: 0, unchanged: 1 },
      }),
    );
    expect(screen.getByText(/1 page differ: 1 changed, 0 added, 0 removed\. 1 unchanged\./)).toBeTruthy();
    // The report waits to be asked for
    expect(bridge.openPath).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Open Comparison/ }));
    expect(bridge.openPath).toHaveBeenCalledWith('E:\\runs\\example.com-new\\diff-report\\index.html');
  });

  it('offers no comparison when this is the first run of the site', async () => {
    show(<ScreenshotProgress />, finished({ runs: [run('example.com-new', '2026-11-23T09:00:00.000Z')] }));
    await settle();
    expect(screen.queryByRole('button', { name: /Compare with/ })).toBeNull();
  });

  it('reports a comparison that fails, and leaves the capture as it was', async () => {
    show(<ScreenshotProgress />, finished({ runs: [run('example.com-old', '2026-11-01T09:00:00.000Z')] }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /Compare with the run of/ }));
    await settle();
    act(() => dispatch({ type: 'COMPARE_ERROR', error: 'E:\\runs\\example.com-old has no manifest.json' }));

    expect(screen.getByText(/Could not compare these runs\. E:\\runs\\example\.com-old has no manifest\.json/)).toBeTruthy();
    expect(screen.getByText(/1 screenshot saved/)).toBeTruthy();
  });

  it('calls a stopped capture stopped, and counts what was left', () => {
    show(<ScreenshotProgress />, finished({
      screenshotProgress: new Map([[SITE, { status: 'done', file: 'index.png' }], ['https://example.com/about', { status: 'pending' }]]),
    }));
    expect(screen.getByText('Capture stopped')).toBeTruthy();
    expect(screen.getByText(/1 not captured because the run was stopped/)).toBeTruthy();
  });
});

describe('past runs', () => {
  const older = run('example.com-old', '2026-11-01T09:00:00.000Z');
  const newer = run('example.com-new', '2026-11-20T09:00:00.000Z', { failed: 2, hasReport: false, viewports: [1280, 375] });

  it('lists the runs in the runs folder', async () => {
    show(<RunsScreen />, { runs: [newer, older], runsDir: 'E:\\runs' });
    await settle();
    expect(bridge.listRuns).toHaveBeenCalledWith('E:\\runs');
    act(() => dispatch({ type: 'RUNS_LOADED', dir: 'E:\\runs', runs: [newer, older] }));

    expect(screen.getAllByText('example.com')).toHaveLength(2);
    expect(screen.getByText(/Desktop, Mobile/)).toBeTruthy();
    expect(screen.getByText(/2 failed/)).toBeTruthy();
    // Only a run that has a report offers to open it
    expect(screen.getAllByRole('button', { name: /Report/ })).toHaveLength(1);
  });

  it('compares the two ticked runs, older first, whichever was ticked first', async () => {
    show(<RunsScreen />, { runs: [newer, older], runsDir: 'E:\\runs' });
    await settle();
    const compare = screen.getByRole('button', { name: /^Compare$/ }) as HTMLButtonElement;
    expect(compare.disabled).toBe(true);

    const [newerBox, olderBox] = screen.getAllByRole('checkbox');
    fireEvent.click(newerBox);
    expect(compare.disabled).toBe(true);
    fireEvent.click(olderBox);
    fireEvent.click(compare);
    await settle();

    expect(bridge.compareRuns).toHaveBeenCalledWith(older.dir, newer.dir);
  });

  it('says what the screen is for when there are no runs yet', async () => {
    show(<RunsScreen />);
    await settle();
    act(() => dispatch({ type: 'RUNS_LOADED', dir: 'E:\\runs', runs: [] }));
    expect(screen.getByText(/No runs in this folder yet/)).toBeTruthy();
  });

  it('reads the list again when a run has gone since it was listed', async () => {
    bridge.openPath.mockRejectedValue('This no longer exists: E:\\runs\\example.com-old');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    show(<RunsScreen />, { runs: [older], runsDir: 'E:\\runs' });
    await settle();
    bridge.listRuns.mockClear();

    fireEvent.click(screen.getByRole('button', { name: /Folder/ }));
    await settle();
    expect(screen.getByRole('alert').textContent).toContain('This no longer exists');
    expect(bridge.listRuns).toHaveBeenCalledTimes(1);
  });

  it('shows the list as empty, with the reason, when the folder cannot be read', async () => {
    bridge.listRuns.mockRejectedValue('The capture engine is not running.');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    show(<RunsScreen />);
    await settle();
    expect(screen.getByRole('alert').textContent).toContain('not running');
    expect(screen.getByText(/No runs in this folder yet/)).toBeTruthy();
  });
});

describe('when things go wrong in the engine', () => {
  const start = async () => {
    show(<App />, { engine: { status: 'starting' } }, false);
    await settle();
    emit('sidecar-message', { type: 'setup-complete', id: 'prepare-req-1' });
  };

  it('offers to start the engine again when it stops, and keeps the pages it had found', async () => {
    await start();
    fireEvent.change(screen.getByLabelText('Website address'), { target: { value: 'example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /Map Site/ }));
    await settle();
    emit('sidecar-message', { type: 'page-discovered', id: 'req-2', url: SITE, depth: 0, parentUrl: '' });
    emit('sidecar-message', { type: 'page-discovered', id: 'req-2', url: 'https://example.com/about', depth: 1, parentUrl: SITE });

    emit('sidecar-error', 'The capture engine stopped unexpectedly.');
    expect(screen.getByText("Spinneret's capture engine isn't running")).toBeTruthy();
    expect(screen.getByText('The capture engine stopped unexpectedly.')).toBeTruthy();

    bridge.prepareEngine.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Try Again/ }));
    expect(bridge.prepareEngine).toHaveBeenCalledTimes(1);
    emit('sidecar-message', { type: 'setup-complete', id: 'prepare-req-3' });

    // Back on the page list, no longer "crawling", with both pages still there
    expect(screen.getByText('2 pages found')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Stop Crawl/ })).toBeNull();
  });

  it('explains a crawl that fails, and returns to the address box', async () => {
    await start();
    fireEvent.change(screen.getByLabelText('Website address'), { target: { value: 'exmaple.com' } });
    fireEvent.click(screen.getByRole('button', { name: /Map Site/ }));
    await settle();
    emit('sidecar-message', { type: 'error', id: 'req-2', error: 'page.goto: net::ERR_NAME_NOT_RESOLVED at https://exmaple.com/' });

    expect(screen.getByText(/That address could not be found/)).toBeTruthy();
    expect(screen.getByText(/ERR_NAME_NOT_RESOLVED/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect((screen.getByLabelText('Website address') as HTMLInputElement).value).toBe('https://exmaple.com/');
  });

  it('keeps a failed comparison on its own screen instead of the error screen', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: /Past Runs/ }));
    await settle();
    act(() => dispatch({ type: 'COMPARE_START', oldDir: 'a', newDir: 'b' }));
    emit('sidecar-message', { type: 'error', id: 'diff-req-9', error: 'a has no manifest.json' });

    expect(screen.getByText('Past Runs')).toBeTruthy();
    expect(screen.getByText(/Could not compare these runs\. a has no manifest\.json/)).toBeTruthy();
    expect(screen.queryByText('Something went wrong')).toBeNull();
  });

  it('shows why setup failed, with a way to try again', async () => {
    show(<App />, { engine: { status: 'starting' } }, false);
    await settle();
    emit('sidecar-message', { type: 'error', id: 'prepare-req-1', error: 'Download failed: ENOSPC: no space left on device' });
    expect(screen.getByText(/The disk is full/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Try Again/ })).toBeTruthy();
  });

  it('says so when asking for the engine fails outright', async () => {
    bridge.prepareEngine.mockRejectedValue('The capture engine could not be started: node.exe is missing');
    show(<App />, { engine: { status: 'starting' } }, false);
    await settle();
    expect(screen.getByText(/could not be started: node\.exe is missing/)).toBeTruthy();
  });

  it('reports a failure nothing else caught, without leaving the screen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await start();
    act(() => {
      const event = new Event('unhandledrejection') as Event & { reason?: unknown };
      event.reason = new Error('EBUSY: resource busy or locked');
      window.dispatchEvent(event);
    });
    expect(screen.getByRole('alert').textContent).toContain('in use by another program');
    expect(screen.getByRole('button', { name: /Map Site/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers a newer version and installs it on request', async () => {
    let report: (fraction: number | null) => void = () => {};
    let finish: () => void = () => {};
    const install = vi.fn((onProgress: (fraction: number | null) => void) => {
      report = onProgress;
      return new Promise<void>((resolve) => { finish = resolve; });
    });
    bridge.findUpdate.mockResolvedValue({ version: '9.9.9', install });
    show(<App />, {}, false);
    await settle();
    expect(offer()?.textContent).toContain('Spinneret 9.9.9 is available.');

    fireEvent.click(screen.getByRole('button', { name: 'Update and restart' }));
    expect(install).toHaveBeenCalledTimes(1);
    act(() => report(0.42));
    expect(offer()?.textContent).toContain('Downloading Spinneret 9.9.9… 42%');
    expect(screen.queryByRole('button', { name: 'Update and restart' })).toBeNull();
    act(() => report(1));
    expect(offer()?.textContent).toContain('Spinneret will close and open again');
    finish();
  });

  it('says nothing when there is no newer version, or when looking fails', async () => {
    bridge.findUpdate.mockResolvedValue(null);
    const first = show(<App />, {}, false);
    await settle();
    expect(offer()).toBeNull();
    first.unmount();

    vi.spyOn(console, 'warn').mockImplementation(() => {});
    bridge.findUpdate.mockRejectedValue(new Error('offline'));
    show(<App />, {}, false);
    await settle();
    expect(offer()).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('puts the offer away on Later, and holds it back during a run', async () => {
    bridge.findUpdate.mockResolvedValue({ version: '9.9.9', install: vi.fn() });
    show(<App />, { crawlStatus: 'crawling' }, false);
    await settle();
    expect(offer()?.textContent).toContain('once this run has finished');
    expect((screen.getByRole('button', { name: 'Update and restart' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(offer()).toBeNull();
  });

  it('says why an update could not be installed and offers it again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    bridge.findUpdate.mockResolvedValue({ version: '9.9.9', install: vi.fn().mockRejectedValue(new Error('The signature verification failed')) });
    show(<App />, {}, false);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Update and restart' }));
    await settle();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Update and restart' })).toBeTruthy();
  });

  it('shows a way out when a screen itself fails to draw', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Broken = () => {
      throw new Error('cannot read properties of undefined');
    };
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Spinneret ran into a problem')).toBeTruthy();
    expect(screen.getByText('cannot read properties of undefined')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start Over' })).toBeTruthy();
  });
});

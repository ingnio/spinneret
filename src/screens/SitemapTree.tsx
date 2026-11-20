import { CheckSquare, Square, StopCircle, Camera, RotateCcw, FolderOpen } from 'lucide-react';
import { useAppState, useAppDispatch } from '../context/AppContext';
import { TreeNode } from '../components/TreeNode';
import { cancelCrawl, startScreenshots, selectOutputDir } from '../lib/tauri';

function urlToPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

export function SitemapTree() {
  const state = useAppState();
  const dispatch = useAppDispatch();

  const isCrawling = state.crawlStatus === 'crawling';
  const isComplete = state.crawlStatus === 'complete' || state.crawlStatus === 'cancelled';

  const handleCancel = async () => {
    try {
      await cancelCrawl();
      dispatch({ type: 'CRAWL_CANCELLED' });
    } catch (err) {
      console.error('Cancel failed:', err);
    }
  };

  const handleStartScreenshots = async () => {
    const selectedUrls = Array.from(state.selection);
    if (selectedUrls.length === 0) return;

    dispatch({ type: 'START_SCREENSHOTS' });
    try {
      await startScreenshots(selectedUrls, state.outputDir, state.settings.cookies, state.settings.chunkHeight, state.settings.screenshotDelay, state.settings.viewports, state.settings.exportPdf, state.settings.headless, state.settings.requestDelayMs, state.settings.maxRetries);
    } catch (err) {
      dispatch({ type: 'SIDECAR_ERROR', error: String(err) });
    }
  };

  const handleSelectDir = async () => {
    const dir = await selectOutputDir();
    if (dir) dispatch({ type: 'SET_OUTPUT_DIR', dir });
  };

  const sortedPages = Array.from(state.pages.values()).sort((a, b) => {
    if (a.status !== b.status) return a.status === 'discovered' ? -1 : 1;
    return a.url.localeCompare(b.url);
  });

  return (
    <div className="screen sitemap-screen">
      <div className="sitemap-header">
        <h2>
          {state.pages.size} pages found
          {isCrawling && <span className="crawling-indicator">crawling</span>}
        </h2>
        <div className="sitemap-controls">
          <button onClick={() => dispatch({ type: 'SELECT_ALL' })} type="button"><CheckSquare size={14} /> Select All</button>
          <button onClick={() => dispatch({ type: 'DESELECT_ALL' })} type="button"><Square size={14} /> Deselect All</button>
          {isCrawling && (
            <button onClick={handleCancel} type="button" className="stop-btn"><StopCircle size={14} /> Stop Crawl</button>
          )}
        </div>
      </div>

      {state.crawlStoppedEarly && (
        <div className="warning-banner">
          Crawl stopped early — max pages limit ({state.settings.maxPages}) reached.
        </div>
      )}

      {state.crawlSitemapPages > 0 && (
        <div className="info-banner">
          {state.crawlSitemapPages} {state.crawlSitemapPages === 1 ? 'page was' : 'pages were'} added from the
          site's sitemap.
        </div>
      )}

      {state.crawlPatternSkipped > 0 && (
        <div className="info-banner">
          {state.crawlPatternSkipped} {state.crawlPatternSkipped === 1 ? 'link was' : 'links were'} left out by
          your URL filters.
        </div>
      )}

      {state.crawlRobotsSkipped > 0 && (
        <div className="warning-banner">
          {state.crawlRobotsSkipped} {state.crawlRobotsSkipped === 1 ? 'link was' : 'links were'} skipped
          because robots.txt disallows {state.crawlRobotsSkipped === 1 ? 'it' : 'them'}.
        </div>
      )}

      <div className="tree-container">
        {sortedPages.map((page) => (
          <TreeNode
            key={page.url}
            path={urlToPath(page.url)}
            status={page.status}
            checked={state.selection.has(page.url)}
            reason={page.reason}
            onToggle={() => dispatch({ type: 'TOGGLE_PAGE', url: page.url })}
          />
        ))}
      </div>

      {isComplete && (
        <div className="sitemap-footer">
          <div className="output-dir">
            <span>Output: {state.outputDir || '(default)'}</span>
            <button onClick={handleSelectDir} type="button"><FolderOpen size={14} /> Change</button>
          </div>
          <div className="footer-actions">
            <button
              onClick={() => dispatch({ type: 'RESET' })}
              type="button"
              className="secondary-btn"
            >
              <RotateCcw size={14} /> New Crawl
            </button>
            <button
              onClick={handleStartScreenshots}
              type="button"
              className="primary-btn"
              disabled={state.selection.size === 0}
            >
              <Camera size={14} /> Start Screenshots ({state.selection.size} pages)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

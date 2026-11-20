import { StopCircle, RefreshCw, RotateCcw, FolderOpen, LayoutGrid } from 'lucide-react';
import { displayPath } from '../lib/url';
import { useAppState, useAppDispatch } from '../context/AppContext';
import { cancelScreenshots, startScreenshots } from '../lib/tauri';

function parseKey(key: string): { url: string; viewport?: number } {
  const sep = key.indexOf('::');
  if (sep === -1) return { url: key };
  return { url: key.slice(0, sep), viewport: Number(key.slice(sep + 2)) };
}

function formatChunkFiles(file: string): string {
  const parts = file.split(', ');
  if (parts.length <= 3) return file;
  return `${parts[0]}, ${parts[1]} … ${parts[parts.length - 1]} (${parts.length} chunks)`;
}

export function ScreenshotProgress() {
  const state = useAppState();
  const dispatch = useAppDispatch();

  const entries = Array.from(state.screenshotProgress.entries());
  const completed = entries.filter(([, v]) => v.status === 'done' || v.status === 'failed').length;
  const total = entries.length;
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;

  const isRunning = state.screenshotStatus === 'running';
  const hasFailed = entries.some(([, v]) => v.status === 'failed');

  const handleRetry = async () => {
    const failedUrls = [...new Set(
      entries
        .filter(([, v]) => v.status === 'failed')
        .map(([key]) => parseKey(key).url),
    )];
    if (failedUrls.length === 0) return;
    dispatch({ type: 'RETRY_FAILED' });
    try {
      await startScreenshots(failedUrls, state.outputDir, state.settings);
    } catch (err) {
      dispatch({ type: 'SIDECAR_ERROR', error: String(err) });
    }
  };

  const handleStop = async () => {
    try {
      await cancelScreenshots();
      dispatch({ type: 'SCREENSHOT_COMPLETE' });
    } catch (err) {
      console.error('Cancel screenshots failed:', err);
    }
  };

  const handleOpenFolder = async () => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_folder', { path: state.outputDir });
    } catch (err) {
      console.error('Failed to open folder:', err);
    }
  };

  // The report is a file in the output folder; the same command that opens a
  // folder opens a file in its default app, here the browser.
  const handleOpenReport = async () => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const separator = state.outputDir.includes('\\') ? '\\' : '/';
      await invoke('open_folder', { path: `${state.outputDir.replace(/[\\/]+$/, '')}${separator}${state.reportFile}` });
    } catch (err) {
      console.error('Failed to open report:', err);
    }
  };

  return (
    <div className="screen screenshot-screen">
      <div className="sitemap-header">
        <h2>Screenshots</h2>
        <div className="sitemap-controls">
          {isRunning && (
            <button onClick={handleStop} type="button" className="stop-btn"><StopCircle size={14} /> Stop Screenshots</button>
          )}
          {!isRunning && hasFailed && (
            <button onClick={handleRetry} type="button" className="primary-btn"><RefreshCw size={14} /> Retry Failed</button>
          )}
        </div>
      </div>

      <div className="progress-bar-container">
        <div className="progress-bar" style={{ width: `${percent}%` }} />
        <span className="progress-text">{completed} of {total} pages completed</span>
      </div>

      <div className="screenshot-list">
        {entries.map(([key, progress]) => {
          const { url, viewport } = parseKey(key);
          return (
          <div key={key} className={`screenshot-item status-${progress.status}`}>
            <span className="screenshot-path">
              {displayPath(url, state.url)}
              {viewport && <span className="viewport-label">{viewport}px</span>}
            </span>
            <span className={`badge badge-${progress.status}`}>{progress.status}</span>
            {progress.status === 'done' && progress.file && (
              <span className="screenshot-file">{formatChunkFiles(progress.file)}</span>
            )}
            {progress.status === 'failed' && progress.error && (
              <span className="screenshot-error">{progress.error}</span>
            )}
          </div>
          );
        })}
      </div>

      {state.pdfStatus === 'generating' && (
        <div className="pdf-status">Generating PDF...</div>
      )}
      {state.pdfStatus === 'done' && state.pdfFile && (
        <div className="pdf-status pdf-done">PDF saved: {state.pdfFile}</div>
      )}
      {state.pdfStatus === 'failed' && state.pdfError && (
        <div className="pdf-status pdf-failed">PDF failed: {state.pdfError}</div>
      )}

      {!isRunning && (
        <div className="sitemap-footer">
          <div className="footer-actions">
            <button onClick={() => dispatch({ type: 'RESET' })} type="button" className="secondary-btn">
              <RotateCcw size={14} /> New Crawl
            </button>
            <button onClick={handleOpenFolder} type="button" className={state.reportFile ? 'secondary-btn' : 'primary-btn'}>
              <FolderOpen size={14} /> Open Output Folder
            </button>
            {state.reportFile && (
              <button onClick={handleOpenReport} type="button" className="primary-btn">
                <LayoutGrid size={14} /> Open Report
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

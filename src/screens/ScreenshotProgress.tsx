import { useEffect, useMemo, type CSSProperties } from 'react';
import { StopCircle, RefreshCw, RotateCcw, FolderOpen, LayoutGrid, ArrowLeft, GitCompare } from 'lucide-react';
import { displayPath } from '../lib/url';
import { useAppState, useAppDispatch, useNotify } from '../context/AppContext';
import { explainError } from '../lib/errors';
import { CompareStatus } from '../components/CompareStatus';
import { cancelScreenshots, compareRuns, joinPath, listRuns, openPath, parentDir, startScreenshots } from '../lib/tauri';
import { formatDuration, formatWhen, plural } from '../lib/format';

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

const STATUS_LABELS: Record<string, string> = {
  pending: 'waiting',
  'in-progress': 'capturing',
  done: 'done',
  failed: 'failed',
};

/** Two spellings of the same folder compare equal. */
const samePath = (a: string, b: string) =>
  a.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase() === b.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();

export function ScreenshotProgress() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const notify = useNotify();

  const entries = Array.from(state.screenshotProgress.entries());
  const done = entries.filter(([, v]) => v.status === 'done').length;
  const failed = entries.filter(([, v]) => v.status === 'failed').length;
  const completed = done + failed;
  const total = entries.length;
  const notRun = total - completed;
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
  const pageCount = new Set(entries.map(([key]) => parseKey(key).url)).size;
  const widths = state.settings.viewports.length;

  const isRunning = state.screenshotStatus === 'running';
  const hasFailed = failed > 0;

  // Once the capture is over, look for an earlier run of the same site in the
  // same folder: it is what this one is most likely to be compared with.
  const runsDir = parentDir(state.outputDir);
  useEffect(() => {
    if (isRunning || !state.outputDir) return;
    dispatch({ type: 'RUNS_LOADING', dir: runsDir });
    listRuns(runsDir).catch(() => dispatch({ type: 'RUNS_LOADED', dir: runsDir, runs: [] }));
  }, [isRunning, state.outputDir, runsDir, dispatch]);

  const previous = useMemo(() => {
    let host = '';
    try {
      host = new URL(state.url).host;
    } catch {
      return undefined;
    }
    if (state.runsDir !== runsDir) return undefined;
    return state.runs.find((run) => run.host === host && !samePath(run.dir, state.outputDir));
  }, [state.runs, state.runsDir, runsDir, state.url, state.outputDir]);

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
    } catch (err) {
      notify(err);
    }
    dispatch({ type: 'SCREENSHOT_COMPLETE' });
  };

  const open = (path: string) => openPath(path).catch(notify);

  const handleCompare = async () => {
    if (!previous) return;
    dispatch({ type: 'COMPARE_START', oldDir: previous.dir, newDir: state.outputDir });
    try {
      await compareRuns(previous.dir, state.outputDir);
    } catch (err) {
      dispatch({ type: 'COMPARE_ERROR', error: String(err) });
    }
  };

  const elapsed =
    state.captureStartedAt && state.captureFinishedAt ? formatDuration(state.captureFinishedAt - state.captureStartedAt) : '';
  const heading = isRunning ? 'Capturing' : notRun > 0 ? 'Capture stopped' : hasFailed ? 'Capture finished with failures' : 'Capture finished';

  return (
    <div className="screen screenshot-screen">
      <div className="sitemap-header">
        <h2 className={isRunning ? 'state-busy' : hasFailed || notRun > 0 ? 'state-warn' : 'state-done'}>{heading}</h2>
        <div className="sitemap-controls">
          {isRunning && (
            <button onClick={handleStop} type="button" className="stop-btn"><StopCircle size={14} /> Stop</button>
          )}
          {!isRunning && hasFailed && (
            <button onClick={handleRetry} type="button" className="primary-btn"><RefreshCw size={14} /> Retry Failed</button>
          )}
        </div>
      </div>

      {/* The bar's fill and the label's two colours both follow this one value. */}
      <div className="progress-bar-container" style={{ '--progress': `${percent}%` } as CSSProperties}>
        <div className="progress-bar" />
        <span className="progress-text">
          {completed} of {plural(total, 'screenshot')}
          {widths > 1 && ` (${plural(pageCount, 'page')} at ${plural(widths, 'width')})`}
        </span>
      </div>

      {!isRunning && (
        <div className="run-result">
          <p>
            {plural(done, 'screenshot')} saved{elapsed && ` in ${elapsed}`}.
            {hasFailed && <strong className="run-result-failed"> {failed} failed.</strong>}
            {notRun > 0 && ` ${notRun} not captured because the run was stopped.`}
          </p>
          <button type="button" className="path-link" title="Open this folder" onClick={() => open(state.outputDir)}>
            <FolderOpen size={14} /> {state.outputDir}
          </button>
          {state.pdfStatus === 'done' && state.pdfFile && <p className="run-result-note">PDF saved: {state.pdfFile}</p>}
          {state.pdfStatus === 'failed' && state.pdfError && <p className="run-result-note run-result-failed">PDF failed: {state.pdfError}</p>}
          {done > 0 && previous && state.compare.status === 'idle' && (
            <button type="button" className="secondary-btn" onClick={handleCompare}>
              <GitCompare size={14} /> Compare with the run of {formatWhen(previous.capturedAt)}
            </button>
          )}
          <CompareStatus />
        </div>
      )}

      <div className="screenshot-list">
        {entries.map(([key, progress]) => {
          const { url, viewport } = parseKey(key);
          return (
          <div key={key} className={`screenshot-item status-${progress.status}`}>
            <span className="screenshot-path">
              {displayPath(url, state.url)}
              {viewport && <span className="viewport-label">{viewport}px</span>}
            </span>
            <span className={`badge badge-${progress.status}`}>{STATUS_LABELS[progress.status] ?? progress.status}</span>
            {progress.status === 'done' && progress.file && (
              <span className="screenshot-file">{formatChunkFiles(progress.file)}</span>
            )}
            {progress.status === 'failed' && progress.error && (
              <span className="screenshot-error" title={progress.error}>{explainError(progress.error).message}</span>
            )}
          </div>
          );
        })}
      </div>

      {state.pdfStatus === 'generating' && (
        <div className="pdf-status">Generating PDF...</div>
      )}

      {!isRunning && (
        <div className="sitemap-footer">
          <div className="footer-actions">
            <button onClick={() => dispatch({ type: 'BACK_TO_PAGES' })} type="button" className="secondary-btn footer-left">
              <ArrowLeft size={14} /> Back to Pages
            </button>
            <button onClick={() => dispatch({ type: 'RESET' })} type="button" className="secondary-btn">
              <RotateCcw size={14} /> New Crawl
            </button>
            <button onClick={() => open(state.outputDir)} type="button" className={state.reportFile ? 'secondary-btn' : 'primary-btn'}>
              <FolderOpen size={14} /> Open Folder
            </button>
            {state.reportFile && (
              <button onClick={() => open(joinPath(state.outputDir, state.reportFile))} type="button" className="primary-btn">
                <LayoutGrid size={14} /> Open Report
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

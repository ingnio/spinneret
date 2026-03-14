import { useAppState, useAppDispatch } from '../context/AppContext';
import { cancelScreenshots } from '../lib/tauri';

function urlToPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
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

  return (
    <div className="screen screenshot-screen">
      <h2>Screenshots</h2>

      <div className="progress-bar-container">
        <div className="progress-bar" style={{ width: `${percent}%` }} />
        <span className="progress-text">{completed} of {total} pages completed</span>
      </div>

      <div className="screenshot-list">
        {entries.map(([url, progress]) => (
          <div key={url} className={`screenshot-item status-${progress.status}`}>
            <span className="screenshot-path">{urlToPath(url)}</span>
            <span className={`badge badge-${progress.status}`}>{progress.status}</span>
            {progress.status === 'done' && progress.file && (
              <span className="screenshot-file">{formatChunkFiles(progress.file)}</span>
            )}
            {progress.status === 'failed' && progress.error && (
              <span className="screenshot-error">{progress.error}</span>
            )}
          </div>
        ))}
      </div>

      <div className="footer-actions" style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border-subtle)' }}>
        {isRunning && (
          <button onClick={handleStop} type="button" className="stop-btn">
            Stop Screenshots
          </button>
        )}
        {!isRunning && (
          <>
            <button onClick={() => dispatch({ type: 'RESET' })} type="button" className="secondary-btn">
              New Crawl
            </button>
            <button onClick={handleOpenFolder} type="button" className="primary-btn">
              Open Output Folder
            </button>
          </>
        )}
      </div>
    </div>
  );
}

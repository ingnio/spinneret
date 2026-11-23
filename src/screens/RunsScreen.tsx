import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, FolderOpen, GitCompare, LayoutGrid, RefreshCw, Search } from 'lucide-react';
import { useAppState, useAppDispatch, useNotify, type RunInfo } from '../context/AppContext';
import { CompareStatus } from '../components/CompareStatus';
import { SyncNote } from '../components/SettingsPanel';
import { compareRuns, defaultRunsDir, joinPath, listRuns, openPath, selectOutputDir } from '../lib/tauri';
import { formatWhen, plural, widthName } from '../lib/format';

/** Every run saved in the runs folder, with any two of them comparable. */
export function RunsScreen() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const notify = useNotify();
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    let dir = state.settings.outputBaseDir;
    try {
      dir = dir || (await defaultRunsDir());
    } catch (err) {
      notify(err);
      return;
    }
    dispatch({ type: 'RUNS_LOADING', dir });
    listRuns(dir).catch((err) => {
      notify(err);
      dispatch({ type: 'RUNS_LOADED', dir, runs: [] });
    });
  }, [state.settings.outputBaseDir, dispatch, notify]);

  useEffect(() => {
    setPicked([]);
    load();
  }, [load]);

  const handleChangeFolder = async () => {
    try {
      const dir = await selectOutputDir();
      if (dir) dispatch({ type: 'SET_SETTINGS', settings: { outputBaseDir: dir } });
    } catch (err) {
      notify(err);
    }
  };

  const toggle = (dir: string) => {
    dispatch({ type: 'COMPARE_CLEAR' });
    setPicked((current) => (current.includes(dir) ? current.filter((d) => d !== dir) : [...current, dir].slice(-2)));
  };

  // The older of the two is the "before", whichever was ticked first
  const pair = picked
    .map((dir) => state.runs.find((run) => run.dir === dir))
    .filter((run): run is RunInfo => run !== undefined)
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));

  const handleCompare = async () => {
    if (pair.length !== 2) return;
    dispatch({ type: 'COMPARE_START', oldDir: pair[0].dir, newDir: pair[1].dir });
    try {
      await compareRuns(pair[0].dir, pair[1].dir);
    } catch (err) {
      dispatch({ type: 'COMPARE_ERROR', error: String(err) });
    }
  };

  // A run deleted since the list was read cannot be opened: say so, and read the list again
  const open = (path: string) =>
    openPath(path).catch((err) => {
      notify(err);
      load();
    });
  const needle = query.trim().toLowerCase();
  const shown = state.runs.filter((run) => !needle || run.host.toLowerCase().includes(needle) || run.name.toLowerCase().includes(needle));
  const comparing = state.compare.status === 'running';

  return (
    <div className="screen sitemap-screen runs-screen">
      <div className="sitemap-header">
        <h2 className={state.runsLoading ? 'state-busy' : 'state-done'}>Past Runs</h2>
        <div className="sitemap-controls">
          <button onClick={load} type="button"><RefreshCw size={14} /> Refresh</button>
        </div>
      </div>

      <div className="output-dir">
        <span title={state.runsDir}>Runs folder: {state.runsDir || '…'}</span>
        <button onClick={handleChangeFolder} type="button"><FolderOpen size={14} /> Change</button>
      </div>
      <SyncNote path={state.runsDir} />

      {state.runs.length > 8 && (
        <label className="page-search">
          <Search size={14} />
          <input
            type="search"
            placeholder="Find a site"
            aria-label="Find a site"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      )}

      <div className="tree-container">
        {!state.runsLoading && state.runs.length === 0 && (
          <p className="empty-note">
            No runs in this folder yet. Capture a site and it will be listed here, ready to compare with the next
            capture of the same site.
          </p>
        )}
        {shown.map((run) => {
          const checked = picked.includes(run.dir);
          return (
            <div key={run.dir} className={`run-row ${checked ? 'picked' : ''}`}>
              <label>
                <input type="checkbox" checked={checked} disabled={comparing} onChange={() => toggle(run.dir)} />
                <span className="run-host">{run.host || run.name}</span>
                <span className="run-when">{formatWhen(run.capturedAt)}</span>
                <span className="run-detail">
                  {plural(run.pages, 'page')} · {run.viewports.map(widthName).join(', ')}
                  {run.failed > 0 && <span className="run-result-failed"> · {run.failed} failed</span>}
                </span>
              </label>
              <span className="run-actions">
                {run.hasReport && (
                  <button type="button" title="Open this run's report" onClick={() => open(joinPath(run.dir, 'index.html'))}>
                    <LayoutGrid size={14} /> Report
                  </button>
                )}
                <button type="button" title="Open this run's folder" onClick={() => open(run.dir)}>
                  <FolderOpen size={14} /> Folder
                </button>
              </span>
            </div>
          );
        })}
      </div>

      <div className="sitemap-footer">
        <CompareStatus />
        <div className="footer-actions">
          <button onClick={() => dispatch({ type: 'SET_VIEW', view: 'main' })} type="button" className="secondary-btn footer-left">
            <ArrowLeft size={14} /> Back
          </button>
          <span className="footer-hint">
            {pair.length === 2
              ? `${formatWhen(pair[0].capturedAt)} → ${formatWhen(pair[1].capturedAt)}`
              : 'Tick two runs to compare them.'}
          </span>
          <button onClick={handleCompare} type="button" className="primary-btn" disabled={pair.length !== 2 || comparing}>
            <GitCompare size={14} /> {comparing ? 'Comparing…' : 'Compare'}
          </button>
        </div>
      </div>
    </div>
  );
}

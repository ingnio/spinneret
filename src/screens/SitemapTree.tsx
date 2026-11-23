import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckSquare, Square, StopCircle, Camera, RotateCcw, FolderOpen, Search, ChevronDown, ChevronRight } from 'lucide-react';
import { displayPath } from '../lib/url';
import { useAppState, useAppDispatch, useNotify, defaultSettings, type PageNode } from '../context/AppContext';
import { TreeNode } from '../components/TreeNode';
import { SettingsPanel, SettingsToggle, SyncNote } from '../components/SettingsPanel';
import { cancelCrawl, startScreenshots, selectOutputDir } from '../lib/tauri';
import { plural, sectionOf, settingsSummary, type SettingsTab } from '../lib/format';

interface Section {
  name: string;
  pages: PageNode[];
}

/** A section's tick box: ticked when all its pages are, part-ticked when some are. */
function SectionCheckbox({ all, some, label, onChange }: { all: boolean; some: boolean; label: string; onChange: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some && !all;
  }, [all, some]);
  return <input ref={ref} type="checkbox" checked={all} onChange={onChange} aria-label={label} />;
}

export function SitemapTree() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const notify = useNotify();
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('capture');

  const isCrawling = state.crawlStatus === 'crawling';
  const isComplete = state.crawlStatus === 'complete' || state.crawlStatus === 'cancelled';

  const handleCancel = async () => {
    try {
      await cancelCrawl();
    } catch (err) {
      notify(err);
    }
    // Stopped either way as far as this screen goes: the pages found so far stay
    dispatch({ type: 'CRAWL_CANCELLED' });
  };

  const handleStartScreenshots = async () => {
    const selectedUrls = Array.from(state.selection);
    if (selectedUrls.length === 0) return;

    dispatch({ type: 'START_SCREENSHOTS' });
    try {
      await startScreenshots(selectedUrls, state.outputDir, state.settings);
    } catch (err) {
      dispatch({ type: 'SIDECAR_ERROR', error: String(err) });
    }
  };

  const handleSelectDir = async () => {
    try {
      const dir = await selectOutputDir();
      if (dir) dispatch({ type: 'SET_OUTPUT_DIR', dir });
    } catch (err) {
      notify(err);
    }
  };

  const needle = query.trim().toLowerCase();

  // Pages that match the search, grouped by the part of the site they are in.
  // A section with a single page is not worth a heading, so those share one.
  const { sections, shown } = useMemo(() => {
    const matching = Array.from(state.pages.values())
      .filter((page) => !needle || displayPath(page.url, state.url).toLowerCase().includes(needle))
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'discovered' ? -1 : 1;
        return a.url.localeCompare(b.url);
      });

    const byName = new Map<string, PageNode[]>();
    for (const page of matching) {
      const name = sectionOf(page.url, state.url);
      byName.set(name, [...(byName.get(name) ?? []), page]);
    }
    const top: PageNode[] = [];
    const grouped: Section[] = [];
    for (const [name, pages] of byName) {
      if (pages.length < 2 || name === '/') top.push(...pages);
      else grouped.push({ name, pages });
    }
    grouped.sort((a, b) => a.name.localeCompare(b.name));
    top.sort((a, b) => a.url.localeCompare(b.url));
    return {
      sections: top.length > 0 ? [{ name: '', pages: top }, ...grouped] : grouped,
      shown: matching,
    };
  }, [state.pages, state.url, needle]);

  const selectable = (pages: PageNode[]) => pages.filter((p) => p.status === 'discovered').map((p) => p.url);
  const shownUrls = selectable(shown);
  const found = Array.from(state.pages.values()).filter((p) => p.status === 'discovered').length;
  const showHeadings = sections.length > 1;

  const toggleSection = (name: string) => {
    const next = new Set(collapsed);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setCollapsed(next);
  };

  const widths = state.settings.viewports.length;
  const shots = state.selection.size * widths;

  return (
    // With the capture settings open, the page list steps aside for them
    <div className={`screen sitemap-screen ${settingsOpen && isComplete ? 'settings-open' : ''}`}>
      <div className="sitemap-header">
        <h2 className={isCrawling ? 'state-busy' : 'state-done'}>
          {plural(found, 'page')} found
          {isCrawling && <span className="crawling-indicator">crawling</span>}
          {!isCrawling && <span className="heading-note">{state.selection.size} selected</span>}
        </h2>
        <div className="sitemap-controls">
          <button onClick={() => dispatch({ type: 'SELECT_MANY', urls: shownUrls })} type="button">
            <CheckSquare size={14} /> {needle ? 'Select Shown' : 'Select All'}
          </button>
          <button onClick={() => dispatch({ type: 'DESELECT_MANY', urls: shownUrls })} type="button">
            <Square size={14} /> {needle ? 'Deselect Shown' : 'Deselect All'}
          </button>
          {isCrawling && (
            <button onClick={handleCancel} type="button" className="stop-btn"><StopCircle size={14} /> Stop Crawl</button>
          )}
        </div>
      </div>

      {state.crawlStoppedEarly && (
        <div className="warning-banner">
          The crawl stopped at the limit of {plural(state.settings.maxPages, 'page')}, so the site may have more.
          Raise Max Pages in Settings and crawl again to find them.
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

      {state.pages.size > 8 && (
        <label className="page-search">
          <Search size={14} />
          <input
            type="search"
            placeholder="Find pages, e.g. /blog/"
            aria-label="Find pages"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {needle && <span className="page-search-count">{plural(shown.length, 'match', 'matches')}</span>}
        </label>
      )}

      <div className="tree-container">
        {needle && shown.length === 0 && <p className="empty-note">No page matches "{query.trim()}".</p>}
        {isComplete && state.pages.size === 0 && (
          <p className="empty-note">
            No pages were found at {state.url}. Check the address, then choose New Crawl to try again. If the site
            needs a login, add it under Settings, Access.
          </p>
        )}
        {isComplete && state.pages.size > 0 && found === 0 && (
          <p className="empty-note">
            {state.pages.size === 1 ? 'The site could not be opened' : 'None of these pages could be opened'}, so there
            is nothing to capture. The reason is shown below. Choose New Crawl to try another address.
          </p>
        )}
        {sections.map(({ name, pages }) => {
          const urls = selectable(pages);
          const picked = urls.filter((url) => state.selection.has(url)).length;
          // A search opens every section, so a match is never hidden in a closed one
          const isClosed = showHeadings && !needle && collapsed.has(name);
          return (
            <div key={name || 'top'} className="tree-section">
              {showHeadings && (
                <div className="tree-section-head">
                  <SectionCheckbox
                    all={urls.length > 0 && picked === urls.length}
                    some={picked > 0}
                    label={`Select every page in ${name || 'the top level'}`}
                    onChange={() =>
                      dispatch({ type: picked === urls.length ? 'DESELECT_MANY' : 'SELECT_MANY', urls })
                    }
                  />
                  <button type="button" className="tree-section-toggle" aria-expanded={!isClosed} onClick={() => toggleSection(name)}>
                    {isClosed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    <span className="tree-section-name">{name || 'Top level'}</span>
                    <span className="tree-section-count">
                      {picked} of {plural(urls.length, 'page')}
                    </span>
                  </button>
                </div>
              )}
              {!isClosed &&
                pages.map((page) => (
                  <TreeNode
                    key={page.url}
                    path={displayPath(page.url, state.url)}
                    status={page.status}
                    checked={state.selection.has(page.url)}
                    reason={page.reason}
                    onToggle={() => dispatch({ type: 'TOGGLE_PAGE', url: page.url })}
                  />
                ))}
            </div>
          );
        })}
      </div>

      {isComplete && (
        <div className="sitemap-footer">
          {/* Widths, delays and outputs only matter from here on, so they can still be changed */}
          <div className="capture-settings">
            <div className="run-summary">
              {settingsSummary(state.settings, 'capture').map(({ label, tab, changed }) => (
                <button
                  key={label}
                  type="button"
                  className={`summary-chip ${changed ? 'changed' : ''}`}
                  title="Click to edit"
                  onClick={() => {
                    setSettingsTab(tab);
                    setSettingsOpen(true);
                  }}
                >
                  {label}
                </button>
              ))}
              <SettingsToggle open={settingsOpen} label="Capture Settings" onClick={() => setSettingsOpen(!settingsOpen)} />
            </div>
            <SettingsPanel
              hideToggle
              settings={state.settings}
              onChange={(s) => dispatch({ type: 'SET_SETTINGS', settings: s })}
              onReset={() => dispatch({ type: 'SET_SETTINGS', settings: defaultSettings })}
              tabs={['capture', 'output']}
              label="Capture Settings"
              open={settingsOpen}
              onOpenChange={setSettingsOpen}
              tab={settingsTab}
              onTabChange={setSettingsTab}
            />
          </div>

          <div className="output-dir">
            <span title={state.outputDir}>Save to: {state.outputDir || '(not set)'}</span>
            <button onClick={handleSelectDir} type="button"><FolderOpen size={14} /> Change</button>
          </div>
          {!state.outputDir && (
            <p className="sync-note">Choose a folder to save the screenshots in before capturing.</p>
          )}
          <SyncNote path={state.outputDir} />

          <div className="footer-actions">
            {confirmingReset ? (
              <span className="confirm-inline" role="alertdialog" aria-label="Discard this crawl?">
                Discard these {plural(found, 'page')}?
                <button onClick={() => dispatch({ type: 'RESET' })} type="button" className="stop-btn">Discard</button>
                <button onClick={() => setConfirmingReset(false)} type="button" className="secondary-btn" autoFocus>Keep</button>
              </span>
            ) : (
              // With nothing found there is nothing to lose, so no question is asked
              <button
                onClick={() => (found > 0 ? setConfirmingReset(true) : dispatch({ type: 'RESET' }))}
                type="button"
                className="secondary-btn"
              >
                <RotateCcw size={14} /> New Crawl
              </button>
            )}
            <button
              onClick={handleStartScreenshots}
              type="button"
              className="primary-btn"
              disabled={state.selection.size === 0 || !state.outputDir}
            >
              <Camera size={14} /> Capture {plural(state.selection.size, 'page')}
              {widths > 1 && ` (${plural(shots, 'screenshot')})`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

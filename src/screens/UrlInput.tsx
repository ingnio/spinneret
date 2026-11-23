import { useState } from 'react';
import { Globe, History } from 'lucide-react';
import { useAppState, useAppDispatch, defaultSettings } from '../context/AppContext';
import { SettingsPanel, SettingsToggle } from '../components/SettingsPanel';
import { newRunDir, startCrawl, splitPatterns } from '../lib/tauri';
import { normalizeUrl, settingsSummary, type SettingsTab } from '../lib/format';

export function UrlInput() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const [error, setError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('crawl');

  const handleSubmit = async () => {
    // "example.com" is what people type; the scheme is filled in for them
    const url = normalizeUrl(state.url);
    if (!url) {
      setError('Enter a web address, such as example.com');
      return;
    }
    setError('');
    dispatch({ type: 'SET_URL', url });

    try {
      dispatch({ type: 'SET_OUTPUT_DIR', dir: await newRunDir(state.settings.outputBaseDir, url) });
    } catch {
      // No folder could be worked out; one can be picked on the next screen
    }

    dispatch({ type: 'START_CRAWL' });
    try {
      await startCrawl(
        url,
        state.settings.maxDepth,
        state.settings.maxPages,
        state.settings.concurrency,
        state.settings.cookies,
        state.settings.headless,
        state.settings.loginUrl,
        state.settings.loginUsername,
        state.settings.loginPassword,
        state.settings.requestDelayMs,
        state.settings.maxRetries,
        state.settings.respectRobots,
        state.settings.useSitemap,
        state.settings.includeSubdomains,
        splitPatterns(state.settings.includePatterns),
        splitPatterns(state.settings.excludePatterns),
      );
    } catch (err) {
      console.error('startCrawl invoke failed:', err);
      dispatch({ type: 'CRAWL_ERROR', error: String(err) });
    }
  };

  const openSettings = (tab: SettingsTab) => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  return (
    // With the settings open the logo steps aside, so the panel is in view
    <div className={`screen url-input-screen ${settingsOpen ? 'compact' : ''}`}>
      <img src="/splash.png" alt="" width={200} height={200} className="app-logo" />
      <h1>Spinneret</h1>
      <p className="tagline">Crawl. Capture. Catalog.</p>
      <div className="url-form">
        <input
          type="text"
          inputMode="url"
          autoFocus
          spellCheck={false}
          aria-label="Website address"
          placeholder="example.com"
          value={state.url}
          onChange={(e) => {
            dispatch({ type: 'SET_URL', url: e.target.value });
            setError('');
          }}
          onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
        />
        <button onClick={handleSubmit} type="button"><Globe size={16} /> Map Site</button>
      </div>
      {error && <p className="error">{error}</p>}

      {/* What the run will do, so a setting left over from last time is not a surprise */}
      <div className="run-summary" aria-label="Settings for this run">
        {settingsSummary(state.settings).map(({ label, tab, changed }) => (
          <button
            key={label}
            type="button"
            className={`summary-chip ${changed ? 'changed' : ''}`}
            title={changed ? 'Changed from the default. Click to edit.' : 'Click to edit'}
            onClick={() => openSettings(tab)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="home-actions">
        <SettingsToggle open={settingsOpen} onClick={() => setSettingsOpen(!settingsOpen)} />
        <button type="button" className="settings-toggle plain" onClick={() => dispatch({ type: 'SET_VIEW', view: 'runs' })}>
          <History size={14} /> Past Runs
        </button>
      </div>

      <SettingsPanel
        settings={state.settings}
        onChange={(s) => dispatch({ type: 'SET_SETTINGS', settings: s })}
        onReset={() => dispatch({ type: 'SET_SETTINGS', settings: defaultSettings })}
        hideToggle
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        tab={settingsTab}
        onTabChange={setSettingsTab}
      />
    </div>
  );
}

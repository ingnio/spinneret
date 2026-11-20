import { useState } from 'react';
import { Globe } from 'lucide-react';
import { useAppState, useAppDispatch, defaultSettings } from '../context/AppContext';
import { SettingsPanel } from '../components/SettingsPanel';
import { startCrawl, splitPatterns } from '../lib/tauri';
import { documentDir, join } from '@tauri-apps/api/path';

function isValidUrl(str: string): boolean {
  try {
    const url = new URL(str);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function UrlInput() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    if (!isValidUrl(state.url)) {
      setError('Please enter a valid http:// or https:// URL');
      return;
    }
    setError('');

    // Compute default output directory if not already set
    if (!state.outputDir) {
      try {
        const domain = new URL(state.url).hostname;
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const docs = await documentDir();
        const dir = await join(docs, 'Spinneret', `${domain}-${timestamp}`);
        dispatch({ type: 'SET_OUTPUT_DIR', dir });
      } catch {
        // Fallback — will be empty, user can pick manually
      }
    }

    dispatch({ type: 'START_CRAWL' });
    try {
      await startCrawl(
        state.url,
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

  return (
    <div className="screen url-input-screen">
      <img src="/splash.png" alt="" width={200} height={200} style={{ objectFit: 'contain' }} className="app-logo" />
      <h1>Spinneret</h1>
      <p className="tagline">Crawl. Capture. Catalog.</p>
      <div className="url-form">
        <input
          type="url"
          placeholder="https://example.com"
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
      <SettingsPanel
        settings={state.settings}
        onChange={(s) => dispatch({ type: 'SET_SETTINGS', settings: s })}
        onReset={() => dispatch({ type: 'SET_SETTINGS', settings: defaultSettings })}
      />
    </div>
  );
}

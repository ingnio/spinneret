import { useState } from 'react';
import { useAppState, useAppDispatch } from '../context/AppContext';
import { SettingsPanel } from '../components/SettingsPanel';
import { startCrawl } from '../lib/tauri';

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
    dispatch({ type: 'START_CRAWL' });
    try {
      await startCrawl(
        state.url,
        state.settings.maxDepth,
        state.settings.maxPages,
        state.settings.concurrency,
        state.settings.cookies,
      );
    } catch (err) {
      dispatch({ type: 'CRAWL_ERROR', error: String(err) });
    }
  };

  return (
    <div className="screen url-input-screen">
      <h1>Spinneret</h1>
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
        <button onClick={handleSubmit} type="button">Map Site</button>
      </div>
      {error && <p className="error">{error}</p>}
      <SettingsPanel
        settings={state.settings}
        onChange={(s) => dispatch({ type: 'SET_SETTINGS', settings: s })}
      />
    </div>
  );
}

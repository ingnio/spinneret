import { useCallback, useEffect } from 'react';
import { useAppState, useAppDispatch } from './context/AppContext';
import { InitScreen } from './screens/InitScreen';
import { prepareEngine } from './lib/tauri';
import { useTauriEvents } from './context/useTauriEvents';
import { UrlInput } from './screens/UrlInput';
import { SitemapTree } from './screens/SitemapTree';
import { ScreenshotProgress } from './screens/ScreenshotProgress';

function App() {
  useTauriEvents();
  const state = useAppState();
  const dispatch = useAppDispatch();

  // Ask for the browser as soon as the window is up. Progress and the result
  // come back as events; a failure to even ask is reported here.
  const startEngine = useCallback(() => {
    dispatch({ type: 'ENGINE_PROGRESS', stage: 'starting' });
    prepareEngine(true).catch((err) => dispatch({ type: 'ENGINE_ERROR', error: String(err) }));
  }, [dispatch]);

  useEffect(() => {
    startEngine();
  }, [startEngine]);

  if (state.engine.status !== 'ready') {
    return <InitScreen onRetry={startEngine} />;
  }

  if (state.crawlStatus === 'error') {
    return (
      <div className="screen error-screen">
        <h2>Error</h2>
        <p>{state.lastError || 'The browser automation process crashed or failed to start.'}</p>
        <button onClick={() => dispatch({ type: 'RESET' })} type="button" className="primary-btn">
          Try Again
        </button>
      </div>
    );
  }

  if (state.screenshotStatus === 'running' || state.screenshotStatus === 'complete') {
    return <ScreenshotProgress />;
  }

  if (state.crawlStatus !== 'idle') {
    return <SitemapTree />;
  }

  return <UrlInput />;
}

export default App;

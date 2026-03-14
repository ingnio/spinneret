import { useAppState, useAppDispatch } from './context/AppContext';
import { useTauriEvents } from './context/useTauriEvents';
import { UrlInput } from './screens/UrlInput';
import { SitemapTree } from './screens/SitemapTree';
import { ScreenshotProgress } from './screens/ScreenshotProgress';

function App() {
  useTauriEvents();
  const state = useAppState();
  const dispatch = useAppDispatch();

  if (state.crawlStatus === 'error' && state.screenshotStatus === 'error') {
    return (
      <div className="screen error-screen">
        <h2>Connection Error</h2>
        <p>The browser automation process crashed or failed to start.</p>
        <button onClick={() => dispatch({ type: 'RESET' })} type="button" className="primary-btn">
          Retry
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

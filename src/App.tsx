import { useCallback, useEffect, type ReactNode } from 'react';
import { useAppState, useAppDispatch, useNotify } from './context/AppContext';
import { InitScreen } from './screens/InitScreen';
import { prepareEngine } from './lib/tauri';
import { useTauriEvents } from './context/useTauriEvents';
import { UrlInput } from './screens/UrlInput';
import { SitemapTree } from './screens/SitemapTree';
import { ScreenshotProgress } from './screens/ScreenshotProgress';
import { RunsScreen } from './screens/RunsScreen';
import { Notice } from './components/Notice';
import { UpdateNotice } from './components/UpdateNotice';
import { explainError } from './lib/errors';

function App() {
  useTauriEvents();
  const state = useAppState();
  const dispatch = useAppDispatch();
  const notify = useNotify();

  // Ask for the browser as soon as the window is up. Progress and the result
  // come back as events; a failure to even ask is reported here.
  const startEngine = useCallback(() => {
    dispatch({ type: 'ENGINE_PROGRESS', stage: 'starting' });
    prepareEngine(true).catch((err) => dispatch({ type: 'ENGINE_ERROR', error: String(err) }));
  }, [dispatch]);

  useEffect(() => {
    startEngine();
  }, [startEngine]);

  // A failure nothing else caught still gets said, rather than passing in silence
  useEffect(() => {
    const onRejection = (event: PromiseRejectionEvent) => notify(event.reason);
    window.addEventListener('unhandledrejection', onRejection);
    return () => window.removeEventListener('unhandledrejection', onRejection);
  }, [notify]);

  let screen: ReactNode;
  if (state.engine.status !== 'ready') {
    screen = <InitScreen onRetry={startEngine} />;
  } else if (state.crawlStatus === 'error') {
    const { message, detail } = explainError(state.lastError || 'The capture engine failed to start or stopped.');
    screen = (
      <div className="screen error-screen" role="alert">
        <h2>Something went wrong</h2>
        <p>{message}</p>
        {detail && <p className="error-detail">{detail}</p>}
        {/* Goes back to where the work was, keeping the address and any pages found */}
        <button onClick={() => dispatch({ type: 'DISMISS_ERROR' })} type="button" className="primary-btn">
          {state.pages.size > 0 ? 'Back to Pages' : 'Back'}
        </button>
      </div>
    );
  } else if (state.view === 'runs') {
    screen = <RunsScreen />;
  } else if (state.screenshotStatus === 'running' || state.screenshotStatus === 'complete') {
    screen = <ScreenshotProgress />;
  } else if (state.crawlStatus !== 'idle') {
    screen = <SitemapTree />;
  } else {
    screen = <UrlInput />;
  }

  return (
    <>
      {screen}
      <UpdateNotice />
      <Notice />
    </>
  );
}

export default App;

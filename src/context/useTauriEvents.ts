import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useAppDispatch, type RunInfo } from './AppContext';

interface SidecarMessage {
  type: string;
  id: string;
  [key: string]: unknown;
}

export function useTauriEvents() {
  const dispatch = useAppDispatch();

  useEffect(() => {
    const unlisten = listen<SidecarMessage>('sidecar-message', (event) => {
      const msg = event.payload;

      switch (msg.type) {
        case 'page-discovered':
          dispatch({
            type: 'PAGE_DISCOVERED',
            page: {
              url: msg.url as string,
              depth: msg.depth as number,
              parentUrl: msg.parentUrl as string,
              status: 'discovered',
            },
          });
          break;

        case 'page-unreachable':
          dispatch({
            type: 'PAGE_UNREACHABLE',
            url: msg.url as string,
            reason: msg.reason as string,
          });
          break;

        case 'crawl-complete':
          dispatch({
            type: 'CRAWL_COMPLETE',
            total: msg.total as number,
            stoppedEarly: msg.stoppedEarly as boolean,
            robotsSkipped: (msg.robotsSkipped as number | undefined) ?? 0,
            sitemapPages: (msg.sitemapPages as number | undefined) ?? 0,
            patternSkipped: (msg.patternSkipped as number | undefined) ?? 0,
          });
          break;

        case 'screenshot-progress':
          dispatch({
            type: 'SCREENSHOT_PROGRESS',
            url: msg.url as string,
            viewport: msg.viewport as number | undefined,
            status: msg.status as 'done' | 'failed',
            file: msg.file as string | undefined,
            error: msg.error as string | undefined,
          });
          break;

        case 'screenshot-started':
          dispatch({ type: 'SCREENSHOT_STARTED', url: msg.url as string, viewport: (msg.viewport as number | null) ?? undefined });
          break;

        case 'runs':
          dispatch({ type: 'RUNS_LOADED', dir: msg.dir as string, runs: (msg.runs as RunInfo[] | null) ?? [] });
          break;

        case 'diff-progress':
          dispatch({ type: 'COMPARE_PROGRESS', done: msg.done as number, total: msg.total as number });
          break;

        case 'diff-complete':
          dispatch({
            type: 'COMPARE_DONE',
            reportFile: msg.reportFile as string,
            counts: {
              changed: msg.changed as number,
              added: msg.added as number,
              removed: msg.removed as number,
              unchanged: msg.unchanged as number,
            },
          });
          break;

        case 'screenshot-complete':
          dispatch({ type: 'SCREENSHOT_COMPLETE' });
          break;

        case 'screenshot-report':
          dispatch({ type: 'SCREENSHOT_REPORT', file: msg.file as string });
          break;

        case 'screenshot-pdf':
          dispatch({
            type: 'SCREENSHOT_PDF',
            status: msg.status as 'generating' | 'done' | 'failed',
            file: msg.file as string | undefined,
            error: msg.error as string | undefined,
          });
          break;

        case 'setup-progress':
          dispatch({
            type: 'ENGINE_PROGRESS',
            stage: msg.stage as 'starting' | 'downloading',
            label: (msg.label as string | null) ?? undefined,
            percent: (msg.percent as number | null) ?? undefined,
            size: (msg.size as string | null) ?? undefined,
          });
          break;

        case 'setup-complete':
          dispatch({ type: 'ENGINE_READY' });
          break;

        case 'error':
          // A failed browser setup has its own screen, with a retry
          if (msg.id.startsWith('prepare-')) dispatch({ type: 'ENGINE_ERROR', error: msg.error as string });
          // A comparison that fails is reported where it was asked for
          else if (msg.id.startsWith('diff-')) dispatch({ type: 'COMPARE_ERROR', error: msg.error as string });
          else if (msg.id.startsWith('runs-')) dispatch({ type: 'RUNS_LOADED', dir: '', runs: [] });
          else dispatch({ type: 'SIDECAR_ERROR', error: msg.error as string });
          break;
      }
    });

    // The engine process stopped or never started. The setup screen takes
    // over, and its Try Again starts the engine afresh.
    const unlistenError = listen<string>('sidecar-error', (event) => {
      dispatch({
        type: 'ENGINE_LOST',
        error: typeof event.payload === 'string' && event.payload ? event.payload : 'The capture engine stopped unexpectedly.',
      });
    });

    return () => {
      unlisten.then((fn) => fn());
      unlistenError.then((fn) => fn());
    };
  }, [dispatch]);
}

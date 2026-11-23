import { RefreshCw } from 'lucide-react';
import { useAppState } from '../context/AppContext';
import { explainError } from '../lib/errors';

interface Props {
  onRetry: () => void;
}

/**
 * Shown until the browser engine is usable: at launch, during the one-off
 * browser download, and briefly whenever the browser is restarted in another
 * mode.
 */
export function InitScreen({ onRetry }: Props) {
  const { engine } = useAppState();
  const downloading = engine.status === 'downloading';
  const failed = engine.status === 'error';
  const percent = engine.percent ?? 0;

  let heading = 'Starting up';
  let detail = 'Getting the browser ready.';
  if (downloading) {
    // Also shown later, the first time Show Browser needs the full browser
    heading = 'One-time setup';
    detail = `Downloading ${engine.label ?? 'the browser'}${engine.size ? ` (${engine.size})` : ''}.`;
  } else if (failed) {
    // The engine process itself, as opposed to the browser it drives
    heading = /capture engine/i.test(engine.error ?? '') ? "Spinneret's capture engine isn't running" : "Spinneret couldn't get its browser ready";
    detail = explainError(engine.error ?? 'Something went wrong while starting up.').message;
  }

  return (
    <div className="screen init-screen" role="status" aria-live="polite">
      <img src="/splash.png" alt="" width={140} height={140} className="init-logo" />
      <h1>Spinneret</h1>
      <h2>{heading}</h2>
      <p className={failed ? 'init-detail error' : 'init-detail'}>{detail}</p>
      {!failed && (
        <div
          className={downloading && engine.percent !== undefined ? 'init-bar' : 'init-bar indeterminate'}
          role="progressbar"
          aria-label={heading}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={downloading && engine.percent !== undefined ? percent : undefined}
        >
          <div className="init-bar-fill" style={downloading && engine.percent !== undefined ? { width: `${percent}%` } : undefined} />
        </div>
      )}
      {downloading && engine.percent !== undefined && <p className="init-percent">{percent}%</p>}
      {failed && (
        <button onClick={onRetry} type="button" className="primary-btn">
          <RefreshCw size={14} /> Try Again
        </button>
      )}
    </div>
  );
}

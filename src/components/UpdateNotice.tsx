import { useEffect, useState } from 'react';
import { useAppState, useNotify } from '../context/AppContext';
import { findUpdate, type AvailableUpdate } from '../lib/tauri';

type Stage = { name: 'offered' } | { name: 'downloading'; fraction: number | null } | { name: 'installing' };

/**
 * Says when a newer Spinneret has been released and installs it on request.
 * Looking for one happens once, as the window opens, and failing to look is
 * not worth a message: the app works the same without it.
 */
export function UpdateNotice() {
  const { crawlStatus, screenshotStatus } = useAppState();
  const notify = useNotify();
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);
  const [stage, setStage] = useState<Stage>({ name: 'offered' });

  useEffect(() => {
    let current = true;
    findUpdate()
      .then((found) => {
        if (current && found) setUpdate(found);
      })
      .catch((err) => console.warn('Could not look for an update:', err));
    return () => {
      current = false;
    };
  }, []);

  if (!update) return null;

  // Installing closes the app, which would throw away a run in progress
  const busy = crawlStatus === 'crawling' || screenshotStatus === 'running';

  const install = () => {
    setStage({ name: 'downloading', fraction: null });
    update
      .install((fraction) => setStage(fraction === 1 ? { name: 'installing' } : { name: 'downloading', fraction }))
      .catch((err) => {
        setStage({ name: 'offered' });
        notify(err);
      });
  };

  let message: string;
  if (stage.name === 'installing') {
    message = 'Installing the update. Spinneret will close and open again.';
  } else if (stage.name === 'downloading') {
    const percent = stage.fraction === null ? '' : ` ${Math.round(stage.fraction * 100)}%`;
    message = `Downloading Spinneret ${update.version}…${percent}`;
  } else if (busy) {
    message = `Spinneret ${update.version} is available. You can update once this run has finished.`;
  } else {
    message = `Spinneret ${update.version} is available.`;
  }

  return (
    <div className="update-notice" role="status">
      <p>{message}</p>
      {stage.name === 'offered' && (
        <div className="update-notice-actions">
          <button type="button" className="update-notice-later" onClick={() => setUpdate(null)}>
            Later
          </button>
          <button type="button" className="update-notice-install" onClick={install} disabled={busy}>
            Update and restart
          </button>
        </div>
      )}
    </div>
  );
}

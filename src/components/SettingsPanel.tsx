import { useState } from 'react';
import type { Settings } from '../context/AppContext';
import { CookieEditor } from './CookieEditor';

interface Props {
  settings: Settings;
  onChange: (settings: Partial<Settings>) => void;
}

export function SettingsPanel({ settings, onChange }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <div className="settings-panel">
      <button onClick={() => setOpen(!open)} type="button" className="settings-toggle">
        {open ? 'Hide Settings' : 'Settings'}
      </button>
      {open && (
        <div className="settings-content">
          <label>
            Max Depth (blank = unlimited):
            <input
              type="number"
              min={1}
              value={settings.maxDepth ?? ''}
              onChange={(e) =>
                onChange({ maxDepth: e.target.value ? Number(e.target.value) : null })
              }
            />
          </label>
          <label>
            Max Pages:
            <input
              type="number"
              min={1}
              value={settings.maxPages}
              onChange={(e) => onChange({ maxPages: Number(e.target.value) || 500 })}
            />
          </label>
          <label>
            Concurrency:
            <input
              type="number"
              min={1}
              max={20}
              value={settings.concurrency}
              onChange={(e) => onChange({ concurrency: Number(e.target.value) || 5 })}
            />
          </label>
          <div>
            <strong>Session Cookies:</strong>
            <CookieEditor
              cookies={settings.cookies}
              onChange={(cookies) => onChange({ cookies })}
            />
          </div>
        </div>
      )}
    </div>
  );
}

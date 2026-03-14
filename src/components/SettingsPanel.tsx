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
      <button onClick={() => setOpen(!open)} type="button" className={`settings-toggle ${open ? 'open' : ''}`}>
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
          <label>
            Split Height (blank = no split):
            <input
              type="number"
              min={100}
              step={100}
              placeholder="e.g. 2000"
              value={settings.chunkHeight ?? ''}
              onChange={(e) =>
                onChange({ chunkHeight: e.target.value ? Number(e.target.value) : null })
              }
            />
          </label>
          <label>
            Screenshot Delay (seconds):
            <input
              type="number"
              min={0}
              max={30}
              step={0.5}
              value={settings.screenshotDelay}
              onChange={(e) => onChange({ screenshotDelay: Number(e.target.value) || 0 })}
            />
          </label>
          <label className="toggle-label">
            Show Browser:
            <input
              type="checkbox"
              checked={!settings.headless}
              onChange={(e) => onChange({ headless: !e.target.checked })}
            />
          </label>
          <div className="settings-section">
            <strong>Login (optional):</strong>
            <div className="login-fields">
              <input
                type="url"
                placeholder="Login page URL"
                value={settings.loginUrl}
                onChange={(e) => onChange({ loginUrl: e.target.value })}
              />
              <input
                type="text"
                placeholder="Username or email"
                value={settings.loginUsername}
                onChange={(e) => onChange({ loginUsername: e.target.value })}
              />
              <input
                type="password"
                placeholder="Password"
                value={settings.loginPassword}
                onChange={(e) => onChange({ loginPassword: e.target.value })}
              />
            </div>
          </div>
          <div className="settings-section">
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

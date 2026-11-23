import type { Settings } from '../context/AppContext';

const STORAGE_KEY = 'spinneret.settings.v1';

// Secrets are never written to disk: the login password and cookie values
// (usually session tokens) have to be re-entered each session.
type PersistedSettings = Omit<Settings, 'loginPassword' | 'cookies'>;

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';
const isString = (v: unknown): v is string => typeof v === 'string';
const isNumberOrNull = (v: unknown): v is number | null => v === null || isNumber(v);
const isVideoSpeed = (v: unknown): v is Settings['scrollVideoSpeed'] => v === 'slow' || v === 'normal' || v === 'fast';
const isNonEmptyNumberArray = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length > 0 && v.every(isNumber);

// One validator per persisted key. A stored value that fails its check (a
// corrupted file, or a setting whose type changed between versions) is
// dropped and the default is used instead.
const validators: { [K in keyof PersistedSettings]: (v: unknown) => v is PersistedSettings[K] } = {
  maxDepth: isNumberOrNull,
  maxPages: isNumber,
  concurrency: isNumber,
  chunkHeight: isNumberOrNull,
  screenshotDelay: isNumber,
  viewports: isNonEmptyNumberArray,
  exportPdf: isBoolean,
  htmlReport: isBoolean,
  scrollVideo: isBoolean,
  scrollVideoSpeed: isVideoSpeed,
  headless: isBoolean,
  loginUrl: isString,
  loginUsername: isString,
  requestDelayMs: isNumber,
  maxRetries: isNumber,
  respectRobots: isBoolean,
  useSitemap: isBoolean,
  includeSubdomains: isBoolean,
  includePatterns: isString,
  excludePatterns: isString,
  scrollBeforeCapture: isBoolean,
  hideCookieBanners: isBoolean,
  hideSelectors: isString,
  outputBaseDir: isString,
};

const persistedKeys = Object.keys(validators) as (keyof PersistedSettings)[];

export function loadSettings(defaults: Settings): Settings {
  let stored: Record<string, unknown>;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return defaults;
    stored = parsed as Record<string, unknown>;
  } catch {
    return defaults;
  }

  const restored: Partial<Record<keyof PersistedSettings, unknown>> = {};
  for (const key of persistedKeys) {
    if (key in stored && validators[key](stored[key])) {
      restored[key] = stored[key];
    }
  }
  return { ...defaults, ...(restored as Partial<PersistedSettings>) };
}

export function saveSettings(settings: Settings): void {
  const toStore: Partial<Record<keyof PersistedSettings, unknown>> = {};
  for (const key of persistedKeys) {
    toStore[key] = settings[key];
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toStore));
  } catch {
    // Storage unavailable or full — settings just won't persist
  }
}

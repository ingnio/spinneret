import { defaultSettings, type Settings } from '../context/AppContext';

/** "1 page", "2 pages". */
export function plural(count: number, word: string, many = `${word}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? word : many}`;
}

/**
 * Turns what someone typed into an address to crawl, or null when it cannot
 * be one. A missing scheme is filled in: https, or http for this computer and
 * private network addresses, which rarely have a certificate.
 */
export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  let candidate = text;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const host = text.split(/[/:?#]/)[0].toLowerCase();
    const local =
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      /^(127|10)\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    candidate = `${local ? 'http' : 'https'}://${text}`;
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    // "example" alone is almost always a typo, not a site
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Names the service that uploads a folder to the cloud, when its path shows one. */
export function syncService(path: string): string | null {
  const known: [RegExp, string][] = [
    [/[\\/]OneDrive( - [^\\/]+)?[\\/]/i, 'OneDrive'],
    [/[\\/]Dropbox[\\/]/i, 'Dropbox'],
    [/[\\/]Google Drive[\\/]|[\\/]GoogleDrive[\\/]|[\\/]My Drive[\\/]/i, 'Google Drive'],
    [/[\\/]iCloud ?Drive[\\/]|[\\/]Mobile Documents[\\/]/i, 'iCloud Drive'],
  ];
  const withEnd = `${path}/`;
  return known.find(([pattern]) => pattern.test(withEnd))?.[1] ?? null;
}

/** "45 s", "2 min 5 s", "1 h 12 min". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** A run's capture time in the reader's own format, e.g. "23 Nov 2026, 14:05". */
export function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return date.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const WIDTH_NAMES: Record<number, string> = { 1280: 'Desktop', 768: 'Tablet', 375: 'Mobile' };

export function widthName(width: number): string {
  return WIDTH_NAMES[width] ?? `${width}px`;
}

export type SettingsTab = 'crawl' | 'capture' | 'output' | 'access';

export interface SummaryItem {
  label: string;
  /** The settings tab that holds it. */
  tab: SettingsTab;
  /** Differs from the default, so worth a second look before a run. */
  changed: boolean;
}

const differs = (settings: Settings, keys: (keyof Settings)[]) =>
  keys.some((key) => JSON.stringify(settings[key]) !== JSON.stringify(defaultSettings[key]));

/**
 * The settings that shape a run, in a few words each. `scope` narrows it to
 * what still applies once the crawl is done.
 */
export function settingsSummary(settings: Settings, scope: 'all' | 'capture' = 'all'): SummaryItem[] {
  const items: SummaryItem[] = [];
  if (scope === 'all') {
    const depth = settings.maxDepth === null ? '' : `, ${plural(settings.maxDepth, 'link')} deep`;
    items.push({ label: `Up to ${plural(settings.maxPages, 'page')}${depth}`, tab: 'crawl', changed: differs(settings, ['maxPages', 'maxDepth']) });
    const filters = [settings.includePatterns, settings.excludePatterns].join('\n').split(/[\r\n,]+/).filter((p) => p.trim()).length;
    if (filters > 0) items.push({ label: plural(filters, 'URL filter'), tab: 'crawl', changed: true });
    if (settings.includeSubdomains) items.push({ label: 'Subdomains', tab: 'crawl', changed: true });
    if (!settings.respectRobots) items.push({ label: 'Ignoring robots.txt', tab: 'crawl', changed: true });
  }

  items.push({ label: settings.viewports.map(widthName).join(', '), tab: 'capture', changed: differs(settings, ['viewports']) });

  const outputs = [settings.htmlReport && 'HTML report', settings.exportPdf && 'PDF', settings.scrollVideo && 'Scroll video'].filter(Boolean);
  items.push({
    label: outputs.length > 0 ? outputs.join(', ') : 'Screenshots only',
    tab: 'output',
    changed: differs(settings, ['htmlReport', 'exportPdf', 'scrollVideo']),
  });
  if (settings.chunkHeight !== null) items.push({ label: `Split every ${settings.chunkHeight}px`, tab: 'output', changed: true });

  if (scope === 'all') {
    if (settings.loginUrl || settings.cookies.length > 0) items.push({ label: 'Signed in', tab: 'access', changed: true });
    if (!settings.headless) items.push({ label: 'Browser visible', tab: 'access', changed: true });
  }
  return items;
}

/**
 * The part of a site a page belongs to: its first path segment as a folder
 * ("/blog/" for both /blog and /blog/post), with the host in front for pages
 * on another host. The home page is "/".
 */
export function sectionOf(url: string, seedUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return '/';
  }
  let seedHost = '';
  try {
    seedHost = new URL(seedUrl).host.toLowerCase();
  } catch {
    // No start address to compare with
  }
  const parts = parsed.pathname.split('/').filter(Boolean);
  const folder = parts.length > 0 ? `/${parts[0]}/` : '/';
  return seedHost && parsed.host.toLowerCase() !== seedHost ? `${parsed.host}${folder}` : folder;
}

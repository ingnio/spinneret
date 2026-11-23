import { useEffect, useState, type ReactNode } from 'react';
import { Settings as SettingsIcon, RotateCcw, Network, Camera, FolderOutput, FolderOpen, KeyRound } from 'lucide-react';
import { defaultSettings, useNotify, type Settings } from '../context/AppContext';
import { CookieEditor } from './CookieEditor';
import { defaultRunsDir, selectOutputDir } from '../lib/tauri';
import { syncService, type SettingsTab } from '../lib/format';

interface Props {
  settings: Settings;
  onChange: (settings: Partial<Settings>) => void;
  onReset: () => void;
  /** Which tabs to offer. Defaults to all of them. */
  tabs?: SettingsTab[];
  /** Name on the button that opens the panel. */
  label?: string;
  /** Set these to open the panel, or a tab of it, from outside. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  tab?: SettingsTab;
  onTabChange?: (tab: SettingsTab) => void;
  /** Leave out the panel's own open button, when the screen provides one. */
  hideToggle?: boolean;
}

/** The button that opens and closes a settings panel. */
export function SettingsToggle({ open, label = 'Settings', onClick }: { open: boolean; label?: string; onClick: () => void }) {
  return (
    <button onClick={onClick} type="button" className={`settings-toggle ${open ? 'open' : ''}`} aria-expanded={open}>
      <SettingsIcon size={14} /> {open ? `Hide ${label}` : label}
    </button>
  );
}

type TabId = SettingsTab;

// Which settings live on which tab. Drives the "changed" dot on each tab, so a
// setting moved between tabs must be moved here too.
const TABS: { id: TabId; label: string; icon: ReactNode; keys: (keyof Settings)[] }[] = [
  {
    id: 'crawl',
    label: 'Crawl',
    icon: <Network size={14} />,
    keys: [
      'maxDepth', 'maxPages', 'concurrency', 'requestDelayMs', 'maxRetries',
      'includeSubdomains', 'useSitemap', 'respectRobots', 'includePatterns', 'excludePatterns',
    ],
  },
  {
    id: 'capture',
    label: 'Capture',
    icon: <Camera size={14} />,
    keys: ['viewports', 'screenshotDelay', 'scrollBeforeCapture', 'hideCookieBanners', 'hideSelectors'],
  },
  {
    id: 'output',
    label: 'Output',
    icon: <FolderOutput size={14} />,
    keys: ['htmlReport', 'exportPdf', 'scrollVideo', 'scrollVideoSpeed', 'chunkHeight', 'outputBaseDir'],
  },
  {
    id: 'access',
    label: 'Access',
    icon: <KeyRound size={14} />,
    keys: ['loginUrl', 'loginUsername', 'loginPassword', 'cookies', 'headless'],
  },
];

function isChanged(settings: Settings, keys: (keyof Settings)[]): boolean {
  return keys.some((key) => JSON.stringify(settings[key]) !== JSON.stringify(defaultSettings[key]));
}

function InfoTip({ text, position = 'below' }: { text: string; position?: 'below' | 'above' }) {
  return (
    <span className={`info-tip ${position === 'above' ? 'info-tip-above' : ''}`} data-tip={text}>
      &#9432;
    </span>
  );
}

function Toggle({ label, tip, checked, onChange }: { label: string; tip?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="toggle-label">
      <span className="label-text">
        {label}
        {tip && <InfoTip text={tip} />}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function Group({ title, tip, children }: { title: string; tip?: string; children: ReactNode }) {
  return (
    <div className="settings-section settings-group">
      <strong>
        {title}
        {tip && <InfoTip text={tip} />}
      </strong>
      {children}
    </div>
  );
}

/** Says so when a folder is one that a sync service uploads. */
export function SyncNote({ path }: { path: string }) {
  const service = syncService(path);
  if (!service) return null;
  return (
    <p className="sync-note">
      This folder is synced by {service}, so everything captured here is uploaded to it. Choose a folder outside{' '}
      {service} to keep captures on this PC only.
    </p>
  );
}

export function SettingsPanel(props: Props) {
  const { settings, onChange, onReset, label = 'Settings' } = props;
  const notify = useNotify();
  const offered = TABS.filter(({ id }) => !props.tabs || props.tabs.includes(id));
  const [ownOpen, setOwnOpen] = useState(false);
  const [ownTab, setOwnTab] = useState<TabId>(offered[0].id);
  const open = props.open ?? ownOpen;
  const requestedTab = props.tab ?? ownTab;
  const tab = offered.some(({ id }) => id === requestedTab) ? requestedTab : offered[0].id;
  const setOpen = (next: boolean) => (props.onOpenChange ? props.onOpenChange(next) : setOwnOpen(next));
  const setTab = (next: TabId) => (props.onTabChange ? props.onTabChange(next) : setOwnTab(next));

  // Where runs go when no folder was chosen, to show it and check it for syncing
  const [defaultDir, setDefaultDir] = useState('');
  useEffect(() => {
    defaultRunsDir().then(setDefaultDir, () => setDefaultDir(''));
  }, []);
  const runsDir = settings.outputBaseDir || defaultDir;

  const crawl = (
    <>
      <Group title="Limits">
        <label>
          <span className="label-text">
            Max Depth
            <InfoTip text="How many links deep to follow from the starting page. Leave blank for unlimited depth." />
          </span>
          <input
            type="number"
            min={1}
            value={settings.maxDepth ?? ''}
            onChange={(e) => onChange({ maxDepth: e.target.value ? Number(e.target.value) : null })}
          />
        </label>
        <label>
          <span className="label-text">
            Max Pages
            <InfoTip text="Maximum number of pages to discover during the crawl. Crawl stops early once this limit is reached." />
          </span>
          <input
            type="number"
            min={1}
            value={settings.maxPages}
            onChange={(e) => onChange({ maxPages: Number(e.target.value) || 500 })}
          />
        </label>
      </Group>

      <Group title="Scope">
        <Toggle
          label="Use Sitemap"
          tip="Also crawl the pages listed in the site's sitemap (from robots.txt, or /sitemap.xml). Finds pages that nothing links to. Max Pages still applies."
          checked={settings.useSitemap}
          onChange={(useSitemap) => onChange({ useSitemap })}
        />
        <Toggle
          label="Include Subdomains"
          tip="Also crawl hosts under the start site, such as docs.example.com and blog.example.com when starting from example.com or www.example.com. Each subdomain's robots.txt is checked separately. Other websites are never followed."
          checked={settings.includeSubdomains}
          onChange={(includeSubdomains) => onChange({ includeSubdomains })}
        />
        <Toggle
          label="Respect robots.txt"
          tip="Skip pages the site's robots.txt asks crawlers not to visit, and wait at least its Crawl-delay between requests. Turn off only for sites you own or have permission to crawl in full."
          checked={settings.respectRobots}
          onChange={(respectRobots) => onChange({ respectRobots })}
        />
      </Group>

      <Group
        title="URL Filters"
        tip="Narrow the crawl by path. One pattern per line. A pattern starting with / matches from the start of the path (/docs/); anything else matches anywhere (print). Use * as a wildcard and end with $ to match the end. The start URL is always crawled."
      >
        <div className="pattern-fields">
          <label>
            <span>Only include</span>
            <textarea
              rows={2}
              spellCheck={false}
              placeholder={'/docs/\n/guides/'}
              value={settings.includePatterns}
              onChange={(e) => onChange({ includePatterns: e.target.value })}
            />
          </label>
          <label>
            <span>Exclude</span>
            <textarea
              rows={2}
              spellCheck={false}
              placeholder={'/blog/\n/tag/'}
              value={settings.excludePatterns}
              onChange={(e) => onChange({ excludePatterns: e.target.value })}
            />
          </label>
        </div>
      </Group>

      <Group title="Pace">
        <label>
          <span className="label-text">
            Concurrency
            <InfoTip text="Number of pages to crawl simultaneously. Higher values are faster but use more resources. Keep low for rate-limited sites." />
          </span>
          <input
            type="number"
            min={1}
            max={20}
            value={settings.concurrency}
            onChange={(e) => onChange({ concurrency: Number(e.target.value) || 5 })}
          />
        </label>
        <label>
          <span className="label-text">
            Request Delay (ms)
            <InfoTip text="Milliseconds to wait before each page request. Use this if a site returns 403/429 errors due to rate limiting. When > 0, concurrency is automatically capped at 2 to space requests out." />
          </span>
          <input
            type="number"
            min={0}
            max={60000}
            step={100}
            value={settings.requestDelayMs}
            onChange={(e) => onChange({ requestDelayMs: Number(e.target.value) || 0 })}
          />
        </label>
        <label>
          <span className="label-text">
            Max Retries
            <InfoTip text="Number of times to retry a failed page request on transient errors (403, 429, 5xx, timeouts). Uses exponential backoff between attempts." position="above" />
          </span>
          <input
            type="number"
            min={0}
            max={10}
            value={settings.maxRetries}
            onChange={(e) => onChange({ maxRetries: Number(e.target.value) || 0 })}
          />
        </label>
      </Group>
    </>
  );

  const capture = (
    <>
      <Group
        title="Viewports"
        tip="Capture screenshots at different screen widths. Select multiple to generate responsive comparisons. Files are organized into subdirectories by width."
      >
        <div className="viewport-checkboxes">
          {([
            { label: 'Desktop', width: 1280 },
            { label: 'Tablet', width: 768 },
            { label: 'Mobile', width: 375 },
          ] as const).map(({ label, width }) => (
            <label key={width} className="toggle-label">
              {label} ({width}px)
              <input
                type="checkbox"
                checked={settings.viewports.includes(width)}
                onChange={(e) => {
                  const next = e.target.checked
                    ? [...settings.viewports, width].sort((a, b) => b - a)
                    : settings.viewports.filter((v) => v !== width);
                  if (next.length > 0) onChange({ viewports: next });
                }}
              />
            </label>
          ))}
        </div>
      </Group>

      <Group title="Timing">
        <label>
          <span className="label-text">
            Screenshot Delay (s)
            <InfoTip text="Seconds to wait after page load before scrolling and taking the screenshot. Increase for pages that are slow to start up or have intro animations." />
          </span>
          <input
            type="number"
            min={0}
            max={30}
            step={0.5}
            value={settings.screenshotDelay}
            onChange={(e) => onChange({ screenshotDelay: Number(e.target.value) || 0 })}
          />
        </label>
        <Toggle
          label="Scroll Before Capture"
          tip="Scroll each page from top to bottom before taking the screenshot, so lazy-loaded images and content that appears on scroll are included. Adds a second or two per page; long pages take longer."
          checked={settings.scrollBeforeCapture}
          onChange={(scrollBeforeCapture) => onChange({ scrollBeforeCapture })}
        />
      </Group>

      <Group
        title="Hide Elements"
        tip="Remove page furniture from screenshots. The cookie banner option covers common consent tools (OneTrust, Cookiebot, Usercentrics and others). Add your own CSS selectors, one per line, for anything else: chat widgets, popups, sticky bars."
      >
        <Toggle
          label="Hide cookie banners"
          checked={settings.hideCookieBanners}
          onChange={(hideCookieBanners) => onChange({ hideCookieBanners })}
        />
        <div className="pattern-fields single">
          <label>
            <span>Also hide (CSS selectors)</span>
            <textarea
              rows={2}
              spellCheck={false}
              placeholder={'#chat-widget\n.newsletter-popup'}
              value={settings.hideSelectors}
              onChange={(e) => onChange({ hideSelectors: e.target.value })}
            />
          </label>
        </div>
      </Group>
    </>
  );

  const output = (
    <>
      <Group title="Alongside the screenshots">
        <Toggle
          label="HTML Report"
          tip="Write an index.html into the output folder: a gallery of every captured page with a preview per viewport, a URL filter, and links to the full screenshots. Easy to browse or share."
          checked={settings.htmlReport}
          onChange={(htmlReport) => onChange({ htmlReport })}
        />
        <Toggle
          label="Export PDF"
          tip="Automatically generate a PDF containing all screenshots after capture completes. The PDF is saved in the output folder."
          checked={settings.exportPdf}
          onChange={(exportPdf) => onChange({ exportPdf })}
        />
        <Toggle
          label="Scroll Video"
          tip="Also record a video of each page gliding from top to bottom, saved as .webm next to its screenshot. Shows sticky headers, animations and how the page moves. Each page takes as long as its scroll, so large sites take much longer."
          checked={settings.scrollVideo}
          onChange={(scrollVideo) => onChange({ scrollVideo })}
        />
        {settings.scrollVideo && (
          <label>
            <span className="label-text">
              Video Speed
              <InfoTip text="How fast the recorded scroll moves: slow is 250 pixels a second, normal 500, fast 1000." />
            </span>
            <select
              value={settings.scrollVideoSpeed}
              onChange={(e) => onChange({ scrollVideoSpeed: e.target.value as Settings['scrollVideoSpeed'] })}
            >
              <option value="slow">Slow</option>
              <option value="normal">Normal</option>
              <option value="fast">Fast</option>
            </select>
          </label>
        )}
      </Group>

      <Group
        title="Runs folder"
        tip="Each run is saved in its own folder inside this one, named after the site and the time. Past Runs lists what is in it."
      >
        <div className="folder-field">
          <span className="folder-path" title={runsDir}>{runsDir || 'Spinneret, in your home folder'}</span>
          <button
            type="button"
            className="secondary-btn"
            onClick={async () => {
              try {
                const dir = await selectOutputDir();
                if (dir) onChange({ outputBaseDir: dir });
              } catch (err) {
                notify(err);
              }
            }}
          >
            <FolderOpen size={14} /> Change
          </button>
        </div>
        <SyncNote path={runsDir} />
      </Group>

      <Group title="Screenshot files">
        <label>
          <span className="label-text">
            Split Height
            <InfoTip text="Split tall screenshots into chunks of this pixel height. Useful for very long pages. Leave blank to capture as a single image." position="above" />
          </span>
          <input
            type="number"
            min={100}
            step={100}
            placeholder="e.g. 2000"
            value={settings.chunkHeight ?? ''}
            onChange={(e) => onChange({ chunkHeight: e.target.value ? Number(e.target.value) : null })}
          />
        </label>
      </Group>
    </>
  );

  const access = (
    <>
      <Group
        title="Login"
        tip="Automatically log in before crawling or screenshotting. Fills common username/password form fields and submits. Session persists across all pages."
      >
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
      </Group>

      <Group
        title="Session Cookies"
        tip="Inject custom cookies into the browser before navigating. Use this for sites where you have session tokens but no login form."
      >
        <CookieEditor cookies={settings.cookies} onChange={(cookies) => onChange({ cookies })} />
      </Group>

      <Group title="Troubleshooting">
        <Toggle
          label="Show Browser"
          tip="Run Chromium in visible mode so you can watch it navigate. Useful for debugging login or content loading issues."
          checked={!settings.headless}
          onChange={(show) => onChange({ headless: !show })}
        />
      </Group>
    </>
  );

  const panels: Record<TabId, ReactNode> = { crawl, capture, output, access };

  return (
    <div className="settings-panel">
      {!props.hideToggle && <SettingsToggle open={open} label={label} onClick={() => setOpen(!open)} />}
      {open && (
        <div className="settings-content">
          <div className="settings-tabs" role="tablist" aria-label="Settings sections">
            {offered.map(({ id, label, icon, keys }) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`settings-tab-${id}`}
                aria-selected={tab === id}
                aria-controls="settings-tabpanel"
                className={`settings-tab ${tab === id ? 'active' : ''}`}
                onClick={() => setTab(id)}
              >
                {icon}
                {label}
                {isChanged(settings, keys) && <span className="settings-tab-dot" title="Changed from the defaults" />}
              </button>
            ))}
          </div>
          <div className="settings-tabpanel" role="tabpanel" id="settings-tabpanel" aria-labelledby={`settings-tab-${tab}`}>
            {panels[tab]}
          </div>
          <div className="settings-footer">
            <span className="settings-note">
              Settings are saved on this PC. The password and cookies are not.
            </span>
            <button onClick={onReset} type="button" className="secondary-btn">
              <RotateCcw size={14} /> Reset to Defaults
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

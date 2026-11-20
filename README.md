# Spinneret

A desktop app for crawling websites and capturing full-page screenshots. Built with Tauri v2, React, and Playwright.

![Spinneret](public/splash.png)

> **Platform:** Windows only for now (Windows 10 and 11). macOS and Linux are not supported yet.

## Features

- **Site Mapping** — Enter a URL and discover all pages via BFS crawl with configurable depth and page limits
- **Full-Page Screenshots** — Capture selected pages at multiple viewport widths (desktop, tablet, mobile)
- **PDF Export** — Combine all screenshots into a single PDF
- **Screenshot Chunking** — Split tall pages into manageable chunks by pixel height
- **Login Automation** — Auto-fill common login forms before crawling authenticated sites
- **Cookie Injection** — Inject session cookies for sites without standard login flows
- **Hide Elements** — Removes common cookie banners from screenshots, plus anything matching your own CSS selectors
- **Subdomains** — Optionally follow links onto subdomains of the start site
- **URL Filters** — Include or exclude parts of a site by path pattern
- **Sitemap Discovery** — Reads the site's sitemap to find pages that nothing links to
- **robots.txt Support** — Skips disallowed pages and honours `Crawl-delay` by default
- **Rate Limiting** — Configurable request delay and auto-capped concurrency for rate-limited servers
- **Retry with Backoff** — Automatic retry on 403/429/5xx errors with exponential backoff
- **Headed Mode** — Watch the browser navigate in real time for debugging

## Architecture

```
┌─────────────┐     IPC (stdin/stdout)     ┌──────────────────┐
│  Tauri App  │ ◄──────────────────────── │  Node.js Sidecar  │
│  (Rust)     │  JSON messages              │  (Playwright)     │
└──────┬──────┘                             └───────────────────┘
       │
       │  Tauri commands
       │
┌──────┴──────┐
│  React UI   │
└─────────────┘
```

- **React frontend** — URL input, sitemap tree, screenshot progress, settings
- **Rust backend** — Tauri commands, sidecar lifecycle, event forwarding
- **Node.js sidecar** — Playwright-based crawler and screenshot engine, communicates via JSON over stdin/stdout

## Getting Started

### Prerequisites

- Windows 10 or 11
- [Node.js](https://nodejs.org/) v20+
- [Rust](https://rustup.rs/) (stable, MSVC toolchain)
- [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the "Desktop development with C++" workload, including the Windows SDK
- [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) (preinstalled on Windows 11)

### Install Dependencies

```bash
npm install
cd sidecar && npm install && cd ..
```

### Development

```bash
npm run tauri dev
```

### Production Build

```bash
npm run build:all
```

This builds the sidecar (esbuild bundle + Playwright + Chromium), compiles the Rust binary, and produces Windows installers (NSIS `.exe` and `.msi`) in `src-tauri/target/release/bundle/`.

## Settings

| Setting | Description |
|---|---|
| Max Depth | How many links deep to follow from the starting page |
| Max Pages | Maximum pages to discover during crawl |
| Concurrency | Simultaneous page requests (auto-capped to 2 when delay is set) |
| URL Filters | Only include, or exclude, pages whose path matches a pattern (see below) |
| Include Subdomains | Also crawl hosts under the start site, such as `docs.example.com` from `example.com` (off by default) |
| Use Sitemap | Also crawl pages listed in the site's sitemap, found through `robots.txt` or at `/sitemap.xml` (on by default) |
| Respect robots.txt | Skip pages the site's `robots.txt` disallows and wait at least its `Crawl-delay` between requests (on by default) |
| Request Delay | Milliseconds to wait before each request (for rate-limited sites) |
| Max Retries | Retry attempts on transient errors (403, 429, 5xx) with exponential backoff |
| Split Height | Split tall screenshots into chunks of this pixel height |
| Screenshot Delay | Seconds to wait after page load before capturing |
| Hide Elements | Hide common cookie banners before capture, and any elements matching your own CSS selectors (one per line) |
| Viewports | Capture at desktop (1280), tablet (768), and/or mobile (375) widths |
| Export PDF | Auto-generate a PDF of all screenshots |
| Show Browser | Run Chromium visibly for debugging |
| Login | Auto-fill username/password on a login page before crawling |
| Cookies | Inject custom session cookies |

### URL filter patterns

Enter one pattern per line. Patterns are matched against the page's path, ignoring case. Query strings are dropped before pages are compared, so they can't be matched.

| Pattern | Matches |
|---|---|
| `/docs/` | Paths that start with `/docs/` |
| `print` | Paths containing `print` anywhere |
| `/*/guide*` | `*` stands for any run of characters |
| `.html$` | A trailing `$` matches the end of the URL |

With **Only include** set, a page is kept only if it matches one of the patterns. **Exclude** always wins over include. The start URL is always crawled, and filtered pages are neither listed nor followed.

Settings are remembered between sessions, except the login password and cookies. **Reset to Defaults** at the bottom of the settings panel restores everything.

## Running the Tests

```bash
cd sidecar && npm test
```

## Responsible Use

Spinneret is meant for sites you own or have permission to crawl. By default it follows each site's `robots.txt`, reading the rules for the `Spinneret` user agent or, failing that, the `*` group. Only turn that off for sites you are allowed to crawl in full. Pages are requested with a regular Chrome user agent rather than a headless one. Use the Request Delay setting to keep load on the target server low, and check a site's terms before pointing Spinneret at it.

Your settings are saved on your PC between sessions, including the login URL and username. The login password and cookies are kept in memory only: they are never written to disk or to the log file, so you re-enter them each time you open the app.

## Troubleshooting

If the app starts but crawls fail, check the startup log at `%LOCALAPPDATA%\Spinneret\spinneret-startup.log`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

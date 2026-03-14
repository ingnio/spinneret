# Spinneret — Design Spec

**Date:** 2026-03-13  
**Status:** Approved

---

## Overview

Spinneret is a desktop application that crawls a website domain, presents the full site structure as an interactive tree, lets Josh select which pages to include, and then takes full-page screenshots of all selected pages.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Desktop shell | Tauri (Rust) |
| Frontend | React + TypeScript |
| Browser automation | Playwright (Node.js sidecar, headless Chromium) |
| IPC | Tauri commands + events (frontend ↔ Rust); stdin/stdout JSON (Rust ↔ sidecar) |

---

## Architecture

Three layers:

1. **Frontend (React + TypeScript)** — UI running in Tauri''s WebView. Handles URL input, settings, tree rendering, page selection, screenshot progress.

2. **Tauri core (Rust)** — Bridges frontend to system. Exposes Tauri commands, manages the Playwright sidecar process lifecycle, handles file I/O, forwards sidecar events to the frontend.

3. **Playwright sidecar (Node.js)** — Bundled Node.js process. Receives commands over stdin, runs headless Chromium, streams results back over stdout. Handles all browser work: crawling and screenshotting.

### Data Flow

```
Josh types URL → Frontend calls Tauri command → Tauri messages sidecar
→ Sidecar crawls site → streams discovered URLs back → Frontend builds tree
→ Josh selects/deselects pages → clicks Start → Tauri sends selected URLs to sidecar
→ Sidecar screenshots each page → saves PNGs → streams progress back to frontend
```

---

## UI & User Flow

### Screen 1 — URL Input

- Centered URL input field + "Map Site" button
- Collapsible "Settings" panel containing:
  - **Max depth** — numeric input, default: unlimited (blank = no limit)
  - **Max pages** — numeric input, default: 500
  - **Concurrency** — numeric input, default: 5 (parallel pages during crawl/screenshot)
  - **Session cookies** — UI for adding structured cookie entries (name, value, domain)
- URL validated client-side before crawl starts (must be a valid http/https URL)

### Screen 2 — Sitemap Tree

- Tree populates in real-time as pages are discovered during crawl
- Each tree node shows:
  - Checkbox (checked by default)
  - Page path (e.g. `/about/team`)
  - Status badge: `discovered` | `unreachable`
- Unreachable pages shown but unchecked by default
- Global controls: "Select All" / "Deselect All" and "Cancel" (while crawling)
- Crawl progress indicator: "X pages found"
- Warning banner if crawl stopped early due to `maxPages` limit
- "Start Screenshots" button — enabled only when crawl is complete
- Output folder selector (defaults to `~/Documents/Spinneret/<domain>-<timestamp>/`), changeable via folder picker

### Screen 3 — Screenshot Progress

- Progress bar: X of Y pages completed
- Live list of pages with per-page status: `pending` → `in progress` → `done` | `failed`
- Failed pages show a brief inline error message
- Remaining pages continue if one fails
- "Open Output Folder" button shown on completion

---

## URL Canonicalization

Before enqueuing or deduplicating, every URL is normalized to a **canonical form**:

- **Scope:** Same-origin only — scheme + host + port must match the seed URL exactly. Subdomains are excluded.
- **Redirects:** Follow redirects; the final URL after all redirects is the canonical URL used for deduplication and display.
- **Fragments:** Strip `#` fragments entirely.
- **Query parameters:** Strip all query parameters by default. (No query-param-aware crawling in v1.)
- **Trailing slash:** Normalize to no trailing slash on paths (except root `/`).
- **Host/port:** Lowercase host; strip default ports (`:80` for http, `:443` for https).
- **Duplicate detection:** After canonicalization, exact string match on the canonical URL.

---

## Crawl Behaviour

**Limits & controls:**
- **maxPages** — hard cap on total pages crawled (default: 500). When reached, crawl stops and a `crawl-complete` message is emitted with `{ stoppedEarly: true }`.
- **maxDepth** — maximum link depth from seed URL (default: null = unlimited).
- **concurrency** — parallel pages open at once during crawl (default: 5).
- **Cancel** — a `{ "type": "cancel-crawl" }` command stops the crawl immediately; the UI exposes a "Cancel" button while crawling is in progress.

**Tree model for multi-parent URLs:**
- A page may be linked from multiple parent pages. The **first-seen parent** is used as the canonical parent in the tree.
- Subsequent links to the same canonical URL are ignored (URL already discovered).

---

## Crawler (Sidecar — Crawl Phase)

**Command received:**
```json
{
  "id": "req-1",
  "type": "crawl",
  "url": "https://example.com",
  "maxDepth": 3,
  "maxPages": 500,
  "concurrency": 5,
  "cookies": [
    { "name": "session", "value": "abc123", "domain": "example.com", "path": "/" }
  ]
}
```

`cookies` is an array of structured cookie objects. Each object: `name` (required), `value` (required), `domain` (required), `path` (optional, default `/`), `httpOnly` (optional), `secure` (optional).

**Behaviour:**
- Launches a single Chromium browser instance
- Visits the seed URL, extracts all `<a href>` links
- Filters to same-origin links only (see URL Canonicalization section)
- Respects `maxDepth`, `maxPages`, and `concurrency`
- Skips: duplicate canonical URLs, anchor-only links (`#`), `mailto:` / `tel:` links, common asset extensions (`.pdf`, `.jpg`, `.jpeg`, `.png`, `.gif`, `.svg`, `.css`, `.js`, `.woff`, `.woff2`)
- Sets cookies on the browser context before starting if provided
- Sends logs to **stderr** (never stdout); stdout is reserved for protocol JSON

**Streamed responses (newline-delimited JSON on stdout):**
```json
{ "id": "req-1", "type": "page-discovered", "url": "https://example.com/about", "depth": 1, "parentUrl": "https://example.com" }
{ "id": "req-1", "type": "page-unreachable", "url": "https://example.com/broken", "reason": "HTTP 404" }
{ "id": "req-1", "type": "crawl-complete", "total": 42, "stoppedEarly": false }
```

---

## Screenshot Engine (Sidecar — Screenshot Phase)

**Command received:**
```json
{
  "id": "req-2",
  "type": "screenshot",
  "urls": ["https://example.com/about"],
  "outputDir": "/path/to/output",
  "cookies": [
    { "name": "session", "value": "abc123", "domain": "example.com", "path": "/" }
  ]
}
```

**Behaviour:**
- Reuses the existing browser instance from the crawl phase
- Screenshots each URL at **1280x800 viewport**, full-page (scrolling)
- **Readiness strategy:** Wait for `networkidle` (no network activity for 500ms) before capturing. Per-page timeout: 30 seconds. No automatic retry on failure.
- Applies cookies to the browser context if provided
- Saves each as PNG to `outputDir`

**Output file naming:**
- URL path segments joined by `-`, leading/trailing slashes stripped, query strings and fragments stripped
- Characters invalid on Windows/macOS/Linux file systems replaced with `_`
- Windows reserved names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`-`COM9`, `LPT1`-`LPT9`) suffixed with `_`
- Filename (excluding `.png`) truncated to 150 characters
- Collision handling: if a generated filename already exists in the output folder, append a `-<n>` suffix (e.g. `about-2.png`)
- Root `/` becomes `index.png`; `/about/our-team` becomes `about-our-team.png`

**Streamed responses:**
```json
{ "id": "req-2", "type": "screenshot-progress", "url": "https://example.com/about", "status": "done", "file": "about.png" }
{ "id": "req-2", "type": "screenshot-progress", "url": "https://example.com/broken", "status": "failed", "error": "Navigation timeout" }
{ "id": "req-2", "type": "screenshot-complete" }
```

---

## Tauri to Sidecar IPC

**Protocol:** Newline-delimited JSON (NDJSON) over stdin/stdout. Sidecar logs go to **stderr only**.

**Message envelope** (all messages, both directions):
- `id`: request ID set by caller; echoed back in all response messages for that request
- `type`: discriminates the message kind
- Error responses include `{ id, type: "error", error: string }`

**Lifecycle:**
- Sidecar is spawned on app start and kept alive for the session
- Tauri forwards all sidecar stdout messages to the frontend as Tauri events
- On sidecar crash: Tauri detects process exit, emits a `sidecar-error` event; frontend shows an error dialog with a "Retry" option; Tauri respawns the sidecar on retry

**Sidecar packaging:**
- The Node.js sidecar is compiled to a standalone executable using `pkg` (or equivalent), bundling the Node runtime and all JS dependencies
- No separate Node.js installation required on the end user''s machine
- The sidecar binary is included in Tauri''s `externalBin` configuration and bundled into the installer
- A startup health-check (`{ "type": "ping" }` → `{ "type": "pong" }`) is sent by Tauri after spawning; if no response within 5 seconds, the app shows a startup error dialog

---

## State Management (Frontend)

Simple React context. No persistence between sessions — each run starts fresh.

State shape:
```
{
  url: string
  settings: { maxDepth: number|null, maxPages: number, concurrency: number, cookies: CookieObject[] }
  pages: Map<string, PageNode>         // canonical url to node
  selection: Set<string>               // selected canonical urls
  crawlStatus: idle | crawling | complete | cancelled | error
  screenshotStatus: idle | running | complete | error
  screenshotProgress: Map<string, pending | in-progress | done | failed>
  outputDir: string
}
```

---

## Error Handling

| Error | Behaviour |
|---|---|
| Invalid URL (input) | Client-side validation, inline error message, crawl not started |
| Unreachable page (crawl) | page-unreachable event received; node shown unchecked in tree |
| maxPages reached | crawl-complete with stoppedEarly: true; UI shows a warning banner |
| Screenshot failure | Page marked failed with inline error; remaining pages continue |
| Sidecar crash | sidecar-error event; error dialog shown; user can retry; Tauri respawns sidecar |
| Sidecar startup timeout | No pong within 5s; app shows startup error dialog |
| Network timeout (screenshot) | 30s per page; treated as failed |

---

## Output

- **Location:** `~/Documents/Spinneret/<domain>-<timestamp>/` (default, changeable before run)
- **Format:** PNG files, one per screenshotted page
- **Naming:** path-based as described above

---

## Out of Scope

- No report generation (HTML/PDF)
- No session persistence between app launches
- No scheduled/automated runs
- No sitemap XML export

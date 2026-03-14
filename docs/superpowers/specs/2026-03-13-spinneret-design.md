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

1. **Frontend (React + TypeScript)** — UI running in Tauri's WebView. Handles URL input, settings, tree rendering, page selection, screenshot progress.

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
  - **Concurrency** — numeric input, default: 5 (parallel pages during crawl/screenshot)
  - **Session cookies** — textarea for pasting cookie strings (optional, for authenticated sites)
- URL validated client-side before crawl starts (must be a valid http/https URL)

### Screen 2 — Sitemap Tree

- Tree populates in real-time as pages are discovered during crawl
- Each tree node shows:
  - Checkbox (checked by default)
  - Page path (e.g. `/about/team`)
  - Status badge: `discovered` | `unreachable`
- Unreachable pages shown but unchecked by default
- Global controls: "Select All" / "Deselect All"
- Crawl progress indicator: "X pages found"
- "Start Screenshots" button — enabled only when crawl is complete
- Output folder selector (defaults to `~/Documents/Spinneret/<domain>-<timestamp>/`), changeable via folder picker

### Screen 3 — Screenshot Progress

- Progress bar: X of Y pages completed
- Live list of pages with per-page status: `pending` → `in progress` → `done` | `failed`
- Failed pages show a brief inline error message
- Remaining pages continue if one fails
- "Open Output Folder" button shown on completion

---

## Crawler (Sidecar — Crawl Phase)

**Command received:**
```json
{ "type": "crawl", "url": "https://example.com", "maxDepth": 3, "concurrency": 5, "cookies": "name=value; ..." }
```

**Behaviour:**
- Launches a single Chromium browser instance
- Visits the seed URL, extracts all `<a href>` links
- Filters to same-domain, same-origin links only
- Respects `maxDepth` (null = unlimited) and `concurrency`
- Skips: duplicate URLs, anchor-only links (`#`), `mailto:` / `tel:` links, common asset extensions (`.pdf`, `.jpg`, `.jpeg`, `.png`, `.gif`, `.svg`, `.css`, `.js`, `.woff`, `.woff2`)
- Sets cookies on the browser context before starting if provided

**Streamed response (one per discovered page):**
```json
{ "type": "discovered", "url": "https://example.com/about", "depth": 1 }
```

**Completion message:**
```json
{ "type": "crawl-complete", "total": 42 }
```

---

## Screenshot Engine (Sidecar — Screenshot Phase)

**Command received:**
```json
{ "type": "screenshot", "urls": ["https://example.com/about"], "outputDir": "/path/to/output", "cookies": "name=value; ..." }
```

**Behaviour:**
- Reuses the existing browser instance from the crawl phase
- Screenshots each URL at **1280×800 viewport**, full-page (scrolling)
- Applies cookies to the browser context if provided
- Saves each as PNG to `outputDir`

**Output file naming:**
- URL path segments joined by `-`, leading/trailing slashes stripped
- Truncated to 200 characters to avoid filesystem limits
- Root `/` → `index.png`
- `/about/our-team` → `about-our-team.png`
- Query strings and fragments stripped

**Streamed response (one per page):**
```json
{ "type": "progress", "url": "https://example.com/about", "status": "done", "file": "about.png" }
{ "type": "progress", "url": "https://example.com/broken", "status": "failed", "error": "Navigation timeout" }
```

---

## Tauri ↔ Sidecar IPC

- Communication via **newline-delimited JSON** over stdin/stdout
- Sidecar spawned on app start, kept alive for the session
- Tauri forwards all sidecar stdout messages to the frontend as Tauri events
- On sidecar crash: Tauri detects process exit, emits a `sidecar-error` event; frontend shows an error dialog with a "Retry" option

---

## State Management (Frontend)

Simple React context. No persistence between sessions — each run starts fresh.

State shape:
```typescript
{
  url: string
  settings: { maxDepth: number | null, concurrency: number, cookies: string }
  pages: Map<string, PageNode>   // url → node
  selection: Set<string>         // selected urls
  crawlStatus: 'idle' | 'crawling' | 'complete' | 'error'
  screenshotStatus: 'idle' | 'running' | 'complete' | 'error'
  screenshotProgress: Map<string, 'pending' | 'in-progress' | 'done' | 'failed'>
  outputDir: string
}
```

---

## Error Handling

| Error | Behaviour |
|---|---|
| Invalid URL (input) | Client-side validation, inline error message, crawl not started |
| Unreachable page (crawl) | Node marked `unreachable`, unchecked by default, still visible in tree |
| Screenshot failure | Page marked `failed` with inline error; remaining pages continue |
| Sidecar crash | Error dialog shown; user can retry; Tauri respawns sidecar |
| Network timeout | Configurable via Playwright defaults (30s); treated as unreachable/failed |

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

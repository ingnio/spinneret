<p align="center">
  <img src=".github/assets/spinneret-logo.png" alt="Spinneret. Crawl. Capture. Catalog." width="380">
</p>

# Spinneret

A desktop app for crawling websites and capturing full-page screenshots. Built with Tauri v2, React, and Playwright.

> **Platform:** Windows only for now (Windows 10 and 11). macOS and Linux are not supported yet.

## Features

- **Site Mapping** — Enter a URL and discover all pages via BFS crawl with configurable depth and page limits
- **Full-Page Screenshots** — Capture selected pages at multiple viewport widths (desktop, tablet, mobile)
- **PDF Export** — Combine all screenshots into a single PDF
- **Screenshot Chunking** — Split tall pages into manageable chunks by pixel height
- **Login Automation** — Auto-fill common login forms before crawling authenticated sites
- **Cookie Injection** — Inject session cookies for sites without standard login flows
- **Scroll Before Capture** — Scrolls each page first so lazy-loaded images and scroll-triggered content are in the screenshot
- **Loading and Opening Screens** — From the command line, waits out a loading screen and presses "Enter" on an opening screen, so the page behind is what gets captured (`--no-gates` turns this off)
- **Hide Elements** — Removes cookie banners, popups that open by themselves and chat widgets from screenshots, plus anything matching your own CSS selectors
- **Subdomains** — Optionally follow links onto subdomains of the start site
- **URL Filters** — Include or exclude parts of a site by path pattern
- **Sitemap Discovery** — Reads the site's sitemap to find pages that nothing links to
- **robots.txt Support** — Skips disallowed pages and honours `Crawl-delay` by default
- **Rate Limiting** — Configurable request delay and auto-capped concurrency for rate-limited servers
- **Retry with Backoff** — Automatic retry on 403/429/5xx errors with exponential backoff
- **Scroll Video** — Optionally record each page gliding from top to bottom, to show motion a screenshot can't
- **HTML Report** — Every run gets a browsable gallery of its screenshots, with previews and a URL filter
- **Visual Diff** — Compare two captures of a site and get a report of what changed
- **Command Line** — Run crawls and captures from scripts, with JSON output
- **Continuous Integration** — An npm package for build machines, a settings file, Markdown and JUnit output, and a GitHub Action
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

This builds the sidecar (esbuild bundle + Playwright), compiles the Rust binary, and produces Windows installers (NSIS `.exe` and `.msi`) in `src-tauri/target/release/bundle/`.

The browser is not inside the installer, which keeps it to about 35 MB. See [The Browser](#the-browser) below. For machines that cannot reach the download servers, build a self-contained installer instead:

```bash
npm run build:all:offline
```

## Updates

When it starts, the app asks GitHub whether a newer version has been released. If there is one it says so, and **Update and restart** downloads it, installs it and opens the app again. Nothing is installed without that click, and nothing but a download signed with Spinneret's updater key is accepted.

The check is one request for `latest.json` on this repository's newest release. A copy of the app older than the first version with this feature has to be updated by running the newer installer once. The `spinneret` command installed from npm is updated with `npm update -g @ingnio/spinneret`.

## The Browser

Spinneret drives its own copy of Chromium rather than the browser you have installed, so results do not depend on your extensions or profile.

- **First run**: the app downloads a headless browser (about 125 MB) and shows its progress. The `spinneret` command does the same the first time it is used. This happens once.
- **Show Browser**: the first time you turn this on (or pass `--headed`), the full browser (about 210 MB) is downloaded the same way.
- **Where it lives**: `%LOCALAPPDATA%\ingnio.spinneret\browsers`. It is kept when the app is updated. Uninstalling with the `.exe` installer removes it; after an `.msi` uninstall, delete that folder by hand.
- **If the download fails**: check your connection and choose Try Again. An interrupted download is picked up cleanly on the next start.

In development (`npm run tauri dev`) the browser comes from Playwright's own cache, so run `npx playwright install chromium` in `sidecar/` once, or let the app fetch it on first start.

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
| Scroll Before Capture | Scroll each page top to bottom before capturing, so lazy-loaded content is included (on by default) |
| Scroll Video | Also record a `.webm` video of each page scrolling from top to bottom at a steady speed (off by default; slow, normal or fast) |
| Hide Elements | Hide cookie banners, popups that open by themselves and chat widgets before capture, and any elements matching your own CSS selectors (one per line) |
| Viewports | Capture at desktop (1280), tablet (768), and/or mobile (375) widths |
| Export PDF | Auto-generate a PDF of all screenshots |
| HTML Report | Write `index.html` into the output folder: a gallery of the run with previews, a URL filter and links to the full screenshots (on by default) |
| Runs Folder | Where runs are saved, each in its own folder named after the site and the time (`Spinneret` in your home folder by default, such as `C:\Users\you\Spinneret`, which sync services leave alone). The app says so when the folder is one that OneDrive, Dropbox, Google Drive or iCloud uploads |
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

## Command Line

The crawler and screenshot engine can also be run without the window, for scripts and scheduled jobs.

From a source checkout:

```bash
npm run cli -- https://example.com --map-only
```

The installer adds a `spinneret` command to your PATH, so from an installed copy it is just:

```bat
spinneret https://example.com -o shots
```

Open a new terminal after installing for the command to be found. Uninstalling removes it from PATH again.

Common uses:

| Command | What it does |
|---|---|
| `spinneret <url> --map-only` | Crawl and print one URL per line |
| `spinneret <url> -o shots` | Crawl, then save full-page screenshots into `shots` |
| `spinneret <url> --viewport 1280,375 --pdf` | Capture at two widths and combine them into a PDF |
| `spinneret <url> --include /docs/ --max-pages 50` | Limit the crawl to part of the site |
| `spinneret <url> --json` | Print pages, skipped counts and screenshot results as JSON |

Results go to stdout and progress goes to stderr, so output can be piped. The exit code is `0` on success, `1` if the crawl or any screenshot failed, and `2` for an invalid command line. Defaults match the app: `robots.txt` is respected, the sitemap is read, and common cookie banners are hidden. Run with `--help` for every option.

To log in before crawling, pass `--login-url` and `--login-user` and put the password in the `SPINNERET_LOGIN_PASSWORD` environment variable; it is never taken from the command line.

## Comparing Two Runs

Every capture writes a `manifest.json` recording which screenshot came from which page. With it, two captures of the same site can be compared, for example before and after a deploy.

In the app, a finished capture offers **Compare with the run of ...** when the runs folder holds an earlier run of the same site. **Past Runs** on the first screen lists every run in the runs folder; tick any two and choose **Compare**. Either way the comparison report opens in your browser.

From the command line:

```bash
spinneret https://example.com -o before
# ...deploy...
spinneret https://example.com -o after
spinneret diff before after
```

`diff` matches pages by URL and viewport (or by path, when the two runs are of [different hosts](#production-against-a-preview)), compares them pixel by pixel, and writes a report to `after/diff-report/index.html`. Each page is listed as changed, added, removed or unchanged. A changed page's card shows the area that changed, before and after, and lists what else differs, such as a new title or new console errors. Clicking a card opens a viewer with side-by-side, slider and highlight views, with each changed area boxed and numbered. The same results, including the coordinates of every changed area, are saved as `diff.json`.

A page counts as changed when more than 20 pixels differ, its size changed, or what was recorded about it changed: its text, title, main heading, status, or its console errors and failed requests. Anti-aliasing and barely visible colour shifts are ignored, and animations are frozen during capture so an unchanged page produces an identical image each time. For sites with content that varies between visits, hide it with **Hide Elements** in both runs, or raise the bar with `--threshold <percent>`.

The exit code is `0` when nothing differs, `1` when something does, `2` for an invalid command line, `3` if the runs can't be compared and `4` when a [fail condition](#a-useful-passfail-gate) was hit, so `spinneret diff` can gate a deploy script. Both runs must have been captured by a version of Spinneret that writes the manifest.

A change that shifts everything below it, such as a new banner at the top, shows as a large difference because the comparison is pixel by pixel.

## Continuous Integration

The command-line tool also runs without the desktop app, on Windows and Linux build machines, so a pipeline can capture a site and fail when it changes. (macOS is exercised by this repository's CI but has had no other testing.)

### Without the desktop app

The tool is on npm as [`@ingnio/spinneret`](https://www.npmjs.com/package/@ingnio/spinneret). It needs Node 20 or later.

```bash
npm install -g @ingnio/spinneret
spinneret install --with-deps     # the browser, and on Linux the system libraries it needs
spinneret https://example.com -o shots
```

To stay on one version, name it, as in `@ingnio/spinneret@0.1.1`. To keep it in a project instead of installing it for the whole machine, use `npm install --save-dev @ingnio/spinneret` and run it as `npx spinneret`. Where the npm registry is out of reach, the same package is attached to every [release](https://github.com/ingnio/spinneret/releases) as `spinneret.tgz`, and `npm install -g` takes that file's address instead.

In Azure Pipelines, installing it is two steps:

```yaml
- task: NodeTool@0
  inputs:
    versionSpec: '20.x'
- script: |
    npm install -g @ingnio/spinneret
    spinneret install --with-deps
  displayName: Install Spinneret
```

On an agent you run yourself, do the same two commands once on the machine and leave them out of the pipeline.

`spinneret install` downloads the browser as its own step, so a pipeline can cache it instead of fetching it in the middle of a capture. `--with-deps` is only needed on Linux; add `--full` to also fetch the full browser that `--headed` uses. Installed this way, the browser lives in Playwright's cache (`~/.cache/ms-playwright` on Linux, `%LOCALAPPDATA%\ms-playwright` on Windows).

To build the package from a checkout: `npm run build:npm`, which writes it to `dist-npm/`.

### Production against a preview

The two runs given to `spinneret diff` do not have to be of the same address. When each run captured a single, different host, pages are matched by path, so a preview deployment can be compared with production in one job:

```bash
spinneret https://example.com -o production
spinneret https://pr-42.preview.example.com -o preview
spinneret diff production preview --summary summary.md --junit results.xml
```

Capturing both in the same job also keeps the comparison fair: fonts and text rendering differ between operating systems, so a baseline captured on a Windows PC shows false changes against a capture made on a Linux runner.

- `--summary <file>` writes a Markdown summary of what differs, ready for a pull request comment or a job's summary page.
- `--junit <file>` writes JUnit XML with one test case per page and width, so a CI system lists changed pages the way it lists failing tests.

### A useful pass/fail gate

"A pixel changed" is not a failure: most releases are meant to change something. A gate works better as two questions. Did the release break anything, which a pipeline can answer by itself? And do the pages that look different look right, which needs a person?

`--fail-on` answers the first. It names things a release should never do:

| Check | Fails when |
|---|---|
| `errors` | A page has more console errors, failed requests or broken images than before |
| `status` | A page that answered normally now answers 4xx or 5xx |
| `removed` | A page is gone |
| `redirects` | A page now redirects, or redirects somewhere new |
| `noindex` | A page is newly marked `noindex`, which removes it from search results |
| `empty` | A page lost its title, its main heading, or at least 80% of its text |

```bash
spinneret diff production staging --fail-on errors,status,removed
```

Use `--fail-on all` for every check. Two more conditions take a value:

- `--protect <pattern>` names a path that must not change at all in this release, such as `/checkout` or `/legal/`. It can be repeated, and uses the same patterns as `--include`.
- `--max-changed <n>` fails when more than `n` pages differ. One broken stylesheet otherwise reads as fifty separate changes.

When any of these is hit, `spinneret diff` lists what failed and exits with `4`, whatever else differs. Exit code `1` then means only "pages look different", which is the cue for a review rather than a failure. Failed checks are also listed at the top of the HTML report and the Markdown summary, and as their own suite in the JUnit file.

Checks compare a page with itself in the older run, so a problem that was already there does not fail the release that happens to follow it. A page that is new in this run is still held to `errors` and `status`.

In Azure Pipelines, for example, the two questions become a step that fails and a review that only appears when needed:

```yaml
- script: |
    spinneret https://www.example.com -o out/production
    spinneret https://example-staging.azurewebsites.net -o out/staging
    spinneret diff out/production out/staging -o out/diff \
      --fail-on errors,status,removed,noindex,empty \
      --summary out/summary.md --junit out/results.xml
    code=$?
    echo "##vso[task.uploadsummary]$(System.DefaultWorkingDirectory)/out/summary.md"
    if [ $code -eq 1 ]; then
      echo "##vso[task.setvariable variable=differs;isOutput=true]true"
      exit 0        # pages look different: ask a person, below
    fi
    exit $code      # 0 passes; 4 (a check failed) and anything else fails the job
  name: diff
  displayName: Compare staging with production
```

A following agentless job with a `ManualValidation@1` task, conditioned on `dependencies.<job>.outputs['diff.differs']` being `true`, then pauses the release for approval only when there is something to look at. Publish `out/` as a pipeline artifact so the reviewer can open `diff/index.html`.

### Settings file

Options can live in a `spinneret.json` in the folder the command runs from, rather than being repeated in every script. Keys are the long option names, written as on the command line (`"max-pages"`) or in camelCase (`"maxPages"`):

```json
{
  "url": "https://example.com",
  "viewport": [1280, 375],
  "maxPages": 200,
  "exclude": ["/blog/", "/tag/"],
  "hide": ["#chat-widget"],
  "diff": { "threshold": 0.1, "failOn": ["errors", "status", "removed"], "protect": ["/checkout"] }
}
```

`url` is the start address used when none is given, and `diff` holds options for `spinneret diff`. Anything on the command line wins; for options that can repeat, such as `exclude`, the command line adds to the file. Use `--config <file>` to read a different file and `--no-config` to ignore one. Cookies and the login password are secrets and are refused in the file: pass cookies with `--cookie` and the password in `SPINNERET_LOGIN_PASSWORD`.

### GitHub Actions

This repository is also a GitHub Action. It captures a baseline and the new version in the same job, compares them, puts the summary on the job page, and uploads the report with its before and after images as an artifact:

```yaml
name: Visual diff
on: pull_request

jobs:
  spinneret:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4          # for spinneret.json, if you keep one
      - uses: ingnio/spinneret@v0
        with:
          baseline-url: https://example.com
          url: https://pr-${{ github.event.number }}.preview.example.com
          args: --viewport 1280,375 --max-pages 100
```

| Input | Default | What it does |
|---|---|---|
| `url` | from the settings file | The site to capture |
| `baseline-url` | | The site to compare against, captured in the same job |
| `baseline-dir` | | A folder holding an earlier run, instead of `baseline-url` |
| `config` | `spinneret.json` if present | Path to a settings file |
| `args` | | Extra options for both captures |
| `output-dir` | `spinneret-output` | Where captures and the report are written |
| `fail-on-diff` | `true` | Fail the step when pages differ; `false` reports only |
| `fail-on` | | [Fail conditions](#a-useful-passfail-gate) that always fail the step, such as `errors,status,removed` |
| `diff-args` | | Extra options for the comparison, such as `--protect /checkout` |
| `upload-artifact` | `true` | Upload the captures and report |
| `artifact-name` | `spinneret-report` | Name of the uploaded artifact |

Outputs are `differs` and `checks-failed` (`true` or `false`), `changed`, `added` and `removed` (page counts) and `report-dir`. Setting `fail-on-diff: 'false'` together with `fail-on` gives a job that stops on real breakage and only reports pages that look different. For a site behind a login, set `SPINNERET_LOGIN_PASSWORD` from a secret in the step's `env` and pass `--login-url` and `--login-user` in `args`.

The action builds the tool from its own source, so it does not depend on the npm package being published. The `v0` tag has to exist in this repository for `ingnio/spinneret@v0` to resolve.

## The Manifest

Every capture writes `manifest.json` into its output folder. It is what `spinneret diff` and the HTML report read, and it is plain JSON, so scripts and AI agents can query a run without opening any images.

For the run as a whole it records the time, the Spinneret version, and the capture settings used (viewports, delays, hidden selectors and so on). Cookies and login details are never written.

For each page and viewport it records:

| Field | What it holds |
|---|---|
| `url`, `viewport`, `files`, `video` | The page, its width, and the screenshot and video files |
| `capturedAt`, `image` | When it was captured, and the screenshot's pixel size and file size |
| `page.status`, `page.finalUrl`, `page.loadMs` | HTTP status, the address after any redirect, and load time |
| `page.title`, `page.description`, `page.h1`, `page.h1Count` | The title, meta description and main heading |
| `page.canonical`, `page.lang`, `page.robots`, `page.hasViewportMeta` | Canonical URL, language, robots directive, and whether a mobile viewport is declared |
| `page.ogTitle`, `page.ogImage` | What shows when the page is shared |
| `page.wordCount`, `page.textHash` | Word count, and a fingerprint of the visible text used to spot edits between runs |
| `page.links`, `page.images`, `page.forms` | Internal and external link counts, image counts including missing alt text and broken images, and forms |
| `page.pageWidth`, `page.pageHeight` | Full scrollable size of the page |
| `page.loadingScreenMs`, `page.loadingScreenStayed` | How long a loading screen was waited for, and whether it was still up when the wait ran out (20 seconds) |
| `page.entered` | Words of each way in that was pressed on an opening screen, such as `Enter studio` |
| `page.consoleErrors`, `page.failedRequests` | JavaScript errors, and sub-resources that failed or returned an error status. Each lists up to ten, with the true total in `count` |
| `sections` | The full-width blocks the page is made of, top to bottom (see below) |
| `style` | Signs of how the page is styled (see below) |
| `tech` | What the page is built with, as far as it shows (see below) |
| `tokens` | The colours, type styles, spacing, corner radii and shadows the page is built from (see below) |
| `fonts` | Each font the page sets text in: where its files come from, what they say about themselves, and how much text it sets (see below) |
| `thirdParties` | The other parties the page called: analytics, chat, consent, payments and so on (see below) |
| `components` | Buttons, forms, tables, cards, pricing cards and testimonials found on the page (see below) |

Pages that could not be captured are listed under `failed` with the reason. The HTML report shows each page's title and flags pages with console errors or failed requests.

### Sections and style

A screenshot cannot say where a page's hero ends and its pricing table begins, so that is measured while the page is open. `sections` lists each full-width block of the page with:

- `x`, `y`, `width`, `height`: where it is, in CSS pixels from the top left of the page. Multiply by `image.width / page.pageWidth` for pixels on the screenshot, so a section can be cut out of the image the run already saved.
- `tag`, `id`, `classes`, `role`, `label`: how the page's own markup names it.
- `heading`, `text`, `words`: its first heading and the start of its text.
- `background`, `backgroundImage`, `fixed`: its own background, and whether it stays in place while the page scrolls.
- `counts`: headings, links, buttons, images, videos, form inputs, list items, expandable items, quotes, prices, questions, and `repeats`, the size of the largest group of look-alike siblings such as a row of cards.

`style` holds what a still image shows poorly or not at all: the page's background and text colour, whether it is dark, its main background colours and fonts, its largest text size, and counts of animated elements, scroll-driven animations, sticky elements, background blur, gradients, 3D transforms, canvases, videos and large images. `libraries` names any animation, scrolling or 3D library recognised on the page, such as `gsap`, `lenis` or `three`.

Neither is a judgement. A section is not labelled "pricing" and a page is not labelled "minimal": the manifest records what was measured, and naming it is left to whatever reads the file. Sections are found from the page's layout, so a page built in an unusual way can have one split in two or two merged into one.

### What a page is built with

`tech` lists the tools recognised on the page: its framework or site builder, styling and component libraries, animation libraries, font services, hosting, and the analytics and other services it loads. Each has:

- `name` and `category`: for example `Next.js` in `framework`, `Tailwind CSS` in `css`, `Vercel` in `hosting`. The categories are `framework`, `builder`, `cms`, `commerce`, `css`, `ui`, `animation`, `fonts`, `hosting`, `server`, `analytics` and `service`.
- `version`: only when the page states it, such as in a generator tag or a stylesheet's opening comment.
- `confidence`: `high` when the tool announces itself, for example by a script path only it uses. `medium` or `low` when it is inferred from habits. shadcn/ui is never `high`: it is code copied into a project and leaves no signature, so it is recognised by its usual theme variables together with the components it is built on.
- `evidence`: what gave it away, in a few words.

It is read from the page's markup, scripts and stylesheets and from its response headers, all in the browser. What runs only on the server, such as a database, leaves nothing to see. A tool that hides its traces is missed, and a page can carry the traces of a tool it no longer uses.

### Design tokens

`fonts` lists the page's fonts, most used first. A stylesheet's name for a font is often not the font's own: a build tool turns "Inter" into `__Inter_d65c78`, and a site may call a licensed face "Brand Sans". So each entry puts together what the page declares, what the browser fetched, and what the font files state. Each has:

- `family`: the name the page's styles use, tidied of what build tools add. `name`: the font's own name from its file, when that differs.
- `maker` and `vendor`: who made it, as the file states, and the maker's four-letter mark.
- `source`: `Google Fonts`, `Adobe Fonts` and the like; `self-hosted`; `another host` (given in `host`); `embedded` in the stylesheet; `system` for a font of the visitor's own; `not loaded` for one the page declares but did not fetch.
- `weights` and `italic`: what text is actually set in.
- `variable`, and `axes` with each axis's tag and range when the file could be read.
- `formats`, `files`, `bytes`: what was fetched for it. `display`: the `font-display` its rules ask for.
- `share`: the share of the page's text set in it, 0 to 1. `roles`: `heading`, `body` or both.

Up to 16 font files a page are opened to read their names; WOFF2, WOFF, TrueType and OpenType files can be read.

`thirdParties` lists every party the page fetched something from that is not the site itself, known services first and then by number of requests. A site's own second name for its files (`stripecdn.com` for `stripe.com`) counts as the site. Each has `domain`, up to five `hosts`, `requests`, `bytes` (as the responses stated their size) and the `types` of thing fetched. A known service also has its `name` and a `kind`: `analytics`, `tags`, `ads`, `chat`, `consent`, `payments`, `booking`, `video`, `maps`, `fonts`, `cdn`, `errors`, `testing`, `marketing`, `forms`, `auth`, `social`, `search`, `media`, `security` or `hosting`. Where `tech` says what a page is built with from signs in the page, this says who it talks to from the requests it made, so it also catches services loaded by a tag manager.

`tokens` holds the values a page's design is built from. They come from two places: what the site declares, and what is counted on the page.

- `colors`: four lists, each of `{ color, share }` with the colour as hex. `text` is by amount of text, `background` by area painted, `action` is the backgrounds of buttons and button-like links, and `border` is border colours. A partly see-through colour has eight hex digits.
- `type`: the text styles in use, largest first. Each has `size`, `weight`, `lineHeight` and `letterSpacing` in CSS pixels, the `family`, the element it is most used on in `use` (such as `h1` or `p`), and its `share` of the page's text.
- `spacing`: `values` lists the gaps, padding and margins used three times or more, smallest first, with a `count` each. `base` is 4 or 8 when most of them are multiples of it.
- `radii`: corner radii used more than once, with a `count` each. 9999 stands for a fully round corner, whatever number was written to get it.
- `shadows`: the most used box shadows, as written.
- `variables`: the custom properties in force on the page's root element, by the site's own names, such as `--color-primary`. Each has its `value` and, when that is a colour, the same as hex in `color`. Variables a framework uses only for its own workings are left out.

### Components

`components` lists the parts a page's sections are built from, top to bottom, up to 40 a page. Each has:

- `kind`: one of `button`, `form`, `table`, `card`, `pricing-card` or `testimonial`.
- `x`, `y`, `width`, `height`: where it is on the page in CSS pixels, as for sections, so it can be cut from the screenshot.
- `tag`, `text`: the element it is and the start of what it says.
- `alike`: how many like it sit side by side, itself included. A button, form or table has 1.
- `style`: how it is drawn: `radius` (9999 for fully round), `padding` as top, right, bottom and left, `background`, `color` and `border` as hex where it has them, `borderWidth`, `shadow`, `fontSize`, `fontWeight` and `fontFamily`.

A table or a form is found by its markup. The other kinds are rules of thumb. Buttons are links and buttons drawn with a fill or a border, one of each look. Several look-alike boxes side by side are pricing cards when most show a price and a button, testimonials when most hold a quote or a small face beside a few lines, and cards otherwise. Anything pinned over the page, such as a cookie banner, is left out, and so is whatever it covers. Expect some to be filed wrongly: `alike` and `text` are there so they can be judged again.

Counted values say how a page was built, not what its makers call things: a colour is recorded as used for text, not as "the brand colour". Only the page as captured is counted, so a second colour scheme or a style used on another page is not there unless the variables declare it.

## Running the Tests

```bash
npm test                  # the app's screens and logic
cd sidecar && npm test    # crawling, capturing, comparing and the command line
```

## Responsible Use

Spinneret is meant for sites you own or have permission to crawl. By default it follows each site's `robots.txt`, reading the rules for the `Spinneret` user agent or, failing that, the `*` group. Only turn that off for sites you are allowed to crawl in full. Pages are requested with a regular Chrome user agent rather than a headless one. Use the Request Delay setting to keep load on the target server low, and check a site's terms before pointing Spinneret at it.

Your settings are saved on your PC between sessions, including the login URL and username. The login password and cookies are kept in memory only: they are never written to disk or to the log file, so you re-enter them each time you open the app.

## Troubleshooting

If the app starts but crawls fail, check the startup log at `%LOCALAPPDATA%\Spinneret\spinneret-startup.log`.

If the app stays on its setup screen or reports that it could not get its browser ready, the browser download did not finish. Check that `cdn.playwright.dev` is reachable from your network, then choose Try Again.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

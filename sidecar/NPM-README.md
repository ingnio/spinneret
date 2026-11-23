# Spinneret

Crawl a website, capture a full-page screenshot of every page at every screen width, and compare one run with the next.

This package is the command-line tool. It runs on Windows, Linux and macOS with Node 20 or later, and nothing it captures leaves the machine. There is also a [desktop app for Windows](https://github.com/ingnio/spinneret).

```bash
npm install --save-dev @ingnio/spinneret
npx spinneret install          # download the browser (once; cache it in CI)
npx spinneret https://example.com -o shots
```

On Linux, `npx spinneret install --with-deps` also installs the system libraries the browser needs.

## Compare two runs

```bash
npx spinneret https://example.com -o before
# ...deploy...
npx spinneret https://example.com -o after
npx spinneret diff before after
```

`diff` writes an HTML report with before and after images and every changed area boxed. It exits with `0` when nothing differs and `1` when something does, so a build script can branch on it.

The two runs do not have to be of the same address. Capture production and a preview deployment, and pages are matched by path:

```bash
npx spinneret https://example.com -o production
npx spinneret https://pr-42.preview.example.com -o preview
npx spinneret diff production preview --summary summary.md --junit results.xml
```

- `--summary <file>` writes a Markdown summary, ready for a pull request comment or a job's summary page.
- `--junit <file>` writes JUnit XML with one test case per page and width.

Fonts and text rendering differ between operating systems, so capture both runs on the same kind of machine.

## Settings file

Options can live in `spinneret.json` in the folder you run from, instead of on the command line. Keys are the long option names:

```json
{
  "url": "https://example.com",
  "viewport": [1280, 375],
  "maxPages": 200,
  "exclude": ["/blog/", "/tag/"],
  "hide": ["#chat-widget"],
  "diff": { "threshold": 0.1 }
}
```

Anything given on the command line wins. Cookies and the login password are secrets and cannot be set in the file: pass cookies with `--cookie` and the password in the `SPINNERET_LOGIN_PASSWORD` environment variable.

## GitHub Actions

```yaml
- uses: ingnio/spinneret@v0
  with:
    baseline-url: https://example.com
    url: ${{ steps.deploy.outputs.preview-url }}
```

See the [repository](https://github.com/ingnio/spinneret#continuous-integration) for the full example.

## More

`npx spinneret --help` lists every option: crawl limits, include and exclude patterns, logged-in pages, scroll videos, PDF export and JSON output.

MIT licence.

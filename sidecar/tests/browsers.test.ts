import { describe, it, expect } from 'vitest';
import { createInstallParser, isMissingBrowser, type SetupProgress } from '../src/browsers.js';
import { parseCommand } from '../src/protocol.js';

describe('isMissingBrowser', () => {
  it('recognises a launch that failed because nothing is installed', () => {
    const err = new Error(
      "browserType.launch: Executable doesn't exist at C:\\Users\\x\\browsers\\chromium_headless_shell-1255\\chrome-headless-shell.exe\n" +
        'Looks like Playwright was just installed or updated.\nPlease run the following command to download new browsers:\n    npx playwright install',
    );
    expect(isMissingBrowser(err)).toBe(true);
  });

  it('does not mistake other launch failures for a missing browser', () => {
    expect(isMissingBrowser(new Error('browserType.launch: Target page, context or browser has been closed'))).toBe(false);
    expect(isMissingBrowser(new Error('spawn EPERM'))).toBe(false);
    expect(isMissingBrowser('nope')).toBe(false);
  });
});

describe('createInstallParser', () => {
  // Real output from Playwright's installer, including its colour codes
  const output = [
    'Downloading Chrome Headless Shell 159.0.8154.6 (playwright chromium-headless-shell v1255)\u001b[2m from https://cdn.playwright.dev/builds/cft/159.0.8154.6/win64/chrome-headless-shell-win64.zip\u001b[22m',
    '|                                                                                |   0% of 123.8 MiB',
    '|■■■■■■■■                                                                        |  10% of 123.8 MiB',
    '|■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■| 100% of 123.8 MiB',
    'Chrome Headless Shell 159.0.8154.6 (playwright chromium-headless-shell v1255) downloaded to C:\\browsers\\chromium_headless_shell-1255',
    'Downloading FFmpeg (playwright ffmpeg v1013)\u001b[2m from https://cdn.playwright.dev/dbazure/download/playwright/builds/ffmpeg/1013/ffmpeg-win64.zip\u001b[22m',
    '|■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■                                        |  50% of 1.6 MiB',
  ];

  it('reports each download by name with its percentage and size', () => {
    const seen: SetupProgress[] = [];
    const parse = createInstallParser((p) => seen.push(p));
    output.forEach(parse);

    expect(seen).toEqual([
      { stage: 'downloading', label: 'Chrome Headless Shell' },
      { stage: 'downloading', label: 'Chrome Headless Shell', percent: 0, size: '123.8 MiB' },
      { stage: 'downloading', label: 'Chrome Headless Shell', percent: 10, size: '123.8 MiB' },
      { stage: 'downloading', label: 'Chrome Headless Shell', percent: 100, size: '123.8 MiB' },
      // Small support files are announced, but their percentages are not reported
      { stage: 'downloading', label: 'FFmpeg' },
    ]);
  });

  it('ignores lines that carry no progress', () => {
    const seen: SetupProgress[] = [];
    const parse = createInstallParser((p) => seen.push(p));
    ['', 'Some unrelated notice', 'downloaded to C:\\somewhere'].forEach(parse);
    expect(seen).toEqual([]);
  });
});

describe('prepare command', () => {
  it('is accepted by the protocol', () => {
    expect(parseCommand('{"id":"prepare-1","type":"prepare","headless":true}')).toEqual({
      id: 'prepare-1',
      type: 'prepare',
      headless: true,
    });
  });
});

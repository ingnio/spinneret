import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listRuns } from '../src/runs.js';
import { handleCommand } from '../src/index.js';

describe('listRuns', () => {
  let base: string;

  const writeRun = async (name: string, manifest: unknown, withReport = false) => {
    const dir = join(base, name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
    if (withReport) await writeFile(join(dir, 'index.html'), '<!doctype html>');
  };
  const entry = (url: string, viewport: number) => ({ url, viewport, files: ['a.png'] });

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), 'spinneret-runs-'));
    await writeRun(
      'example.com-older',
      {
        version: 1,
        capturedAt: '2026-11-01T10:00:00.000Z',
        entries: [entry('https://example.com/', 1280), entry('https://example.com/', 375), entry('https://example.com/about', 1280)],
        failed: [{ url: 'https://example.com/broken', viewport: 1280, error: 'timeout' }],
      },
      true,
    );
    await writeRun('example.com-newer', {
      version: 1,
      capturedAt: '2026-11-20T10:00:00.000Z',
      entries: [entry('https://example.com/', 1280), entry('https://docs.example.com/x', 1280), entry('https://example.com/b', 1280)],
    });
    await writeRun('not-json', 'this is not a manifest');
    await writeRun('empty-run', { version: 1, capturedAt: '2026-11-21T10:00:00.000Z', entries: [] });
    await mkdir(join(base, 'unrelated-folder'));
    await writeFile(join(base, 'a-file.txt'), 'x');
  });

  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it('lists the runs in a folder, newest first, and skips everything else', async () => {
    const runs = await listRuns(base);
    expect(runs.map((r) => r.name)).toEqual(['example.com-newer', 'example.com-older']);
  });

  it('describes each run: its site, pages, widths, failures and report', async () => {
    const [newer, older] = await listRuns(base);
    expect(older).toMatchObject({
      dir: join(base, 'example.com-older'),
      host: 'example.com',
      pages: 2,
      viewports: [1280, 375],
      failed: 1,
      hasReport: true,
    });
    // The host most pages are on names the run
    expect(newer).toMatchObject({ host: 'example.com', pages: 3, viewports: [1280], failed: 0, hasReport: false });
  });

  it('treats a missing folder as having no runs', async () => {
    expect(await listRuns(join(base, 'does-not-exist'))).toEqual([]);
  });

  it('answers the list-runs command, and reports a comparison that cannot be made', async () => {
    const sent: any[] = [];
    const send = (json: string) => sent.push(JSON.parse(json));

    await handleCommand({ id: 'runs-1', type: 'list-runs', dir: base }, send);
    expect(sent[0]).toMatchObject({ id: 'runs-1', type: 'runs', dir: base });
    expect(sent[0].runs).toHaveLength(2);

    await handleCommand({ id: 'diff-1', type: 'diff', oldDir: join(base, 'not-json'), newDir: join(base, 'example.com-newer') }, send);
    expect(sent[1]).toMatchObject({ id: 'diff-1', type: 'error' });
    expect(sent[1].error).toBeTruthy();
  });
});

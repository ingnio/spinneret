#!/usr/bin/env node
/**
 * Build script for the Spinneret sidecar.
 *
 * Bundles the TypeScript sidecar into a single JS file (with native modules external),
 * then assembles a self-contained directory with:
 *   - node.exe (copied from the current Node installation)
 *   - sidecar-bundle.cjs (esbuild output)
 *   - node_modules/playwright-core + playwright (browser automation)
 *   - node_modules/sharp (image processing)
 *
 * The Tauri app ships this directory as a resource and spawns:
 *   resources/sidecar/node.exe resources/sidecar/sidecar-bundle.cjs
 */

import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SIDECAR_DIR = join(ROOT, 'sidecar');
const OUT_DIR = join(ROOT, 'src-tauri', 'resources', 'sidecar');

console.log('=== Building Spinneret Sidecar ===\n');

// 1. Clean output directory
if (existsSync(OUT_DIR)) {
  console.log('Cleaning previous build...');
  rmSync(OUT_DIR, { recursive: true });
}
mkdirSync(OUT_DIR, { recursive: true });

// 2. Bundle with esbuild — keep native modules external
console.log('Bundling sidecar with esbuild...');
execSync(
  [
    'npx esbuild src/index.ts',
    '--bundle',
    '--platform=node',
    '--target=node20',
    '--format=esm',
    '--banner:js="import{createRequire}from\'module\';const require=createRequire(import.meta.url);"',
    `--outfile=${join(OUT_DIR, 'sidecar-bundle.mjs')}`,
    '--external:playwright',
    '--external:playwright-core',
    '--external:sharp',
    '--define:process.env.SPINNERET_SIDECAR_MAIN=\'"1"\'',
  ].join(' '),
  { cwd: SIDECAR_DIR, stdio: 'inherit' },
);

// 3. Copy Node.js binary
console.log('Copying Node.js runtime...');
const nodeExe = process.execPath;
cpSync(nodeExe, join(OUT_DIR, 'node.exe'));

// 4. Install production dependencies into the output directory
console.log('Installing native dependencies (playwright, sharp)...');
const pkgJson = {
  name: 'spinneret-sidecar-runtime',
  private: true,
  dependencies: {
    playwright: '^1.50.0',
    sharp: '^0.33.0',
  },
};
writeFileSync(join(OUT_DIR, 'package.json'), JSON.stringify(pkgJson, null, 2));
execSync('npm install --omit=dev', { cwd: OUT_DIR, stdio: 'inherit' });

// 5. Create a launcher script that sets PLAYWRIGHT_BROWSERS_PATH
// so Playwright downloads/finds browsers in a predictable location
const launcherContent = `\
import { join, dirname } from 'path';
import { existsSync, readdirSync } from 'fs';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Store Playwright browsers in a predictable local app data location
const appData = process.env.LOCALAPPDATA || process.env.HOME;
const browsersPath = join(appData, 'Spinneret', 'browsers');
process.env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;

// Check if Chromium is installed, download if not
const hasChromium = existsSync(browsersPath) &&
  readdirSync(browsersPath).some(d => d.startsWith('chromium'));

if (!hasChromium) {
  console.error('[sidecar] Downloading Chromium browser (first run)...');
  try {
    const playwrightCli = join(__dirname, 'node_modules', 'playwright-core', 'cli.js');
    execSync(\`"\${process.execPath}" "\${playwrightCli}" install chromium\`, {
      env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsersPath },
      stdio: 'inherit',
    });
    console.error('[sidecar] Chromium downloaded successfully.');
  } catch (err) {
    console.error('[sidecar] Failed to download Chromium:', err.message);
    process.exit(1);
  }
}

await import('./sidecar-bundle.mjs');
`;
writeFileSync(join(OUT_DIR, 'launcher.mjs'), launcherContent);

console.log(`\n=== Sidecar built to: ${OUT_DIR} ===`);
console.log('\nNote: Playwright browsers must be installed on first run.');
console.log('The app should call: node.exe -e "require(\'playwright\').chromium.install()"');
console.log('or handle browser download at startup.\n');

#!/usr/bin/env node
/**
 * Build script for the Spinneret sidecar.
 *
 * Bundles the TypeScript sidecar into a single JS file (with native modules external),
 * then assembles a self-contained directory with:
 *   - node.exe (copied from the current Node installation)
 *   - sidecar-bundle.mjs (esbuild output)
 *   - cli-bundle.mjs + spinneret-cli.cmd (command-line front end)
 *   - node_modules/playwright-core + playwright (browser automation)
 *   - node_modules/sharp (image processing)
 *
 * The Tauri app ships this directory as a resource and spawns:
 *   resources/sidecar/node.exe resources/sidecar/sidecar-bundle.cjs
 */

import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, existsSync, writeFileSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SIDECAR_DIR = join(ROOT, 'sidecar');
const OUT_DIR = join(ROOT, 'src-tauri', 'resources', 'sidecar');

console.log('=== Building Spinneret Sidecar ===\n');

// 1. Clean output directory (remove contents, not the dir itself — Windows
//    sometimes holds a handle on the parent after failed npm installs)
if (existsSync(OUT_DIR)) {
  console.log('Cleaning previous build...');
  for (const entry of readdirSync(OUT_DIR)) {
    if (entry === '.gitkeep') continue; // tracked placeholder that keeps the folder in git
    rmSync(join(OUT_DIR, entry), { recursive: true, force: true });
  }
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

// 2b. Bundle the command-line front end. It shares the engine but must not
//     start the sidecar's stdin loop, so the main flag is defined as off.
console.log('Bundling CLI with esbuild...');
execSync(
  [
    'npx esbuild src/cli-main.ts',
    '--bundle',
    '--platform=node',
    '--target=node20',
    '--format=esm',
    '--banner:js="import{createRequire}from\'module\';const require=createRequire(import.meta.url);"',
    `--outfile=${join(OUT_DIR, 'cli-bundle.mjs')}`,
    '--external:playwright',
    '--external:playwright-core',
    '--external:sharp',
    '--define:process.env.SPINNERET_SIDECAR_MAIN=\'"0"\'',
  ].join(' '),
  { cwd: SIDECAR_DIR, stdio: 'inherit' },
);

// 3. Copy Node.js binary
console.log('Copying Node.js runtime...');
const nodeExe = process.execPath;
cpSync(nodeExe, join(OUT_DIR, 'node.exe'));

// 4. Copy runtime dependencies from the sidecar's own node_modules instead of
//    running npm install (avoids network access, which can be blocked by
//    antivirus/firewalls, and is faster).
console.log('Copying runtime dependencies (playwright, sharp)...');
const SIDECAR_NM = join(SIDECAR_DIR, 'node_modules');
const OUT_NM = join(OUT_DIR, 'node_modules');
mkdirSync(OUT_NM, { recursive: true });

const depsToClone = ['playwright', 'playwright-core', 'sharp', 'detect-libc', 'semver'];
for (const dep of depsToClone) {
  const src = join(SIDECAR_NM, dep);
  if (existsSync(src)) {
    console.log(`  ${dep}`);
    cpSync(src, join(OUT_NM, dep), { recursive: true });
  } else {
    console.error(`  WARNING: ${dep} not found in sidecar/node_modules — run "npm install" in sidecar/ first`);
  }
}

// Copy scoped packages (@img/sharp-*)
const imgSrc = join(SIDECAR_NM, '@img');
if (existsSync(imgSrc)) {
  const imgOut = join(OUT_NM, '@img');
  mkdirSync(imgOut, { recursive: true });
  for (const entry of readdirSync(imgSrc)) {
    console.log(`  @img/${entry}`);
    cpSync(join(imgSrc, entry), join(imgOut, entry), { recursive: true });
  }
}

// 5. Download Chromium into the output directory so it ships with the installer.
//    No runtime download needed — works offline from first launch.
const BROWSERS_DIR = join(OUT_DIR, 'browsers');
mkdirSync(BROWSERS_DIR, { recursive: true });
const playwrightCli = join(OUT_NM, 'playwright-core', 'cli.js');

const hasChromium = existsSync(BROWSERS_DIR) &&
  readdirSync(BROWSERS_DIR).some(d => d.startsWith('chromium'));

if (hasChromium) {
  console.log('Chromium already downloaded, skipping...');
} else {
  console.log('Downloading Chromium (this may take a minute)...');
  execSync(`"${process.execPath}" "${playwrightCli}" install chromium`, {
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: BROWSERS_DIR },
    stdio: 'inherit',
  });
  console.log('Chromium downloaded.');
}

// 6. Create a launcher script that points PLAYWRIGHT_BROWSERS_PATH at the
//    bundled browsers directory (next to the launcher itself).
const launcherContent = `\
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH = join(__dirname, 'browsers');

await import('./sidecar-bundle.mjs');
`;
writeFileSync(join(OUT_DIR, 'launcher.mjs'), launcherContent);

// 7. The same for the CLI. The `spinneret` command users run is
//    src-tauri/resources/bin/spinneret.cmd, which calls this launcher.
writeFileSync(join(OUT_DIR, 'cli-launcher.mjs'), launcherContent.replace('./sidecar-bundle.mjs', './cli-bundle.mjs'));

console.log(`\n=== Sidecar built to: ${OUT_DIR} ===\n`);

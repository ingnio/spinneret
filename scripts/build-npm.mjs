#!/usr/bin/env node
/**
 * Builds the command-line tool as an npm package, in dist-npm/.
 *
 * The desktop installer carries its own copy of Node and the engine. This is
 * the same engine for machines with no desktop: build servers, Linux, macOS.
 * The package holds one bundled script; Playwright and sharp stay ordinary
 * dependencies because they carry platform-specific binaries that npm picks
 * at install time.
 *
 *   node scripts/build-npm.mjs
 *   npm publish ./dist-npm --access public      (when you are ready to release)
 */

import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SIDECAR = join(ROOT, 'sidecar');
const OUT = join(ROOT, 'dist-npm');
const PACKAGE_NAME = '@ingnio/spinneret';

const sidecarPkg = JSON.parse(readFileSync(join(SIDECAR, 'package.json'), 'utf8'));
const installed = (name) => JSON.parse(readFileSync(join(SIDECAR, 'node_modules', name, 'package.json'), 'utf8')).version;

// The version users see is the one the engine writes into every manifest
const version = /SPINNERET_VERSION = '([^']+)'/.exec(readFileSync(join(SIDECAR, 'src', 'manifest.ts'), 'utf8'))?.[1];
if (!version) throw new Error('Could not read SPINNERET_VERSION from sidecar/src/manifest.ts');
if (version !== sidecarPkg.version) {
  throw new Error(`Version mismatch: manifest.ts says ${version}, sidecar/package.json says ${sidecarPkg.version}`);
}

console.log(`=== Building ${PACKAGE_NAME} ${version} ===\n`);
if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'bin'), { recursive: true });

// esbuild lives in the sidecar's node_modules, not next to this script
const esbuild = createRequire(join(SIDECAR, 'package.json'))('esbuild');
await esbuild.build({
  absWorkingDir: SIDECAR,
  entryPoints: ['src/cli-main.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: join(OUT, 'bin', 'spinneret.mjs'),
  external: ['playwright', 'playwright-core', 'sharp'],
  define: { 'process.env.SPINNERET_SIDECAR_MAIN': '"0"' },
  // The shebang makes the file runnable as `spinneret`; the require shim is
  // for bundled dependencies that were written for require()
  banner: {
    js: ['#!/usr/bin/env node', "import{createRequire}from'module';const require=createRequire(import.meta.url);"].join('\n'),
  },
});

const pkg = {
  name: PACKAGE_NAME,
  version,
  description: 'Crawl a website, capture full-page screenshots of every page, and compare one run with the next.',
  keywords: ['screenshot', 'visual-regression', 'visual-diff', 'crawler', 'playwright', 'ci'],
  license: 'MIT',
  author: 'ingnio',
  homepage: 'https://github.com/ingnio/spinneret#readme',
  repository: { type: 'git', url: 'git+https://github.com/ingnio/spinneret.git' },
  bugs: { url: 'https://github.com/ingnio/spinneret/issues' },
  type: 'module',
  bin: { spinneret: 'bin/spinneret.mjs' },
  files: ['bin', 'README.md', 'LICENSE'],
  engines: { node: '>=20' },
  dependencies: {
    // Pinned exactly: each Playwright release drives one specific browser
    // build, and captures are only repeatable on the same build.
    playwright: installed('playwright'),
    sharp: `^${installed('sharp')}`,
  },
};
writeFileSync(join(OUT, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
cpSync(join(ROOT, 'LICENSE'), join(OUT, 'LICENSE'));
cpSync(join(SIDECAR, 'NPM-README.md'), join(OUT, 'README.md'));

console.log(`\n=== Built to ${OUT} ===`);
console.log('Try it:      node dist-npm/bin/spinneret.mjs --version   (after "npm install" in dist-npm)');
console.log('Pack it:     npm pack ./dist-npm');
console.log('Publish it:  npm publish ./dist-npm --access public\n');

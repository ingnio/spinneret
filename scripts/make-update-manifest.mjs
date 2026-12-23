// Writes latest.json, the file an installed Spinneret reads to learn that a
// newer version has been released and where to fetch it.
//
//   node scripts/make-update-manifest.mjs <bundle dir> <tag> <owner/repo> <out file>
//
// <bundle dir> is src-tauri/target/release/bundle after a signed build: each
// installer has a .sig file beside it, which is what the app checks a download
// against. The installers are expected on the GitHub release for <tag> under
// the names they have here.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The one file in `dir` whose name ends with `ending`. */
function only(dir, ending) {
  const found = readdirSync(dir).filter((name) => name.endsWith(ending));
  if (found.length !== 1) {
    throw new Error(`Expected one file ending in ${ending} in ${dir}, found ${found.length}. Was the build signed?`);
  }
  return found[0];
}

export function buildManifest(bundleDir, tag, repo, now = new Date()) {
  const version = tag.replace(/^v/, '');
  const entry = (kind, ending) => {
    const dir = join(bundleDir, kind);
    const sig = only(dir, `${ending}.sig`);
    const installer = sig.slice(0, -'.sig'.length);
    if (!installer.includes(`_${version}_`)) {
      throw new Error(`${installer} is not version ${version}`);
    }
    return {
      signature: readFileSync(join(dir, sig), 'utf8').trim(),
      url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(installer)}`,
    };
  };
  const nsis = entry('nsis', '-setup.exe');
  const msi = entry('msi', '.msi');
  return {
    version,
    pub_date: now.toISOString(),
    platforms: {
      // An install is updated by the kind of installer that put it there.
      // The plain key is what is used when the kind is not known.
      'windows-x86_64-nsis': nsis,
      'windows-x86_64-msi': msi,
      'windows-x86_64': nsis,
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [bundleDir, tag, repo, out] = process.argv.slice(2);
  if (!bundleDir || !tag || !repo || !out) {
    console.error('Usage: node scripts/make-update-manifest.mjs <bundle dir> <tag> <owner/repo> <out file>');
    process.exit(1);
  }
  const manifest = buildManifest(bundleDir, tag, repo);
  writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Wrote ${out} for ${manifest.version}`);
}

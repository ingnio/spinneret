# Contributing to Spinneret

Thanks for your interest in improving Spinneret. Bug reports, fixes and features are all welcome.

## Getting set up

Follow the steps in the [README](README.md#getting-started), then run the app with `npm run tauri dev`.

## Before opening a pull request

- Branch from `develop` and target `develop` with your pull request.
- Run the sidecar tests: `cd sidecar && npm test`
- Typecheck the frontend: `npx tsc --noEmit`
- Check the Rust backend: `cd src-tauri && cargo check`
- Add or update tests in `sidecar/tests/` when you change crawl, URL, filename or screenshot behaviour.

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/), for example `fix(sidecar): handle redirects to other hosts`.

## Releasing

1. Set the new version in `package.json`, `sidecar/package.json` (`npm version <new> --no-git-tag-version` in each folder also updates its lock file), `sidecar/src/manifest.ts`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then run `cargo check` in `src-tauri` so `Cargo.lock` follows.
2. Tag that commit with `v` and the version, for example `v0.2.0`, and push the tag.

The [Release workflow](.github/workflows/release.yml) then builds the Windows installers and the command-line package, and publishes them as a GitHub release. It stops if the tag does not match the version in `src-tauri/tauri.conf.json`.

Each release also carries two files whose names never change, so one address always fetches the newest:

- `releases/latest/download/Spinneret-setup.exe`, the installer.
- `releases/latest/download/spinneret.tgz`, the command-line package, which `npm install -g` takes as it is.
- `releases/latest/download/latest.json`, which installed copies of the app read when they start, to find a newer version.

To check the build without publishing, run the workflow by hand from the Actions tab. The installers and the package are kept as a build artifact.

### Updates inside the app

The app looks for `latest.json` on the newest release when it starts, and offers to install a newer version. It only installs a download signed with the updater key, whose public half is `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`. This is separate from Windows code signing, which the installers do not have.

The private half is not in the repository. The Release workflow reads it from the repository secret `TAURI_SIGNING_PRIVATE_KEY` (**Settings**, then **Secrets and variables**, then **Actions**), which holds the contents of the private key file. The key has no password. If it is ever replaced by one that has, put the password in a second secret, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

A tagged release stops if the key is missing. A run by hand without it, on a fork for example, builds unsigned installers and no `latest.json`.

Keep the private key somewhere safe outside GitHub as well. If the key is lost, installed copies can no longer be updated: they accept nothing signed by a new key, so everyone would have to install by hand once more. A new pair is made with `npm run tauri signer generate -- --ci -w <file>`.

A local `npm run build:all` needs no key and makes unsigned installers. To make signed ones, set `TAURI_SIGNING_PRIVATE_KEY` (the key or the path of its file) and build with `npm run tauri build -- --config src-tauri/tauri.release.conf.json`, which is what turns the signatures on.

### Publishing to npm

The same tag publishes the command-line package to npm as `@ingnio/spinneret`, without a token: npm trusts the workflow by name. It was set up once on npmjs.com, and would need doing again if the workflow file is renamed: open the package's **Settings**, then **Trusted publishing**, and add GitHub Actions with user `ingnio`, repository `spinneret` and workflow filename `release.yml`. Allow direct `npm publish`, which is not ticked by default. npm drops a trusted publisher that has not published within two days, so do this shortly before a release.

## Reporting bugs

Open an issue with the URL pattern involved (or a minimal public example), your settings, and the contents of `%LOCALAPPDATA%\Spinneret\spinneret-startup.log`. Remove anything private from the log first.

For security problems, see [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).

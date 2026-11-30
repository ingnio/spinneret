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

To check the build without publishing, run the workflow by hand from the Actions tab. The installers and the package are kept as a build artifact.

### Publishing to npm

The same tag publishes the command-line package to npm as `@ingnio/spinneret`, without a token: npm trusts the workflow by name. This needs setting up once, by someone signed in to the npm account that owns the `ingnio` name:

1. Publish one version by hand, so the package exists: `npm publish https://github.com/ingnio/spinneret/releases/latest/download/spinneret.tgz --access public`
2. On npmjs.com, open the package's **Settings**, then **Trusted publishing**, and add GitHub Actions with user `ingnio`, repository `spinneret` and workflow filename `release.yml`. Allow direct `npm publish`, which is not ticked by default. npm drops a trusted publisher that has not published within two days, so do this shortly before a release.

Until step 1 is done, the workflow's npm job reports that the package is not on npm and passes.

## Reporting bugs

Open an issue with the URL pattern involved (or a minimal public example), your settings, and the contents of `%LOCALAPPDATA%\Spinneret\spinneret-startup.log`. Remove anything private from the log first.

For security problems, see [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).

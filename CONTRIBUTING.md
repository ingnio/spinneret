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

## Reporting bugs

Open an issue with the URL pattern involved (or a minimal public example), your settings, and the contents of `%LOCALAPPDATA%\Spinneret\spinneret-startup.log`. Remove anything private from the log first.

For security problems, see [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).

# Security Policy

## Reporting a vulnerability

Please do not open a public issue for security problems. Report them privately through GitHub's
[private vulnerability reporting](https://github.com/ingnio/spinneret/security/advisories/new).

Include what you found, how to reproduce it, and the version or commit you tested.

## Scope

Spinneret drives a bundled Chromium against sites you choose, and can hold login credentials and
session cookies in memory for the duration of a crawl. Reports about credential handling, the
sidecar IPC protocol, file writes outside the chosen output folder, and the installer are
especially welcome.

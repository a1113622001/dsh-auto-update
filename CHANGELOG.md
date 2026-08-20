# Changelog

All notable changes to this project are documented in this file.

## [0.1.0] - 2026-08-20

- Initial release. The harness can now update itself: checks npm for a newer
  `@deepseek-ai/dsh`, stages the tarball in `$DSH_HOME/updates/`, and applies
  it on harness exit or via an "update & restart" action from the web panel.
- Registered as an installable bundle so it activates with `dsh plugin add`.
- Ships a browser panel (check now / update & restart / cancel stage) and an
  English README.

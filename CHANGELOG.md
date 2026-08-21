# Changelog

All notable changes to this project are documented in this file.

## [Unreleased]

### Fixed

- **Windows EBUSY on update apply.** The detached helper ran `npm install -g`
  with its working directory set to the harness install root. On Windows a
  directory that is a process's current working directory cannot be renamed,
  and npm swaps the old `@deepseek-ai/dsh` directory by renaming it — so the
  apply always failed with `EBUSY: resource busy or locked`, and no retry/backoff
  helped because the cwd never changed. The helper now runs npm from a neutral
  temp directory, removing that self-lock.
- **Double-apply concurrency.** A pending manifest rebound by a second harness
  instance could spawn two apply helpers that run `npm install -g` at the same
  time. The helper now takes an exclusive pid-owned lock (`apply.lock`, stale
  locks reclaimed) so only one helper touches the global install at a time.
- **Idempotent apply.** If the target version is already installed, the helper
  records success and clears the pending manifest instead of re-running npm.

## [0.1.0] - 2026-08-20

- Initial release. The harness can now update itself: checks npm for a newer
  `@deepseek-ai/dsh`, stages the tarball in `$DSH_HOME/updates/`, and applies
  it on harness exit or via an "update & restart" action from the web panel.
- Registered as an installable bundle so it activates with `dsh plugin add`.
- Ships a browser panel (check now / update & restart / cancel stage) and an
  English README.

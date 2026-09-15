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
- **Web panel lost its RPC channel on harness 0.1.5 and later.** The panel
  registered `/autoUpdate` through `ctx.connection.rpc.handle()`, which mounts the
  route with `owner.webServer.register(...)` on the Connection service's *own*
  context. From 0.1.5 the harness injects `webServer` into a **child** context, so
  that read throws `cannot get property "webServer" without inject`; the throw was
  swallowed by the surrounding `try/catch`, no channel was ever mounted, and every
  request fell through to the static SPA handler as `HTTP 405`. The panel rendered
  but showed "not connected", with nothing in any log. The plugin now falls back to
  mounting the same prefix route itself — the way the Connection plugin mounts
  `/api` — keeping the identical `{client-request}` → `{server-response}` envelope
  and auth fence (`connection.requestRejection`), so the panel works on both the
  old and the new inject layout. This affects every third-party plugin that
  registers a channel; see deepseek-harness discussion #5926.

## [0.1.0] - 2026-08-20

- Initial release. The harness can now update itself: checks npm for a newer
  `@deepseek-ai/dsh`, stages the tarball in `$DSH_HOME/updates/`, and applies
  it on harness exit or via an "update & restart" action from the web panel.
- Registered as an installable bundle so it activates with `dsh plugin add`.
- Ships a browser panel (check now / update & restart / cancel stage) and an
  English README.

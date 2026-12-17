# dsh-auto-update

[简体中文](README.md) · English

> [!WARNING]
> **Unmaintained since December 14, 2026.** New installs are not recommended. There will be no compatibility updates for newer DeepSeek Harness releases. Removing the catalog entry does not disable an existing install: with the defaults, the plugin may still download updates and replace the global installation after Harness exits.

This plugin was built to update a global npm installation of DeepSeek Harness (`@deepseek-ai/dsh`). It updates **Harness itself**, not other installed plugins.

## Already installed? Check for a staged update

To stop automatic updates, choose **Cancel staged update** in the web panel if it is shown, then disable the plugin in the relevant Harness profile. Changing configuration alone does not clear an update manifest already saved on disk. Confirm no update remains staged before exiting. For containers, update the image instead of replacing the running installation.

## How it works

1. Checks the configured npm registry for `@deepseek-ai/dsh`, tracking `latest` by default.
2. Downloads the exact version's tarball and writes `pending-update.json` to the update directory. Staging does not modify the running installation.
3. After Harness exits, a detached helper waits for the old process to stop, installs through npm, verifies the installed version and records the result. Relaunch is off by default; the web panel also exposes an explicit update-and-restart action.

Source checkouts are outside the supported update path. In detected containers, the plugin can report version information but does not stage or apply updates.

## Configuration defaults

| Setting | Default | Purpose |
| --- | --- | --- |
| `distTag` | `latest` | npm release tag to follow |
| `checkOnStart` | `true` | Check on startup |
| `checkIntervalMinutes` | `240` | Check interval; `0` disables periodic checks |
| `autoStage` | `true` | Download and stage updates automatically |
| `applyOnExit` | `true` | Apply staged updates permitted to install at exit |
| `relaunch` | `false` | Relaunch with the original arguments after applying |

Historical requirement: Node.js 20 or later. This does not imply compatibility with current Harness releases.

## Project references

- [Changelog](CHANGELOG.md) · [Historical installation instructions](https://github.com/a1113622001/dsh-auto-update/blob/551e57a8a40df4c81ecd5b2948d17178bf7cc1f7/README.en.md#installation-historical-reference)
- [Bundle defaults](cordis.patch.yml) · [Update service](lib/index.js) · [Post-exit installer](bin/apply-update.js)
- [MIT license](LICENSE)

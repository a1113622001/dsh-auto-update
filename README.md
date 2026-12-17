# dsh-auto-update

简体中文 · [English](README.en.md)

> [!WARNING]
> **已停止维护（2026-12-14）。** 不建议新安装，不再适配新版 DeepSeek Harness。下架目录条目不会停用已有安装：默认配置仍可能下载更新，并在 Harness 退出后替换全局安装。

一个曾用于更新通过 npm 全局安装的 DeepSeek Harness（`@deepseek-ai/dsh`）的插件。它更新的是 **Harness 本体**，不是其他已安装插件。

## 已安装？先检查是否有待应用的更新

如果不想继续自动更新，请在 Web 面板中先选择「取消暂存」（有待应用更新时才显示），再从对应的 Harness 配置中停用该插件。只修改配置不等于清除已写入磁盘的待更新记录；退出前应确认没有待应用的更新。容器环境应通过更换镜像更新，不由此插件替换运行中的安装。

## 工作原理

1. 从配置的 npm 源查询 `@deepseek-ai/dsh` 的版本，默认跟踪 `latest`。
2. 将目标版本的 tarball 和 `pending-update.json` 写入更新目录。暂存不会修改正在运行的安装。
3. Harness 退出后，独立进程等待旧进程结束，再运行全局 npm 安装、核对版本并记录结果。默认不自动重启；Web 面板另有「更新并重启」操作。

源码运行方式不在自动更新的适用范围内；检测到容器时可显示版本信息，但不会暂存或应用更新。

## 默认配置

| 配置项 | 默认值 | 作用 |
| --- | --- | --- |
| `distTag` | `latest` | 跟踪的 npm 发布标签 |
| `checkOnStart` | `true` | 启动时检查更新 |
| `checkIntervalMinutes` | `240` | 检查间隔，设为 `0` 关闭定时检查 |
| `autoStage` | `true` | 自动下载并暂存新版本 |
| `applyOnExit` | `true` | 退出时应用允许在退出时安装的暂存更新 |
| `relaunch` | `false` | 应用后是否按原启动参数重新启动 |

历史环境要求：Node.js 20+。这不代表兼容现在的 Harness 版本。

## 项目资料

- [更新日志](CHANGELOG.md) · [历史安装说明](https://github.com/a1113622001/dsh-auto-update/blob/551e57a8a40df4c81ecd5b2948d17178bf7cc1f7/README.md)
- [默认配置](cordis.patch.yml) · [更新流程](lib/index.js) · [退出后的安装脚本](bin/apply-update.js)
- [MIT 许可证](LICENSE)

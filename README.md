# Orca 插件目录

DuoWeiTree 自己的 [Orca](https://github.com/stablyai/orca) 插件目录。从这里装的插件，出了新版 Orca 会自己更新。

*A plugin catalog for Orca: plugins installed from it update by themselves.*

| 插件 | id | 源码 |
|---|---|---|
| 共享空间 | `duoweitree.shared-space` | [shared-space-orca-plugin](https://github.com/DuoWeiTree/shared-space-orca-plugin) |
| 钉钉 | `duoweitree.dingtalk` | [dingtalk-orca-plugin](https://github.com/DuoWeiTree/dingtalk-orca-plugin) |

## 使用

```sh
orca plugin catalog add DuoWeiTree/orca-plugin-catalog   # Linux 上命令叫 orca-ide
orca plugin install duoweitree.shared-space
```

第一次会停下来，列出要批准什么，并给出带 `--approve` 的完整命令；看过没问题再照着跑一遍。

## 加一个新版本

插件仓库先推好标签，标签 `vX.Y.Z` 要和 `orca-plugin.json` 里的 `version` 一样。然后在这里跑：

```sh
node scripts/add-release.mjs shared-space v0.2.3 --changelog '修了什么'
node --test
```

看一眼 `git diff`，提交，推到 `main`。`--changelog` 可以不写。

第一次加的插件，把名字换成 `owner/repo`：`node scripts/add-release.mjs DuoWeiTree/some-orca-plugin v0.1.0`。

脚本从公开仓库克隆那个标签，用 `orca plugin release-entry` 生成条目，放到最前面，再跑 `orca plugin validate`；全过了才写回目录。需要 Node 22 以上、Git 和 Orca。它会拒绝：

- 标签和清单版本不一致，或公开仓库里没有这个标签；
- 列出过的版本，标签被移动了；
- 版本不比目录里最新的高；
- 插件换了仓库。

已经列出的条目不要手工改，也不要删。要撤回有问题的版本，就发一个更高的版本。

## 只有 `orca-catalog.json`，没有旧格式

旧格式 `orca-marketplace.json` 只给 1.4.245 以前的 Orca 看。这里的插件最低要求是 1.4.291 和 1.4.323，那些旧 Orca 本来就装不了，所以不放。

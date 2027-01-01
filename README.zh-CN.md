# DuoWeiTree 的 Orca 插件目录

[English](README.md) | 简体中文

DuoWeiTree 自己的 [Orca](https://github.com/stablyai/orca) 插件目录。从这里装的插件，目录里有了新版会自己更新。

| | 插件 | id | 源码 |
|---|---|---|---|
| <img src="assets/duoweitree.shared-space/011160c6a0a8fb2f.webp" width="40" alt=""> | 共享空间 | `duoweitree.shared-space` | [shared-space-orca-plugin](https://github.com/DuoWeiTree/shared-space-orca-plugin) |
| <img src="assets/duoweitree.dingtalk/802b1680d91dab12.webp" width="40" alt=""> | 钉钉（非官方） | `duoweitree.dingtalk` | [dingtalk-orca-plugin](https://github.com/DuoWeiTree/dingtalk-orca-plugin) |
| <img src="assets/duoweitree.mail/7f28a56864d8f9e0.webp" width="40" alt=""> | 邮件 | `duoweitree.mail` | [mail-orca-plugin](https://github.com/DuoWeiTree/mail-orca-plugin) |

## 安装

```sh
orca plugin catalog add DuoWeiTree/orca-plugin-catalog   # Linux 上命令叫 orca-ide
orca plugin install duoweitree.shared-space --catalog https://github.com/DuoWeiTree/orca-plugin-catalog
```

每条命令第一次跑都会停下来，列出要批准什么，并给出带 `--approve` 的完整命令。看过没问题，再照着跑一遍。

原来按 GitHub 地址装的，用同样的安装命令就能换过来，设置和密钥都在。但目录里的版本要比已装的高：版本一样时命令也显示成功，来源却没换，以后不会自动更新。用 `orca plugin list --json` 看，`source.kind` 是 `marketplace` 才算换好了。

## 新版本什么时候装上

- Orca 启动约 1 分钟后检查一次，之后每 6 小时一次。
- 每台电脑从自己第一次看到新版算起，满 12 小时后，下一次检查时装上。想马上装：`orca plugin update --all`。
- 新版多要了权限，就停在旧版，等人批准。

## 要求

共享空间和邮件要 Orca 1.4.291 以上，钉钉要 1.4.323 以上。

这里只有 `orca-catalog.json`。旧格式 `orca-marketplace.json` 是给 1.4.245 以前的 Orca 看的，那些 Orca 本来就装不了这几个插件。

## 加一个新版本

插件仓库先推好标签，标签 `vX.Y.Z` 要和 `orca-plugin.json` 里的 `version` 一样。然后在这里跑：

```sh
node scripts/add-release.mjs shared-space v0.2.3 --changelog '修了什么'
node --test
```

看一眼 `git status` 和 `git diff`，把 `orca-catalog.json` 和 `assets/` 里新增的图一起提交，推到 `main`。`--changelog` 可以不写。

第一次加的插件，把名字换成 `owner/repo`：`node scripts/add-release.mjs DuoWeiTree/some-orca-plugin v0.1.0`。

脚本从公开仓库克隆那个标签，用 `orca plugin release-entry` 生成条目，放到最前面，再跑 `orca plugin validate`；全过了才改目录。需要 Node 22.2 以上、Git 和 Orca。

它会拒绝：

- 标签和清单版本不一致，或公开仓库里没有这个标签；
- 列出过的版本，标签被移动了；
- 版本不比目录里最新的高；
- 插件换了仓库；
- 清单里写的图不在，或不合下面的要求。

已经列出的条目不要手工改，也不要删。要撤回有问题的版本，就发一个更高的版本。

### 图片

插件的 `orca-plugin.json` 里写了 `icon`、`cover` 或 `screenshots` 时，脚本把这些图存到 `assets/<插件 id>/`，用内容的哈希起名，并填好条目里的 `images`。没写图的照样能登记。

| 图 | 格式 | 大小 |
|---|---|---|
| `icon` 图标 | PNG、WebP | 正方形，至少 128×128，最大 256 KB |
| `cover` 封面 | PNG、JPEG、WebP | 至少 800×500（建议 1600×1000），最大 1024 KB |
| `screenshots` 截图，最多 6 张 | PNG、JPEG、WebP | 至少 1280×800，每张最大 1536 KB |

不能是动图，边长不超过 4096 像素，一个插件的图合计不超过 8 MB。封面和每张截图都要写 `alt`。图是原样复制的，打标签前先去掉里面的私人信息。

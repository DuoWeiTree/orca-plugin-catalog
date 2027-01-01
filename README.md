# DuoWeiTree Plugin Catalog for Orca

English | [简体中文](README.zh-CN.md)

DuoWeiTree's own plugin catalog for [Orca](https://github.com/stablyai/orca). Plugins installed from it update by themselves when a new version is listed.

| | Plugin | id | Source |
|---|---|---|---|
| <img src="assets/duoweitree.shared-space/011160c6a0a8fb2f.webp" width="40" alt=""> | Shared Space (共享空间) | `duoweitree.shared-space` | [shared-space-orca-plugin](https://github.com/DuoWeiTree/shared-space-orca-plugin) |
| <img src="assets/duoweitree.dingtalk/802b1680d91dab12.webp" width="40" alt=""> | DingTalk, unofficial (钉钉（非官方）) | `duoweitree.dingtalk` | [dingtalk-orca-plugin](https://github.com/DuoWeiTree/dingtalk-orca-plugin) |
| <img src="assets/duoweitree.mail/7f28a56864d8f9e0.webp" width="40" alt=""> | Mail (邮件) | `duoweitree.mail` | [mail-orca-plugin](https://github.com/DuoWeiTree/mail-orca-plugin) |

## Install

```sh
orca plugin catalog add DuoWeiTree/orca-plugin-catalog   # the command is orca-ide on Linux
orca plugin install duoweitree.shared-space --catalog https://github.com/DuoWeiTree/orca-plugin-catalog
```

The first run of each command stops, lists what you are approving, and prints the full command with `--approve`. Read the list, then run that command.

If you installed a plugin from its GitHub address, run the same install command to switch to the catalog. Your settings and secrets stay. The catalog must list a higher version than the one you have: with the same version the command also reports success, but the source does not change and the plugin will not update by itself. Check with `orca plugin list --json`; the switch worked if `source.kind` is `marketplace`.

## When updates arrive

- Orca checks about one minute after it starts, then every 6 hours.
- Each computer installs a new version at the first check that comes 12 hours or more after it first saw that version. To install right away, run `orca plugin update --all`.
- If a new version asks for more permissions, Orca keeps the old one until someone approves the new one.

## Requirements

Shared Space and Mail need Orca 1.4.291 or later. DingTalk needs 1.4.323 or later.

This catalog has only `orca-catalog.json`. The older `orca-marketplace.json` format is for Orca before 1.4.245, which cannot run these plugins anyway.

## Add a new version

Push the tag to the plugin repository first. The tag `vX.Y.Z` must match `version` in `orca-plugin.json`. Then run this here:

```sh
node scripts/add-release.mjs shared-space v0.2.3 --changelog 'What changed'
node --test
```

Look over `git status` and `git diff`, commit `orca-catalog.json` together with any new files in `assets/`, and push to `main`. `--changelog` is optional.

For a plugin that is not listed yet, use `owner/repo` as the name: `node scripts/add-release.mjs DuoWeiTree/some-orca-plugin v0.1.0`.

The script clones the tag from the public repository, generates the entry with `orca plugin release-entry`, puts it first, and runs `orca plugin validate`. It changes the catalog only if everything passes. It needs Node 22.2 or later, Git and Orca. Its messages are in Chinese.

It refuses when:

- the tag and the manifest version differ, or the public repository has no such tag;
- the tag of a listed version has moved;
- the version is not higher than the newest one listed;
- the plugin has moved to another repository;
- an image named in the manifest is missing or breaks the limits below.

Do not edit or delete listed entries by hand. To withdraw a bad version, release a higher one.

### Images

If the plugin's `orca-plugin.json` has `icon`, `cover` or `screenshots`, the script copies those files to `assets/<plugin id>/`, names them by content hash, and fills in `images` in the entry. A plugin without images can still be listed.

| Image | Formats | Size |
|---|---|---|
| `icon` | PNG, WebP | square, at least 128×128, at most 256 KB |
| `cover` | PNG, JPEG, WebP | at least 800×500 (1600×1000 recommended), at most 1024 KB |
| `screenshots`, up to 6 | PNG, JPEG, WebP | at least 1280×800, at most 1536 KB each |

Images must not be animated, no side may exceed 4096 pixels, and one plugin's images may total at most 8 MB. `cover` and each screenshot need `alt` text. The files are copied as they are, so remove private metadata before you tag.

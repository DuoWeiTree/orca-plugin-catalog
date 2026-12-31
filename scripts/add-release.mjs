#!/usr/bin/env node
// 往 orca-catalog.json 里加一个新版本。用法见 README。
// 条目由 `orca plugin release-entry` 从标签的干净克隆里生成，清单写的图一起存进 assets/；校验过了才写回，中途失败时目录原样不动。
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs, promisify } from 'node:util'

const run = promisify(execFile)
const GIT_TIMEOUT = 120_000
const ORCA_TIMEOUT = 60_000
// Linux 上的 orca 可能是 GNOME 的读屏软件，所以用 orca-ide
const ORCA = process.env.ORCA_BIN || (process.platform === 'linux' ? 'orca-ide' : 'orca')
const SCHEMA = 'https://raw.githubusercontent.com/stablyai/orca/main/docs/schemas/plugins/orca-catalog.v2.schema.json'
const USAGE = '用法：node scripts/add-release.mjs <插件 id 或 owner/repo> <标签 vX.Y.Z> [--changelog 说明] [--catalog 目录文件]'

class Refused extends Error {
  constructor(code, message, options) { super(message, options); this.code = code }
}

const began = Date.now()
let repo = '（还没确定）'
/** 每一步都记名字和耗时；失败时把原因代码带出来。 */
async function step(name, job) {
  const start = Date.now()
  try {
    const value = await job()
    console.log(`[好] ${name}｜${repo}｜${Date.now() - start} 毫秒`)
    return value
  } catch (e) {
    e.step ??= name
    e.ms ??= Date.now() - start
    throw e
  }
}

/** 跑外部程序。原因代码要分得清：没装、超时、连不上、程序自己说不行。 */
async function call(command, args, { timeout, prefix, env }) {
  try {
    return (await run(command, args, { timeout, maxBuffer: 1 << 26, env: { ...process.env, ...env } })).stdout
  } catch (e) {
    const said = `${e.stderr ?? ''}\n${e.stdout ?? ''}`.trim()
    const code = e.killed ? 'TIMEOUT'
      : typeof e.code === 'string' ? e.code // ENOENT：没有这个程序
        : /could not resolve host/i.test(said) ? 'DNS'
          : /failed to connect|couldn't connect|connection (refused|reset|timed out)/i.test(said) ? 'CONNECT'
            : `${prefix}_EXIT_${e.code ?? e.signal}`
    throw new Refused(code, `${command} ${args[0] === '-c' ? args.find((a, i) => i % 2 === 0 && a !== '-c') : args.slice(0, 2).join(' ')}：${said.slice(0, 1500) || e.message}`, { cause: e })
  }
}
// 不带登录信息去取：取得到才说明员工电脑也取得到
const git = (...args) => call('git', ['-c', 'credential.helper=', ...args], { timeout: GIT_TIMEOUT, prefix: 'GIT', env: { GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } })
const orca = (...args) => call(ORCA, ['plugin', ...args], { timeout: ORCA_TIMEOUT, prefix: 'ORCA' })

/** 生成条目。图片的规则由 Orca 检查；它拒绝时，写清是哪张、为什么。 */
async function releaseEntry(dir) {
  try {
    return JSON.parse(await orca('release-entry', dir, '--json')).result.entry
  } catch (e) {
    let errors = []
    try { errors = [...new Set(JSON.parse(e.cause.stdout).error.data.errors)] } catch { throw e } // 不是「清单不合格」，原样报
    if (!errors.some((x) => /^(icon|cover|screenshots?)\b/.test(x))) throw e
    throw new Refused('BAD_IMAGE', `图片不合规：\n${errors.map((x) => `- ${x.replace(/ENOENT: .*/, '标签里没有这个文件')}`).join('\n')}`, { cause: e })
  }
}

const listImages = (images = {}) => [images.icon, images.cover, ...(images.screenshots ?? [])].filter(Boolean)
const extension = (bytes) => (bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpg' : 'webp') // Orca 已经确认只会是这三种
/** 把条目里的图从插件克隆存到 root/assets/<id>/，文件名是内容哈希的前 16 位；条目里的路径改成目录仓库里的。 */
function storeImages(release, manifest, id, from, root) {
  const images = listImages(release.images)
  const declared = listImages(manifest).length
  if (images.length !== declared) throw new Refused('IMAGE_DROPPED', `清单写了 ${declared} 张图，Orca 生成的条目里只有 ${images.length} 张：${images.map((i) => i.path).join('、') || '一张都没有'}`)
  for (const image of images) {
    const bytes = fs.readFileSync(path.join(from, image.path))
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    if (sha256 !== image.sha256) throw new Refused('IMAGE_MISMATCH', `${image.path} 的内容和条目对不上：条目是 ${image.sha256}，文件是 ${sha256}`)
    image.path = `assets/${id}/${sha256.slice(0, 16)}.${extension(bytes)}`
    fs.mkdirSync(path.dirname(path.join(root, image.path)), { recursive: true })
    fs.writeFileSync(path.join(root, image.path), bytes)
  }
  return images.map((i) => i.path)
}

const numbers = (version) => version.split('.').map(Number)
const newer = (a, b) => { const [x, y] = [numbers(a), numbers(b)]; const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i] }

/** 这个插件在目录里的条目、仓库地址。没列过的要给 owner/repo。 */
function locate(catalog, name) {
  const listed = catalog.plugins.filter((p) => p.id === name || p.id.split('.')[1] === name)
  if (listed.length > 1) throw new Refused('AMBIGUOUS', `目录里有 ${listed.length} 个「${name}」，请写全：${listed.map((p) => p.id).join('、')}`)
  if (listed[0]) return listed[0].source.url
  const m = /^(?:https:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/.exec(name)
  if (!m) throw new Refused('UNKNOWN_PLUGIN', `目录里没有「${name}」。第一次加的插件请写 owner/repo`)
  return `https://github.com/${m[1]}/${m[2]}.git`
}

/** 标签 → 提交。带说明的标签取它指向的提交（^{} 那一行）。 */
function readTags(text) {
  const tags = new Map()
  for (const line of text.split('\n').filter(Boolean)) {
    const [commit, ref] = line.split('\t')
    const name = ref.replace('refs/tags/', '')
    if (name.endsWith('^{}')) tags.set(name.slice(0, -3), commit)
    else if (!tags.has(name)) tags.set(name, commit)
  }
  return tags
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { changelog: { type: 'string' }, catalog: { type: 'string' } } })
  if (positionals.length !== 2) throw new Refused('USAGE', USAGE)
  const [name, tag] = positionals
  const file = path.resolve(values.catalog ?? path.join(import.meta.dirname, '../orca-catalog.json'))
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1]
  if (!version) throw new Refused('BAD_TAG', `标签要写成 vX.Y.Z，收到的是「${tag}」`)

  const before = await step('读目录', () => fs.readFileSync(file, 'utf8'))
  const catalog = await step('看懂目录', () => JSON.parse(before))
  const url = await step('找到插件', () => locate(catalog, name))
  repo = url
  const owner = new URL(url).pathname.split('/')[1].toLowerCase()

  const tags = await step('读公开仓库的标签', async () => readTags(await git('ls-remote', '--tags', '--', url)))
  await step('核对已经列出的版本', () => {
    for (const p of catalog.plugins.filter((x) => x.source.url === url)) {
      for (const r of p.releases) {
        const now = tags.get(`v${r.version}`)
        if (now && now !== r.commit) throw new Refused('TAG_MOVED', `标签 v${r.version} 被移动了：目录里是 ${r.commit}，仓库现在是 ${now}。已经列出的版本不能改，请发一个新版本`)
      }
    }
    if (!tags.has(tag)) throw new Refused('TAG_NOT_FOUND', `公开仓库里没有标签 ${tag}`)
  })

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-catalog-'))
  try {
    const dir = path.join(tmp, 'plugin')
    await step('克隆标签', async () => {
      await git('clone', '--quiet', '--depth', '1', '--branch', tag, '--', url, dir)
      const head = (await git('-C', dir, 'rev-parse', 'HEAD')).trim()
      if (head !== tags.get(tag)) throw new Refused('TAG_MOVED', `标签 ${tag} 在操作途中变了：先是 ${tags.get(tag)}，克隆到的是 ${head}`)
    })
    const manifest = await step('核对清单版本', () => {
      const m = JSON.parse(fs.readFileSync(path.join(dir, 'orca-plugin.json'), 'utf8'))
      if (m.version !== version) throw new Refused('VERSION_MISMATCH', `标签是 ${tag}，清单里写的是 ${m.version}`)
      return m
    })
    const release = await step('生成条目', async () => {
      const entry = await releaseEntry(dir)
      if (entry.version !== version || entry.commit !== tags.get(tag)) throw new Refused('ENTRY_MISMATCH', `条目是 ${entry.version} ${entry.commit}，标签是 ${version} ${tags.get(tag)}`)
      return values.changelog ? { ...entry, changelog: values.changelog } : entry
    })

    const id = `${owner}.${manifest.id}`
    const plugin = catalog.plugins.find((p) => p.id === id)
    const last = plugin?.releases[0]
    const added = await step('放进目录', () => {
      if (plugin && plugin.source.url !== url) throw new Refused('SOURCE_CHANGED', `${id} 在目录里的仓库是 ${plugin.source.url}。换仓库要员工重新批准，请手工处理`)
      const same = plugin?.releases.find((r) => r.version === version)
      if (same) {
        if (same.commit !== release.commit || same.contentHash !== release.contentHash) throw new Refused('RELEASE_CHANGED', `${id} ${version} 已经列出，内容和这次的不一样。已经列出的版本不能改，请发一个新版本`)
        return false
      }
      if (last && !newer(version, last.version)) throw new Refused('NOT_NEWER', `${id} 最新是 ${last.version}，${version} 不比它新。Orca 只装排在最前面的，放上去会让新装的人装到旧版`)
      if (plugin) {
        plugin.releases.unshift(release)
        if (manifest.description) plugin.description = manifest.description // 列表页显示的是这一项；走到这里的一定是最高版本
      } else catalog.plugins.push({ id, source: { kind: 'git', url, ref: 'main' }, ...(manifest.description && { description: manifest.description }), releases: [release] })
      return true
    })
    if (!added) return console.log(`${id} ${version} 已经在目录里，内容一致，没有改动｜共 ${Date.now() - began} 毫秒`)

    const root = path.dirname(file)
    const staged = path.join(tmp, 'catalog') // 在这里拼好、校验过，再搬回去
    fs.mkdirSync(staged)
    if (fs.existsSync(path.join(root, 'assets'))) fs.cpSync(path.join(root, 'assets'), path.join(staged, 'assets'), { recursive: true })
    const images = await step('取图', () => storeImages(release, manifest, id, dir, staged))
    const next = path.join(staged, 'orca-catalog.json') // 校验认这个文件名
    fs.writeFileSync(next, `${JSON.stringify({ $schema: SCHEMA, ...catalog }, null, 2)}\n`)
    await step('orca plugin validate', () => orca('validate', next))
    await step('写回目录', () => {
      if (fs.readFileSync(file, 'utf8') !== before) throw new Refused('CATALOG_CHANGED', '目录在操作途中被改过，没有写回，请再跑一次')
      const fresh = [...new Set(images)].filter((i) => !fs.existsSync(path.join(root, i)))
      try {
        for (const i of fresh) {
          fs.mkdirSync(path.dirname(path.join(root, i)), { recursive: true })
          fs.copyFileSync(path.join(staged, i), path.join(root, i))
        }
        fs.copyFileSync(next, `${file}.new`)
        fs.renameSync(`${file}.new`, file)
      } catch (e) {
        for (const f of [...fresh.map((i) => path.join(root, i)), `${file}.new`]) fs.rmSync(f, { force: true })
        throw e
      }
    })
    console.log(`加好了：${id} ${last ? `${last.version} → ` : ''}${version}（${release.commit}），${images.length ? `${images.length} 张图` : '清单没写图'}｜共 ${Date.now() - began} 毫秒`)
    const more = last ? (release.capabilities ?? []).filter((c) => !(last.capabilities ?? []).includes(c)) : []
    if (more.length || (last && release.execution !== last.execution)) console.log(`注意：这一版要更多权限（${[...more, ...(release.execution !== last.execution ? [`${last.execution} → ${release.execution}`] : [])].join('、')}），不会自动装，要每个人自己批准`)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

main().catch((e) => {
  const cause = e.cause?.code !== undefined && e.cause.code !== e.code ? `（底层 ${e.cause.code}）` : ''
  console.error(`[失败] 步骤：${e.step ?? '看参数'}｜仓库：${repo}｜原因代码：${e.code ?? e.name}${cause}｜耗时：${e.ms ?? Date.now() - began} 毫秒\n${e.message}`)
  process.exitCode = 1
})

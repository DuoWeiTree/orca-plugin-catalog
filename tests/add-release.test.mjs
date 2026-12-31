// 用本机的假仓库顶替 GitHub（Git 自带的地址改写），条目和校验用真的 Orca 命令。跑法：node --test
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'

const SCRIPT = path.join(import.meta.dirname, '../scripts/add-release.mjs')
const ORCA = process.env.ORCA_BIN || (process.platform === 'linux' ? 'orca-ide' : 'orca')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-catalog-test-'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const NAME = 'Some-Owner/hello-orca-plugin'
const URL = `https://github.com/${NAME}.git`

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
/** 一张真的单色 PNG；pad 往里塞多少字节，用来做超大的图。 */
function png(width, height, shade = 0, pad = 0) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8
  const rows = Buffer.alloc((width + 1) * height, shade); for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), ...(pad ? [chunk('teXt', Buffer.alloc(pad))] : []), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

/** 一个假仓库、一份空目录。每个测试各用各的，可以同时跑。 */
function setup() {
  const home = fs.mkdtempSync(path.join(root, 't-'))
  const dir = path.join(home, `${NAME}.git`)
  const catalog = path.join(home, 'orca-catalog.json')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(catalog, JSON.stringify({ catalogVersion: 2, name: 'Test', owner: 'some-owner', plugins: [] }))
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.file://${home}/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/' }
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: dir, env, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  const commit = (version, extra = {}, note = version) => {
    fs.writeFileSync(path.join(dir, 'orca-plugin.json'), JSON.stringify({ manifestVersion: 2, id: 'hello', name: 'Hello', version, description: 'A test.', engines: { orca: '>=1.4.291' }, execution: 'trusted-worker', pluginApi: 1, main: 'worker.ts', contributes: {}, capabilities: [], ...extra }))
    fs.writeFileSync(path.join(dir, 'worker.ts'), `export default function activate() {} // ${note}\n`)
    git('add', '-A'); git('commit', '-qm', note)
    return git('rev-parse', 'HEAD')
  }
  const image = (name, bytes) => { fs.mkdirSync(path.join(dir, 'images'), { recursive: true }); fs.writeFileSync(path.join(dir, 'images', name), bytes); return `images/${name}` }
  const assets = () => fs.readdirSync(home, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => /^assets\/.+\.(png|jpg|webp)$/.test(f)).sort()
  const add = (...a) => new Promise((ok) => execFile(process.execPath, [SCRIPT, ...a, '--catalog', catalog], { env: { ...env, ...add.env } }, (e, out, err) => ok({ code: e?.code ?? 0, out, err })))
  const text = () => fs.readFileSync(catalog, 'utf8')
  /** 要被拒绝，写清仓库、步骤、原因代码、耗时，目录一个字没动。 */
  const refused = async (code, step, ...a) => {
    const was = text(), had = assets(), r = await add(...a)
    assert.equal(r.code, 1, r.out)
    assert.deepEqual(assets(), had)
    assert.match(r.err, new RegExp(`步骤：${step}｜仓库：.+｜原因代码：${code}(（底层 .+）)?｜耗时：\\d+ 毫秒`))
    assert.equal(text(), was)
    return r.err
  }
  return { home, image, assets, git, commit, add, text, refused, read: () => JSON.parse(text()) }
}

test('第一次加、再加新版：新的在最前，旧条目一字不变；同一版再加一次没有改动', { concurrency: true }, async () => {
  const s = setup()
  const one = s.commit('0.1.0'); s.git('tag', 'v0.1.0')
  const first = await s.add(NAME, 'v0.1.0')
  assert.equal(first.code, 0, first.err)
  const [p] = s.read().plugins
  assert.equal(p.id, 'some-owner.hello'); assert.equal(p.source.url, URL); assert.equal(p.releases[0].commit, one)
  const two = s.commit('0.10.0'); s.git('tag', '-a', 'v0.10.0', '-m', '带说明的标签')
  const next = await s.add('hello', 'v0.10.0', '--changelog', '改好了')
  assert.equal(next.code, 0, next.err)
  const { releases } = s.read().plugins[0]
  assert.deepEqual(releases.map((r) => r.commit), [two, one]); assert.deepEqual(releases[1], p.releases[0]); assert.equal(releases[0].changelog, '改好了')
  const was = s.text(), again = await s.add('some-owner.hello', 'v0.10.0')
  assert.equal(again.code, 0, again.err); assert.match(again.out, /没有改动/); assert.equal(s.text(), was)
  await s.refused('NOT_NEWER', '放进目录', 'hello', (s.commit('0.9.0'), s.git('tag', 'v0.9.0'), 'v0.9.0'))
})
test('登记更高的版本：插件的简介跟着更新；补登旧版被拒绝，简介不变', async () => {
  const s = setup()
  s.commit('0.1.0', { description: '第一版的简介' }); s.git('tag', 'v0.1.0'); assert.equal((await s.add(NAME, 'v0.1.0')).code, 0)
  s.commit('0.3.0', { description: '新的简介' }); s.git('tag', 'v0.3.0')
  const r = await s.add('hello', 'v0.3.0')
  assert.equal(r.code, 0, r.err); assert.equal(s.read().plugins[0].description, '新的简介')
  s.commit('0.2.0', { description: '旧版的简介' }); s.git('tag', 'v0.2.0')
  await s.refused('NOT_NEWER', '放进目录', 'hello', 'v0.2.0')
  assert.equal(s.read().plugins[0].description, '新的简介')
})
test('列出过的标签被移动：加它、加别的版本都报错', async () => {
  const s = setup()
  s.commit('0.1.0'); s.git('tag', 'v0.1.0'); assert.equal((await s.add(NAME, 'v0.1.0')).code, 0)
  s.commit('0.1.0', {}, '偷偷改了'); s.git('tag', '-f', 'v0.1.0')
  s.commit('0.2.0'); s.git('tag', 'v0.2.0')
  await s.refused('TAG_MOVED', '核对已经列出的版本', 'hello', 'v0.1.0')
  await s.refused('TAG_MOVED', '核对已经列出的版本', 'hello', 'v0.2.0')
})
test('标签和清单版本不一致、没有这个标签、标签写法不对', async () => {
  const s = setup()
  s.commit('0.1.0'); s.git('tag', 'v0.2.0')
  assert.match(await s.refused('VERSION_MISMATCH', '核对清单版本', NAME, 'v0.2.0'), /清单里写的是 0\.1\.0/)
  await s.refused('TAG_NOT_FOUND', '核对已经列出的版本', NAME, 'v9.9.9')
  await s.refused('BAD_TAG', '看参数', NAME, 'main')
})
test('仓库取不到、插件没列过、清单不合格、没有 Orca', async () => {
  const s = setup()
  assert.match(await s.refused('GIT_EXIT_128', '读公开仓库的标签', 'some-owner/nothing', 'v0.1.0'), /some-owner\/nothing/)
  await s.refused('UNKNOWN_PLUGIN', '找到插件', 'hello', 'v0.1.0')
  s.commit('0.1.0', { execution: '乱写' }); s.git('tag', 'v0.1.0')
  await s.refused('ORCA_EXIT_2', '生成条目', NAME, 'v0.1.0')
  s.add.env = { ORCA_BIN: 'no-such-orca' }
  await s.refused('ENOENT', '生成条目', NAME, 'v0.1.0')
})
test('同一个 id 换了仓库：不替它做主', async () => {
  const s = setup()
  s.commit('0.1.0'); s.git('tag', 'v0.1.0'); assert.equal((await s.add(NAME, 'v0.1.0')).code, 0)
  s.commit('0.2.0'); s.git('tag', 'v0.2.0')
  fs.cpSync(s.git('rev-parse', '--show-toplevel'), path.join(s.git('rev-parse', '--show-toplevel'), '../other.git'), { recursive: true })
  await s.refused('SOURCE_CHANGED', '放进目录', 'Some-Owner/other', 'v0.2.0')
})
test('多要权限的新版会提醒', async () => {
  const s = setup()
  s.commit('0.1.0'); s.git('tag', 'v0.1.0'); assert.equal((await s.add(NAME, 'v0.1.0')).code, 0)
  s.commit('0.2.0', { capabilities: [{ kind: 'secrets:own' }] }); s.git('tag', 'v0.2.0')
  const r = await s.add('hello', 'v0.2.0')
  assert.equal(r.code, 0, r.err); assert.match(r.out, /更多权限（secrets:own）/)
})
test('有图：存到 assets/<插件 id>/，用哈希起名，条目写全，校验能过；下一版没换的图不重复存', async () => {
  const s = setup()
  const files = [png(256, 256, 1), png(1600, 1000, 2), png(1280, 800, 3), png(1280, 800, 4)]
  const [icon, cover, one, two] = files.map((b, i) => s.image(`${i}.png`, b))
  const extra = { icon, cover: { path: cover, alt: '封面' }, screenshots: [{ path: one, alt: '图一', caption: '说明', theme: 'light' }, { path: two, alt: '图二' }] }
  s.commit('0.1.0', extra); s.git('tag', 'v0.1.0')
  const r = await s.add(NAME, 'v0.1.0')
  assert.equal(r.code, 0, r.err); assert.match(r.out, /4 张图/)
  const at = files.map((b) => `assets/some-owner.hello/${sha(b).slice(0, 16)}.png`)
  const want = (i, alt, width, height) => ({ path: at[i], alt, sha256: sha(files[i]), width, height })
  const { images } = s.read().plugins[0].releases[0]
  assert.deepEqual(images, { icon: want(0, 'Hello', 256, 256), cover: want(1, '封面', 1600, 1000), screenshots: [want(2, '图一', 1280, 800), want(3, '图二', 1280, 800)] })
  assert.deepEqual(s.assets(), [...at].sort())
  at.forEach((f, i) => assert.equal(sha(fs.readFileSync(path.join(s.home, f))), sha(files[i])))
  execFileSync(ORCA, ['plugin', 'validate', path.join(s.home, 'orca-catalog.json')])

  const fresh = png(1600, 1000, 9); s.image('1.png', fresh)
  s.commit('0.2.0', extra); s.git('tag', 'v0.2.0')
  const next = await s.add('hello', 'v0.2.0')
  assert.equal(next.code, 0, next.err)
  assert.deepEqual(s.assets(), [...at, `assets/some-owner.hello/${sha(fresh).slice(0, 16)}.png`].sort())
  assert.deepEqual(s.read().plugins[0].releases[1].images, images)
})
test('没写图：照旧能登记，没有 images，也不建 assets', async () => {
  const s = setup()
  s.commit('0.1.0'); s.git('tag', 'v0.1.0')
  const r = await s.add(NAME, 'v0.1.0')
  assert.equal(r.code, 0, r.err); assert.match(r.out, /清单没写图/)
  assert.equal('images' in s.read().plugins[0].releases[0], false); assert.equal(fs.existsSync(path.join(s.home, 'assets')), false)
})
for (const [what, make, why] of [
  ['图标太小', (s) => ({ icon: s.image('a.png', png(64, 64)) }), /icon images\/a\.png: .*128×128/],
  ['图标不是方的', (s) => ({ icon: s.image('a.png', png(256, 128)) }), /icon images\/a\.png: .*square/],
  ['封面太小', (s) => ({ cover: { path: s.image('a.png', png(799, 500)), alt: 'x' } }), /cover images\/a\.png: .*800×500/],
  ['第二张截图太小', (s) => ({ screenshots: [{ path: s.image('ok.png', png(1280, 800)), alt: 'x' }, { path: s.image('a.png', png(1280, 799)), alt: 'x' }] }), /screenshot images\/a\.png: .*1280×800/],
  ['边长超过 4096', (s) => ({ cover: { path: s.image('a.png', png(4097, 500)), alt: 'x' } }), /cover images\/a\.png: .*4096/],
  ['图标超过 256 KB', (s) => ({ icon: s.image('a.png', png(256, 256, 0, 256 * 1024)) }), /icon images\/a\.png: .*262144/],
  ['封面超过 1024 KB', (s) => ({ cover: { path: s.image('a.png', png(1600, 1000, 0, 1024 * 1024)), alt: 'x' } }), /cover images\/a\.png: .*1048576/],
  ['截图超过 1536 KB', (s) => ({ screenshots: [{ path: s.image('a.png', png(1280, 800, 0, 1536 * 1024)), alt: 'x' }] }), /screenshot images\/a\.png: .*1572864/],
  ['不是图片', (s) => ({ cover: { path: s.image('a.png', '<svg/>'), alt: 'x' } }), /cover images\/a\.png: .*PNG, JPEG or WebP/],
  ['截图超过 6 张', (s) => { const p = s.image('a.png', png(1280, 800)); return { screenshots: Array(7).fill({ path: p, alt: 'x' }) } }, /screenshots/],
  ['清单写了图但文件不在', () => ({ cover: { path: 'images/no.png', alt: 'x' } }), /cover images\/no\.png: 标签里没有这个文件/],
  ['没写替代文字', (s) => ({ cover: { path: s.image('a.png', png(800, 500)) } }), /cover\.alt/]
]) {
  test(`图不合规就拒绝：${what}`, async () => {
    const s = setup()
    s.commit('0.1.0', make(s)); s.git('tag', 'v0.1.0')
    assert.match(await s.refused('BAD_IMAGE', '生成条目', NAME, 'v0.1.0'), why)
  })
}
test('仓库里的这份目录：过得了校验，条目都写全，没有不该公开的东西', () => {
  const file = path.join(import.meta.dirname, '../orca-catalog.json')
  execFileSync(ORCA, ['plugin', 'validate', file])
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'))
  for (const p of catalog.plugins) {
    assert.equal(p.id.split('.')[0], new globalThis.URL(p.source.url).pathname.split('/')[1].toLowerCase())
    for (const r of p.releases) { assert.match(r.commit, /^[0-9a-f]{40}$/); assert.match(r.contentHash, /^[0-9a-f]{64}$/) }
  }
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: path.dirname(file), encoding: 'utf8' }).split('\n').filter((f) => f && f !== 'tests/add-release.test.mjs')
  const used = catalog.plugins.flatMap((p) => p.releases.flatMap(({ images: i }) => [i?.icon, i?.cover, ...(i?.screenshots ?? [])])).filter(Boolean).map((i) => i.path)
  assert.deepEqual(files.filter((f) => f.startsWith('assets/')).sort(), [...new Set(used)].sort(), 'assets/ 里的图要和条目写的一一对应')
  for (const f of files.filter((x) => !x.startsWith('assets/'))) assert.doesNotMatch(fs.readFileSync(path.join(path.dirname(file), f), 'utf8'), /\/home\/|\/Users\/|[A-Z]:\\|\b(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+|[\w.]+@[\w-]+\.\w+/, f)
})

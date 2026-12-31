// 用本机的假仓库顶替 GitHub（Git 自带的地址改写），条目和校验用真的 Orca 命令。跑法：node --test
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const SCRIPT = path.join(import.meta.dirname, '../scripts/add-release.mjs')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-catalog-test-'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const NAME = 'Some-Owner/hello-orca-plugin'
const URL = `https://github.com/${NAME}.git`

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
  const add = (...a) => new Promise((ok) => execFile(process.execPath, [SCRIPT, ...a, '--catalog', catalog], { env: { ...env, ...add.env } }, (e, out, err) => ok({ code: e?.code ?? 0, out, err })))
  const text = () => fs.readFileSync(catalog, 'utf8')
  /** 要被拒绝，写清仓库、步骤、原因代码、耗时，目录一个字没动。 */
  const refused = async (code, step, ...a) => {
    const was = text(), r = await add(...a)
    assert.equal(r.code, 1, r.out)
    assert.match(r.err, new RegExp(`步骤：${step}｜仓库：.+｜原因代码：${code}(（底层 .+）)?｜耗时：\\d+ 毫秒`))
    assert.equal(text(), was)
    return r.err
  }
  return { git, commit, add, text, refused, read: () => JSON.parse(text()) }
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
test('仓库里的这份目录：过得了校验，条目都写全，没有不该公开的东西', () => {
  const file = path.join(import.meta.dirname, '../orca-catalog.json')
  execFileSync(process.env.ORCA_BIN || (process.platform === 'linux' ? 'orca-ide' : 'orca'), ['plugin', 'validate', file])
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'))
  for (const p of catalog.plugins) {
    assert.equal(p.id.split('.')[0], new globalThis.URL(p.source.url).pathname.split('/')[1].toLowerCase())
    for (const r of p.releases) { assert.match(r.commit, /^[0-9a-f]{40}$/); assert.match(r.contentHash, /^[0-9a-f]{64}$/) }
  }
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: path.dirname(file), encoding: 'utf8' }).split('\n').filter((f) => f && f !== 'tests/add-release.test.mjs')
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(path.dirname(file), f), 'utf8'), /\/home\/|\/Users\/|[A-Z]:\\|\b(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+|[\w.]+@[\w-]+\.\w+/, f)
})

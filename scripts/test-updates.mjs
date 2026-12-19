/**
 * 更新检查回归：清单校验、签名、版本比较、跳过/稍后、通道与系统门槛。
 *
 * 全程用本地 HTTP 服务 + 临时数据目录，不访问真实下载站，也不写用户目录。
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  compareVersions,
  createUpdateService,
  normalizeFeed,
  parseManifest,
  verifyManifestSignature,
} from '../server/local/updates.mjs'
import { UPDATE_PUBLIC_KEY } from '../server/local/updateConfig.mjs'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))

let checks = 0
function check(name, fn) {
  fn()
  checks += 1
  console.log(`✓ ${name}`)
}

async function checkAsync(name, fn) {
  await fn()
  checks += 1
  console.log(`✓ ${name}`)
}

// ---------- 版本比较 ----------
check('版本比较：数字段按数值比，预发布小于正式版', () => {
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1)
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0)
  assert.equal(compareVersions('1.0.1', '1.0.0'), 1)
  assert.equal(compareVersions('1.4.0-beta.2', '1.4.0'), -1)
  assert.equal(compareVersions('1.4.0', '1.4.0-beta.2'), 1)
  assert.equal(compareVersions('2', '2.0.0'), 0)
})

check('更新地址只接受 http(s)，并去掉尾部斜杠', () => {
  assert.equal(normalizeFeed('https://a.example.com/stepframe///'), 'https://a.example.com/stepframe')
  assert.throws(() => normalizeFeed('file:///tmp/updates'), /http/)
  assert.throws(() => normalizeFeed('not a url'), /合法/)
  assert.equal(normalizeFeed(''), '')
})

// ---------- 清单 ----------
const baseManifest = {
  version: '1.4.0',
  channel: 'stable',
  publishedAt: '2026-12-20T10:00:00Z',
  minSystemVersion: '13.0',
  notes: ['新增 A', '修复 B'],
  pageUrl: 'https://example.com/download',
  downloads: {
    arm64: { url: 'https://example.com/Stepframe-1.4.0-arm64.dmg', size: 10, sha256: 'aa' },
    x64: { url: 'https://example.com/Stepframe-1.4.0-x64.dmg', size: 11, sha256: 'bb' },
    'win32-x64': { url: 'https://example.com/Stepframe-1.4.0-x64.exe', size: 12, sha256: 'cc' },
  },
}

check('清单：合法清单被归一化，notes 支持字符串', () => {
  const manifest = parseManifest(JSON.stringify({ ...baseManifest, notes: '一行\n两行' }))
  assert.equal(manifest.version, '1.4.0')
  assert.deepEqual(manifest.notes, ['一行', '两行'])
  assert.equal(manifest.downloads.arm64.size, 10)
  assert.equal(manifest.downloads['win32-x64'].size, 12)
  assert.equal(manifest.minSystemVersion, '13.0')
})

check('清单：版本号、链接与下载项都会被校验', () => {
  assert.throws(() => parseManifest(JSON.stringify({ ...baseManifest, version: 'v1.4' })), /版本号/)
  assert.throws(() => parseManifest(JSON.stringify({ ...baseManifest, pageUrl: 'javascript:1' })), /下载页/)
  assert.throws(
    () => parseManifest(JSON.stringify({ ...baseManifest, downloads: {}, pageUrl: '' })),
    /既没有下载页/,
  )
  assert.throws(() => parseManifest('not json'), /JSON/)
  assert.throws(
    () =>
      parseManifest(
        JSON.stringify({ ...baseManifest, downloads: { arm64: { url: 'ftp://x/y.dmg' } } }),
      ),
    /http/,
  )
})

// ---------- 签名 ----------
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
const publicBase64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

check('签名：正确签名通过，篡改内容与换钥匙都会被拒', () => {
  const body = Buffer.from(JSON.stringify(baseManifest))
  const signature = crypto.sign(null, body, privateKey).toString('base64')
  assert.equal(verifyManifestSignature(body, signature, publicBase64), true)
  assert.equal(verifyManifestSignature(Buffer.from('{"version":"9.9.9"}'), signature, publicBase64), false)
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  assert.equal(verifyManifestSignature(body, signature, other), false)
  assert.equal(verifyManifestSignature(body, '', publicBase64), false)
})

// ---------- 服务 ----------
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-updates-'))
const dataDir = path.join(tempRoot, 'data')
fs.mkdirSync(dataDir, { recursive: true })

const served = new Map()
const server = http.createServer((req, res) => {
  const payload = served.get(req.url || '/')
  if (!payload) {
    res.writeHead(404)
    res.end('not found')
    return
  }
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(payload)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const feed = `http://127.0.0.1:${server.address().port}/stepframe`

function publish(manifest, options = {}) {
  const body = Buffer.from(JSON.stringify(manifest, null, 2))
  const key = options.privateKey || privateKey
  const signature = crypto.sign(null, body, key).toString('base64')
  const name = manifest.channel === 'beta' ? 'beta.json' : 'latest.json'
  served.set(`/stepframe/${name}`, body)
  if (options.signature !== false) {
    served.set(`/stepframe/${name}.sig`, options.tamperedSignature ? 'AAAA' : signature)
  } else {
    served.delete(`/stepframe/${name}.sig`)
  }
}

publish(baseManifest)

const service = createUpdateService({
  appVersion: '1.0.0',
  dataDir,
  arch: 'arm64',
  packaged: true,
  systemVersion: '13.6',
  publicKey: publicBase64,
  defaultFeed: '',
  intervalMs: 6 * 60 * 60 * 1000,
})

await checkAsync('初始状态：没有配置地址时不发起请求', async () => {
  const state = service.state()
  assert.equal(state.feedConfigured, false)
  assert.equal(state.available, false)
  const result = await service.check()
  assert.equal(result.ok, false)
  assert.equal(result.code, 'no-feed')
})

await checkAsync('检查更新：签名通过后识别到新版本并给出当前架构的包', async () => {
  service.updateSettings({ feedUrl: feed })
  const state = await service.check({ force: true })
  assert.equal(state.available, true)
  assert.equal(state.notify, true)
  assert.equal(state.blocked, false)
  assert.equal(state.latest?.version, '1.4.0')
  assert.equal(state.latest?.downloadUrl, 'https://example.com/Stepframe-1.4.0-arm64.dmg')
  assert.equal(state.latest?.downloadSize, 10)
  assert.equal(state.channel, 'stable')
})

await checkAsync('稍后：只隐藏浮层，设置页仍然显示可更新', async () => {
  const dismissed = service.dismiss('1.4.0')
  assert.equal(dismissed.available, true)
  assert.equal(dismissed.notify, false)
})

await checkAsync('跳过此版本：不再提示，直到手动恢复', async () => {
  const skipped = service.skip('1.4.0')
  assert.equal(skipped.available, false)
  const restored = service.unskip('1.4.0')
  assert.equal(restored.available, true)
  assert.equal(restored.notify, true)
})

await checkAsync('签名被篡改：拒绝清单并保留错误信息', async () => {
  publish(baseManifest, { tamperedSignature: true })
  const state = await service.check({ force: true })
  assert.equal(state.ok, false)
  assert.ok(/签名/.test(state.error), state.error)
  assert.equal(state.available, false)
  publish(baseManifest)
})

await checkAsync('通道：beta 走 beta.json', async () => {
  publish({ ...baseManifest, version: '1.5.0-beta.1', channel: 'beta' })
  service.updateSettings({ channel: 'beta' })
  const state = await service.check({ force: true })
  assert.equal(state.latest?.version, '1.5.0-beta.1')
  assert.equal(state.channel, 'beta')
})

await checkAsync('通道回退：遗留 beta 但 beta.json 未发布时回退 latest.json', async () => {
  served.delete('/stepframe/beta.json')
  served.delete('/stepframe/beta.json.sig')
  service.updateSettings({ channel: 'beta' })
  const state = await service.check({ force: true })
  assert.equal(state.ok, true)
  assert.equal(state.available, true)
  assert.equal(state.published, true)
  assert.equal(state.channel, 'stable')
  assert.equal(state.latest?.version, '1.4.0')
})

await checkAsync('系统门槛：低于 minSystemVersion 时标记 blocked', async () => {
  const strict = createUpdateService({
    appVersion: '1.0.0',
    dataDir,
    arch: 'x64',
    packaged: true,
    systemVersion: '12.7',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 0,
  })
  const state = await strict.check({ force: true })
  assert.equal(state.available, true)
  assert.equal(state.blocked, true)
  assert.equal(state.notify, false)
  // Intel 包按 x64 取
  assert.equal(state.latest?.downloadUrl, 'https://example.com/Stepframe-1.4.0-x64.dmg')
})

await checkAsync('Windows：按 win32-x64 取安装包，不受 macOS 版本门槛影响', async () => {
  const windows = createUpdateService({
    appVersion: '1.0.0',
    dataDir: path.join(tempRoot, 'windows'),
    arch: 'x64',
    platform: 'win32',
    packaged: true,
    systemVersion: '10.0.22631',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 0,
  })
  const state = await windows.check({ force: true })
  assert.equal(state.available, true)
  assert.equal(state.blocked, false)
  assert.equal(state.platform, 'win32')
  assert.equal(state.latest?.downloadUrl, 'https://example.com/Stepframe-1.4.0-x64.exe')
})

await checkAsync('节流：刚检查过时 shouldCheck 为 false，force 仍可手动检查', async () => {
  const throttled = createUpdateService({
    appVersion: '1.0.0',
    dataDir,
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 60 * 60 * 1000,
  })
  await throttled.check({ force: true })
  assert.equal(throttled.state().shouldCheck, false)
  const again = await throttled.check({ force: true })
  assert.equal(again.available, true)
})

await checkAsync('未内置公钥：默认拒绝未签名清单', async () => {
  const unsigned = createUpdateService({
    appVersion: '1.0.0',
    dataDir: path.join(tempRoot, 'unsigned'),
    publicKey: '',
    defaultFeed: feed,
    intervalMs: 0,
    allowUnsigned: false,
  })
  const state = await unsigned.check({ force: true })
  assert.equal(state.ok, false)
  assert.ok(/公钥/.test(state.error), state.error)
})

await checkAsync('清单不存在（开发阶段）：按「未发布」处理，不报错', async () => {
  service.updateSettings({ channel: 'stable' })
  served.delete('/stepframe/latest.json')
  served.delete('/stepframe/latest.json.sig')
  const state = await service.check({ force: true })
  assert.equal(state.ok, true)
  assert.equal(state.code, 'no-manifest')
  assert.equal(state.error, '')
  assert.equal(state.published, false)
  // 恢复，后面的用例还要用
  publish(baseManifest)
})

await checkAsync('设置变更会清掉旧的检查结果', async () => {
  service.updateSettings({ feedUrl: feed })
  const state = service.state()
  assert.equal(state.latest, null)
  assert.equal(state.checkedAt, 0)
})

await checkAsync('版本与公钥配置：package.json、.env.production、内置公钥一致', async () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+/)
  const production = fs.readFileSync(path.join(rootDir, '.env.production'), 'utf8')
  assert.match(
    production,
    new RegExp(`^VITE_APP_VERSION=${pkg.version.replace(/\./g, '\\.')}$`, 'm'),
    'package.json 与 .env.production 的版本号不一致',
  )
  const key = crypto.createPublicKey({
    key: Buffer.from(UPDATE_PUBLIC_KEY, 'base64'),
    format: 'der',
    type: 'spki',
  })
  assert.equal(key.asymmetricKeyType, 'ed25519')
})

await checkAsync('发布脚本：用临时安装包 + 测试密钥生成并签名三平台 stable / beta 清单（官网首页为下载入口）', async () => {
  const releaseRoot = path.join(tempRoot, 'release-test')
  const fakeRelease = path.join(releaseRoot, 'release')
  const releaseOut = path.join(releaseRoot, 'updates')
  fs.mkdirSync(fakeRelease, { recursive: true })
  const archs = ['arm64', 'x64']
  for (const arch of archs) {
    fs.writeFileSync(
      path.join(fakeRelease, `Stepframe-${pkg.version}-${arch}.dmg`),
      Buffer.from(`fake-dmg-${arch}-${pkg.version}`),
    )
  }
  fs.writeFileSync(
    path.join(fakeRelease, `Stepframe-${pkg.version}-x64.exe`),
    Buffer.from(`fake-exe-${pkg.version}`),
  )
  const testKeys = crypto.generateKeyPairSync('ed25519')
  const testPrivate = testKeys.privateKey.export({ type: 'pkcs8', format: 'pem' })
  const testPublic = testKeys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const privateFile = path.join(releaseRoot, 'private.pem')
  fs.writeFileSync(privateFile, testPrivate)

  const runRelease = (extra = [], allowUnsigned = true) =>
    spawnSync(
      process.execPath,
      [
        path.join(rootDir, 'scripts', 'release.mjs'),
        '--skip-build',
        ...(allowUnsigned ? ['--allow-unsigned'] : []),
        `--release-dir=${fakeRelease}`,
        `--out=${releaseOut}`,
        '--feed-url=http://127.0.0.1:9/stepframe',
        '--download-base=https://cdn.example.com/stepframe',
        '--note=测试发布',
        ...extra,
      ],
      {
        cwd: rootDir,
        encoding: 'utf8',
        env: {
          ...process.env,
          STEPFRAME_UPDATE_KEY: privateFile,
          STEPFRAME_UPDATE_PUBLIC_KEY: testPublic,
        },
      },
    )

  // 默认必须拒绝未签名安装包，只有显式 --allow-unsigned 才允许内部测试发布。
  const unsigned = runRelease([], false)
  assert.notEqual(unsigned.status, 0, '未签名安装包不能被正式发布')
  assert.match(`${unsigned.stdout}\n${unsigned.stderr}`, /签名校验未通过/)

  for (const channel of ['stable', 'beta']) {
    const result = runRelease(channel === 'beta' ? ['--channel=beta'] : [])
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
    const manifestName = channel === 'beta' ? 'beta.json' : 'latest.json'
    const body = fs.readFileSync(path.join(releaseOut, manifestName))
    const signature = fs.readFileSync(path.join(releaseOut, `${manifestName}.sig`), 'utf8').trim()
    assert.equal(verifyManifestSignature(body, signature, testPublic), true)
    const manifest = parseManifest(body.toString('utf8'))
    assert.equal(manifest.version, pkg.version)
    assert.equal(manifest.channel, channel)
    assert.deepEqual(manifest.notes, ['测试发布'])
    assert.equal(manifest.pageUrl, 'http://127.0.0.1:9/')
    assert.deepEqual(Object.keys(manifest.downloads).sort(), ['arm64', 'win32-x64', 'x64'])
    for (const [arch, entry] of Object.entries(manifest.downloads)) {
      const filename =
        arch === 'win32-x64'
          ? `Stepframe-${pkg.version}-x64.exe`
          : `Stepframe-${pkg.version}-${arch}.dmg`
      const file = path.join(fakeRelease, filename)
      const expected = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
      assert.equal(entry.sha256, expected)
      assert.equal(entry.size, fs.statSync(file).size)
      assert.ok(entry.url.startsWith('https://cdn.example.com/stepframe/'))
    }
  }
  // 不再单独生成下载页：App 的更新地址直接打开官网首页下载区。
  assert.equal(fs.existsSync(path.join(releaseOut, 'index.html')), false)
  const landingHtml = fs.readFileSync(path.join(rootDir, 'landing', 'index.html'), 'utf8')
  const landingJs = fs.readFileSync(path.join(rootDir, 'landing', 'landing.js'), 'utf8')
  assert.ok(landingHtml.includes('下载 macOS 版'))
  assert.ok(landingHtml.includes('Apple Silicon（M 系列芯片）'))
  assert.ok(landingHtml.includes('Intel 芯片'))
  assert.ok(landingHtml.includes('下载 Windows 版'))
  for (const key of ['arm64', 'x64', 'win32-x64']) {
    assert.ok(landingHtml.includes(`data-arch="${key}"`), `首页缺少 ${key} 下载入口`)
  }
  assert.ok(landingJs.includes("'win32-x64'"), '首页脚本需要跟随清单更新 Windows 下载地址')
  assert.equal(landingHtml.includes('/stepframe-updates/'), false, '首页不再链接到独立下载页')
  assert.ok(fs.existsSync(path.join(releaseOut, 'README.txt')))
})

await checkAsync('本地 HTTP 接口：/local/updates 路由、统一储存状态文件、静态隔离与写入来源校验', async () => {
  const [major, minor] = pkg.version.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0)
  publish({ ...baseManifest, version: `${major}.${minor + 1}.0` })
  const appData = path.join(tempRoot, 'app-data')
  const appStorage = path.join(tempRoot, 'app-storage')
  process.env.ONESTEP_DATA_DIR = appData
  process.env.ONESTEP_STORAGE_DIR = appStorage
  process.env.ONESTEP_UPDATE_URL = feed
  process.env.ONESTEP_UPDATE_PUBLIC_KEY = publicBase64
  const { startServer } = await import('../server/local/server.mjs')
  const app = await startServer({ port: 0, open: false, quiet: true })
  try {
    const request = async (pathname, init) => {
      const response = await fetch(app.url + pathname, init)
      const body = await response.json().catch(() => null)
      return { response, body }
    }
    const post = (pathname, payload, origin = app.url) =>
      request(pathname, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify(payload),
      })

    const info = await request('/local/info')
    assert.equal(info.response.status, 200)
    assert.equal(info.body.version, pkg.version)
    assert.equal(info.body.storageDir, appStorage)
    assert.equal(info.body.storage.generated, path.join(appStorage, 'generated'))

    const initial = await request('/local/updates/state')
    assert.equal(initial.response.status, 200)
    assert.equal(initial.body.current, pkg.version)
    assert.equal(initial.body.feedConfigured, true)
    assert.equal(initial.body.channel, 'stable')

    const checked = await post('/local/updates/check', { force: true })
    assert.equal(checked.response.status, 200)
    assert.equal(checked.body.ok, true)
    assert.equal(checked.body.available, true)
    assert.equal(checked.body.notify, true)
    assert.equal(checked.body.latest.version, `${major}.${minor + 1}.0`)

    const stateFile = path.join(appStorage, 'generated', 'updates', 'state.json')
    assert.ok(fs.existsSync(stateFile))
    assert.equal(fs.existsSync(path.join(appData, 'generated', 'updates', 'state.json')), false)
    assert.equal((await fetch(app.url + '/generated/updates/state.json')).status, 404)

    const crossSite = await post('/local/updates/settings', { autoCheck: false }, 'https://evil.example')
    assert.equal(crossSite.response.status, 403)
    const saved = await post('/local/updates/settings', { autoCheck: false })
    assert.equal(saved.response.status, 200)
    assert.equal(saved.body.autoCheck, false)
    assert.equal(saved.body.shouldCheck, false)
    const rechecked = await post('/local/updates/check', { force: true })
    assert.equal(rechecked.body.available, true)
    assert.equal(rechecked.body.autoCheck, false)

    const skipped = await post('/local/updates/skip', { version: checked.body.latest.version })
    assert.equal(skipped.body.available, false)
    assert.deepEqual(skipped.body.skipped, [checked.body.latest.version])
    const restored = await post('/local/updates/unskip', { version: checked.body.latest.version })
    assert.equal(restored.body.available, true)
    assert.equal(restored.body.notify, true)
    const dismissed = await post('/local/updates/dismiss', { version: checked.body.latest.version })
    assert.equal(dismissed.body.available, true)
    assert.equal(dismissed.body.notify, false)

    const invalidJson = await fetch(app.url + '/local/updates/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad',
    })
    assert.equal(invalidJson.status, 400)
    assert.equal((await fetch(app.url + '/local/updates/state', { method: 'POST' })).status, 405)
    assert.equal((await post('/local/updates/unknown', {})).response.status, 404)
  } finally {
    await app.close()
  }
})

await new Promise((resolve) => server.close(resolve))
fs.rmSync(tempRoot, { recursive: true, force: true })

console.log(`\n更新检查回归通过：${checks} 项`)

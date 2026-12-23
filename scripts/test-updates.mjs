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
import { formatUpdateTargetLabel } from '../src/utils/platform.ts'
import {
  buildMacInstallScript,
  buildWindowsInstallerArgs,
  findMacAppBundle,
  startUpdateInstall,
  verifyArtifactDigest,
} from '../electron/updateInstaller.mjs'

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
const servedFiles = new Map()
const server = http.createServer((req, res) => {
  const file = servedFiles.get(req.url || '/')
  if (file) {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': file.length })
    res.end(file)
    return
  }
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
const fileBase = `http://127.0.0.1:${server.address().port}/files`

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
  autoDownload: false,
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
    autoDownload: false,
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
    autoDownload: false,
  })
  const state = await windows.check({ force: true })
  assert.equal(state.available, true)
  assert.equal(state.blocked, false)
  assert.equal(state.platform, 'win32')
  assert.equal(state.latest?.downloadUrl, 'https://example.com/Stepframe-1.4.0-x64.exe')
})

check('安装包文案：Windows 显示 Windows 64 位，macOS 才显示芯片与系统版本', () => {
  assert.equal(
    formatUpdateTargetLabel({ platform: 'win32', arch: 'x64', systemVersion: '10.0.22631' }),
    'Windows 64 位（x64）',
  )
  assert.equal(
    formatUpdateTargetLabel({ platform: 'win32', arch: 'arm64', systemVersion: '10.0.22631' }),
    'Windows ARM64',
  )
  assert.equal(
    formatUpdateTargetLabel({ platform: 'darwin', arch: 'arm64', systemVersion: '15.6' }),
    'Apple Silicon · macOS 15.6',
  )
  assert.equal(
    formatUpdateTargetLabel({ platform: 'darwin', arch: 'x64', systemVersion: '13.0' }),
    'Intel · macOS 13.0',
  )
})

await checkAsync('节流：刚检查过时 shouldCheck 为 false，force 仍可手动检查', async () => {
  const throttled = createUpdateService({
    appVersion: '1.0.0',
    dataDir,
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 60 * 60 * 1000,
    autoDownload: false,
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
    autoDownload: false,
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

await checkAsync('设置变更：切换更新源会清掉旧的检查结果', async () => {
  service.updateSettings({ feedUrl: 'http://127.0.0.1:9/other-feed' })
  const state = service.state()
  assert.equal(state.latest, null)
  assert.equal(state.checkedAt, 0)
  assert.equal(state.download, null)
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

await checkAsync('发布产物隔离：release.mjs 默认写 build-<version>/updates-<version> 并清理旧版本产物，--keep-old-releases 保留', async () => {
  const isoRoot = path.join(tempRoot, 'release-isolation')
  const isoRelease = path.join(isoRoot, 'release')
  const buildDir = path.join(isoRelease, `build-${pkg.version}`)
  const updatesDir = path.join(isoRelease, `updates-${pkg.version}`)
  fs.mkdirSync(buildDir, { recursive: true })
  for (const arch of ['arm64', 'x64']) {
    fs.writeFileSync(
      path.join(buildDir, `Stepframe-${pkg.version}-${arch}.dmg`),
      Buffer.from(`fake-dmg-${arch}-${pkg.version}`),
    )
  }
  fs.writeFileSync(
    path.join(buildDir, `Stepframe-${pkg.version}-x64.exe`),
    Buffer.from(`fake-exe-${pkg.version}`),
  )
  // 当前版本打包产生的解包 App 中间产物，发布时应清掉避免出现多份同名 App。
  for (const unpacked of [
    `mac-arm64/Stepframe.app/Contents/Info.plist`,
    `mac/Stepframe.app/Contents/Info.plist`,
    'win-unpacked/Stepframe.exe',
  ]) {
    const full = path.join(buildDir, unpacked)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, 'unpacked')
  }
  // 模拟历史版本产物：旧构建目录、旧清单目录、根目录旧安装包与旧 unpacked。
  for (const stale of [
    'build-1.2.0/Stepframe-1.2.0-arm64.dmg',
    'build-1.2.1/Stepframe-1.2.1-x64.exe',
    'updates-1.2.0/latest.json',
    'updates-1.2.1/latest.json',
    'mac-arm64/Stepframe.app/Contents/Info.plist',
    'mac/Stepframe.app/Contents/Info.plist',
    'win-unpacked/Stepframe.exe',
    'Stepframe-1.2.0-arm64.dmg',
    'Stepframe-1.2.0-x64.dmg',
    'Stepframe-1.2.0-x64.exe.blockmap',
    `Stepframe-${pkg.version}-arm64.dmg`,
  ]) {
    const full = path.join(isoRelease, stale)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, 'stale')
  }
  fs.writeFileSync(path.join(isoRelease, '.DS_Store'), 'ds')
  fs.writeFileSync(path.join(isoRelease, 'README-notes.txt'), 'keep-me')

  const testKeys = crypto.generateKeyPairSync('ed25519')
  const privateFile = path.join(isoRoot, 'private.pem')
  fs.writeFileSync(privateFile, testKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }))
  const testPublic = testKeys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const runInRepo = (extra = []) =>
    spawnSync(
      process.execPath,
      [
        path.join(rootDir, 'scripts', 'release.mjs'),
        '--skip-build',
        '--allow-unsigned',
        '--feed-url=http://127.0.0.1:9/stepframe',
        '--note=隔离测试',
        ...extra,
      ],
      {
        cwd: rootDir,
        encoding: 'utf8',
        env: {
          ...process.env,
          STEPFRAME_RELEASE_ROOT: isoRelease,
          STEPFRAME_UPDATE_KEY: privateFile,
          STEPFRAME_UPDATE_PUBLIC_KEY: testPublic,
        },
      },
    )

  const kept = runInRepo(['--keep-old-releases'])
  assert.equal(kept.status, 0, `${kept.stdout}\n${kept.stderr}`)
  assert.ok(fs.existsSync(path.join(updatesDir, 'latest.json')), '默认清单应写到 release/updates-<version>')
  assert.ok(fs.existsSync(path.join(buildDir, `Stepframe-${pkg.version}-arm64.dmg`)))
  assert.ok(fs.existsSync(path.join(isoRelease, 'build-1.2.0', 'Stepframe-1.2.0-arm64.dmg')), '--keep-old-releases 应保留旧目录')

  const pruned = runInRepo()
  assert.equal(pruned.status, 0, `${pruned.stdout}\n${pruned.stderr}`)
  const remaining = fs.readdirSync(isoRelease).sort()
  assert.deepEqual(remaining, ['.DS_Store', `build-${pkg.version}`, 'README-notes.txt', `updates-${pkg.version}`].sort())
  assert.ok(!fs.readdirSync(buildDir).some((name) => name.includes('-1.2.0')), '当前版本目录里的旧版本产物也应清掉')
  for (const unpacked of ['mac-arm64', 'mac', 'win-unpacked']) {
    assert.equal(fs.existsSync(path.join(buildDir, unpacked)), false, `当前版本解包目录 ${unpacked} 应清掉`)
  }
  assert.ok(fs.existsSync(path.join(updatesDir, 'latest.json')))
})

await checkAsync('自动下载：检查到新版本后下载到本机缓存，校验大小与 SHA-256，完成后生成安装包路径', async () => {
  const binary = crypto.randomBytes(256 * 1024)
  servedFiles.set('/files/Stepframe-1.4.0-arm64.dmg', binary)
  const digest = crypto.createHash('sha256').update(binary).digest('hex')
  publish({
    ...baseManifest,
    downloads: {
      arm64: {
        url: `${fileBase}/Stepframe-1.4.0-arm64.dmg`,
        size: binary.length,
        sha256: digest,
      },
      x64: {
        url: `${fileBase}/Stepframe-1.4.0-x64.dmg`,
        size: binary.length,
        sha256: digest,
      },
    },
  })
  const downloadDir = path.join(tempRoot, 'download-test')
  const downloading = createUpdateService({
    appVersion: '1.0.0',
    dataDir: downloadDir,
    arch: 'arm64',
    packaged: true,
    systemVersion: '13.6',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 0,
    autoDownload: true,
  })
  downloading.updateSettings({ feedUrl: feed })
  const started = await downloading.check({ force: true })
  assert.equal(started.available, true)
  assert.equal(started.download?.status, 'downloading')
  await downloading.waitForDownload()
  const ready = downloading.state()
  assert.equal(ready.download?.status, 'ready')
  assert.equal(ready.download?.progress, 100)
  assert.equal(ready.download?.downloadedBytes, binary.length)
  assert.equal(ready.download?.totalBytes, binary.length)
  const artifact = downloading.downloadArtifact()
  assert.equal(artifact.version, '1.4.0')
  assert.equal(artifact.sha256, digest)
  assert.equal(fs.statSync(artifact.filePath).size, binary.length)
  assert.ok(artifact.filePath.startsWith(path.join(downloadDir, 'generated', 'updates', 'downloads', '1.4.0')))
  assert.deepEqual(fs.readFileSync(artifact.filePath), binary)
  await verifyArtifactDigest(artifact.filePath, digest)
  await assert.rejects(() => verifyArtifactDigest(artifact.filePath, '0'.repeat(64)), /SHA-256/)

  // 已下载完成后再次 check 不会重复下载
  const again = await downloading.check({ force: true })
  assert.equal(again.download?.status, 'ready')

  // 手动跳过会删掉已下载安装包并取消提示
  const skipped = downloading.skip('1.4.0')
  assert.equal(skipped.available, false)
  assert.equal(skipped.download, null)
  assert.equal(fs.existsSync(artifact.filePath), false)
  assert.throws(() => downloading.downloadArtifact(), /还没有下载完成/)
})

await checkAsync('自动下载：校验值不一致时标记失败，强制重试可恢复；autoDownload=false 时手动下载仍可用', async () => {
  const binary = crypto.randomBytes(64 * 1024)
  const digest = crypto.createHash('sha256').update(binary).digest('hex')
  servedFiles.set('/files/bad.dmg', binary)
  publish({
    ...baseManifest,
    version: '1.6.0',
    downloads: {
      arm64: { url: `${fileBase}/bad.dmg`, size: binary.length, sha256: 'f'.repeat(64) },
      x64: { url: `${fileBase}/bad.dmg`, size: binary.length, sha256: 'f'.repeat(64) },
    },
  })
  const retryDir = path.join(tempRoot, 'download-retry')
  const retrying = createUpdateService({
    appVersion: '1.0.0',
    dataDir: retryDir,
    arch: 'arm64',
    packaged: true,
    systemVersion: '13.6',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 0,
    autoDownload: true,
  })
  retrying.updateSettings({ feedUrl: feed })
  await retrying.check({ force: true })
  await retrying.waitForDownload()
  const failed = retrying.state()
  assert.equal(failed.download?.status, 'error')
  assert.match(failed.download?.error || '', /校验失败/)
  assert.equal(fs.existsSync(path.join(retryDir, 'generated', 'updates', 'downloads', '1.6.0', 'bad.dmg')), false)
  assert.throws(() => retrying.downloadArtifact(), /还没有下载完成/)

  // 清单修正后强制重试
  publish({
    ...baseManifest,
    version: '1.6.0',
    downloads: {
      arm64: { url: `${fileBase}/bad.dmg`, size: binary.length, sha256: digest },
      x64: { url: `${fileBase}/bad.dmg`, size: binary.length, sha256: digest },
    },
  })
  const rechecked = await retrying.check({ force: true })
  assert.equal(rechecked.download?.status, 'error')
  const retried = retrying.download({ force: true })
  assert.equal(retried.download?.status, 'downloading')
  await retrying.waitForDownload()
  assert.equal(retrying.state().download?.status, 'ready')

  const manual = createUpdateService({
    appVersion: '1.0.0',
    dataDir: path.join(tempRoot, 'download-manual'),
    arch: 'arm64',
    packaged: true,
    systemVersion: '13.6',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 0,
    autoDownload: false,
  })
  manual.updateSettings({ feedUrl: feed })
  const checked = await manual.check({ force: true })
  assert.equal(checked.available, true)
  assert.equal(checked.download, null)
  manual.download()
  await manual.waitForDownload()
  assert.equal(manual.state().download?.status, 'ready')
})

await checkAsync('更新公告：升级后首次启动自动带出当前版本 notes，确认后持久化不再重复展示', async () => {
  // 旧版本已经检查过 1.4.0（notes 存在状态里），此时升级到 1.4.0 首次启动
  const upgradeDir = path.join(tempRoot, 'announcement-upgrade')
  publish({ ...baseManifest, version: '1.4.0', notes: ['新增离线公告', '优化下载'] })
  const oldVersion = createUpdateService({
    appVersion: '1.0.0',
    dataDir: upgradeDir,
    arch: 'arm64',
    packaged: true,
    systemVersion: '13.6',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 60 * 60 * 1000,
    autoDownload: false,
  })
  oldVersion.updateSettings({ feedUrl: feed })
  await oldVersion.check({ force: true })

  const upgraded = createUpdateService({
    appVersion: '1.4.0',
    dataDir: upgradeDir,
    arch: 'arm64',
    packaged: true,
    systemVersion: '13.6',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 60 * 60 * 1000,
    autoDownload: false,
  })
  const first = upgraded.state()
  assert.equal(first.available, false)
  assert.equal(first.announcement?.version, '1.4.0')
  assert.deepEqual(first.announcement?.notes, ['新增离线公告', '优化下载'])
  const acked = upgraded.ackAnnouncement('1.4.0')
  assert.equal(acked.announcement, null)
  const reopened = createUpdateService({
    appVersion: '1.4.0',
    dataDir: upgradeDir,
    arch: 'arm64',
    packaged: true,
    systemVersion: '13.6',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 60 * 60 * 1000,
    autoDownload: false,
  })
  assert.equal(reopened.state().announcement, null)

  // 从官网手动安装新版（本机没有旧清单缓存）时，首次启动主动拉清单展示公告
  const freshDir = path.join(tempRoot, 'announcement-fresh')
  const fresh = createUpdateService({
    appVersion: '1.4.0',
    dataDir: freshDir,
    arch: 'arm64',
    packaged: true,
    systemVersion: '13.6',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 60 * 60 * 1000,
    autoDownload: false,
  })
  await fresh.check({ force: true })
  const freshState = fresh.state()
  assert.equal(freshState.announcement?.version, '1.4.0')
  assert.deepEqual(freshState.announcement?.notes, ['新增离线公告', '优化下载'])
})

await checkAsync('更新公告：手动安装新版（本机缓存还是旧版本清单）时，跳过常规间隔并主动拉取当前版本公告', async () => {
  const edgeDir = path.join(tempRoot, 'announcement-stale-cache')
  publish({ ...baseManifest, version: '1.3.0', notes: ['旧版本说明'] })
  const stale = createUpdateService({
    appVersion: '1.0.0',
    dataDir: edgeDir,
    arch: 'arm64',
    packaged: true,
    systemVersion: '13.6',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 60 * 60 * 1000,
    autoDownload: false,
  })
  stale.updateSettings({ feedUrl: feed, autoCheck: false })
  // 模拟本机缓存里只有旧版本清单，且刚检查过（60 秒内）
  const stateFile = path.join(edgeDir, 'generated', 'updates', 'state.json')
  const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  saved.latest = parseManifest(JSON.stringify({ ...baseManifest, version: '1.3.0', notes: ['旧版本说明'] }))
  saved.lastCheckAt = Date.now()
  saved.lastAttemptAt = Date.now()
  fs.writeFileSync(stateFile, JSON.stringify(saved, null, 2))

  publish({ ...baseManifest, version: '1.4.0', notes: ['新版特性一', '新版特性二'] })
  const upgraded = createUpdateService({
    appVersion: '1.4.0',
    dataDir: edgeDir,
    arch: 'arm64',
    packaged: true,
    systemVersion: '13.6',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 60 * 60 * 1000,
    autoDownload: false,
  })
  const pending = upgraded.state()
  assert.equal(pending.announcement, null)
  assert.equal(pending.available, false)
  assert.equal(pending.shouldCheck, true, '缓存是旧版本清单时应主动拉当前版本清单')
  const checked = await upgraded.check()
  assert.equal(checked.announcement?.version, '1.4.0')
  assert.deepEqual(checked.announcement?.notes, ['新版特性一', '新版特性二'])
  const acked = upgraded.ackAnnouncement('1.4.0')
  assert.equal(acked.announcement, null)
  assert.equal(acked.shouldCheck, false)
  // 恢复发布清单，避免影响后续用例
  publish(baseManifest)
})

await checkAsync('下载缓存清理：只有一个待安装版本时启动自动清理旧版本/旧文件；新目标版本替换旧下载；升级完成后清空', async () => {
  const binary = crypto.randomBytes(32 * 1024)
  const digest = crypto.createHash('sha256').update(binary).digest('hex')
  servedFiles.set('/files/Stepframe-1.7.0-arm64.dmg', binary)
  servedFiles.set('/files/Stepframe-1.8.0-arm64.dmg', binary)
  const cleanupDir = path.join(tempRoot, 'download-cleanup')
  const downloadsRoot = path.join(cleanupDir, 'generated', 'updates', 'downloads')
  const makeInstall = (version) => {
    const dir = path.join(downloadsRoot, version)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, `Stepframe-${version}-arm64.dmg`), binary)
    fs.writeFileSync(path.join(dir, `Stepframe-${version}-arm64.dmg.part`), 'leftover')
  }
  makeInstall('1.0.0')
  makeInstall('1.7.0')
  fs.writeFileSync(path.join(downloadsRoot, 'stray.part'), 'stray')

  publish({
    ...baseManifest,
    version: '1.7.0',
    downloads: {
      arm64: { url: `${fileBase}/Stepframe-1.7.0-arm64.dmg`, size: binary.length, sha256: digest },
      x64: { url: `${fileBase}/Stepframe-1.7.0-arm64.dmg`, size: binary.length, sha256: digest },
    },
  })
  // 启动时缓存里已有待安装的 1.7.0：只保留 1.7.0，其它目录/残留文件被清掉。
  fs.mkdirSync(path.join(cleanupDir, 'generated', 'updates'), { recursive: true })
  fs.writeFileSync(
    path.join(cleanupDir, 'generated', 'updates', 'state.json'),
    JSON.stringify({
      settings: { feedUrl: feed, channel: 'stable', autoCheck: true },
      latest: parseManifest(
        JSON.stringify({
          ...baseManifest,
          version: '1.7.0',
          downloads: {
            arm64: { url: `${fileBase}/Stepframe-1.7.0-arm64.dmg`, size: binary.length, sha256: digest },
            x64: { url: `${fileBase}/Stepframe-1.7.0-arm64.dmg`, size: binary.length, sha256: digest },
          },
        }),
      ),
      download: {
        version: '1.7.0',
        status: 'ready',
        fileName: 'Stepframe-1.7.0-arm64.dmg',
        size: binary.length,
        sha256: digest,
        completedAt: Date.now(),
      },
    }),
  )
  const service = createUpdateService({
    appVersion: '1.0.0',
    dataDir: cleanupDir,
    arch: 'arm64',
    packaged: true,
    systemVersion: '13.6',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 0,
    autoDownload: false,
  })
  assert.deepEqual(fs.readdirSync(downloadsRoot), ['1.7.0'])
  assert.deepEqual(fs.readdirSync(path.join(downloadsRoot, '1.7.0')), [
    'Stepframe-1.7.0-arm64.dmg',
    'Stepframe-1.7.0-arm64.dmg.part',
  ])
  assert.equal(service.state().download?.status, 'ready')

  // 发布 1.8.0 后手动检查：旧的 1.7.0 下载一并清掉，只保留新目标。
  fs.writeFileSync(path.join(downloadsRoot, '1.7.1.part'), 'stray-part')
  publish({
    ...baseManifest,
    version: '1.8.0',
    downloads: {
      arm64: { url: `${fileBase}/Stepframe-1.8.0-arm64.dmg`, size: binary.length, sha256: digest },
      x64: { url: `${fileBase}/Stepframe-1.8.0-arm64.dmg`, size: binary.length, sha256: digest },
    },
  })
  const checked = await service.check({ force: true })
  assert.equal(checked.available, true)
  assert.equal(checked.download, null)
  assert.deepEqual(fs.readdirSync(downloadsRoot), [])

  // 下载 1.8.0 时，上一版的 .part 残留不能留下。
  fs.mkdirSync(path.join(downloadsRoot, '1.6.9'), { recursive: true })
  fs.writeFileSync(path.join(downloadsRoot, '1.6.9', 'old.part'), 'stray')
  service.download()
  await service.waitForDownload()
  assert.equal(service.state().download?.status, 'ready')
  assert.deepEqual(fs.readdirSync(downloadsRoot), ['1.8.0'])
  assert.deepEqual(fs.readdirSync(path.join(downloadsRoot, '1.8.0')), ['Stepframe-1.8.0-arm64.dmg'])

  // 升级到 1.8.0 后启动：下载缓存整体清空。
  const upgraded = createUpdateService({
    appVersion: '1.8.0',
    dataDir: cleanupDir,
    arch: 'arm64',
    packaged: true,
    systemVersion: '13.6',
    publicKey: publicBase64,
    defaultFeed: feed,
    intervalMs: 60 * 60 * 1000,
    autoDownload: false,
  })
  await upgraded.check({ force: true })
  assert.deepEqual(fs.readdirSync(downloadsRoot), [])
  assert.equal(upgraded.state().download, null)
  publish(baseManifest)
})

await checkAsync('安装器：平台命令与 macOS 安装脚本可生成且无语法错误，Windows 调用静默升级参数', async () => {
  assert.equal(findMacAppBundle('/Applications/Stepframe.app/Contents/MacOS/Stepframe'), '/Applications/Stepframe.app')
  assert.equal(findMacAppBundle('/tmp/not-an-app/binary'), '')
  assert.deepEqual(buildWindowsInstallerArgs(), ['/S', '--updated', '--force-run'])

  const script = buildMacInstallScript({
    artifactPath: '/tmp/Stepframe 1.2.1-arm64.dmg',
    targetAppPath: '/Applications/Stepframe.app',
    parentPid: 42,
    logFile: '/tmp/stepframe update.log',
  })
  assert.match(script, /hdiutil attach -nobrowse -readonly -noautoopen/)
  assert.match(script, /ditto "\$SRC"/)
  assert.match(script, /osascript/)
  assert.match(script, /update-backup/)
  assert.match(script, /PARENT_PID=42/)
  assert.match(script, /\/Applications\/Stepframe\.app/)
  const scriptPath = path.join(tempRoot, 'install-test.sh')
  fs.writeFileSync(scriptPath, script)
  const syntax = spawnSync('bash', ['-n', scriptPath], { encoding: 'utf8' })
  assert.equal(syntax.status, 0, syntax.stderr)

  const artifactFile = path.join(tempRoot, 'fake-installer.exe')
  const binary = Buffer.from('fake-installer-bytes')
  fs.writeFileSync(artifactFile, binary)
  const digest = crypto.createHash('sha256').update(binary).digest('hex')
  await verifyArtifactDigest(artifactFile, digest)
  await assert.rejects(() => verifyArtifactDigest(artifactFile, '1'.repeat(64)), /SHA-256/)

  const calls = []
  const fakeChild = { pid: 777, unref() { calls.push('unref') } }
  const spawnImpl = (command, args, options) => {
    calls.push({ command, args, options })
    return fakeChild
  }
  const winResult = await startUpdateInstall({
    platform: 'win32',
    execPath: 'C:\\Users\\me\\AppData\\Local\\Programs\\Stepframe\\Stepframe.exe',
    artifact: { filePath: artifactFile, version: '1.5.0', sha256: digest },
    userDataDir: path.join(tempRoot, 'installer-data'),
    packaged: true,
    spawnImpl,
  })
  assert.equal(winResult.ok, true)
  assert.equal(winResult.mode, 'windows-nsis')
  assert.equal(calls[0].command, artifactFile)
  assert.deepEqual(calls[0].args, ['/S', '--updated', '--force-run'])
  assert.equal(calls[0].options.detached, true)
  assert.ok(calls.includes('unref'))

  const macCalls = []
  const macSpawn = (command, args, options) => {
    macCalls.push({ command, args, options })
    return fakeChild
  }
  const macResult = await startUpdateInstall({
    platform: 'darwin',
    execPath: '/Applications/Stepframe.app/Contents/MacOS/Stepframe',
    artifact: { filePath: artifactFile, version: '1.5.0', sha256: digest },
    userDataDir: path.join(tempRoot, 'installer-data'),
    packaged: true,
    spawnImpl: macSpawn,
    preflight: async () => {},
  })
  assert.equal(macResult.ok, true)
  assert.equal(macResult.mode, 'mac-dmg')
  assert.equal(macResult.target, '/Applications/Stepframe.app')
  assert.equal(macCalls[0].command, '/bin/bash')
  assert.ok(fs.existsSync(macResult.scriptPath))
  assert.match(fs.readFileSync(macResult.scriptPath, 'utf8'), /Stepframe\.app/)
  await assert.rejects(
    () => startUpdateInstall({ platform: 'darwin', artifact: { filePath: artifactFile }, packaged: false }),
    /开发模式/,
  )
  await assert.rejects(
    () => startUpdateInstall({ platform: 'linux', artifact: { filePath: artifactFile }, packaged: true }),
    /不支持/,
  )
})

await checkAsync('本地 HTTP 接口：/local/updates 路由、自动下载、公告确认、统一储存状态文件、静态隔离与写入来源校验', async () => {
  const [major, minor] = pkg.version.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0)
  const nextVersion = `${major}.${minor + 1}.0`
  const binary = crypto.randomBytes(128 * 1024)
  const digest = crypto.createHash('sha256').update(binary).digest('hex')
  servedFiles.set('/files/http-update.dmg', binary)
  servedFiles.set('/files/http-update.exe', binary)
  publish({
    ...baseManifest,
    version: nextVersion,
    downloads: {
      arm64: { url: `${fileBase}/http-update.dmg`, size: binary.length, sha256: digest },
      x64: { url: `${fileBase}/http-update.dmg`, size: binary.length, sha256: digest },
      'win32-x64': { url: `${fileBase}/http-update.exe`, size: binary.length, sha256: digest },
      any: { url: `${fileBase}/http-update.dmg`, size: binary.length, sha256: digest },
    },
  })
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
    assert.equal(checked.body.latest.version, nextVersion)
    assert.equal(checked.body.download?.status, 'downloading')

    // 等待后台下载完成并校验落盘
    let readyState = null
    for (let i = 0; i < 100; i += 1) {
      const current = await request('/local/updates/state')
      if (current.body.download?.status === 'ready') {
        readyState = current.body
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    assert.ok(readyState, '自动下载应在本地 HTTP 测试中完成')
    assert.equal(readyState.download.version, nextVersion)
    assert.equal(readyState.download.downloadedBytes, binary.length)
    const artifact = app.updateService.downloadArtifact()
    assert.equal(artifact.version, nextVersion)
    assert.equal(artifact.sha256, digest)
    assert.deepEqual(fs.readFileSync(artifact.filePath), binary)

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

    // 手动下载接口：恢复跳过后重新下载，完成后保持 ready
    const manualDownload = await post('/local/updates/download', {})
    assert.equal(manualDownload.response.status, 200)
    assert.ok(['downloading', 'ready'].includes(manualDownload.body.download?.status))
    await app.updateService.waitForDownload()
    const manualReady = await request('/local/updates/state')
    assert.equal(manualReady.body.download?.status, 'ready')
    const manualAgain = await post('/local/updates/download', {})
    assert.equal(manualAgain.body.download?.status, 'ready')

    // 当前版本清单用于首次启动公告：ack 后持久化不再展示
    publish({
      ...baseManifest,
      version: pkg.version,
      notes: ['本版本更新公告 A', '本版本更新公告 B'],
      downloads: {},
    })
    const currentChecked = await post('/local/updates/check', { force: true })
    assert.equal(currentChecked.response.status, 200)
    assert.equal(currentChecked.body.available, false)
    assert.equal(currentChecked.body.announcement?.version, pkg.version)
    assert.deepEqual(currentChecked.body.announcement?.notes, ['本版本更新公告 A', '本版本更新公告 B'])
    const acked = await post('/local/updates/announcement', { version: pkg.version })
    assert.equal(acked.response.status, 200)
    assert.equal(acked.body.announcement, null)
    const again = await request('/local/updates/state')
    assert.equal(again.body.announcement, null)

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

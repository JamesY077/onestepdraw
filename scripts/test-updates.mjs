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

import {
  compareVersions,
  createUpdateService,
  normalizeFeed,
  parseManifest,
  verifyManifestSignature,
} from '../server/local/updates.mjs'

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
  },
}

check('清单：合法清单被归一化，notes 支持字符串', () => {
  const manifest = parseManifest(JSON.stringify({ ...baseManifest, notes: '一行\n两行' }))
  assert.equal(manifest.version, '1.4.0')
  assert.deepEqual(manifest.notes, ['一行', '两行'])
  assert.equal(manifest.downloads.arm64.size, 10)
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

await new Promise((resolve) => server.close(resolve))
fs.rmSync(tempRoot, { recursive: true, force: true })

console.log(`\n更新检查回归通过：${checks} 项`)

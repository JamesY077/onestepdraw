#!/usr/bin/env node
/**
 * 打安装包 + 生成更新清单（latest.json / latest.json.sig）。
 *
 *   npm run release -- --feed-url=https://updates.example.com/stepframe \
 *                     --download-base=https://cdn.example.com/stepframe/1.2.0 \
 *                     --page-url=https://example.com/download \
 *                     --note="新增…" --note="修复…"
 *
 *   --download-base 只管「安装包放哪」：清单和下载页仍留在 feed-url。
 *   小机器上行带宽不够时，把 DMG 丢到对象存储 / CDN，清单继续走自己的服务器。
 *
 *   只重签清单（安装包已经打好）：npm run release -- --skip-build ...
 *
 * 产物在 release/updates/，把里面的文件和 release/ 下的两个 DMG 一起上传到
 * 清单里写的目录即可。签名私钥见 ~/stepframe-deploy（部署目录，不在项目里）。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_UPDATE_FEED,
  UPDATE_CHANNELS,
  UPDATE_PUBLIC_KEY,
} from '../server/local/updateConfig.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const version = pkg.version
const minSystemVersion = pkg.build?.mac?.minimumSystemVersion || '13.0'

const args = process.argv.slice(2)
const flag = (name, fallback = '') => {
  const index = args.findIndex((item) => item === `--${name}` || item.startsWith(`--${name}=`))
  if (index === -1) return fallback
  const hit = args[index]
  if (hit !== `--${name}`) return hit.slice(name.length + 3)
  // `--out xxx` 这种空格写法也要支持；true 只留给真正的开关。
  const next = args[index + 1]
  if (!next || next.startsWith('--')) return true
  return next
}
const notes = args
  .filter((item) => item.startsWith('--note='))
  .map((item) => item.slice('--note='.length).trim())
  .filter(Boolean)
const notesArg = flag('notes', '')
if (notesArg && notesArg !== true) {
  notes.push(...String(notesArg).split(/[|\n]/).map((item) => item.trim()).filter(Boolean))
}
if (!notes.length) {
  const log = spawnSync('git', ['log', '-1', '--pretty=%s'], { cwd: root, encoding: 'utf8' })
  notes.push(log.status === 0 ? String(log.stdout).trim() : '本版本包含若干修复与改进。')
}

const channel = UPDATE_CHANNELS[flag('channel', 'stable')] ? flag('channel', 'stable') : 'stable'
const manifestName = UPDATE_CHANNELS[channel]
const skipBuild = args.includes('--skip-build')
const releaseDir = path.resolve(root, String(flag('release-dir', 'release')))
const outDir = path.resolve(root, String(flag('out', 'release/updates')))
const releaseArchs = (() => {
  const targets = pkg.build?.mac?.target
  const dmg = Array.isArray(targets) ? targets.find((item) => item?.target === 'dmg') : null
  const configured = Array.isArray(dmg?.arch) ? dmg.arch : typeof dmg?.arch === 'string' ? [dmg.arch] : []
  const archs = configured.filter((item) => item === 'arm64' || item === 'x64')
  return archs.length ? [...new Set(archs)] : ['arm64', 'x64']
})()
// 默认用 App 里内置的更新地址，换托管时用 --feed-url 覆盖。
const feedUrl = String(flag('feed-url', DEFAULT_UPDATE_FEED)).trim().replace(/\/+$/, '')
// 下载页就是这个目录下的 index.html，由本脚本生成。
const pageUrl = String(flag('page-url', feedUrl ? `${feedUrl}/` : '')).trim()
// 安装包可以放到 CDN / 对象存储，清单仍留在自己的小服务器上：
//   --download-base=https://cdn.example.com/stepframe
const downloadBase = String(flag('download-base', feedUrl)).trim().replace(/\/+$/, '')
const keyFile = path.resolve(
  String(
    process.env.STEPFRAME_UPDATE_KEY ||
      path.join(os.homedir(), 'stepframe-deploy', 'keys', 'private.pem'),
  ),
)

if (!feedUrl) {
  console.error('缺少 --feed-url：安装包下载地址需要拼在清单里。')
  console.error('例如：npm run release -- --feed-url=https://updates.example.com/stepframe')
  process.exit(1)
}
if (!/^https?:\/\//.test(feedUrl)) {
  console.error('--feed-url 需要 http(s):// 开头。')
  process.exit(1)
}
if (!/^https?:\/\//.test(downloadBase)) {
  console.error('--download-base 需要 http(s):// 开头。')
  process.exit(1)
}

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

function dmgPath(arch) {
  return path.join(releaseDir, `Stepframe-${version}-${arch}.dmg`)
}

const missing = releaseArchs.filter((arch) => !fs.existsSync(dmgPath(arch)))
if (skipBuild) {
  if (missing.length) {
    fail(
      `找不到安装包：${dmgPath(missing[0])}。先跑 npm run app:dmg，或去掉 --skip-build。`,
    )
  }
  console.log('▶ 跳过打包，复用 release/ 里现有的 DMG（--skip-build）…')
} else {
  // 默认总重新打包：源码改过之后复用旧 DMG 会把过期安装包签进清单。
  console.log(`▶ 打包 ${releaseArchs.join(' + ')} 的 DMG（npm run app:dmg）…`)
  const build = spawnSync('npm', ['run', 'app:dmg'], { cwd: root, stdio: 'inherit' })
  if (build.status !== 0) fail('打包失败，先解决构建错误再发布。')
  const still = releaseArchs.filter((arch) => !fs.existsSync(dmgPath(arch)))
  if (still.length) fail('打包结束后仍找不到两个 DMG，检查 electron-builder 的输出目录。')
}

function sha256(file) {
  const hash = crypto.createHash('sha256')
  const fd = fs.openSync(file, 'r')
  const buffer = Buffer.alloc(1024 * 1024)
  try {
    let read = 0
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, read))
    }
  } finally {
    fs.closeSync(fd)
  }
  return hash.digest('hex')
}

const downloads = {}
for (const arch of releaseArchs) {
  const file = dmgPath(arch)
  const name = path.basename(file)
  const size = fs.statSync(file).size
  console.log(`· ${name}（${(size / 1024 / 1024).toFixed(0)} MB）`)
  downloads[arch] = {
    url: `${downloadBase}/${encodeURIComponent(name)}`,
    size,
    sha256: sha256(file),
  }
}

const manifest = {
  version,
  channel,
  publishedAt: new Date().toISOString(),
  minSystemVersion,
  notes,
  ...(pageUrl ? { pageUrl } : {}),
  downloads,
}
const body = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)

if (!fs.existsSync(keyFile)) {
  fail(
    `找不到签名私钥：${keyFile}\n` +
      '先在 ~/stepframe-deploy 里执行 ./make-key.mjs 生成并备份，或用 STEPFRAME_UPDATE_KEY 指定路径。',
  )
}
const privateKey = crypto.createPrivateKey(fs.readFileSync(keyFile))
const signature = crypto.sign(null, body, privateKey).toString('base64')

const publicKeyBase64 = String(process.env.STEPFRAME_UPDATE_PUBLIC_KEY || UPDATE_PUBLIC_KEY).trim()
if (publicKeyBase64) {
  const publicKey = crypto.createPublicKey({
    key: Buffer.from(publicKeyBase64, 'base64'),
    format: 'der',
    type: 'spki',
  })
  if (!crypto.verify(null, body, publicKey, Buffer.from(signature, 'base64'))) {
    fail('签名自检失败：updateConfig.mjs 里的公钥和这把私钥不是一对。')
  }
  console.log('✓ 签名与 App 内置公钥匹配')
} else {
  console.log('! App 里还没有内置公钥，客户端会拒绝这份清单（先按 make-key.mjs 的提示填公钥）')
}

fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, manifestName), body)
fs.writeFileSync(path.join(outDir, `${manifestName}.sig`), `${signature}\n`)

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char])

const sizeText = (bytes) => `${(bytes / 1024 / 1024).toFixed(0)} MB`
const archMeta = [
  { key: 'arm64', label: 'Apple Silicon', hint: 'M1 / M2 / M3 / M4 及之后' },
  { key: 'x64', label: 'Intel', hint: 'Intel 芯片的 Mac' },
].filter((item) => releaseArchs.includes(item.key))

/** 下载页：用户点「去下载」时在系统浏览器里打开的就是它。 */
const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>步帧 Stepframe ${escapeHtml(version)} 下载</title>
    <style>
      :root { color-scheme: light; }
      * { box-sizing: border-box; }
      body {
        margin: 0; min-height: 100vh; display: grid; place-items: center;
        padding: 48px 20px; background: #f7f3ec; color: #2f2a24;
        font: 15px/1.65 -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Helvetica Neue', sans-serif;
      }
      main { width: min(640px, 100%); }
      h1 { margin: 0 0 6px; font-size: 30px; font-weight: 500; letter-spacing: -0.01em; }
      .meta { margin: 0 0 26px; color: #7c7266; font-size: 13px; }
      .card {
        padding: 22px 24px; border: 1px solid #e3d9cb; border-radius: 16px; background: #fffdf9;
        box-shadow: 0 12px 30px rgba(63, 47, 32, 0.07);
      }
      ul { margin: 0 0 20px; padding-left: 18px; color: #524a40; font-size: 14px; }
      li + li { margin-top: 6px; }
      .row {
        display: flex; align-items: center; justify-content: space-between; gap: 14px;
        padding: 14px 0; border-top: 1px solid #efe7db;
      }
      .row:first-of-type { border-top: 0; }
      .row strong { display: block; font-size: 14px; }
      .row small { color: #8a7f71; font-size: 12px; }
      a.btn {
        flex: none; display: inline-block; padding: 9px 18px; border-radius: 999px;
        background: #b4553a; color: #fff; text-decoration: none; font-size: 13px;
      }
      a.btn:hover { background: #9d4630; }
      footer { margin-top: 22px; color: #8a7f71; font-size: 12px; line-height: 1.8; }
      code { font-family: 'SFMono-Regular', Menlo, monospace; font-size: 11px; }
    </style>
  </head>
  <body>
    <main>
      <h1>步帧 Stepframe ${escapeHtml(version)}</h1>
      <p class="meta">
        ${escapeHtml(channel === 'beta' ? '测试版通道' : '稳定版')} ·
        ${escapeHtml(manifest.publishedAt.slice(0, 10))} ·
        需要 macOS ${escapeHtml(minSystemVersion)} 或更高
      </p>
      <div class="card">
        ${manifest.notes.length ? `<ul>${manifest.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>` : ''}
        ${archMeta
          .map(({ key, label, hint }) => {
            const item = downloads[key]
            if (!item) return ''
            return `<div class="row">
          <div>
            <strong>${label} 版</strong>
            <small>${hint} · ${sizeText(item.size)}</small>
          </div>
          <a class="btn" href="${escapeHtml(item.url)}">下载 DMG</a>
        </div>`
          })
          .join('')}
      </div>
      <footer>
        下载后把 Stepframe 拖进「应用程序」即可覆盖旧版，工程和素材都在本机数据目录里，不会被覆盖。<br />
        <span>不确定自己的芯片？点左上角苹果菜单 → 关于本机 →「芯片」一栏。</span>
      </footer>
    </main>
  </body>
</html>
`

if (pageUrl === `${feedUrl}/`) fs.writeFileSync(path.join(outDir, 'index.html'), html)

fs.writeFileSync(
  path.join(outDir, 'README.txt'),
  [
    `Stepframe ${version}（${channel}）更新清单`,
    '',
    '上传到更新地址根目录：',
    `  1. ${manifestName}`,
    `  2. ${manifestName}.sig`,
    '  3. index.html（下载页，可直接发给用户）',
    ...releaseArchs.map((arch, index) => `  ${index + 4}. ${path.basename(dmgPath(arch))}`),
    '',
    `更新地址（App → 设置 → 软件更新）：${feedUrl}`,
    ...(downloadBase === feedUrl ? [] : [`安装包地址（CDN）：${downloadBase}`]),
    `最低系统：macOS ${minSystemVersion}`,
    '',
    '清单用 ed25519 签名；App 内置公钥校验不过就不会提示更新。',
  ].join('\n'),
)

console.log(`\n✓ 清单已生成：${path.join(outDir, manifestName)}`)
console.log(`  签名：${path.join(outDir, `${manifestName}.sig`)}`)
console.log('\n把清单文件和下载页上传到：')
console.log(`  ${feedUrl}`)
console.log(`把 ${releaseArchs.length} 个 DMG 上传到：`)
console.log(`  ${downloadBase}`)
if (downloadBase === feedUrl) console.log('（同一个目录即可）')

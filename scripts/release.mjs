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
 *   小机器上行带宽不够时，把安装包丢到对象存储 / CDN，清单继续走自己的服务器。
 *
 *   只重签清单（安装包已经打好，可指定任意 release 目录）：
 *   npm run release -- --skip-build --release-dir=release/build-1.2.0 ...
 *
 * 产物在 release/updates/，把里面的文件和安装包一起上传到清单里写的目录即可。
 * 签名私钥见 ~/stepframe-deploy（部署目录，不在项目里）。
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
const allowUnsigned = args.includes('--allow-unsigned')
const releaseDir = path.resolve(root, String(flag('release-dir', 'release')))
const outDir = path.resolve(root, String(flag('out', 'release/updates')))
const verifySigningScript = path.join(root, 'scripts', 'verify-signing.mjs')

function verifySigning(dir) {
  const verify = spawnSync(process.execPath, [verifySigningScript, `--release-dir=${dir}`], {
    cwd: root,
    stdio: 'inherit',
  })
  if (verify.status !== 0) {
    fail(
      '安装包签名校验未通过。正式发布需要 macOS Developer ID 签名 + 公证和 Windows Authenticode 签名；' +
        '仅内部测试时可加 --allow-unsigned。',
    )
  }
}

const configuredArchs = (targets, targetName, fallback) => {
  const entry = Array.isArray(targets) ? targets.find((item) => item?.target === targetName) : null
  const configured = Array.isArray(entry?.arch) ? entry.arch : typeof entry?.arch === 'string' ? [entry.arch] : []
  const archs = configured.filter((item) => item === 'arm64' || item === 'x64')
  return archs.length ? [...new Set(archs)] : fallback
}
const releaseMacArchs = configuredArchs(pkg.build?.mac?.target, 'dmg', ['arm64', 'x64'])
const releaseWinArchs = configuredArchs(pkg.build?.win?.target, 'nsis', ['x64']).filter((arch) => arch === 'x64')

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

const targets = [
  ...releaseMacArchs.map((arch) => ({
    key: arch,
    platform: 'darwin',
    arch,
    ext: 'dmg',
    file: path.join(releaseDir, `Stepframe-${version}-${arch}.dmg`),
    label: arch === 'arm64' ? 'Apple Silicon' : 'Intel',
    hint: arch === 'arm64' ? 'M1 / M2 / M3 / M4 及之后' : 'Intel 芯片的 Mac',
    button: '下载 DMG',
  })),
  ...releaseWinArchs.map((arch) => ({
    key: `win32-${arch}`,
    platform: 'win32',
    arch,
    ext: 'exe',
    file: path.join(releaseDir, `Stepframe-${version}-${arch}.exe`),
    label: 'Windows',
    hint: 'Windows 10 / 11（64 位）',
    button: '下载安装包',
  })),
]
if (!targets.length) fail('package.json 里没有可发布的 macOS / Windows 目标。')

const missing = targets.filter((target) => !fs.existsSync(target.file))
if (skipBuild) {
  if (missing.length) {
    fail(
      `找不到安装包：${missing[0].file}。先跑 npm run app:all，或去掉 --skip-build。`,
    )
  }
  console.log('▶ 跳过打包，复用 release 目录里现有的安装包（--skip-build）…')
} else {
  // 默认总重新打包：源码改过之后复用旧安装包会把过期安装包签进清单。
  const script = releaseWinArchs.length ? 'app:all' : 'app:dmg'
  console.log(`▶ 打包 ${targets.map((target) => target.key).join(' + ')}（npm run ${script}）…`)
  const build = spawnSync('npm', ['run', script], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      STEPFRAME_REQUIRE_SIGNING: allowUnsigned ? '0' : '1',
    },
  })
  if (build.status !== 0) fail('打包失败，先解决构建错误再发布。')
  const still = targets.filter((target) => !fs.existsSync(target.file))
  if (still.length) fail(`打包结束后仍找不到安装包：${still[0].file}，检查 electron-builder 的输出目录。`)
}

if (allowUnsigned) {
  console.log('! 已指定 --allow-unsigned：跳过安装包签名校验（仅限内部测试，用户下载会看到安全提示）')
} else {
  console.log('▶ 校验三平台安装包签名与公证…')
  verifySigning(releaseDir)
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
for (const target of targets) {
  const name = path.basename(target.file)
  const size = fs.statSync(target.file).size
  console.log(`· ${name}（${(size / 1024 / 1024).toFixed(0)} MB）`)
  downloads[target.key] = {
    url: `${downloadBase}/${encodeURIComponent(name)}`,
    size,
    sha256: sha256(target.file),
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
const platformNotes = [
  ...(releaseMacArchs.length ? [`需要 macOS ${minSystemVersion} 或更高`] : []),
  ...(releaseWinArchs.length ? ['Windows 10 / 11（64 位）'] : []),
].join(' · ')

const macTargets = targets.filter((target) => target.platform === 'darwin')
const winTargets = targets.filter((target) => target.platform === 'win32')
const macChoices = macTargets
  .map(({ key, arch, hint }) => {
    const item = downloads[key]
    if (!item) return ''
    const title = arch === 'arm64' ? 'Apple Silicon（M 系列芯片）' : 'Intel 芯片'
    return `<a class="option" href="${escapeHtml(item.url)}">
              <span>
                <strong>${escapeHtml(title)}</strong>
                <small>${escapeHtml(hint)} · ${sizeText(item.size)}</small>
              </span>
              <span class="go">下载 DMG</span>
            </a>`
  })
  .filter(Boolean)
  .join('\n            ')

const macSection = macChoices
  ? `<section class="platform">
        <div class="platform-head">
          <div>
            <h2>macOS</h2>
            <p>macOS ${escapeHtml(minSystemVersion)} 或更高</p>
          </div>
          <span class="badge">DMG</span>
        </div>
        <details class="mac-picker">
          <summary class="btn">下载 macOS 版<span class="chevron" aria-hidden="true">▾</span></summary>
          <div class="options">
            <p class="options-title">请选择你的 Mac 芯片类型：</p>
            ${macChoices}
          </div>
        </details>
      </section>`
  : ''

const winSection = winTargets
  .map(({ key }) => {
    const item = downloads[key]
    if (!item) return ''
    return `<section class="platform">
        <div class="platform-head">
          <div>
            <h2>Windows</h2>
            <p>Windows 10 / 11（64 位） · ${sizeText(item.size)}</p>
          </div>
          <span class="badge">EXE</span>
        </div>
        <a class="btn" href="${escapeHtml(item.url)}">下载 Windows 版</a>
      </section>`
  })
  .filter(Boolean)
  .join('\n      ')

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
      .meta { margin: 0 0 22px; color: #7c7266; font-size: 13px; }
      .notes {
        margin: 0 0 18px; padding: 14px 18px 14px 34px; border: 1px solid #e3d9cb;
        border-radius: 14px; background: #fffdf9; color: #524a40; font-size: 14px;
      }
      .notes li + li { margin-top: 6px; }
      .platforms { display: grid; gap: 14px; }
      .platform {
        padding: 20px 22px; border: 1px solid #e3d9cb; border-radius: 16px; background: #fffdf9;
        box-shadow: 0 12px 30px rgba(63, 47, 32, 0.07);
      }
      .platform-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; margin-bottom: 14px; }
      .platform h2 { margin: 0 0 2px; font-size: 18px; font-weight: 600; }
      .platform-head p { margin: 0; color: #8a7f71; font-size: 12px; }
      .badge {
        flex: none; padding: 3px 9px; border-radius: 999px; background: #f1e8da;
        color: #7c6b56; font-size: 11px; font-weight: 600; letter-spacing: 0.04em;
      }
      .btn {
        display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%;
        padding: 11px 18px; border-radius: 12px; background: #b4553a; color: #fff;
        text-decoration: none; font-size: 14px; font-weight: 500; cursor: pointer;
        list-style: none; user-select: none;
      }
      .btn:hover { background: #9d4630; }
      .btn::-webkit-details-marker { display: none; }
      .chevron { font-size: 12px; transition: transform 0.15s ease; }
      details[open] .chevron { transform: rotate(180deg); }
      .options { margin-top: 14px; padding-top: 12px; border-top: 1px solid #efe7db; display: grid; gap: 8px; }
      .options-title { margin: 0 0 2px; color: #7c7266; font-size: 12px; }
      .option {
        display: flex; align-items: center; justify-content: space-between; gap: 12px;
        padding: 12px 14px; border: 1px solid #e8dfd2; border-radius: 12px;
        background: #fffaf3; color: inherit; text-decoration: none;
      }
      .option:hover { border-color: #c98b76; background: #fff5ec; }
      .option strong { display: block; font-size: 14px; }
      .option small { color: #8a7f71; font-size: 12px; }
      .option .go { flex: none; color: #b4553a; font-size: 13px; font-weight: 600; }
      footer { margin-top: 22px; color: #8a7f71; font-size: 12px; line-height: 1.8; }
    </style>
  </head>
  <body>
    <main>
      <h1>步帧 Stepframe ${escapeHtml(version)}</h1>
      <p class="meta">
        ${escapeHtml(channel === 'beta' ? '测试版通道' : '稳定版')} ·
        ${escapeHtml(manifest.publishedAt.slice(0, 10))} ·
        ${escapeHtml(platformNotes)}
      </p>
      ${manifest.notes.length ? `<ul class="notes">${manifest.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>` : ''}
      <div class="platforms">
        ${[macSection, winSection].filter(Boolean).join('\n      ')}
      </div>
      <footer>
        macOS 下载后把 Stepframe 拖进「应用程序」即可覆盖旧版；Windows 运行安装程序按提示安装。<br />
        工程和素材都在本机数据目录里，不会被覆盖。<br />
        <span>不确定 Mac 芯片？点左上角苹果菜单 → 关于本机 →「芯片」一栏：显示 Apple M 开头选 Apple Silicon，显示 Intel 选 Intel。</span>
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
    ...targets.map((target, index) => `  ${index + 4}. ${path.basename(target.file)}`),
    '',
    `更新地址（App → 设置 → 软件更新）：${feedUrl}`,
    ...(downloadBase === feedUrl ? [] : [`安装包地址（CDN）：${downloadBase}`]),
    ...(releaseMacArchs.length ? [`macOS 最低系统：${minSystemVersion}`] : []),
    ...(releaseWinArchs.length ? ['Windows：Windows 10 / 11（64 位）'] : []),
    '',
    '清单用 ed25519 签名；App 内置公钥校验不过就不会提示更新。',
  ].join('\n'),
)

console.log(`\n✓ 清单已生成：${path.join(outDir, manifestName)}`)
console.log(`  签名：${path.join(outDir, `${manifestName}.sig`)}`)
console.log('\n把清单文件和下载页上传到：')
console.log(`  ${feedUrl}`)
console.log(`把 ${targets.length} 个安装包上传到：`)
console.log(`  ${downloadBase}`)
if (downloadBase === feedUrl) console.log('（同一个目录即可）')

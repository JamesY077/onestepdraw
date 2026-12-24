#!/usr/bin/env node
/**
 * 打安装包 + 生成更新清单（latest.json / latest.json.sig）。
 *
 *   npm run release -- --feed-url=https://updates.example.com/stepframe \
 *                     --download-base=https://cdn.example.com/stepframe/1.2.0 \
 *                     --page-url=https://example.com/download \
 *                     --note="新增…" --note="修复…"
 *
 *   --download-base 只管「安装包放哪」：清单仍留在 feed-url，下载入口是官网首页。
 *   小机器上行带宽不够时，把安装包丢到对象存储 / CDN，清单继续走自己的服务器。
 *
 *   只重签清单（安装包已经打好，可指定任意 release 目录）：
 *   npm run release -- --skip-build --release-dir=release/build-1.2.0 ...
 *
 * 产物在 release/updates/（可用 --out 指定），把里面的清单上传到清单里写的目录、
 * 安装包上传到 download-base。App 会自动下载安装包并校验，下载完成后提示是否安装；
 * --note 写进清单的 notes，会同时作为「更新公告」在安装前与升级后首次启动时展示。
 * 官网首页（landing/ 部署后的页面）仍是唯一手动下载入口。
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

// STEPFRAME_RELEASE_ROOT 仅用于回归测试：只替换 release/ 所在目录，不改动真实产物。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const releaseRootBase = process.env.STEPFRAME_RELEASE_ROOT
  ? path.resolve(process.env.STEPFRAME_RELEASE_ROOT)
  : path.join(root, 'release')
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
// 每个版本固定用隔离目录 release/build-<version> 与 release/updates-<version>；
// 默认不再落到 release/ 根目录，避免不同版本的安装包、清单混在一起。
const releaseDir = path.resolve(root, String(flag('release-dir', path.join(releaseRootBase, `build-${version}`))))
const outDir = path.resolve(root, String(flag('out', path.join(releaseRootBase, `updates-${version}`))))
const verifySigningScript = path.join(root, 'scripts', 'verify-signing.mjs')
const pruneOldReleases = process.env.STEPFRAME_KEEP_OLD_RELEASES !== '1' && !args.includes('--keep-old-releases')
const releaseRoot = releaseRootBase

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
// App 里点「去下载」时打开官网首页的下载区，不再单独生成下载页。
const defaultPageUrl = feedUrl
  ? (() => {
      try {
        return new URL('/', feedUrl).href
      } catch {
        return `${feedUrl}/`
      }
    })()
  : ''
const pageUrl = String(flag('page-url', defaultPageUrl)).trim()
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

// 约定：每个版本上线前都重新扫描模板库并登记清单；--skip-build 只重签已有安装包时
// 至少跑只读体检，避免把过期清单或坏资源签进版本。
function scanTemplateLibrary() {
  const audit = spawnSync(process.execPath, [path.join(root, 'scripts', 'audit-templates.mjs')], {
    cwd: root,
    stdio: 'inherit',
  })
  if (audit.status !== 0) fail('模板库体检未通过，先修复模板 / 转场 / 音效资源再发布。')
  if (skipBuild) {
    console.log('▶ 跳过打包，沿用现有模板库清单（仅执行只读模板体检）…')
    return
  }
  console.log('▶ 发版前扫描并更新模板库清单（scripts/update-template-library.mjs --scan）…')
  const scan = spawnSync(
    process.execPath,
    [
      path.join(root, 'scripts', 'update-template-library.mjs'),
      `--release=${version}`,
      '--scan',
    ],
    { cwd: root, stdio: 'inherit' },
  )
  if (scan.status !== 0) fail('模板库扫描 / 清单更新失败，先解决后再发布。')
}

scanTemplateLibrary()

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
      // 与 --release-dir 保持一致，产物落在同一个隔离目录里。
      STEPFRAME_OUTPUT_DIR: releaseDir,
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

fs.writeFileSync(
  path.join(outDir, 'README.txt'),
  [
    `Stepframe ${version}（${channel}）更新清单`,
    '',
    '上传到更新地址根目录：',
    `  1. ${manifestName}`,
    `  2. ${manifestName}.sig`,
    ...targets.map((target, index) => `  ${index + 3}. ${path.basename(target.file)}`),
    '',
    `更新地址（App → 设置 → 软件更新）：${feedUrl}`,
    ...(downloadBase === feedUrl ? [] : [`安装包地址（CDN）：${downloadBase}`]),
    ...(releaseMacArchs.length ? [`macOS 最低系统：${minSystemVersion}`] : []),
    ...(releaseWinArchs.length ? ['Windows：Windows 10 / 11（64 位）'] : []),
    '',
    '安装包放到 downloads 里对应的地址即可；App 会自动下载并校验，下载完成后提示是否安装。',
    '清单里的 notes 会在安装前与升级后首次启动时作为「更新公告」展示。',
    '清单用 ed25519 签名；App 内置公钥校验不过就不会提示更新。',
  ].join('\n'),
)

/**
 * 只保留当前版本的 release/build-<version>、release/updates-<version> 与本次打包生成的旧格式
 * 根目录安装包，清掉历史版本目录和旧版安装包；release/ 根目录的清单/其他非版本目录不动。
 */
function pruneOldReleaseArtifacts() {
  if (!pruneOldReleases) {
    console.log('· 保留历史版本产物（--keep-old-releases）')
    return
  }
  if (!fs.existsSync(releaseRoot)) return
  const keepNames = new Set([
    `build-${version}`,
    `updates-${version}`,
    path.basename(releaseDir),
    path.basename(outDir),
  ])
  // 只有本次直接输出到 release/ 根目录的当前版本安装包才保留；根目录旧格式的同版本副本也清掉。
  const currentArtifacts = new Set(
    targets
      .filter((target) => path.dirname(target.file) === releaseRoot)
      .map((target) => path.basename(target.file)),
  )
  let removed = 0
  // 安装包已经生成并校验完毕，当前版本构建目录里的解包 App（mac/、mac-arm64/、win-unpacked/）
  // 只是打包中间产物，清掉它们避免本机 Spotlight / 磁盘里出现多份同名 App。
  const unpackedNames = ['mac', 'mac-arm64', 'win-unpacked', 'linux-unpacked']
  if (fs.existsSync(releaseDir)) {
    for (const name of unpackedNames) {
      const unpacked = path.join(releaseDir, name)
      if (fs.existsSync(unpacked)) {
        fs.rmSync(unpacked, { recursive: true, force: true })
        removed += 1
      }
    }
  }
  for (const entry of fs.readdirSync(releaseRoot, { withFileTypes: true })) {
    const name = entry.name
    const full = path.join(releaseRoot, name)
    if (keepNames.has(name)) continue
    let remove = false
    if (entry.isDirectory()) {
      // 旧版本构建目录、旧清单目录；根目录 mac/ mac-arm64/ win-unpacked/ 是 electron-builder 输出。
      remove = /^(?:build-|updates-)/.test(name) || unpackedNames.includes(name)
    } else {
      // 根目录旧安装包及 blockmap / yml 等打包附带文件；当前版本本次生成的产物保留。
      remove = /\.(?:dmg|exe|blockmap|zip|AppImage|deb|rpm)$/i.test(name) ||
        ['builder-debug.yml', 'builder-effective-config.yaml', 'latest-linux.yml'].includes(name)
    }
    if (remove && !currentArtifacts.has(name)) {
      fs.rmSync(full, { recursive: true, force: true })
      removed += 1
    }
  }
  if (removed) console.log(`· 已清理 ${removed} 个历史版本产物，只保留 ${version} 的发布产物`)
}

pruneOldReleaseArtifacts()

console.log(`\n✓ 清单已生成：${path.join(outDir, manifestName)}`)
console.log(`  签名：${path.join(outDir, `${manifestName}.sig`)}`)
console.log('\n把清单文件上传到：')
console.log(`  ${feedUrl}`)
console.log(`把 ${targets.length} 个安装包上传到：`)
console.log(`  ${downloadBase}`)
if (downloadBase === feedUrl) console.log('（同一个目录即可）')

/**
 * 打包前把渲染引擎需要的本机运行时固定到 .runtime/。
 *
 * 为什么需要它：Stepframe 的界面跑在 Electron 里，但导出 MP4 时要靠
 * HyperFrames 驱动一个真正的无头 Chromium 逐帧出图。官方 CLI 默认在
 * 首次渲染时把 chrome-headless-shell 下载到 ~/.cache，用户装完 App
 * 再等 200MB 下载、离线还导不出来。这里在构建阶段取到官方锁定的版本，
 * 由 electron-builder 一起塞进 Resources/。
 *
 * macOS 同时准备 Apple Silicon（arm64）与 Intel（x64）两套：
 *   .runtime/chromium/<arch>/      无头 Chromium
 *   .runtime/ffmpeg/<arch>/        ffmpeg + ffprobe
 *   .runtime/compositor/<arch>/    Remotion 合成器（含它自带的 ffmpeg）
 * 打包时按 ${arch} 只带当前目标架构，安装包体积不会翻倍。
 *
 *   npm run prepare:runtime                    # arm64 + x64（首次下载较多，之后秒过）
 *   npm run prepare:runtime -- --arch=arm64    # 只准备本机架构
 *   npm run prepare:runtime -- --force
 *   STEPFRAME_CHROME_DIR=/path/to/chrome-headless-shell npm run prepare:runtime
 *   STEPFRAME_FFMPEG_DIR=/path/to/dir npm run prepare:runtime
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const cli = path.join(root, 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs')
// 目录名故意不叫 chrome-headless-shell：与可执行文件同名时 codesign 会把
// 可执行文件当成 bundle，去校验同目录的 .pak，App 签名会直接失败。
const runtimeDir = path.join(root, '.runtime')
const chromiumRoot = path.join(runtimeDir, 'chromium')
const ffmpegRoot = path.join(runtimeDir, 'ffmpeg')
const compositorRoot = path.join(runtimeDir, 'compositor')
const cacheRoot = path.join(runtimeDir, 'cache')
const binaryName = process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'
const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
const ffprobeName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
const force = process.argv.includes('--force')

function fail(message) {
  console.error(`[prepare-runtime] ${message}`)
  process.exit(1)
}

function log(message) {
  console.log(`[prepare-runtime] ${message}`)
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  if (result.error) throw new Error(`${command} 无法执行：${result.error.message}`)
  if (result.status !== 0) {
    throw new Error(`${command} 失败（${result.status}）：\n${(result.stderr || result.stdout || '').slice(-3000)}`)
  }
  return String(result.stdout || '')
}

/**
 * 目标架构。macOS 默认两套都准备，其他平台只准备本机。
 * 统一的目录名：arm64 / x64（与 electron-builder 的 ${arch} 一致）。
 */
function resolveArchs() {
  const arg = process.argv.find((item) => item.startsWith('--arch='))
  const raw = String(arg ? arg.slice('--arch='.length) : process.env.STEPFRAME_ARCHS || '').trim()
  const allowed = process.platform === 'darwin' ? ['arm64', 'x64'] : [process.arch]
  if (!raw) return allowed
  const wanted = raw.split(',').map((item) => item.trim()).filter(Boolean)
  const invalid = wanted.filter((arch) => !allowed.includes(arch))
  if (invalid.length) fail(`不支持的架构：${invalid.join(', ')}（可选：${allowed.join(', ')}）`)
  return [...new Set(wanted)]
}

const archs = resolveArchs()

if (!fs.existsSync(cli)) fail('缺少 node_modules/hyperframes，请先执行 npm install。')
if (!fs.existsSync(path.join(root, 'node_modules', 'gsap', 'dist', 'gsap.min.js'))) {
  fail('缺少 node_modules/gsap，动效工程会无法离线预览，请先执行 npm install。')
}

/** 调官方 CLI 解析/安装浏览器，避免和 CLI 自己锁定的版本脱节。 */
function resolveHostBrowser() {
  const fromEnv = String(process.env.STEPFRAME_CHROME_DIR || '').trim()
  if (fromEnv) {
    const candidate = path.join(fromEnv, binaryName)
    if (!fs.existsSync(candidate)) fail(`STEPFRAME_CHROME_DIR 里没有 ${binaryName}：${fromEnv}`)
    return candidate
  }

  // 不要在构建时继承开发机已有的浏览器覆盖，否则可能把旧版本打进安装包。
  const env = { ...process.env }
  delete env.HYPERFRAMES_BROWSER_PATH
  delete env.PRODUCER_HEADLESS_SHELL_PATH

  const ensure = spawnSync(process.execPath, [cli, 'browser', 'ensure'], {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 30 * 60 * 1000,
  })
  if (ensure.status !== 0) {
    fail(`准备 chrome-headless-shell 失败：\n${(ensure.stderr || ensure.stdout || '').slice(-4000)}`)
  }

  const resolved = spawnSync(process.execPath, [cli, 'browser', 'path'], {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 60_000,
  })
  const binary = String(resolved.stdout || '').trim().split('\n').filter(Boolean).pop() || ''
  if (resolved.status !== 0 || !binary || !fs.existsSync(binary)) {
    fail(`无法定位 chrome-headless-shell：\n${(resolved.stdout || resolved.stderr || '').slice(-2000)}`)
  }
  return binary
}

/** 与 HyperFrames 锁定的 chrome-headless-shell 版本保持一致（版本号写在它的 dist 里）。 */
function pinnedChromeVersion() {
  const dist = path.join(root, 'node_modules', 'hyperframes', 'dist')
  if (!fs.existsSync(dist)) return ''
  for (const file of fs.readdirSync(dist)) {
    if (!file.endsWith('.js')) continue
    const source = fs.readFileSync(path.join(dist, file), 'utf8')
    const match = source.match(/var CHROME_VERSION = "([\d.]+)"/)
    if (match) return match[1]
  }
  return ''
}

/**
 * macOS 上给随包的二进制做 ad-hoc 签名。
 *
 * chrome-headless-shell 从官方包解出来时是 linker-signed，资源信封和文件
 * 对不上；外层 App 做 ad-hoc 签名时会因为它直接失败（code has no resources
 * but signature indicates they must be present）。重签一次就能通过校验，
 * 也让安装包在别的 Mac 上不会显示「已损坏」。
 */
function adhocSign(file) {
  if (process.platform !== 'darwin') return
  if (!fs.existsSync(file)) return
  // Chrome for Testing 的二进制带的是 linker 签名 + 资源信封，直接重签会被
  // codesign 当成 bundle，要求同目录的 .pak 也有签名而失败。先摘掉旧签名，
  // 变成普通可执行文件后再做 ad-hoc 签名。
  spawnSync('codesign', ['--remove-signature', file], { encoding: 'utf8' })
  const signed = spawnSync('codesign', ['--force', '--sign', '-', '--timestamp=none', file], {
    encoding: 'utf8',
  })
  if (signed.status !== 0) {
    fail(`ad-hoc 签名失败：${file}\n${(signed.stderr || signed.stdout || '').slice(-2000)}`)
  }
  const verified = spawnSync('codesign', ['--verify', '--verbose=2', file], { encoding: 'utf8' })
  if (verified.status !== 0) {
    fail(`ad-hoc 签名校验失败：${file}\n${(verified.stderr || verified.stdout || '').slice(-2000)}`)
  }
}

/** 读 Mach-O 架构，防止把 arm64 的运行时塞进 Intel 安装包。 */
function binaryArchs(file) {
  if (process.platform !== 'darwin') return []
  const result = spawnSync('lipo', ['-archs', file], { encoding: 'utf8' })
  return result.status === 0 ? String(result.stdout || '').trim().split(/\s+/).filter(Boolean) : []
}

function assertArch(file, arch) {
  if (process.platform !== 'darwin') return
  const expected = arch === 'x64' ? 'x86_64' : arch
  const actual = binaryArchs(file)
  if (!actual.includes(expected)) {
    fail(`${file} 的架构是 ${actual.join(' + ') || '未知'}，不是 ${expected}`)
  }
}

async function copyTree(from, to) {
  fs.rmSync(to, { recursive: true, force: true })
  ensureDir(to)
  fs.cpSync(from, to, { recursive: true, dereference: true })
}

/**
 * 直接取 npm 包的内嵌二进制，不走 `npm pack`：
 * npm 在部分网络下会卡在 registry 协商，而且我们只需要一个文件。
 * 镜像依次尝试（npmmirror 优先，国内更稳）。
 */
const NPM_MIRRORS = [
  process.env.STEPFRAME_NPM_MIRROR,
  'https://registry.npmmirror.com',
  'https://registry.npmjs.org',
].filter(Boolean).map((base) => String(base).replace(/\/$/, ''))

function splitPackageSpec(spec) {
  const index = spec.lastIndexOf('@')
  if (index <= 0) return { name: spec, version: '' }
  return { name: spec.slice(0, index), version: spec.slice(index + 1) }
}

function fetchNpmPackage(spec) {
  const { name, version } = splitPackageSpec(spec)
  if (!version) fail(`需要带明确版本号：${spec}`)
  const bare = name.includes('/') ? name.slice(name.indexOf('/') + 1) : name
  const dir = fs.mkdtempSync(path.join(cacheRoot, 'pkg-'))
  const archive = path.join(dir, 'package.tgz')
  downloadFirst(
    NPM_MIRRORS.map((base) => `${base}/${name}/-/${bare}-${version}.tgz`),
    archive,
  )
  run('tar', ['-xzf', archive, '-C', dir])
  const extracted = path.join(dir, 'package')
  if (!fs.existsSync(extracted)) fail(`npm 包解压后缺少 package/：${spec}`)
  return extracted
}

function download(url, target) {
  ensureDir(path.dirname(target))
  log(`下载 ${url}`)
  const partial = `${target}.part`
  run('curl', ['-fL', '--retry', '3', '--retry-delay', '2', '--connect-timeout', '30', url, '-o', partial])
  fs.renameSync(partial, target)
}

/** 镜像依次尝试：国内网络访问 Google 存储不稳定时用 npmmirror。 */
function downloadFirst(urls, target) {
  let lastError = null
  for (const url of urls) {
    try {
      download(url, target)
      return
    } catch (error) {
      lastError = error
      log(`下载失败，换下一个镜像：${String(error.message).split('\n')[0]}`)
    }
  }
  throw lastError || new Error('没有可用的下载地址')
}

const CHROME_MIRRORS = [
  process.env.STEPFRAME_CHROME_MIRROR,
  'https://cdn.npmmirror.com/binaries',
  'https://storage.googleapis.com/chrome-for-testing-public',
].filter(Boolean).map((base) => String(base).replace(/\/$/, ''))

/**
 * 另一个架构的 Chromium：直接从 Chrome for Testing 的压缩包取。
 * 不用 @puppeteer/browsers 的 install，是因为它没有镜像参数，
 * 国内网络下 Google 存储经常拉不下来。
 */
function downloadChromium(archPackage, buildId) {
  const archive = path.join(cacheRoot, `chrome-headless-shell-${buildId}-mac-${archPackage}.zip`)
  if (force || !fs.existsSync(archive)) {
    downloadFirst(
      CHROME_MIRRORS.map((base) => `${base}/chrome-for-testing/${buildId}/mac-${archPackage}/chrome-headless-shell-mac-${archPackage}.zip`),
      archive,
    )
  }
  const extracted = path.join(cacheRoot, `chrome-headless-shell-${buildId}-mac-${archPackage}`)
  fs.rmSync(extracted, { recursive: true, force: true })
  ensureDir(extracted)
  run('unzip', ['-q', '-o', archive, '-d', extracted])
  const dir = path.join(extracted, `chrome-headless-shell-mac-${archPackage}`)
  if (!fs.existsSync(path.join(dir, binaryName))) fail(`解压后找不到 ${binaryName}：${archive}`)
  return dir
}

async function prepareChromium(archPackage, hostBinary, buildId) {
  const target = path.join(chromiumRoot, archPackage)
  const marker = path.join(target, '.source')
  const desired = `chrome-headless-shell ${buildId} ${archPackage}`
  if (
    !force &&
    fs.existsSync(path.join(target, binaryName)) &&
    fs.existsSync(marker) &&
    fs.readFileSync(marker, 'utf8').trim() === desired
  ) {
    log(`浏览器已就绪：${archPackage}`)
    return
  }

  let sourceDir
  if (archPackage === process.arch) {
    // 本机架构直接复用 CLI 解析出来的目录，尊重 STEPFRAME_CHROME_DIR。
    sourceDir = path.dirname(hostBinary)
  } else {
    sourceDir = downloadChromium(archPackage, buildId)
  }

  log(`复制浏览器 ${archPackage}：${sourceDir} → ${target}`)
  await copyTree(sourceDir, target)
  fs.chmodSync(path.join(target, binaryName), 0o755)
  fs.writeFileSync(marker, `${desired}\n`)
  adhocSign(path.join(target, binaryName))
  assertArch(path.join(target, binaryName), archPackage)
  const size = Number(
    spawnSync('du', ['-sm', target], { encoding: 'utf8' }).stdout?.trim().split(/\s+/)[0] || 0,
  )
  log(`浏览器完成：${archPackage} ${buildId}（${size || '?'} MB）`)
}

/**
 * FFmpeg 随包分发。本机架构用 devDependencies 里的 ffmpeg-static /
 * @ffprobe-installer（安装时就按当前平台下载好）；另一个架构从同一批
 * 上游取对应二进制，保证两个安装包的编码参数一致。
 * 注意：ffmpeg-static 的构建带 x264/libpostproc，属于 GPL 构建，分发前
 * 请确认许可证合规；需要 LGPL 构建时改用 STEPFRAME_FFMPEG_DIR 指定。
 */
function prepareFfmpeg(archPackage) {
  const target = path.join(ffmpegRoot, archPackage)
  const marker = path.join(target, '.source')
  const markerText = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : ''
  const fresh =
    markerText.startsWith(`ffmpeg-static ${ffmpegReleaseTag()}`) ||
    markerText.startsWith('custom ')
  if (
    !force &&
    fs.existsSync(path.join(target, ffmpegName)) &&
    fs.existsSync(path.join(target, ffprobeName)) &&
    fresh &&
    markerText.endsWith(`/ ${archPackage}`)
  ) {
    log(`FFmpeg 已就绪：${archPackage}`)
    return
  }

  const sources = prepareFfmpegSources(archPackage)
  ensureDir(target)
  for (const [name, source] of sources.files) {
    fs.copyFileSync(source, path.join(target, name))
    fs.chmodSync(path.join(target, name), 0o755)
    adhocSign(path.join(target, name))
    assertArch(path.join(target, name), archPackage)
  }
  fs.writeFileSync(marker, `${sources.marker}\n`)
  log(`FFmpeg 完成：${archPackage}`)
}

function ffmpegReleaseTag() {
  return require('ffmpeg-static/package.json')['ffmpeg-static']['binary-release-tag']
}

function prepareFfmpegSources(archPackage) {
  const explicit = String(process.env.STEPFRAME_FFMPEG_DIR || '').trim()
  if (explicit) {
    for (const name of [ffmpegName, ffprobeName]) {
      if (!fs.existsSync(path.join(explicit, name))) fail(`STEPFRAME_FFMPEG_DIR 里没有 ${name}：${explicit}`)
    }
    return {
      files: [[ffmpegName, path.join(explicit, ffmpegName)], [ffprobeName, path.join(explicit, ffprobeName)]],
      marker: `custom ${explicit} / ${archPackage}`,
    }
  }

  // ffmpeg 一律从 ffmpeg-static 的官方二进制取，npm 包只负责下载：
  // 本机装过旧版本时二进制会留在原地，直接复用会和新版本号对不上。
  // 国内优先 npmmirror，GitHub release 只作兜底。
  const tag = ffmpegReleaseTag()
  const archive = path.join(cacheRoot, `ffmpeg-${tag}-darwin-${archPackage}.gz`)
  if (force || !fs.existsSync(archive.replace(/\.gz$/, ''))) {
    const env = String(process.env.STEPFRAME_FFMPEG_MIRROR || '').trim().replace(/\/$/, '')
    const urls = [
      ...(env ? [`${env}/${tag}/ffmpeg-darwin-${archPackage}.gz`] : []),
      `https://cdn.npmmirror.com/binaries/ffmpeg-static/${tag}/ffmpeg-darwin-${archPackage}.gz`,
      `https://github.com/eugeneware/ffmpeg-static/releases/download/${tag}/ffmpeg-darwin-${archPackage}.gz`,
    ]
    downloadFirst(urls, archive)
    run('gunzip', ['-f', archive])
  }
  const ffmpeg = archive.replace(/\.gz$/, '')

  // ffprobe 用 @ffprobe-installer 的平台包（版本由它的可选依赖锁定；
  // 两个架构的包版本略有差异，只用于读时长/分辨率，不影响编码）。
  const ffprobePkg = `@ffprobe-installer/darwin-${archPackage}`
  const ffprobeVersions = require('@ffprobe-installer/ffprobe/package.json').optionalDependencies || {}
  const ffprobeVersion = ffprobeVersions[ffprobePkg]
  if (!ffprobeVersion) fail(`@ffprobe-installer/ffprobe 没有提供 ${ffprobePkg} 的版本`)
  const ffprobeSource = fetchNpmPackage(`${ffprobePkg}@${ffprobeVersion}`)
  const ffprobe = path.join(ffprobeSource, 'ffprobe')
  if (!fs.existsSync(ffmpeg)) fail(`下载后的 FFmpeg 不存在：${ffmpeg}`)
  if (!fs.existsSync(ffprobe)) fail(`${ffprobePkg} 里没有 ffprobe`)
  return {
    files: [[ffmpegName, ffmpeg], [ffprobeName, ffprobe]],
    marker: `ffmpeg-static ${tag} / ffprobe ${ffprobeVersion} / ${archPackage}`,
  }
}

/**
 * Remotion 合成器（Rust 二进制 + 它自带的 ffmpeg/libav）。
 *
 * 它跟着 Remotion 版本走，并且从 4.0.44x 起最低系统被抬到 macOS 15。
 * 这里按架构单独落盘，运行时会通过 binariesDirectory 指过去；
 * 放在 node_modules 之外，npm install 不会把它清掉。
 */
function prepareCompositor(archPackage) {
  const rendererPkg = require('@remotion/renderer/package.json')
  const version = rendererPkg.version
  const target = path.join(compositorRoot, archPackage)
  const marker = path.join(target, '.source')
  const desired = `@remotion/compositor-darwin-${archPackage} ${version}`
  if (
    !force &&
    fs.existsSync(path.join(target, 'remotion')) &&
    fs.existsSync(marker) &&
    fs.readFileSync(marker, 'utf8').trim() === desired
  ) {
    log(`Remotion 合成器已就绪：${archPackage}`)
    return
  }

  let source
  if (archPackage === process.arch) {
    const installed = path.join(root, 'node_modules', '@remotion', `compositor-darwin-${archPackage}`)
    if (!fs.existsSync(installed)) fail(`缺少 @remotion/compositor-darwin-${archPackage}，请先 npm install`)
    source = installed
  } else {
    source = fetchNpmPackage(`@remotion/compositor-darwin-${archPackage}@${version}`)
  }

  ensureDir(target)
  fs.rmSync(target, { recursive: true, force: true })
  fs.cpSync(source, target, { recursive: true, dereference: true })
  for (const file of ['remotion', 'ffmpeg', 'ffprobe']) {
    const binary = path.join(target, file)
    if (!fs.existsSync(binary)) fail(`Remotion 合成器缺少 ${file}：${source}`)
    fs.chmodSync(binary, 0o755)
    adhocSign(binary)
    assertArch(binary, archPackage)
  }
  fs.writeFileSync(marker, `${desired}\n`)
  log(`Remotion 合成器完成：${archPackage} ${version}`)
}

async function main() {
  if (process.platform !== 'darwin') {
    fail('当前脚本只覆盖 macOS 打包；其他平台请按 README 使用系统 ffmpeg。')
  }

  const buildId = pinnedChromeVersion()
  if (!buildId) fail('读不到 HyperFrames 锁定的 Chromium 版本，请检查 node_modules/hyperframes')
  // 只有目标里包含本机架构时才需要/才应该去解析本机的浏览器。
  const hostBinary = archs.includes(process.arch) ? resolveHostBrowser() : ''
  for (const arch of archs) {
    await prepareChromium(arch, hostBinary, buildId)
    prepareFfmpeg(arch)
    prepareCompositor(arch)
  }
  pruneLegacyLayout()
  log(`完成：${archs.join(' + ')}`)
}

/** 旧布局把工具直接放在 .runtime/<tool>/ 下；迁到分架构目录后清掉根目录的文件。 */
function pruneLegacyLayout() {
  for (const dir of [chromiumRoot, ffmpegRoot, compositorRoot]) {
    if (!fs.existsSync(dir)) continue
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) continue
      fs.rmSync(path.join(dir, entry.name), { force: true })
    }
  }
}

main().catch((error) => fail(String(error?.stack || error?.message || error)))

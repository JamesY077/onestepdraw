/**
 * 打包前把渲染引擎需要的本机运行时固定到 .runtime/。
 *
 * 为什么需要它：Stepframe 的界面跑在 Electron 里，但导出 MP4 时要靠
 * HyperFrames 驱动一个真正的无头 Chromium 逐帧出图。官方 CLI 默认在
 * 首次渲染时把 chrome-headless-shell 下载到 ~/.cache，用户装完 App
 * 再等 200MB 下载、离线还导不出来。这里在构建阶段取到官方锁定的版本，
 * 由 electron-builder 一起塞进安装包。
 *
 * 支持三个发布目标：
 *   macOS Apple Silicon（darwin/arm64）、macOS Intel（darwin/x64）、
 *   Windows x64（win32/x64）。
 *
 * 目录按目标平台/架构分开放，打包时按 package.json 的 extraResources
 * 只带当前目标的一套：
 *   .runtime/chromium/<arm64|x64|win32-x64>/
 *   .runtime/ffmpeg/<arm64|x64|win32-x64>/
 *   .runtime/compositor/<arm64|x64|win32-x64>/
 *
 *   npm run prepare:runtime                       # package.json 里配置的全部目标
 *   npm run prepare:runtime -- --target=win32:x64 # 只准备 Windows x64
 *   npm run prepare:runtime -- --target=darwin:arm64,darwin:x64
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
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const cli = path.join(root, 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs')
// 目录名故意不叫 chrome-headless-shell：与可执行文件同名时 codesign 会把
// 可执行文件当成 bundle，去校验同目录的 .pak，App 签名会直接失败。
const runtimeDir = path.join(root, '.runtime')
const chromiumRoot = path.join(runtimeDir, 'chromium')
const ffmpegRoot = path.join(runtimeDir, 'ffmpeg')
const compositorRoot = path.join(runtimeDir, 'compositor')
const cacheRoot = path.join(runtimeDir, 'cache')
const force = process.argv.includes('--force')

const ALLOWED_TARGETS = new Set(['darwin:arm64', 'darwin:x64', 'win32:x64'])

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

/** 运行时目录名：macOS 沿用 arm64/x64，Windows 用 win32-x64 避免和 Intel Mac 冲突。 */
function runtimeDirName(platform, arch) {
  return platform === 'win32' ? `win32-${arch}` : arch
}

function binaryNameFor(platform, name) {
  return platform === 'win32' ? `${name}.exe` : name
}

/**
 * 解析要准备的平台/架构。默认取 package.json 里配置的所有发布目标，
 * 这样发版脚本不用记得额外参数。
 */
function resolveTargets() {
  const targetArg = process.argv.find((item) => item.startsWith('--target='))
  const platformArg = process.argv.find((item) => item.startsWith('--platform='))
  const archArg = process.argv.find((item) => item.startsWith('--arch='))
  let targets = []
  if (targetArg) {
    targets = targetArg
      .slice('--target='.length)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  } else if (platformArg) {
    const platform = platformArg.slice('--platform='.length).split(',')[0].trim()
    const archs = archArg ? archArg.slice('--arch='.length).split(',') : []
    targets = (archs.length ? archs : platform === 'darwin' ? ['arm64', 'x64'] : ['x64'])
      .map((arch) => `${platform}:${arch.trim()}`)
  } else {
    const macTargets = pkg.build?.mac?.target
    const macDmg = Array.isArray(macTargets) ? macTargets.find((item) => item?.target === 'dmg') : null
    const macArchs = Array.isArray(macDmg?.arch) ? macDmg.arch : []
    const winTargets = pkg.build?.win?.target
    const winNsis = Array.isArray(winTargets) ? winTargets.find((item) => item?.target === 'nsis') : null
    const winArchs = Array.isArray(winNsis?.arch) ? winNsis.arch : []
    for (const arch of macArchs) targets.push(`darwin:${arch}`)
    for (const arch of winArchs) targets.push(`win32:${arch}`)
    if (!targets.length) {
      const localArch = process.arch === 'x64' ? 'x64' : process.arch
      if (process.platform === 'darwin') targets = ['darwin:arm64', 'darwin:x64']
      else if (process.platform === 'win32') targets = [`win32:${localArch}`]
      else fail('当前平台没有默认打包目标，请用 --target=darwin:arm64 指定。')
    }
  }
  const invalid = targets.filter((target) => !ALLOWED_TARGETS.has(target))
  if (invalid.length) fail(`不支持的目标：${invalid.join(', ')}（可选：${[...ALLOWED_TARGETS].join(', ')}）`)
  return [...new Set(targets)].map((target) => {
    const [platform, arch] = target.split(':')
    return { platform, arch, label: target }
  })
}

const targets = resolveTargets()
const hostTargetSuffix = process.platform === 'darwin' ? 'darwin' : process.platform

if (!fs.existsSync(cli)) fail('缺少 node_modules/hyperframes，请先执行 npm install。')
if (!fs.existsSync(path.join(root, 'node_modules', 'gsap', 'dist', 'gsap.min.js'))) {
  fail('缺少 node_modules/gsap，动效工程会无法离线预览，请先执行 npm install。')
}

/**
 * 动效引擎 check / snapshot / render 运行时会动态 import esbuild 转译脚本。
 * 它必须随安装包一起分发（package.json build.files 不得排除 esbuild / @esbuild），
 * 并且每个目标架构都要有对应的 @esbuild 平台包。跨架构打包时这里会把
 * 目标平台包补进 node_modules（npm 只会安装构建机自己的 optional 包）。
 */
function verifyHostEsbuild() {
  const hyperframesPkg = path.join(root, 'node_modules', 'hyperframes', 'package.json')
  try {
    const hyperframesRequire = createRequire(hyperframesPkg)
    const entry = hyperframesRequire.resolve('esbuild')
    if (!fs.existsSync(entry)) throw new Error(`esbuild 入口不存在：${entry}`)
    const platformKey = `${process.platform}-${process.arch}`
    const packageName = `@esbuild/${platformKey}`
    const esbuildRequire = createRequire(entry)
    const platformPkg = esbuildRequire.resolve(`${packageName}/package.json`)
    const binaryName = process.platform === 'win32' ? 'esbuild.exe' : 'esbuild'
    const binary = path.join(path.dirname(platformPkg), 'bin', binaryName)
    if (!fs.existsSync(binary)) throw new Error(`缺少平台二进制 ${packageName}：${binary}`)
    return { entry, binary }
  } catch (error) {
    fail(`动效引擎缺少 esbuild 运行时依赖：${error?.message || error}。请先执行 npm install，并确认打包配置没有排除 node_modules/esbuild 与 node_modules/@esbuild。`)
  }
}
const hostEsbuild = verifyHostEsbuild()
log(`动效引擎依赖已就绪：${hostEsbuild.entry}`)

const esbuildVersion = require('esbuild/package.json').version

function targetEsbuildPackage(platform, arch) {
  return `@esbuild/${platform}-${arch}`
}

function ensureTargetEsbuild(platform, arch) {
  const packageName = targetEsbuildPackage(platform, arch)
  const dest = path.join(root, 'node_modules', ...packageName.split('/'))
  const installedFile = path.join(dest, 'package.json')
  try {
    const installed = JSON.parse(fs.readFileSync(installedFile, 'utf8'))
    if (installed.version === esbuildVersion) return dest
  } catch {
    // 未安装则从镜像取目标平台包。
  }
  log(`补充目标平台 esbuild：${packageName}@${esbuildVersion}`)
  const extracted = fetchNpmPackage(`${packageName}@${esbuildVersion}`)
  fs.rmSync(dest, { recursive: true, force: true })
  ensureDir(path.dirname(dest))
  fs.cpSync(extracted, dest, { recursive: true, dereference: true })
  fs.rmSync(extracted, { recursive: true, force: true })
  const binaryName = platform === 'win32' ? 'esbuild.exe' : 'esbuild'
  const binaryPath = platform === 'win32' ? path.join(dest, binaryName) : path.join(dest, 'bin', binaryName)
  if (!fs.existsSync(binaryPath)) fail(`${packageName} 里缺少 ${binaryName}`)
  return dest
}

/** 调官方 CLI 解析/安装浏览器，避免和 CLI 自己锁定的版本脱节。 */
function resolveHostBrowser() {
  const fromEnv = String(process.env.STEPFRAME_CHROME_DIR || '').trim()
  if (fromEnv) {
    const candidate = path.join(fromEnv, binaryNameFor(process.platform, 'chrome-headless-shell'))
    if (!fs.existsSync(candidate)) {
      fail(`STEPFRAME_CHROME_DIR 里没有 ${path.basename(candidate)}：${fromEnv}`)
    }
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
function adhocSign(file, platform = process.platform) {
  if (platform !== 'darwin' || process.platform !== 'darwin') return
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

function assertArch(file, platform, arch) {
  if (platform !== 'darwin' || process.platform !== 'darwin') return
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
  ensureDir(cacheRoot)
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

function chromePlatformDir(platform, arch) {
  if (platform === 'win32') {
    if (arch !== 'x64') fail(`Chrome for Testing Windows 目前只准备 x64，收到：${arch}`)
    return 'win64'
  }
  return `mac-${arch}`
}

/**
 * 另一个平台/架构的 Chromium：直接从 Chrome for Testing 的压缩包取。
 * 不用 @puppeteer/browsers 的 install，是因为它没有镜像参数，
 * 国内网络下 Google 存储经常拉不下来。
 */
function downloadChromium(platform, arch, buildId) {
  const dirName = chromePlatformDir(platform, arch)
  const archiveName = `chrome-headless-shell-${dirName}.zip`
  const archive = path.join(cacheRoot, `chrome-headless-shell-${buildId}-${dirName}.zip`)
  if (force || !fs.existsSync(archive)) {
    downloadFirst(
      CHROME_MIRRORS.map((base) => `${base}/chrome-for-testing/${buildId}/${dirName}/${archiveName}`),
      archive,
    )
  }
  const extracted = path.join(cacheRoot, `chrome-headless-shell-${buildId}-${dirName}`)
  fs.rmSync(extracted, { recursive: true, force: true })
  ensureDir(extracted)
  run('unzip', ['-q', '-o', archive, '-d', extracted])
  const dir = path.join(extracted, `chrome-headless-shell-${dirName}`)
  const binaryName = binaryNameFor(platform, 'chrome-headless-shell')
  if (!fs.existsSync(path.join(dir, binaryName))) fail(`解压后找不到 ${binaryName}：${archive}`)
  return dir
}

async function prepareChromium(target, hostBinary, buildId) {
  const { platform, arch } = target
  const dirName = runtimeDirName(platform, arch)
  const binaryName = binaryNameFor(platform, 'chrome-headless-shell')
  const targetDir = path.join(chromiumRoot, dirName)
  const marker = path.join(targetDir, '.source')
  const desired = `chrome-headless-shell ${buildId} ${platform}-${arch}`
  if (
    !force &&
    fs.existsSync(path.join(targetDir, binaryName)) &&
    fs.existsSync(marker) &&
    fs.readFileSync(marker, 'utf8').trim() === desired
  ) {
    log(`浏览器已就绪：${dirName}`)
    return
  }

  let sourceDir
  if (platform === process.platform && arch === process.arch && hostBinary) {
    // 本机架构直接复用 CLI 解析出来的目录，尊重 STEPFRAME_CHROME_DIR。
    sourceDir = path.dirname(hostBinary)
  } else {
    sourceDir = downloadChromium(platform, arch, buildId)
  }

  log(`复制浏览器 ${dirName}：${sourceDir} → ${targetDir}`)
  await copyTree(sourceDir, targetDir)
  fs.chmodSync(path.join(targetDir, binaryName), 0o755)
  fs.writeFileSync(marker, `${desired}\n`)
  adhocSign(path.join(targetDir, binaryName), platform)
  assertArch(path.join(targetDir, binaryName), platform, arch)
  const size = Number(
    spawnSync('du', ['-sm', targetDir], { encoding: 'utf8' }).stdout?.trim().split(/\s+/)[0] || 0,
  )
  log(`浏览器完成：${dirName} ${buildId}（${size || '?'} MB）`)
}

/**
 * FFmpeg 随包分发。本机架构用 devDependencies 里的 ffmpeg-static /
 * @ffprobe-installer（安装时就按当前平台下载好）；其他平台/架构从同一批
 * 上游取对应二进制，保证三个安装包的编码参数一致。
 * 注意：ffmpeg-static 的构建带 x264/libpostproc，属于 GPL 构建，分发前
 * 请确认许可证合规；需要 LGPL 构建时改用 STEPFRAME_FFMPEG_DIR 指定。
 */
function ffmpegReleaseTag() {
  return require('ffmpeg-static/package.json')['ffmpeg-static']['binary-release-tag']
}

function prepareFfmpegSources(target) {
  const { platform, arch } = target
  const dirName = runtimeDirName(platform, arch)
  const ffmpegName = binaryNameFor(platform, 'ffmpeg')
  const ffprobeName = binaryNameFor(platform, 'ffprobe')
  const explicit = String(process.env.STEPFRAME_FFMPEG_DIR || '').trim()
  if (explicit && platform === process.platform && arch === process.arch) {
    for (const name of [ffmpegName, ffprobeName]) {
      if (!fs.existsSync(path.join(explicit, name))) fail(`STEPFRAME_FFMPEG_DIR 里没有 ${name}：${explicit}`)
    }
    return {
      files: [[ffmpegName, path.join(explicit, ffmpegName)], [ffprobeName, path.join(explicit, ffprobeName)]],
      marker: `custom ${explicit} / ${dirName}`,
    }
  }

  // ffmpeg 一律从 ffmpeg-static 的官方二进制取，npm 包只负责下载：
  // 本机装过旧版本时二进制会留在原地，直接复用会和新版本号对不上。
  // 国内优先 npmmirror，GitHub release 只作兜底。
  const tag = ffmpegReleaseTag()
  const upstreamPlatform = platform === 'win32' ? 'win32' : 'darwin'
  const archive = path.join(cacheRoot, `ffmpeg-${tag}-${upstreamPlatform}-${arch}.gz`)
  const ffmpeg = archive.replace(/\.gz$/, '')
  if (force || !fs.existsSync(ffmpeg)) {
    const env = String(process.env.STEPFRAME_FFMPEG_MIRROR || '').trim().replace(/\/$/, '')
    const urls = [
      ...(env ? [`${env}/${tag}/ffmpeg-${upstreamPlatform}-${arch}.gz`] : []),
      `https://cdn.npmmirror.com/binaries/ffmpeg-static/${tag}/ffmpeg-${upstreamPlatform}-${arch}.gz`,
      `https://github.com/eugeneware/ffmpeg-static/releases/download/${tag}/ffmpeg-${upstreamPlatform}-${arch}.gz`,
    ]
    downloadFirst(urls, archive)
    run('gunzip', ['-f', archive])
  }
  if (!fs.existsSync(ffmpeg)) fail(`下载后的 FFmpeg 不存在：${ffmpeg}`)

  // ffprobe 用 @ffprobe-installer 的平台包（版本由它的可选依赖锁定；
  // 不同平台/架构的包版本略有差异，只用于读时长/分辨率，不影响编码）。
  const ffprobePkg = `@ffprobe-installer/${platform}-${arch}`
  const ffprobeVersions = require('@ffprobe-installer/ffprobe/package.json').optionalDependencies || {}
  const ffprobeVersion = ffprobeVersions[ffprobePkg]
  if (!ffprobeVersion) fail(`@ffprobe-installer/ffprobe 没有提供 ${ffprobePkg} 的版本`)
  const ffprobeSource = fetchNpmPackage(`${ffprobePkg}@${ffprobeVersion}`)
  const ffprobe = path.join(ffprobeSource, binaryNameFor(platform, 'ffprobe'))
  if (!fs.existsSync(ffprobe)) fail(`${ffprobePkg} 里没有 ${ffprobeName}`)
  return {
    files: [[ffmpegName, ffmpeg], [ffprobeName, ffprobe]],
    marker: `ffmpeg-static ${tag} / ffprobe ${ffprobeVersion} / ${dirName}`,
  }
}

function prepareFfmpeg(target) {
  const { platform, arch } = target
  const dirName = runtimeDirName(platform, arch)
  const ffmpegName = binaryNameFor(platform, 'ffmpeg')
  const ffprobeName = binaryNameFor(platform, 'ffprobe')
  const targetDir = path.join(ffmpegRoot, dirName)
  const marker = path.join(targetDir, '.source')
  const markerText = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : ''
  if (
    !force &&
    fs.existsSync(path.join(targetDir, ffmpegName)) &&
    fs.existsSync(path.join(targetDir, ffprobeName)) &&
    markerText.endsWith(`/ ${dirName}`)
  ) {
    log(`FFmpeg 已就绪：${dirName}`)
    return
  }

  const sources = prepareFfmpegSources(target)
  ensureDir(targetDir)
  for (const [name, source] of sources.files) {
    fs.copyFileSync(source, path.join(targetDir, name))
    fs.chmodSync(path.join(targetDir, name), 0o755)
    adhocSign(path.join(targetDir, name), platform)
    assertArch(path.join(targetDir, name), platform, arch)
  }
  fs.writeFileSync(marker, `${sources.marker}\n`)
  log(`FFmpeg 完成：${dirName}`)
}

/**
 * Remotion 合成器（Rust 二进制 + 它自带的 ffmpeg/libav）。
 *
 * 它跟着 Remotion 版本走，并且从 4.0.44x 起最低系统被抬到 macOS 15。
 * 这里按平台/架构单独落盘，运行时会通过 binariesDirectory 指过去；
 * 放在 node_modules 之外，npm install 不会把它清掉。
 */
function compositorPackageName(platform, arch) {
  if (platform === 'win32') return `@remotion/compositor-win32-x64-msvc`
  return `@remotion/compositor-darwin-${arch}`
}

function prepareCompositor(target) {
  const { platform, arch } = target
  const dirName = runtimeDirName(platform, arch)
  const rendererPkg = require('@remotion/renderer/package.json')
  const version = rendererPkg.version
  const packageName = compositorPackageName(platform, arch)
  const targetDir = path.join(compositorRoot, dirName)
  const marker = path.join(targetDir, '.source')
  const desired = `${packageName} ${version}`
  const remotionName = binaryNameFor(platform, 'remotion')
  if (
    !force &&
    fs.existsSync(path.join(targetDir, remotionName)) &&
    fs.existsSync(marker) &&
    fs.readFileSync(marker, 'utf8').trim() === desired
  ) {
    log(`Remotion 合成器已就绪：${dirName}`)
    return
  }

  let source
  if (platform === process.platform && arch === process.arch) {
    const installed = path.join(root, 'node_modules', '@remotion', `compositor-${platform === 'win32' ? 'win32-x64-msvc' : `darwin-${arch}`}`)
    if (!fs.existsSync(installed)) fail(`缺少 ${packageName}，请先 npm install`)
    source = installed
  } else {
    source = fetchNpmPackage(`${packageName}@${version}`)
  }

  fs.rmSync(targetDir, { recursive: true, force: true })
  ensureDir(targetDir)
  fs.cpSync(source, targetDir, { recursive: true, dereference: true })
  for (const name of ['remotion', 'ffmpeg', 'ffprobe']) {
    const binary = path.join(targetDir, binaryNameFor(platform, name))
    if (!fs.existsSync(binary)) fail(`Remotion 合成器缺少 ${path.basename(binary)}：${source}`)
    fs.chmodSync(binary, 0o755)
    adhocSign(binary, platform)
    assertArch(binary, platform, arch)
  }
  fs.writeFileSync(marker, `${desired}\n`)
  log(`Remotion 合成器完成：${dirName} ${version}`)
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

async function main() {
  const buildId = pinnedChromeVersion()
  if (!buildId) fail('读不到 HyperFrames 锁定的 Chromium 版本，请检查 node_modules/hyperframes')
  for (const target of targets) ensureTargetEsbuild(target.platform, target.arch)

  // 默认总是从 Chrome for Testing 镜像取锁定版本，避免开发机缓存里的旧版本被打进安装包。
  // 只有在显式指定 STEPFRAME_CHROME_DIR 时才复用本地目录。
  const needsHostBrowser = targets.some(
    (target) => target.platform === process.platform && target.arch === process.arch,
  )
  let hostBinary = ''
  const explicitChrome = String(process.env.STEPFRAME_CHROME_DIR || '').trim()
  if (needsHostBrowser && explicitChrome) {
    const candidate = path.join(explicitChrome, binaryNameFor(process.platform, 'chrome-headless-shell'))
    if (!fs.existsSync(candidate)) {
      fail(`STEPFRAME_CHROME_DIR 里没有 ${path.basename(candidate)}：${explicitChrome}`)
    }
    hostBinary = candidate
  }
  for (const target of targets) {
    await prepareChromium(target, hostBinary, buildId)
    prepareFfmpeg(target)
    prepareCompositor(target)
  }
  pruneLegacyLayout()
  log(`完成：${targets.map((target) => target.label).join(' + ')}`)
}

main().catch((error) => fail(String(error?.stack || error?.message || error)))

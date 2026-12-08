#!/usr/bin/env node
/**
 * 一次性安装动画成片流水线的本机依赖：
 * - 本地语音模型（步帧语音模型 v1）：构建推理运行时 → .runtime/tools/asr/bin/stepframe-asr
 * - 权重：stepframe-asr-v1.bin（190MB，国内优先 ModelScope，其次 hf-mirror，支持断点续传）
 *   上游权重在构建期下载，落到本地后统一改名，App 里只出现步帧自己的名字。
 * - Remotion：在 pipeline/remotion 下 npm install
 *
 * 只写 .runtime/ 与 pipeline/remotion/node_modules，不动系统目录。
 * 可重复执行：已装好的步骤会跳过。
 *
 *   npm run setup:pipeline
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const runtime = path.join(root, '.runtime')
const buildDir = path.join(runtime, 'build')
const asrSrc = path.join(buildDir, 'asr-src')
const asrBin = path.join(runtime, 'tools', 'asr', 'bin', 'stepframe-asr')
const modelDir = path.join(runtime, 'asr', 'models')
// 构建期从上游取权重；落到 .runtime 时用步帧自己的文件名，App 里不再出现上游名字。
const ASR_MODEL_SOURCE = process.env.STEPFRAME_ASR_SOURCE || 'ggml-small-q5_1.bin'
const ASR_MODEL_FILE = 'stepframe-asr-v1.bin'
// 语音运行时同时支持 Apple Silicon 与 Intel，并把最低系统压到 Ventura：
// 只在本机构建会带上本机 SDK 的最低版本（例如 26.0），装到旧 Mac 会直接无法启动。
const ASR_ARCHS = ['arm64', 'x86_64']
const ASR_MIN_MACOS = '13.0'
const MODEL_SIZES = {
  'ggml-small-q5_1.bin': 190085487,
  'ggml-base-q5_1.bin': 59707625,
}
const MODEL_BYTES = MODEL_SIZES[ASR_MODEL_SOURCE] || 0
const modelFile = path.join(modelDir, ASR_MODEL_FILE)
const remotionDir = path.join(root, 'pipeline', 'remotion')

const log = (message) => console.log(`[pipeline] ${message}`)
const fail = (message) => {
  console.error(`[pipeline] ${message}`)
  process.exit(1)
}

function run(command, args, options = {}) {
  log(`$ ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: options.cwd || root, env: { ...process.env, ...options.env } })
  if (result.status !== 0) throw new Error(`${command} 失败（${result.status}）`)
}

function exists(file) {
  return fs.existsSync(file)
}

function commandAvailable(command) {
  const result = spawnSync(command, ['-version'], { stdio: 'ignore' })
  return result.status === 0
}

/** `lipo -archs`：确认运行时同时包含 arm64 与 x86_64。 */
function binaryArchs(file) {
  if (process.platform !== 'darwin') return []
  const result = spawnSync('lipo', ['-archs', file], { encoding: 'utf8' })
  return result.status === 0 ? String(result.stdout || '').trim().split(/\s+/).filter(Boolean) : []
}

/** 读 Mach-O 的最低 macOS：新版是 LC_BUILD_VERSION/minos，老工具链是 LC_VERSION_MIN_MACOSX/version。 */
function binaryMinMacos(file) {
  if (process.platform !== 'darwin') return ''
  const result = spawnSync('otool', ['-l', file], { encoding: 'utf8' })
  const lines = String(result.stdout || '').split('\n')
  let mode = ''
  for (const line of lines) {
    if (line.includes('cmd LC_BUILD_VERSION')) mode = 'minos'
    else if (line.includes('cmd LC_VERSION_MIN_MACOSX')) mode = 'version'
    else if (line.includes('Load command')) mode = ''
    else if (mode === 'minos') {
      const match = line.match(/\bminos\s+(\d+\.\d+(?:\.\d+)?)/)
      if (match) return match[1]
    } else if (mode === 'version') {
      const match = line.match(/\bversion\s+(\d+\.\d+(?:\.\d+)?)/)
      if (match) return match[1]
    }
  }
  return ''
}

function versionAtMost(version, ceiling) {
  const left = String(version).split('.').map(Number)
  const right = String(ceiling).split('.').map(Number)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index] || 0
    const b = right[index] || 0
    if (a !== b) return a < b
  }
  return true
}

/**
 * 已存在的运行时是否真的可用：既要双架构，也要最低系统不高于目标。
 * 旧版本只按「文件存在」跳过，会把本机新 SDK 打出来的运行时一直沿用。
 */
function asrBinaryReady() {
  if (!exists(asrBin)) return false
  if (process.platform !== 'darwin') return true
  const archs = binaryArchs(asrBin)
  if (!ASR_ARCHS.every((arch) => archs.includes(arch))) return false
  const minos = binaryMinMacos(asrBin)
  return !!minos && versionAtMost(minos, ASR_MIN_MACOS)
}

async function ensureCmake() {
  const bundled = path.join(runtime, 'tools', 'cmake-pkg', 'bin', 'cmake')
  const pythonPath = path.join(runtime, 'tools', 'cmake-pkg')
  const usable = (bin) =>
    exists(bin) &&
    spawnSync(bin, ['--version'], { stdio: 'ignore', env: { ...process.env, PYTHONPATH: pythonPath } }).status === 0
  if (usable(bundled)) return { bin: bundled, env: { PYTHONPATH: pythonPath } }
  if (commandAvailable('cmake')) return { bin: 'cmake', env: {} }
  log('安装 CMake（清华镜像，装进 .runtime/tools）')
  fs.mkdirSync(path.join(runtime, 'tools'), { recursive: true })
  run('python3', [
    '-m', 'pip', 'install', '--disable-pip-version-check', '--no-cache-dir',
    '-i', 'https://pypi.tuna.tsinghua.edu.cn/simple',
    '--target', pythonPath, 'cmake>=3.30',
  ])
  if (!usable(bundled)) fail('CMake 安装后仍不可用')
  return { bin: bundled, env: { PYTHONPATH: pythonPath } }
}

async function ensureAsr() {
  const forceBuild = process.argv.includes('--force')
  if (!forceBuild && asrBinaryReady()) {
    log('语音模型运行时已存在（arm64 + x86_64，最低 macOS 13），跳过')
    return
  }
  const cmake = await ensureCmake()
  fs.mkdirSync(buildDir, { recursive: true })
  if (!exists(path.join(asrSrc, 'CMakeLists.txt'))) {
    // 上游只在构建期出现：App 里不会有这个仓库名。
    run('git', ['clone', '--depth', '1', 'https://github.com/ggml-org/whisper.cpp.git', asrSrc])
  }
  // 单独目录，避免上一次单架构构建的 CMakeCache 把 universal 参数吞掉。
  const build = path.join(asrSrc, 'build-universal')
  const configure = [
    '-B', build,
    '-DCMAKE_BUILD_TYPE=Release',
    '-DBUILD_SHARED_LIBS=OFF',
    '-DWHISPER_BUILD_TESTS=OFF',
    '-DWHISPER_BUILD_SERVER=OFF',
    '-DWHISPER_SDL2=OFF',
    '-DGGML_METAL=ON',
  ]
  if (process.platform === 'darwin') {
    // 双架构 + 固定最低系统；GGML_NATIVE 会把 -mcpu/-march 钉死在本机上，
    // 交叉架构时必须在关闭状态。
    configure.push(
      `-DCMAKE_OSX_ARCHITECTURES=${ASR_ARCHS.join(';')}`,
      `-DCMAKE_OSX_DEPLOYMENT_TARGET=${ASR_MIN_MACOS}`,
      '-DGGML_NATIVE=OFF',
    )
  }
  run(cmake.bin, configure, { cwd: asrSrc, env: cmake.env })
  run(cmake.bin, ['--build', build, '--config', 'Release', '-j', String(8), '--target', 'whisper-cli'], {
    cwd: asrSrc,
    env: cmake.env,
  })
  const built = path.join(build, 'bin', 'whisper-cli')
  if (!exists(built)) fail('构建完成但找不到推理可执行文件')
  if (process.platform === 'darwin') {
    const archs = binaryArchs(built)
    const minos = binaryMinMacos(built)
    if (!ASR_ARCHS.every((arch) => archs.includes(arch))) {
      fail(`语音运行时架构不完整（${archs.join(', ') || '未知'}），需要 ${ASR_ARCHS.join(' + ')}`)
    }
    if (!minos || !versionAtMost(minos, ASR_MIN_MACOS)) {
      fail(`语音运行时最低 macOS 为 ${minos || '未知'}，高于目标 ${ASR_MIN_MACOS}`)
    }
    log(`语音运行时：${archs.join(' + ')}，最低 macOS ${minos}`)
  }
  fs.mkdirSync(path.dirname(asrBin), { recursive: true })
  fs.copyFileSync(built, asrBin)
  fs.chmodSync(asrBin, 0o755)
  log(`语音模型运行时已安装：${asrBin}`)
}

function modelComplete(file) {
  if (!exists(file)) return false
  if (!MODEL_BYTES) return fs.statSync(file).size > 10 * 1024 * 1024
  return fs.statSync(file).size >= MODEL_BYTES * 0.95
}

/** ModelScope 的 resolve 地址会先返回一个 HTML 跳转页，需要取出真实 CDN 链接。 */
async function resolveModelUrl(url) {
  if (!url.includes('modelscope.cn')) return url
  const response = await fetch(url, { redirect: 'follow' })
  const type = response.headers.get('content-type') || ''
  if (!type.includes('text/html')) return url
  const html = await response.text()
  const match = html.match(/href="([^"]+)"/)
  return match ? match[1].replace(/&amp;/g, '&') : url
}

async function download(url, target) {
  url = await resolveModelUrl(url)
  let start = 0
  if (exists(target)) {
    const size = fs.statSync(target).size
    if (modelComplete(target)) return true
    start = size
  }
  const headers = start > 0 ? { Range: `bytes=${start}-` } : {}
  const response = await fetch(url, { headers })
  if (!response.ok && response.status !== 206) throw new Error(`HTTP ${response.status}`)
  const total = Number(response.headers.get('content-length') || 0) + start
  const out = fs.createWriteStream(target, { flags: start > 0 ? 'a' : 'w' })
  let received = start
  let lastReport = 0
  for await (const chunk of response.body) {
    out.write(chunk)
    received += chunk.length
    if (Date.now() - lastReport > 3000) {
      lastReport = Date.now()
      const pct = total ? ((received / total) * 100).toFixed(1) : '?'
      process.stdout.write(`\r[pipeline] 模型下载 ${pct}%  ${(received / 1024 / 1024).toFixed(0)}MB`)
    }
  }
  await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())))
  process.stdout.write('\n')
  return true
}

async function ensureModel() {
  fs.mkdirSync(modelDir, { recursive: true })
  if (modelComplete(modelFile)) {
    log('语音模型权重已存在，跳过')
    return
  }
  const mirrors = [
    // 国内优先 ModelScope，其次 hf-mirror；官方源只作最后兜底。
    `https://www.modelscope.cn/models/iceCream2025/whisper.cpp/resolve/master/${ASR_MODEL_SOURCE}`,
    `https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/${ASR_MODEL_SOURCE}`,
    `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${ASR_MODEL_SOURCE}`,
  ]
  for (const url of mirrors) {
    try {
      log(`下载模型：${url}`)
      await download(url, modelFile)
      if (modelComplete(modelFile)) return
    } catch (error) {
      log(`镜像失败：${error.message}`)
    }
  }
  fail(`权重下载失败；可手动放到 .runtime/asr/models/${ASR_MODEL_FILE}`)
}

function ensureRemotion() {
  if (exists(path.join(remotionDir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js'))) {
    log('Remotion 已存在，跳过')
    return
  }
  run('npm', ['install', '--no-audit', '--no-fund'], { cwd: remotionDir })
}

async function main() {
  if (!commandAvailable('ffmpeg') && !exists(path.join(runtime, 'ffmpeg', 'ffmpeg'))) {
    fail('找不到 ffmpeg；请先安装 ffmpeg 或运行 npm run prepare:runtime')
  }
  await ensureAsr()
  await ensureModel()
  ensureRemotion()
  log('完成。用 node server/local/server.mjs 启动后即可调用 /local/pipeline/start。')
}

main().catch((error) => fail(String(error?.message || error)))

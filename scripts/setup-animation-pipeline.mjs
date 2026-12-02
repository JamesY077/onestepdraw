#!/usr/bin/env node
/**
 * 一次性安装动画成片流水线的本机依赖：
 * - Whisper：克隆 whisper.cpp 源码 → CMake 构建 whisper-cli → 放到 .runtime/tools/whisper/bin
 * - 模型：ggml-small-q5_1.bin（190MB 量化版，国内优先 ModelScope，其次 hf-mirror，支持断点续传）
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
const whisperSrc = path.join(buildDir, 'whisper.cpp')
const whisperBin = path.join(runtime, 'tools', 'whisper', 'bin', 'whisper-cli')
const modelDir = path.join(runtime, 'whisper', 'models')
// 量化 small：190MB，只有 fp16 的 39%；中文实测与 fp16 输出一致，token 级时间戳完整保留。
// 想再省 130MB 可设 STEPFRAME_WHISPER_MODEL_NAME=ggml-base-q5_1.bin（中文错字会变多）。
const MODEL_SIZES = {
  'ggml-small-q5_1.bin': 190085487,
  'ggml-base-q5_1.bin': 59707625,
}
const MODEL_NAME = process.env.STEPFRAME_WHISPER_MODEL_NAME || 'ggml-small-q5_1.bin'
const MODEL_BYTES = MODEL_SIZES[MODEL_NAME] || 0
const modelFile = path.join(modelDir, MODEL_NAME)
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

async function ensureWhisper() {
  if (exists(whisperBin)) {
    log('Whisper 已存在，跳过')
    return
  }
  const cmake = await ensureCmake()
  fs.mkdirSync(buildDir, { recursive: true })
  if (!exists(path.join(whisperSrc, 'CMakeLists.txt'))) {
    run('git', ['clone', '--depth', '1', 'https://github.com/ggml-org/whisper.cpp.git', whisperSrc])
  }
  const build = path.join(whisperSrc, 'build')
  run(cmake.bin, [
    '-B', build,
    '-DCMAKE_BUILD_TYPE=Release',
    '-DBUILD_SHARED_LIBS=OFF',
    '-DWHISPER_BUILD_TESTS=OFF',
    '-DWHISPER_BUILD_SERVER=OFF',
    '-DWHISPER_SDL2=OFF',
    '-DGGML_METAL=ON',
  ], { cwd: whisperSrc, env: cmake.env })
  run(cmake.bin, ['--build', build, '--config', 'Release', '-j', String(8), '--target', 'whisper-cli'], {
    cwd: whisperSrc,
    env: cmake.env,
  })
  const built = path.join(build, 'bin', 'whisper-cli')
  if (!exists(built)) fail('构建完成但找不到 whisper-cli')
  fs.mkdirSync(path.dirname(whisperBin), { recursive: true })
  fs.copyFileSync(built, whisperBin)
  fs.chmodSync(whisperBin, 0o755)
  log(`Whisper 已安装：${whisperBin}`)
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
    log('Whisper 模型已存在，跳过')
    return
  }
  const mirrors = [
    // 国内优先 ModelScope，其次 hf-mirror；官方源只作最后兜底。
    `https://www.modelscope.cn/models/iceCream2025/whisper.cpp/resolve/master/${MODEL_NAME}`,
    `https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/${MODEL_NAME}`,
    `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL_NAME}`,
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
  fail(`模型下载失败；可手动放到 .runtime/whisper/models/${MODEL_NAME}`)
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
  await ensureWhisper()
  await ensureModel()
  ensureRemotion()
  log('完成。用 node server/local/server.mjs 启动后即可调用 /local/pipeline/start。')
}

main().catch((error) => fail(String(error?.message || error)))

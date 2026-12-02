#!/usr/bin/env node
/**
 * 一次性安装动画成片流水线的本机依赖：
 * - Whisper：克隆 whisper.cpp 源码 → CMake 构建 whisper-cli → 放到 .runtime/tools/whisper/bin
 * - 模型：ggml-small.bin（优先 hf-mirror，失败再试 huggingface，支持断点续传）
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
const modelFile = path.join(modelDir, 'ggml-small.bin')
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

async function download(url, target) {
  let start = 0
  if (exists(target)) {
    const size = fs.statSync(target).size
    // 小于 400MB 的 ggml-small 都视为未完成，续传。
    if (size > 400 * 1024 * 1024) return true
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
  if (exists(modelFile) && fs.statSync(modelFile).size > 400 * 1024 * 1024) {
    log('Whisper 模型已存在，跳过')
    return
  }
  const mirrors = [
    'https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
    'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
  ]
  for (const url of mirrors) {
    try {
      log(`下载模型：${url}`)
      await download(url, modelFile)
      if (fs.statSync(modelFile).size > 400 * 1024 * 1024) return
    } catch (error) {
      log(`镜像失败：${error.message}`)
    }
  }
  fail('模型下载失败；可手动放到 .runtime/whisper/models/ggml-small.bin')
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

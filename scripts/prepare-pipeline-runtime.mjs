#!/usr/bin/env node
/**
 * 打包前把动画流水线的运行时全部固化进 App：
 *
 * - 语音模型运行时：`.runtime/tools/asr/bin/stepframe-asr`（由 setup:pipeline 构建）
 * - 语音模型权重：`.runtime/asr/models/stepframe-asr-v1.bin`（190MB）
 * - Remotion：把合成预编译成静态 `pipeline/remotion/bundle`，运行时只需要
 *   随 App 分发的 `@remotion/renderer`，不再依赖 `pipeline/remotion/node_modules`
 *
 * 用户装完 App 就能直接跑完整流水线，不需要再下载语音模型 / 浏览器 / ffmpeg。
 *
 *   npm run prepare:pipeline
 *   npm run prepare:pipeline -- --force   # 强制重新编译 bundle
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const asrBin = path.join(root, '.runtime', 'tools', 'asr', 'bin', 'stepframe-asr')
const asrModel = path.join(root, '.runtime', 'asr', 'models', 'stepframe-asr-v1.bin')
const ASR_MODEL_BYTES = 190085487
const remotionDir = path.join(root, 'pipeline', 'remotion')
const remotionCli = path.join(remotionDir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js')
const bundleDir = path.join(remotionDir, 'bundle')
const force = process.argv.includes('--force')
const require = createRequire(import.meta.url)

function fail(message) {
  console.error(`[prepare-pipeline] ${message}`)
  process.exit(1)
}

function run(command, args, options = {}) {
  console.log(`[prepare-pipeline] $ ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: options.cwd || root, env: { ...process.env, ...options.env } })
  if (result.status !== 0) fail(`${command} 退出码 ${result.status}`)
}

function asrReady() {
  if (!fs.existsSync(asrBin) || !fs.existsSync(asrModel)) return false
  // 权重文件头不正确或体积不足时直接判定残片，避免打包进坏模型。
  const magic = Buffer.alloc(4)
  const fd = fs.openSync(asrModel, 'r')
  fs.readSync(fd, magic, 0, 4, 0)
  fs.closeSync(fd)
  if (magic.readUInt32LE(0) !== 0x67676d6c) return false
  return fs.statSync(asrModel).size >= ASR_MODEL_BYTES * 0.95
}

function ensureRenderer() {
  try {
    require.resolve('@remotion/renderer')
  } catch {
    fail('缺少 @remotion/renderer：先在仓库根目录执行 npm install')
  }
}

/**
 * sourcemap 只用于调试，不进安装包（124 个文件约 30MB）。
 * 删文件还不够：webpack 会在 js 末尾留 sourceMappingURL 注释，渲染时 Chromium
 * 仍会去请求不存在的 map，Remotion 的静态服务直接 ENOENT。注释也一起清掉。
 */
function stripSourceMaps() {
  if (!fs.existsSync(bundleDir)) return
  let removed = 0
  for (const file of fs.readdirSync(bundleDir)) {
    const target = path.join(bundleDir, file)
    if (file.endsWith('.map')) {
      fs.rmSync(target, { force: true })
      removed += 1
      continue
    }
    if (!file.endsWith('.js')) continue
    const source = fs.readFileSync(target, 'utf8')
    const next = source
      .replace(/\n?\/\/# sourceMappingURL=[^\n]*/g, '')
      .replace(/\n?\/\*# sourceMappingURL=[^*]*\*\//g, '')
    if (next !== source) fs.writeFileSync(target, next)
  }
  if (removed) console.log(`[prepare-pipeline] 已移除 ${removed} 个 sourcemap 及其引用`)
}

function bundleFilm() {
  const bundleMarker = path.join(root, '.runtime', 'remotion-bundle.json')
  const bundleVersion = JSON.parse(fs.readFileSync(path.join(remotionDir, 'package.json'), 'utf8')).dependencies?.remotion || ''
  const builtVersion = (() => {
    try {
      return JSON.parse(fs.readFileSync(bundleMarker, 'utf8')).version || ''
    } catch {
      return ''
    }
  })()
  // bundle 是预编译产物，必须和 renderer/CLI 同一版本；否则渲染时字幕层会被静默跳过。
  if (!force && fs.existsSync(path.join(bundleDir, 'index.html')) && builtVersion === bundleVersion) {
    console.log('[prepare-pipeline] Remotion bundle 已存在且版本一致，跳过编译（--force 可重建）')
    stripSourceMaps()
    return
  }
  if (!fs.existsSync(remotionCli)) {
    console.log('[prepare-pipeline] 安装 Remotion 编译依赖')
    run('npm', ['install', '--no-audit', '--no-fund'], { cwd: remotionDir })
  }
  console.log(`[prepare-pipeline] 编译 Remotion bundle（${bundleVersion}）`)
  fs.rmSync(bundleDir, { recursive: true, force: true })
  run('node', [
    remotionCli,
    'bundle',
    'src/index.ts',
    `--out-dir=${path.relative(remotionDir, bundleDir)}`,
    '--log=error',
  ], { cwd: remotionDir })
  if (!fs.existsSync(path.join(bundleDir, 'index.html'))) fail('bundle 生成后找不到 index.html')
  fs.mkdirSync(path.dirname(bundleMarker), { recursive: true })
  fs.writeFileSync(bundleMarker, `${JSON.stringify({ version: bundleVersion, builtAt: new Date().toISOString() }, null, 2)}\n`)
  stripSourceMaps()
  console.log('[prepare-pipeline] Remotion bundle 已生成')
}

function main() {
  if (!asrReady()) {
    console.log('[prepare-pipeline] 语音模型运行时不完整，先执行 setup:pipeline')
    run('node', [path.join(root, 'scripts', 'setup-animation-pipeline.mjs')])
  }
  if (!asrReady()) fail('语音模型 / stepframe-asr-v1.bin 仍未就绪，无法打包')
  ensureRenderer()
  bundleFilm()
  console.log('[prepare-pipeline] 完成：语音模型、Remotion bundle 都已就绪')
}

main()

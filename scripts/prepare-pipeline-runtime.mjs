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
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { ensureRemotion, remotionDir } from './remotion-dependencies.mjs'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const asrBin = path.join(root, '.runtime', 'tools', 'asr', 'bin', 'stepframe-asr')
const asrModel = path.join(root, '.runtime', 'asr', 'models', 'stepframe-asr-v1.bin')
const ASR_MODEL_BYTES = 190085487
function run(command, args, options = {}) {
  console.log(`[prepare-pipeline] $ ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: options.cwd || root, env: { ...process.env, ...options.env } })
  if (result.status !== 0) throw new Error(`${command} 退出码 ${result.status}`)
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

/**
 * sourcemap 只用于调试，不进安装包（124 个文件约 30MB）。
 * 删文件还不够：webpack 会在 js 末尾留 sourceMappingURL 注释，渲染时 Chromium
 * 仍会去请求不存在的 map，Remotion 的静态服务直接 ENOENT。注释也一起清掉。
 */
function stripSourceMaps(bundleDir) {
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

/**
 * Remotion 打包时会把构建机的绝对路径和 git 远端写进 index.html。
 * 安装包要发给用户，这些信息不该跟出去，统一清成中性值。
 */
function scrubBundleMetadata(bundleDir) {
  const indexPath = path.join(bundleDir, 'index.html')
  const source = fs.readFileSync(indexPath, 'utf8')
  const next = source
    .replace(/window\.remotion_cwd = "[^"]*";/g, 'window.remotion_cwd = "/";')
    .replace(/window\.remotion_gitSource = \{[^\n]*\};/g, 'window.remotion_gitSource = null;')
  if (next === source) return
  fs.writeFileSync(indexPath, next)
  console.log('[prepare-pipeline] 已清理 bundle 中的本地路径与仓库信息')
}

function bundleFilm() {
  const cli = ensureRemotion()
  const bundle = path.join(remotionDir, 'bundle')
  const staging = fs.mkdtempSync(path.join(remotionDir, '.bundle-'))
  const next = path.join(staging, 'next')
  const previous = path.join(staging, 'previous')
  try {
    const publicDir = path.join(staging, 'public')
    fs.mkdirSync(publicDir)
    run(process.execPath, [cli, 'bundle', 'src/index.ts', `--public-dir=${publicDir}`, `--out-dir=${path.relative(remotionDir, next)}`, '--log=error'], { cwd: remotionDir })
    stripSourceMaps(next)
    scrubBundleMetadata(next)
    if (fs.existsSync(bundle)) fs.renameSync(bundle, previous)
    try {
      fs.renameSync(next, bundle)
    } catch (error) {
      if (fs.existsSync(previous)) fs.renameSync(previous, bundle)
      throw error
    }
    console.log('[prepare-pipeline] Remotion bundle 已生成')
  } finally {
    if (fs.existsSync(bundle) || !fs.existsSync(previous)) fs.rmSync(staging, { recursive: true, force: true })
  }
}

function main() {
  if (!asrReady()) {
    console.log('[prepare-pipeline] 语音模型运行时不完整，先执行 setup:pipeline')
    run(process.execPath, [path.join(root, 'scripts', 'setup-animation-pipeline.mjs')])
  }
  if (!asrReady()) throw new Error('语音模型 / stepframe-asr-v1.bin 仍未就绪，无法打包')
  bundleFilm()
  console.log('[prepare-pipeline] 完成：语音模型、Remotion bundle 都已就绪')
}

if (process.argv.includes('--film-only')) bundleFilm()
else main()

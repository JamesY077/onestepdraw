/**
 * 动效工程本地服务。
 *
 * - 模板资源按需下载并缓存：封面、参考视频、motion.md、可编辑工程文件；
 * - 动效工程落盘在 <data>/motion-projects/<id>/，前端通过 /local/motion/file 预览；
 * - 渲染导出交给本机渲染工具，任务状态可查，失败保留日志。
 *
 * 只允许白名单 CDN，避免把本地服务变成任意代理。
 */
import fs from 'node:fs'
import { archiveLocalOutputs } from './workHistory.mjs'
import { createStorageLayout, generatedFileUrl } from './storage.mjs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { isZip, readZipEntries, findMotionDocument } from './zip.mjs'
import { AESTHETIC_SPEC, aestheticBrief, analyzeFrameAesthetic, reviewAesthetic } from '../../pipeline/core/aesthetic.mjs'
import { reviewSourceBounds } from '../../pipeline/core/bounds.mjs'
import { MOTION_FRAME_BLOCK_CODES, MOTION_SHOT_BRIEF_REQUIREMENTS, MOTION_STANDARD_ID, MOTION_CRAFT_CONTRACT, MOTION_CRAFT_SELF_CHECK, ANIMATION_PIPELINE_SOP, isMotionRuntimeUnavailableMessage, motionRenderBlockMessage, motionTimingProblems } from '../../pipeline/core/motion-standard.mjs'
import { filterMotionTemplates, findMotionTemplate, normalizeTemplateCatalog } from './motionTemplates.mjs'
import { prepareAnimationCompositionSource } from './animationExport.mjs'

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const ALLOWED_HOSTS = new Set([
  'r.open-design.ai',
  'releases.open-design.ai',
  'static.heygen.ai',
  'raw.githubusercontent.com',
  'cdn.jsdelivr.net',
])

const EXT_BY_MIME = {
  'video/mp4': '.mp4',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'text/markdown': '.md',
  'text/plain': '.txt',
  'text/html': '.html',
  'application/json': '.json',
}

const safeId = (value) => {
  const id = String(value || '').trim()
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(id) ? id : ''
}

const safeRelative = (value) => {
  const rel = String(value || '').replace(/\\/g, '/').replace(/^\/+/, '')
  if (!rel || rel.split('/').some((part) => !part || part === '.' || part === '..')) return ''
  return rel
}

/** 本机 Homebrew ffmpeg 常见路径；找不到时交给 CLI 自己的解析逻辑。 */
function ffmpegEnv() {
  const candidates = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg']
  const found = candidates.find((file) => fs.existsSync(file))
  if (!found) return {}
  return {
    HYPERFRAMES_FFMPEG_PATH: found,
    HYPERFRAMES_FFPROBE_PATH: found.replace(/ffmpeg$/, 'ffprobe'),
  }
}

/** 平台可执行文件名；Windows 必须带 .exe，否则 spawn 失败。 */
function toolFileName(name, platform = process.platform) {
  return platform === 'win32' ? `${name}.exe` : name
}

/**
 * 运行时按目标平台/架构分目录：macOS 用 arm64 / x64，Windows 用 win32-x64。
 * 同一个安装包只带本架构的原生工具，开发机上的 .runtime 则可能同时存着多套。
 * 找不到分平台目录时回退到旧的按架构目录和平铺布局。
 */
export function archDirName(arch = process.arch) {
  if (arch === 'x64') return 'x64'
  if (arch === 'arm64') return 'arm64'
  return arch
}

export function runtimeDirName(platform = process.platform, arch = process.arch) {
  return platform === 'win32' ? `win32-${arch}` : archDirName(arch)
}

function archDirs(root, arch, platform = process.platform) {
  const names = [runtimeDirName(platform, arch)]
  if (platform !== 'win32') names.push(archDirName(arch))
  return [...new Set([...names.map((name) => path.join(root, name)), root])]
}

/** 与 Chromium 一样，允许把 ffmpeg/ffprobe 随安装包放进 Resources/ffmpeg。 */
export function bundledToolPath(name, {
  rootDir = MODULE_ROOT,
  resourcesPath = process.resourcesPath,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  const file = toolFileName(name, platform)
  const roots = []
  if (resourcesPath) {
    const root = path.join(resourcesPath, 'ffmpeg')
    roots.push(root, ...archDirs(root, arch, platform))
  }
  if (rootDir) roots.push(...archDirs(path.join(rootDir, '.runtime', 'ffmpeg'), arch, platform))
  for (const root of roots) {
    const candidate = path.join(root, file)
    if (fs.existsSync(candidate)) return candidate
  }
  return ''
}

/** ffmpeg 在 PATH 里也算可用：渲染工具自己会解析 PATH。 */
function commandAvailable(binary) {
  if (!binary) return false
  if (binary.includes(path.sep) && !fs.existsSync(binary)) return false
  try {
    const result = spawnSync(binary, ['-version'], { stdio: 'ignore', timeout: 8000 })
    return result.status === 0
  } catch {
    return false
  }
}

/**
 * 渲染用的 headless Chrome 随 App 一起分发。
 *
 * UI 跑在 Electron 里，但动效渲染必须另起一个可被 CDP 驱动的
 * Chromium（Electron 主进程不能直接当无头浏览器用）。官方默认做法是
 * 首次渲染时下载 chrome-headless-shell 到 ~/.cache，那相当于让用户
 * 装完 App 再偷偷下 200MB，离线还会直接失败。
 *
 * 打包脚本会把官方锁定的 chrome-headless-shell 放进
 * `Resources/chromium/`，开发态则读 `.runtime/chromium/`，运行时
 * 通过 HYPERFRAMES_BROWSER_PATH 指过去即可，不复用系统 Chrome。
 *
 * 目录名不用 `chrome-headless-shell`：当目录名和里面的可执行文件同名时，
 * codesign 会把可执行文件当成 bundle 去校验同目录的 .pak，导致 App 签名失败。
 */
export function bundledBrowserPath({
  rootDir = MODULE_ROOT,
  resourcesPath = process.resourcesPath,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  const binary = platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'
  const roots = []
  if (resourcesPath) {
    const root = path.join(resourcesPath, 'chromium')
    roots.push(root, ...archDirs(root, arch, platform), path.join(resourcesPath, 'chrome-headless-shell'))
  }
  if (rootDir) {
    roots.push(
      ...archDirs(path.join(rootDir, '.runtime', 'chromium'), arch, platform),
      path.join(rootDir, '.runtime', 'chrome-headless-shell'),
    )
  }
  for (const root of roots) {
    const direct = path.join(root, binary)
    if (fs.existsSync(direct)) return direct
    // 兼容未整理的 puppeteer 缓存布局（<root>/chrome-headless-shell-<platform>/<binary>）。
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith('chrome-headless-shell')) continue
        const candidate = path.join(root, entry.name, binary)
        if (fs.existsSync(candidate)) return candidate
      }
    } catch {
      // 目录不存在就继续看下一个候选位置。
    }
  }
  return ''
}

/**
 * Electron 的 process.execPath 是 Electron.app，不是系统 node。
 * CLI 及其内部 reaper/browser 子进程都必须以 Node 模式启动，否则 Electron
 * 会把 `-e` 后的进程清理脚本当成应用目录，报 Unable to find Electron app。
 */
export function motionRenderEnvironment(baseEnv = process.env, options = {}) {
  const env = {
    ...baseEnv,
    ELECTRON_RUN_AS_NODE: '1',
    HYPERFRAMES_NO_TELEMETRY: '1',
  }
  if (!env.HYPERFRAMES_BROWSER_PATH) {
    const bundled = bundledBrowserPath(options)
    if (bundled) env.HYPERFRAMES_BROWSER_PATH = bundled
  }
  if (!env.HYPERFRAMES_FFMPEG_PATH) {
    const bundledFfmpeg = bundledToolPath('ffmpeg', options)
    if (bundledFfmpeg) {
      env.HYPERFRAMES_FFMPEG_PATH = bundledFfmpeg
      const bundledProbe = bundledToolPath('ffprobe', options)
      if (bundledProbe) env.HYPERFRAMES_FFPROBE_PATH = bundledProbe
    } else {
      Object.assign(env, ffmpegEnv())
    }
  }
  return env
}

/**
 * 动效引擎 CLI 在运行时动态 import esbuild（check / snapshot / render 都会用到）。
 * 安装包曾因 build.files 排除 esbuild 导致「能建工程但无法复查/出片」，这里
 * 统一探测 JS 入口与当前平台二进制，既给打包验收，也给失败时明确提示。
 */
export function resolveMotionEsbuild({
  rootDir = MODULE_ROOT,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  const hyperframesPkg = path.join(rootDir, 'node_modules', 'hyperframes', 'package.json')
  if (!fs.existsSync(hyperframesPkg)) {
    return { ready: false, entry: '', binary: '', reason: '缺少 node_modules/hyperframes' }
  }
  try {
    const entry = createRequire(hyperframesPkg).resolve('esbuild')
    if (!entry || !fs.existsSync(entry)) {
      return { ready: false, entry: entry || '', binary: '', reason: '找不到 esbuild 入口' }
    }
    const packageName = `@esbuild/${platform}-${arch}`
    const platformPkg = createRequire(entry).resolve(`${packageName}/package.json`)
    const binaryName = platform === 'win32' ? 'esbuild.exe' : 'esbuild'
    // Windows 平台包把 esbuild.exe 放在包根目录，其他平台放在 bin/ 下。
    const packageRoot = path.dirname(platformPkg)
    const binaryCandidates =
      platform === 'win32'
        ? [path.join(packageRoot, binaryName), path.join(packageRoot, 'bin', binaryName)]
        : [path.join(packageRoot, 'bin', binaryName), path.join(packageRoot, binaryName)]
    const binary = binaryCandidates.find((candidate) => fs.existsSync(candidate)) || binaryCandidates[0]
    if (!fs.existsSync(binary)) {
      return { ready: false, entry, binary, reason: `缺少平台二进制 ${packageName}` }
    }
    return { ready: true, entry, binary, reason: '' }
  } catch (error) {
    return { ready: false, entry: '', binary: '', reason: String(error?.message || error) }
  }
}

/**
 * Remotion 合成器（Rust 二进制 + 自带 ffmpeg/libav）。
 *
 * 默认情况下 @remotion/renderer 会去 node_modules 里找
 * @remotion/compositor-<平台>-<架构>，但打包版按平台只带一套，放在
 * Resources/compositor。不同架构最低系统不同，也不能混用。
 */
export function resolveCompositorBinaries({
  rootDir = MODULE_ROOT,
  resourcesPath = process.resourcesPath,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  const binary = toolFileName('remotion', platform)
  const candidates = []
  if (process.env.STEPFRAME_COMPOSITOR_DIR) candidates.push(process.env.STEPFRAME_COMPOSITOR_DIR)
  if (resourcesPath) {
    const root = path.join(resourcesPath, 'compositor')
    candidates.push(root, ...archDirs(root, arch, platform))
  }
  if (rootDir) candidates.push(...archDirs(path.join(rootDir, '.runtime', 'compositor'), arch, platform))
  return candidates.find((dir) => fs.existsSync(path.join(dir, binary))) || ''
}

/** 渲染链路自检：CLI、esbuild、内置 Chromium、ffmpeg 是否齐全，用于打包验收和失败提示。 */
export function motionRenderRuntime({
  rootDir = MODULE_ROOT,
  resourcesPath = process.resourcesPath,
} = {}) {
  const env = motionRenderEnvironment(process.env, { rootDir, resourcesPath })
  const cli = path.join(rootDir, 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs')
  const ffmpeg = env.HYPERFRAMES_FFMPEG_PATH || 'ffmpeg'
  const ffprobe = env.HYPERFRAMES_FFPROBE_PATH || 'ffprobe'
  const cliReady = fs.existsSync(cli)
  const esbuild = resolveMotionEsbuild({ rootDir })
  const browserReady = !!env.HYPERFRAMES_BROWSER_PATH && fs.existsSync(env.HYPERFRAMES_BROWSER_PATH)
  const ffmpegReady = commandAvailable(ffmpeg)
  return {
    cliReady,
    cli,
    esbuildReady: esbuild.ready,
    esbuild: esbuild.entry,
    esbuildBinary: esbuild.binary,
    esbuildError: esbuild.reason,
    browserReady,
    browser: env.HYPERFRAMES_BROWSER_PATH || '',
    ffmpegReady,
    ffmpeg,
    ffprobe,
    ready: cliReady && esbuild.ready && browserReady && ffmpegReady,
  }
}

const RENDER_PHASE_LABELS = {
  compile: '编译工程',
  extract_video: '提取素材',
  process_audio: '处理音频',
  start_browsers: '启动渲染器',
  capture: '渲染画面',
  encode: '编码视频',
  assemble: '合成输出',
}

/**
 * 渲染引擎的 drawElement 快速捕获只在单 worker 时默认开启。
 * `--workers auto` 会为此启动 6 个 Chrome 并退回逐帧截图：6 秒短片实测
 * 自动 6 worker 需要 134s，单 worker 只要 20s。短片固定 1 个 worker，
 * 长片再按帧数放大，避免为了并行反而失去快速捕获。
 */
export function resolveRenderWorkers({ durationSeconds, fps } = {}) {
  const seconds = Number(durationSeconds) || 0
  const rate = Number(fps) || 30
  const frames = Math.round(seconds * rate)
  if (!Number.isFinite(frames) || frames <= 0) return 1
  if (frames <= 900) return 1
  if (frames <= 2700) return 2
  return 4
}

/**
 * 整片导出会同时提交多个短动效工程。每个短工程固定 1 个 worker，
 * 服务端按 CPU 核数并行跑 1–3 个任务，既保留 drawElement 快速捕获，
 * 又避免把 16 段动效完全串行；总并发受控，不互相抢光内存和编码器。
 */
export function resolveRenderConcurrency({ cpus } = {}) {
  const count =
    Number.isFinite(Number(cpus)) && Number(cpus) > 0
      ? Number(cpus)
      : typeof os.availableParallelism === 'function'
        ? os.availableParallelism()
        : os.cpus().length
  if (count >= 12) return 3
  if (count >= 6) return 2
  return 1
}

/**
 * 找出源码里的根合成。动效模板的 data-composition-id 不一定是
 * `main`（例如 `google-salsa-089`），只认 main 会把完整模板误判成缺画幅。
 * 优先 main，其次第一个带宽高的合成，最后退回第一个合成。
 */
export function motionRootComposition(source) {
  const html = String(source || '')
  const re = /<([a-z][\w:-]*)\b[^>]*\bdata-composition-id\s*=\s*["']([^"']+)["'][^>]*>/gi
  const attr = (tag, name) => {
    const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'))
    return match ? match[1] : ''
  }
  const candidates = []
  for (const match of html.matchAll(re)) {
    const tag = match[0]
    candidates.push({
      tag,
      index: match.index || 0,
      id: match[2],
      width: Number(attr(tag, 'data-width')) || 0,
      height: Number(attr(tag, 'data-height')) || 0,
      duration: Number(attr(tag, 'data-duration')) || 0,
      start: Number(attr(tag, 'data-start')) || 0,
    })
  }
  if (!candidates.length) return null
  return candidates.find((item) => item.id.toLowerCase() === 'main') ||
    candidates.find((item) => item.width && item.height) ||
    candidates[0]
}

/**
 * 把源码里的远程 <script src="https://..."> 换成本地 assets 副本：
 * 有本地副本就改写路径，没有就直接摘掉。离线机器上不能依赖任何 CDN。
 * resolveAsset(baseName) 返回本地文件绝对路径或空字符串，由调用方决定从哪里找。
 */
export function localizeRemoteScripts(source, { resolveAsset } = {}) {
  const used = []
  let dropped = 0
  let next = String(source || '').replace(
    /[ \t]*<script\b[^>]*\bsrc="(https?:\/\/[^"]+)"[^>]*>\s*<\/script>[ \t]*\n?/gi,
    (tag, url) => {
      let base = ''
      try {
        base = path.basename(new URL(url).pathname)
      } catch {
        base = ''
      }
      const local = base && typeof resolveAsset === 'function' ? resolveAsset(base) : ''
      if (local) {
        used.push({ base, url, local })
        return tag.replace(url, `assets/${base}`)
      }
      dropped += 1
      return ''
    },
  )
  // 同一份脚本被 jsdelivr + unpkg 各引一次时只留一个，避免 GSAP 被重复初始化。
  next = next.replace(
    /(<script\b[^>]*\bsrc="assets\/[^"]+"[^>]*>\s*<\/script>\s*)(?:\1)+/g,
    (_all, first) => `${first}`,
  )
  return { source: next, used, dropped }
}

/** 读根合成的 data-duration，渲染后用真实成片时长和它对比。 */
export function compositionDuration(dir) {
  try {
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
    return motionRootComposition(html)?.duration || 0
  } catch {
    return 0
  }
}

/** 在合成根上写入镜号，模板副本也能被宿主识别成属于该镜的独立工程。 */
export function markMotionShot(source, shotId) {
  const id = String(shotId || '').trim()
  if (!id || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) return String(source || '')
  const html = String(source || '')
  if (html.includes(`data-stepframe-shot="${id}"`)) return html
  if (/<html\b/i.test(html)) return html.replace(/<html\b/i, `<html data-stepframe-shot="${id}"`)
  // 少数模板只有合成根、没有 <html> 外壳：把镜号写在根合成上，避免复制后
  // 因为找不到标记而被判成“未完成独立工程”。
  const root = motionRootComposition(html)
  if (!root) return html
  const marked = root.tag.replace(/^<([a-z][\w:-]*)/i, `<$1 data-stepframe-shot="${id}"`)
  return html.slice(0, root.index) + marked + html.slice(root.index + root.tag.length)
}

/** CLI 每次进度都会写 `@hf-progress {...}`；取最后一条当作真实进度。 */
export function parseRenderProgress(text) {
  const lines = String(text || '').match(/@hf-progress\s+\{[^\n]*\}/g) || []
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const data = JSON.parse(lines[index].replace(/^@hf-progress\s+/, ''))
      if (typeof data?.pct !== 'number') continue
      const code = String(data.code || '')
      return {
        pct: Math.max(0, Math.min(100, Math.round(data.pct))),
        code,
        label: RENDER_PHASE_LABELS[code] || '渲染中',
        done: Number(data.done) || 0,
        total: Number(data.total) || 0,
      }
    } catch {
      // 进度行可能被 chunk 切断，跳过半行继续找上一条完整记录。
    }
  }
  return null
}

/** 渲染参数集中在这里，测试和真实导出用同一份规则。 */
export function buildRenderArgs({ cli, dir, output, fps, duration, end, params } = {}) {
  const rate = Number(fps) || 30
  const fullDuration = Number(duration) || 0
  const trimEnd = Number(end) || 0
  // 实际要渲染的区间决定 worker 数：截断后只跑 4 秒，不能按 48 秒开 4 个 worker。
  const renderSpan = trimEnd > 0 && fullDuration > 0 ? Math.min(trimEnd, fullDuration) : fullDuration
  const workers = resolveRenderWorkers({ durationSeconds: renderSpan, fps: rate })
  const args = [
    cli,
    'render',
    dir,
    '--output',
    output,
    '--format',
    'mp4',
    '-f',
    String(rate),
    // 固定 worker 数：auto 会关掉 drawElement 快速捕获并多起 6 个 Chrome。
    '--workers',
    String(workers),
  ]
  if (trimEnd > 0 && (!fullDuration || trimEnd < fullDuration - 0.001)) {
    // 时间轴只使用前 N 秒时，不要让 48s 的模板工程整段渲染。
    args.push('--end', String(Math.round(trimEnd * 1000) / 1000))
  }
  if (params && Object.keys(params).length) {
    args.push('--variables', JSON.stringify(params))
  }
  return { args, workers }
}

function ffprobeBinary(env) {
  if (env?.HYPERFRAMES_FFPROBE_PATH) return env.HYPERFRAMES_FFPROBE_PATH
  const found = ['/opt/homebrew/bin/ffprobe', '/usr/local/bin/ffprobe'].find((file) => fs.existsSync(file))
  return found || 'ffprobe'
}

/** 渲染成功后用 ffprobe 实测分辨率/时长/帧数，避免“有文件但没画面”。 */
function probeVideo(file, bin, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let output = ''
    let child
    try {
      child = spawn(
        bin,
        ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
        { shell: false },
      )
    } catch (error) {
      resolve({ ok: false, error: `无法执行 ffprobe：${error?.message || error}` })
      return
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
    }, timeoutMs)
    child.stdout.on('data', (chunk) => { output += String(chunk) })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ ok: false, error: `无法执行 ffprobe：${error?.message || error}` })
    })
    child.on('close', () => {
      clearTimeout(timer)
      try {
        const data = JSON.parse(output)
        const video = (data.streams || []).find((stream) => stream.codec_type === 'video')
        if (!video) {
          resolve({ ok: false, error: '导出文件没有视频流' })
          return
        }
        const duration = Number(data.format?.duration) || Number(video.duration) || 0
        const [num, den] = String(video.avg_frame_rate || video.r_frame_rate || '').split('/')
        const rate = Number(num) / (Number(den) || 1)
        const frames = Number(video.nb_frames) || (rate > 0 ? Math.round(duration * rate) : 0)
        resolve({
          ok: true,
          width: Number(video.width) || 0,
          height: Number(video.height) || 0,
          codec: String(video.codec_name || ''),
          duration: Math.round(duration * 1000) / 1000,
          frames,
        })
      } catch {
        resolve({ ok: false, error: 'ffprobe 返回内容无法解析' })
      }
    })
  })
}

/** /local/motion/write 与 /local/motion/render 共用的目标时长读取。 */
function requestedRequiredDuration(body) {
  const value = Number(body?.requiredDuration ?? body?.duration ?? 0)
  return Number.isFinite(value) && value > 0 ? Math.round(value * 1000) / 1000 : 0
}

/**
 * 写入时按目标镜头时长校验成片规范：根合成与片段轨道必须覆盖完整时长。
 * 与内置 Agent 的 write_motion_project / motionTimingProblems 共用同一份实现。
 */
function assertMotionTimingCovers(source, requiredDuration) {
  const required = Number(requiredDuration) || 0
  if (!(required > 0)) return
  const problems = motionTimingProblems(source, required)
  if (!problems.length) return
  throw new Error(
    `动效时长不足（需要 ${required} 秒）：${problems.join('；')}。请把根合成、片段 data-duration 与 GSAP 时间线延长到本镜时长，并让画面活动持续到片尾；当前内容未保存。`,
  )
}

/**
 * 写入前拒绝会退回「把这一屏幕换成你的故事」占位页的伪工程。
 *
 * 官方模板并不都用 `class="clip"` + `data-track-index`：有的直接用 GSAP
 * 时间线驱动整份合成（例如 406×720 的 Doodle），也有用
 * `data-composition-src` 引用子合成的。只要根合成完整就允许写回；
 * 真正声明成 clip 的元素才要求 start / track-index。
 */
export function validateMotionCompositionSource(source) {
  const html = String(source || '').replace(/<!--[\s\S]*?-->/g, '')
  const root = motionRootComposition(html)
  const missing = []
  if (!root) missing.push('data-composition-id')
  else if (!root.duration) missing.push('根合成 data-duration')
  if (!/<[a-z][^>]*\bdata-start\s*=\s*['"]\d+(?:\.\d+)?['"]/i.test(html)) missing.push('片段 data-start')
  const clipTags = html.match(/<[a-z][^>]*\bclass\s*=\s*['"][^'"]*\bclip\b[^'"]*['"][^>]*>/gi) || []
  if (clipTags.length) {
    if (!clipTags.every((tag) => /\bdata-start\s*=/.test(tag))) missing.push('片段 data-start')
    if (!clipTags.every((tag) => /\bdata-track-index\s*=/.test(tag))) missing.push('轨道 data-track-index')
  }
  if (missing.length) {
    throw new Error(`动效工程结构不完整：缺少 ${missing.join('、')}。请补齐单一合成根与轨道片段后再写回；当前内容未保存。`)
  }
  return true
}

/** 已落盘源码是否已经是可直接预览/渲染的完整工程（模板副本用）。 */
export function motionSourceReady(source, { width, height, shotId } = {}) {
  try {
    validateMotionCompositionSource(source)
  } catch {
    return false
  }
  const root = motionRootComposition(source)
  if (!root || !root.width || !root.height) return false
  if (width && root.width !== Math.round(Number(width))) return false
  if (height && root.height !== Math.round(Number(height))) return false
  const id = String(shotId || '').trim()
  if (id && !String(source).includes(id)) return false
  return true
}

/**
 * 以左上角像素为背景基准，统计「与背景明显不同」的像素占比。
 * 扁平背景的动效占绝大多数，这个口径简单且只会漏报、不会误报：
 * 满幅照片那种背景会被算成「一直有内容」，不会把有画面的镜头判成空白。
 */
export function frameCoverage(buffer) {
  if (!buffer?.length) return 0
  let ink = 0
  const background = buffer[0]
  for (const value of buffer) {
    if (Math.abs(value - background) > 14) ink += 1
  }
  return ink / buffer.length
}

/**
 * 有变化像素的占比。
 * 不能用平均像素差判断「整镜静止」：书写、填充、数字增长这类动作只改一小块画面，
 * 全屏平均差会低到像静止。按「改变了多少像素」统计才和观众感受一致。
 */
export function frameChangedRatio(a, b, threshold = 6) {
  if (!a || !b || a.length !== b.length) return 0
  let changed = 0
  for (let index = 0; index < a.length; index += 1) {
    if (Math.abs(a[index] - b[index]) > threshold) changed += 1
  }
  return changed / a.length
}

/**
 * 检查尾段是否仍在变化：最后一段采样帧几乎不变，说明动画提前结束或只剩静止帧。
 * 判定用「变化像素占比」而不是平均差，和 static_shot 口径一致；阈值比整镜静止更低，
 * 因为结尾允许收束为稳定可读的落点，但仍应有克制的持续运动。
 */
export function detectStaticTail(frames, duration = 0, threshold = 0.0015) {
  const list = Array.isArray(frames) ? [...frames].sort((a, b) => Number(a.time || 0) - Number(b.time || 0)) : []
  // 至少需要 3 帧才能比较「最后一段」，两帧只能判断整镜是否变化。
  if (list.length < 3) return { staticTail: false, lastChanged: 0, tailStart: 0 }
  const total = Number(duration) > 0 ? Number(duration) : Number(list[list.length - 1].time) || 0
  const previous = list[list.length - 2]
  const last = list[list.length - 1]
  const lastChanged = previous?.luma && last?.luma
    ? frameChangedRatio(previous.luma, last.luma)
    : Number(last.changedFromPrevious) || 0
  const tailStart = Number(previous.time) || 0
  // 除非前一段本来就在最后 20% 以内，否则采样跨度至少覆盖结尾这一拍。
  const meaningfulSpan = total <= 0 || last.time - previous.time >= Math.min(0.4, total * 0.15)
  return {
    staticTail: meaningfulSpan && lastChanged < threshold && total > 0.8,
    lastChanged,
    tailStart,
  }
}

/**
 * 成片级帧判定：首帧空白、开场信息量不足、整镜静止、结尾空白、工程时长不足与后段提前静止。
 * 抽成纯函数便于单测；captureFrames 解码真实帧后直接调用它。
 */
export function evaluateFrameCraft(frames, options = {}) {
  const list = Array.isArray(frames) ? frames : []
  const rootDuration = Math.max(0, Number(options.rootDuration) || 0)
  const expectedDuration = Math.max(0, Number(options.expectedDuration) || 0)
  const findings = []
  if (!list.length) return { findings, maxDiff: 0, maxChanged: 0, tail: { staticTail: false, lastChanged: 0, tailStart: 0 } }
  const first = list[0]
  const last = list[list.length - 1]
  if (first.time <= 0.05 && first.coverage < 0.03) {
    findings.push({
      stage: 'craft',
      severity: 'error',
      code: 'blank_opening',
      message: `首帧几乎是空背景（有效像素 ${(first.coverage * 100).toFixed(1)}%）：观众看到的第 0 帧什么都没有。`,
      selector: '[data-composition-id]',
      sourceFile: 'index.html',
      time: 0,
    })
  }
  const maxCoverage = Math.max(...list.map((frame) => frame.coverage))
  if (first.time <= 0.05 && first.coverage >= 0.03 && first.coverage < maxCoverage * 0.35) {
    findings.push({
      stage: 'craft',
      severity: 'warning',
      code: 'faint_opening',
      message: `开场信息量只有后段的 ${Math.round((first.coverage / maxCoverage) * 100)}%：主体和标题出现得太晚。`,
      selector: '[data-composition-id]',
      sourceFile: 'index.html',
      time: 0,
    })
  }
  let maxChanged = 0
  let maxDiff = 0
  for (let index = 1; index < list.length; index += 1) {
    maxChanged = Math.max(maxChanged, frameChangedRatio(list[index - 1].luma, list[index].luma))
    maxDiff = Math.max(maxDiff, frameDiff(list[index - 1].luma, list[index].luma))
  }
  if (maxChanged < 0.006) {
    findings.push({
      stage: 'craft',
      severity: 'error',
      code: 'static_shot',
      message: `整镜几乎静止：任意两个采样帧之间只有 ${(maxChanged * 100).toFixed(1)}% 的像素发生变化。`,
      selector: '[data-composition-id]',
      sourceFile: 'index.html',
      time: 0,
    })
  }
  if (last.coverage < 0.03) {
    findings.push({
      stage: 'craft',
      severity: 'error',
      code: 'blank_ending',
      message: `末帧几乎是空背景（有效像素 ${(last.coverage * 100).toFixed(1)}%）：片子结束在空白上。`,
      selector: '[data-composition-id]',
      sourceFile: 'index.html',
      time: last.time,
    })
  }
  if (expectedDuration > 0 && rootDuration + 0.05 < expectedDuration) {
    findings.push({
      stage: 'craft',
      severity: 'error',
      code: 'short_duration',
      message: `工程根合成 data-duration 只有 ${rootDuration.toFixed(2)} 秒，短于当前片段需要的 ${expectedDuration.toFixed(2)} 秒：延长工程与时间线，让动画撑满整个小节。`,
      selector: '[data-composition-id]',
      sourceFile: 'index.html',
      time: Math.max(0, rootDuration),
    })
  }
  const tail = detectStaticTail(list, rootDuration)
  if (tail.staticTail && maxChanged >= 0.006) {
    findings.push({
      stage: 'craft',
      severity: 'error',
      code: 'static_tail',
      message: `后段动画提前结束：最后 ${Math.max(0, rootDuration - tail.tailStart).toFixed(1)} 秒画面变化只有 ${(tail.lastChanged * 100).toFixed(2)}%，观众会看到静止帧。把动作推进或克制的持续运动延长到片尾。`,
      selector: '[data-composition-id]',
      sourceFile: 'index.html',
      time: tail.tailStart,
    })
  }
  return { findings, maxDiff, maxChanged, tail }
}

/** 相邻采样帧的平均像素差，只作为强度参考，不用于判静止。 */
export function frameDiff(a, b) {
  if (!a || !b || a.length !== b.length) return 0
  let sum = 0
  for (let index = 0; index < a.length; index += 1) sum += Math.abs(a[index] - b[index])
  return sum / a.length / 255
}

export function createMotionService({
  dataDir,
  rootDir,
  sendJson,
  sendFile,
  projectRoot,
  cacheRoot,
  generatedRoot,
  exportRoot,
  uploadsRoot,
  historyRoot,
}) {
  const storage = createStorageLayout(dataDir)
  projectRoot = path.resolve(projectRoot || storage.motionProjects)
  cacheRoot = path.resolve(cacheRoot || storage.motionCache)
  generatedRoot = path.resolve(generatedRoot || storage.generated)
  // 动效渲染成片属于视频产物，统一落到 generated/videos；旧版平铺在 generated/ 的产物仍可检索。
  exportRoot = path.resolve(exportRoot || storage.videos)
  uploadsRoot = path.resolve(uploadsRoot || storage.uploads)
  historyRoot = path.resolve(historyRoot || storage.history)
  const legacyExportRoot = exportRoot === generatedRoot ? '' : generatedRoot
  const outputRoots = [exportRoot, legacyExportRoot].filter(Boolean)
  const outputUrl = (file) => generatedFileUrl(generatedRoot, file)
  const jobs = new Map()
  // 模板目录由前端启动时登记；本机 CLI Agent 通过 HTTP 检索，不依赖宿主工具。
  const catalogFile = path.join(cacheRoot, 'template-catalog.json')
  let catalogCache = null

  fs.mkdirSync(projectRoot, { recursive: true })
  fs.mkdirSync(cacheRoot, { recursive: true })
  fs.mkdirSync(exportRoot, { recursive: true })
  fs.mkdirSync(uploadsRoot, { recursive: true })

  const projectDir = (id) => path.join(projectRoot, safeId(id))
  const metaFile = (id) => path.join(projectDir(id), 'project.json')
  pruneEphemeralProjects()

  function readTemplateCatalog() {
    if (catalogCache) return catalogCache
    try {
      catalogCache = normalizeTemplateCatalog(JSON.parse(fs.readFileSync(catalogFile, 'utf8')))
    } catch {
      catalogCache = normalizeTemplateCatalog(null)
    }
    return catalogCache
  }

  function writeTemplateCatalog(input) {
    const catalog = normalizeTemplateCatalog({ ...input, updatedAt: Date.now() })
    fs.writeFileSync(catalogFile, JSON.stringify(catalog))
    catalogCache = catalog
    return catalog
  }

  function readMeta(id) {
    const file = metaFile(id)
    if (!safeId(id) || !fs.existsSync(file)) return null
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return null
    }
  }

  function writeMeta(id, patch) {
    const meta = { ...readMeta(id), ...patch, updatedAt: Date.now() }
    fs.writeFileSync(metaFile(id), JSON.stringify(meta, null, 2))
    return meta
  }

  /**
   * Agent 写工程时常把 GSAP 直接写成 cdn.jsdelivr / unpkg 的 <script>，
   * 装到没网的机器上整支片就不动了。这里把它们换成本机 assets 里的副本，
   * 找不到本地副本的外链脚本一律摘掉，避免渲染时挂在一个必然超时的请求上。
   */
  function localizeMotionScripts(id, source) {
    const gsapDist = path.join(rootDir, 'node_modules', 'gsap', 'dist')
    const assetDir = path.join(projectDir(id), 'assets')
    const result = localizeRemoteScripts(source, {
      resolveAsset: (base) => {
        const local = path.join(gsapDist, base)
        if (!fs.existsSync(local)) return ''
        fs.mkdirSync(assetDir, { recursive: true })
        const target = path.join(assetDir, base)
        if (!fs.existsSync(target)) fs.copyFileSync(local, target)
        return target
      },
    })
    return { source: result.source, changed: result.source !== source }
  }

  /** 工程根节点声明的画幅才是渲染事实，元数据不一样就跟着改，避免预览与导出错位。 */
  function syncMetaFromSource(id, source) {
    const root = motionRootComposition(source)
    const duration = compositionDuration(projectDir(id))
    const meta = readMeta(id)
    if (!meta) return null
    const patch = {}
    if (duration > 0 && Math.abs((Number(meta.duration) || 0) - duration) > 0.0005) patch.duration = duration
    if (root?.width && root?.height && (meta.width !== root.width || meta.height !== root.height)) {
      patch.width = root.width
      patch.height = root.height
    }
    if (!Object.keys(patch).length) return meta
    return writeMeta(id, patch)
  }

  function resolveInside(id, rel) {
    const base = projectDir(id)
    const relative = safeRelative(rel)
    if (!safeId(id) || !relative) return null
    const target = path.resolve(base, relative)
    return target === base || target.startsWith(base + path.sep) ? target : null
  }

  async function download(url) {
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      throw new Error('资源地址不合法')
    }
    if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.host)) {
      throw new Error(`不允许的资源来源：${parsed.host}`)
    }
    const key = crypto.createHash('sha256').update(url).digest('hex').slice(0, 40)
    const existing = fs.readdirSync(cacheRoot).find((name) => name.startsWith(key))
    if (existing) return path.join(cacheRoot, existing)

    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
    if (!response.ok || !response.body) throw new Error(`下载失败（${response.status}）`)
    const mime = (response.headers.get('content-type') || '').split(';')[0].trim()
    const ext = EXT_BY_MIME[mime] || path.extname(parsed.pathname).slice(0, 8) || '.bin'
    const target = path.join(cacheRoot, `${key}${ext}`)
    const buffer = Buffer.from(await response.arrayBuffer())
    fs.writeFileSync(target, buffer)
    return target
  }

  /** motion 说明包是 ZIP（motion.md + 参考图 + demo），也可能直接是 Markdown。 */
  async function readMotionPackage(url) {
    const file = await download(url)
    const buffer = fs.readFileSync(file)
    if (!isZip(buffer)) return { document: buffer.toString('utf8'), entries: [] }
    const entries = readZipEntries(buffer)
    const doc = findMotionDocument(entries)
    return { document: doc ? doc.data.toString('utf8') : '', entries }
  }

  function listProjects() {
    return fs
      .readdirSync(projectRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const meta = readMeta(entry.name)
        if (meta && !(Number(meta.duration) > 0)) {
          const duration = compositionDuration(projectDir(entry.name))
          if (duration > 0) meta.duration = duration
        }
        return meta
      })
      .filter((meta) => Boolean(meta) && !meta.ephemeral)
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  const STARTER_HTML = `<!doctype html>
<html lang="zh-CN" data-composition-variables='[
  {"id":"title","type":"string","label":"主标题","default":"把这一屏换成你的故事"},
  {"id":"accent","type":"color","label":"强调色","default":"#e2794f"}
]'>
<head>
<meta charset="utf-8" />
<title>Stepframe 动效工程</title>
<style>
  html, body { margin: 0; background: #111214; color: #fff; font-family: -apple-system, "PingFang SC", "Hiragino Sans GB", sans-serif; }
  .clip { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 18px; align-items: center; justify-content: center; }
  h1 { margin: 0; font-size: 66px; letter-spacing: -0.02em; }
  span { font-size: 20px; color: var(--accent); }
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="__DURATION__" data-width="1280" data-height="720">
  <section class="clip" data-start="0" data-duration="__DURATION__" data-track-index="1">
    <h1 id="headline" data-var-text="title">把这一屏换成你的故事</h1>
    <span>Stepframe · Motion</span>
  </section>
</div>
<script src="assets/gsap.min.js"></script>
<script>
  const DURATION = __DURATION__
  const tl = gsap.timeline({ paused: true })
  // 首帧已成立：标题与副标题一开始就在画面里，且全程保持可见。
  tl.fromTo('#headline', { scale: 0.96 }, { scale: 1, duration: Math.min(1.1, DURATION * 0.35), ease: 'power3.out' }, 0)
  tl.fromTo('span', { letterSpacing: '0.18em', opacity: 0.75 }, { letterSpacing: '0.04em', opacity: 1, duration: Math.min(0.9, DURATION * 0.3), ease: 'power2.out' }, 0)
  // 克制的持续运动铺满整镜，避免后段回到静止帧。
  tl.to('#headline', { y: -6, duration: DURATION, ease: 'sine.inOut' }, 0)
  tl.to('span', { y: 4, duration: DURATION, ease: 'sine.inOut' }, 0)
  tl.set({}, {}, DURATION)
  window.__timelines = { main: tl }
</script>
</body>
</html>
`

  async function createProject(body) {
    const id = `motion_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
    const name = String(body?.name || '未命名动效').slice(0, 120)
    const dir = projectDir(id)
    fs.mkdirSync(dir, { recursive: true })
    const template = body?.template
    const failures = []

    // 参考型条目也可能带未完成的上游草稿文件；不能把残缺草稿当成工程复制。
    if (template?.editable && Array.isArray(template.files) && template.files.length) {
      for (const file of template.files.slice(0, 200)) {
        const target = resolveInside(id, file.path)
        if (!target || typeof file.url !== 'string') continue
        try {
          const cached = await download(file.url)
          fs.mkdirSync(path.dirname(target), { recursive: true })
          fs.copyFileSync(cached, target)
        } catch (error) {
          failures.push({ path: file.path, error: String(error?.message || error) })
        }
      }
      if (typeof template.indexUrl === 'string' && template.indexUrl && !fs.existsSync(path.join(dir, 'index.html'))) {
        try {
          const cached = await download(template.indexUrl)
          fs.copyFileSync(cached, path.join(dir, 'index.html'))
        } catch (error) {
          failures.push({ path: 'index.html', error: String(error?.message || error) })
        }
      }
    }
    // 官网可编辑工程是整包 ZIP（可能带一层顶层目录），解到工程目录即可运行。
    if (
      template?.editable &&
      typeof template.projectZipUrl === 'string' &&
      template.projectZipUrl &&
      !fs.existsSync(path.join(dir, 'index.html'))
    ) {
      try {
        const cached = await download(template.projectZipUrl)
        const entries = readZipEntries(fs.readFileSync(cached))
        const names = entries.map((entry) => entry.name)
        const firstSegments = new Set(names.map((name) => name.split('/')[0]))
        const hasCommonRoot = firstSegments.size === 1 && names.every((name) => name.includes('/'))
        const prefix = hasCommonRoot ? `${[...firstSegments][0]}/` : ''
        for (const entry of entries) {
          const relative = prefix && entry.name.startsWith(prefix) ? entry.name.slice(prefix.length) : entry.name
          const target = resolveInside(id, relative)
          if (!target) continue
          fs.mkdirSync(path.dirname(target), { recursive: true })
          fs.writeFileSync(target, entry.data)
        }
      } catch (error) {
        failures.push({ path: 'project.zip', error: String(error?.message || error) })
      }
    }

    // GSAP 随工程落盘，预览与渲染都不依赖外网 CDN。
    const gsapSource = path.join(rootDir, 'node_modules', 'gsap', 'dist', 'gsap.min.js')
    if (fs.existsSync(gsapSource) && !fs.existsSync(path.join(dir, 'assets', 'gsap.min.js'))) {
      fs.mkdirSync(path.join(dir, 'assets'), { recursive: true })
      fs.copyFileSync(gsapSource, path.join(dir, 'assets', 'gsap.min.js'))
    }

    const requestedWidth = Number(body?.width) || template?.width || 1280
    const requestedHeight = Number(body?.height) || template?.height || 720
    let width = requestedWidth
    let height = requestedHeight
    const requestedDuration = Number(body?.duration) > 0
      ? Math.min(600, Math.round(Number(body.duration) * 1000) / 1000)
      : 6
    const shotId = String(body?.shotId || '').slice(0, 40)
    const indexFile = path.join(dir, 'index.html')
    const fromTemplate = Boolean(template?.editable && fs.existsSync(indexFile))
    if (!fs.existsSync(indexFile)) {
      const starter = STARTER_HTML
        .replace('data-width="1280"', `data-width="${width}"`)
        .replace('data-height="720"', `data-height="${height}"`)
        .replaceAll('__DURATION__', String(requestedDuration))
      fs.writeFileSync(indexFile, starter)
    } else if (fromTemplate) {
      // 模板副本保留原画幅。时间轴预览的动效播放器与整片导出的
      // CanvasSink 都按 contain 等比缩放，强行改根画幅只会让场景背景铺满
      // 目标画幅、正文错位（动效引擎会用 data-width/data-height 覆盖
      // 根元素的 width/height）。这里只记录模板真实画幅，交给播放器留边。
      try {
        const source = fs.readFileSync(indexFile, 'utf8')
        const localized = localizeMotionScripts(id, source)
        if (localized.changed) fs.writeFileSync(indexFile, localized.source)
        const root = motionRootComposition(localized.source)
        if (root?.width && root?.height) {
          width = root.width
          height = root.height
        }
      } catch (error) {
        failures.push({ path: 'index.html', error: `模板画幅读取失败：${String(error?.message || error)}` })
      }
    }
    if (fs.existsSync(indexFile) && shotId) {
      const marked = markMotionShot(fs.readFileSync(indexFile, 'utf8'), shotId)
      fs.writeFileSync(indexFile, marked)
    }
    // 参考包解到 reference/，Agent 可以读 motion.md、看参考图与 demo，不必重复下载。
    const docUrl = template?.motionDoc || template?.motionGuide
    if (docUrl) {
      try {
        const pack = await readMotionPackage(docUrl)
        if (pack.document) fs.writeFileSync(path.join(dir, 'motion.md'), pack.document)
        for (const entry of pack.entries) {
          const target = resolveInside(id, path.join('reference', entry.name))
          if (!target) continue
          fs.mkdirSync(path.dirname(target), { recursive: true })
          fs.writeFileSync(target, entry.data)
        }
      } catch (error) {
        failures.push({ path: 'motion.md', error: String(error?.message || error) })
      }
    }

    const compositionSeconds = compositionDuration(dir)
    const meta = {
      id,
      name,
      entry: 'index.html',
      templateId: typeof template?.id === 'string' ? template.id : '',
      templateWidth: Number(template?.width) || 0,
      templateHeight: Number(template?.height) || 0,
      shotId,
      sourceUrl: typeof template?.sourceUrl === 'string' ? template.sourceUrl : '',
      width,
      height,
      duration: compositionSeconds || requestedDuration,
      fps: Number(body?.fps) || 30,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      params: {},
      missingFiles: failures,
    }
    writeMeta(id, meta)
    // 可编辑模板复制 + 画幅适配 + 镜号注入后本身就是完整工程：直接标记可用，
    // 避免 Agent 只做了 create 却因为没再写一次源码而误报“未完成独立工程”。
    const ready = fromTemplate &&
      motionSourceReady(fs.readFileSync(indexFile, 'utf8'), { width, height, shotId })
    return {
      ...meta,
      sourceReady: ready,
      entryUrl: `/local/motion/view/${encodeURIComponent(id)}/index.html`,
    }
  }

  /**
   * 复制一个动效工程为完全独立的副本。
   * 分割 / 复制时间轴片段后，两段必须各有自己的工程目录：改一段的源码、
   * 参数或渲染产物都不能波及另一段。`.hyperframes` 只是渲染缓存，不随复制带走。
   */
  function cloneProject(body) {
    const sourceId = safeId(body?.id)
    const sourceMeta = readMeta(sourceId)
    if (!sourceMeta) throw new Error('动效工程不存在')
    const id = `motion_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
    const dir = projectDir(id)
    const sourceDir = projectDir(sourceId)
    try {
      fs.mkdirSync(dir, { recursive: true })
      fs.cpSync(sourceDir, dir, {
        recursive: true,
        filter: (src) => path.basename(src) !== '.hyperframes',
      })
      const now = Date.now()
      const meta = {
        ...sourceMeta,
        id,
        name: String(body?.name || sourceMeta.name || '未命名动效').slice(0, 120),
        createdAt: now,
        updatedAt: now,
        ephemeral: false,
      }
      const duration = compositionDuration(dir)
      if (duration > 0) meta.duration = duration
      fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(meta, null, 2))
      return {
        ...meta,
        sourceReady: motionSourceReady(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), {
          width: Number(meta.width) || 0,
          height: Number(meta.height) || 0,
          shotId: String(meta.shotId || ''),
        }),
        entryUrl: `/local/motion/view/${encodeURIComponent(id)}/index.html`,
      }
    } catch (error) {
      fs.rmSync(dir, { recursive: true, force: true })
      throw error
    }
  }

  /** 代码动画里的 GSAP CDN 换成本机副本；其他外链脚本保留，避免误删用户依赖。 */
  function localizeAnimationScripts(id, source) {
    const gsapDist = path.join(rootDir, 'node_modules', 'gsap', 'dist')
    const assetDir = path.join(projectDir(id), 'assets')
    let changed = false
    const next = String(source || '').replace(
      /<script\b[^>]*\bsrc=(["'])(https?:\/\/[^"']+)\1[^>]*>\s*<\/script>/gi,
      (tag, _quote, url) => {
        let base = ''
        try {
          base = path.basename(new URL(url).pathname)
        } catch {
          base = ''
        }
        const local = base ? path.join(gsapDist, base) : ''
        if (!local || !fs.existsSync(local)) return tag
        const target = path.join(assetDir, base)
        if (!fs.existsSync(target)) {
          fs.mkdirSync(assetDir, { recursive: true })
          fs.copyFileSync(local, target)
        }
        changed = true
        return tag.replace(url, `assets/${base}`)
      },
    )
    return { source: next, changed }
  }

  /**
   * 给出口碑整片导出用的临时代码动画工程：只用于渲染一次，不进入用户工程列表，
   * 导出结束后由 /local/motion/discard (cleanupGenerated) 连同产物一起清掉。
   */
  async function createAnimationProject(body) {
    const name = String(body?.name || '代码动画').slice(0, 120)
    const source = typeof body?.source === 'string' ? body.source : ''
    const language = ['html', 'jsx', 'tsx'].includes(String(body?.sourceType || ''))
      ? String(body.sourceType)
      : 'html'
    const width = Math.max(64, Math.round(Number(body?.width) || 1280))
    const height = Math.max(64, Math.round(Number(body?.height) || 720))
    const fps = Math.max(12, Math.min(60, Math.round(Number(body?.fps) || 30)))
    const duration = Math.min(600, Math.max(0.1, Number(body?.duration) || 0))
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('代码动画缺少导出时长')
    let prepared
    try {
      prepared = prepareAnimationCompositionSource(source, {
        language,
        name,
        width,
        height,
        duration,
      })
      validateMotionCompositionSource(prepared)
    } catch (error) {
      throw new Error(`代码动画「${name}」无法转换为可导出画面：${String(error?.message || error)}`)
    }
    const id = `anim_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
    const dir = projectDir(id)
    fs.mkdirSync(dir, { recursive: true })
    try {
      const gsapSource = path.join(rootDir, 'node_modules', 'gsap', 'dist', 'gsap.min.js')
      if (fs.existsSync(gsapSource)) {
        fs.mkdirSync(path.join(dir, 'assets'), { recursive: true })
        fs.copyFileSync(gsapSource, path.join(dir, 'assets', 'gsap.min.js'))
      }
      const localized = localizeAnimationScripts(id, prepared)
      fs.writeFileSync(path.join(dir, 'index.html'), localized.source)
      const meta = {
        id,
        name,
        entry: 'index.html',
        templateId: '',
        templateWidth: 0,
        templateHeight: 0,
        sourceUrl: '',
        width,
        height,
        fps,
        language,
        ephemeral: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        params: {},
        missingFiles: [],
      }
      writeMeta(id, meta)
      return {
        ...meta,
        sourceReady: true,
        entryUrl: `/local/motion/view/${encodeURIComponent(id)}/index.html`,
      }
    } catch (error) {
      fs.rmSync(dir, { recursive: true, force: true })
      throw error
    }
  }

  function removeGeneratedFor(id) {
    for (const root of outputRoots) {
      try {
        for (const name of fs.readdirSync(root)) {
          if (name.startsWith(`${id}-`) && name.endsWith('.mp4')) {
            fs.rmSync(path.join(root, name), { force: true })
          }
        }
      } catch {
        // 产物目录不存在或清理失败不影响主流程。
      }
    }
  }

  /** 上次异常退出可能留下临时工程/产物；启动时统一清掉，不污染用户素材目录。 */
  function pruneEphemeralProjects() {
    try {
      for (const entry of fs.readdirSync(projectRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const meta = readMeta(entry.name)
        if (!meta?.ephemeral) continue
        fs.rmSync(projectDir(entry.name), { recursive: true, force: true })
        removeGeneratedFor(entry.name)
      }
      for (const root of outputRoots) {
        for (const name of fs.readdirSync(root)) {
          if (name.startsWith('anim_') && name.endsWith('.mp4')) {
            fs.rmSync(path.join(root, name), { force: true })
          }
        }
      }
    } catch {
      // 清理只是卫生措施，失败不阻塞服务启动。
    }
  }

  /** 模板库内置的原创音效也可直接导入当前动效工程。 */
  function importLibraryAsset(id, source) {
    const assetId = source.slice(4).trim()
    if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(assetId)) {
      throw new Error('模板库资源 ID 不合法。')
    }
    const publicRoot = path.join(rootDir || MODULE_ROOT, 'public')
    const file = path.resolve(publicRoot, 'sfx', `${assetId}.wav`)
    if (!file.startsWith(path.resolve(publicRoot, 'sfx') + path.sep) || !fs.existsSync(file)) {
      throw new Error(`音效库里没有 ${assetId}，请检查模板库音效 ID。`)
    }
    let meta = null
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(publicRoot, 'sfx', 'manifest.json'), 'utf8'))
      meta = (manifest.items || []).find((item) => item.id === assetId) || null
    } catch {
      meta = null
    }
    const relativeTarget = `assets/sfx/${assetId}.wav`
    const target = resolveInside(id, relativeTarget)
    if (!target) throw new Error('工程素材路径不合法')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(file, target)
    writeMeta(id, {})
    return {
      ok: true,
      kind: 'sfx',
      motionId: id,
      libraryId: assetId,
      path: relativeTarget,
      url: `/local/motion/view/${encodeURIComponent(id)}/${relativeTarget.split('/').map(encodeURIComponent).join('/')}`,
      meta: meta
        ? {
            name: meta.name,
            durationSec: meta.durationSec,
            peakAtSec: meta.peakAtSec,
            volume: meta.volume,
            loop: meta.loop,
            license: meta.license,
            hint: `把 data-start 设为 anchorSec - ${meta.peakAtSec}（不早于 0），让峰值落在动作点上；参考标签：<audio id="sfx-${assetId}" src="./${relativeTarget}" data-start="0.000" data-duration="${meta.durationSec.toFixed(3)}" data-track-index="8" data-volume="${Number(meta.volume).toFixed(2)}"></audio>`,
          }
        : null,
    }
  }

  function importAsset(body) {
    const id = safeId(body?.id)
    if (!readMeta(id)) throw new Error('动效工程不存在')
    const source = String(body?.source || '').trim()
    if (source.startsWith('sfx:')) {
      return importLibraryAsset(id, source)
    }
    let parsed
    try {
      parsed = new URL(source, 'http://127.0.0.1')
    } catch {
      throw new Error('素材地址不合法')
    }
    // 旧项目可能把上传地址存成带端口或 localhost 的绝对 URL；这里只读取本机文件，
    // 因此按 host 白名单和固定目录判断，不再因为端口/主机写法不同误拦截。
    const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]'])
    if (!localHosts.has(parsed.hostname) || !parsed.pathname.startsWith('/generated/uploads/')) {
      throw new Error('只允许导入本机 generated/uploads 里的上传素材')
    }
    const uploadRoot = uploadsRoot
    let relative
    try {
      relative = decodeURIComponent(parsed.pathname.slice('/generated/uploads/'.length))
    } catch {
      throw new Error('素材地址编码不合法')
    }
    const sourceFile = path.resolve(uploadRoot, relative)
    if (!sourceFile.startsWith(uploadRoot + path.sep) || !fs.existsSync(sourceFile) || !fs.statSync(sourceFile).isFile()) {
      throw new Error('上传素材不存在或路径不合法')
    }
    const requested = path.basename(String(body?.fileName || path.basename(sourceFile)))
    const extension = path.extname(sourceFile).toLowerCase()
    const stem = path.basename(requested, path.extname(requested))
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '-')
      .trim()
      .slice(0, 72) || 'asset'
    const key = crypto.createHash('sha256').update(sourceFile).digest('hex').slice(0, 8)
    const relativeTarget = `assets/uploads/${key}-${stem}${extension}`
    const target = resolveInside(id, relativeTarget)
    if (!target) throw new Error('工程素材路径不合法')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(sourceFile, target)
    writeMeta(id, {})
    return {
      ok: true,
      motionId: id,
      path: relativeTarget,
      url: `/local/motion/view/${encodeURIComponent(id)}/${relativeTarget.split('/').map(encodeURIComponent).join('/')}`,
    }
  }

  /** 运行本机渲染工具并收集输出；check / preview 都需要 JSON 结果。 */
  function runMotionCli(args, { timeoutMs = 120_000 } = {}) {
    const cli = path.join(rootDir, 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs')
    if (!fs.existsSync(cli)) throw new Error('渲染组件缺失，请先在项目目录执行 npm install。')
    const esbuild = resolveMotionEsbuild({ rootDir })
    if (!esbuild.ready) {
      const error = new Error(
        `动效运行组件缺失（esbuild）：安装包不完整，请重新安装 Stepframe。${esbuild.reason ? `（${esbuild.reason}）` : ''}`,
      )
      error.code = 'MOTION_RUNTIME_UNAVAILABLE'
      throw error
    }
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [cli, ...args], {
        cwd: rootDir,
        shell: false,
        env: motionRenderEnvironment(),
      })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error(`渲染命令超时（${Math.round(timeoutMs / 1000)}s）`))
      }, timeoutMs)
      child.stdout.on('data', (chunk) => {
        stdout = (stdout + String(chunk)).slice(-4_000_000)
      })
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + String(chunk)).slice(-200_000)
      })
      child.on('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        resolve({ code, stdout, stderr })
      })
    })
  }

  function parseCliJson(stdout) {
    const text = String(stdout || '').trim()
    if (!text) return null
    try {
      return JSON.parse(text)
    } catch {
      // CLI 偶尔在 JSON 前后打印提示行，取最后一段完整 JSON。
      const lines = text.split('\n').filter((line) => line.trim().startsWith('{'))
      for (let index = lines.length - 1; index >= 0; index -= 1) {
        try {
          return JSON.parse(lines[index])
        } catch {
          // 继续向前找。
        }
      }
      const start = text.indexOf('{')
      const end = text.lastIndexOf('}')
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(text.slice(start, end + 1))
        } catch {
          return null
        }
      }
      return null
    }
  }

  /**
   * 一帧同时取 RGB 与灰度：
   * - RGB 用于配色 / 强调色面积体检；
   * - 灰度用于空白、静止这类成片级判断。
   * 一次解码两用，避免每个采样帧起两次 ffmpeg。
   */
  function framePixels(file) {
    const env = motionRenderEnvironment()
    const ffmpeg = env.HYPERFRAMES_FFMPEG_PATH || bundledToolPath('ffmpeg') || 'ffmpeg'
    const result = spawnSync(ffmpeg, [
      '-v', 'error',
      '-i', file,
      '-vf', 'scale=64:36:flags=area',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      '-',
    ], { maxBuffer: 8_000_000, timeout: 20_000 })
    if (result.status !== 0 || !result.stdout?.length) return null
    const rgb = result.stdout
    const pixels = Math.floor(rgb.length / 3)
    const gray = Buffer.alloc(pixels)
    for (let index = 0; index < pixels; index += 1) {
      gray[index] = Math.round(rgb[index * 3] * 0.299 + rgb[index * 3 + 1] * 0.587 + rgb[index * 3 + 2] * 0.114)
    }
    return { rgb, gray }
  }

  /** 读取工程里的文本源码，供审美体检使用；跳过依赖与产物目录。 */
  function readProjectSources(id) {
    const root = projectDir(id)
    const files = []
    let budget = 2_500_000
    const walk = (dir, depth) => {
      if (depth > 4 || budget <= 0) return
      let entries = []
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (/^(node_modules|\.git|\.hyperframes|out|dist|bundle)$/i.test(entry.name)) continue
          walk(full, depth + 1)
          continue
        }
        if (!entry.isFile() || !/\.(html?|css|jsx?|mjs|vue|svelte)$/i.test(entry.name)) continue
        // 本地化进来的第三方库（gsap.min.js 等）不参与审美统计。
        if (/\.min\.(?:js|css)$/i.test(entry.name) || /^(?:gsap|three|lottie|anime|chart|d3|pixi|matter)[.\-_]/i.test(entry.name)) continue
        let size = 0
        try {
          size = fs.statSync(full).size
        } catch {
          continue
        }
        if (size > 400_000 || size > budget) continue
        try {
          files.push({
            path: path.relative(root, full).split(path.sep).join('/'),
            content: fs.readFileSync(full, 'utf8'),
          })
          budget -= size
        } catch {
          /* 单个文件读不到就跳过，不影响整体体检 */
        }
      }
    }
    walk(root, 0)
    return files
  }

  /**
   * 抓帧并给出成片级判定：首帧空白、开场信息量不足、整镜静止、结尾空白。
   * 返回的 url 走 /local/motion/view，前端和模型都能直接查看。
   */
  async function captureFrames(body) {
    const id = safeId(body?.id)
    if (!id || !readMeta(id)) throw new Error('动效工程不存在')
    const count = Math.max(2, Math.min(8, Number(body?.frames ?? body?.count) || 5))
    const expectedDuration = Math.max(0, Number(body?.duration) || 0)
    const rootDuration = compositionDuration(projectDir(id))
    const outDir = path.join(projectDir(id), '.hyperframes', 'frames')
    fs.rmSync(outDir, { recursive: true, force: true })
    fs.mkdirSync(outDir, { recursive: true })
    const { code, stdout, stderr } = await runMotionCli(
      ['snapshot', projectDir(id), '--json', '--frames', String(count), '--out', outDir],
      { timeoutMs: 240_000 },
    )
    const report = parseCliJson(stdout)
    const list = Array.isArray(report?.frames) ? report.frames : []
    if (!list.length) {
      throw new Error(`画面帧抓取失败（退出码 ${code}）：${stderr.trim().slice(-400) || '无输出'}`)
    }

    const frames = []
    for (const item of list) {
      const file = String(item?.path || '')
      if (!file || !fs.existsSync(file)) continue
      const pixels = framePixels(file)
      if (!pixels) continue
      const relative = path.relative(projectDir(id), file).split(path.sep).map(encodeURIComponent).join('/')
      frames.push({
        time: Number(item?.time) || 0,
        url: `/local/motion/view/${encodeURIComponent(id)}/${relative}`,
        coverage: Number(frameCoverage(pixels.gray).toFixed(4)),
        luma: pixels.gray,
        rgb: pixels.rgb,
      })
    }
    if (!frames.length) throw new Error('画面帧解码失败：本机 ffmpeg 不可用。')

    const craft = evaluateFrameCraft(frames, { rootDuration, expectedDuration })
    const findings = [...craft.findings]
    const { maxDiff, maxChanged, tail } = craft

    // 画面层审美体检：色簇过多、强调色铺太满。与源码层（字体/字号/缓动）互补。
    const meta = readMeta(id) || {}
    const aesthetic = analyzeFrameAesthetic(
      frames.map((frame) => ({ time: frame.time, rgb: frame.rgb })),
      { spec: AESTHETIC_SPEC, width: Number(meta.width) || 1920, height: Number(meta.height) || 1080 },
    )
    findings.push(...aesthetic.findings)

    return {
      ok: true,
      motionId: id,
      frames: frames.map(({ time, url, coverage }) => ({ time, url, coverage })),
      findings,
      aesthetic: {
        spec: aesthetic.spec,
        status: aesthetic.findings.some((item) => item.severity === 'error')
          ? 'fail'
          : aesthetic.findings.length
            ? 'warn'
            : 'pass',
        checks: aesthetic.checks,
        metrics: aesthetic.metrics,
      },
      summary: {
        errorCount: findings.filter((item) => item.severity === 'error').length,
        warningCount: findings.filter((item) => item.severity === 'warning').length,
        motionRange: Number(maxDiff.toFixed(4)),
        changedRatio: Number(maxChanged.toFixed(4)),
        tailChanged: Number(tail.lastChanged.toFixed(4)),
        duration: rootDuration,
      },
    }
  }

  const REVIEW_STAGES = ['lint', 'runtime', 'layout', 'motion', 'contrast', 'craft', 'audio']
  /**
   * 复查校验：复用内置动效检查（lint / runtime / layout / 对比度）。
   * 返回扁平问题列表，前端可直接渲染；CLI 失败时保留日志供排查。
   */
  async function checkProject(body) {
    const id = safeId(body?.id)
    if (!id || !readMeta(id)) throw new Error('动效工程不存在')
    const samples = Math.max(1, Math.min(12, Number(body?.samples) || 5))
    const startedAt = Date.now()
    const { code, stdout, stderr } = await runMotionCli(
      ['check', projectDir(id), '--json', '--samples', String(samples), '--max-issues', '60'],
      { timeoutMs: 240_000 },
    )
    const report = parseCliJson(stdout)
    if (!report) {
      throw new Error(`复查校验没有返回可解析结果（退出码 ${code}）：${stderr.trim().slice(-600) || '无输出'}`)
    }
    const findings = []
    for (const stage of REVIEW_STAGES) {
      const section = report[stage] || {}
      for (const finding of section.findings || []) {
        findings.push({
          stage,
          severity: finding.severity || 'warning',
          code: finding.code || stage,
          message: finding.message || '',
          selector: finding.selector || '',
          sourceFile: finding.sourceFile || 'index.html',
          time: Number(finding.time) || 0,
        })
      }
    }
    const count = (severity) => findings.filter((item) => item.severity === severity).length
    // 源码层审美体检：与官方 check 的字体/安全区/重叠/对比度互补，
    // 阈值来自 pipeline/core/aesthetic-spec.json，和 Agent 读到的规范是同一份。
    const meta = readMeta(id) || {}
    const sourceAesthetic = reviewAesthetic({
      files: readProjectSources(id),
      width: Number(meta.width) || 1920,
      height: Number(meta.height) || 1080,
    })
    findings.push(...sourceAesthetic.findings)
    // 边界审查：文字超出画幅、文字被自己的底色卡片裁切。
    const html = readProjectSources(id).find((file) => /(^|\/)index\.html?$/i.test(file.path))
    if (html) {
      const metaBounds = readMeta(id) || {}
      findings.push(
        ...reviewSourceBounds(html.content, {
          shotId: String(metaBounds.shotId || '').trim(),
          width: Number(metaBounds.width) || 1920,
          height: Number(metaBounds.height) || 1080,
        }),
      )
      const required = requestedRequiredDuration(body)
      const timingProblems = motionTimingProblems(html.content, required)
      for (const problem of timingProblems) {
        findings.push({
          stage: 'motion',
          severity: 'error',
          code: 'short_duration',
          message: `${problem}（需要 ${required} 秒）`,
          selector: '[data-composition-id]',
          sourceFile: 'index.html',
          time: 0,
        })
      }
    }
    return {
      // 传输成功固定为 ok:true；是否通过复查用 passed，避免前端把“有 error”误判成接口失败。
      ok: true,
      passed: findings.every((item) => item.severity !== 'error'),
      motionId: id,
      checkedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      browserSkipped: !!report.browserSkipped,
      summary: {
        errorCount: count('error'),
        warningCount: count('warning'),
        infoCount: count('info'),
        findings: findings.length,
      },
      aesthetic: {
        spec: sourceAesthetic.spec,
        score: sourceAesthetic.score,
        status: sourceAesthetic.status,
        checks: sourceAesthetic.checks,
        metrics: sourceAesthetic.metrics,
      },
      findings,
      log: stderr.trim().slice(-4000),
    }
  }

  const renderQueue = []
  const activeRenders = new Set()

  /** 短动效固定单 worker，多个工程之间按 CPU 核数受控并行；长工程仍由内部多 worker 处理。 */
  function pumpRenderQueue() {
    const limit = resolveRenderConcurrency()
    while (activeRenders.size < limit && renderQueue.length) {
      const next = renderQueue.shift()
      activeRenders.add(next)
      next.status = 'running'
      next.startedRenderingAt = Date.now()
      void runRender(next).then(async () => {
        if (next.status !== 'succeeded' || next.trimmed) return
        await archiveLocalOutputs({
          source: 'video', key: next.id, createdAt: next.createdAt, projectId: next.projectId,
          project: next.projectName, model: 'HyperFrames', duration: next.duration,
          assets: [{ file: next.output, kind: 'video', ext: 'mp4' }],
        }, { root: historyRoot })
      }).finally(() => {
        activeRenders.delete(next)
        pumpRenderQueue()
      })
    }
  }

  function runRender(job) {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, job.args, {
        cwd: job.dir,
        shell: false,
        env: motionRenderEnvironment(),
      })
      const append = (text) => {
        job.log = (job.log + text).slice(-8000)
        const progress = parseRenderProgress(text)
        if (progress) job.progress = progress
      }
      child.stdout.on('data', (chunk) => append(String(chunk)))
      child.stderr.on('data', (chunk) => append(String(chunk)))
      child.on('error', (error) => {
        job.status = 'failed'
        job.error = String(error?.message || error)
        job.finishedAt = Date.now()
        resolve()
      })
      child.on('close', async (code) => {
        job.finishedAt = Date.now()
        if (code !== 0 || !fs.existsSync(job.output)) {
          job.status = 'failed'
          job.error = job.error || `渲染进程退出码 ${code}`
          resolve()
          return
        }
        // 有文件不等于有画面：用 ffprobe 实测时长/帧数，和工程时长对齐后才算成功。
        const probe = await probeVideo(job.output, ffprobeBinary(motionRenderEnvironment()))
        if (!probe.ok) {
          job.probeError = probe.error
          job.status = 'succeeded'
          job.url = outputUrl(job.output)
          resolve()
          return
        }
        job.probe = {
          width: probe.width,
          height: probe.height,
          codec: probe.codec,
          duration: probe.duration,
          frames: probe.frames,
        }
        const expected = Number(job.duration) || 0
        const tolerance = Math.max(0.2, 2 / (Number(job.fps) || 30))
        if (expected > 0 && Math.abs(probe.duration - expected) > tolerance) {
          job.status = 'failed'
          job.error = `导出时长 ${probe.duration.toFixed(2)}s 与工程 ${expected}s 不一致`
          resolve()
          return
        }
        job.progress = {
          pct: 100,
          code: 'done',
          label: '完成',
          done: probe.frames,
          total: probe.frames,
        }
        job.status = 'succeeded'
        job.url = outputUrl(job.output)
        resolve()
      })
    })
  }

  async function startRender(body) {
    const id = safeId(body?.id)
    const meta = readMeta(id)
    if (!meta) throw new Error('动效工程不存在')
    const cli = path.join(rootDir, 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs')
    if (!fs.existsSync(cli)) {
      throw new Error('渲染组件缺失：安装包里没有渲染工具。请重新安装 Stepframe。')
    }
    const runtime = motionRenderRuntime({ rootDir })
    if (!runtime.esbuildReady) {
      throw new Error(
        `导出 MP4 需要 esbuild 运行时组件：当前安装包不完整，请重新安装 Stepframe。${runtime.esbuildError ? `（${runtime.esbuildError}）` : ''}`,
      )
    }
    if (!runtime.browserReady) {
      throw new Error('导出 MP4 需要内置 Chromium：当前安装包缺少渲染浏览器，请重新安装 Stepframe。')
    }
    if (!runtime.ffmpegReady) {
      throw new Error(
        '导出 MP4 需要 FFmpeg：当前设备没有可用的 ffmpeg。macOS 可执行 brew install ffmpeg，或把 ffmpeg/ffprobe 放进安装包的 Resources/ffmpeg。',
      )
    }

    const dir = projectDir(id)
    const fps = Number(meta.fps) || 30
    const fullDuration = compositionDuration(dir)
    // 时间轴片段只用前 N 秒：只渲染这一段，48s 模板不必整段出片。
    // 片段从合成 0 秒开始读，所以 end = trimStart + clip.duration 即可。
    const requestedEnd = Math.max(0, Number(body?.end) || 0)
    const requiredDuration = requestedRequiredDuration(body)
    const requiredSpan = Math.max(requestedEnd, requiredDuration)
    if (requiredSpan > 0 && fullDuration > 0 && requiredSpan > fullDuration + 0.05) {
      throw new Error(
        `时间轴片段需要 ${requiredSpan.toFixed(2)} 秒，但工程根合成只有 ${fullDuration.toFixed(2)} 秒；请先延长动效工程与时间线，让动画撑满片段时长后再导出。`,
      )
    }
    // 成片规范门禁：与内置 render_motion_project 一致，出片前先看真实帧。
    // 只有用户明确要求跳过规范时才允许传 force=true。
    if (body?.force !== true) {
      const expectedDuration = requestedEnd > 0 ? Math.min(requestedEnd, fullDuration || requestedEnd) : fullDuration
      let framesReport = null
      try {
        framesReport = await captureFrames({ id, frames: 5, duration: expectedDuration })
      } catch (error) {
        const message = String(error?.message || error)
        if (isMotionRuntimeUnavailableMessage(message)) {
          throw new Error(`动效运行环境暂不可用（${message}）：这是检测/渲染组件问题，不是源码问题；请先修复运行环境。`)
        }
      }
      const blocking = (framesReport?.findings || []).filter(
        (finding) => finding.severity === 'error' && MOTION_FRAME_BLOCK_CODES.has(finding.code),
      )
      if (blocking.length) throw new Error(motionRenderBlockMessage(blocking))
    }
    const duration = requestedEnd > 0 && fullDuration > 0
      ? Math.min(requestedEnd, fullDuration)
      : fullDuration
    const trimmed = duration > 0 && fullDuration > 0 && duration < fullDuration - 0.001
    // 文件名带上渲染区间，恢复旧项目时才能确认这份产物够不够长。
    // 并行渲染同一毫秒内可能产生同名文件，顺延时间戳直到文件名唯一。
    let stamp = Date.now()
    let output = path.join(exportRoot, `${id}-${stamp}${trimmed ? `-e${Math.round(duration * 1000)}` : ''}.mp4`)
    while (fs.existsSync(output)) {
      stamp += 1
      output = path.join(exportRoot, `${id}-${stamp}${trimmed ? `-e${Math.round(duration * 1000)}` : ''}.mp4`)
    }
    const { args, workers } = buildRenderArgs({
      cli,
      dir,
      output,
      fps,
      duration: fullDuration,
      end: trimmed ? duration : 0,
      params: meta.params,
    })

    const job = {
      id: `render_${crypto.randomUUID().slice(0, 8)}`,
      projectId: id,
      projectName: meta.name,
      dir,
      output,
      args,
      fps,
      duration,
      fullDuration,
      trimmed,
      workers,
      status: 'queued',
      log: '',
      progress: { pct: 0, code: 'queued', label: '排队中', done: 0, total: 0 },
      createdAt: Date.now(),
    }
    jobs.set(job.id, job)
    renderQueue.push(job)
    pumpRenderQueue()
    return { jobId: job.id, workers, duration, queued: job.status === 'queued' }
  }

  /**
   * 让旧项目能在打开时把丢失的渲染片段重新接回最近一次真实产物。
   * `end` 是时间轴实际需要的秒数：短于它的旧产物不能复用，否则后半段黑场。
   */
  function latestRender(id, end = 0) {
    if (!readMeta(id)) throw new Error('动效工程不存在')
    const prefix = `${id}-`
    const requestedEnd = Math.max(0, Number(end) || 0)
    const renders = outputRoots
      .flatMap((root) => {
        try {
          return fs.readdirSync(root)
            .filter((name) => name.startsWith(prefix) && name.endsWith('.mp4'))
            .map((name) => {
              const file = path.join(root, name)
              const stat = fs.statSync(file)
              const match = name.match(/-e(\d+)\.mp4$/)
              return {
                name,
                file,
                mtime: stat.mtimeMs,
                // 没有后缀的是完整渲染（旧版本也没有 --end），任何区间都能复用。
                end: match ? Number(match[1]) / 1000 : 0,
              }
            })
        } catch {
          return []
        }
      })
      .filter((item) => (requestedEnd ? item.end === 0 || item.end >= requestedEnd - 0.001 : item.end === 0))
      .sort((left, right) => right.mtime - left.mtime)
    const newest = renders[0]
    if (!newest) return { ok: true, url: '', updatedAt: 0, stale: false }
    const entry = resolveInside(id, 'index.html')
    const sourceMtime = entry && fs.existsSync(entry) ? fs.statSync(entry).mtimeMs : 0
    return {
      ok: true,
      url: outputUrl(newest.file),
      updatedAt: newest.mtime,
      sourceUpdatedAt: sourceMtime,
      // 源码在最近一次渲染后又被改过：保留片段但不自动换成过期产物。
      stale: sourceMtime > newest.mtime + 1000,
    }
  }

  return {
    projectRoot,
    exportRoot,
    historyRoot,
    async handle(req, res) {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const pathname = url.pathname
      const readBody = () =>
        new Promise((resolve, reject) => {
          let raw = ''
          req.on('data', (chunk) => {
            raw += chunk
            if (raw.length > 20_000_000) reject(new Error('请求体过大'))
          })
          req.on('end', () => {
            try {
              resolve(raw ? JSON.parse(raw) : {})
            } catch {
              reject(new Error('请求体不是合法 JSON'))
            }
          })
          req.on('error', reject)
        })

      if (pathname === '/local/motion/asset' && req.method === 'GET') {
        const file = await download(url.searchParams.get('url') || '')
        sendFile(res, file)
        return
      }

      if (pathname === '/local/motion/document' && req.method === 'GET') {
        const pack = await readMotionPackage(url.searchParams.get('url') || '')
        res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(pack.document || '# 这条模板没有 motion.md 正文\n')
        return
      }

      if (pathname === '/local/motion/file' && req.method === 'GET') {
        const target = resolveInside(url.searchParams.get('id'), url.searchParams.get('path') || 'index.html')
        if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Not Found')
          return
        }
        res.setHeader('Cache-Control', 'no-store')
        sendFile(res, target)
        return
      }

      /**
       * 目录式预览地址：必须让 index.html 里的相对路径（assets/logo.svg 等）能正常解析。
       * 查询串式的 /file 会让浏览器把 assets/... 解析到 /local/motion/assets/...，Logo 与照片全部 404。
       */
      const viewMatch = pathname.match(/^\/local\/motion\/view\/([^/]+)\/?(.*)$/)
      if (viewMatch && req.method === 'GET') {
        let id = ''
        let relative = ''
        try {
          id = decodeURIComponent(viewMatch[1] || '')
          relative = decodeURIComponent(viewMatch[2] || '') || 'index.html'
        } catch {
          throw new Error('预览路径编码不合法')
        }
        const target = resolveInside(id, relative)
        if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Not Found')
          return
        }
        res.setHeader('Cache-Control', 'no-store')
        sendFile(res, target)
        return
      }

      if (pathname === '/local/motion/list' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, projects: listProjects() })
        return
      }

      if (pathname === '/local/motion/templates' && req.method === 'POST') {
        const catalog = writeTemplateCatalog(await readBody())
        sendJson(res, 200, {
          ok: true,
          updatedAt: catalog.updatedAt,
          totals: { motion: catalog.motion.length, builtin: catalog.builtin.length },
        })
        return
      }

      if (pathname === '/local/motion/templates' && req.method === 'GET') {
        const catalog = readTemplateCatalog()
        const id = url.searchParams.get('id') || ''
        if (id) {
          const found = findMotionTemplate(catalog, id)
          if (!found) {
            sendJson(res, 404, { ok: false, error: '模板目录里没有这个 id，请先 GET /local/motion/templates?query= 检索。' })
            return
          }
          sendJson(res, 200, {
            ok: true,
            ...found,
            // 与内置 read_motion_template 一致：读取模板时附带同一份通用审美规范与成片标准。
            aesthetic: { spec: AESTHETIC_SPEC.id, brief: aestheticBrief() },
            motionStandard: {
              id: MOTION_STANDARD_ID,
              shotBrief: MOTION_SHOT_BRIEF_REQUIREMENTS,
              contract: MOTION_CRAFT_CONTRACT,
              selfCheck: MOTION_CRAFT_SELF_CHECK,
              pipelineSop: ANIMATION_PIPELINE_SOP,
            },
          })
          return
        }
        sendJson(res, 200, {
          ok: true,
          updatedAt: catalog.updatedAt,
          ...filterMotionTemplates(catalog, {
            query: url.searchParams.get('query') || '',
            tag: url.searchParams.get('tag') || '',
            limit: url.searchParams.get('limit') || 8,
          }),
        })
        return
      }

      if (pathname === '/local/motion/create' && req.method === 'POST') {
        const meta = await createProject(await readBody())
        sendJson(res, 200, { ok: true, project: meta })
        return
      }

      if (pathname === '/local/motion/import' && req.method === 'POST') {
        sendJson(res, 200, importAsset(await readBody()))
        return
      }

      if (pathname === '/local/motion/import-sfx' && req.method === 'POST') {
        const body = await readBody()
        const sfxId = String(body.sfxId || body.sfx || body.assetId || '').trim()
        if (!sfxId) throw new Error('缺少 sfxId。')
        sendJson(res, 200, importAsset({ id: body.id || body.motionId, source: `sfx:${sfxId}` }))
        return
      }

      if (pathname === '/local/motion/clone' && req.method === 'POST') {
        sendJson(res, 200, { ok: true, project: cloneProject(await readBody()) })
        return
      }

      if (pathname === '/local/motion/discard' && req.method === 'POST') {
        const body = await readBody()
        const id = safeId(body.id)
        if (!id || !readMeta(id)) throw new Error('动效工程不存在')
        fs.rmSync(projectDir(id), { recursive: true, force: true })
        removeGeneratedFor(id)
        sendJson(res, 200, { ok: true })
        return
      }

      if (pathname === '/local/motion/animation-create' && req.method === 'POST') {
        const project = await createAnimationProject(await readBody())
        sendJson(res, 200, { ok: true, project })
        return
      }

      if (pathname === '/local/motion/read' && req.method === 'POST') {
        const body = await readBody()
        const target = resolveInside(body.id, body.path || 'index.html')
        if (!target || !fs.existsSync(target)) throw new Error('文件不存在')
        sendJson(res, 200, { ok: true, content: fs.readFileSync(target, 'utf8') })
        return
      }

      if (pathname === '/local/motion/write' && req.method === 'POST') {
        const body = await readBody()
        const target = resolveInside(body.id, body.path || 'index.html')
        if (!target) throw new Error('路径不合法')
        const isEntry = (body.path || 'index.html') === 'index.html'
        if (isEntry) {
          validateMotionCompositionSource(body.content)
          assertMotionTimingCovers(body.content, requestedRequiredDuration(body))
        }
        fs.mkdirSync(path.dirname(target), { recursive: true })
        let content = String(body.content ?? '')
        if (isEntry) {
          const localized = localizeMotionScripts(body.id, content)
          content = localized.source
        }
        // 内容没变就不要改文件 mtime：否则一次无改动的保存会让已有渲染产物被判过期。
        const unchanged = fs.existsSync(target) && fs.readFileSync(target, 'utf8') === content
        if (!unchanged) fs.writeFileSync(target, content)
        const project = isEntry ? syncMetaFromSource(body.id, content) : writeMeta(body.id, {})
        const requiredDuration = isEntry ? requestedRequiredDuration(body) : 0
        sendJson(res, 200, {
          ok: true,
          project,
          standard: MOTION_STANDARD_ID,
          ...(isEntry
            ? {
                timing: {
                  requiredDuration,
                  rootDuration: Number(project?.duration) || compositionDuration(projectDir(body.id)),
                },
              }
            : {}),
        })
        return
      }

      if (pathname === '/local/motion/update' && req.method === 'POST') {
        const body = await readBody()
        const id = safeId(body.id)
        if (!readMeta(id)) throw new Error('动效工程不存在')
        const patch = {}
        if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim().slice(0, 120)
        if (body.params && typeof body.params === 'object' && !Array.isArray(body.params)) {
          patch.params = body.params
          // 参数写回 HTML 的默认值：浏览器预览与 CLI 渲染共用同一份事实来源。
          const entry = resolveInside(id, 'index.html')
          if (entry && fs.existsSync(entry)) {
            const source = fs.readFileSync(entry, 'utf8')
            const next = source.replace(
              /data-composition-variables\s*=\s*(['"])([\s\S]*?)\1/,
              (whole, quote, json) => {
                try {
                  const variables = JSON.parse(json)
                  if (!Array.isArray(variables)) return whole
                  for (const variable of variables) {
                    if (variable && typeof variable.id === 'string' && variable.id in body.params) {
                      variable.default = body.params[variable.id]
                    }
                  }
                  return `data-composition-variables='${JSON.stringify(variables).replace(/'/g, '&#39;')}'`
                } catch {
                  return whole
                }
              },
            )
            if (next !== source) fs.writeFileSync(entry, next)
          }
        }
        for (const key of ['width', 'height', 'fps']) {
          if (Number.isFinite(Number(body[key])) && Number(body[key]) > 0) patch[key] = Number(body[key])
        }
        sendJson(res, 200, { ok: true, project: writeMeta(id, patch) })
        return
      }

      if (pathname === '/local/motion/runtime' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, runtime: motionRenderRuntime({ rootDir }) })
        return
      }

      if (pathname === '/local/motion/check' && req.method === 'POST') {
        sendJson(res, 200, await checkProject(await readBody()))
        return
      }

      if (pathname === '/local/motion/frames' && req.method === 'POST') {
        sendJson(res, 200, await captureFrames(await readBody()))
        return
      }

      if (pathname === '/local/motion/render/latest' && req.method === 'GET') {
        sendJson(res, 200, latestRender(url.searchParams.get('id') || '', url.searchParams.get('end') || 0))
        return
      }

      if (pathname === '/local/motion/render' && req.method === 'POST') {
        sendJson(res, 200, { ok: true, ...(await startRender(await readBody())) })
        return
      }

      if (pathname === '/local/motion/render/status' && req.method === 'GET') {
        const job = jobs.get(url.searchParams.get('jobId') || '')
        if (!job) {
          sendJson(res, 404, { ok: false, error: '渲染任务不存在或已随重启清理' })
          return
        }
        sendJson(res, 200, {
          ok: true,
          job: {
            id: job.id,
            status: job.status,
            url: job.url,
            error: job.error,
            log: job.log,
            progress: job.progress,
            probe: job.probe,
            probeError: job.probeError,
            duration: job.duration,
            workers: job.workers,
            startedAt: job.startedRenderingAt || job.createdAt,
            finishedAt: job.finishedAt,
          },
        })
        return
      }

      sendJson(res, 404, { ok: false, error: '未知的动效接口' })
    },
  }
}

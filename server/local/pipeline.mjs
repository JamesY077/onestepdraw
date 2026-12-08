#!/usr/bin/env node
/**
 * 动画成片流水线（6 个阶段，顺序固定）：
 *
 * 1. storyboard — HyperFrames 式分镜规范化，产出 storyboard.json / edl.json
 * 2. transcribe — 本地语音模型转写，产出带时间戳的 transcript.json / subtitles.srt
 * 3. rough      — video-use 规则的粗剪与自动调色，产出 rough.mp4
 * 4. remotion   — 字幕 + 基础动画，产出 remotion-base.mp4
 * 5. polish     — video-shotcraft 的动效与质感分层，产出 final.mp4
 * 6. review     — 成片视觉审查：文字错位、图像扭曲、黑边、空帧，产出 visual 报告
 *
 * 阶段之间只通过产物文件交接，任何一步失败都保留上一步成果，并把
 * degraded / failed 写进 job.json，绝不静默跳过。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import {
  analyzeGrade,
  concatSegments,
  cropBarsToTarget,
  cuesToSrt,
  cutSegment,
  extractAudio,
  extractAudioRange,
  gradeFilterFromStats,
  imageToClip,
  measureAudioLevel,
  motionProfile,
  probeMedia,
  resolveGrade,
  resolveTool,
  run,
  solidClip,
} from '../../pipeline/core/media.mjs'
import { buildEdl, edlIssues, mapOutputToSource } from '../../pipeline/core/edl.mjs'
import { buildFilmSpec, BASE_POLISH, SHOTCRAFT_POLISH } from '../../pipeline/core/film.mjs'
import { normalizeStoryboard, fallbackCues } from '../../pipeline/core/storyboard.mjs'
import { correctWithNarration, findMidWordCuts, parseAsrJson } from '../../pipeline/core/transcript.mjs'
import { alignShotsToNarration, narrationTotalDuration } from '../../pipeline/core/align.mjs'
import { reviewVisual } from '../../pipeline/core/visual.mjs'
import { archDirName, bundledBrowserPath, bundledToolPath } from './motion.mjs'

const require = createRequire(import.meta.url)
// Remotion 默认会发匿名遥测；桌面版必须能离线跑，直接关掉。
process.env.REMOTION_DISABLE_TELEMETRY = '1'
/** 服务端占位：渲染时替换成本地服务的 rough.mp4 地址（或 CLI 兜底的 public 文件名）。 */
const JOB_VIDEO = '__pipeline_rough__'

/** 打包后 @remotion/renderer 随 App 的 node_modules 一起分发。 */
function resolveRenderer() {
  try {
    return require.resolve('@remotion/renderer')
  } catch {
    return ''
  }
}

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const PIPELINE_STAGES = [
  { id: 'storyboard', name: '分镜规划（HyperFrames）' },
  { id: 'transcribe', name: '语音转写与旁白对齐' },
  { id: 'sources', name: '按旁白时长准备画面' },
  { id: 'rough', name: '自动粗剪与调色（video-use）' },
  { id: 'remotion', name: '字幕与基础动画（Remotion）' },
  { id: 'polish', name: '动效与质感优化（video-shotcraft）' },
  { id: 'review', name: '成片视觉审查' },
]

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi'])
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.bmp'])

const safeId = (value) => (/^pipe_[A-Za-z0-9-]{6,40}$/.test(String(value || '')) ? String(value) : '')

/**
 * 配音优先：只有每一镜都拿到旁白文案时才启用，避免老请求被误改时长。
 * 文案来源优先级：shotNarration[id] → body.shots[i].narration → shot.narration。
 */
function narrationLinesFor(body, storyboard) {
  const lines = (storyboard?.shots || []).map((shot, index) => {
    const direct = body?.shotNarration?.[shot.id] ?? body?.narrationLines?.[shot.id]
    const fromShot = Array.isArray(body?.shots)
      ? body.shots.find((item) => String(item?.id || '') === shot.id)?.narration
      : ''
    return String(direct ?? fromShot ?? shot.narration ?? '').trim()
  })
  return lines.length && lines.every(Boolean) ? lines : null
}
const round = (value) => Number(Number(value).toFixed(3))
const nowIso = () => new Date().toISOString()

class StageSkip extends Error {
  constructor(message) {
    super(message)
    this.name = 'StageSkip'
  }
}

/** 外部 Agent 取消任务：阶段之间只通过产物交接，所以在这里停下是安全的。 */
class CancelledError extends Error {
  constructor() {
    super('任务已取消。')
    this.name = 'CancelledError'
  }
}

function assertNotCancelled(job) {
  if (job?.cancelRequested) throw new CancelledError()
}

/**
 * 内置语音模型（步帧语音模型 v1）：只有一个版本，校验完整大小，
 * 下载中断的残片只有前缀，直接跑会触发断言。
 */
const ASR_MODEL_BYTES = {
  'stepframe-asr-v1.bin': 190085487,
}

/** 模型文件必须带正确的文件头，且不小于已知完整体积的 95%（防止把下载残片当成可用模型）。 */
export function asrModelUsable(file) {
  if (!file || !fs.existsSync(file)) return false
  try {
    const stat = fs.statSync(file)
    if (stat.size < 10 * 1024 * 1024) return false
    const magic = Buffer.alloc(4)
    const fd = fs.openSync(file, 'r')
    fs.readSync(fd, magic, 0, 4, 0)
    fs.closeSync(fd)
    if (magic.readUInt32LE(0) !== 0x67676d6c) return false
    const expected = ASR_MODEL_BYTES[path.basename(file)]
    if (expected && stat.size < expected * 0.95) return false
    return true
  } catch {
    return false
  }
}

export function resolveFfmpegBin(rootDir = MODULE_ROOT) {
  // App 里没有系统 ffmpeg：先找 Resources/ffmpeg，再退回 PATH。
  return process.env.STEPFRAME_FFMPEG || bundledToolPath('ffmpeg', { rootDir }) || resolveTool('ffmpeg', 'ffmpeg')
}

export function resolveFfprobeBin(rootDir = MODULE_ROOT) {
  return process.env.STEPFRAME_FFPROBE || bundledToolPath('ffprobe', { rootDir }) || resolveTool('ffprobe', 'ffprobe')
}

/**
 * Remotion 合成器（Rust 二进制 + 自带 ffmpeg/libav）。
 *
 * 默认情况下 @remotion/renderer 会去 node_modules 里找
 * @remotion/compositor-<平台>-<架构>，但打包版按架构只带一套，放在
 * Resources/compositor。不同架构最低系统不同，也不能混用。
 */
export function resolveCompositorBinaries(rootDir = MODULE_ROOT) {
  const candidates = [
    process.env.STEPFRAME_COMPOSITOR_DIR,
    process.resourcesPath ? path.join(process.resourcesPath, 'compositor') : '',
    path.join(rootDir, '.runtime', 'compositor', archDirName()),
  ].filter(Boolean)
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'remotion'))) || ''
}

export function resolveAsrRuntime({ rootDir = MODULE_ROOT } = {}) {
  const binaryCandidates = [
    process.env.STEPFRAME_ASR_BIN,
    process.resourcesPath ? path.join(process.resourcesPath, 'asr', 'bin', 'stepframe-asr') : '',
    path.join(rootDir, '.runtime', 'tools', 'asr', 'bin', 'stepframe-asr'),
  ].filter(Boolean)
  const modelCandidates = [
    process.env.STEPFRAME_ASR_MODEL,
    process.resourcesPath ? path.join(process.resourcesPath, 'asr', 'models', 'stepframe-asr-v1.bin') : '',
    path.join(rootDir, '.runtime', 'asr', 'models', 'stepframe-asr-v1.bin'),
  ].filter(Boolean)
  const binary = binaryCandidates.find((file) => fs.existsSync(file)) || ''
  const model = modelCandidates.find((file) => asrModelUsable(file)) || ''
  return { binary, model, ready: !!binary && !!model, modelNote: model ? '' : '语音模型缺失或不完整' }
}

/**
 * 给对话附件用的即时转写：任意音视频 → 16k 单声道 WAV → 本地语音模型。
 * 与流水线共用同一套运行时与模型，不额外联网。
 */
/**
 * 已知旁白文本 → 转写初始提示。同音字（洞察/动差、榜单/绑单）靠它纠正，
 * 时间戳仍然来自真实音频，逐字高亮的事实依据不变。
 */
export function asrNarrationHint(storyboard, narration) {
  const explicit = String(narration || '').replace(/\s+/g, ' ').trim()
  if (explicit) return explicit.slice(0, 600)
  const fromShots = (storyboard?.shots || [])
    .map((shot) => String(shot.caption || shot.label || '').trim())
    .filter(Boolean)
    .join(' ')
  return fromShots.replace(/\s+/g, ' ').trim().slice(0, 600)
}

export async function transcribeAudioFile(file, { rootDir = MODULE_ROOT, language = 'auto', prompt = '' } = {}) {
  const asr = resolveAsrRuntime({ rootDir })
  if (!asr.ready) throw new Error('本地语音模型不可用，无法转写音频')
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-transcribe-'))
  try {
    const wav = path.join(temp, 'audio.wav')
    await run(resolveFfmpegBin(rootDir), [
      '-y', '-hide_banner', '-nostats', '-loglevel', 'error',
      '-i', file,
      '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
      wav,
    ])
    const base = path.join(temp, 'transcript')
    // 已知旁白文本作为初始提示：同音字（洞察/动差、榜单/绑单）不再被听错，
    // 时间戳仍然来自真实音频，不影响逐字高亮的事实依据。
    const hint = String(prompt || '').replace(/\s+/g, ' ').trim().slice(0, 600)
    const args = [
      '-m', asr.model,
      '-f', wav,
      '-l', String(language || 'auto'),
      '-oj', '-ojf', '-ml', '24', '-sow', '-np',
      '-t', String(Math.max(2, Math.min(8, os.cpus().length || 4))),
      '-of', base,
    ]
    if (hint) args.push('--prompt', hint)
    await run(asr.binary, args, { timeout: 30 * 60 * 1000 })
    const raw = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'))
    const parsed = parseAsrJson(raw)
    return hint ? correctWithNarration(parsed, hint) : parsed
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

/**
 * 语音模型报错时只给出结论：内部运行时日志不该原样进用户可见的提示，
 * 但保留超时和退出码，方便排查是不是机器太慢或文件损坏。
 */
export function asrFailureDetail(error) {
  const raw = String(error?.message || error || '')
  if (!raw) return '未知错误'
  if (raw.includes('超时')) return '转写超时（音频过长或机器负载过高），可先导出无字幕版本'
  const code = (raw.match(/退出码\s*(-?\d+)/) || [])[1]
  return code ? `本地语音模型运行失败（退出码 ${code}）` : '本地语音模型运行失败'
}

export function createPipelineService({ dataDir, rootDir = MODULE_ROOT, sendJson, sendFile, getServerUrl }) {
  const pipelineRoot = path.join(dataDir, 'generated', 'pipeline')
  const remotionRoot = path.join(rootDir, 'pipeline', 'remotion')
  const jobs = new Map()
  const queue = []
  let pumping = false

  fs.mkdirSync(pipelineRoot, { recursive: true })

  const jobDir = (id) => path.join(pipelineRoot, safeId(id))
  const jobFile = (id) => path.join(jobDir(id), 'job.json')

  const ffmpegBin = () => resolveFfmpegBin(rootDir)
  const ffprobeBin = () => resolveFfprobeBin(rootDir)
  const asrRuntime = () => resolveAsrRuntime({ rootDir })

  function remotionRuntime() {
    const cli = path.join(remotionRoot, 'node_modules', '@remotion', 'cli', 'remotion-cli.js')
    // 打包后不再随 App 带 Remotion 的 node_modules：构建期把合成预编译成静态 bundle，
    // 运行时只依赖体积很小的 @remotion/renderer。
    const bundle = path.join(remotionRoot, 'bundle')
    const browser = process.env.REMOTION_BROWSER_EXECUTABLE || bundledBrowserPath({ rootDir }) || ''
    const compositor = resolveCompositorBinaries(rootDir)
    const apiReady = !!resolveRenderer() && fs.existsSync(path.join(bundle, 'index.html')) && !!browser
    const cliReady = fs.existsSync(cli) && !!browser
    return {
      cli,
      bundle,
      browser,
      compositor,
      apiReady,
      installed: apiReady || fs.existsSync(cli),
      ready: apiReady || cliReady,
    }
  }

  function runtimeReport() {
    const asr = asrRuntime()
    const remotion = remotionRuntime()
    return {
      ok: true,
      platform: process.platform,
      arch: process.arch,
      systemVersion: typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : os.release(),
      ffmpeg: ffmpegBin(),
      ffprobe: ffprobeBin(),
      asr: { ...asr, model: asr.model || '', binary: asr.binary || '' },
      remotion,
      stages: PIPELINE_STAGES,
    }
  }

  function readJob(id) {
    const key = safeId(id)
    if (!key) return null
    if (jobs.has(key)) return jobs.get(key)
    const file = jobFile(key)
    if (!fs.existsSync(file)) return null
    try {
      const job = JSON.parse(fs.readFileSync(file, 'utf8'))
      jobs.set(key, job)
      return job
    } catch {
      return null
    }
  }

  function saveJob(job) {
    job.updatedAt = Date.now()
    fs.mkdirSync(jobDir(job.id), { recursive: true })
    fs.writeFileSync(jobFile(job.id), JSON.stringify(job, null, 2))
    jobs.set(job.id, job)
    return job
  }

  function snapshot(job) {
    if (!job) return null
    return {
      id: job.id,
      title: job.title,
      status: job.status,
      stage: job.stage,
      stages: job.stages,
      warnings: job.warnings || [],
      outputs: job.outputs || {},
      report: job.report,
      error: job.error,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    }
  }

  function stageOf(job, id) {
    return job.stages.find((stage) => stage.id === id)
  }

  function beginStage(job, id) {
    let stage = stageOf(job, id)
    // 老任务（升级前创建）的 stages 里可能没有新阶段，补一条而不是直接抛错。
    if (!stage) {
      stage = { ...(PIPELINE_STAGES.find((item) => item.id === id) || { id, name: id }), status: 'pending', detail: '' }
      job.stages.push(stage)
    }
    stage.status = 'running'
    stage.startedAt = Date.now()
    job.stage = id
    saveJob(job)
    return (patch = {}) => {
      Object.assign(stage, patch)
      if (patch.status && patch.status !== 'running') stage.finishedAt = Date.now()
      saveJob(job)
    }
  }

  async function materializeSource(job, value) {
    const raw = String(value || '').trim()
    if (!raw) return ''
    // 绝对文件路径优先于「应用内地址」：/Users/... 不能被当成 http 路由。
    if (path.isAbsolute(raw) && fs.existsSync(raw) && fs.statSync(raw).isFile()) return raw
    const absoluteAppUrl = raw.startsWith('/') && !raw.startsWith('//') && getServerUrl
      ? `${String(getServerUrl()).replace(/\/$/, '')}${raw}`
      : ''
    const fetchable = /^https?:\/\//i.test(raw) ? raw : absoluteAppUrl
    if (fetchable) {
      const target = path.join(jobDir(job.id), 'assets', `${crypto.createHash('sha1').update(fetchable).digest('hex').slice(0, 16)}${path.extname(new URL(fetchable).pathname).slice(0, 8) || '.bin'}`)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      if (!fs.existsSync(target) || fs.statSync(target).size === 0) {
        const response = await fetch(fetchable, { signal: AbortSignal.timeout(180_000) })
        if (!response.ok || !response.body) throw new Error(`素材下载失败（${response.status}）：${fetchable}`)
        fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()))
      }
      return target
    }
    if (raw.startsWith('file://')) {
      const filePath = decodeURIComponent(new URL(raw).pathname)
      if (fs.existsSync(filePath)) return filePath
    }
    const candidates = path.isAbsolute(raw)
      ? [raw]
      : [
          path.resolve(jobDir(job.id), raw),
          path.resolve(dataDir, raw),
          path.resolve(rootDir, raw),
          path.resolve(process.cwd(), raw),
        ]
    const found = candidates.find((file) => fs.existsSync(file) && fs.statSync(file).isFile())
    if (!found) throw new Error(`找不到素材：${raw}`)
    return found
  }

  function makeJob(body) {
    const id = `pipe_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`
    const job = {
      id,
      title: String(body?.title || '未命名动画').slice(0, 80),
      status: 'queued',
      stage: '',
      stages: PIPELINE_STAGES.map((stage) => ({ ...stage, status: 'pending', detail: '' })),
      warnings: [],
      outputs: {},
      captionsEnabled: body?.captions !== false,
      introEnabled: body?.intro !== false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      request: {
        ...body,
        // 请求体里可能带完整分镜，单独存；job 里只留入口参数。
        shots: undefined,
      },
    }
    fs.mkdirSync(jobDir(id), { recursive: true })
    return job
  }

  async function renderMotionClip(job, motionId, seconds) {
    const id = String(motionId || '').trim()
    if (!/^motion_[a-z0-9]+$/i.test(id)) return ''
    const base = getServerUrl ? String(getServerUrl()).replace(/\/$/, '') : ''
    if (!base) return ''
    const started = await fetch(`${base}/local/motion/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // seconds <= 0 时渲染工程完整时长：慢放/裁剪交给粗剪，避免工程尾部静止帧。
      body: JSON.stringify(Number(seconds) > 0 ? { id, end: Math.max(1, Number(seconds)) } : { id }),
      signal: AbortSignal.timeout(60_000),
    }).then((response) => response.json())
    if (!started?.ok || !started.jobId) throw new Error(started?.error || '动效渲染未启动')
    const deadline = Date.now() + 20 * 60 * 1000
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2500))
      assertNotCancelled(job)
      const state = await fetch(`${base}/local/motion/render/status?jobId=${encodeURIComponent(started.jobId)}`, {
        signal: AbortSignal.timeout(30_000),
      })
        .then((response) => response.json())
        .catch(() => null)
      const status = state?.job
      if (!status) continue
      if (status.status === 'failed') throw new Error(status.error || '动效渲染失败')
      if (status.status !== 'succeeded') continue
      const name = path.basename(String(status.url || ''))
      const file = name ? path.join(dataDir, 'generated', name) : ''
      if (file && fs.existsSync(file) && fs.statSync(file).size > 0) {
        job.warnings.push(`${id} 已按当前源码重新渲染（${Math.round(Number(status.duration) || seconds)}s）`)
        return file
      }
      throw new Error('动效渲染成功但产物不存在')
    }
    throw new Error('动效渲染超时（20 分钟）')
  }

  async function stageStoryboard(job, body) {
    const done = beginStage(job, 'storyboard')
    const storyboard = normalizeStoryboard(body)
    job.warnings.push(...storyboard.warnings)

    const shots = []
    for (const shot of storyboard.shots) {
      // 动效工程不在这里渲染：配音对齐后时长会变，等 sources 阶段按最终时长渲染。
      if (shot.motionId && !shot.source) {
        shots.push({ ...shot, source: '', sourceKind: shot.sourceKind || 'motion' })
        continue
      }
      const source = shot.source
      if (!source) {
        shots.push({ ...shot, source: '', sourceKind: 'none' })
        continue
      }
      const file = await materializeSource(job, source)
      const ext = path.extname(file).toLowerCase()
      const info = await probeMedia(file, { ffprobe: ffprobeBin() }).catch(() => null)
      if (!info && VIDEO_EXT.has(ext)) {
        throw new Error(`素材无法解码：${path.basename(file)}（${shot.id}）。请确认路径指向真实视频。`)
      }
      const kind = shot.sourceKind === 'image' || IMAGE_EXT.has(ext)
        ? 'image'
        : 'video'
      if (!info && kind === 'image') {
        // 图片没有时长，交给 imageToClip 决定。
      }
      shots.push({
        ...shot,
        source: file,
        sourceKind: kind,
        sourceDuration: info?.duration || 0,
        sourceHasAudio: !!info?.hasAudio,
      })
    }

    const resolved = { ...storyboard, shots }
    const edl = buildEdl(resolved, { grade: String(body.grade || 'auto') })
    const issues = edlIssues(edl)
    job.storyboard = resolved
    job.edl = edl
    job.outputs.storyboard = 'storyboard.json'
    job.outputs.edl = 'edl.json'
    fs.writeFileSync(path.join(jobDir(job.id), 'storyboard.json'), JSON.stringify(resolved, null, 2))
    fs.writeFileSync(path.join(jobDir(job.id), 'edl.json'), JSON.stringify(edl, null, 2))
    done({
      status: issues.length ? 'degraded' : 'done',
      detail: `${shots.length} 镜 · ${resolved.duration}s · ${resolved.width}×${resolved.height}${issues.length ? ` · ${issues.join('；')}` : ''}`,
    })
    if (issues.length) job.warnings.push(...issues)
  }

  async function buildAudioBed(job, body) {
    const storyboard = job.storyboard
    const audioDir = path.join(jobDir(job.id), 'audio')
    fs.mkdirSync(audioDir, { recursive: true })
    const segments = []
    let hasSpeech = false

    const explicit = body.audio || body.voiceover || body.narrationFile
    if (explicit) {
      const source = await materializeSource(job, explicit)
      const raw = path.join(audioDir, 'voice-raw.wav')
      await extractAudio(source, raw, { ffmpeg: ffmpegBin() })
      const bed = path.join(audioDir, 'timeline.wav')
      const voiceFirst = !!narrationLinesFor(body, storyboard)
      const info = await probeMedia(raw, { ffprobe: ffprobeBin() }).catch(() => null)
      // 配音优先：保留旁白自然长度，镜头时长随后由 ASR 对齐结果决定。
      const length = voiceFirst
        ? Math.max(0.5, info?.duration || storyboard.duration)
        : storyboard.duration
      const trimArgs = voiceFirst
        ? ['-af', 'anull']
        : ['-t', storyboard.duration.toFixed(3), '-af', `apad=whole_dur=${storyboard.duration.toFixed(3)}`]
      await run(ffmpegBin(), [
        '-y', '-hide_banner', '-nostats', '-loglevel', 'error',
        '-i', raw,
        ...trimArgs,
        '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
        bed,
      ])
      hasSpeech = true
      return { bed, hasSpeech, segments: [bed], duration: length }
    }

    for (const shot of storyboard.shots) {
      const out = path.join(audioDir, `${shot.id}.wav`)
      if (shot.source && shot.sourceKind !== 'image' && shot.sourceHasAudio) {
        await extractAudioRange(shot.source, out, {
          start: shot.sourceStart,
          duration: shot.duration,
          ffmpeg: ffmpegBin(),
        })
        hasSpeech = true
      } else {
        await extractAudioRange(null, out, { duration: shot.duration, ffmpeg: ffmpegBin() })
      }
      segments.push(out)
    }

    if (!hasSpeech) return { bed: '', hasSpeech: false, segments }
    const bed = path.join(audioDir, 'timeline.wav')
    const listFile = path.join(audioDir, 'audio-concat.txt')
    fs.writeFileSync(listFile, segments.map((file) => `file '${file.replace(/'/g, "'\\''")}'`).join('\n') + '\n')
    await run(ffmpegBin(), [
      '-y', '-hide_banner', '-nostats', '-loglevel', 'error',
      '-f', 'concat', '-safe', '0', '-i', listFile,
      '-c', 'copy', bed,
    ])
    return { bed, hasSpeech, segments }
  }

  /**
   * 把旁白/音轨混进已经渲染好的画面。
   * Remotion 只负责画面，音频统一在这里替换成时间轴音床，避免不同交付路径
   * （Remotion 成功、粗剪兜底、动效失败回退）出现「有的版本有声、有的静音」。
   */
  async function attachAudio(job, file) {
    const bed = job.audio?.bed
    if (!bed || !job.audio?.hasSpeech || !fs.existsSync(bed) || !fs.existsSync(file)) return false
    const temp = file.replace(/\.mp4$/i, '.audio.mp4')
    await run(ffmpegBin(), [
      '-y', '-hide_banner', '-nostats', '-loglevel', 'error',
      '-i', file,
      '-i', bed,
      '-map', '0:v:0', '-map', '1:a:0',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
      '-shortest',
      temp,
    ])
    fs.renameSync(temp, file)
    return true
  }

  async function stageTranscribe(job, body) {
    const done = beginStage(job, 'transcribe')
    // 音轨与是否转写无关：旁白一旦提供就必须解析并混进成片，
    // 否则会出现「生成了旁白但成片静音」。只有完全没有语音时才按 asr:false 跳过。
    const audio = await buildAudioBed(job, body)
    job.audio = audio
    if (!audio.hasSpeech) {
      job.cues = fallbackCues(job.storyboard)
      job.outputs.subtitles = writeSrt(job, job.cues)
      done({
        status: 'skipped',
        detail: body.asr === false ? '按要求跳过转写，字幕按分镜文案生成' : '没有音轨，字幕按分镜文案兜底',
      })
      return
    }
    // 有语音时一律转写：逐字高亮和镜头切点必须拿到真实时间戳，
    // asr:false 不能把旁白变成「有声音但没有时间依据」。
    if (body.asr === false) {
      job.warnings.push('检测到旁白/语音，已忽略 asr:false 并执行本地转写，保证逐字高亮有真实时间戳')
    }

    const asr = asrRuntime()
    if (!asr.ready) {
      job.cues = fallbackCues(job.storyboard)
      job.outputs.subtitles = writeSrt(job, job.cues)
      job.warnings.push('本地语音模型未就绪：已用分镜文案生成兜底字幕；运行 npm run setup:pipeline 可补齐。')
      done({ status: 'degraded', detail: '本地语音模型未就绪，字幕使用分镜文案兜底' })
      return
    }

    const base = path.join(jobDir(job.id), 'transcript')
    const started = Date.now()
    try {
      const hint = asrNarrationHint(job.storyboard, body.narration)
      const args = [
        '-m', asr.model,
        '-f', audio.bed,
        '-l', String(body.language || 'auto'),
        '-oj', '-ojf', '-ml', '24', '-sow', '-np',
        '-t', String(Math.max(2, Math.min(8, os.cpus().length || 4))),
        '-of', base,
      ]
      if (hint) args.push('--prompt', hint)
      await run(asr.binary, args, { timeout: 45 * 60 * 1000 })
      const raw = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'))
      const parsed = hint ? correctWithNarration(parseAsrJson(raw), hint) : parseAsrJson(raw)
      job.transcript = parsed
      job.cues = parsed.cues.length ? parsed.cues : fallbackCues(job.storyboard)
      job.outputs.transcript = 'transcript.json'
      fs.writeFileSync(path.join(jobDir(job.id), 'transcript.json'), JSON.stringify(parsed, null, 2))
      // 配音优先：ASR 一出来就把镜头切点改到真实句读上，后续动效按新时长渲染。
      let alignNote = ''
      const lines = narrationLinesFor(body, job.storyboard)
      if (lines) {
        const lastWordEnd = parsed.words.reduce((max, word) => Math.max(max, Number(word.end) || 0), 0)
        const total = narrationTotalDuration({
          audioDuration: audio.duration,
          lastWordEnd,
          tail: 0.55,
        })
        const aligned = alignShotsToNarration(job.storyboard.shots, lines, parsed.words, { totalDuration: total })
        if (aligned.applied) {
          job.storyboard.shots = aligned.shots
          job.storyboard.duration = aligned.duration
          job.edl = buildEdl(job.storyboard, { grade: String(body.grade || 'auto') })
          fs.writeFileSync(path.join(jobDir(job.id), 'storyboard.json'), JSON.stringify(job.storyboard, null, 2))
          fs.writeFileSync(path.join(jobDir(job.id), 'edl.json'), JSON.stringify(job.edl, null, 2))
          alignNote = ` · 旁白对齐 ${aligned.shots.length} 镜（相似度 ${Math.round((aligned.similarity || 0) * 100)}%）`
        } else {
          job.warnings.push(`旁白对齐失败：${aligned.reason}；沿用分镜时长`)
        }
      }
      job.outputs.subtitles = writeSrt(job, job.cues)
      const midWordCuts = findMidWordCuts(job.storyboard.shots, parsed.words)
      if (midWordCuts.length) {
        job.warnings.push(
          ...midWordCuts.map((item) => `${item.shotId} 的切点 ${item.at}s 落在“${item.word}”中间，建议在分镜阶段挪到句读处`),
        )
      }
      done({
        status: 'done',
        detail: `${parsed.cues.length} 条字幕 · ${parsed.words.length} 个词 · ${Math.round((Date.now() - started) / 1000)}s${alignNote}`,
      })
    } catch (error) {
      job.cues = fallbackCues(job.storyboard)
      job.outputs.subtitles = writeSrt(job, job.cues)
      const detail = asrFailureDetail(error)
      job.warnings.push(`语音转写失败：${detail}`)
      done({ status: 'degraded', detail: `转写失败，已用分镜文案兜底：${detail}` })
    }
  }

  function writeSrt(job, cues) {
    const name = 'subtitles.srt'
    fs.writeFileSync(path.join(jobDir(job.id), name), cuesToSrt(cues), 'utf8')
    return name
  }

  /**
   * 配音对齐之后才渲染动效：时长由旁白决定，动效按当前源码完整出片，
   * 多余的时长在粗剪里用慢放/裁剪消化，不用静止帧补。
   */
  async function stageSources(job) {
    const done = beginStage(job, 'sources')
    let rendered = 0
    const failed = []
    for (const shot of job.storyboard.shots) {
      if (!shot.motionId) continue
      if (shot.source && Number(shot.sourceDuration) > 0) continue
      try {
        const fresh = await renderMotionClip(job, shot.motionId, 0)
        if (!fresh) throw new Error('动效渲染没有返回文件')
        const info = await probeMedia(fresh, { ffprobe: ffprobeBin() }).catch(() => null)
        if (!info?.duration) throw new Error('动效产物无法解码')
        shot.source = fresh
        shot.sourceKind = 'video'
        shot.sourceDuration = info.duration
        shot.sourceHasAudio = !!info.hasAudio
        rendered += 1
      } catch (error) {
        failed.push(shot.id)
        job.warnings.push(`${shot.id} 动效实时渲染失败：${error?.message || error}`)
      }
    }
    job.edl = buildEdl(job.storyboard, { grade: String(job.request?.grade || 'auto') })
    fs.writeFileSync(path.join(jobDir(job.id), 'storyboard.json'), JSON.stringify(job.storyboard, null, 2))
    fs.writeFileSync(path.join(jobDir(job.id), 'edl.json'), JSON.stringify(job.edl, null, 2))
    done({
      status: failed.length ? 'degraded' : 'done',
      detail: rendered ? `${rendered} 个动效按旁白时长出片` : '无需重新渲染动效',
    })
  }

  async function stageRough(job) {
    const done = beginStage(job, 'rough')
    const storyboard = job.storyboard
    const clipsDir = path.join(jobDir(job.id), 'clips')
    fs.mkdirSync(clipsDir, { recursive: true })
    const segments = []
    const grades = {}
    let index = 0

    for (const shot of storyboard.shots) {
      index += 1
      const label = `${String(index).padStart(2, '0')}-${shot.id}`
      const clip = path.join(clipsDir, `${label}.mp4`)
      let source = shot.source
      let sourceKind = shot.sourceKind
      if (sourceKind === 'image') {
        const still = path.join(clipsDir, `${label}-still.mp4`)
        await imageToClip(source, still, {
          duration: shot.duration,
          width: storyboard.width,
          height: storyboard.height,
          fps: storyboard.fps,
          ffmpeg: ffmpegBin(),
        })
        source = still
        sourceKind = 'video'
      } else if (!source) {
        await solidClip(clip, {
          color: storyboard.theme.background,
          duration: shot.duration,
          width: storyboard.width,
          height: storyboard.height,
          fps: storyboard.fps,
          ffmpeg: ffmpegBin(),
        })
        segments.push(clip)
        continue
      }

      let grade = resolveGrade(job.edl.grade)
      if (grade === '__AUTO__') {
        const stats = await analyzeGrade(source, {
          start: shot.sourceStart || 0,
          duration: shot.duration,
          ffmpeg: ffmpegBin(),
          ffprobe: ffprobeBin(),
        })
        grade = gradeFilterFromStats(stats)
        grades[shot.id] = { ...stats, filter: grade }
      } else if (grade) {
        grades[shot.id] = { filter: grade }
      }

      await cutSegment({
        input: source,
        output: clip,
        start: shot.sourceStart || 0,
        duration: shot.duration,
        sourceDuration: shot.sourceDuration || 0,
        width: storyboard.width,
        height: storyboard.height,
        fps: storyboard.fps,
        grade,
        hasAudio: sourceKind === 'video' ? shot.sourceHasAudio === true : false,
        ffmpeg: ffmpegBin(),
      })
      segments.push(clip)
    }

    const rough = path.join(jobDir(job.id), 'rough.mp4')
    await concatSegments(segments, rough, { ffmpeg: ffmpegBin(), workDir: clipsDir })
    job.rough = rough
    job.grades = grades
    job.outputs.rough = 'rough.mp4'
    const info = await probeMedia(rough, { ffprobe: ffprobeBin() }).catch(() => null)
    done({
      status: 'done',
      detail: `${segments.length} 段 · ${info?.duration?.toFixed(2) || storyboard.duration}s · 调色 ${Object.keys(grades).length} 镜`,
    })
  }

  function remotionEnv() {
    const env = { ...process.env }
    if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'
    env.REMOTION_DISABLE_TELEMETRY = '1'
    return env
  }

  async function renderRemotion(job, spec, name, { crf = 20, concurrency = 2, timeoutInMilliseconds = 240_000 } = {}) {
    const runtime = remotionRuntime()
    if (!runtime.installed) {
      throw new StageSkip('Remotion 渲染器未安装：开发环境运行 npm run bundle:film，打包时由 prepare:pipeline 生成')
    }
    const propsFile = path.join(jobDir(job.id), `${name}.json`)
    const outFile = path.join(jobDir(job.id), `${name}.mp4`)
    const serverBase = getServerUrl ? String(getServerUrl()).replace(/\/$/, '') : ''

    // 第 3 步的粗剪片通过本地服务以 http 提供给渲染器：
    // 不再往 App 包体里写 public/film-*.mp4，打包后资源目录只读也不会失败。
    const jobVideoUrl = spec.video === JOB_VIDEO && job.rough && serverBase
      ? `${serverBase}/local/pipeline/file?id=${encodeURIComponent(job.id)}&path=${encodeURIComponent(job.outputs.rough || 'rough.mp4')}`
      : ''
    let finalSpec = { ...spec }
    if (spec.video === JOB_VIDEO) finalSpec.video = jobVideoUrl || undefined
    fs.writeFileSync(propsFile, JSON.stringify(finalSpec, null, 2))

    if (runtime.apiReady) {
      const { selectComposition, renderMedia } = await import('@remotion/renderer')
      const composition = await selectComposition({
        serveUrl: runtime.bundle,
        id: 'Film',
        inputProps: finalSpec,
        browserExecutable: runtime.browser,
        logLevel: 'error',
        ...(runtime.compositor ? { binariesDirectory: runtime.compositor } : {}),
      })
      await renderMedia({
        composition,
        serveUrl: runtime.bundle,
        inputProps: finalSpec,
        codec: 'h264',
        crf,
        outputLocation: outFile,
        browserExecutable: runtime.browser,
        concurrency,
        ...(runtime.compositor ? { binariesDirectory: runtime.compositor } : {}),
        // 首次渲染要冷启动 Chromium 与媒体代理：默认 30s 在长片上会误判超时，
        // 触发「字幕与基础动画整体丢失」的降级。
        timeoutInMilliseconds,
        logLevel: 'error',
      })
      await attachAudio(job, outFile)
      return { file: outFile, spec: finalSpec }
    }

    // 开发兜底：没有预编译 bundle 时用 CLI 现场打包。
    if (!fs.existsSync(runtime.cli)) {
      throw new StageSkip('缺少 Remotion bundle 与 CLI：先运行 npm run bundle:film')
    }
    let cliSpec = finalSpec
    let publicDir = ''
    let copied = ''
    if (spec.video === JOB_VIDEO && job.rough) {
      publicDir = path.join(remotionRoot, 'public')
      fs.mkdirSync(publicDir, { recursive: true })
      copied = `film-${job.id}.mp4`
      fs.copyFileSync(job.rough, path.join(publicDir, copied))
      cliSpec = { ...finalSpec, video: copied }
      fs.writeFileSync(propsFile, JSON.stringify(cliSpec, null, 2))
    }
    const args = [
      runtime.cli,
      'render',
      path.join(remotionRoot, 'src', 'index.ts'),
      'Film',
      outFile,
      `--props=${propsFile}`,
      '--codec=h264',
      `--crf=${crf}`,
      `--concurrency=${concurrency}`,
      `--timeout=${timeoutInMilliseconds}`,
      '--log=error',
    ]
    if (runtime.browser) args.push(`--browser-executable=${runtime.browser}`)
    try {
      // Remotion 以 cwd 作为项目根：public/ 与 out/ 都相对它解析。
      await run(process.execPath, args, { timeout: 45 * 60 * 1000, env: remotionEnv(), cwd: remotionRoot })
    } finally {
      if (publicDir && copied) {
        try {
          fs.unlinkSync(path.join(publicDir, copied))
        } catch {
          // 清理失败不影响成片。
        }
      }
    }
    await attachAudio(job, outFile)
    return { file: outFile, spec: cliSpec }
  }

  // Remotion 首次渲染要冷启动 Chromium 与媒体代理，偶发 delayRender 超时会整段丢掉
  // 字幕与基础动画。这里重试一次，仍失败再退回「粗剪 + 烧字幕」。
  async function renderRemotionWithRetry(job, spec, name, options = {}) {
    try {
      return await renderRemotion(job, spec, name, options)
    } catch (error) {
      if (error instanceof StageSkip) throw error
      job.warnings.push(`Remotion 首次渲染失败，正在重试：${String(error?.message || error).slice(0, 300)}`)
      // 失败几乎都发生在并发抓帧（blob 帧/媒体代理）阶段：重试时降到单线程并放宽单帧超时，
      // 比原样重跑更容易越过卡住的那一帧。
      return renderRemotion(job, spec, name, {
        ...options,
        concurrency: 1,
        timeoutInMilliseconds: 300_000,
      })
    }
  }

  // 渲染器失败时保住粗剪：把 rough 当成交付底片并补烧字幕，至少不让字幕整体丢失。
  async function fallbackToRoughWithSubtitles(job, name) {
    const fallback = path.join(jobDir(job.id), `${name}.mp4`)
    if (!job.rough || !fs.existsSync(job.rough)) return ''
    const srt = path.join(jobDir(job.id), job.outputs.subtitles || 'subtitles.srt')
    if (job.captionsEnabled !== false && fs.existsSync(srt) && (job.cues || []).length) {
      const { burnSubtitles } = await import('../../pipeline/core/media.mjs')
      await burnSubtitles(job.rough, srt, fallback, { ffmpeg: ffmpegBin() }).catch(() => {
        fs.copyFileSync(job.rough, fallback)
      })
    } else {
      fs.copyFileSync(job.rough, fallback)
    }
    await attachAudio(job, fallback)
    return fallback
  }

  async function stageRemotion(job, body) {
    const done = beginStage(job, 'remotion')
    const storyboard = job.storyboard
    const spec = buildFilmSpec(storyboard, job.cues, {
      video: job.rough ? JOB_VIDEO : undefined,
      polish: { ...BASE_POLISH },
      title: body.title,
      subtitle: body.subtitle,
      captions: job.captionsEnabled !== false,
      intro: job.introEnabled !== false,
    })
    try {
      const result = await renderRemotionWithRetry(job, spec, 'remotion-base', { crf: 22 })
      job.outputs.remotion = 'remotion-base.mp4'
      job.baseSpec = result.spec
      done({ status: 'done', detail: `字幕 ${spec.cues.length} 条 · 基础动画已渲染` })
    } catch (error) {
      const message = String(error?.message || error).slice(0, 400)
      if (!(error instanceof StageSkip)) {
        job.warnings.push(`Remotion 渲染失败：${message}`)
        job.reportNotes = [...(job.reportNotes || []), 'Remotion 渲染失败，已交付「粗剪 + 烧字幕」版本（无基础动画）']
      }
      // 没有渲染器或重试仍失败时保住粗剪：把 rough 当成交付底片，并补烧字幕。
      const fallback = await fallbackToRoughWithSubtitles(job, 'remotion-base')
      if (!fallback) {
        done({ status: 'failed', detail: message })
        return
      }
      job.outputs.remotion = 'remotion-base.mp4'
      if (error instanceof StageSkip) job.warnings.push(error.message)
      done({ status: 'degraded', detail: `${message}（已用粗剪 + 烧字幕交付）` })
    }
  }

  async function stagePolish(job, body) {
    const done = beginStage(job, 'polish')
    const storyboard = job.storyboard
    const requested = body.polish || {}
    const polish = {
      ...SHOTCRAFT_POLISH,
      ...requested,
      recipes: Array.isArray(requested.recipes) && requested.recipes.length
        ? requested.recipes
        : SHOTCRAFT_POLISH.recipes,
    }
    const spec = buildFilmSpec(storyboard, job.cues, {
      video: job.rough ? JOB_VIDEO : undefined,
      polish,
      title: body.title,
      subtitle: body.subtitle,
      captions: job.captionsEnabled !== false,
      intro: job.introEnabled !== false,
    })

    if (!remotionRuntime().installed) {
      // 降级链：Remotion 不可用时，交付上一步的 remotion-base（或 rough）。
      const source = job.outputs.remotion
        ? path.join(jobDir(job.id), job.outputs.remotion)
        : path.join(jobDir(job.id), 'remotion-base.mp4')
      if (fs.existsSync(source)) {
        fs.copyFileSync(source, path.join(jobDir(job.id), 'final.mp4'))
        job.outputs.final = 'final.mp4'
        await attachAudio(job, path.join(jobDir(job.id), 'final.mp4'))
        job.warnings.push('video-shotcraft 动效层未执行：Remotion 渲染器不可用，已交付基础版。')
        await finalizeReport(job)
        done({ status: 'degraded', detail: '动效层跳过，交付基础版' })
      } else {
        done({ status: 'skipped', detail: '没有可交付的成片' })
      }
      return
    }

    try {
      const result = await renderRemotionWithRetry(job, spec, 'final', { crf: 19 })
      job.outputs.final = 'final.mp4'
      job.finalSpec = result.spec
      if (job.captionsEnabled !== false) {
        job.outputs.subtitles = job.outputs.subtitles || writeSrt(job, job.cues || [])
      }
      const report = await finalizeReport(job)
      done({
        status: 'done',
        detail: `动效 ${polish.recipes.length} 项 · ${report.duration.toFixed(2)}s${report.static ? ' · 画面偏静止' : ''}`,
      })
    } catch (error) {
      const message = String(error?.message || error).slice(0, 400)
      job.warnings.push(`动效层渲染失败：${message}`)
      job.reportNotes = [...(job.reportNotes || []), '动效层渲染失败，已交付基础版（字幕仍在）']
      const fallback = job.outputs.remotion ? path.join(jobDir(job.id), job.outputs.remotion) : ''
      if (fallback && fs.existsSync(fallback)) {
        fs.copyFileSync(fallback, path.join(jobDir(job.id), 'final.mp4'))
        job.outputs.final = 'final.mp4'
        await attachAudio(job, path.join(jobDir(job.id), 'final.mp4'))
        await finalizeReport(job)
        done({ status: 'degraded', detail: '动效层失败，已交付基础版' })
      } else if (await fallbackToRoughWithSubtitles(job, 'final')) {
        job.outputs.final = 'final.mp4'
        await finalizeReport(job)
        done({ status: 'degraded', detail: '动效层失败，已交付「粗剪 + 烧字幕」版本' })
      } else {
        done({ status: 'failed', detail: message })
      }
    }
  }

  /**
   * 第 6 步：成片视觉审查。
   * 先用确定性的版面规则复核字幕（是否超两行、是否顶进画面中部），
   * 再抽帧检查画幅/像素比/黑边/空帧/单方向拉伸。
   * 发现可修正问题时自动处理一次（裁黑边 / 收字号重渲），然后把结论写进 report.json。
   */
  async function stageReview(job, body) {
    const done = beginStage(job, 'review')
    const file = path.join(jobDir(job.id), job.outputs.final || 'final.mp4')
    if (!job.outputs.final || !fs.existsSync(file)) {
      done({ status: 'skipped', detail: '没有可审查的成片' })
      return
    }
    const options = body.review || {}
    const cues = job.captionsEnabled === false
      ? []
      : job.finalSpec?.cues?.length
        ? job.finalSpec.cues
        : job.cues || []
    const reviewOptions = {
      ffmpeg: ffmpegBin(),
      ffprobe: ffprobeBin(),
      cues,
      width: job.storyboard.width,
      height: job.storyboard.height,
      duration: job.storyboard.duration,
      samples: Math.max(4, Math.min(12, Number(options.samples) || 6)),
    }
    let result
    try {
      result = await reviewVisual(file, reviewOptions)
    } catch (error) {
      const message = String(error?.message || error).slice(0, 300)
      job.reportNotes = [...(job.reportNotes || []), `视觉审查未完成：${message}`]
      done({ status: 'degraded', detail: `视觉审查失败：${message}` })
      return
    }

    let autoFixed = ''
    const checkStatus = (id) => result.checks.find((item) => item.id === id)?.status
    if (options.autoFix !== false && result.status === 'fail') {
      // 修正 1：黑边直接裁掉再放回目标画幅，不重新渲染整片。
      if (checkStatus('letterbox') === 'fail') {
        try {
          const target = path.join(jobDir(job.id), 'final-cropped.mp4')
          await cropBarsToTarget(file, target, {
            ...result.bars,
            width: job.storyboard.width,
            height: job.storyboard.height,
            ffmpeg: ffmpegBin(),
          })
          fs.renameSync(target, file)
          autoFixed = '已裁切黑边并恢复目标画幅'
          result = await reviewVisual(file, reviewOptions)
        } catch (error) {
          job.reportNotes = [...(job.reportNotes || []), `黑边自动裁切失败：${String(error?.message || error).slice(0, 200)}`]
        }
      }
      // 修正 2：字幕版面仍不合格时，收紧字号把整片再渲染一次（只重试一次）。
      if (!autoFixed && checkStatus('subtitle-layout') === 'fail' && remotionRuntime().ready) {
        try {
          const spec = buildFilmSpec(job.storyboard, job.cues || [], {
            captions: job.captionsEnabled !== false,
            intro: job.introEnabled !== false,
            video: job.rough ? JOB_VIDEO : undefined,
            polish: job.finalSpec?.polish || SHOTCRAFT_POLISH,
            title: job.request?.title,
            subtitle: job.request?.subtitle,
            fontScale: 0.82,
          })
          const rendered = await renderRemotionWithRetry(job, spec, 'final', { crf: 19 })
          job.finalSpec = rendered.spec
          job.outputs.final = 'final.mp4'
          autoFixed = '字幕字号已再收紧并重渲成片'
          result = await reviewVisual(path.join(jobDir(job.id), 'final.mp4'), {
            ...reviewOptions,
            cues: job.finalSpec?.cues || cues,
          })
        } catch (error) {
          job.reportNotes = [...(job.reportNotes || []), `字幕重渲失败：${String(error?.message || error).slice(0, 200)}`]
        }
      }
    }

    job.visual = result
    const report = job.report || (await finalizeReport(job))
    report.visual = result
    if (autoFixed) report.autoFix = autoFixed
    for (const issue of result.issues || []) {
      if (!report.issues.includes(issue)) report.issues.push(issue)
    }
    for (const note of result.notes || []) {
      if (!report.notes.includes(note)) report.notes.push(note)
    }
    fs.writeFileSync(path.join(jobDir(job.id), 'report.json'), JSON.stringify(report, null, 2))
    saveJob(job)
    done({
      status: result.status === 'fail' ? 'degraded' : 'done',
      detail: `视觉审查${result.status === 'pass' ? '通过' : result.status === 'warn' ? '有提醒' : '未通过'} · ${result.score} 分 · 抽帧 ${
        result.frames
      }${autoFixed ? ` · ${autoFixed}` : ''}`,
    })
  }

  async function finalizeReport(job) {
    const file = path.join(jobDir(job.id), job.outputs.final || 'final.mp4')
    if (!fs.existsSync(file)) throw new Error('成片不存在')
    const info = await probeMedia(file, { ffprobe: ffprobeBin() })
    const motion = await motionProfile(file, info.duration, { ffmpeg: ffmpegBin() })
    const audioLevel = info.hasAudio
      ? await measureAudioLevel(file, { ffmpeg: ffmpegBin() }).catch(() => null)
      : null
    const cues = job.cues || []
    const issues = []
    // 音轨/旁白属于可后补项：没有音轨不算不合格，先交付画面，补完再重渲染即可。
    const notes = []
    if (Array.isArray(job.reportNotes) && job.reportNotes.length) notes.push(...job.reportNotes)
    if (Math.abs(info.duration - job.storyboard.duration) > 0.35) {
      issues.push(`成片 ${info.duration.toFixed(2)}s 与分镜 ${job.storyboard.duration}s 不一致`)
    }
    if (!info.hasAudio) {
      if (job.audio?.hasSpeech) issues.push('请求里有旁白/音轨，但成片没有音轨（混音失败）')
      else notes.push('成片暂无音轨/旁白，可先交付画面，后续补音轨后再重渲染')
    } else if (audioLevel && audioLevel.max < -60) {
      issues.push(`成片音轨仍是静音（峰值 ${audioLevel.max} dB），旁白没有真正混入`)
    }
    if (motion.static) issues.push(`成片接近静止（最大帧差 ${motion.maxDelta}）`)
    if (job.captionsEnabled !== false && !cues.length) issues.push('没有任何字幕')
    const report = {
      file: path.basename(file),
      duration: Number(info.duration.toFixed(2)),
      width: info.width,
      height: info.height,
      fps: info.fps,
      hasAudio: info.hasAudio,
      audioLevel,
      cueCount: job.captionsEnabled === false ? 0 : cues.length,
      wordCount: cues.reduce((sum, cue) => sum + (cue.words?.length || 0), 0),
      motion,
      grade: job.grades || {},
      recipes: job.finalSpec?.polish?.recipes || [],
      layoutAdjustments: job.finalSpec?.layoutAdjustments || [],
      visual: job.visual || null,
      issues,
      notes,
    }
    job.report = report
    job.outputs.report = 'report.json'
    fs.writeFileSync(path.join(jobDir(job.id), 'report.json'), JSON.stringify(report, null, 2))
    return report
  }

  async function runJob(job, body) {
    if (job.cancelRequested) {
      markCancelled(job)
      return
    }
    job.status = 'running'
    saveJob(job)
    try {
      await stageStoryboard(job, body)
      assertNotCancelled(job)
      await stageTranscribe(job, body)
      assertNotCancelled(job)
      await stageSources(job)
      assertNotCancelled(job)
      await stageRough(job)
      assertNotCancelled(job)
      await stageRemotion(job, body)
      assertNotCancelled(job)
      await stagePolish(job, body)
      assertNotCancelled(job)
      await stageReview(job, body)
      job.status = job.stages.some((stage) => stage.status === 'failed') ? 'failed' : 'done'
      job.stage = ''
      if (!job.outputs.final && job.outputs.remotion) job.outputs.final = job.outputs.remotion
      saveJob(job)
    } catch (error) {
      if (error?.name === 'CancelledError' || job.cancelRequested) {
        markCancelled(job)
        return
      }
      const stage = job.stages.find((item) => item.status === 'running')
      if (stage) {
        stage.status = 'failed'
        stage.detail = String(error?.message || error).slice(0, 500)
        stage.finishedAt = Date.now()
      }
      job.status = 'failed'
      job.error = String(error?.message || error).slice(0, 1000)
      saveJob(job)
    }
  }

  /** 取消是「阶段边界生效」：正在跑的 ffmpeg/浏览器不会被打断，但绝不进入下一阶段。 */
  function markCancelled(job) {
    for (const stage of job.stages) {
      if (stage.status === 'running') {
        stage.status = 'cancelled'
        stage.detail = '已按外部请求取消'
        stage.finishedAt = Date.now()
      } else if (stage.status === 'pending') {
        stage.status = 'skipped'
        stage.detail = '任务已取消'
      }
    }
    job.status = 'cancelled'
    job.stage = ''
    job.error = '任务已取消。'
    saveJob(job)
  }

  function enqueue(job, body) {
    queue.push(() => runJob(job, body))
    if (pumping) return
    pumping = true
    void (async () => {
      while (queue.length) {
        const task = queue.shift()
        try {
          await task()
        } catch (error) {
          // runJob 自己兜底；这里只防止队列被单个异常打断。
          console.error('[pipeline]', error)
        }
      }
      pumping = false
    })()
  }

  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = url.pathname
    const readBody = () =>
      new Promise((resolve, reject) => {
        let raw = ''
        req.on('data', (chunk) => {
          raw += chunk
          if (raw.length > 40_000_000) reject(new Error('请求体过大'))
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

    if (pathname === '/local/pipeline/runtime' && req.method === 'GET') {
      sendJson(res, 200, runtimeReport())
      return
    }

    if (pathname === '/local/pipeline/list' && req.method === 'GET') {
      const list = fs
        .readdirSync(pipelineRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name.startsWith('pipe_'))
        .map((entry) => snapshot(readJob(entry.name)))
        .filter(Boolean)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 50)
      sendJson(res, 200, { ok: true, jobs: list })
      return
    }

    if (pathname === '/local/pipeline/start' && req.method === 'POST') {
      const body = await readBody()
      const job = makeJob(body)
      saveJob(job)
      enqueue(job, body)
      sendJson(res, 200, { ok: true, id: job.id, job: snapshot(job) })
      return
    }

    if (pathname === '/local/pipeline/status' && req.method === 'GET') {
      const job = readJob(url.searchParams.get('id') || '')
      if (!job) {
        sendJson(res, 404, { ok: false, error: '找不到这条流水线任务' })
        return
      }
      sendJson(res, 200, { ok: true, job: snapshot(job) })
      return
    }

    if (pathname === '/local/pipeline/review' && req.method === 'POST') {
      const body = await readBody()
      const job = readJob(body.id || '')
      if (!job) {
        sendJson(res, 404, { ok: false, error: '找不到这条流水线任务' })
        return
      }
      const file = path.join(jobDir(job.id), job.outputs.final || 'final.mp4')
      if (!fs.existsSync(file)) {
        sendJson(res, 400, { ok: false, error: '这条任务还没有成片' })
        return
      }
      const cues = job.captionsEnabled === false
      ? []
      : job.finalSpec?.cues?.length
        ? job.finalSpec.cues
        : job.cues || []
      const result = await reviewVisual(file, {
        ffmpeg: ffmpegBin(),
        ffprobe: ffprobeBin(),
        cues,
        width: job.storyboard?.width,
        height: job.storyboard?.height,
        duration: job.storyboard?.duration,
        samples: Math.max(4, Math.min(12, Number(body.samples) || 6)),
      })
      job.visual = result
      job.report = job.report || (await finalizeReport(job))
      job.report.visual = result
      for (const issue of result.issues || []) {
        if (!job.report.issues.includes(issue)) job.report.issues.push(issue)
      }
      fs.writeFileSync(path.join(jobDir(job.id), 'report.json'), JSON.stringify(job.report, null, 2))
      saveJob(job)
      sendJson(res, 200, { ok: true, visual: result, job: snapshot(job) })
      return
    }

    if (pathname === '/local/pipeline/trace' && req.method === 'GET') {
      const job = readJob(url.searchParams.get('id') || '')
      if (!job?.edl) {
        sendJson(res, 404, { ok: false, error: '还没有可追溯的 EDL' })
        return
      }
      sendJson(res, 200, {
        ok: true,
        trace: mapOutputToSource(job.edl, Number(url.searchParams.get('time') || 0)),
      })
      return
    }

    if (pathname === '/local/pipeline/file' && req.method === 'GET') {
      const job = readJob(url.searchParams.get('id') || '')
      if (!job) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not Found')
        return
      }
      const base = jobDir(job.id)
      const relative = String(url.searchParams.get('path') || 'final.mp4').replace(/\\/g, '/').replace(/^\/+/, '')
      if (!relative || relative.split('/').some((part) => !part || part === '.' || part === '..')) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Bad Request')
        return
      }
      const target = path.resolve(base, relative)
      if (!target.startsWith(base + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not Found')
        return
      }
      const stat = fs.statSync(target)
      const range = String(req.headers.range || '')
      const type = target.endsWith('.mp4') ? 'video/mp4' : target.endsWith('.srt') ? 'text/plain; charset=utf-8' : 'application/octet-stream'
      if (range.startsWith('bytes=')) {
        const [fromRaw, toRaw] = range.replace('bytes=', '').split('-')
        const start = Math.max(0, Number(fromRaw) || 0)
        const end = Math.min(stat.size - 1, Number(toRaw) || stat.size - 1)
        res.writeHead(206, {
          'Content-Type': type,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Cache-Control': 'no-store',
        })
        fs.createReadStream(target, { start, end }).pipe(res)
        return
      }
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      })
      fs.createReadStream(target).pipe(res)
      return
    }

    sendJson(res, 404, { ok: false, error: '未知的流水线接口' })
  }

  /** 程序内提交（外部 Agent 网关直接调用，不经过 HTTP）。 */
  function submit(body) {
    const job = makeJob(body)
    saveJob(job)
    enqueue(job, body)
    return snapshot(job)
  }

  /** 取消：排队中立即出队，运行中在下一个阶段边界停下。 */
  function cancel(id) {
    const job = readJob(id)
    if (!job) return null
    if (['done', 'failed', 'cancelled'].includes(job.status)) return snapshot(job)
    job.cancelRequested = true
    if (job.status === 'queued') markCancelled(job)
    else saveJob(job)
    return snapshot(job)
  }

  return {
    handle,
    runtimeReport,
    submit,
    cancel,
    getJob: (id) => readJob(id),
    jobDirectory: (id) => jobDir(id),
    PIPELINE_STAGES,
  }
}

/**
 * 流水线公共媒体工具：所有 ffmpeg / ffprobe 调用都从这里走。
 *
 * 规则来自 browser-use/video-use（MIT）：
 * - 每段单独 extract，统一帧率与 1920 长边后 `-c copy` 无损拼接；
 * - 每段音频首尾 30ms 淡入淡出，避免爆音；
 * - 调色只做 ±8% 的可校正，不做创作型偏色；
 * - 字幕永远最后叠加。
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export function resolveTool(name, fallback = name) {
  return process.env[`STEPFRAME_${name.toUpperCase()}`] || fallback
}

/** 统一执行子进程：返回 stdout，失败时把 stderr 尾部带进错误。 */
export function run(command, args, { timeout = 0, onLine, env, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: env || process.env, cwd })
    let stdout = ''
    let stderr = ''
    let timer = null
    if (timeout > 0) {
      timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error(`${path.basename(command)} 超时（${Math.round(timeout / 1000)}s）`))
      }, timeout)
    }
    const tail = (chunk) => {
      const text = String(chunk)
      stdout += text
      if (onLine) {
        for (const line of text.split(/\r?\n/)) if (line.trim()) onLine(line.trim())
      }
    }
    const tailErr = (chunk) => {
      stderr += String(chunk)
      if (stderr.length > 200_000) stderr = stderr.slice(-120_000)
    }
    child.stdout.on('data', tail)
    child.stderr.on('data', tailErr)
    child.on('error', (error) => {
      if (timer) clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      if (code === 0) return resolve(stdout)
      reject(new Error(`${path.basename(command)} 退出码 ${code}：${stderr.trim().slice(-1200)}`))
    })
  })
}

const toNumber = (value) => {
  const parsed = Number.parseFloat(String(value))
  return Number.isFinite(parsed) ? parsed : 0
}

/** 解析 "1:1" / "4:3" 形式的长宽比；无效或缺失返回 1。 */
function parseRatio(value) {
  const [left, right] = String(value || '1:1').split(':').map(Number)
  if (!Number.isFinite(left) || !Number.isFinite(right) || right === 0) return 1
  const ratio = left / right
  return ratio > 0 ? ratio : 1
}

/**
 * 与 run() 相同，但把 stdout 收成 Buffer。
 * 抽原始帧必须走这里：run() 会把二进制按 UTF-8 解码，亮度值 >127 会被替换成乱码。
 */
export function runBuffer(command, args, { timeout = 0, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: env || process.env })
    const chunks = []
    let stderr = ''
    let timer = null
    if (timeout > 0) {
      timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error(`${path.basename(command)} 超时（${Math.round(timeout / 1000)}s）`))
      }, timeout)
    }
    child.stdout.on('data', (chunk) => chunks.push(chunk))
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
      if (stderr.length > 200_000) stderr = stderr.slice(-120_000)
    })
    child.on('error', (error) => {
      if (timer) clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      if (code === 0) return resolve(Buffer.concat(chunks))
      reject(new Error(`${path.basename(command)} 退出码 ${code}：${stderr.trim().slice(-1200)}`))
    })
  })
}

/** ffprobe 读取时长、画幅、帧率、像素长宽比与是否带音轨。 */
export async function probeMedia(file, { ffprobe = 'ffprobe' } = {}) {
  const output = await run(ffprobe, [
    '-v', 'error',
    '-show_entries',
    'format=duration:stream=codec_type,width,height,r_frame_rate,sample_aspect_ratio,display_aspect_ratio',
    '-of', 'json',
    file,
  ])
  let parsed
  try {
    parsed = JSON.parse(output)
  } catch {
    throw new Error(`无法解析媒体信息：${path.basename(file)}`)
  }
  const streams = parsed.streams || []
  const video = streams.find((stream) => stream.codec_type === 'video')
  const audio = streams.find((stream) => stream.codec_type === 'audio')
  const rate = String(video?.r_frame_rate || '0/1').split('/').map(Number)
  const fps = rate[0] && rate[1] ? rate[0] / rate[1] : 0
  return {
    duration: toNumber(parsed.format?.duration),
    width: video?.width || 0,
    height: video?.height || 0,
    fps: Number.isFinite(fps) ? Number(fps.toFixed(3)) : 0,
    hasVideo: !!video,
    hasAudio: !!audio,
    portrait: (video?.height || 0) > (video?.width || 0),
    /** 像素长宽比；不等于 1 说明画面在播放时会被横向/纵向拉伸。 */
    sar: Number(parseRatio(video?.sample_aspect_ratio).toFixed(4)),
    dar: Number(parseRatio(video?.display_aspect_ratio).toFixed(4)),
  }
}

/**
 * 读整轨音量：用来识别「有音轨但全静音」。
 * ffmpeg 的 volumedetect 把结果写 stderr，这里单独收集，避免污染 run() 的 stdout。
 */
export function measureAudioLevel(file, { ffmpeg = 'ffmpeg' } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpeg,
      ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    )
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
      if (stderr.length > 200_000) stderr = stderr.slice(-120_000)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      const mean = /mean_volume:\s*(-?[\d.]+)\s*dB/i.exec(stderr)
      const max = /max_volume:\s*(-?[\d.]+)\s*dB/i.exec(stderr)
      if (code !== 0 || !mean || !max) {
        reject(new Error(`无法读取音量：${stderr.trim().slice(-400) || `退出码 ${code}`}`))
        return
      }
      resolve({ mean: Number(mean[1]), max: Number(max[1]) })
    })
  })
}

/**
 * 抽 16k 单声道 WAV 给语音模型。
 * 先混成单声道再重采样，避免多轨素材左右声道相位不同导致识别抖动。
 */
export async function extractAudio(input, output, { ffmpeg = 'ffmpeg' } = {}) {
  fs.mkdirSync(path.dirname(output), { recursive: true })
  await run(ffmpeg, [
    '-y', '-hide_banner', '-nostats', '-loglevel', 'error',
    '-i', input,
    '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
    output,
  ])
  return output
}

/** 抽一段音频并补齐到镜头时长；没有音轨时输出等长静音。 */
export async function extractAudioRange(input, output, {
  start = 0,
  duration,
  ffmpeg = 'ffmpeg',
} = {}) {
  fs.mkdirSync(path.dirname(output), { recursive: true })
  const args = ['-y', '-hide_banner', '-nostats', '-loglevel', 'error']
  if (input) args.push('-ss', start.toFixed(3), '-i', input)
  else args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=mono:sample_rate=16000')
  args.push(
    '-t', duration.toFixed(3),
    '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
    '-af', `apad=whole_dur=${duration.toFixed(3)}`,
    output,
  )
  await run(ffmpeg, args)
  return output
}

/** 图片素材补成可剪的镜头：缓推 + 轻微位移，避免整段像静态 PPT。 */
export async function imageToClip(input, output, {
  duration = 4,
  width = 1920,
  height = 1080,
  fps = 30,
  ffmpeg = 'ffmpeg',
} = {}) {
  fs.mkdirSync(path.dirname(output), { recursive: true })
  const frames = Math.max(1, Math.round(duration * fps))
  // zoompan 的 d 是帧数；s 决定输出画幅。先放大再推，边界不会露黑。
  const filter = [
    `scale=${width * 2}:-2`,
    `zoompan=z='min(zoom+0.0006,1.12)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${width}x${height}:fps=${fps}`,
    'setsar=1',
  ].join(',')
  await run(ffmpeg, [
    '-y', '-hide_banner', '-nostats', '-loglevel', 'error',
    '-loop', '1', '-i', input,
    '-t', String(duration),
    '-vf', filter,
    '-r', String(fps),
    '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    output,
  ])
  return output
}

/** 视频-use 的预设；auto 走逐段分析。 */
export const GRADE_PRESETS = {
  subtle: 'eq=contrast=1.03:saturation=0.98',
  neutral_punch:
    "eq=contrast=1.06:brightness=0.0:saturation=1.0,curves=master='0/0 0.25/0.23 0.75/0.77 1/1'",
  warm_cinematic:
    "eq=contrast=1.12:brightness=-0.02:saturation=0.88,colorbalance=rs=0.02:gs=0.0:bs=-0.03:rm=0.04:gm=0.01:bm=-0.02:rh=0.08:gh=0.02:bh=-0.05,curves=master='0/0 0.25/0.22 0.75/0.78 1/1'",
  none: '',
}

/** 用 signalstats 采样，换算亮度/对比/饱和度（与 video-use 的 grade.py 一致）。 */
export async function analyzeGrade(input, {
  start = 0,
  duration,
  ffmpeg = 'ffmpeg',
  ffprobe = 'ffprobe',
} = {}) {
  let span = duration
  if (!span || span <= 0) {
    const info = await probeMedia(input, { ffprobe })
    span = info.duration || 10
  }
  const samples = 10
  const fps = Math.max(0.5, Math.min(samples / Math.max(span, 0.1), 10))
  // metadata=print 写到文件，避免把 ffmpeg 日志当数据解析。
  const metaFile = path.join(
    process.env.TMPDIR || '/tmp',
    `stepframe-grade-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`,
  )
  try {
    await run(ffmpeg, [
      '-hide_banner', '-nostats', '-loglevel', 'error',
      '-ss', start.toFixed(3),
      '-i', input,
      '-t', span.toFixed(3),
      '-vf', `fps=${fps.toFixed(2)},signalstats,metadata=print:file=${metaFile}`,
      '-f', 'null', '-',
    ])
    const text = fs.existsSync(metaFile) ? fs.readFileSync(metaFile, 'utf8') : ''
    const values = { YAVG: [], YMIN: [], YMAX: [], SATAVG: [], depth: 8 }
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/lavfi\.signalstats\.(YBITDEPTH|YAVG|YMIN|YMAX|SATAVG)=([\d.]+)/)
      if (!match) continue
      const [, key, raw] = match
      if (key === 'YBITDEPTH') values.depth = Number(raw) || 8
      else values[key].push(Number(raw))
    }
    const max = 2 ** values.depth - 1
    const avg = (list) => (list.length ? list.reduce((sum, item) => sum + item, 0) / list.length : 0)
    if (!values.YAVG.length) return { yMean: 0.5, yRange: 0.72, satMean: 0.25 }
    const yMean = avg(values.YAVG) / max
    const yRange = values.YMAX.length && values.YMIN.length
      ? (avg(values.YMAX) - avg(values.YMIN)) / max
      : 0.7
    const satMean = values.SATAVG.length ? avg(values.SATAVG) / max : 0.25
    return { yMean, yRange, satMean }
  } catch {
    // 分析失败不阻断粗剪，退回 video-use 的中性基线。
    return { yMean: 0.5, yRange: 0.72, satMean: 0.25 }
  } finally {
    try {
      fs.unlinkSync(metaFile)
    } catch {
      // 临时文件不存在就跳过。
    }
  }
}

/** 与 video-use auto_grade 相同的判定与硬上限（±8%），只做干净化校正。 */
export function gradeFilterFromStats({ yMean, yRange, satMean }) {
  let contrast = 1.03
  if (yRange < 0.65) {
    const t = Math.max(0, Math.min(1, (yRange - 0.5) / 0.15))
    contrast = 1.08 - 0.05 * t
  }
  let gamma = 1
  if (yMean < 0.42) {
    const t = Math.max(0, Math.min(1, (yMean - 0.3) / 0.12))
    gamma = 1.1 - 0.08 * t
  } else if (yMean > 0.6) {
    gamma = 0.97
  }
  let saturation = 0.98
  if (satMean < 0.18) saturation = 1.04
  else if (satMean > 0.38) saturation = 0.96

  contrast = Math.max(0.94, Math.min(1.08, contrast))
  gamma = Math.max(0.94, Math.min(1.1, gamma))
  saturation = Math.max(0.94, Math.min(1.06, saturation))

  const parts = []
  if (Math.abs(contrast - 1) > 0.005) parts.push(`contrast=${contrast.toFixed(3)}`)
  if (Math.abs(gamma - 1) > 0.005) parts.push(`gamma=${gamma.toFixed(3)}`)
  if (Math.abs(saturation - 1) > 0.005) parts.push(`saturation=${saturation.toFixed(3)}`)
  return parts.length ? `eq=${parts.join(':')}` : ''
}

/** EDL 的 grade 字段：预设名 / auto / 原始 filter。 */
export function resolveGrade(grade) {
  if (!grade) return ''
  if (grade === 'auto') return '__AUTO__'
  if (Object.prototype.hasOwnProperty.call(GRADE_PRESETS, grade)) return GRADE_PRESETS[grade]
  return String(grade)
}

/** 按目标画幅等比铺满，不拉伸：先等比放大再裁切。 */
export function coverFilter(width, height) {
  return `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`
}

/**
 * 裁一段并烤进调色与 30ms 音频淡入淡出。
 * `-ss` 放在 `-i` 前，长素材也是常数级寻址。
 *
 * 配音优先规则（见 docs/creation-flow.md）：
 * - 镜头时长由旁白决定；素材短于镜头时用慢放补足，绝不 clone 尾帧。
 * - 超过 2.4 秒的镜头叠加极慢横移，避免漫画格停在原地。
 */
export async function cutSegment({
  input,
  output,
  start = 0,
  duration,
  sourceDuration = 0,
  width = 1920,
  height = 1080,
  fps = 30,
  grade = '',
  mute = false,
  drift = true,
  ffmpeg = 'ffmpeg',
  hasAudio = true,
}) {
  fs.mkdirSync(path.dirname(output), { recursive: true })
  const safeDuration = Math.max(0.2, Number(duration) || 0.2)
  const available = Number(sourceDuration) > 0
    ? Math.max(0.05, Number(sourceDuration) - Math.max(0, Number(start) || 0))
    : 0
  // 慢放倍率：素材比镜头短时把整段动画铺满镜头，画面始终在动。
  const stretch = available > 0 ? Math.max(1, safeDuration / available) : 1
  const smooth = stretch > 1.01 ? `setpts=PTS*${stretch.toFixed(6)}` : ''
  const filters = [coverFilter(width, height)]
  // 先慢放再横移，横移的 t 才是成片时间，长镜头全程都有位移。
  if (smooth) filters.push(smooth)
  // 极慢横移：6% 的余量在整段里从左移到右，长镜头也不会出现静止帧。
  if (drift && safeDuration > 2.4) {
    const wide = Math.round(width * 1.06)
    const tall = Math.round(height * 1.06)
    filters.push(
      `scale=${wide}:${tall}:force_original_aspect_ratio=increase,` +
      `crop=${width}:${height}:x='(iw-ow)*min(1,t/${safeDuration.toFixed(3)})':y='(ih-oh)/2'`,
    )
  }
  filters.push(`trim=duration=${safeDuration.toFixed(3)},setpts=PTS-STARTPTS`)
  if (grade) filters.push(grade)
  const fadeOutStart = Math.max(0, safeDuration - 0.03)
  const useSilence = !mute && !hasAudio
  const args = ['-y', '-hide_banner', '-nostats', '-loglevel', 'error']
  // 输入顺序必须固定：0 是画面，1 是补的静音（如果需要）。
  args.push('-ss', start.toFixed(3), '-i', input)
  if (useSilence) {
    args.push('-f', 'lavfi', '-t', safeDuration.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000')
  }
  args.push(
    '-t', safeDuration.toFixed(3),
    '-vf', filters.join(','),
    '-r', String(fps),
    '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
  )
  if (mute) {
    args.push('-an')
  } else {
    args.push(
      '-map', '0:v:0',
      '-map', useSilence ? '1:a:0' : '0:a:0',
      '-af', `apad=whole_dur=${safeDuration.toFixed(3)},afade=t=in:st=0:d=0.03,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.03`,
      '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000',
    )
  }
  args.push(output)
  await run(ffmpeg, args)
  return output
}

/** 无素材镜头用主题底色补一段，保证时间轴不断。 */
export async function solidClip(output, {
  color = '#0d0f12',
  duration = 4,
  width = 1920,
  height = 1080,
  fps = 30,
  ffmpeg = 'ffmpeg',
} = {}) {
  fs.mkdirSync(path.dirname(output), { recursive: true })
  const hex = String(color).replace('#', '').padEnd(6, '0').slice(0, 6)
  await run(ffmpeg, [
    '-y', '-hide_banner', '-nostats', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `color=c=0x${hex}:s=${width}x${height}:r=${fps}:d=${duration.toFixed(3)}`,
    '-f', 'lavfi', '-t', duration.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
    '-map', '0:v:0', '-map', '1:a:0',
    '-vf', 'format=yuv420p',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000',
    '-shortest',
    output,
  ])
  return output
}

/** 无损拼接：所有段必须同编码、同帧率、同画幅。 */
export async function concatSegments(segments, output, { ffmpeg = 'ffmpeg', workDir } = {}) {
  if (!segments.length) throw new Error('没有可拼接的片段')
  fs.mkdirSync(path.dirname(output), { recursive: true })
  const listFile = path.join(workDir || path.dirname(output), 'concat.txt')
  fs.writeFileSync(
    listFile,
    segments.map((file) => `file '${file.replace(/'/g, "'\\''")}'`).join('\n') + '\n',
    'utf8',
  )
  await run(ffmpeg, [
    '-y', '-hide_banner', '-nostats', '-loglevel', 'error',
    '-f', 'concat', '-safe', '0', '-i', listFile,
    '-c', 'copy', '-movflags', '+faststart',
    output,
  ])
  return output
}

/**
 * 视觉审查发现黑边时的自动修正：按检测到的黑边比例裁掉四周再等比放回目标画幅。
 * 只裁剪，不拉伸；音频直接 copy，不重新编码。
 */
export async function cropBarsToTarget(input, output, {
  top = 0,
  bottom = 0,
  left = 0,
  right = 0,
  width = 1920,
  height = 1080,
  ffmpeg = 'ffmpeg',
} = {}) {
  const clamp = (value) => Math.max(0, Math.min(0.18, Number(value) || 0))
  const t = clamp(top)
  const b = clamp(bottom)
  const l = clamp(left)
  const r = clamp(right)
  if (t + b + l + r < 0.01) throw new Error('没有可裁剪的黑边')
  const cw = Math.max(2, Math.round(width * (1 - l - r)))
  const ch = Math.max(2, Math.round(height * (1 - t - b)))
  const x = Math.round(width * l)
  const y = Math.round(height * t)
  // 偶数尺寸是 yuv420p 的硬要求。
  const even = (value) => Math.max(2, value - (value % 2))
  const filter = [
    `crop=${even(cw)}:${even(ch)}:${even(x)}:${even(y)}`,
    `scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`,
    'setsar=1',
  ].join(',')
  fs.mkdirSync(path.dirname(output), { recursive: true })
  await run(ffmpeg, [
    '-y', '-hide_banner', '-nostats', '-loglevel', 'error',
    '-i', input,
    '-vf', filter,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '19',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'copy',
    '-movflags', '+faststart',
    output,
  ])
  return output
}

/** 最后一步才压字幕，避免任何重编码把字压糊。 */
export async function burnSubtitles(input, srt, output, { ffmpeg = 'ffmpeg' } = {}) {
  const escaped = srt.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
  await run(ffmpeg, [
    '-y', '-hide_banner', '-nostats', '-loglevel', 'error',
    '-i', input,
    '-vf', `subtitles='${escaped}':force_style='Fontsize=22,Outline=1,Shadow=0,MarginV=36'`,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '19',
    '-c:a', 'copy',
    output,
  ])
  return output
}

export function formatSrtTime(seconds) {
  const total = Math.max(0, seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = Math.floor(total % 60)
  const millis = Math.round((total - Math.floor(total)) * 1000)
  const pad = (value, size = 2) => String(value).padStart(size, '0')
  // 四舍五入到 1000ms 时要进位，否则会生成 00:00:01,1000。
  const carry = millis >= 1000
  return `${pad(hours)}:${pad(minutes)}:${pad(carry ? secs + 1 : secs)}.${pad(carry ? 0 : millis, 3)}`
}

export function cuesToSrt(cues) {
  return cues
    .map((cue, index) => {
      const start = formatSrtTime(cue.start)
      const end = formatSrtTime(Math.max(cue.start + 0.4, cue.end))
      return `${index + 1}\n${start} --> ${end}\n${cue.text}\n`
    })
    .join('\n')
}

export function safeJoin(base, relative) {
  const value = String(relative || '').replace(/\\/g, '/').replace(/^\/+/, '')
  if (!value || value.split('/').some((part) => !part || part === '.' || part === '..')) return ''
  const target = path.resolve(base, value)
  return target === base || target.startsWith(base + path.sep) ? target : ''
}

/** 解一帧成 64×36 灰度，用于判断成片是不是一张静止图。 */
export async function sampleGrayFrame(file, time, { ffmpeg = 'ffmpeg' } = {}) {
  const output = await run(
    ffmpeg,
    [
      '-v', 'error',
      '-ss', Math.max(0, time).toFixed(3),
      '-i', file,
      '-frames:v', '1',
      '-vf', 'scale=64:36:flags=area,format=gray',
      '-f', 'rawvideo', '-',
    ],
    { timeout: 30_000 },
  )
  return Buffer.from(output, 'binary')
}

export function frameDelta(a, b) {
  const size = Math.min(a.length, b.length)
  if (!size) return 0
  let diff = 0
  for (let index = 0; index < size; index += 1) diff += Math.abs(a[index] - b[index])
  return diff / size / 255
}

/** 抽 4 帧两两比较，返回最大变化率；<0.006 视为整片静止。 */
export async function motionProfile(file, duration, options) {
  const times = [0.06, 0.32, 0.58, 0.84].map((ratio) => Math.max(0, duration * ratio))
  const frames = []
  for (const time of times) {
    try {
      frames.push(await sampleGrayFrame(file, time, options))
    } catch {
      // 单帧失败不影响结论，继续抽下一帧。
    }
  }
  let max = 0
  for (let index = 1; index < frames.length; index += 1) {
    max = Math.max(max, frameDelta(frames[index - 1], frames[index]))
  }
  return { samples: frames.length, maxDelta: Number(max.toFixed(4)), static: frames.length > 1 && max < 0.006 }
}

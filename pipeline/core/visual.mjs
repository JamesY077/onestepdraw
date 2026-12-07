/**
 * 成片视觉审查：在渲染完成后独立复核「文字错位 / 图像扭曲 / 黑边 / 空帧」。
 *
 * 两类检查，互相补位：
 * 1. 版面检查（确定性）：按 Film.tsx 的字幕排版规则预估每条字幕占几行、顶到多高，
 *    在渲染前就把字号收紧到「最多两行、不进入画面中部」。这是「文字错位」的根因，
 *    不依赖 OCR，也不需要联网模型。
 * 2. 像素检查（抽帧）：用 ffmpeg 抽原始 RGB 帧，在 Node 里算黑边、亮度、边缘能量与
 *    横纵梯度比，发现黑边（画幅错）、空帧/纯色帧、疑似单方向拉伸。
 *
 * 规则参考 ffmpeg 自带滤镜 cropdetect / blackdetect / signalstats 的判定阈值，
 * 但用 Node 直接算，避免再起一次解码进程。
 */

import { probeMedia, runBuffer } from './media.mjs'

/** 字幕块顶部不得高于画面 72%，否则会压到主体/人物脸部。 */
export const SUBTITLE_TOP_LIMIT = 0.72
/** 最多两行；第三行开始会明显挡住画面。 */
export const SUBTITLE_MAX_LINES = 2
/** 从大到小尝试的字号（1080p 基准）。 */
export const SUBTITLE_FONT_STEPS = [46, 42, 38, 34, 30, 27]

/** 估算一个字符占多少个「全角单位」：中文 1，拉丁约 0.56，空格 0.3。 */
export function charUnits(char) {
  if (!char) return 0
  const code = char.codePointAt(0)
  if (code === 32 || code === 9) return 0.3
  if (code >= 0x2e80 && code <= 0x9fff) return 1
  if (code >= 0xff00 && code <= 0xffef) return 1
  if (code >= 0x3000 && code <= 0x303f) return 0.9
  if (/[A-Za-z0-9]/.test(char)) return 0.56
  return 0.6
}

/** 与 Film.tsx 一致：优先用逐字时间，没有就按标点/空格切。 */
export function cueWords(cue) {
  if (Array.isArray(cue?.words) && cue.words.length) return cue.words.map((word) => String(word.text ?? ''))
  return String(cue?.text || '')
    .split(/(\s+|(?<=[，。！？；：、]))/)
    .filter((part) => part.trim())
}

/** 字号规则与 Film.tsx 的兜底一致：字多就降一档。 */
export function fallbackCueFontSize(wordStrings) {
  const chars = wordStrings.reduce((total, word) => total + word.length, 0)
  return chars > 26 ? 38 : chars > 16 ? 42 : 46
}

/**
 * 估算一条字幕的排版结果。
 * 与 Film.tsx 的盒子参数对齐：左右各 8% 边距、胶囊内左右各 0.7em、行高 1.34。
 */
export function estimateCueLayout(cue, { width = 1920, height = 1080, fontSize } = {}) {
  const words = cueWords(cue)
  const size = fontSize || Number(cue?.fontSize) || fallbackCueFontSize(words)
  const outer = width * 0.84
  const content = Math.max(1, outer - size * 1.4)
  // 逐词换行有 6% 左右的余量损耗，按 0.94 折算容量。
  const capacity = (content / size) * 0.94
  let units = 0
  for (const word of words) {
    for (const char of word) units += charUnits(char)
    // 拉丁词之间的 0.28em 间距。
    if (/[A-Za-z0-9]$/.test(word)) units += 0.28
  }
  const lines = Math.max(1, Math.ceil(units / Math.max(1, capacity)))
  const blockHeight = lines * size * 1.34 + size * 0.4
  const top = height * 0.95 - blockHeight
  return {
    fontSize: size,
    units: Number(units.toFixed(2)),
    capacity: Number(capacity.toFixed(2)),
    lines,
    blockHeight: Math.round(blockHeight),
    topRatio: Number((top / height).toFixed(4)),
    ok: lines <= SUBTITLE_MAX_LINES && top / height >= SUBTITLE_TOP_LIMIT,
  }
}

/**
 * 渲染前收紧字号：在候选字号里选「能保持两行、且不进入画面中部」的最大一档。
 * 返回新的 cue 列表（附带 fontSize 字段）与被调整的字幕清单，供审查报告引用。
 */
export function normalizeCueFonts(cues, { width = 1920, height = 1080 } = {}) {
  const adjustments = []
  const normalized = (cues || []).map((cue) => {
    const words = cueWords(cue)
    const base = fallbackCueFontSize(words)
    let chosen = base
    let layout = estimateCueLayout(cue, { width, height, fontSize: base })
    for (const step of SUBTITLE_FONT_STEPS) {
      if (step > base) continue
      const next = estimateCueLayout(cue, { width, height, fontSize: step })
      if (next.ok) {
        chosen = step
        layout = next
        break
      }
      chosen = step
      layout = next
    }
    if (chosen !== base) {
      adjustments.push({
        text: String(cue.text || '').slice(0, 40),
        from: base,
        to: chosen,
        lines: layout.lines,
        topRatio: layout.topRatio,
      })
    }
    return { ...cue, fontSize: chosen }
  })
  return { cues: normalized, adjustments }
}

/** 判断一整条竖/横带里，从边缘开始连续多少比例是「暗且平」的黑边。 */
/**
 * 黑边比例：只有「接近纯黑且几乎无纹理」的边才算黑边。
 *
 * 阈值必须比「深色主题背景」更黑：深色底（#0d0f12，亮度约 14）如果被当成黑边，
 * 自动裁切会把底部字幕一起切掉。真实黑边经解码后接近 0，因此 10 足够区分。
 */
function barFraction(means, stds, limit = 10, flat = 4) {
  let count = 0
  for (let index = 0; index < means.length; index += 1) {
    if (means[index] <= limit && stds[index] <= flat) count += 1
    else break
  }
  return means.length ? count / means.length : 0
}

/** 单帧指标：亮度、边缘能量、横纵梯度比、四条边的黑边比例。 */
export function frameMetrics(rgb, width, height) {
  const gray = new Float32Array(width * height)
  let sum = 0
  for (let index = 0, pixel = 0; index < gray.length; index += 1, pixel += 3) {
    const value = rgb[pixel] * 0.299 + rgb[pixel + 1] * 0.587 + rgb[pixel + 2] * 0.114
    gray[index] = value
    sum += value
  }
  const mean = sum / gray.length
  let variance = 0
  for (let index = 0; index < gray.length; index += 1) {
    const diff = gray[index] - mean
    variance += diff * diff
  }
  const std = Math.sqrt(variance / gray.length)

  const rowMean = new Float64Array(height)
  const rowStd = new Float64Array(height)
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0
    for (let x = 0; x < width; x += 1) rowSum += gray[y * width + x]
    const rowAvg = rowSum / width
    let rowVar = 0
    for (let x = 0; x < width; x += 1) {
      const diff = gray[y * width + x] - rowAvg
      rowVar += diff * diff
    }
    rowMean[y] = rowAvg
    rowStd[y] = Math.sqrt(rowVar / width)
  }
  const colMean = new Float64Array(width)
  const colStd = new Float64Array(width)
  for (let x = 0; x < width; x += 1) {
    let colSum = 0
    for (let y = 0; y < height; y += 1) colSum += gray[y * width + x]
    const colAvg = colSum / height
    let colVar = 0
    for (let y = 0; y < height; y += 1) {
      const diff = gray[y * width + x] - colAvg
      colVar += diff * diff
    }
    colMean[x] = colAvg
    colStd[x] = Math.sqrt(colVar / height)
  }

  let hGrad = 0
  let hCount = 0
  let vGrad = 0
  let vCount = 0
  for (let y = 0; y < height; y += 1) {
    for (let x = 1; x < width; x += 1) {
      hGrad += Math.abs(gray[y * width + x] - gray[y * width + x - 1])
      hCount += 1
    }
  }
  for (let y = 1; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      vGrad += Math.abs(gray[y * width + x] - gray[(y - 1) * width + x])
      vCount += 1
    }
  }
  const edgeH = hCount ? hGrad / hCount : 0
  const edgeV = vCount ? vGrad / vCount : 0

  return {
    mean: Number(mean.toFixed(2)),
    std: Number(std.toFixed(2)),
    edgeH: Number(edgeH.toFixed(3)),
    edgeV: Number(edgeV.toFixed(3)),
    anisotropy: edgeH > 0.01 ? Number((edgeV / edgeH).toFixed(3)) : 1,
    bars: {
      top: Number(barFraction([...rowMean], [...rowStd]).toFixed(4)),
      bottom: Number(barFraction([...rowMean].reverse(), [...rowStd].reverse()).toFixed(4)),
      left: Number(barFraction([...colMean], [...colStd]).toFixed(4)),
      right: Number(barFraction([...colMean].reverse(), [...colStd].reverse()).toFixed(4)),
    },
  }
}

/** 抽一帧原始 RGB，缩到 320×180 足够判断黑边与边缘能量。 */
export async function sampleRgbFrame(file, time, { ffmpeg = 'ffmpeg', width = 320, height = 180 } = {}) {
  const buffer = await runBuffer(
    ffmpeg,
    [
      '-v', 'error',
      '-ss', Math.max(0, time).toFixed(3),
      '-i', file,
      '-frames:v', '1',
      '-vf', `scale=${width}:${height}:flags=area,format=rgb24`,
      '-f', 'rawvideo', '-',
    ],
    { timeout: 30_000 },
  )
  if (buffer.length < width * height * 3) throw new Error('抽帧返回的数据不完整')
  return { rgb: buffer, width, height }
}

/** 均匀取样 + 每条字幕中点，覆盖片头、每个镜头与每段字幕。 */
export function reviewTimes(duration, cues, { samples = 6 } = {}) {
  const times = new Set()
  const safeDuration = Math.max(0.2, Number(duration) || 0)
  for (let index = 0; index < samples; index += 1) {
    const ratio = (index + 0.5) / samples
    times.add(Number((safeDuration * ratio).toFixed(3)))
  }
  for (const cue of (cues || []).slice(0, 24)) {
    const start = Number(cue.start)
    const end = Number(cue.end)
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      times.add(Number(((start + end) / 2).toFixed(3)))
    }
  }
  return [...times]
    .filter((time) => time >= 0 && time < Math.max(0.1, safeDuration - 0.05))
    .sort((a, b) => a - b)
}

/**
 * 汇总多帧的四边黑边比例。
 *
 * 关键：不能取「全片最大值」——深色片头标题带、某个暗场镜头都会被误判成黑边，
 * 继而把整片裁坏。黑边是持续存在的，所以取中位数，并要求上下（或左右）成对出现，
 * 且在至少一半的抽样帧里都在。
 */
export function summarizeBars(frames, limit = 0.02) {
  const sides = ['top', 'bottom', 'left', 'right']
  const bars = {}
  const persistence = {}
  for (const side of sides) {
    const values = frames.map((frame) => Number(frame.bars?.[side]) || 0).sort((a, b) => a - b)
    if (!values.length) {
      bars[side] = 0
      persistence[side] = 0
      continue
    }
    const middle = Math.floor(values.length / 2)
    bars[side] = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
    persistence[side] = values.filter((value) => value > limit).length / values.length
  }
  const paired = (a, b) =>
    bars[a] > limit && bars[b] > limit && persistence[a] >= 0.5 && persistence[b] >= 0.5
  const vertical = paired('top', 'bottom')
  const horizontal = paired('left', 'right')
  return { bars, persistence, vertical, horizontal, letterbox: vertical || horizontal }
}

/**
 * 成片视觉审查主入口：返回可直接写进 report.json 的结论。
 * 任何一项失败都不抛错，避免把已完成渲染的成片判死。
 */
export async function reviewVisual(file, {
  ffmpeg = 'ffmpeg',
  ffprobe = 'ffprobe',
  cues = [],
  width,
  height,
  duration,
  theme,
  samples = 6,
} = {}) {
  const info = await probeMedia(file, { ffprobe })
  const expectedWidth = Number(width) || info.width
  const expectedHeight = Number(height) || info.height
  const totalDuration = Number(duration) || info.duration
  const checks = []
  const issues = []
  const notes = []

  const push = (id, name, status, detail) => checks.push({ id, name, status, detail })

  // 1. 画幅与像素长宽比：决定画面是否整体被拉扁/拉长。
  const resolutionOk = info.width === expectedWidth && info.height === expectedHeight
  const sarOk = Math.abs((info.sar || 1) - 1) < 0.01
  if (!resolutionOk) {
    issues.push(`成片画幅 ${info.width}×${info.height} 与约定 ${expectedWidth}×${expectedHeight} 不一致`)
  }
  if (!sarOk) {
    issues.push(`像素长宽比 ${info.sar} 不是 1:1，播放时画面会被单方向拉伸`)
  }
  push(
    'geometry',
    '画幅与像素比',
    resolutionOk && sarOk ? 'pass' : 'fail',
    `${info.width}×${info.height} · SAR ${info.sar} · ${info.fps}fps`,
  )

  // 2. 字幕版面：只依据排布规则算，不依赖 OCR。
  const layouts = (cues || []).map((cue) => ({
    text: String(cue.text || '').slice(0, 40),
    start: cue.start,
    ...estimateCueLayout(cue, { width: expectedWidth, height: expectedHeight }),
  }))
  const tooHigh = layouts.filter((item) => item.topRatio < SUBTITLE_TOP_LIMIT)
  const tooManyLines = layouts.filter((item) => item.lines > SUBTITLE_MAX_LINES)
  if (tooHigh.length) {
    issues.push(`${tooHigh.length} 条字幕顶进画面中部（最高 topRatio ${Math.min(...tooHigh.map((i) => i.topRatio))}）`)
  }
  if (tooManyLines.length) {
    issues.push(`${tooManyLines.length} 条字幕超过 ${SUBTITLE_MAX_LINES} 行`)
  }
  push(
    'subtitle-layout',
    '字幕版面',
    tooHigh.length || tooManyLines.length ? 'fail' : 'pass',
    `${layouts.length} 条 · 最多 ${layouts.reduce((max, item) => Math.max(max, item.lines), 0)} 行 · 最高 topRatio ${
      layouts.length ? Math.min(...layouts.map((item) => item.topRatio)) : 1
    }`,
  )

  // 3. 抽帧像素检查：黑边、空帧、横纵梯度比。
  const times = reviewTimes(totalDuration, cues, { samples })
  const frames = []
  for (const time of times) {
    try {
      const { rgb, width: frameWidth, height: frameHeight } = await sampleRgbFrame(file, time, {
        ffmpeg,
        width: 320,
        height: 180,
      })
      frames.push({ time, ...frameMetrics(rgb, frameWidth, frameHeight) })
    } catch (error) {
      notes.push(`抽帧 ${time.toFixed(2)}s 失败：${String(error?.message || error).slice(0, 120)}`)
    }
  }

  const withContent = frames.filter((frame) => frame.std > 4)
  // 片头标题带是已知的深色横带（前 1.6s），排除后再算黑边，避免把标题带当遮幅。
  const barFrames = frames.filter((frame) => frame.time >= 1.7)
  const barSummary = summarizeBars(barFrames.length ? barFrames : frames)
  if (barSummary.vertical) {
    issues.push(
      `画面持续出现上下黑边（top ${(barSummary.bars.top * 100).toFixed(1)}% / bottom ${(barSummary.bars.bottom * 100).toFixed(
        1,
      )}%）`,
    )
  }
  if (barSummary.horizontal) {
    issues.push(
      `画面持续出现左右黑边（left ${(barSummary.bars.left * 100).toFixed(1)}% / right ${(barSummary.bars.right * 100).toFixed(
        1,
      )}%）`,
    )
  }
  push(
    'letterbox',
    '黑边',
    barSummary.letterbox ? 'fail' : 'pass',
    ['top', 'bottom', 'left', 'right']
      .map((side) => `${side} ${(barSummary.bars[side] * 100).toFixed(1)}%`)
      .join(' · '),
  )

  const blank = frames.filter((frame) => frame.mean < 8 && frame.std < 6)
  if (blank.length) {
    issues.push(`${blank.length} 个抽样帧接近纯黑（${blank.map((frame) => `${frame.time.toFixed(1)}s`).join('、')}）`)
  }
  push('blank', '空帧', blank.length ? 'fail' : 'pass', `${frames.length} 帧抽样 · ${blank.length} 个纯黑`)

  const stretched = withContent.filter((frame) => frame.edgeH > 0.35 && (frame.anisotropy < 0.14 || frame.anisotropy > 7))
  if (stretched.length) {
    issues.push(
      `${stretched.length} 个抽样帧横纵梯度比异常（${stretched
        .map((frame) => `${frame.time.toFixed(1)}s ${frame.anisotropy}`)
        .join('、')}），疑似单方向拉伸`,
    )
  }
  push(
    'distortion',
    '图像扭曲',
    stretched.length ? 'warn' : 'pass',
    withContent.length
      ? `横纵梯度比 ${Math.min(...withContent.map((frame) => frame.anisotropy)).toFixed(2)}–${Math.max(...withContent.map((frame) => frame.anisotropy)).toFixed(2)}`
      : '无有效画面',
  )

  // 4. 字幕时间都在成片时长内，避免尾部字幕被截断。
  const overflowCues = (cues || []).filter((cue) => Number(cue.end) > totalDuration + 0.15)
  if (overflowCues.length) {
    issues.push(`${overflowCues.length} 条字幕的结束时间超出成片时长`)
  }
  push('subtitle-timing', '字幕时间轴', overflowCues.length ? 'fail' : 'pass', `${(cues || []).length} 条字幕`)

  const failed = checks.filter((item) => item.status === 'fail').length
  const warned = checks.filter((item) => item.status === 'warn').length
  const status = failed ? 'fail' : warned ? 'warn' : 'pass'
  const score = Math.max(0, 100 - failed * 25 - warned * 8)
  return {
    status,
    score,
    checkedAt: new Date().toISOString(),
    frames: frames.length,
    sampleTimes: frames.map((frame) => frame.time),
    bars: {
      top: barSummary.bars.top || 0,
      bottom: barSummary.bars.bottom || 0,
      left: barSummary.bars.left || 0,
      right: barSummary.bars.right || 0,
    },
    checks,
    issues,
    notes,
    subtitleLayout: {
      count: layouts.length,
      maxLines: layouts.reduce((max, item) => Math.max(max, item.lines), 0),
      minTopRatio: layouts.length ? Math.min(...layouts.map((item) => item.topRatio)) : 1,
      widest: layouts.reduce(
        (worst, item) => (item.units > worst.units ? item : worst),
        layouts[0] || { units: 0, text: '', lines: 0, topRatio: 1 },
      ),
    },
    frameStats: frames.map((frame) => ({
      time: frame.time,
      mean: frame.mean,
      std: frame.std,
      anisotropy: frame.anisotropy,
      bars: frame.bars,
    })),
  }
}

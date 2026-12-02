/**
 * EDL（Edit Decision List）：把分镜翻译成“每一段从哪个素材、取哪一段、
 * 放到成片哪里”。粗剪、复查、换素材都只改这份 json，不动视频。
 */

import path from 'node:path'

const round = (value) => Number(Number(value).toFixed(3))

/**
 * @param {ReturnType<import('./storyboard.mjs').normalizeStoryboard>} storyboard
 * @param {{ resolveSource?: (shot:Object) => string|undefined, grade?: string }} options
 */
export function buildEdl(storyboard, { resolveSource = (shot) => shot.source, grade = 'auto' } = {}) {
  const ranges = []
  for (const shot of storyboard.shots) {
    const source = resolveSource(shot)
    ranges.push({
      id: shot.id,
      shotId: shot.id,
      source: source || '',
      sourceKind: source ? shot.sourceKind : 'none',
      source_in: round(shot.sourceStart || 0),
      source_out: round((shot.sourceStart || 0) + shot.duration),
      output_in: round(shot.start),
      output_out: round(shot.end),
      duration: shot.duration,
      transition: shot.transition || 'none',
      label: shot.label || '',
    })
  }
  return {
    version: 1,
    width: storyboard.width,
    height: storyboard.height,
    fps: storyboard.fps,
    duration: storyboard.duration,
    grade,
    ranges,
    subtitles: 'subtitles.srt',
  }
}

/** 输出时间 → 源时间；用于“预览里点到某一帧，回溯到原素材”。 */
export function mapOutputToSource(edl, time) {
  const range = edl.ranges.find((item) => time >= item.output_in && time < item.output_out)
  if (!range) return null
  return {
    shotId: range.shotId,
    source: range.source,
    sourceTime: round(range.source_in + (time - range.output_in)),
  }
}

export function edlIssues(edl) {
  const issues = []
  if (!edl?.ranges?.length) return ['EDL 没有片段']
  let expect = 0
  for (const range of edl.ranges) {
    if (Math.abs(range.output_in - expect) > 0.002) {
      issues.push(`${range.id} 输出起点 ${range.output_in}s，与上一段结束 ${expect}s 不连续`)
    }
    if (range.duration <= 0.2) issues.push(`${range.id} 时长过短（${range.duration}s）`)
    if (range.source && range.sourceKind !== 'none' && range.source_out <= range.source_in) {
      issues.push(`${range.id} 源区间为空`)
    }
    expect = range.output_out
  }
  return issues
}

export function edlSummary(edl) {
  return edl.ranges
    .map((range) => {
      const source = range.source ? path.basename(range.source) : '（图形层）'
      return `${range.id} ${range.output_in}s→${range.output_out}s · ${source}`
    })
    .join('\n')
}

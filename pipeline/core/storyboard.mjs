/**
 * 分镜规范化：流水线第一阶段只认这一份结构。
 * 上游可以是 HyperFrames 分镜、AIGC 分镜或用户手写的 shot 列表。
 */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const toNumber = (value, fallback) => {
  const parsed = Number.parseFloat(String(value))
  return Number.isFinite(parsed) ? parsed : fallback
}

const SHOT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/

/**
 * @returns {{title:string, subtitle:string, aspectRatio:string, resolution:string,
 *   fps:number, width:number, height:number, shots:Array, duration:number,
 *   theme:Object, warnings:string[]}}
 */
export function normalizeStoryboard(input = {}) {
  const warnings = []
  const rawShots = Array.isArray(input.shots) ? input.shots : []
  if (!rawShots.length) throw new Error('分镜至少需要 1 个镜头')

  const aspectRatio = ['16:9', '9:16', '1:1'].includes(input.aspect_ratio)
    ? input.aspect_ratio
    : '16:9'
  const resolution = ['768P', '1080P', '2K', '4K'].includes(String(input.resolution || '').toUpperCase())
    ? String(input.resolution).toUpperCase()
    : '2K'

  // resolution 按长边计：16:9 的 2K = 2560×1440，9:16 的 2K = 1440×2560。
  const longEdge = resolution === '4K' ? 3840 : resolution === '2K' ? 2560 : resolution === '768P' ? 1280 : 1920
  const ratio = aspectRatio === '9:16' ? [9, 16] : aspectRatio === '1:1' ? [1, 1] : [16, 9]
  const width = ratio[0] >= ratio[1] ? longEdge : Math.round(longEdge * (ratio[0] / ratio[1]))
  const height = ratio[0] >= ratio[1] ? Math.round(longEdge * (ratio[1] / ratio[0])) : longEdge
  const fps = clamp(Math.round(toNumber(input.fps, 30)), 12, 60)

  const seen = new Set()
  let cursor = 0
  const shots = rawShots.map((shot, index) => {
    const id = String(shot?.id || `S${String(index + 1).padStart(2, '0')}`).trim()
    if (!SHOT_ID.test(id)) throw new Error(`镜号不合法：${id}`)
    if (seen.has(id)) throw new Error(`镜号重复：${id}`)
    seen.add(id)

    const duration = clamp(toNumber(shot?.duration, 4), 1, 60)
    const explicitStart = toNumber(shot?.timelineStart ?? shot?.start, NaN)
    const start = Number.isFinite(explicitStart) ? Math.max(0, explicitStart) : cursor
    if (Number.isFinite(explicitStart) && explicitStart > cursor + 0.05) {
      warnings.push(`${id} 与前镜之间有 ${(explicitStart - cursor).toFixed(2)}s 空档，用前镜尾帧补齐`)
    }
    cursor = start + duration

    const source = String(shot?.source || shot?.path || shot?.url || '').trim()
    const sourceKind = ['video', 'image', 'motion'].includes(shot?.sourceKind)
      ? shot.sourceKind
      : source
        ? 'video'
        : 'none'

    return {
      id,
      prompt: String(shot?.prompt || '').trim(),
      label: String(shot?.label || '').trim().slice(0, 40),
      caption: String(shot?.caption || '').trim(),
      duration: Number(duration.toFixed(3)),
      start: Number(start.toFixed(3)),
      end: Number((start + duration).toFixed(3)),
      source,
      sourceKind,
      sourceStart: Math.max(0, toNumber(shot?.sourceStart ?? shot?.source_start, 0)),
      /** 配音逐句生成时带回的真实开口时间；有值时优先于 ASR 对齐。 */
      voiceStart: Number.isFinite(toNumber(shot?.voiceStart, NaN))
        ? Math.max(0, toNumber(shot?.voiceStart, 0))
        : undefined,
      /** 动效工程 id：指定时流水线会先按本镜时长实时渲染，避免用到旧成片。 */
      motionId: String(shot?.motionId || '').trim() || undefined,
      transition: ['flash', 'wipe', 'none'].includes(shot?.transition) ? shot.transition : undefined,
      animation: shot?.animation !== false,
    }
  })

  const duration = shots.reduce((max, shot) => Math.max(max, shot.end), 0)
  const theme = {
    accent: normalizeColor(input.theme?.accent, '#f45d3d'),
    background: normalizeColor(input.theme?.background, '#0d0f12'),
    foreground: normalizeColor(input.theme?.foreground, '#f7f4ee'),
    fontFamily:
      String(input.theme?.fontFamily || '').slice(0, 240) ||
      '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",-apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif',
  }

  return {
    title: String(input.title || '未命名动画').trim().slice(0, 80) || '未命名动画',
    subtitle: String(input.subtitle || input.brief || '').trim().slice(0, 160),
    aspectRatio,
    resolution,
    fps,
    width,
    height,
    duration: Number(duration.toFixed(3)),
    shots,
    theme,
    warnings,
  }
}

function normalizeColor(value, fallback) {
  const text = String(value || '').trim()
  return /^#[0-9a-fA-F]{3,8}$/.test(text) ? text : fallback
}

/** 文本兜底字幕：没有转写（无声/降级）时按镜头切成均分字幕，绝不空着。 */
export function fallbackCues(storyboard) {
  const cues = []
  for (const shot of storyboard.shots) {
    const text = shot.caption || shot.label || ''
    if (!text) continue
    cues.push({
      start: shot.start,
      end: shot.end,
      text,
      words: splitWordsWithTiming(text, shot.start, shot.end),
    })
  }
  return cues
}

/** 按标点/空格切词，并按字符数分配时间：只用于兜底，真实字幕优先用语音转写。 */
export function splitWordsWithTiming(text, start, end) {
  const parts = String(text)
    .split(/(\s+|(?<=[，。！？；：、,.!?;:]))/)
    .filter((part) => part && part.trim())
    .flatMap((part) => {
      // 中文没有空格：按 2 字切块只影响高亮节奏，字幕渲染不会插空格。
      if (/[\u3400-\u9fff]/.test(part) && part.trim().length > 3) {
        return part.match(/[\u3400-\u9fff]{1,2}|[^\u3400-\u9fff]+/g) || [part]
      }
      return [part]
    })
  if (!parts.length) return []
  const weights = parts.map((part) => Math.max(1, part.trim().length))
  const total = weights.reduce((sum, item) => sum + item, 0)
  let cursor = start
  return parts.map((part, index) => {
    const span = ((end - start) * weights[index]) / total
    const word = { start: Number(cursor.toFixed(3)), end: Number((cursor + span).toFixed(3)), text: part }
    cursor += span
    return word
  })
}

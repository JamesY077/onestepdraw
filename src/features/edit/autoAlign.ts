import type { EditProject, ProjectAssetKind, TimelineClip } from '@/types/edit'

/** 自动逐字对齐的内置 @ 引用；提示词与输入框高亮共用同一个 token。 */
export const AUTO_ALIGN_MENTION = '@逐字对齐'

/** 能作为画面侧参与对齐的片段类型；音频片段不参与画面轨判定。 */
export const AUTO_ALIGN_VISUAL_KINDS: ProjectAssetKind[] = ['video', 'image', 'animation', 'motion']

export type AutoAlignMissingMaterial = 'audio' | 'visual'

export interface AutoAlignMaterialState {
  hasAudio: boolean
  hasVisual: boolean
  /** 音频旁白与画面素材同时具备时，点击按钮可直接生成提示词。 */
  ready: boolean
  missing: AutoAlignMissingMaterial[]
}

export interface AutoAlignWord {
  text: string
  start: number
  end: number
}

export interface AutoAlignTranscriptCue {
  start: number
  end: number
  text: string
  words?: AutoAlignWord[]
}

export interface AutoAlignClipTranscript {
  clipId: string
  clipStart: number
  clipDuration: number
  trimStart?: number
  cues: AutoAlignTranscriptCue[]
  words?: AutoAlignWord[]
  language?: string
}

export interface AutoAlignCaptionCue {
  text: string
  start: number
  duration: number
}

export interface AutoAlignCutTarget {
  clipId: string
  start: number
  duration: number
}

export interface AutoAlignPlan {
  captions: AutoAlignCaptionCue[]
  cuts: AutoAlignCutTarget[]
  captionMode: 'aligned-existing' | 'asr'
  stats: {
    audioClips: number
    words: number
    captionCount: number
    existingCaptionCount: number
    similarity: number | null
    visualCuts: number
    visualClips: number
    language: string
  }
  warnings: string[]
}

const PUNCT = /[\s，。！？；：、,.!?;:…—·"'“”‘’（）()【】\[\]《》<>~～|/\\-]/

const round3 = (value: number) => Number(Number(value || 0).toFixed(3))

function narrationChars(text: string): string[] {
  return [...String(text || '')].filter((ch) => !PUNCT.test(ch))
}

function isVisualClip(clip: TimelineClip): boolean {
  return AUTO_ALIGN_VISUAL_KINDS.includes(clip.kind)
}

function clipEnd(clip: TimelineClip): number {
  return clip.start + clip.duration
}

/**
 * 判定剪辑台是否已具备自动逐字对齐所需的音频与画面：
 * - 音频：任意音频轨道上存在片段，或弹窗里已选择音频文件准备上传；
 * - 画面：任意画面 / 叠加轨道上存在 video / image / animation / motion 片段，
 *   或弹窗里已选择画面文件准备上传。
 * 只有两侧同时存在时 ready 才为 true，按钮和确认入口都按这个条件启用。
 */
export function autoAlignMaterialState(
  project: EditProject | null | undefined,
  options: { audioUploaded?: boolean; visualUploaded?: boolean } = {},
): AutoAlignMaterialState {
  const tracks = project?.tracks || []
  const hasAudio = !!options.audioUploaded ||
    tracks.some((track) => track.kind === 'audio' && track.clips.length > 0)
  const hasVisual = !!options.visualUploaded || tracks.some(
    (track) => track.kind !== 'audio' && track.clips.some((clip) => isVisualClip(clip)),
  )
  const missing: AutoAlignMissingMaterial[] = []
  if (!hasAudio) missing.push('audio')
  if (!hasVisual) missing.push('visual')
  return {
    hasAudio,
    hasVisual,
    ready: hasAudio && hasVisual,
    missing,
  }
}

function clipNames(clips: TimelineClip[], limit = 4): string {
  const names = [...new Set(clips.map((clip) => clip.name.trim()).filter(Boolean))]
  if (!names.length) return '（暂无）'
  const shown = names.slice(0, limit).map((name) => `「${name}」`).join('、')
  return names.length > limit ? `${shown} 等 ${names.length} 段` : shown
}

function projectMaterialSummary(project: EditProject) {
  const audioClips = project.tracks
    .filter((track) => track.kind === 'audio')
    .flatMap((track) => track.clips)
  const visualClips = project.tracks
    .filter((track) => track.kind !== 'audio')
    .flatMap((track) => track.clips.filter(isVisualClip))
  return {
    audioClips,
    visualClips,
    audio: audioClips.length ? clipNames(audioClips) : '（暂无音频片段）',
    visual: visualClips.length ? clipNames(visualClips) : '（暂无画面片段）',
  }
}

/**
 * 包装自动逐字对齐提示词：以 @逐字对齐 开头，附带当前素材状态，
 * 让 Agent 直接调用原生 auto_align 工具处理当前剪辑项目，而不是重新生成配音或画面。
 */
export function buildAutoAlignPrompt(
  project: EditProject | null | undefined,
  options: { visualMissing?: boolean } = {},
): string {
  const name = project?.name?.trim() || '未命名项目'
  const summary = project ? projectMaterialSummary(project) : {
    audioClips: [] as TimelineClip[],
    visualClips: [] as TimelineClip[],
    audio: '（暂无音频片段）',
    visual: '（暂无画面片段）',
  }
  const visualMissing = options.visualMissing ?? !summary.visualClips.length
  const lines = [
    `${AUTO_ALIGN_MENTION} 请对当前剪辑项目《${name}》执行「自动逐字对齐」。`,
    '',
    '当前素材：',
    `- 音频旁白：${summary.audio}`,
    `- 画面轨道：${summary.visual}`,
    '',
    '执行要求：',
    '1. 直接调用原生 auto_align 工具执行内置自动逐字对齐（本机语音模型转写，参考 word-timestamps 逐词时间戳流程），从旁白音频取得逐字/逐词起止时间；不要按字数估算时间，也不要重新生成配音或画面。',
    '2. 以真实语音时间为基准对齐时间轴：把逐字/逐词时间回写到项目字幕 captions（可按可读句合并，但每个字/词的时间必须来自实际音频）；画面、镜头与动画的关键切点对齐到对应口播的句读或换气处，不切在词中间。',
    '3. 先读取当前项目与轨道状态，保留现有素材、轨道、文案和总时长；只调整对齐所需的字幕时间与片段切点，不改写用户文案。',
    '4. 如果画面或音频仍有缺失，直接说明缺哪一侧，不要编造逐字时间；完成后汇报对齐覆盖的片段数、字数、使用的音频，以及仍存在的偏差。',
    '5. 对齐由宿主原生能力直接完成，不要为此编写临时脚本、/tmp 文件、独立对齐副本或触发下载/保存弹窗；如确有中间文件，只能跟随当前项目目录保存且不要询问用户保存位置。',
  ]
  if (visualMissing) {
    lines.push('6. 当前时间轴尚未检测到画面片段：先完成音频转写与逐字时间，等待或提示用户补充画面后再落对齐切点。')
  }
  return lines.join('\n')
}

interface CharTime {
  ch: string
  start: number
  end: number
}

function buildCharTimeline(words: AutoAlignWord[]): CharTime[] {
  const chars: CharTime[] = []
  for (const word of Array.isArray(words) ? words : []) {
    const text = narrationChars(word?.text || '')
    if (!text.length) continue
    const start = Number(word.start) || 0
    const end = Math.max(start, Number(word.end) || start)
    const span = Math.max(0.02, end - start)
    text.forEach((ch, index) => {
      chars.push({
        ch,
        start: start + (span * index) / text.length,
        end: start + (span * (index + 1)) / text.length,
      })
    })
  }
  return chars
}

/**
 * 把字幕文案按字符匹配到真实转写字流，返回每条字幕的开口与收尾时间。
 * 与流水线 align.mjs 的编辑距离思路一致，但保留逐字起止用于字幕时长。
 */
export function alignLinesToWords(
  lines: string[],
  words: AutoAlignWord[],
): { times: number[]; ends: number[]; similarity: number } | null {
  const source = buildCharTimeline(words)
  const targets: Array<{ ch: string; lineIndex: number }> = []
  ;(Array.isArray(lines) ? lines : []).forEach((line, lineIndex) => {
    for (const ch of narrationChars(line)) targets.push({ ch, lineIndex })
  })
  if (!source.length || !targets.length) return null

  const n = source.length
  const m = targets.length
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  for (let i = 0; i <= n; i += 1) dp[i][0] = i
  for (let j = 0; j <= m; j += 1) dp[0][j] = j
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const cost = source[i - 1].ch === targets[j - 1].ch ? 0 : 1
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost)
    }
  }

  const startByLine = new Map<number, number>()
  const endByLine = new Map<number, number>()
  let matches = 0
  let i = n
  let j = m
  while (i > 0 && j > 0) {
    const cost = source[i - 1].ch === targets[j - 1].ch ? 0 : 1
    if (dp[i][j] === dp[i - 1][j - 1] + cost) {
      if (cost === 0) {
        matches += 1
        const lineIndex = targets[j - 1].lineIndex
        const char = source[i - 1]
        const previous = startByLine.get(lineIndex)
        startByLine.set(lineIndex, previous === undefined ? char.start : Math.min(previous, char.start))
        endByLine.set(lineIndex, Math.max(endByLine.get(lineIndex) || 0, char.end))
      }
      i -= 1
      j -= 1
    } else if (dp[i][j] === dp[i - 1][j] + 1) {
      i -= 1
    } else {
      j -= 1
    }
  }

  const similarity = matches / Math.max(n, m, 1)
  const lineCount = Array.isArray(lines) ? lines.length : 0
  const times: Array<number | null> = new Array(lineCount).fill(null)
  const ends: Array<number | null> = new Array(lineCount).fill(null)
  for (const [lineIndex, time] of startByLine) times[lineIndex] = time
  for (const [lineIndex, time] of endByLine) ends[lineIndex] = time

  // 个别行完全没匹配上时，用相邻命中做线性插值。
  let lastTime: number | null = null
  for (let index = 0; index < lineCount; index += 1) {
    if (times[index] != null) {
      lastTime = times[index]
      continue
    }
    const next = times.slice(index + 1).find((value) => value != null)
    if (lastTime != null && next != null) times[index] = (lastTime + next) / 2
    else if (lastTime != null) times[index] = lastTime
    else if (next != null) times[index] = next
  }
  if (times.some((value) => value == null)) return null
  const resolvedTimes = times as number[]
  for (let index = 1; index < lineCount; index += 1) {
    if (resolvedTimes[index] <= resolvedTimes[index - 1]) {
      resolvedTimes[index] = resolvedTimes[index - 1] + 0.2
    }
  }
  for (let index = 0; index < lineCount; index += 1) {
    if (ends[index] == null) ends[index] = resolvedTimes[index] + 0.2
    const value = Math.max(resolvedTimes[index] + 0.08, ends[index] as number)
    ends[index] = value
    if (index < lineCount - 1 && (ends[index] as number) > resolvedTimes[index + 1]) {
      ends[index] = Math.max(resolvedTimes[index] + 0.05, resolvedTimes[index + 1] - 0.02)
    }
  }
  return {
    times: resolvedTimes.map(round3),
    ends: (ends as number[]).map(round3),
    similarity,
  }
}

function normalizeCaptions(cues: AutoAlignCaptionCue[]): AutoAlignCaptionCue[] {
  const list = cues
    .filter((cue) => cue && String(cue.text || '').trim() && Number.isFinite(cue.start) && Number.isFinite(cue.duration))
    .map((cue) => ({
      text: String(cue.text).trim().slice(0, 500),
      start: Math.max(0, cue.start),
      duration: Math.max(0.2, cue.duration),
    }))
    .sort((a, b) => a.start - b.start || a.duration - b.duration)
  let previousStart = -Infinity
  for (const cue of list) {
    if (cue.start < previousStart + 0.2) cue.start = previousStart + 0.2
    cue.start = round3(cue.start)
    previousStart = cue.start
  }
  for (let index = 0; index < list.length; index += 1) {
    const cue = list[index]
    const next = list[index + 1]
    const maxByNext = next ? Math.max(0.2, next.start - cue.start) : Number.POSITIVE_INFINITY
    cue.duration = round3(Math.max(0.2, Math.min(cue.duration, maxByNext)))
  }
  return list
}

function buildPauseCandidates(cues: AutoAlignCaptionCue[], words: AutoAlignWord[]): number[] {
  const raw: number[] = []
  for (const cue of cues) raw.push(cue.start)
  for (let index = 1; index < words.length; index += 1) {
    if (words[index].start - words[index - 1].end >= 0.28) raw.push(words[index].start)
  }
  raw.sort((a, b) => a - b)
  const unique: number[] = []
  for (const time of raw) {
    if (!unique.length || time - unique[unique.length - 1] > 0.08) unique.push(time)
  }
  return unique
}

/**
 * 根据各音频片段的本地 ASR 结果生成自动对齐方案：
 * - 已有字幕：按真实逐字时间重新对齐原文；相似度不足时回退到实际转写；
 * - 无字幕：直接用逐字/逐词时间生成字幕；
 * - 画面：只对连续排列的视觉片段把切点吸附到最近的口播句读 / 换气停顿，
 *   并校验片段源时长，不切断单词、不越界、不改素材本身。
 */
export function buildAutoAlignPlan(
  project: EditProject,
  transcripts: AutoAlignClipTranscript[],
  options: { alignVisual?: boolean } = {},
): AutoAlignPlan {
  const alignVisual = options.alignVisual !== false
  const timelineWords: AutoAlignWord[] = []
  const timelineCues: AutoAlignCaptionCue[] = []
  let language = ''

  for (const transcript of Array.isArray(transcripts) ? transcripts : []) {
    if (!transcript || !Number.isFinite(transcript.clipStart)) continue
    if (!language && transcript.language) language = String(transcript.language)
    const clipStart = Math.max(0, Number(transcript.clipStart) || 0)
    const clipDuration = Math.max(0, Number(transcript.clipDuration) || 0)
    const clipEnd = clipStart + clipDuration
    const trimStart = Math.max(0, Number(transcript.trimStart) || 0)
    const offset = clipStart - trimStart
    const sourceWords = Array.isArray(transcript.words) && transcript.words.length
      ? transcript.words
      : (transcript.cues || []).flatMap((cue) => cue.words || [])
    for (const word of sourceWords) {
      if (!word || !String(word.text || '').trim()) continue
      const start = Math.max(clipStart, (Number(word.start) || 0) + offset)
      const end = Math.min(clipEnd, (Number(word.end) || 0) + offset)
      if (end - start <= 0.001) continue
      timelineWords.push({ text: String(word.text), start: round3(start), end: round3(end) })
    }
    for (const cue of transcript.cues || []) {
      const text = String(cue?.text || '').trim()
      if (!text) continue
      const rawStart = (Number(cue.start) || 0) + offset
      const rawEnd = (Number(cue.end) || 0) + offset
      const start = Math.max(clipStart, rawStart)
      const end = Math.min(clipEnd, Math.max(start + 0.2, rawEnd))
      if (end - start <= 0.001) continue
      timelineCues.push({ text, start: round3(start), duration: round3(end - start) })
    }
  }
  timelineWords.sort((a, b) => a.start - b.start)
  const asrCues = normalizeCaptions(timelineCues)

  const existing = [...(project.captions || [])].sort((a, b) => a.start - b.start)
  const warnings: string[] = []
  let captions: AutoAlignCaptionCue[] = asrCues
  let captionMode: AutoAlignPlan['captionMode'] = 'asr'
  let similarity: number | null = null

  if (existing.length && timelineWords.length) {
    const match = alignLinesToWords(existing.map((cue) => cue.text), timelineWords)
    similarity = match?.similarity ?? null
    if (match && match.similarity >= 0.55) {
      captions = existing.map((cue, index) => ({
        text: cue.text,
        start: match.times[index],
        duration: Math.max(0.2, match.ends[index] - match.times[index]),
      }))
      captionMode = 'aligned-existing'
    } else {
      warnings.push(
        `原字幕与旁白相似度仅 ${Math.round((match?.similarity || 0) * 100)}%，已按实际转写重建字幕，请核对文本。`,
      )
    }
  }

  const normalizedCaptions = normalizeCaptions(captions)
  const cuts: AutoAlignCutTarget[] = []
  let visualCuts = 0
  let visualClips = 0
  let hadVisualRun = false

  if (alignVisual) {
    const candidates = buildPauseCandidates(asrCues, timelineWords)
    for (const track of project.tracks) {
      if (track.kind === 'audio') continue
      const clips = [...track.clips].filter(isVisualClip).sort((a, b) => a.start - b.start)
      visualClips += clips.length
      let index = 0
      while (index < clips.length) {
        const run = [clips[index]]
        let cursor = clipEnd(clips[index])
        index += 1
        while (index < clips.length && Math.abs(clips[index].start - cursor) <= 0.08) {
          run.push(clips[index])
          cursor = clipEnd(clips[index])
          index += 1
        }
        if (run.length < 2) continue
        hadVisualRun = true
        const runStart = run[0].start
        const runEnd = clipEnd(run[run.length - 1])
        if (runEnd - runStart < 0.8) continue
        const originalCuts = run.slice(0, -1).map((clip) => clipEnd(clip))
        const boundaries: number[] = []
        let previous = runStart
        let boundariesOk = true
        for (let cutIndex = 0; cutIndex < originalCuts.length; cutIndex += 1) {
          const original = originalCuts[cutIndex]
          const minBoundary = previous + 0.4
          const remainingClips = run.length - 1 - cutIndex
          const maxBoundary = runEnd - 0.4 * remainingClips
          let chosen: number | null = null
          let bestDistance = Infinity
          for (const candidate of candidates) {
            if (candidate <= minBoundary + 0.001 || candidate >= maxBoundary - 0.001) continue
            if (boundaries.some((value) => Math.abs(value - candidate) < 0.35)) continue
            const distance = Math.abs(candidate - original)
            if (distance < bestDistance) {
              bestDistance = distance
              chosen = candidate
            }
          }
          const cut = chosen != null && bestDistance <= 1.2 ? chosen : original
          if (cut <= minBoundary + 0.001 || cut >= maxBoundary - 0.001) {
            boundariesOk = false
            break
          }
          boundaries.push(round3(cut))
          previous = cut
        }
        if (!boundariesOk) continue

        let runOk = true
        const changes: AutoAlignCutTarget[] = []
        for (let clipIndex = 0; clipIndex < run.length; clipIndex += 1) {
          const clip = run[clipIndex]
          const newStart = clipIndex === 0 ? clip.start : boundaries[clipIndex - 1]
          const newEnd = clipIndex === run.length - 1 ? clipEnd(clip) : boundaries[clipIndex]
          const newDuration = newEnd - newStart
          if (newDuration < 0.38) {
            runOk = false
            break
          }
          const asset = clip.assetId
            ? project.assets.find((item) => item.id === clip.assetId)
            : undefined
          const sourceDuration = Number(asset?.duration) || 0
          if (clip.kind !== 'image' && sourceDuration > 0) {
            const maxAvailable = Math.max(0.4, sourceDuration - (clip.trimStart || 0))
            if (newDuration > maxAvailable + 0.06) {
              runOk = false
              break
            }
          }
          if (Math.abs(newStart - clip.start) > 0.01 || Math.abs(newDuration - clip.duration) > 0.01) {
            changes.push({
              clipId: clip.id,
              start: round3(Math.max(0, newStart)),
              duration: round3(newDuration),
            })
          }
        }
        if (!runOk) continue
        cuts.push(...changes)
        visualCuts += boundaries.filter(
          (boundary, boundaryIndex) => Math.abs(boundary - originalCuts[boundaryIndex]) > 0.01,
        ).length
      }
    }
  }

  if (alignVisual && !hadVisualRun) {
    warnings.push(visualClips ? '画面片段未形成连续镜头序列，已保留原画面切点。' : '当前没有画面片段，仅完成音频转写与字幕对齐。')
  } else if (alignVisual && visualCuts === 0) {
    warnings.push('画面切点附近没有合适的口播停顿，已保留原画面切点。')
  }

  return {
    captions: normalizedCaptions,
    cuts,
    captionMode,
    stats: {
      audioClips: Array.isArray(transcripts) ? transcripts.length : 0,
      words: timelineWords.length,
      captionCount: normalizedCaptions.length,
      existingCaptionCount: existing.length,
      similarity: similarity == null ? null : Number(similarity.toFixed(3)),
      visualCuts,
      visualClips,
      language,
    },
    warnings,
  }
}

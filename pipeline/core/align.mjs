/**
 * 配音优先（voice-first）对齐：旁白定节奏，画面跟着旁白走。
 *
 * 输入每一镜的旁白文案与本地 ASR 的逐字时间戳，用编辑距离把文案对齐到
 * 真实发音位置，再把镜头切点放到“下一句开口前”的自然换气处。
 *
 * 约束（写入 docs/creation-flow.md）：
 * - 配音是时间基准，镜头时长由旁白句读决定，不反过来让配音等画面。
 * - 切点落在句读/换气处，不切在词中间。
 * - 画面段必须连续覆盖整条音轨：没有空档，也不允许用静止帧补时长。
 */

const PUNCT = /[\s，。！？；：、,.!?;:…—·"'“”‘’（）()【】\[\]《》<>~～|/\\-]/

export function narrationChars(text) {
  return [...String(text || '')].filter((ch) => !PUNCT.test(ch))
}

/** 把逐字稿压成“字符 → 时间”的序列，标点不占时间。 */
export function buildCharTimeline(words) {
  const chars = []
  for (const word of Array.isArray(words) ? words : []) {
    const text = narrationChars(word?.text)
    if (!text.length) continue
    const start = Number(word.start) || 0
    const end = Number(word.end) || start
    const span = Math.max(0.02, end - start)
    text.forEach((ch, index) => {
      chars.push({ ch, time: start + (span * index) / text.length })
    })
  }
  return chars
}

/**
 * 用 Levenshtein 对齐「分镜旁白」与「ASR 字符流」。
 * 返回每条旁白第一个字在音轨上的时间（秒）。
 */
export function matchNarrationTimes(lines, words) {
  const source = buildCharTimeline(words)
  const targets = []
  ;(Array.isArray(lines) ? lines : []).forEach((line, shotIndex) => {
    for (const ch of narrationChars(line)) targets.push({ ch, shotIndex })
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

  const matched = new Map()
  const matchedEnd = new Map()
  let matches = 0
  let i = n
  let j = m
  while (i > 0 && j > 0) {
    const cost = source[i - 1].ch === targets[j - 1].ch ? 0 : 1
    if (dp[i][j] === dp[i - 1][j - 1] + cost) {
      if (cost === 0) {
        matches += 1
        const shotIndex = targets[j - 1].shotIndex
        // 取该镜第一个命中的字作为开口时间，最后一个命中作为收尾时间。
        if (!matched.has(shotIndex)) matched.set(shotIndex, source[i - 1].time)
        else matched.set(shotIndex, Math.min(matched.get(shotIndex), source[i - 1].time))
        matchedEnd.set(shotIndex, Math.max(matchedEnd.get(shotIndex) || 0, source[i - 1].time))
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
  const times = new Array(lineCount).fill(null)
  const ends = new Array(lineCount).fill(null)
  for (const [shotIndex, time] of matched) times[shotIndex] = time
  for (const [shotIndex, time] of matchedEnd) ends[shotIndex] = time

  // 个别镜头完全没匹配上（同音错字太多）时，用相邻命中做线性插值。
  let lastTime = null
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
  // 保证单调递增，防止 ASR 抖动把镜号顺序打乱。
  for (let index = 1; index < times.length; index += 1) {
    if (times[index] <= times[index - 1]) times[index] = times[index - 1] + 0.4
  }
  for (let index = 0; index < lineCount; index += 1) {
    if (ends[index] == null) ends[index] = times[index]
    ends[index] = Math.max(ends[index], times[index])
    if (index < lineCount - 1 && ends[index] > times[index + 1]) ends[index] = times[index + 1] - 0.02
  }
  return { times, ends, similarity }
}

/**
 * 把对齐结果写回分镜：每镜从“上一刀”开始，到“下一句开口前 0.1s”结束。
 * @param {Array} shots 已规范化的镜头
 * @param {{times:number[], similarity:number}} match
 * @param {{totalDuration:number, tail?:number, leadIn?:number, preRoll?:number, minShot?:number}} options
 */
export function applyNarrationTiming(shots, match, {
  totalDuration,
  tail = 0.55,
  preRoll = 0.06,
  minShot = 1,
} = {}) {
  const list = Array.isArray(shots) ? shots : []
  if (!list.length) return null
  // 配音逐句生成时会带回真实开口时间（voiceStart），它比 ASR 更准，优先使用。
  const times = list.map((shot, index) => {
    const explicit = Number(shot?.voiceStart)
    if (Number.isFinite(explicit) && explicit >= 0) return explicit
    return Math.max(0, Number(match?.times?.[index]) || 0)
  })
  if (times.some((time, index) => !time && index > 0)) return null
  const total = Math.max(Number(totalDuration) || 0, times[times.length - 1] + minShot)

  // 开头 0.12s 内开口时从 0 起画，避免第一帧空镜。
  const boundaries = []
  let cursor = 0
  for (let index = 0; index < list.length - 1; index += 1) {
    // 切点尽量贴着下一句开口，且不能早于上一句最后一个字。
    // 下一镜带逐句 voiceStart 时，以配音真实开口为准；ASR 在句尾/静音处
    // 偶发的时间戳漂移（例如最后一句全挤在同一秒）不能把切点推后。
    const speechEnd = Number(match?.ends?.[index]) || times[index]
    const nextHasVoiceStart = Number.isFinite(Number(list[index + 1]?.voiceStart))
    const speechGuard = nextHasVoiceStart ? 0 : speechEnd + 0.06
    const cut = Math.max(cursor + minShot, times[index + 1] - preRoll, speechGuard)
    boundaries.push(Math.min(cut, total))
    cursor = boundaries[boundaries.length - 1]
  }

  const out = []
  let start = 0
  for (let index = 0; index < list.length; index += 1) {
    const end = index < boundaries.length ? boundaries[index] : total
    const duration = Number((end - start).toFixed(3))
    if (duration < 0.3) return null
    out.push({
      ...list[index],
      start: Number(start.toFixed(3)),
      duration,
      end: Number(end.toFixed(3)),
    })
    start = end
  }
  const duration = Number(out.reduce((max, shot) => Math.max(max, shot.end), 0).toFixed(3))
  return { shots: out, duration, similarity: match?.similarity || 1, tail }
}

/**
 * 成片总时长：有旁白音轨时完全等于音轨时长（画面只准多铺，不准少铺），
 * 只有没有音轨时才用「末字 + 尾巴」估算。ASR 末字偶尔会顶到音轨末尾，
 * 再 +0.2s 就会让分镜比音轨长，成片在最后被硬切。
 */
export function narrationTotalDuration({ audioDuration, lastWordEnd, tail = 0.55 } = {}) {
  const audio = Number(audioDuration) || 0
  if (audio > 0) return Number(audio.toFixed(3))
  return Number(((Number(lastWordEnd) || 0) + tail).toFixed(3))
}

/** 兼容 helper：直接从文案 + 逐字稿算出分镜时间。 */
export function alignShotsToNarration(shots, lines, words, options = {}) {
  const list = Array.isArray(shots) ? shots : []
  const explicit = list.length > 0 && list.every((shot) => Number.isFinite(Number(shot?.voiceStart)))
  const match = words?.length ? matchNarrationTimes(lines, words) : null
  if (!match && !explicit) return { applied: false, reason: '没有可对齐的逐字稿', shots }
  if (!explicit && match && match.similarity < 0.55) {
    return { applied: false, reason: `旁白与转写相似度只有 ${Math.round(match.similarity * 100)}%`, shots, similarity: match.similarity }
  }
  const aligned = applyNarrationTiming(list, match, options)
  if (!aligned) return { applied: false, reason: '对齐后的镜头时长不可用', shots, similarity: match?.similarity || 0 }
  return { applied: true, ...aligned }
}

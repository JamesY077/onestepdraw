/**
 * Whisper 转写 → 带时间戳的逐字稿。
 *
 * 兼容 whisper.cpp 的两种 JSON：
 * - `-oj`：segment 级 `offsets`
 * - `-ojf`：额外带 token 级 `offsets`，可做卡拉 OK 逐字高亮
 */

import fs from 'node:fs'
import { splitWordsWithTiming } from './storyboard.mjs'

const ms = (value) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed / 1000 : 0
}

const cleanText = (value) =>
  String(value || '')
    .replace(/\[_[A-Z0-9_]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const isSpecialToken = (token) => !token || /^\s*\[_/.test(String(token.text || ''))

/** Latin 子词需要按空格标记合并；CJK 每个 token 就是一个可高亮单位。 */
function tokensToWords(tokens, segment) {
  const words = []
  for (const token of tokens) {
    if (isSpecialToken(token)) continue
    const text = String(token.text || '').replace(/▁/g, ' ')
    if (!text.trim()) continue
    const start = token.offsets ? ms(token.offsets.from) : null
    const end = token.offsets ? ms(token.offsets.to) : null
    const glued = /^[^\s]/.test(text) && words.length > 0 && !/^[，。！？；：、,.!?;:）)]/.test(text)
    if (glued && /^[\x20-\x7E]/.test(text)) {
      words[words.length - 1].text += text
      if (end != null) words[words.length - 1].end = end
      continue
    }
    words.push({
      text: text.trim(),
      start: start ?? segment.start,
      end: end ?? segment.end,
    })
  }
  return words
}

/**
 * @param {object} raw whisper JSON
 * @returns {{language:string, cues:Array<{start:number,end:number,text:string,words?:Array}>, words:Array}}
 */
export function parseWhisperJson(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('转写结果不是合法 JSON')
  const language =
    raw.result?.language ||
    raw.params?.language ||
    raw.transcription?.[0]?.language ||
    ''
  const segments = Array.isArray(raw.transcription) ? raw.transcription : []
  const cues = []
  const allWords = []

  for (const segment of segments) {
    const text = cleanText(segment.text)
    if (!text) continue
    const start = segment.offsets ? ms(segment.offsets.from) : 0
    const end = segment.offsets ? ms(segment.offsets.to) : start + 2
    let words = Array.isArray(segment.tokens)
      ? tokensToWords(segment.tokens, { start, end })
      : []
    if (!words.length) words = splitWordsWithTiming(text, start, end)
    // 个别 token 缺失时间时用段落时间按比例补齐，避免字幕跳帧。
    words = fillWordTimings(words, start, end)
    cues.push({
      start: Number(start.toFixed(3)),
      end: Number(Math.max(start + 0.2, end).toFixed(3)),
      text,
      words,
    })
    allWords.push(...words)
  }

  // 不合并段落：Whisper 的段边界本身就是语义边界，合并会让字幕和音频错位。
  // 但 Whisper 在连续旁白里经常只给一个超长段，必须按可读长度和时间再切一次。
  const finalCues = splitLongCues(cues).map(normalizeCuePunctuation)
  return { language, cues: finalCues, words: allWords }
}

const CJK = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/
const NO_SPACE_BEFORE = /^[，。！？；：、,.!?;:）)】」』”’]/
const ASCII_PUNCT = { ',': '，', '.': '。', '?': '？', '!': '！', ';': '；', ':': '：' }

/** 中文里 Whisper 输出半角标点，改成全角更符合排版；数字之间的小数点保持原样。 */
export function normalizeCjkPunctuation(text, force = false) {
  const value = String(text || '')
  if (!force && !CJK.test(value)) return value
  return value.replace(/[,?!;:]|\./g, (mark, offset, whole) => {
    if (mark === '.' && /\d/.test(whole[offset - 1] || '') && /\d/.test(whole[offset + 1] || '')) return mark
    return ASCII_PUNCT[mark] || mark
  })
}

/** 整行是中文时，把逐字稿里的半角标点也一起转全角（逐字高亮用得到）。 */
function normalizeCuePunctuation(cue) {
  if (!CJK.test(cue.text)) return cue
  return {
    ...cue,
    text: normalizeCjkPunctuation(cue.text, true),
    words: cue.words.map((word) => ({ ...word, text: normalizeCjkPunctuation(word.text, true) })),
  }
}

/** 按语言习惯拼词：中文不加空格，拉丁词之间加空格，标点不前置空格。 */
export function joinTokens(tokens) {
  let text = ''
  for (const token of tokens) {
    const piece = String(token.text || '').trim()
    if (!piece) continue
    if (!text) {
      text = piece
      continue
    }
    const needsSpace = !CJK.test(text.slice(-1)) && !CJK.test(piece[0]) && !NO_SPACE_BEFORE.test(piece)
    text += (needsSpace ? ' ' : '') + piece
  }
  return text
}

/**
 * 把过长的 Whisper 段切成可读字幕行。
 * 阈值按中文排版取：单行 ≤18 字、单条 ≤4.5 秒；遇到句末标点必切，
 * 逗号只有在该行已经有 8 个字或 3 秒时才切，避免出现两三个字的碎行。
 */
export function splitLongCues(cues, { maxChars = 18, maxDuration = 4.5 } = {}) {
  const out = []
  for (const cue of cues) {
    const words = Array.isArray(cue.words) ? cue.words : []
    if (words.length < 2) {
      out.push(cue)
      continue
    }
    let bucket = []
    const chunks = []
    const flush = () => {
      if (!bucket.length) return
      chunks.push(bucket.slice())
      bucket = []
    }
    for (const word of words) {
      const duration = bucket.length ? word.end - bucket[0].start : 0
      const chars = joinTokens([...bucket, word]).replace(/\s/g, '').length
      const previous = bucket.at(-1)?.text || ''
      const sentenceEnd = /[。！？!?；;]$/.test(previous)
      const clauseEnd = /[，,、：:]$/.test(previous) && (chars >= 8 || duration >= 3)
      if (bucket.length && (sentenceEnd || clauseEnd || chars > maxChars || duration > maxDuration)) flush()
      bucket.push(word)
    }
    flush()
    if (chunks.length === 1) {
      // 不需要切时保留 Whisper 原句（含标点），只由这里补时间精度。
      out.push(cue)
      continue
    }
    for (const chunk of chunks) {
      const text = joinTokens(chunk)
      if (!text) continue
      out.push({
        start: Number(chunk[0].start.toFixed(3)),
        end: Number(Math.max(chunk[0].start + 0.2, chunk.at(-1).end).toFixed(3)),
        text,
        words: chunk,
      })
    }
  }
  return out
}

function fillWordTimings(words, start, end) {
  const fixed = words.map((word) => ({ ...word }))
  for (let index = 0; index < fixed.length; index += 1) {
    const word = fixed[index]
    if (!Number.isFinite(word.start) || word.start < 0) {
      word.start = index === 0 ? start : fixed[index - 1].end
    }
    if (!Number.isFinite(word.end) || word.end <= word.start) {
      word.end = index === fixed.length - 1 ? end : word.start + 0.12
    }
  }
  return fixed
}

export function readWhisperJson(file) {
  if (!fs.existsSync(file)) throw new Error(`找不到转写结果：${file}`)
  return parseWhisperJson(JSON.parse(fs.readFileSync(file, 'utf8')))
}

/**
 * 检查切点是否落在某个词中间。
 * 时间轴由分镜时长决定，音频是按镜头拼出来的，所以这里只报告风险，
 * 让上游在分镜阶段把镜头边界挪到句读处，而不是偷偷改时长造成音画漂移。
 */
export function findMidWordCuts(shots, words) {
  if (!words?.length) return []
  const issues = []
  for (const shot of shots.slice(1)) {
    const cut = shot.start
    const hit = words.find((word) => cut > word.start + 0.02 && cut < word.end - 0.02)
    if (hit) issues.push({ at: Number(cut.toFixed(3)), word: hit.text, shotId: shot.id })
  }
  return issues
}

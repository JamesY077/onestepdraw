/**
 * 中文配音读音标注：拼音解析、声调转换与 MiniMax 发音词典生成。
 *
 * - 用户输入支持带声调符号（zhòng）、数字声调（zhong4）或先写拼音再选声调；
 * - 界面展示统一转成带声调符号的拼音；
 * - 提交给上游时统一转成 MiniMax 的 `pronunciation_dict.tone` 规则：
 *   `中/(zhong4)`，数组形式，由 `synthesisSpeech` 放进请求体。
 */

import { POLYPHONIC_READINGS } from './polyphones'
import type { PronunciationRule } from './types'

export type PinyinTone = 1 | 2 | 3 | 4 | 5

export interface PinyinToneOption {
  value: PinyinTone
  mark: string
  label: string
  description: string
}

export const PINYIN_TONES: PinyinToneOption[] = [
  { value: 1, mark: 'ˉ', label: '一声', description: '阴平' },
  { value: 2, mark: 'ˊ', label: '二声', description: '阳平' },
  { value: 3, mark: 'ˇ', label: '三声', description: '上声' },
  { value: 4, mark: 'ˋ', label: '四声', description: '去声' },
  { value: 5, mark: '·', label: '轻声', description: '轻声' },
]

export interface ParsedPinyin {
  /** 原始输入（去首尾空白） */
  raw: string
  /** 去掉声调后的规范拼音，ü 写成 v，例如 zhong / lv */
  base: string
  /** 输入里自带或后缀数字给出的声调 */
  tone: PinyinTone | null
  /** 是否为空输入 */
  empty: boolean
  /** 是否是合法的汉语拼音输入 */
  valid: boolean
}

export interface PronunciationSuggestion {
  pinyin: string
  marked: string
  tone: PinyinTone
  toneLabel: string
  label: string
}

const MARKED_VOWELS: Record<string, { base: string; tone: PinyinTone }> = {
  ā: { base: 'a', tone: 1 },
  á: { base: 'a', tone: 2 },
  ǎ: { base: 'a', tone: 3 },
  à: { base: 'a', tone: 4 },
  ē: { base: 'e', tone: 1 },
  é: { base: 'e', tone: 2 },
  ě: { base: 'e', tone: 3 },
  è: { base: 'e', tone: 4 },
  ī: { base: 'i', tone: 1 },
  í: { base: 'i', tone: 2 },
  ǐ: { base: 'i', tone: 3 },
  ì: { base: 'i', tone: 4 },
  ō: { base: 'o', tone: 1 },
  ó: { base: 'o', tone: 2 },
  ǒ: { base: 'o', tone: 3 },
  ò: { base: 'o', tone: 4 },
  ū: { base: 'u', tone: 1 },
  ú: { base: 'u', tone: 2 },
  ǔ: { base: 'u', tone: 3 },
  ù: { base: 'u', tone: 4 },
  ǖ: { base: 'v', tone: 1 },
  ǘ: { base: 'v', tone: 2 },
  ǚ: { base: 'v', tone: 3 },
  ǜ: { base: 'v', tone: 4 },
  ü: { base: 'v', tone: 5 },
  ń: { base: 'n', tone: 2 },
  ň: { base: 'n', tone: 3 },
  ǹ: { base: 'n', tone: 4 },
  ḿ: { base: 'm', tone: 2 },
}

const TONE_MARKED_VOWELS: Record<string, Record<PinyinTone, string>> = {
  a: { 1: 'ā', 2: 'á', 3: 'ǎ', 4: 'à', 5: 'a' },
  o: { 1: 'ō', 2: 'ó', 3: 'ǒ', 4: 'ò', 5: 'o' },
  e: { 1: 'ē', 2: 'é', 3: 'ě', 4: 'è', 5: 'e' },
  i: { 1: 'ī', 2: 'í', 3: 'ǐ', 4: 'ì', 5: 'i' },
  u: { 1: 'ū', 2: 'ú', 3: 'ǔ', 4: 'ù', 5: 'u' },
  v: { 1: 'ǖ', 2: 'ǘ', 3: 'ǚ', 4: 'ǜ', 5: 'ü' },
}

const TONE_LABELS: Record<PinyinTone, string> = {
  1: '一声',
  2: '二声',
  3: '三声',
  4: '四声',
  5: '轻声',
}

function isPinyinTone(value: number): value is PinyinTone {
  return value >= 1 && value <= 5
}

const PINYIN_INITIALS = ['zh', 'ch', 'sh']

/** 校验一条无声调拼音是否是常见单音节（防止把 hello 之类的英文当拼音提交）。 */
function isPinyinSyllable(base: string): boolean {
  if (['m', 'n', 'ng', 'hm', 'hng', 'er'].includes(base)) return true
  let tail = base
  const doubleInitial = PINYIN_INITIALS.find((initial) => base.startsWith(initial))
  if (doubleInitial) {
    tail = base.slice(doubleInitial.length)
  } else if ('bpmfdtnlgkhjqxrzcsyw'.includes(base[0])) {
    tail = base.slice(1)
  }
  return /^[aeiouv]+(?:n|ng)?$/.test(tail)
}

/**
 * 解析用户输入的拼音。
 *
 * 支持：
 * - `zhong`（无声调，交给声调按钮）
 * - `zhong4` / `zhong 4`（数字声调）
 * - `zhòng` / `lǜ` / `ü`（带声调符号）
 */
export function parsePinyinInput(value: string): ParsedPinyin {
  const raw = String(value || '').trim()
  const normalized = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/u:/g, 'v')
    // 虐 / 略 的 üe 在常见键盘输入里也常写作 nue / lue
    .replace(/^([nl])ue/, '$1ve')
  const compact = normalized.replace(/[\s'’]/g, '')
  if (!compact) {
    return { raw, base: '', tone: null, empty: true, valid: true }
  }

  // 数字声调只认末尾 1–5，如 zhong4 / lv4；先剥掉再解析剩余字母。
  const numericMatch = compact.match(/^(.*?)([1-5])$/)
  const numericTone = numericMatch && isPinyinTone(Number(numericMatch[2])) ? (Number(numericMatch[2]) as PinyinTone) : null
  const letterPart = numericMatch ? numericMatch[1] : compact

  let base = ''
  let markTone: PinyinTone | null = null
  let invalid = false

  for (const char of Array.from(letterPart)) {
    const marked = MARKED_VOWELS[char]
    if (marked) {
      base += marked.base
      if (marked.tone < 5) {
        if (markTone && markTone !== marked.tone) invalid = true
        markTone = marked.tone
      }
      continue
    }
    if (/^[a-z]$/.test(char)) {
      base += char
      continue
    }
    invalid = true
  }

  const baseValid =
    base.length > 0 &&
    base.length <= 12 &&
    /^[a-z]+$/.test(base) &&
    isPinyinSyllable(base)

  if (invalid || !baseValid) {
    return { raw, base: '', tone: null, empty: false, valid: false }
  }

  return {
    raw,
    base,
    tone: numericTone ?? markTone,
    empty: false,
    valid: true,
  }
}

/** 把无声调的 base + 声调转成带声调符号的展示拼音。 */
export function applyToneMark(base: string, tone: PinyinTone): string {
  const normalized = base.toLowerCase().replace(/u:/g, 'v').replace(/ü/g, 'v')
  if (tone === 5) return normalized.replace(/v/g, 'ü')

  let index = -1
  for (const vowel of ['a', 'o', 'e']) {
    index = normalized.indexOf(vowel)
    if (index >= 0) break
  }
  if (index < 0) {
    // iu / ui / ü 等没有 a/o/e 的组合：声调标在最后一个元音上。
    for (let i = normalized.length - 1; i >= 0; i -= 1) {
      if ('iuv'.includes(normalized[i])) {
        index = i
        break
      }
    }
  }
  if (index < 0) return normalized.replace(/v/g, 'ü')

  const vowel = normalized[index]
  const marked = TONE_MARKED_VOWELS[vowel]?.[tone]
  if (!marked) return normalized.replace(/v/g, 'ü')
  return `${normalized.slice(0, index)}${marked}${normalized.slice(index + 1)}`.replace(/v/g, 'ü')
}

/** 把规范化拼音（zhong4）展示成带声调符号的拼音（zhòng）。 */
export function formatPinyin(value: string): string {
  const parsed = parsePinyinInput(value)
  if (!parsed.valid || !parsed.base) return ''
  return applyToneMark(parsed.base, parsed.tone ?? 5)
}

/** 把用户拼音统一转成 API 用的规范形式：base + 数字声调，如 zhong4。 */
export function toNumberedPinyin(base: string, tone: PinyinTone): string {
  return `${base}${tone}`
}

/** 兼容已有规则里的带声调拼音或数字拼音，返回规范化的数字拼音。 */
export function normalizePinyin(value: string): string {
  const parsed = parsePinyinInput(value)
  if (!parsed.valid || !parsed.base || !parsed.tone) return ''
  return toNumberedPinyin(parsed.base, parsed.tone)
}

export function getToneLabel(tone: PinyinTone): string {
  return TONE_LABELS[tone]
}

/** 规则里保存的是数字拼音，界面直接显示对应声调名。 */
export function getPinyinToneLabel(value: string): string {
  const parsed = parsePinyinInput(value)
  return parsed.tone ? getToneLabel(parsed.tone) : '轻声'
}

/** 是否是一个汉字（CJK 统一表意文字）。 */
export function isHanChar(value: string): boolean {
  return Array.from(value).length === 1 && /\p{Script=Han}/u.test(value)
}

/** 读取常用多音字读音；非多音字返回空数组，由用户手写拼音。 */
export function getPronunciationsForChar(char: string): PronunciationSuggestion[] {
  const entries = POLYPHONIC_READINGS[char] || []
  return entries.map((entry) => {
    const parsed = parsePinyinInput(entry.pinyin)
    const tone = parsed.tone ?? 5
    return {
      pinyin: `${parsed.base}${tone}`,
      marked: applyToneMark(parsed.base, tone),
      tone,
      toneLabel: getToneLabel(tone),
      label: entry.label,
    }
  })
}

/** 统计 text 中 word 出现的次数。 */
export function countPronunciationOccurrences(text: string, word: string): number {
  const target = String(word || '')
  if (!target) return 0
  let count = 0
  let from = 0
  while (from <= text.length - target.length) {
    const found = text.indexOf(target, from)
    if (found < 0) break
    count += 1
    from = found + Math.max(1, target.length)
  }
  return count
}

/** text[index] 这个位置上的 word 是第几次出现（从 0 开始）。 */
export function getPronunciationOccurrenceAt(text: string, word: string, index: number): number {
  const target = String(word || '')
  if (!target || index <= 0) return 0
  let count = 0
  let from = 0
  while (from < index) {
    const found = text.indexOf(target, from)
    if (found < 0 || found >= index) break
    count += 1
    from = found + Math.max(1, target.length)
  }
  return count
}

/** 找出 word 第 occurrence 次出现的位置；不存在返回 -1。 */
export function getPronunciationPosition(text: string, word: string, occurrence: number): number {
  const target = String(word || '')
  if (!target || !Number.isInteger(occurrence) || occurrence < 0) return -1
  let from = 0
  for (let current = 0; current <= occurrence; current += 1) {
    const found = text.indexOf(target, from)
    if (found < 0) return -1
    if (current === occurrence) return found
    from = found + Math.max(1, target.length)
  }
  return -1
}

/** 规则在列表中的唯一 key：同字不同位置是不同规则。 */
export function getPronunciationRuleKey(rule: Pick<PronunciationRule, 'word' | 'occurrence'>): string {
  return `${rule.word}:${rule.occurrence === undefined ? 'all' : rule.occurrence}`
}

/** 只保留当前文案中仍然有效（出现次数足够）的读音规则，避免删字后残留。 */
export function filterActivePronunciationRules(rules: PronunciationRule[], text: string): PronunciationRule[] {
  return rules.filter((rule) => {
    const word = String(rule.word || '').trim()
    if (!word || !text.includes(word)) return false
    if (rule.occurrence === undefined) return true
    return Number.isInteger(rule.occurrence) && getPronunciationPosition(text, word, rule.occurrence) >= 0
  })
}

interface PronunciationDictEntry {
  order: number
  line: string
}

/**
 * 生成 MiniMax 的 `pronunciation_dict` 请求字段。
 *
 * - 普通多字规则：每个字一条 `字/(pinyin)`，全部一起发送；
 * - 同一个字在文案里出现多次、且标注了不同读音时，用带上下文的词条
 *   限定到具体位置，例如 `行走/(xing2)走`、`银行/银(hang2)`，
 *   这样「行」在「行走」和「银行」里可以分别记录，不会互相覆盖；
 * - 没有可用规则时返回 undefined，调用方不发送该字段。
 */
export function buildPronunciationDict(
  rules: PronunciationRule[],
  text: string,
): { tone: string[] } | undefined {
  const entries: PronunciationDictEntry[] = []
  const seenLines = new Set<string>()
  const appendEntry = (order: number, line: string) => {
    if (!line || seenLines.has(line)) return
    seenLines.add(line)
    entries.push({ order, line })
  }

  const groups = new Map<string, {
    order: number
    rules: PronunciationRule[]
  }>()

  rules.forEach((rule, index) => {
    const word = String(rule.word || '').trim()
    if (!word || !text.includes(word)) return
    const parsed = parsePinyinInput(rule.pinyin)
    if (!parsed.valid || !parsed.base || !parsed.tone) return

    const numbered = `${parsed.base}${parsed.tone}`
    // 旧版/多字词条（如「处理/(chu3)(li3)」）保持原样透传。
    if (Array.from(word).length > 1) {
      appendEntry(index, `${word}/(${numbered})`)
      return
    }
    if (rule.occurrence !== undefined) {
      if (!Number.isInteger(rule.occurrence) || getPronunciationPosition(text, word, rule.occurrence) < 0) return
    }
    const existing = groups.get(word)
    const normalized: PronunciationRule = { word, pinyin: numbered }
    if (rule.occurrence !== undefined) normalized.occurrence = rule.occurrence
    if (existing) {
      existing.rules.push(normalized)
    } else {
      groups.set(word, { order: index, rules: [normalized] })
    }
  })

  for (const [word, group] of groups) {
    const positions: number[] = []
    let from = 0
    while (from <= text.length - word.length) {
      const found = text.indexOf(word, from)
      if (found < 0) break
      positions.push(found)
      from = found + Math.max(1, word.length)
    }
    if (!positions.length) continue

    // 旧规则没有 occurrence，代表全文统一；同字多条旧规则时保留第一条。
    let globalPinyin: string | null = null
    const specific = new Map<number, string>()
    for (const rule of group.rules) {
      if (rule.occurrence === undefined) {
        if (!globalPinyin) globalPinyin = rule.pinyin
      } else {
        specific.set(rule.occurrence, rule.pinyin)
      }
    }

    const resolved: Array<string | null> = positions.map((_, ordinal) => specific.get(ordinal) ?? globalPinyin)
    const firstResolved = resolved.find((value): value is string => !!value)
    if (!firstResolved) continue

    const allResolved = resolved.every((value) => !!value)
    const allSame = allResolved && resolved.every((value) => value === firstResolved)

    // 只出现一次，或者所有出现位置都标注成同一个读音：直接发单字词典规则。
    if (positions.length === 1 || allSame) {
      appendEntry(group.order, `${word}/(${firstResolved})`)
      continue
    }

    // 同字在不同位置读音不同/只标注了部分位置：按具体出现位置生成带上下文的词条。
    const resolvedByPosition = new Map<number, string | null>()
    positions.forEach((position, ordinal) => resolvedByPosition.set(position, resolved[ordinal]))
    const occurrenceByPosition = new Map<number, number>()
    positions.forEach((position, ordinal) => occurrenceByPosition.set(position, ordinal))
    const covered = new Set<number>()

    const buildReplacement = (start: number, length: number): { replacement: string; used: Array<string | null> } => {
      let replacement = ''
      const used: Array<string | null> = []
      for (let offset = 0; offset < length; offset += 1) {
        const position = start + offset
        if (text[position] === word) {
          const desired = resolvedByPosition.get(position) ?? null
          used[offset] = desired
          replacement += desired ? `(${desired})` : word
        } else {
          replacement += text[position]
        }
      }
      return { replacement, used }
    }

    const findCompatibleWindow = (targetPosition: number): { start: number; length: number; replacement: string; used: Array<string | null> } | null => {
      const maxWindow = Math.min(text.length, 48)
      const tryWindow = (start: number, length: number) => {
        const substring = text.slice(start, start + length)
        const { replacement, used } = buildReplacement(start, length)
        let search = 0
        while (search <= text.length - substring.length) {
          const match = text.indexOf(substring, search)
          if (match < 0) break
          let compatible = true
          for (let offset = 0; offset < length; offset += 1) {
            if (text[match + offset] !== word) continue
            const desired = resolvedByPosition.get(match + offset) ?? null
            if (desired !== (used[offset] ?? null)) {
              compatible = false
              break
            }
          }
          if (!compatible) return null
          search = match + 1
        }
        return { start, length, replacement, used }
      }

      // 优先用最短的上下文词条；通常 1–2 个相邻字就能区分开。
      for (let length = 1; length <= maxWindow; length += 1) {
        const minStart = Math.max(0, targetPosition - length + 1)
        const maxStart = Math.min(targetPosition, text.length - length)
        for (let start = maxStart; start >= minStart; start -= 1) {
          const result = tryWindow(start, length)
          if (result) return result
        }
      }
      // 极端情况（重复句子里同字标了不同读音）退回整段文本，仍然能单独生效。
      return tryWindow(0, text.length)
    }

    for (let ordinal = 0; ordinal < positions.length; ordinal += 1) {
      if (resolved[ordinal] === null || covered.has(ordinal)) continue
      const targetPosition = positions[ordinal]
      const window = findCompatibleWindow(targetPosition)
      if (!window) continue
      const substring = text.slice(window.start, window.start + window.length)
      appendEntry(group.order, `${substring}/${window.replacement}`)

      // 同一个上下文词条已经覆盖到的其他同字位置，不必重复生成。
      let search = 0
      while (search <= text.length - substring.length) {
        const match = text.indexOf(substring, search)
        if (match < 0) break
        for (let offset = 0; offset < window.length; offset += 1) {
          if (text[match + offset] !== word) continue
          const used = window.used[offset] ?? null
          if (!used) continue
          const matchedOrdinal = occurrenceByPosition.get(match + offset)
          if (matchedOrdinal !== undefined && resolved[matchedOrdinal] === used) covered.add(matchedOrdinal)
        }
        search = match + 1
      }
    }
  }

  entries.sort((a, b) => a.order - b.order)
  const tone = entries.map((entry) => entry.line)
  return tone.length ? { tone } : undefined
}

import type { CreativeEngineMode } from '@/stores/chatModeStore'

/** 实际执行链路只会落到动画工程或 AIGC 生成；通用模式在决定后也必须收敛到这两种之一。 */
export type ConcreteCreativeEngine = 'animation' | 'aigc'

export type EngineDirective = {
  engine: ConcreteCreativeEngine
  /** 本轮明确点名的镜号；空数组表示整轮/默认引擎指令。 */
  shotIds: string[]
  global: boolean
}

export type EngineTurnIntent = {
  explicit: boolean
  directives: EngineDirective[]
  /** 每个镜号在本轮被明确指定的引擎。 */
  shotEngines: Record<string, ConcreteCreativeEngine>
  /** 未点名镜号时的整轮引擎指令（也作为未覆盖镜头的兜底）。 */
  globalEngine?: ConcreteCreativeEngine
  /** 用于本轮工具排序的引擎偏好：只有整轮指向同一引擎时才覆盖当前模式。 */
  preferredEngine?: ConcreteCreativeEngine
}

const EMPTY_INTENT: EngineTurnIntent = {
  explicit: false,
  directives: [],
  shotEngines: {},
}

const ANIMATION_ENGINE = /动画模式|动画链路|动画引擎|动画工程|动画制作|动画生成|代码动画|动效工程|动效引擎|动效模板|(?:用|走|保持|继续|仍然?|统一|全部)\s*(?:用|走|保持|继续)?\s*(?:动画|代码动画|动效)|motion\s*project|remotion|gsap/i
const AIGC_ENGINE = /AIGC|AI\s*(?:生成|出图|生图|出片|制作|视频|图片)|图片模型|视频模型|生成模型|Seedream|Seedance|MiniMax|Hailuo|Kling|可灵|即梦|HappyWan|文生视频|图生视频|generate_image|generate_video/i
const NEGATED_ENGINE = /(?:不要|不用|别用|不走|不是|无需|取消|跳过|避免|停止|不|别|勿)(?:再|继续)?(?:用|走|采用|使用)?\s*$/

function normalizeShotNumber(value: string): string {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 1 || n > 99) return ''
  return `S${String(n).padStart(2, '0')}`
}

/** 把 S6 / s06 / 第6镜 / 镜头6 统一成 S06。 */
export function normalizeShotId(value: unknown): string {
  const text = String(value || '').trim()
  if (!text) return ''
  const patterns = [
    /^S0*([1-9]\d*)$/i,
    /^第\s*0*([1-9]\d*)\s*(?:镜|个镜头|镜头)$/,
    /^镜头\s*0*([1-9]\d*)$/,
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(text)
    if (match) return normalizeShotNumber(match[1])
  }
  return ''
}

function shotIdsInClause(clause: string): string[] {
  const ids: string[] = []
  const add = (value: string) => {
    const id = normalizeShotNumber(value)
    if (id && !ids.includes(id)) ids.push(id)
  }
  // 先处理范围，如 S01-S03 / S01 到 S03。
  const rangePattern = /(?:^|[^A-Za-z0-9])S0*([1-9]\d*)\s*(?:-|~|—|–|到|至)\s*S?0*([1-9]\d*)(?![0-9])/gi
  let range: RegExpExecArray | null
  const ranges: Array<[number, number]> = []
  while ((range = rangePattern.exec(clause))) {
    const start = Number(range[1])
    const end = Number(range[2])
    if (Number.isFinite(start) && Number.isFinite(end)) {
      ranges.push([Math.min(start, end), Math.max(start, end)])
      for (let current = Math.min(start, end); current <= Math.max(start, end) && current <= 99; current += 1) {
        add(String(current))
      }
    }
  }
  const withoutRanges = ranges.length
    ? clause.replace(rangePattern, ' ')
    : clause
  const singlePatterns = [
    /(?:^|[^A-Za-z0-9])S0*([1-9]\d*)(?![0-9])/gi,
    /第\s*0*([1-9]\d*)\s*(?:镜|个镜头|镜头)/g,
    /镜头\s*0*([1-9]\d*)(?![0-9])/g,
  ]
  for (const pattern of singlePatterns) {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(withoutRanges))) add(match[1])
  }
  return ids
}

function engineMentions(clause: string): Array<{ engine: ConcreteCreativeEngine; index: number }> {
  const mentions: Array<{ engine: ConcreteCreativeEngine; index: number }> = []
  // MiniMax-M3 / MiniMax-M4 等是文本/改稿模型（动画改稿也用它），不是 AIGC 图片/视频生成引擎；
  // 先把这类模型名遮掉，避免「用 minimaxm4 模型重新过一遍动画」被误判成跨模式改走 AIGC。
  const searchable = clause.replace(/minimax[\s-]*m\d+/gi, (match) => ' '.repeat(match.length))
  for (const [engine, pattern] of [
    ['animation', ANIMATION_ENGINE] as const,
    ['aigc', AIGC_ENGINE] as const,
  ]) {
    const regex = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)
    let match: RegExpExecArray | null
    while ((match = regex.exec(searchable))) {
      const before = searchable.slice(Math.max(0, match.index - 8), match.index)
      if (!NEGATED_ENGINE.test(before)) mentions.push({ engine, index: match.index })
      if (!match[0].length) regex.lastIndex += 1
    }
  }
  return mentions.sort((a, b) => a.index - b.index)
}

/**
 * 解析用户本轮消息里的显式引擎指令。
 *
 * 规则：
 * - 用户明确指定引擎（AIGC/动画/代码动画/动效工程等）优先于会话当前模式；
 * - 点名镜号时只覆盖该镜，其他镜沿用当前模式或历史分镜自己的引擎；
 * - 同一分句出现多个引擎词时取最后一个非否定项（“S06 不用动画，用 AIGC” → AIGC）。
 */
export function engineIntentForMessage(content: string): EngineTurnIntent {
  const text = String(content || '').trim()
  if (!text) return { ...EMPTY_INTENT, shotEngines: {} }
  const clauses = text
    .split(/[\n。；;！!？?，,]/)
    .map((item) => item.trim())
    .filter(Boolean)
  const directives: EngineDirective[] = []
  const shotEngines: Record<string, ConcreteCreativeEngine> = {}
  let globalEngine: ConcreteCreativeEngine | undefined

  let lastScopedShotIds: string[] = []
  for (const clause of clauses) {
    const clauseShotIds = shotIdsInClause(clause)
    if (clauseShotIds.length) lastScopedShotIds = clauseShotIds
    const mentions = engineMentions(clause)
    if (!mentions.length) continue
    const engine = mentions[mentions.length - 1].engine
    // 「S06 不要用动画，改用 AIGC 生成」这类跨逗号的改口句：后一句没有重复镜号，
    // 但在明确改口时仍归到前面点名的镜号，而不是误判成整轮全局指令。
    const shotIds = clauseShotIds.length
      ? clauseShotIds
      : lastScopedShotIds.length && /^(?:改|换|直接|现在|就|请|而是|不过|统一|全部|仍然|还是)/.test(clause)
        ? lastScopedShotIds
        : []
    if (shotIds.length) {
      directives.push({ engine, shotIds, global: false })
      for (const id of shotIds) shotEngines[id] = engine
    } else {
      directives.push({ engine, shotIds: [], global: true })
      globalEngine = engine
    }
  }

  if (!directives.length) return { ...EMPTY_INTENT, shotEngines: {} }
  const shotEngineValues = Object.values(shotEngines)
  const scopedEngines = new Set(shotEngineValues)
  let preferredEngine: ConcreteCreativeEngine | undefined
  if (!shotEngineValues.length) {
    preferredEngine = globalEngine
  } else if (scopedEngines.size === 1 && (!globalEngine || globalEngine === shotEngineValues[0])) {
    preferredEngine = shotEngineValues[0]
  } else if (globalEngine && !shotEngineValues.some((engine) => engine !== globalEngine)) {
    preferredEngine = globalEngine
  }
  return {
    explicit: true,
    directives,
    shotEngines,
    globalEngine,
    preferredEngine,
  }
}

/** 某镜在本轮应采用哪个引擎：显式点名 > 整轮显式指令 > 当前模式/历史值。 */
export function engineForShot(
  intent: EngineTurnIntent,
  shotId: string,
  fallback: ConcreteCreativeEngine,
): ConcreteCreativeEngine {
  return intent.shotEngines[shotId] || intent.globalEngine || fallback
}

export function engineLabel(engine: CreativeEngineMode): string {
  if (engine === 'animation') return '动画工程'
  if (engine === 'general') return '通用模式'
  return 'AIGC'
}

/** 注入系统提示词/本机 Agent 的本轮显式引擎约束。 */
export function describeEngineTurnDirective(
  content: string,
  currentEngine: CreativeEngineMode,
): string {
  const intent = engineIntentForMessage(content)
  if (!intent.explicit) return ''
  const lines = [
    '## 本轮明确引擎指令（优先级最高）',
    '- 用户本轮已经明确指定引擎，优先级高于会话当前模式、历史分镜和模型偏好；不要把它拉回默认模式队列。',
  ]
  if (intent.globalEngine) {
    lines.push(`- 整轮默认引擎：${engineLabel(intent.globalEngine)}。`)
  }
  const entries = Object.entries(intent.shotEngines)
  if (entries.length) {
    lines.push(`- 指定镜头：${entries.map(([id, engine]) => `${id}=${engineLabel(engine)}`).join('、')}。未点名镜头保持原模式/原分镜引擎。`)
  }
  const targetsAigc = intent.globalEngine === 'aigc' || entries.some(([, engine]) => engine === 'aigc')
  const targetsAnimation = intent.globalEngine === 'animation' || entries.some(([, engine]) => engine === 'animation')
  if (targetsAigc) {
    lines.push('- 指定为 AIGC 的镜头：必须走 AIGC 生成链路（generate_video，或 prepare_storyboard 由宿主按该镜引擎准备参考图并进入视频队列）；不要调用 create_motion_project / write_motion_project / render_motion_project / run_animation_pipeline 替代这一镜，也不要用动画工程交付。')
  }
  if (targetsAnimation) {
    lines.push('- 指定为动画的镜头：必须走动画分镜与动效工程链路（prepare_storyboard / create_motion_project / write_motion_project ...）；不要用 generate_image / generate_video 偷换成 AIGC 成片。')
  }
  if (entries.length && intent.globalEngine) {
    lines.push('- 单镜覆盖只影响对应镜号；其余镜头继续使用原模式默认链路。')
  } else if (intent.globalEngine && intent.globalEngine !== currentEngine) {
    lines.push(`- 当前模式是${engineLabel(currentEngine)}，但本轮用户已明确改用${engineLabel(intent.globalEngine)}；宿主会按用户本轮指令准备与执行，不要要求用户先切模式。`)
  }
  return lines.join('\n')
}

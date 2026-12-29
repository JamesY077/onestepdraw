import type { AgentStreamResult } from '@/api/agent'
import type { AgentChatMessage, AgentToolDefinition } from '@/types/agent'
import { extractAgentToolCalls, type AgentToolCall } from './tools'

const MAX_TOOL_RESULT_CHARS = 120_000
/**
 * 默认上下文预算（字符）。只在拿不到模型元数据时兜底：
 * 现在的对话模型普遍是 128K–1M token，旧的 6.4 万字符（约 3 万 token）
 * 会让长任务频繁丢掉早期镜头与工具结果。调用方用 contextBudgetCharsFor 按真实上下文传入。
 */
const CONTEXT_CHAR_BUDGET = 200_000
/**
 * 单次请求最多塞多少字符。直接放到 100 万：1M 上下文的模型不人为设上限，
 * 真超了由 compactAgentMessages 文本压缩与上下文超限的减半重试兜底。
 */
const MAX_CONTEXT_CHAR_BUDGET = 1_000_000
/** 请求体太小同样有问题：太低会把几百字的工具结果也切碎。 */
const MIN_CONTEXT_CHAR_BUDGET = 40_000
/** 最近两轮里工具结果仍保留多少字符；再早的只留索引级摘要。 */
const RECENT_TOOL_RESULT_CHARS = 60_000
/** 历史工具结果保留的字符数；长源码留在磁盘上，需要时可重新读取。 */
const OLD_TOOL_RESULT_CHARS = 3_000
/** 压缩到底仍然超限时，逐级把工具结果压到这么小。 */
const MIN_TOOL_RESULT_CHARS = 400
/** 工具参数被输出上限截断时自动重试的次数。 */
const MAX_TRUNCATION_RETRIES = 2
/** 流被网关切断、网络抖动时的自动重试次数。 */
const MAX_STREAM_RETRIES = 3
/** 纯文本达到输出上限时自动续写的次数。 */
const MAX_TEXT_CONTINUATIONS = 2
/**
 * 输出额度阶梯。推理模型的思考也占同一份额度：一次 8K 很可能全花在思考上，
 * 正文和工具参数都还没开始写就被截断。DeepSeek-V4.1-Flash 这类模型标称 1M
 * 上下文，单次输出实测可接受到 256K，所以从 32K 起，截断再逐级放大。
 * max_tokens 只是上限，没写完就停不会多收费。
 */
const OUTPUT_BUDGET_LADDER = [32_768, 65_536, 131_072, 262_144]
/** 模型把「是否继续」抛回给用户时，最多自动续跑几次。 */
const MAX_TASK_NUDGES = 2

/**
 * 按模型真实上下文（token）算每次请求可用的字符预算。
 * 中文最坏约 1 字/token，所以直接按 token 数给到 100 万字符，不预设缩水比例；
 * 真撑爆时由上下文超限的减半重试 + compactAgentMessages 文本压缩兜底。
 * 拿不到元数据时仍用 20 万字符。
 */
export function contextBudgetCharsFor(contextTokens?: number): number {
  const tokens = Number(contextTokens) || 0
  if (!tokens) return CONTEXT_CHAR_BUDGET
  return Math.min(MAX_CONTEXT_CHAR_BUDGET, Math.max(MIN_CONTEXT_CHAR_BUDGET, Math.floor(tokens)))
}

/** 检测「停在半途还问用户要不要继续」的收尾句。 */
export function stopsWithContinueQuestion(text: string): boolean {
  const tail = text.trim().slice(-400)
  if (!tail) return false
  if (/onestep-ask/.test(tail)) return false
  // 真的收尾时（全部镜头已完成 / 都做完了）允许出现「要改就说一声」，不续跑。
  if (/(已经|已)?(全部|所有|全部镜头|全片|整片|每一步).{0,10}(完成|做完|就绪|收尾|搞定)/.test(tail)) return false
  return /(需要|要|让|等)(我|你)?\s*(继续|接着|往下)/.test(tail)
    || /(要不要|是否)\s*(我)?\s*(继续|接着)/.test(tail)
    || /(说|告诉|通知)\s*(我)?\s*(一|1)?\s*(声|下)/.test(tail)
    || /(你|您)\s*(确认|点头|回复).{0,12}(我|后)?.{0,8}(继续|开始|做)/.test(tail)
}

const TASK_NUDGE_HINT = [
  '[内部提示] 你刚才把「是否继续」抛回给用户，但这一轮还没有完成。',
  '不要等待用户确认：从第一个未完成步骤直接继续，直到任务完成或遇到真实阻塞。',
  '不要重复已完成步骤，也不要再问「要不要继续」。',
].join('')

const TRUNCATION_HINT = [
  '[内部提示] 上一次回复在工具参数完成前达到输出上限被截断，那个不完整的调用没有执行。',
  '请缩短单次输出：把任务拆成更小的工具调用，或先写最小可用版本再逐步补全；',
  '如果只是重做某一镜，只提交那一镜的脚本与 SVG，不要重发其他镜头已经完成的代码；',
  '不要重复已经成功完成的步骤，也不要输出半截 JSON。',
].join('')

/** 纯文本达到输出上限时，带这条提示从断点接着写，避免回答停在半句。 */
const CONTINUE_HINT = [
  '[内部提示] 上一条回复达到输出上限被截断。',
  '请从断点继续写，不要重复已经输出的内容，也不要在开头重新介绍；',
  '如果剩余部分仍然很长，优先保留结论和关键步骤。',
].join('')

/**
 * 一次 Step 塞进太多工具时，模型往往一口气跑完、中间不汇报。
 * 在最后一条工具结果后面加一句进度提醒，要求它先说明阶段成果再继续。
 */
const PROGRESS_HINT = [
  '[进度提醒] 本步一次性执行了多个工具。',
  '如果后面还有阶段，先用一句话说明已完成哪部分、接下来做哪部分，并调用 update_plan 同步状态；',
  '不要把剩余步骤全部塞进同一步静默跑完。',
].join('')

/** 单步工具数量达到这个值时，追加进度提醒。 */
const PROGRESS_HINT_MIN_CALLS = 4

export class AgentHarnessError extends Error {
  code: 'incomplete_tool_call' | 'output_budget'

  constructor(message: string, code: AgentHarnessError['code']) {
    super(message)
    this.name = 'AgentHarnessError'
    this.code = code
  }
}

export interface AgentHarnessStreamOptions {
  messages: AgentChatMessage[]
  tools: AgentToolDefinition[]
  step: number
  signal: AbortSignal
  /** 本次请求可用的输出额度；由 Harness 按阶梯提升，调用方透传给模型。 */
  maxTokens?: number
  onDelta: (text: string) => void
  onReasoning: (text: string) => void
}

export interface AgentHarnessToolEvent {
  call: AgentToolCall
  step: number
  result?: unknown
  error?: string
}

export interface AgentHarnessOptions {
  messages: AgentChatMessage[]
  tools?: AgentToolDefinition[]
  signal: AbortSignal
  /** 仅在内置 Agent 非固定片段路由开启旧文本工具回退。 */
  legacyToolCalls?: boolean
  /**
   * 本次任务可用的上下文字符预算。聊天模型动辄 128K–1M token，
   * 不按真实上下文给预算会让长任务反复丢掉早期镜头与工具结果。
   */
  contextChars?: number
  stream: (options: AgentHarnessStreamOptions) => Promise<AgentStreamResult>
  executeTool: (call: AgentToolCall, step: number, signal: AbortSignal) => Promise<unknown>
  onDelta: (text: string) => void
  onReasoning: (text: string) => void
  onStepStart?: (step: number) => void
  /** 流中断/截断需要重来一步时，让宿主回滚已经流到界面的半截内容。 */
  onStepRetry?: (info: { reason: 'interrupted' | 'truncated' | 'network' | 'context'; attempt: number }) => void
  onToolStart?: (call: AgentToolCall, step: number) => void
  onToolEnd?: (event: AgentHarnessToolEvent) => void
  /** 模型停在半个任务上（例如问「要不要继续」）时，返回 true 直接续跑。 */
  shouldNudge?: (text: string) => boolean
  nudgeText?: string
  onNudge?: (info: { attempt: number }) => void
}

export interface AgentHarnessResult {
  messages: AgentChatMessage[]
  steps: number
}

function abortError(): Error {
  const error = new Error('已停止生成。')
  error.name = 'AbortError'
  return error
}

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw abortError()
}

/**
 * 工具可能带回参考视频关键帧等图片（例如 inspect_reference_video）。
 * 图片不塞进 tool 文本结果，而是由 Harness 作为紧随其后的一条用户消息附图，
 * 兼容 OpenAI 兼容接口对 tool message 只接受纯文本的限制。
 */
function extractToolImages(value: unknown): { value: unknown; images: string[] } {
  if (!value || typeof value !== 'object') return { value, images: [] }
  const raw = value as Record<string, any>
  const images = Array.isArray(raw.images)
    ? raw.images.filter((item: unknown): item is string => typeof item === 'string' && /^data:image\/[a-z0-9.+-]+;base64,/i.test(item)).slice(0, 12)
    : []
  if (!images.length && !('images' in raw)) return { value, images }
  const { images: _dropped, ...rest } = raw
  if (Array.isArray(rest.frames)) {
    rest.frames = rest.frames.map((frame: any) => {
      if (!frame || typeof frame !== 'object' || !('dataUrl' in frame)) return frame
      const { dataUrl: _frameDataUrl, ...clean } = frame
      return clean
    })
  }
  return { value: rest, images }
}

function serializedToolResult(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? { ok: true })
  if (!text) return '{"ok":true}'
  if (text.length <= MAX_TOOL_RESULT_CHARS) return text
  // 直接把 JSON 切一半会让模型收到无法解析的残片，只能看到“源码被截断”。
  // 这里改成合法 JSON：保留预览，并明确告诉模型怎么拿全量。
  const preview = text.slice(0, MAX_TOOL_RESULT_CHARS - 600)
  return JSON.stringify({
    ok: (value as { ok?: boolean } | null)?.ok ?? true,
    truncated: true,
    chars: text.length,
    preview,
    note: '工具结果过长，这里只有预览，不是完整内容。请用 read_motion_project 的 offset/limit/query 分页读取，或改用 write_motion_project 的 patch 做局部修改。',
  })
}

function transcriptChars(messages: AgentChatMessage[]): number {
  return messages.reduce((total, message) => {
    const size = typeof message.content === 'string'
      ? message.content.length
      : Array.isArray(message.content)
        ? message.content.length * 200
        : 0
    return total + size + 240
  }, 0)
}

/** 保留头部与尾部，中间省略：模型还能看到结果的结构，又不会占满预算。 */
function clipToolResult(content: string, limit: number): string {
  if (content.length <= limit) return content
  // 工具结果本身是 JSON（read_project / read_motion_project 等）时，直接切片会把引号切开，
  // 模型收到的就是非法 JSON，表现成“源码读坏了”。这里改造成仍可解析的压缩信封。
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    parsed = undefined
  }
  if (parsed && typeof parsed === 'object') {
    const note = '较早的工具结果已压缩；需要原文请用 offset/limit/query 重新读取目标附近。'
    const originalChars = Number((parsed as { chars?: number }).chars) || content.length
    let previewChars = Math.max(160, limit - 420)
    while (previewChars >= 160) {
      const envelope = JSON.stringify({
        ok: (parsed as { ok?: boolean }).ok ?? true,
        truncated: true,
        chars: originalChars,
        preview: content.slice(0, previewChars),
        note,
      })
      if (envelope.length <= limit) return envelope
      previewChars = Math.floor(previewChars * 0.8)
    }
    return JSON.stringify({ ok: true, truncated: true, chars: originalChars, preview: '', note })
  }
  const head = Math.max(200, Math.floor(limit * 0.68))
  const tail = Math.max(120, limit - head - 90)
  return `${content.slice(0, head)}\n…[中间 ${content.length - head - tail} 字符已压缩，需要原文请重新读取]\n${
    tail > 0 ? content.slice(-tail) : ''
  }`
}

function truncateToolResults(
  messages: AgentChatMessage[],
  recentLimit: number,
  oldLimit: number,
  recentRounds = 2,
): AgentChatMessage[] {
  const userStarts = messages
    .map((message, index) => (message.role === 'user' ? index : -1))
    .filter((index) => index >= 0)
  const cutoff = userStarts.length > recentRounds
    ? userStarts[userStarts.length - recentRounds]
    : 0
  return messages.map((message, index) => {
    if (message.role !== 'tool' || typeof message.content !== 'string') return message
    const limit = index >= cutoff ? recentLimit : oldLimit
    if (message.content.length <= limit) return message
    return { ...message, content: clipToolResult(message.content, limit) }
  })
}

/**
 * 长任务反复读取源码会把请求体撑爆，网关直接 400 / 超时，看起来就像“任务中断”。
 * 每步发送前压缩一次，并且保证压缩后一定落在预算内：
 * 1. 只逐字保留最近两轮，更早的工具结果压成摘要；
 * 2. 还在超限就继续压缩最近两轮的工具结果（保留头尾）；
 * 3. 仍然超限就在整轮边界丢弃最早的部分。
 */
export function compactAgentMessages(
  input: AgentChatMessage[],
  budget = CONTEXT_CHAR_BUDGET,
): AgentChatMessage[] {
  const system = input[0]?.role === 'system' ? [input[0]] : []
  let rest = input.slice(system.length)
  if (!rest.length) return system
  rest = truncateToolResults(rest, RECENT_TOOL_RESULT_CHARS, OLD_TOOL_RESULT_CHARS)

  // 老轮次整轮丢弃：只在 user 边界切，assistant tool_calls 与 tool 结果不会被拆散。
  while (transcriptChars([...system, ...rest]) > budget) {
    const nextUser = rest.findIndex((message, index) => index > 0 && message.role === 'user')
    if (nextUser <= 0) break
    // 至少给最新一轮留出位置。
    if (rest.length - nextUser < 2) break
    rest = rest.slice(nextUser)
  }

  // 单个 user 回合本身太大（读了很多源码）：逐级压缩工具结果，直到进预算。
  let limit = Math.floor(RECENT_TOOL_RESULT_CHARS / 2)
  while (transcriptChars([...system, ...rest]) > budget && limit >= MIN_TOOL_RESULT_CHARS) {
    rest = truncateToolResults(rest, limit, Math.min(limit, OLD_TOOL_RESULT_CHARS), 99)
    limit = Math.floor(limit / 2)
  }

  // 还超限就从头丢弃消息，但保留第一条 user（本轮任务）与它的工具配对。
  while (transcriptChars([...system, ...rest]) > budget && rest.length > 1) {
    if (rest[0]?.role === 'assistant') {
      let end = 1
      while (end < rest.length && rest[end].role === 'tool') end += 1
      rest = rest.slice(end)
      continue
    }
    const assistantIndex = rest.findIndex((message, index) => index > 0 && message.role === 'assistant')
    if (assistantIndex <= 0) {
      rest = rest.slice(1)
      continue
    }
    // 连同紧随其后的 tool 结果一起丢弃，避免留下孤立的 tool 消息。
    let end = assistantIndex + 1
    while (end < rest.length && rest[end].role === 'tool') end += 1
    rest = [...rest.slice(0, assistantIndex), ...rest.slice(end)]
  }

  return [...system, ...rest]
}

function asModelToolCalls(calls: AgentToolCall[]) {
  return calls.map((call, index) => ({
    id: call.id || `legacy_call_${index + 1}`,
    type: 'function' as const,
    function: {
      name: call.name,
      arguments: call.rawArguments ?? JSON.stringify(call.args),
    },
  }))
}

function isRetryableStreamError(error: unknown): boolean {
  const kind = (error as { kind?: string } | null)?.kind
  return kind === 'network' || kind === 'server'
}

/** 网关直接报上下文超限时，压得更狠再试一次，而不是把整轮任务判死。 */
function isContextOverflowError(error: unknown): boolean {
  const message = String((error as { message?: string } | null)?.message || '')
  return /context.{0,24}(length|window|size|limit|token)|maximum context|too many tokens|prompt.{0,16}too long|上下文.{0,10}(过长|太长|超限)/i.test(message)
}

/**
 * 取一次模型输出。连接被切断、网关没有给出结束标记时自动重来一步；
 * 重试前通过 onStepRetry 让宿主回滚已经流出去的半截内容，避免界面重复。
 */
async function streamStep(
  options: AgentHarnessOptions,
  messages: AgentChatMessage[],
  tools: AgentToolDefinition[],
  step: number,
  initialBudget = CONTEXT_CHAR_BUDGET,
  maxTokens?: number,
): Promise<AgentStreamResult> {
  let budget = initialBudget
  for (let attempt = 0; ; attempt += 1) {
    try {
      const result = await options.stream({
        messages: compactAgentMessages(messages, budget),
        tools,
        step,
        signal: options.signal,
        ...(maxTokens ? { maxTokens } : {}),
        onDelta: options.onDelta,
        onReasoning: options.onReasoning,
      })
      throwIfAborted(options.signal)

      // 有些网关正常结束时不发 [DONE] 也没有 finish_reason；第二次仍如此就接受现状，
      // 避免把兼容性问题误判成永远失败。
      if (result.incomplete && attempt < MAX_STREAM_RETRIES) {
        options.onStepRetry?.({ reason: 'interrupted', attempt: attempt + 1 })
        continue
      }
      // 重试用尽仍没有结束标记：工具参数可能是半截 JSON，绝不执行，只保留已生成的文字。
      if (result.incomplete && result.toolCalls.length) {
        return { ...result, toolCalls: [], content: result.content }
      }
      return result
    } catch (error: any) {
      if (error?.name === 'AbortError' || options.signal.aborted) throw error
      if (isContextOverflowError(error) && attempt < MAX_STREAM_RETRIES) {
        budget = Math.max(8_000, Math.floor(budget / 2))
        options.onStepRetry?.({ reason: 'context', attempt: attempt + 1 })
        continue
      }
      if (isRetryableStreamError(error) && attempt < MAX_STREAM_RETRIES) {
        options.onStepRetry?.({ reason: 'network', attempt: attempt + 1 })
        continue
      }
      throw error
    }
  }
}

/**
 * 精简的 DSH Turn/Step：模型请求 → 完整工具批次 → 有序 tool result 回注 → 下一 Step。
 * 这里不依赖 Vue/Pinia；持久化、UI 投影和具体工具副作用由调用方注入。
 */
export async function runAgentHarness(options: AgentHarnessOptions): Promise<AgentHarnessResult> {
  const messages = [...options.messages]
  const tools = options.tools || []
  const completedToolIds = new Set<string>()
  let taskNudges = 0
  // 按模型真实上下文给预算：1M token 的模型不再被压到 6 万字，长任务不用反复丢镜头。
  const contextChars = options.contextChars && options.contextChars > 0
    ? Math.min(MAX_CONTEXT_CHAR_BUDGET, Math.max(MIN_CONTEXT_CHAR_BUDGET, Math.round(options.contextChars)))
    : CONTEXT_CHAR_BUDGET
  /** 当前输出额度在阶梯里的位置；整轮共享，避免每次重试都从最低额度重新爬。 */
  let outputBudget = 0
  const budgetLimit = OUTPUT_BUDGET_LADDER.length - 1
  const currentMaxTokens = () => OUTPUT_BUDGET_LADDER[outputBudget]
  const raiseBudget = () => {
    if (outputBudget >= budgetLimit) return false
    outputBudget += 1
    return true
  }

  // 持续执行到模型给出最终答复或用户主动停止，不按固定步数截断已确认任务。
  for (let step = 1; ; step += 1) {
    throwIfAborted(options.signal)
    options.onStepStart?.(step)

    let result = await streamStep(options, messages, tools, step, contextChars, currentMaxTokens())
    throwIfAborted(options.signal)

    // 推理模型的思考也占输出额度：正文和工具调用都为空、只因 length 结束，
    // 说明额度全花在思考上了。先放大额度重来，而不是直接报「模型没有返回内容」。
    let budgetRetries = 0
    while (
      !result.content &&
      !result.toolCalls.length &&
      ['length', 'max_tokens'].includes(result.finishReason || '') &&
      budgetRetries < budgetLimit &&
      raiseBudget()
    ) {
      budgetRetries += 1
      options.onStepRetry?.({ reason: 'truncated', attempt: budgetRetries })
      result = await streamStep(options, messages, tools, step, contextChars, currentMaxTokens())
      throwIfAborted(options.signal)
    }
    if (
      !result.content &&
      !result.toolCalls.length &&
      ['length', 'max_tokens'].includes(result.finishReason || '')
    ) {
      throw new AgentHarnessError(
        `模型用满 ${Math.round(currentMaxTokens() / 1024)}K 输出额度，还没写出正文或工具调用就被截断（推理模型常见原因是思考占满了额度）。请把这一镜拆小，或换一个支持更长输出的模型后重试。`,
        'output_budget',
      )
    }

    // 纯文本被输出上限截断：从断点续写，不把半句话当成最终答复。
    let content = result.content
    let continuations = 0
    while (
      !result.toolCalls.length &&
      ['length', 'max_tokens'].includes(result.finishReason || '') &&
      continuations < MAX_TEXT_CONTINUATIONS
    ) {
      continuations += 1
      raiseBudget()
      result = await streamStep(options, [
        ...messages,
        { role: 'assistant', content },
        { role: 'user', content: CONTINUE_HINT },
      ], tools, step, contextChars, currentMaxTokens())
      throwIfAborted(options.signal)
      content += result.content
    }

    // 工具参数可能只有一半：绝不执行半成品，放大额度并带提示重来一步。
    let truncationRetries = 0
    while (
      result.toolCalls.length &&
      ['length', 'max_tokens'].includes(result.finishReason || '') &&
      truncationRetries < MAX_TRUNCATION_RETRIES
    ) {
      truncationRetries += 1
      raiseBudget()
      options.onStepRetry?.({ reason: 'truncated', attempt: truncationRetries })
      result = await streamStep(
        options,
        [...messages, { role: 'user', content: TRUNCATION_HINT }],
        tools,
        step,
        contextChars,
        currentMaxTokens(),
      )
      throwIfAborted(options.signal)
      content = result.content
    }

    // 与 DSH assembler 一致：max-tokens 下参数可能只有一半，绝不执行。
    if (result.toolCalls.length && ['length', 'max_tokens'].includes(result.finishReason || '')) {
      throw new AgentHarnessError(
        `模型连续 3 次在工具参数完成前达到输出上限（已提升到 ${Math.round(currentMaxTokens() / 1024)}K），这次调用没有执行。请把任务拆小，或换一个支持更长输出的模型后重试。`,
        'incomplete_tool_call',
      )
    }

    const native = result.toolCalls.length > 0
    const rawCalls = native
      ? result.toolCalls
      : options.legacyToolCalls !== false
        ? extractAgentToolCalls(content)
        : []
    const calls = rawCalls.map((call, index) => ({
      ...call,
      id: call.id || `call_${step}_${index + 1}`,
    }))

    messages.push({
      role: 'assistant',
      content: content || null,
      ...(calls.length ? { tool_calls: asModelToolCalls(calls) } : {}),
    })

    if (!calls.length) {
      if (taskNudges < MAX_TASK_NUDGES && options.shouldNudge?.(content || '') && !options.signal.aborted) {
        taskNudges += 1
        options.onNudge?.({ attempt: taskNudges })
        messages.push({ role: 'user', content: options.nudgeText || TASK_NUDGE_HINT })
        continue
      }
      return { messages, steps: step }
    }
    // 不限制单步工具数量与生成次数：模型可以按任务需要连续调用，
    // 只保留用户主动停止、参数截断和重复调用 ID 的保护。
    // 默认顺序执行：创作工具包含付费任务与项目写入，不能声明为并发安全。
    for (let index = 0; index < calls.length; index += 1) {
      throwIfAborted(options.signal)
      const call = calls[index]
      const id = call.id!
      options.onToolStart?.(call, step)
      let content: string
      try {
        if (call.argumentError) throw new Error(call.argumentError)
        if (completedToolIds.has(id)) throw new Error('检测到重复的工具调用 ID，已阻止重复执行。')
        const value = await options.executeTool(call, step, options.signal)
        completedToolIds.add(id)
        const extracted = extractToolImages(value)
        content = serializedToolResult(extracted.value)
        options.onToolEnd?.({ call, step, result: value })
        // 普通业务错误也回注，让下一 Step 能修正参数或向用户解释。
        messages.push({ role: 'tool', tool_call_id: id, name: call.name, content })
        if (extracted.images.length) {
          messages.push({
            role: 'user',
            content: [
              {
                type: 'text',
                text: `[参考视频关键帧] 上面 ${call.name} 已下载并抽取出 ${extracted.images.length} 张关键帧，按时间顺序附在下面；请先真正查看这些画面，再逐镜分析镜头顺序、运动、转场、字幕与配色。`,
              },
              ...extracted.images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
            ],
          })
        }
        continue
      } catch (error: any) {
        if (error?.name === 'AbortError' || options.signal.aborted) {
          options.onToolEnd?.({ call, step, error: '已停止' })
          throw abortError()
        }
        const message = error?.message || '工具执行失败。'
        content = serializedToolResult({ ok: false, error: message })
        options.onToolEnd?.({ call, step, error: message })
      }
      // 普通业务错误也回注，让下一 Step 能修正参数或向用户解释。
      messages.push({ role: 'tool', tool_call_id: id, name: call.name, content })
    }

    // 大批次执行后提醒模型汇报阶段进度，而不是默默做完全部任务。
    if (calls.length >= PROGRESS_HINT_MIN_CALLS) {
      const last = messages[messages.length - 1]
      if (last?.role === 'tool') last.content = `${last.content || ''}\n\n${PROGRESS_HINT}`
    }
  }
}

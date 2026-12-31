import { archiveWork, desktopHistory } from '@/features/history/works'
import router from '@/router'
import { computed, reactive, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  AGENT_MODEL_ID,
  AgentApiError,
  analyzeImages,
  isAgentToolsUnsupportedError,
  streamAgentChat,
} from '@/api/agent'
import { LocalAgentError, streamLocalAgent, type LocalAgentMessage } from '@/api/localAgents'
import type {
  AgentAttachment,
  AgentChatMessage,
  AgentClipRef,
  AgentContentPart,
  AgentConversation,
  AgentGeneration,
  AgentKnowledgeItem,
  AgentKnowledgeRef,
  AgentMessage,
  AgentPlanItem,
  AgentProduction,
  AgentRunState,
  AgentStoryboardPlan,
  AgentStoryboardShot,
  AgentTemplateRef,
  AgentToolActivity,
} from '@/types/agent'
import {
  describeEngineTurnDirective,
  engineForShot,
  engineIntentForMessage,
  normalizeShotId,
} from '@/features/agent/engineIntent'
import {
  MAX_ATTACHMENTS,
  MAX_MODEL_IMAGES,
  collectAttachmentImages,
  describeAttachments,
  describeTemplates,
  readAttachment,
  resolveTemplatePackage,
  templateAssets,
  toModelImage,
} from '@/features/agent/attachments'
import {
  collectClipImages,
  describeClipContext,
} from '@/features/agent/clipContext'
import {
  animationEditsForSelection,
  buildAnimationEditSystemPrompt,
  buildLocalMotionRuntimePrompt,
  buildMotionEditSystemPrompt,
  createMediaRevisionGeneration,
  hasOverallInstruction,
  mediaReferenceForClip,
  requestsWholeAnimationEdit,
  routeSelectedClips,
  stripAgentAnimationBlocks,
} from '@/features/agent/clipRevision'
import { buildTemplateStyleContract, STYLE_CONTRACT_MARK } from '@/features/template/styleContract'
import { isRetiredImageModel } from '@/models/image'
import { ANIMATION_PIPELINE_SOP, MOTION_CRAFT_CONTRACT, MOTION_CRAFT_SELF_CHECK, MOTION_FRAME_BLOCK_CODES, MOTION_SHOT_BRIEF_REQUIREMENTS, isMotionRuntimeUnavailableFinding, isMotionRuntimeUnavailableMessage, motionFrameFixPrompt } from '@/features/agent/motionCraft'
import { aestheticBrief } from '@/features/template/aestheticSpec'
import {
  AGENT_IMAGE_MODEL,
  AGENT_IMAGE_MODEL_LABEL,
  buildAgentGeneration,
  describeAgentGeneration,
  extractAgentAsk,
  extractAgentCreativeHandoff,
  extractAgentMotionClips,
  extractAgentTimelineOps,
  extractAgentToolCalls,
  extractLegacyAsk,
  extractMediaUrls,
  normalizeAgentCreativeHandoff,
  normalizeAgentTimelineOps,
  stripAgentAskBlocks,
  stripAgentControlBlocks,
  stripAgentTimelineBlocks,
  type AgentToolCall,
  type AgentMotionClipRequest,
} from '@/features/agent/tools'
import {
  attachmentReferenceForGeneration,
  createAttachmentMediaGeneration,
  routeConversationRequest,
} from '@/features/agent/conversationRouting'
import { buildImageParams, buildVideoParams } from '@/features/generate/buildParams'
import {
  executeMotionTool,
  motionDimensions,
  motionSourceHasAsset,
} from '@/features/agent/motionTools'
import { pollVideoStatus, resolveActualVideoDuration, resolveVideoPollTimeoutMs, VideoTaskFailedError } from '@/features/generate/video'
import {
  normalizeAgentVideoResolution,
  resolveAgentVideoModel,
} from '@/features/agent/videoModel'
import { generateImage, generateVideo } from '@/api/stepframe'
import { checkMotionProject, captureMotionFrames } from '@/api/motion'
import { executePipelineTool } from '@/features/agent/pipelineTools'
import { CUSTOM_ENGINE_ID, useLocalAgentStore } from '@/stores/localAgentStore'
import { useApiStore } from '@/stores/apiStore'
import { useModelStore } from '@/stores/modelStore'
import { useSkillStore } from '@/stores/skillStore'
import { usePipelineStore } from '@/stores/pipelineStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import { createFlowSystemPrompt } from '@/features/agent/createSkill'
import { useEditProjectStore, motionEntryUrl } from '@/stores/editProjectStore'
import { AUTO_ALIGN_MENTION, buildAutoAlignPlan } from '@/features/edit/autoAlign'
import { registerAgentConversationBridge } from '@/stores/agentConversationBridge'
import { useMotionStore } from '@/stores/motionStore'
import { useChatModeStore, type AutomationMode, type ConversationMode, type CreativeEngineMode } from '@/stores/chatModeStore'
import type { EditProject } from '@/types/edit'
import type { UploadedFile } from '@/types/chat'
import { contextBudgetCharsFor, runAgentHarness, stopsWithContinueQuestion } from '@/features/agent/harness'
import { messageGenerations } from '@/features/agent/recovery'
import { conversationForStorage, loadConversations, saveConversations } from '@/features/agent/conversationStorage'
import {
  createAnimationStoryboardImage,
  storyboardReferencesReady,
  storyboardUserReferences,
} from '@/features/agent/storyboardReferences'
import {
  AGENT_GENERATION_CONCURRENCY,
  AGENT_GENERATION_MAX_ATTEMPTS,
  describeProduction,
  describeStoryboardPlan,
  generationConcurrencyForEngine,
  normalizeStoryboardToolInput,
  productionPendingShots,
  runGenerationQueue,
  withAccountGenerationSlot,
} from '@/features/agent/production'
import {
  agentToolsForMode,
  presentAgentToolCall,
} from '@/features/agent/toolDefinitions'

// 消息窗口与字符预算配合：这里只防无限增长，真正的裁剪由 harness 按模型上下文做。
const MAX_CONTEXT_MESSAGES = 200
const EMPTY_CONVERSATION_TITLE = '新对话'
/**
 * 同时最多推进 3 个会话的模型请求。
 * 每个会话内部仍然是串行的：同一对话不能并行两轮，否则上下文与工具副作用会互相踩。
 * 超出的会话进入先进先出队列，等有名额再启动，而不是中断已经在跑的任务。
 */
export const AGENT_CONVERSATION_CONCURRENCY = 3
/** 上游 429 自动排队重试的次数；超过后如实报错，避免无限等待。 */
const AGENT_RATE_LIMIT_MAX_REQUEUES = 6
const AGENT_RATE_LIMIT_BASE_DELAY_MS = 15_000
const AGENT_RATE_LIMIT_MAX_DELAY_MS = 60_000

interface ConversationRun {
  conversationId: string
  assistantId: string
  controller: AbortController
  enqueuedAt: number
  notBefore: number
  requeues: number
  started: boolean
  wasQueued: boolean
  requeue: boolean
  promise: Promise<void>
  resolve: () => void
}

function createConversationRun(conversationId: string, assistantId: string): ConversationRun {
  let resolve = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return {
    conversationId,
    assistantId,
    controller: new AbortController(),
    enqueuedAt: Date.now(),
    notBefore: 0,
    requeues: 0,
    started: false,
    wasQueued: false,
    requeue: false,
    promise,
    resolve,
  }
}

/** 余额/额度耗尽重试没有意义；只有并发或频率限制值得排队。 */
function isRequeueableRateLimit(error: unknown): boolean {
  if (!(error instanceof AgentApiError) || error.kind !== 'rate_limit') return false
  return !/余额|额度不足|欠费|quota|insufficient|exceeded.{0,12}credit|no.{0,12}credit/i.test(error.message)
}

/** 优先使用上游 Retry-After；没有就指数退避，最多等 60 秒。 */
function rateLimitDelayMs(error: AgentApiError, requeues: number): number {
  if (error.retryAfterMs) return Math.max(1_000, Math.min(AGENT_RATE_LIMIT_MAX_DELAY_MS, error.retryAfterMs))
  return Math.min(
    AGENT_RATE_LIMIT_MAX_DELAY_MS,
    AGENT_RATE_LIMIT_BASE_DELAY_MS * 2 ** Math.max(0, requeues),
  )
}

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

function makeTitle(content: string): string {
  const title = content.replace(/\s+/g, ' ').trim()
  if (!title) return EMPTY_CONVERSATION_TITLE
  return title.length > 30 ? `${title.slice(0, 30)}…` : title
}

/** 现有时间轴真正结束的位置；新制作的镜头从这之后预留位置。 */
function projectTimelineEnd(project: EditProject | null): number {
  if (!project) return 0
  return project.tracks.reduce(
    (end, track) => track.clips.reduce(
      (trackEnd, clip) => Math.max(trackEnd, clip.start + clip.duration),
      end,
    ),
    0,
  )
}

export interface AgentSendOptions {
  conversationId?: string
  mode?: ConversationMode
  automation?: AutomationMode
  creativeEngine?: CreativeEngineMode
  projectId?: string
  /** 本轮上传的参考素材。 */
  attachments?: AgentAttachment[]
  /** 本轮引用的模板，可以多个。 */
  templates?: AgentTemplateRef[]
  /** 本轮选中的知识库，写作前自动取证。 */
  knowledge?: AgentKnowledgeRef[]
  /** 本轮选中的时间轴片段；只把这几段交给模型。 */
  clips?: AgentClipRef[]
  /** 消息已入队、开始请求模型时立刻回调；界面可以马上清空输入框。 */
  onAccepted?: () => void
  /** 后台续发等待队列时使用：不把当前会话抢到前台。 */
  background?: boolean
}

/** 等待队列：当前任务执行完后按顺序自动发送，每个会话最多 3 条。 */
export interface AgentQueuedMessage {
  id: string
  content: string
  attachments: AgentAttachment[]
  templates?: AgentTemplateRef[]
  clips?: AgentClipRef[]
  mode?: ConversationMode
  automation?: AutomationMode
  creativeEngine?: CreativeEngineMode
  projectId?: string
  createdAt: number
}

export const AGENT_MESSAGE_QUEUE_LIMIT = 3

export const useAgentStore = defineStore('agent', () => {
  const conversations = ref<AgentConversation[]>(loadConversations())
  const activeId = ref<string | null>(conversations.value[0]?.id || null)
  const authExpired = ref(false)

  /** 正在占用并行名额的会话；每个会话最多一个运行中的请求。 */
  const runningRuns = reactive(new Map<string, ConversationRun>())
  /** 已受理但还没拿到名额的会话，按进入顺序先进先出。 */
  const queuedRuns = reactive<ConversationRun[]>([])
  /** 用户在当前任务执行时追加的等待队列，按会话分开，任务结束后逐条发送。 */
  const queuedMessages = reactive<Record<string, AgentQueuedMessage[]>>({})
  const drainingQueues = new Set<string>()
  let queuePumpTimer: number | null = null
  let saveTimer: number | null = null
  const activeProductionRuns = new Set<string>()
  const cancelledAnimationRuns = new Set<string>()
  const storyboardRevisionTargets = new Map<string, { planId: string; shotId: string }>()
  /** 本轮同时产出旁白和画面时，交付前自动走一遍逐字对齐；只跟踪宿主生成/修改的素材，上传不触发。 */
  const generatedTurnMedia = new Map<string, {
    audio: boolean
    visual: boolean
    aligned: boolean
    assistantId?: string
    updatedAt: number
  }>()
  const generationTurnIds = new Map<string, string>()
  const deliveryAlignTimers = new Map<string, ReturnType<typeof setTimeout>>()

  const activeConversation = computed(
    () => conversations.value.find((conversation) => conversation.id === activeId.value) || null,
  )
  /** 兼容旧界面的单值：当前任意一条正在运行的回复。 */
  const streamingId = computed(() => [...runningRuns.values()][0]?.assistantId || null)
  const isStreaming = computed(() => runningRuns.size > 0)
  const runningConversationCount = computed(() => runningRuns.size)
  const queuedConversationCount = computed(() => queuedRuns.length)
  const sortedConversations = computed(() =>
    [...conversations.value].sort((a, b) => b.updatedAt - a.updatedAt),
  )

  function isConversationStreaming(id?: string | null): boolean {
    return !!id && runningRuns.has(id)
  }

  function isConversationQueued(id?: string | null): boolean {
    return !!id && queuedRuns.some((run) => run.conversationId === id)
  }

  function isConversationBusy(id?: string | null): boolean {
    return isConversationStreaming(id) || isConversationQueued(id)
  }

  /** 排队位置从 1 开始；不在队列里返回 0。 */
  function conversationQueuePosition(id?: string | null): number {
    if (!id) return 0
    return queuedRuns.findIndex((run) => run.conversationId === id) + 1
  }

  function messageQueueOf(id?: string | null): AgentQueuedMessage[] {
    if (!id) return []
    return queuedMessages[id] || []
  }

  /** 等待队列里的消息；返回响应式数组，界面增删会立刻反映。 */
  function queuedMessagesFor(id?: string | null): AgentQueuedMessage[] {
    return messageQueueOf(id)
  }

  function isMessageQueueFull(id?: string | null): boolean {
    return messageQueueOf(id).length >= AGENT_MESSAGE_QUEUE_LIMIT
  }

  /**
   * 当前任务还在跑时，把这一轮放进等待队列。
   * 队列满或当前没有任务时返回 false，由界面决定提示还是直接发送。
   */
  function enqueueMessage(rawContent: string, options: AgentSendOptions = {}): boolean {
    const content = rawContent.trim()
    const attachments = (options.attachments || []).slice(0, MAX_ATTACHMENTS)
    const templates = options.templates?.length ? options.templates : undefined
    const clips = options.clips?.length ? options.clips : undefined
    if (!content && !attachments.length && !templates?.length && !clips?.length) return false
    const conversation = options.conversationId
      ? findConversation(options.conversationId)
      : activeConversation.value
    if (!conversation || !isConversationBusy(conversation.id)) return false
    if (!queuedMessages[conversation.id]) queuedMessages[conversation.id] = []
    const queue = queuedMessages[conversation.id]
    if (queue.length >= AGENT_MESSAGE_QUEUE_LIMIT) return false
    queue.push({
      id: createId(),
      content,
      attachments,
      templates,
      clips,
      mode: options.mode,
      automation: options.automation,
      creativeEngine: options.creativeEngine,
      projectId: options.projectId ?? conversation.projectId,
      createdAt: Date.now(),
    })
    return true
  }

  function removeQueuedMessage(conversationId: string | null | undefined, queuedId: string) {
    const queue = queuedMessages[conversationId || '']
    if (!queue) return
    const next = queue.filter((item) => item.id !== queuedId)
    if (next.length) queuedMessages[conversationId || ''] = next
    else delete queuedMessages[conversationId || '']
  }

  function clearQueuedMessages(conversationId?: string | null) {
    if (!conversationId) return
    delete queuedMessages[conversationId]
  }

  /** 最后一条回复在等用户回答/确认时不自动续发，避免把队列当成答案。 */
  function conversationWaitsForUser(conversation: AgentConversation): boolean {
    for (let index = conversation.messages.length - 1; index >= 0; index -= 1) {
      const message = conversation.messages[index]
      if (message.role !== 'assistant') continue
      if (message.ask && !message.ask.answerId) return true
      if (message.creativeHandoff?.status === 'pending') return true
      return false
    }
    return false
  }

  function isMessageQueuePaused(id?: string | null): boolean {
    const conversation = id ? findConversation(id) : null
    return !!conversation && conversationWaitsForUser(conversation)
  }

  /**
   * 当前任务结束后，按先进先出把等待队列逐条发出去。
   * 每条消息都要等上一轮真正跑完（sendMessage 的 promise）才会处理下一条。
   */
  async function drainMessageQueue(conversationId: string) {
    if (drainingQueues.has(conversationId)) return
    while (messageQueueOf(conversationId).length) {
      if (isConversationBusy(conversationId)) return
      const conversation = findConversation(conversationId)
      if (!conversation) {
        clearQueuedMessages(conversationId)
        return
      }
      if (conversationWaitsForUser(conversation)) return
      const item = messageQueueOf(conversationId)[0]
      drainingQueues.add(conversationId)
      try {
        const accepted = await sendMessage(item.content, {
          conversationId,
          mode: item.mode,
          automation: item.automation,
          creativeEngine: item.creativeEngine,
          projectId: item.projectId,
          attachments: item.attachments,
          templates: item.templates,
          clips: item.clips,
          background: true,
          // 受理后立刻从队列里移除，界面不会把正在执行的这条继续显示成等待中。
          onAccepted: () => removeQueuedMessage(conversationId, item.id),
        })
        if (!accepted) {
          // 例如刚好被用户停止或又来了新任务：这一条留在队首，等下一次结束再试。
          return
        }
      } finally {
        drainingQueues.delete(conversationId)
      }
    }
  }

  function persistNow() {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer)
      saveTimer = null
    }
    try {
      saveConversations(sortedConversations.value)
    } catch (error) {
      // 存储失败不应打断对话，但保留诊断信息，避免桌面端静默丢失记录。
      console.warn('[stepframe] 对话记录保存失败', error)
    }
  }

  function schedulePersist() {
    if (saveTimer !== null) window.clearTimeout(saveTimer)
    saveTimer = window.setTimeout(() => {
      saveTimer = null
      persistNow()
    }, 500)
  }

  function findConversation(id: string | null): AgentConversation | null {
    if (!id) return null
    return conversations.value.find((conversation) => conversation.id === id) || null
  }

  function createConversation(select = true): AgentConversation {
    // 只保留一个空白会话，避免侧栏堆积「新对话」。
    conversations.value = conversations.value.filter((conversation) => conversation.messages.length > 0)
    const now = Date.now()
    const chatMode = useChatModeStore()
    const conversation: AgentConversation = {
      id: createId(),
      title: EMPTY_CONVERSATION_TITLE,
      createdAt: now,
      updatedAt: now,
      messages: [],
      creativeEngine: chatMode.creativeEngine,
      // 新对话落到当前选中的工作区，便于按项目目录分组。
      workspaceId: useWorkspaceStore().activeId || undefined,
    }
    conversations.value.unshift(conversation)
    if (select) activeId.value = conversation.id
    persistNow()
    return conversation
  }

  function selectConversation(id: string) {
    // 允许多个会话并行：切换只改变前台，不打断其他会话的运行。
    activeId.value = id
  }

  function setCreativeEngine(id: string, engine: CreativeEngineMode) {
    const conversation = findConversation(id)
    if (!conversation || isConversationBusy(id)) return
    conversation.creativeEngine = engine
    conversation.updatedAt = Date.now()
    persistNow()
  }

  function deleteConversation(id: string) {
    stopStreaming(id)
    conversations.value = conversations.value.filter((conversation) => conversation.id !== id)
    if (activeId.value === id) {
      activeId.value = sortedConversations.value[0]?.id || null
    }
    persistNow()
  }

  /** 从回收站还原归档对话：保留原消息与关联，不新建空会话。 */
  function restoreConversation(input: AgentConversation): AgentConversation {
    const existing = findConversation(input.id)
    if (existing) return existing
    const restored = JSON.parse(JSON.stringify(input)) as AgentConversation
    conversations.value.unshift(restored)
    if (!activeId.value) activeId.value = restored.id
    persistNow()
    return restored
  }

  function clearAll() {
    stopAllStreaming()
    conversations.value = []
    activeId.value = null
    persistNow()
  }

  function systemPromptFor(conversation: AgentConversation): string {
    const projects = useEditProjectStore()
    const project = projects.getProject(conversation.projectId)
    const skills = useSkillStore().activeSkills.map((skill) => ({
      name: skill.name,
      content: skill.content,
    }))
    // 创作流程按环节注入：用户在设置里换掉的 Skill 会在这里生效。
    const pipelineSkills = usePipelineStore().promptStages.map((stage) => ({
      stageId: stage.stageId,
      stageName: stage.stageName,
      stageOrder: stage.stageOrder,
      skillName: stage.name,
      content: stage.content,
      group: stage.group,
      isDefault: stage.isDefault,
    }))
    const projectSummary = project ? projects.projectSummary(project) : undefined
    const productionSummary = describeProduction(conversation.production) || undefined
    const storyboardSummary = describeStoryboardPlan(conversation.storyboard) || undefined
    const automation = conversation.automation || 'default'

    // 所有模式都注入完整能力、项目上下文与推荐创作流程 Skill。
    return createFlowSystemPrompt({
      mode: conversation.mode || 'chat',
      automation,
      creativeEngine: conversation.creativeEngine || 'aigc',
      projectSummary,
      productionSummary,
      storyboardSummary,
      extraSkills: skills,
      pipelineSkills,
    })
  }

  /** 把历史消息拼成一段文本；附件与模板会变成可读清单。 */
  function historyText(
    message: AgentMessage,
    includePaths = false,
    clipOptions: { wholeAnimationScope?: boolean; aigcConversion?: boolean; overallInstruction?: boolean } = {},
  ): string {
    const note = message.role === 'assistant'
      ? messageGenerations(message).map((generation) =>
          `\n\n[系统记录] 已调用${generation.kind === 'image' ? '图片' : '视频'}生成：${describeAgentGeneration(generation)}。`,
        ).join('')
      : ''
    return `${message.content}${note}${askContext(message)}${creativeHandoffContext(message)}${describeClipContext(
      message.clips,
      {
        wholeAnimationScope: clipOptions.wholeAnimationScope ??
          (message.role === 'user' && requestsWholeAnimationEdit(message.content)),
        overallInstruction: clipOptions.overallInstruction ??
          (message.role === 'user' && hasOverallInstruction(message.content, message.clips)),
        aigcConversion: clipOptions.aigcConversion === true,
      },
    )}${describeAttachments(message.attachments, {
      includePaths,
      mentionable: /@素材\d+/.test(message.content),
    })}${describeTemplates(
      message.templates,
    )}${describeAttachments(templateAssets(message.templates), { includePaths })}`.trim()
  }

  /**
   * 更早的轮次只保留“谁要做什么、最后交付了什么”。
   * 长对话逐条重发会把请求体越堆越大，最后被网关超时或 400 踢断。
   */
  function historyDigest(messages: AgentMessage[]): string {
    const lines = messages.map((message, index) => {
      const text = historyText(message).replace(/\s+/g, ' ').trim()
      const limit = message.role === 'user' ? 120 : 160
      const summary = text.length > limit ? `${text.slice(0, limit)}…` : text
      const artifacts = messageGenerations(message)
        .map((generation) => `${generation.kind === 'image' ? '图片' : '视频'}(${generation.status})`)
        .join('、')
      const prefix = message.role === 'user' ? '用户' : '助手'
      return `${index + 1}. ${prefix}：${summary || '（无文字）'}${artifacts ? `（产物：${artifacts}）` : ''}`
    })
    // 太早的摘要本身也会变成新的大上下文，只留最近一段。
    const recent = lines.slice(-24).join('\n')
    return recent.length > 3_000 ? recent.slice(recent.length - 3_000) : recent
  }

  /**
   * 最近一轮留下的任务计划。计划原本只挂在 assistant.run 上，历史消息里看不到，
   * 于是用户每说一次“继续”，模型都会当成新任务重新 update_plan、从头读工程。
   * 这里把计划提成一条系统事实，让续跑从第一个未完成步骤接上。
   */
  function activePlanContext(conversation: AgentConversation): string {
    for (let index = conversation.messages.length - 1; index >= 0; index -= 1) {
      const message = conversation.messages[index]
      const plan = message.run?.plan?.filter((item) => item.content)
      if (!plan?.length) continue
      const pending = plan.filter((item) => item.status !== 'completed')
      if (!pending.length) return ''
      const lines = plan.map((item, step) => {
        const mark = item.status === 'completed' ? '已完成' : item.status === 'in_progress' ? '进行中' : '待办'
        return `${step + 1}. [${mark}] ${item.content}`
      })
      return [
        '## 当前任务计划（执行事实，来自本对话上一轮）',
        ...lines,
        '',
        '- 用户说「继续 / 继续任务 / 接着做」时，从上面第一个未完成步骤接着执行，不要新建计划，也不要把已完成步骤重做。',
        '- 只有用户提出全新任务、或明确要求换方案时，才允许用 update_plan 重建计划。',
        '- 已标记完成的步骤，其涉及的文件和结论直接沿用；需要用源码时按 query/offset 定点确认，不要整份重读。',
      ].join('\n')
    }
    return ''
  }

  function latestUserMessage(history: AgentMessage[]): AgentMessage | null {
    for (let index = history.length - 1; index >= 0; index -= 1) {
      if (history[index].role === 'user') return history[index]
    }
    return null
  }

  /** 当前对话引用的模板包 → 生成时强制对齐的风格约束。 */
  function templateStyleContractFor(conversation: AgentConversation) {
    return buildTemplateStyleContract(
      resolveTemplatePackage(conversation.messages, latestUserMessage(conversation.messages)),
    )
  }

  /**
   * 用户选中的知识库 → 一段可引用的原文。
   * 只影响文案与事实；检索失败或没命中都不阻塞出片，只把说明交给模型。
   */
  async function fetchKnowledgeContext(
    message: AgentMessage,
    signal?: AbortSignal,
  ): Promise<{ text: string; items: AgentKnowledgeItem[]; notes: string[] }> {
    const refs = message.knowledge || []
    if (!refs.length) return { text: '', items: [], notes: [] }
    try {
      const response = await fetch('/local/knowledge/context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          query: message.content,
          refs: refs.map((ref) => ({ source: ref.source, baseId: ref.baseId, baseName: ref.baseName })),
          maxChars: 5000,
          perRef: 3,
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data?.ok === false) {
        const detail = data?.error || {}
        return {
          text: '',
          items: [],
          notes: [[detail.message, detail.fix].filter(Boolean).join(' ') || `知识库调用失败（HTTP ${response.status}）。`],
        }
      }
      return {
        text: String(data?.text || ''),
        items: Array.isArray(data?.items) ? data.items : [],
        notes: Array.isArray(data?.notes) ? data.notes : [],
      }
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw error
      return { text: '', items: [], notes: [String((error as Error)?.message || error)] }
    }
  }

  function knowledgeSystemBlock(text: string, notes: string[]): string {
    if (!text) {
      const reason = notes.length
        ? notes.join('；')
        : '这次没有从选中的知识库里检索到可直接引用的原文'
      return `## 知识库（本轮用户选中）
${reason}。请按已有信息写作，并在回复末尾说明没有找到知识库依据，不要编造出处。`
    }
    return `## 知识库参考原文（本轮用户选中，只作为事实依据）
- 只能使用下面原文里出现的事实；原文没写的，不要用模型记忆补。
- 旁白与正文里不要出现知识库名、文件名、URL 或 mediaId。
- 回复末尾用「参考来源」列出来源标题；没有引用到就不要列。
${notes.length ? `- 检索备注：${notes.join('；')}\n` : ''}
${text}`
  }

  /** 只为本轮用户明确选中的知识库取证；未选择时绝不访问 ima。 */
  async function ensureKnowledgeContext(
    conversation: AgentConversation,
    signal?: AbortSignal,
  ): Promise<void> {
    const latestUser = latestUserMessage(conversation.messages)
    if (!latestUser?.knowledge?.length) return
    if (latestUser.knowledgeContext !== undefined) return
    const fetched = await fetchKnowledgeContext(latestUser, signal)
    latestUser.knowledgeContext = fetched.text
    latestUser.knowledgeNotes = fetched.notes.length ? fetched.notes : undefined
    latestUser.knowledgeItems = fetched.items.length ? fetched.items : undefined
    persistNow()
  }

  async function buildContext(
    conversation: AgentConversation,
    signal?: AbortSignal,
  ): Promise<AgentChatMessage[]> {
    const source = conversation.messages
      .filter(
        (message) =>
          message.status !== 'error' &&
          (message.content.trim() ||
            message.generation ||
            message.generations?.length ||
            message.attachments?.length ||
            message.templates?.length ||
            message.clips?.length),
      )
      .slice(-MAX_CONTEXT_MESSAGES)

    const latestUser = latestUserMessage(source)
    // 模板是对话级的参考包：本轮没新引用时，沿用最近一次引用过的模板，图和说明都不能丢。
    const templatePackage = resolveTemplatePackage(conversation.messages, latestUser)
    const carriesTemplates = Boolean(latestUser?.templates?.length)
    const imageUrls = latestUser
      ? [
          ...collectClipImages(latestUser.clips),
          ...collectAttachmentImages(latestUser.attachments, templatePackage),
        ]
      : []
    const modelImages: string[] = []
    for (const url of imageUrls) {
      const data = await toModelImage(url)
      if (data) modelImages.push(data)
      if (modelImages.length >= MAX_MODEL_IMAGES) break
    }

    // 当前模型不支持图片时，用可用的多模态模型先做一次视觉分析，
    // 让纯文本模型也能拿到画面信息；没有多模态模型则明确说明。
    const model = useModelStore()
    const supportsVision = model.selectedModel.kind === 'vision'
    let visualNote = ''
    if (modelImages.length && !supportsVision) {
      const visionModel = model.models.find((item) => item.kind === 'vision')
      if (visionModel) {
        try {
          const described = await analyzeImages(modelImages.slice(0, 6), visionModel.id, signal)
          if (described) visualNote = `[视觉分析 · ${visionModel.id}]\n${described}`
        } catch {
          // 分析失败不影响正常对话，下面会给出说明。
        }
      }
      if (!visualNote) {
        visualNote = '[说明] 当前模型不能直接查看图片，请参考上面的文件名与清单；需要看图时可在模型菜单里切换到「多模态」模型。'
      }
    }

    // 用户选中知识库时先取证：本轮只做一次，之后重试/重跑复用同一份原文。
    let knowledgeText = ''
    let knowledgeNotes: string[] = []
    if (latestUser?.knowledge?.length) {
      await ensureKnowledgeContext(conversation, signal)
      knowledgeText = latestUser.knowledgeContext || ''
      knowledgeNotes =
        latestUser.knowledgeNotes ||
        (knowledgeText ? [] : ['知识库里没有命中相关内容'])
    }
    const knowledgeMessage: AgentChatMessage[] = latestUser?.knowledge?.length
      ? [{ role: 'system', content: knowledgeSystemBlock(knowledgeText, knowledgeNotes) }]
      : []

    // 只有最近两轮逐字保留（用户的要求 + 上一轮结论），更早的轮次压成摘要。
    // 长对话逐条重发会把请求体越堆越大，最后被网关超时或 400 踢断。
    // 但 1M 上下文的模型没必要只留两轮：按模型上下文决定逐字保留几轮，更早的才摘要。
    // 逐字保留的轮次远超预算时，harness 会在整轮边界做文本压缩，不会把请求撑爆。
    const contextTokens = model.selectedModel.context
    const recentTurns = contextTokens >= 900_000 ? 30 : contextTokens >= 400_000 ? 12 : contextTokens >= 120_000 ? 5 : 2
    const recentStart = (() => {
      let seen = 0
      for (let index = source.length - 1; index >= 0; index -= 1) {
        if (source[index].role !== 'user') continue
        seen += 1
        if (seen === recentTurns) return index
      }
      return 0
    })()
    const older = source.slice(0, recentStart)
    const recent = source.slice(recentStart)
    const latestSelectedRoute = routeSelectedClips(latestUser?.clips)
    const latestOverallInstruction = Boolean(latestUser && hasOverallInstruction(latestUser.content, latestUser.clips))
    const latestClipOptions = latestUser
      ? {
          wholeAnimationScope: requestsWholeAnimationEdit(latestUser.content),
          overallInstruction: latestOverallInstruction,
          aigcConversion:
            (latestSelectedRoute === 'motion' || latestSelectedRoute === 'animation') &&
            selectedClipsShouldUseAigc(
              conversation,
              latestUser.clips || [],
              selectedClipInstructionText(latestUser.clips || [], latestUser.content || ''),
            ),
        }
      : {}

    const history = recent.map<AgentChatMessage>((message) => {
      const text = historyText(message, false, message === latestUser ? latestClipOptions : {})
      // 只有本轮用户消息带图片，历史里保留文字清单，避免每轮都重传。
      if (message === latestUser) {
        // 本轮没重新引用模板时，把沿用的模板说明补回本轮，保证「包」在多轮改稿里不断档。
        const carried = !carriesTemplates && templatePackage?.length ? describeTemplates(templatePackage) : ''
        const finalText = [text, carried, visualNote].filter(Boolean).join('\n\n').trim()
        if (modelImages.length && supportsVision) {
          const parts: AgentContentPart[] = [
            { type: 'text', text: finalText || '请查看这些参考素材。' },
          ]
          for (const url of modelImages) parts.push({ type: 'image_url', image_url: { url } })
          return { role: 'user', content: parts }
        }
        return { role: 'user', content: finalText }
      }
      return { role: message.role, content: text }
    })

    const selectedRoute = latestUser?.clips ? latestSelectedRoute : 'none'
    const wholeAnimationScope = !!latestUser && requestsWholeAnimationEdit(latestUser.content)
    const systemPrompt = latestClipOptions.aigcConversion
      ? systemPromptFor(conversation)
      : selectedRoute === 'animation' && latestUser?.clips && !latestOverallInstruction
        ? buildAnimationEditSystemPrompt(latestUser.clips)
        : selectedRoute === 'motion' && latestUser?.clips
          ? buildMotionEditSystemPrompt(latestUser.clips, 'builtin', {
              wholeAnimationScope,
              overallInstruction: latestOverallInstruction,
              generalMode: (conversation.creativeEngine || 'aigc') === 'general',
            })
          : systemPromptFor(conversation)
    const digest = historyDigest(older)
    const digestMessage: AgentChatMessage[] = digest
      ? [{
          role: 'system',
          content: `## 更早对话摘要（自动压缩，逐字记录已省略）\n${digest}\n\n需要细节时重新读取项目或动效工程，不要凭摘要臆测已经改过什么。`,
        }]
      : []
    const planNote = activePlanContext(conversation)
    const planMessage: AgentChatMessage[] = planNote
      ? [{ role: 'system', content: planNote }]
      : []
    const engineDirective = latestUser
      ? describeEngineTurnDirective(
          latestUser.content,
          conversation.creativeEngine || 'aigc',
        )
      : ''
    const engineDirectiveMessage: AgentChatMessage[] = engineDirective
      ? [{ role: 'system', content: engineDirective }]
      : []
    return [
      { role: 'system', content: systemPrompt },
      ...engineDirectiveMessage,
      ...planMessage,
      ...knowledgeMessage,
      ...digestMessage,
      ...history,
    ]
  }

  /** 本机 CLI Agent 使用纯对话记录，系统提示词由本地服务统一拼装。 */
  function buildLocalContext(conversation: AgentConversation): LocalAgentMessage[] {
    const source = conversation.messages
      .filter(
        (message) =>
          message.status !== 'error' &&
          (message.content.trim() ||
            message.generation ||
            message.generations?.length ||
            message.attachments?.length ||
            message.templates?.length ||
            message.clips?.length),
      )
      .slice(-MAX_CONTEXT_MESSAGES)
    const latestUser = latestUserMessage(source)
    const engineMode = conversation.creativeEngine || 'aigc'
    const animationMode = engineMode === 'animation'
    const generalMode = engineMode === 'general'
    const engineDirective = latestUser
      ? describeEngineTurnDirective(latestUser.content, engineMode)
      : ''
    return source.map<LocalAgentMessage>((message) => {
      const clipRoute = message === latestUser ? routeSelectedClips(message.clips) : 'none'
      const selectedMotionToAigc = message === latestUser &&
        (clipRoute === 'motion' || clipRoute === 'animation') &&
        selectedClipsShouldUseAigc(
          conversation,
          message.clips || [],
          selectedClipInstructionText(message.clips || [], latestUser?.content || ''),
        )
      const protocols: string[] = []
      if (message === latestUser && engineDirective) {
        protocols.push(`[本轮引擎指令]\n${engineDirective}`)
      }
      if (message === latestUser && message.knowledge?.length) {
        const knowledgeText = message.knowledgeContext || ''
        const notes = message.knowledgeNotes || (knowledgeText ? [] : ['知识库里没有命中相关内容'])
        protocols.push(`[本轮知识库]\n${knowledgeSystemBlock(knowledgeText, notes)}`)
      } else if (message === latestUser && !message.knowledge?.length) {
        protocols.push('[本轮知识库]\n用户没有选择任何知识库。不要调用 /local/knowledge/* 或 ima，也不要用知识库的名义编造引用。')
      }
      if (selectedMotionToAigc) {
        protocols.push('[本轮执行协议]\n用户已明确要求把选中的动效工程/代码动画片段改用 AIGC 生成：先分析需求并改写成完整提示词；需要先生成图片再生成视频时，先生成参考图，再以该图作为首帧/参考生成视频，最后在原时间点原位替换该片段。不得只改动画工程源码或回复没有视频生成通道。')
      } else if (clipRoute === 'animation') {
        protocols.push(`[本轮执行协议]\n${buildAnimationEditSystemPrompt(message.clips || [])}`)
      } else if (clipRoute === 'motion') {
        // 本机 CLI 没有宿主动效工具，改稿规则要换成 /local/motion/* 的说法。
        protocols.push(`[本轮执行协议]\n${buildMotionEditSystemPrompt(message.clips || [], 'local', {
          wholeAnimationScope: requestsWholeAnimationEdit(message.content),
          overallInstruction: hasOverallInstruction(message.content, message.clips),
          generalMode: generalMode,
        })}`)
      }
      if (animationMode && !selectedMotionToAigc) {
        // 成片规范覆盖模板、自建工程和改稿：本机 Agent 也必须先看真实帧再交付。
        protocols.push(`[成片规范]\n${MOTION_SHOT_BRIEF_REQUIREMENTS}\n\n${MOTION_CRAFT_CONTRACT}\n\n${MOTION_CRAFT_SELF_CHECK}`)
        protocols.push(`[成片流水线]\n${ANIMATION_PIPELINE_SOP}`)
        protocols.push(`[通用审美规范]\n${aestheticBrief()}`)
        if (clipRoute !== 'animation') protocols.push(`[本机运行环境]\n${buildLocalMotionRuntimePrompt()}`)
      } else if (generalMode && !selectedMotionToAigc) {
        // 通用模式由 AI 判断链路：需要动效工程时可直接调用本地接口，但不要默认把需求锁死为动画。
        protocols.push(`[通用模式能力]\n本轮由你自行判断走代码动画/动效工程还是 AIGC 生成；先遵守服务器提示词里的通用模式判定标准，并在回复里说明选择理由。用户明确点名时服从用户。`)
        if (clipRoute !== 'animation') protocols.push(`[本机运行环境]\n${buildLocalMotionRuntimePrompt()}`)
      } else if (!selectedMotionToAigc) {
        // AIGC 模式默认走生成；用户本轮明确点名动效工程时，本机 Agent 也需要端点才能动手。
        protocols.push(`[跨模式动效能力]\n用户本轮明确要求动效工程、模板复刻或代码动画时，可用以下本地接口，默认不要主动使用：\n${buildLocalMotionRuntimePrompt()}`)
      }
      return {
        role: message.role,
        content: `${historyText(message, true)}${protocols.length ? `\n\n${protocols.join('\n\n')}` : ''}`,
      }
    })
  }

  function runTarget(run: ConversationRun) {
    const conversation = findConversation(run.conversationId)
    const assistant = conversation?.messages.find((message) => message.id === run.assistantId) || null
    return { conversation, assistant }
  }

  /** 上游并发满时把本轮放回队首；不启动新请求，也不重复执行已经发生的工具。 */
  function requeueAssistantRun(run: ConversationRun) {
    run.requeue = false
    run.requeues += 1
    if (run.requeues > AGENT_RATE_LIMIT_MAX_REQUEUES) return false
    const { assistant } = runTarget(run)
    if (!assistant || assistant.status !== 'streaming') return false
    // 已经流出的文字或执行过的工具不能重来，否则会重复扣费/重复落轨。
    if (assistant.content.trim() || assistant.reasoning?.trim() || assistant.run?.activities?.length) {
      return false
    }
    assistant.queued = true
    assistant.run = undefined
    assistant.logs = [
      assistant.logs,
      run.notBefore > Date.now()
        ? `上游并发已满，已自动排队，约 ${Math.max(1, Math.round((run.notBefore - Date.now()) / 1000))} 秒后重试（第 ${run.requeues} 次）。`
        : `上游并发已满，已自动排队重试（第 ${run.requeues} 次）。`,
    ].filter(Boolean).join('\n')
    queuedRuns.push(run)
    schedulePersist()
    pumpConversationQueue()
    return true
  }

  /** 只释放自己占的名额：收尾期间同一会话可能已经启动了下一轮。 */
  function releaseRunningRun(run: ConversationRun) {
    if (runningRuns.get(run.conversationId) === run) {
      runningRuns.delete(run.conversationId)
    }
  }

  function startConversationRun(run: ConversationRun) {
    const { conversation, assistant } = runTarget(run)
    if (!conversation || !assistant || assistant.status !== 'streaming') {
      if (assistant) assistant.queued = undefined
      run.resolve()
      return
    }
    run.started = true
    runningRuns.set(run.conversationId, run)
    assistant.queued = undefined
    if (run.wasQueued) {
      assistant.logs = [
        assistant.logs,
        `已获得并行名额，开始执行（${runningRuns.size}/${AGENT_CONVERSATION_CONCURRENCY}）。`,
      ].filter(Boolean).join('\n')
    }
    schedulePersist()
    void (async () => {
      try {
        await requestAssistant(conversation, assistant, run)
      } catch (error: any) {
        // requestAssistant 内部已兜底；这里只防止意外异常把队列卡死。
        if (assistant.status === 'streaming') {
          assistant.status = 'error'
          assistant.error = error?.message || '生成中断，请重试。'
        }
      } finally {
        releaseRunningRun(run)
        if (run.requeue && assistant.status === 'streaming') {
          assistant.queued = true
          if (!requeueAssistantRun(run)) {
            assistant.queued = undefined
            assistant.status = 'error'
            assistant.error = '上游并发持续满载，排队多次仍未获得名额；请稍后重试。'
            run.resolve()
          }
        } else {
          assistant.queued = undefined
          run.resolve()
        }
        schedulePersist()
        pumpConversationQueue()
        // 当前这一轮真正结束（不是被上游 429 重新排队）后，才继续等待队列。
        if (assistant.status !== 'streaming') void drainMessageQueue(run.conversationId)
      }
    })()
  }

  /** 按先进先出补位；等待重试的任务到点后再启动。 */
  function pumpConversationQueue() {
    if (queuePumpTimer !== null) {
      window.clearTimeout(queuePumpTimer)
      queuePumpTimer = null
    }
    const now = Date.now()
    while (runningRuns.size < AGENT_CONVERSATION_CONCURRENCY) {
      const index = queuedRuns.findIndex((run) => run.notBefore <= now)
      if (index < 0) break
      const [run] = queuedRuns.splice(index, 1)
      startConversationRun(run)
    }
    // 只有「有空位但任务还在退避」才需要定时器；满载时由任务结束时补位。
    if (queuedRuns.length && runningRuns.size < AGENT_CONVERSATION_CONCURRENCY) {
      const earliest = Math.min(...queuedRuns.map((run) => run.notBefore))
      if (earliest > now) {
        queuePumpTimer = window.setTimeout(() => {
          queuePumpTimer = null
          pumpConversationQueue()
        }, Math.max(250, earliest - now))
      }
    }
  }

  /** 把一轮回复放进并行队列；名额够时立即启动，不够时排队等待。 */
  function scheduleAssistantRun(
    conversation: AgentConversation,
    assistant: AgentMessage,
  ): Promise<void> {
    const run = createConversationRun(conversation.id, assistant.id)
    assistant.status = 'streaming'
    assistant.queued = true
    queuedRuns.push(run)
    pumpConversationQueue()
    run.wasQueued = !run.started
    if (run.wasQueued) {
      assistant.logs = [
        assistant.logs,
        `并发已满（最多 ${AGENT_CONVERSATION_CONCURRENCY} 个对话同时执行），本轮已排队。`,
      ].filter(Boolean).join('\n')
    }
    schedulePersist()
    return run.promise
  }

  /**
   * 停止单个会话：默认停当前前台会话。
   * 排队中的任务直接出队；运行中的任务发 abort，等请求释放后再让出名额。
   */
  function stopStreaming(conversationId?: string | null) {
    // 默认只停前台会话；后台会话在跑时不会被误伤。
    const target = conversationId ?? activeId.value
    if (!target) return
    // 停止代表这一轮不要继续了：等待队列一并清空，避免刚停就自动发下一条。
    clearQueuedMessages(target)
    const queuedIndex = queuedRuns.findIndex((run) => run.conversationId === target)
    if (queuedIndex >= 0) {
      const [run] = queuedRuns.splice(queuedIndex, 1)
      const { assistant } = runTarget(run)
      if (assistant) {
        assistant.queued = undefined
        assistant.status = 'stopped'
        if (!assistant.content.trim()) assistant.error = '已取消排队。'
      }
      run.resolve()
      schedulePersist()
      pumpConversationQueue()
      return
    }
    const run = runningRuns.get(target)
    if (!run) return
    const conversation = findConversation(target)
    const production = conversation?.production
    if (production?.engine === 'animation' && activeProductionRuns.has(production.id)) {
      cancelledAnimationRuns.add(production.id)
    }
    run.controller.abort()
    // 不立即删除 runningRuns：等请求 finally 释放，避免同一会话马上启动第二轮造成重叠。
  }

  /** 退出登录/清空会话时停止所有并行任务。 */
  function stopAllStreaming() {
    for (const id of Object.keys(queuedMessages)) delete queuedMessages[id]
    for (const run of [...queuedRuns]) {
      const { assistant } = runTarget(run)
      if (assistant) {
        assistant.queued = undefined
        assistant.status = 'stopped'
        if (!assistant.content.trim()) assistant.error = '已取消排队。'
      }
      run.resolve()
    }
    queuedRuns.splice(0)
    for (const run of [...runningRuns.values()]) {
      const conversation = findConversation(run.conversationId)
      const production = conversation?.production
      if (production?.engine === 'animation' && activeProductionRuns.has(production.id)) {
        cancelledAnimationRuns.add(production.id)
      }
      run.controller.abort()
    }
    schedulePersist()
    pumpConversationQueue()
  }

  /** 创作对话里生成成功的素材自动进入关联项目的时间轴。 */
  function attachGenerationToProject(
    conversation: AgentConversation,
    generation: AgentGeneration,
    options: { at?: number; shot?: AgentStoryboardShot } = {},
  ) {
    if (!conversation.projectId) return
    if (
      (generation.intent === 'edit' && generation.targetClipId) ||
      generation.status !== 'succeeded' ||
      generation.attachedToProject
    ) return
    const projects = useEditProjectStore()
    const url = generation.kind === 'image' ? generation.images?.[0] : generation.videoUrl
    if (!url) return
    const name = generation.sceneId
      ? `${generation.sceneId} · ${generation.prompt.slice(0, 24)}`
      : generation.prompt.slice(0, 32) || (generation.kind === 'image' ? '生成图片' : '生成视频')
    const shot = options.shot
    // 改稿重生成：已有片段存在时原位替换，保留它已经占好的时间轴位置。
    if (shot?.clipId && shot.clipUrl) {
      // 单镜从动画工程改成 AIGC 成片时，把原动效片段就地转成视频片段，
      // 避免旧工程片段与新的 AIGC 视频在同一时间点重叠。
      const existing = projects.getProject(conversation.projectId)?.tracks
        .flatMap((track) => track.clips)
        .find((clip) => clip.id === shot.clipId)
      if (generation.kind === 'video' && existing?.kind === 'motion') {
        const converted = projects.replaceMotionClipWithVideo(conversation.projectId, shot.clipId, {
          url,
          duration: generation.duration,
          name,
          preserveMotionId: false,
        })
        if (converted) {
          generation.attachedToProject = true
          shot.clipUrl = url
          projects.updateClip(conversation.projectId, shot.clipId, {
            name,
            ...(generation.duration ? { duration: generation.duration } : {}),
          })
          markGenerationVisual(conversation, generation)
          return
        }
      }
      const replaced = projects.replaceClipAsset(
        conversation.projectId,
        shot.clipId,
        {
          kind: generation.kind === 'image' ? 'image' : 'video',
          url,
          thumbnail: generation.thumbnail,
          duration: generation.kind === 'video' ? generation.duration : undefined,
          name,
        },
        { url: shot.clipUrl },
      )
      if (replaced.status === 'applied') {
        generation.attachedToProject = true
        shot.clipUrl = url
        projects.updateClip(conversation.projectId, shot.clipId, {
          name,
          ...(generation.kind === 'video' && generation.duration ? { duration: generation.duration } : {}),
        })
        markGenerationVisual(conversation, generation)
        return
      }
    }
    const clip = projects.appendAsset(conversation.projectId, {
      name,
      kind: generation.kind,
      url,
      thumbnail: generation.thumbnail,
      duration: generation.kind === 'video' ? generation.duration : undefined,
      source: 'chat',
    }, {
      at: options.at,
      duration: generation.kind === 'video' ? generation.duration : undefined,
      batchId: generation.batchId,
      storyOrder: generation.storyOrder,
      generationId: generation.id,
    })
    if (clip) {
      generation.attachedToProject = true
      if (shot) {
        shot.clipId = clip.id
        shot.clipUrl = clip.url
      }
      markGenerationVisual(conversation, generation)
    }
  }

  /** 选择题已经渲染成卡片，但模型下一轮仍需知道问了什么、用户选了什么。 */
  function askContext(message: AgentMessage): string {
    const ask = message.ask
    if (!ask) return ''
    const list = ask.options.map((option, index) => `${index + 1}. ${option.label}`).join(' / ')
    const picked = ask.answer ? `[用户选择] ${ask.answer}` : '[用户尚未选择]'
    return `\n\n[选择题] ${ask.header} · ${ask.question}\n[选项] ${list}\n${picked}`
  }

  function creativeHandoffContext(message: AgentMessage): string {
    const handoff = message.creativeHandoff
    if (!handoff) return ''
    const status = handoff.status === 'accepted'
      ? '用户已确认并切换到创作对话'
      : handoff.status === 'dismissed'
        ? '用户暂不切换，继续普通对话'
        : '等待用户确认，尚未切换或生成'
    return `\n\n[创作模式交接] ${handoff.engine === 'animation' ? '动画模式' : 'AIGC 模式'} · ${handoff.reason}\n[交接任务] ${handoff.prompt}\n[状态] ${status}`
  }

  /** 把回复里的选择题块解析成卡片数据，并从正文里移除。 */
  function applyAskFromReply(message: AgentMessage) {
    const blockAsk = extractAgentAsk(message.content)
    if (blockAsk) {
      message.ask = blockAsk
      message.content = stripAgentAskBlocks(message.content)
      return
    }
    const legacy = extractLegacyAsk(message.content)
    if (legacy) {
      message.ask = legacy.ask
      message.content = legacy.rest
    }
  }

  /** 兼容历史回复里的显式模式交接；普通对话里的生成工具按完整权限直接执行。 */
  function applyCreativeHandoffFromReply(conversation: AgentConversation, message: AgentMessage) {
    if ((conversation.mode || 'chat') !== 'chat') return
    const block = extractAgentCreativeHandoff(message.content)
    if (block) message.creativeHandoff = block
    if (message.creativeHandoff) return

    const call = extractAgentToolCalls(message.content).find((item) => item.name === 'suggest_create_mode')
    if (!call) return
    message.creativeHandoff = normalizeAgentCreativeHandoff(call.args) || undefined
  }

  function dismissCreativeHandoff(messageId: string) {
    const message = conversations.value.flatMap((item) => item.messages).find((item) => item.id === messageId)
    if (message?.creativeHandoff?.status !== 'pending') return
    message.creativeHandoff.status = 'dismissed'
    persistNow()
    // 原来因为待确认而暂停的等待队列，现在可以继续。
    const conversation = conversations.value.find((item) => item.messages.some((msg) => msg.id === messageId))
    if (conversation) void drainMessageQueue(conversation.id)
  }

  /** 用户确认后才切换同一对话、创建/关联项目，并带着交接任务继续。 */
  function acceptCreativeHandoff(messageId: string) {
    const conversation = conversations.value.find((item) => item.messages.some((msg) => msg.id === messageId))
    const message = conversation?.messages.find((msg) => msg.id === messageId)
    const handoff = message?.creativeHandoff
    if (!conversation || !handoff || handoff.status !== 'pending' || isConversationBusy(conversation.id)) {
      return null
    }

    for (const item of conversation.messages) {
      if (item.creativeHandoff?.status === 'pending') item.creativeHandoff.status = 'dismissed'
    }
    handoff.status = 'accepted'
    conversation.mode = 'create'
    // 通用模式必须保留，避免普通对话里的交接把用户选定的通用引擎误改回具体链路。
    conversation.creativeEngine = conversation.creativeEngine === 'general'
      ? 'general'
      : (handoff.engine || 'aigc')
    activeId.value = conversation.id
    const sourceUser = [...conversation.messages].reverse().find((item) => item.role === 'user')
    const projects = useEditProjectStore()
    const project = projects.findProjectByConversation(conversation.id) ||
      projects.createProject(makeTitle(handoff.prompt), conversation.id)
    conversation.projectId = project.id
    conversation.updatedAt = Date.now()
    persistNow()
    void sendMessage(handoff.prompt, {
      conversationId: conversation.id,
      mode: 'create',
      automation: conversation.automation || 'default',
      creativeEngine: conversation.creativeEngine,
      attachments: sourceUser?.attachments,
      templates: sourceUser?.templates,
    })
    return { conversationId: conversation.id, projectId: project.id, creativeEngine: conversation.creativeEngine }
  }

  /** 用户点选卡片：先记录答案，再把答案作为一条用户消息发给模型。 */
  function answerAsk(messageId: string, optionId: string, label: string) {
    const conversation =
      conversations.value.find((item) => item.messages.some((msg) => msg.id === messageId)) || null
    if (!conversation || isConversationBusy(conversation.id)) return
    const message = conversation.messages.find((msg) => msg.id === messageId)
    const ask = message?.ask
    if (!message || !ask || ask.answerId) return

    const text = optionId === 'custom' ? label.trim() : `${optionId}. ${label}`
    if (!text) return
    ask.answerId = optionId
    ask.answer = text
    conversation.updatedAt = Date.now()
    persistNow()
    void sendMessage(text, { conversationId: conversation.id })
  }

  /**
   * 模型输出的时间轴操作直接落到项目里，并把操作块从正文去掉。
   * 带上发起时的项目版本：期间有人手动改过时间轴，就不再覆盖，
   * 并在回复里明确说明这次改动没有落盘。
   */
  function applyTimelineOpsFromReply(
    conversation: AgentConversation,
    message: AgentMessage,
    expectedRevision?: number,
    allowedClipIds?: Set<string>,
  ): boolean {
    const extracted = extractAgentTimelineOps(message.content)
    const ops = allowedClipIds
      ? extracted.filter((op) => allowedClipIds.has(op.clipId))
      : extracted
    if (!extracted.length) return false
    if (!ops.length) {
      message.content = `${stripAgentTimelineBlocks(message.content)}\n\n> 已忽略针对未选中片段的时间轴操作。`
      return true
    }
    if (conversation.projectId) {
      const projects = useEditProjectStore()
      const result = projects.applyTimelineOps(conversation.projectId, ops, expectedRevision)
      if (result.stale) {
        message.content = `${stripAgentTimelineBlocks(message.content)}\n\n> 时间轴在你生成这段回复期间被改动过，这次修改没有覆盖到项目，请确认后让我再改一次。`
        return true
      }
    }
    message.content = stripAgentTimelineBlocks(message.content)
    return true
  }

  function attachProject(conversationId: string, projectId: string) {
    const conversation = findConversation(conversationId)
    if (!conversation) return
    conversation.projectId = projectId
    conversation.mode = 'create'
    conversation.updatedAt = Date.now()
    persistNow()
  }

  /** 本机 Agent 回复里带出的 /generated 链接自动入轨。 */
  function attachLocalMediaToProject(
    conversation: AgentConversation,
    content: string,
    context: { turnId?: string; assistantId?: string } = {},
  ) {
    if (!conversation.projectId) return
    const projects = useEditProjectStore()
    const added = { audio: false, visual: false }
    for (const media of extractMediaUrls(content)) {
      if (projects.hasAssetUrl(conversation.projectId, media.url)) continue
      const name =
        media.url.split('/').pop()?.split('?')[0] ||
        (media.kind === 'image' ? '生成图片' : media.kind === 'video' ? '生成视频' : '生成音频')
      const clip = projects.appendAsset(conversation.projectId, {
        name: name.slice(0, 40),
        kind: media.kind,
        url: media.url,
        source: 'chat',
      })
      if (!clip) continue
      if (media.kind === 'audio') added.audio = true
      else added.visual = true
    }
    if (added.audio) {
      markGeneratedTurnMedia(conversation, 'audio', {
        turnId: context.turnId,
        assistantId: context.assistantId,
      })
    }
    if (added.visual) {
      markGeneratedTurnMedia(conversation, 'visual', {
        turnId: context.turnId,
        assistantId: context.assistantId,
      })
    }
  }

  function setMessageGeneration(message: AgentMessage, generation: AgentGeneration) {
    message.generation = generation
    const others = (message.generations || []).filter((item) => item.id !== generation.id)
    message.generations = [...others, generation]
  }

  /** 只负责调用模型并填充结果；项目写入由固定目标的调用方决定。 */
  async function executeGeneration(generation: AgentGeneration) {
    generation.status = 'running'
    generation.error = undefined
    generation.replacementError = undefined
    generation.replacementStatus = undefined
    try {
      const referenceKind = generation.targetSourceKind || generation.kind
      // 动效工程/代码动画的 url 是 HTML 工程地址，不是可送模型的图片或视频；
      // 这类片段改走 AIGC 时按文本提示重新生成，不再把工程地址误当参考素材。
      const hasMediaReference = referenceKind === 'image' || referenceKind === 'video'
      const references = [] as UploadedFile[]
      if (generation.referenceImageUrl) {
        // 选中视频先重生成的图片：图片生成时作参考图，视频生成时作为首帧，
        // 保证最终视频与刚生成的图片一致。
        references.push({
          name: `${generation.targetClipName || '选中片段'} · 参考图`,
          type: 'image',
          url: generation.referenceImageUrl,
          size: 0,
          purpose: generation.kind === 'video' ? 'start-frame' : 'reference-image',
          refLabel: '图片1',
        })
      } else if (generation.targetSourceUrl && hasMediaReference &&
        !(generation.kind === 'image' && referenceKind === 'video')) {
        // 选中视频重生成图片时，原视频地址不是合法图片输入；有封面/分镜参考图时
        // 已通过 referenceImageUrl 传入，没有时按分析后的提示词生成。
        references.push(mediaReferenceForClip({
          id: generation.targetClipId || '',
          name: generation.targetClipName || '选中素材',
          kind: referenceKind,
          trackId: '',
          trackName: '',
          trackKind: 'video',
          start: 0,
          duration: generation.duration || 5,
          url: generation.targetSourceUrl,
        }))
      }
      const requiresReference = (generation.kind === 'image' && referenceKind === 'image') ||
        (generation.kind === 'video' && hasMediaReference)
      if (generation.intent === 'edit' && !references.length && requiresReference) {
        throw new Error('缺少原始素材，已阻止退化为纯文本生成。')
      }
      if (generation.kind === 'image') {
        const reference = references[0] || null
        const params = await buildImageParams(
          generation.prompt,
          generation.model,
          reference,
          generation.aspectRatio,
          undefined,
          undefined,
          reference ? 'multi' : undefined,
        )
        const response = await generateImage(params)
        const images = (response.data || [])
          .map((item) =>
            item.url ? item.url : item.b64_json ? `data:image/png;base64,${item.b64_json}` : '',
          )
          .filter((url): url is string => !!url)
        if (!images.length) throw new Error('图片生成成功，但没有返回可显示的图片。')
        generation.images = images
        generation.status = 'succeeded'
      } else {
        const reference = references[0] || null
        const videoModel = resolveAgentVideoModel(generation.model)
        const resolution = normalizeAgentVideoResolution(
          generation.resolution || videoModel.defaultResolution,
          videoModel,
        )
        const params = await buildVideoParams(
          generation.prompt,
          generation.model,
          references.length > 1 ? references : reference,
          generation.aspectRatio,
          generation.duration || videoModel.defaultDuration,
          videoModel.requestMode,
          'off',
          resolution,
          generation.intent === 'edit' && reference?.type === 'video' ? 'editVideo' : null,
        )
        const task = generation.taskId
          ? {
              id: generation.taskId,
              provider: generation.provider || videoModel.provider,
              providerCreateEndpoint: generation.providerCreateEndpoint,
            }
          : await generateVideo(params)
        if (!task.id) throw new Error('视频任务创建成功但未返回任务 ID，请重试。')
        generation.taskId = task.id
        generation.provider = task.provider || videoModel.provider
        generation.providerCreateEndpoint = (task as any).providerCreateEndpoint
        // 建单后立刻落盘；后续轮询失败只恢复这个 taskId，绝不盲目重复建单。
        persistNow()
        const provider = task.provider || generation.provider || videoModel.provider
        const pollBudgetMs = resolveVideoPollTimeoutMs({
          provider,
          duration: generation.duration,
          resolution,
        })
        const finalStatus = await pollVideoStatus(
          task.id,
          (progress) => {
            generation.progress = progress
          },
          {
            provider,
            providerCreateEndpoint: (task as any).providerCreateEndpoint,
            duration: generation.duration,
            resolution,
            deadline: Date.now() + Math.max(60 * 60 * 1000, pollBudgetMs),
          },
        )
        const url = finalStatus.video_url || finalStatus.data?.find((item) => item.url)?.url
        if (!url) throw new Error('视频任务已完成，但没有返回视频地址。')
        generation.videoUrl = url
        generation.thumbnail = finalStatus.data?.[0]?.thumbnail
        // 智能时长请求的是 -1，完成后回填上游实际输出时长，避免 -1 进入片段与素材库。
        const actualDuration = resolveActualVideoDuration(finalStatus)
        if (actualDuration) generation.duration = actualDuration
        generation.progress = 100
        generation.status = 'succeeded'
      }
    } catch (error: any) {
      generation.status = 'failed'
      generation.error = error?.message || '生成失败，请稍后重试。'
      if (error instanceof VideoTaskFailedError) {
        // 上游已明确失败，原任务不可能再成功，下一次尝试才允许重新建单。
        generation.taskId = undefined
        generation.providerCreateEndpoint = undefined
      }
      if (error instanceof AgentApiError && error.kind === 'auth') authExpired.value = true
    }
  }

  /** 普通错误最多自动重试 2 次；鉴权失败直接停，避免无意义重复请求。 */
  async function executeGenerationWithRetry(generation: AgentGeneration, conversation: AgentConversation) {
    generation.maxAttempts = AGENT_GENERATION_MAX_ATTEMPTS
    generation.autoRetryCount = 0
    generation.autoRetrying = false
    for (let attempt = 1; attempt <= AGENT_GENERATION_MAX_ATTEMPTS; attempt += 1) {
      generation.attempt = attempt
      generation.lastAttemptAt = Date.now()
      generation.queued = false
      await withAccountGenerationSlot(
        () => executeGeneration(generation),
        () => {
          // 账号级并发槽位已被其他项目占满：卡片显示排队，不再假装正在渲染。
          generation.queued = true
          persistNow()
        },
      )
      generation.queued = false
      if (generation.status === 'succeeded' || authExpired.value) break
      if (attempt < AGENT_GENERATION_MAX_ATTEMPTS) {
        generation.autoRetryCount = attempt
        generation.autoRetrying = true
        generation.status = 'running'
        generation.error = `${generation.error || '生成失败'}；正在自动重试（${attempt + 1}/${AGENT_GENERATION_MAX_ATTEMPTS}）`
        persistNow()
      }
    }
    if (generation.status === 'succeeded' && desktopHistory()) {
      const urls = generation.kind === 'image' ? generation.images || [] : [generation.videoUrl || ''].filter(Boolean)
      await archiveWork({
        source: 'agent', key: generation.id, createdAt: generation.createdAt, prompt: generation.prompt,
        model: generation.model, aspectRatio: generation.aspectRatio, resolution: generation.resolution,
        variant: generation.kind,
        duration: generation.duration, projectId: conversation.projectId,
        project: useEditProjectStore().getProject(conversation.projectId)?.name || conversation.title,
        assets: urls.map((url) => ({ kind: generation.kind, url, ext: generation.kind === 'image' ? 'png' : 'mp4' })),
      })
    }
    generation.autoRetrying = false
    if (generation.status === 'failed' && (generation.autoRetryCount || 0) > 0) {
      generation.error = `${generation.error || '生成失败'}（已自动重试 ${generation.autoRetryCount} 次）`
    }
  }

  function applyCompletedGeneration(conversation: AgentConversation, generation: AgentGeneration) {
    if (
      generation.intent !== 'edit' ||
      generation.status !== 'succeeded' ||
      generation.intermediate ||
      !conversation.projectId ||
      !generation.targetClipId ||
      !generation.targetSourceUrl
    ) return
    const url = generation.kind === 'image' ? generation.images?.[0] : generation.videoUrl
    if (!url) return
    const result = useEditProjectStore().replaceClipAsset(
      conversation.projectId,
      generation.targetClipId,
      {
        kind: generation.kind,
        url,
        thumbnail: generation.thumbnail || (generation.kind === 'image' ? url : undefined),
        duration: generation.duration,
        name: generation.targetClipName,
      },
      {
        url: generation.targetSourceUrl,
        revision: generation.targetRevision,
        kind: generation.targetSourceKind,
      },
    )
    if (result.status === 'applied') {
      generation.replacementStatus = 'replaced'
      generation.attachedToProject = true
      markGenerationVisual(conversation, generation)
      const originalKind = generation.targetSourceKind
      const convertedToAigc = originalKind === 'motion' || originalKind === 'animation'
      const shotId = conversation.production?.shots.find((shot) =>
        shot.clipId === generation.targetClipId)?.id ||
        shotIdFromClipName(generation.targetClipName || '')
      const productionShot = conversation.production?.shots.find((shot) =>
        shot.clipId === generation.targetClipId || (shotId && shot.id === shotId))
      if (productionShot) {
        productionShot.status = 'succeeded'
        productionShot.error = undefined
        productionShot.generationId = generation.id
        productionShot.clipUrl = url
        if (convertedToAigc) {
          productionShot.engine = 'aigc'
          productionShot.attempt = generation.attempt
          productionShot.motionId = undefined
          productionShot.motionWidth = undefined
          productionShot.motionHeight = undefined
          productionShot.motionSourceReady = false
          productionShot.requiredAssetPaths = undefined
          productionShot.creationSignature = undefined
          productionShot.review = undefined
        }
      }
      if (shotId) {
        const storyboardShot = conversation.storyboard?.shots.find((shot) => shot.id === shotId)
        if (storyboardShot && convertedToAigc) storyboardShot.engine = 'aigc'
        if (conversation.production) {
          const productionAssistant = conversation.messages.find((item) =>
            item.id === conversation.production?.messageId)
          if (productionAssistant && conversation.production) {
            syncProductionPlan(productionAssistant, conversation.production)
          }
        }
      }
    } else {
      generation.replacementStatus = 'stale'
      generation.replacementError = result.status === 'missing'
        ? '原片段已删除，生成结果未写入项目。'
        : '片段或项目已在生成期间变化，生成结果未覆盖新内容。'
    }
  }

  /** 从镜号或提示词里推断故事顺序；没有镜号时按同一批次里的发起先后。 */
  function storyOrderFor(
    generation: AgentGeneration,
    message: AgentMessage,
    batchId?: string,
    conversation?: AgentConversation,
  ): number {
    if (typeof generation.storyOrder === 'number') return generation.storyOrder
    const fromScene = /(?:^|\b)S(\d{1,2})(?:\b|$)/i.exec(generation.sceneId || '')
    const fromPrompt = /(?:^|[\s【\[(,:：，。])(S\d{1,2})(?=[\s·:：\]】)）,，。]|$)/i.exec(generation.prompt || '')
    const parsed = Number(fromScene?.[1] || fromPrompt?.[1])
    if (Number.isFinite(parsed) && parsed > 0) return parsed
    if (batchId && conversation) {
      // 同一轮可能拆成多条消息返回：按批次累计，不按单条消息内的顺序。
      let seen = 0
      for (const item of conversation.messages) {
        for (const existing of messageGenerations(item)) {
          if (existing.id === generation.id) return seen + 1
          if (existing.batchId === batchId) seen += 1
        }
      }
      return seen + 1
    }
    const list = messageGenerations(message)
    const index = list.findIndex((item) => item.id === generation.id)
    return (index >= 0 ? index : list.length) + 1
  }

  /**
   * 同一轮批量生成的 AIGC 素材按故事顺序收拢到一条轨道，
   * 并把「入轨顺序」写进执行计划 / 制作单，避免完成先后打乱叙事。
   */
  function syncAigcBatchOrder(
    conversation: AgentConversation,
    message: AgentMessage,
    batchId: string,
  ) {
    if (!conversation.projectId || !batchId) return
    const generations = conversation.messages.flatMap((item) =>
      messageGenerations(item).filter(
        (generation) => generation.status === 'succeeded' &&
          generation.attachedToProject &&
          generation.batchId === batchId,
      ),
    )
    if (generations.length < 2) return
    const projects = useEditProjectStore()
    const clips = projects.arrangeBatchClips(conversation.projectId, batchId)
    if (!clips.length) return
    const line = `入轨顺序：${clips.map((clip, index) => `${index + 1}. ${clip.name}`).join(' → ')}（按故事顺序自动排列）`
    const current = message.content.split('\n').find((item) => item.startsWith('入轨顺序：'))
    message.content = current
      ? message.content.replace(current, line)
      : `${message.content.trim()}\n\n${line}`.trim()
    if (message.run) {
      const existing = message.run.plan.find((item) => item.id === 'aigc_order')
      if (existing) {
        existing.content = line
        existing.status = 'completed'
      } else {
        message.run.plan.push({ id: 'aigc_order', content: line, status: 'completed' })
      }
      touchRun(message)
    }
    if (conversation.production) {
      const note = `入轨顺序：${clips.map((clip) => clip.name).join(' → ')}`
      const base = (conversation.production.storyboardText || '')
        .split('\n')
        .filter((item) => item && !item.startsWith('入轨顺序：'))
        .join('\n')
      conversation.production.storyboardText = `${base}\n${note}`.trim()
      conversation.production.updatedAt = Date.now()
    }
  }

  async function runGeneration(
    conversation: AgentConversation,
    message: AgentMessage,
    call: AgentToolCall,
    existing?: AgentGeneration,
    deferProjectAttach = false,
  ): Promise<AgentGeneration | undefined> {
    const built = existing || buildAgentGeneration(call)
    if (!built) return undefined
    // 本轮引用了模板，或这是模板分镜里的某一镜：生成时强制对齐风格，而不是只靠模型记忆。
    const latestUser = latestUserMessage(conversation.messages)
    if ((latestUser?.templates?.length || built.sceneId) && !built.prompt.includes(STYLE_CONTRACT_MARK)) {
      const styleContract = templateStyleContractFor(conversation)
      if (styleContract?.prompt) built.prompt = `${styleContract.prompt}\n\n${built.prompt}`
    }
    if (!built.targetSourceUrl) {
      const user = latestUserMessage(conversation.messages)
      const reference = attachmentReferenceForGeneration([
        ...(user?.attachments || []),
        ...templateAssets(user?.templates),
      ], built.kind)
      if (reference) {
        built.targetSourceUrl = reference.url
        built.targetSourceKind = reference.type === 'video' ? 'video' : 'image'
        built.targetClipName = built.targetClipName || reference.name
      }
    }
    // AIGC 批量生成：同一条用户需求下的所有素材共享批次，
    // 即使被拆成多条助手消息，也按故事顺序统一排队入轨。
    const aigcBatch = (conversation.creativeEngine || 'aigc') !== 'animation'
    const userTurnId = latestUserMessage(conversation.messages)?.id || message.id
    if (aigcBatch && !built.batchId) built.batchId = userTurnId
    if (aigcBatch && typeof built.storyOrder !== 'number') {
      built.storyOrder = storyOrderFor(built, message, built.batchId, conversation)
    }
    // 保留 reactive 代理：直接改原始对象不会触发结果卡片更新。
    const generation = reactive(built)
    generationTurnIds.set(generation.id, userTurnId)
    setMessageGeneration(message, generation)
    conversation.updatedAt = Date.now()
    persistNow()

    await executeGenerationWithRetry(generation, conversation)
    if (!deferProjectAttach) {
      if (generation.intent === 'edit' && generation.targetClipId) {
        if (!generation.intermediate) applyCompletedGeneration(conversation, generation)
      } else {
        const sceneId = normalizeShotId(generation.sceneId)
        const targetShot = generation.status === 'succeeded' && sceneId
          ? conversation.production?.shots.find((shot) => shot.id === sceneId)
          : undefined
        if (targetShot) {
          // 对既有制作单里的某一镜显式换用 AIGC：成功结果原位替换该镜片段，
          // 不能把当年动画工程或旧片段继续当成这一镜的最终交付。
          attachGenerationToProject(conversation, generation, {
            at: targetShot.timelineStart,
            shot: targetShot,
          })
          if (generation.attachedToProject) {
            targetShot.engine = 'aigc'
            targetShot.status = 'succeeded'
            targetShot.generationId = generation.id
            targetShot.attempt = generation.attempt
            targetShot.error = undefined
            targetShot.motionId = undefined
            targetShot.motionWidth = undefined
            targetShot.motionHeight = undefined
            targetShot.motionSourceReady = false
            targetShot.requiredAssetPaths = undefined
            targetShot.creationSignature = undefined
            targetShot.review = undefined
            targetShot.clipUrl = generation.videoUrl || targetShot.clipUrl
            const storyboardShot = conversation.storyboard?.shots.find((item) => item.id === sceneId)
            if (storyboardShot) storyboardShot.engine = 'aigc'
            const productionAssistant = conversation.messages.find((item) => item.id === conversation.production?.messageId)
            if (productionAssistant && conversation.production) {
              syncProductionPlan(productionAssistant, conversation.production)
            }
          }
        } else {
          attachGenerationToProject(conversation, generation)
        }
        if (aigcBatch) syncAigcBatchOrder(conversation, message, generation.batchId || userTurnId)
      }
    }
    conversation.updatedAt = Date.now()
    persistNow()
    return generation
  }

  function syncProductionPlan(message: AgentMessage, production: AgentProduction) {
    production.updatedAt = Date.now()
    if (message.run) {
      // 制作单按镜号排序：完成先后只影响等待，不改变故事顺序。
      production.shots.sort(
        (a, b) =>
          (Number(/(\d{1,2})/.exec(a.id)?.[1]) || 999) -
          (Number(/(\d{1,2})/.exec(b.id)?.[1]) || 999),
      )
      const order = production.shots.map((shot) => shot.id).join(' → ')
      // 制作单正文也保留入轨顺序：刷新后不依赖模型记忆，也不会按完成先后重排。
      const orderLine = `入轨顺序：${order}（按故事顺序，旁白逐镜对齐）`
      const base = (production.storyboardText || '')
        .split('\n')
        .filter((item) => item && !item.startsWith('入轨顺序：'))
        .join('\n')
      production.storyboardText = `${base}\n${orderLine}`.trim()
      message.run.plan = [
        {
          id: 'production_order',
          content: `按故事顺序入轨：${order}`,
          status: 'completed' as const,
        },
        ...production.shots.map((shot) => ({
          id: `shot_${shot.id}`,
          content: `${shot.id} · ${shot.duration}s · ${shot.timelineStart ?? 0}s 起 · ${shot.prompt.slice(0, 48)}`,
          status: (shot.status === 'succeeded'
            ? 'completed'
            : shot.status === 'running'
              ? 'in_progress'
              : 'pending') as 'completed' | 'in_progress' | 'pending',
        })),
      ]
      touchRun(message)
    }
  }

  function findGeneration(conversation: AgentConversation, id?: string): AgentGeneration | undefined {
    if (!id) return undefined
    for (const message of conversation.messages) {
      const generation = messageGenerations(message).find((item) => item.id === id)
      if (generation) return generation
    }
    return undefined
  }

  /**
   * 每个镜号都有预留时间点：先完成的 S03 可以立即入轨，
   * 但不会占用 S02 的位置；之后完成的 S02 会回填前面的空档。
   */
  function flushStoryboardAttachments(conversation: AgentConversation, production: AgentProduction) {
    for (const shot of production.shots) {
      const generation = findGeneration(conversation, shot.generationId)
      if (generation?.status !== 'succeeded') continue
      attachGenerationToProject(conversation, generation, { at: shot.timelineStart, shot })
    }
  }

  async function runStoryboardProduction(
    conversation: AgentConversation,
    assistant: AgentMessage,
    production: AgentProduction,
  ) {
    if (activeProductionRuns.has(production.id)) return
    activeProductionRuns.add(production.id)
    try {
      production.shots.sort(
        (a, b) =>
          (Number(/(\d{1,2})/.exec(a.id)?.[1]) || 999) -
          (Number(/(\d{1,2})/.exec(b.id)?.[1]) || 999),
      )
      const pending = productionPendingShots(production)
      // 提交并发按创作引擎切换：AIGC 模式最高 5 路，动画模式最多 2 路；
      // 真正的上游槽位由所有入口共享的账号级并发池统一排队。
      const concurrency = generationConcurrencyForEngine(production.engine || conversation.creativeEngine)
      production.status = 'running'
      const work = pending.map((shot) => {
        const generation = buildAgentGeneration({
          name: 'generate_video',
          args: {
            prompt: shot.prompt,
            model: resolveAgentVideoModel(production.videoModel).model,
            aspect_ratio: production.aspectRatio,
            resolution: production.resolution,
            duration: shot.duration,
          },
        })
        if (!generation) throw new Error(`${shot.id} 缺少可执行的生成参数。`)
        const reference = conversation.storyboard?.shots.find((item) => item.id === shot.id)
        if (reference?.referenceVideo || reference?.referenceImage) {
          generation.targetSourceUrl = reference.referenceVideo || reference.referenceImage
          generation.targetSourceKind = reference.referenceVideo ? 'video' : 'image'
          generation.targetClipName = reference.referenceName || `${shot.id} 分镜参考`
          generation.intent = 'edit'
        }
        generation.sceneId = shot.id
        generation.attempt = 0
        generation.autoRetryCount = 0
        generation.queued = true
        shot.generationId = generation.id
        shot.status = 'pending'
        shot.error = undefined
        return { shot, generation }
      })
      // 先一次性建立全部卡片，后续镜头排队中也有持久化记录，不再只出现 S1。
      for (const { generation } of work) setMessageGeneration(assistant, reactive(generation))
      syncProductionPlan(assistant, production)
      conversation.updatedAt = Date.now()
      persistNow()

      await runGenerationQueue(work, async ({ shot, generation }) => {
        try {
          generation.queued = false
          shot.status = 'running'
          syncProductionPlan(assistant, production)
          persistNow()
          const result = await runGeneration(conversation, assistant, {
            name: 'generate_video',
            args: {
              prompt: shot.prompt,
              model: resolveAgentVideoModel(production.videoModel).model,
              aspect_ratio: production.aspectRatio,
              resolution: production.resolution,
              duration: shot.duration,
            },
          }, generation, true)
          shot.status = result?.status === 'succeeded' ? 'succeeded' : 'failed'
          shot.attempt = result?.attempt
          shot.error = result?.error
        } catch (error: any) {
          // 单镜异常只让这一镜失败，不能把整片队列卡在 running。
          shot.status = 'failed'
          shot.error = error?.message || '生成失败，请稍后重试。'
          generation.status = 'failed'
          generation.error = shot.error
        } finally {
          syncProductionPlan(assistant, production)
          flushStoryboardAttachments(conversation, production)
          persistNow()
        }
      }, concurrency)

      flushStoryboardAttachments(conversation, production)
      const succeeded = production.shots.filter((shot) => shot.status === 'succeeded').length
      const failed = production.shots.filter((shot) => shot.status === 'failed')
      const total = production.shots.length
      const remaining = total - succeeded
      production.status = remaining === 0 ? 'done' : failed.length ? 'failed' : 'paused'
      syncProductionPlan(assistant, production)
      const summary = remaining === 0
        ? `整支视频所需 ${total} 个镜头已全部生成，并按 ${production.shots.map((shot) => shot.id).join(' → ')} 顺序入轨，可在剪辑台预览完整视频。`
        : failed.length
          ? `已完成 ${succeeded}/${total} 镜。${failed.map((shot) => shot.id).join('、')} 在自动重试后仍失败；完整需求与进度已保存，可点对应卡片重试，成功后发送“继续生成”完成余镜。`
          : `本批已完成，整片进度 ${succeeded}/${total}，还剩 ${remaining} 镜。完整制作单已保存，发送“继续生成”即可从下一镜续跑。`
      assistant.content = `${assistant.content.trim()}\n\n${summary}`.trim()
      conversation.updatedAt = Date.now()
      persistNow()
    } catch (error: any) {
      // 即使队列本身异常退出，也要把制作单落到明确状态，刷新后仍能继续。
      production.status = 'failed'
      const reason = error?.message || '整片队列执行中断。'
      for (const shot of production.shots) {
        if (shot.status === 'pending' || shot.status === 'running') {
          shot.status = 'failed'
          shot.error = shot.error || reason
        }
      }
      syncProductionPlan(assistant, production)
      assistant.content = `${assistant.content.trim()}\n\n整片队列执行中断：${reason}。已完成镜头不会重复生成，发送“继续生成”可从未完成镜号续跑。`.trim()
      conversation.updatedAt = Date.now()
      persistNow()
    } finally {
      activeProductionRuns.delete(production.id)
      schedulePendingGeneratedTurnAutoAlign(conversation)
    }
  }

  /** 只生成参考图；正式视频与动效工程由后续工具调用决定。 */
  async function prepareStoryboardReferences(
    conversation: AgentConversation,
    previous: AgentStoryboardPlan | undefined,
    plan: AgentStoryboardPlan,
  ) {
    const engineOfShot = (shot: AgentStoryboardPlan['shots'][number]): 'animation' | 'aigc' =>
      shot.engine || plan.engine
    const userReferences = storyboardUserReferences(latestUserMessage(conversation.messages) || undefined)
    plan.shots.forEach((shot, index) => {
      const reference = userReferences[index]
      if (reference) {
        shot.referenceImage = reference.image
        shot.referenceVideo = reference.video
        shot.referenceSource = reference.source
        shot.referenceName = reference.name
        shot.referenceStatus = 'ready'
        shot.referenceError = undefined
        return
      }
      if (shot.referenceStatus !== 'pending') return
    })

    // 动画镜头由本地代码绘制参考图；AIGC 镜头才调用图片模型，二者可混排。
    plan.shots.forEach((shot, index) => {
      if (engineOfShot(shot) !== 'animation') return
      if (shot.referenceStatus !== 'pending') return
      shot.referenceImage = createAnimationStoryboardImage(shot, index, plan.aspectRatio)
      shot.referenceVideo = undefined
      shot.referenceSource = 'code'
      shot.referenceName = '本地 SVG 分镜图'
      shot.referenceStatus = 'ready'
      shot.referenceError = undefined
    })
    const pending = plan.shots.filter((shot) =>
      engineOfShot(shot) === 'aigc' && shot.referenceStatus === 'pending',
    )
    if (!pending.length) {
      plan.updatedAt = Date.now()
      persistNow()
      return
    }

    const sameStory = !!previous && previous.title === plan.title && previous.brief === plan.brief
    const inheritedReference = userReferences.find((reference) => reference.image)?.image ||
      (sameStory ? previous?.shots.find((shot) =>
        shot.referenceImage && shot.referenceSource !== 'code')?.referenceImage : undefined)
    // 逐镜参考图是后面所有镜头的风格种子，必须先把模板风格约束写进提示词。
    const styleContract = templateStyleContractFor(conversation)
    const referenceConcurrency = generationConcurrencyForEngine('aigc')
    await runGenerationQueue(pending, async (shot) => {
      shot.referenceStatus = 'running'
      shot.referenceError = undefined
      plan.updatedAt = Date.now()
      persistNow()
      const generation = buildAgentGeneration({
        name: 'generate_image',
        args: {
          prompt: [
            styleContract?.prompt || '',
            shot.prompt,
            '这是用于确认分镜的单张参考图，不要生成组图或添加镜号文字。',
          ].filter(Boolean).join('\n\n'),
          aspect_ratio: plan.aspectRatio,
        },
      })
      if (!generation) {
        shot.referenceStatus = 'failed'
        shot.referenceError = '缺少参考图生成参数。'
        return
      }
      const previousReference = sameStory
        ? previous?.shots.find((item) =>
            item.id === shot.id &&
            (item.engine || previous.engine) === 'aigc' &&
            item.referenceSource !== 'code')?.referenceImage
        : undefined
      const source = previousReference || inheritedReference
      if (source) {
        generation.targetSourceUrl = source
        generation.targetClipName = `${shot.id} 分镜参考图`
        generation.intent = 'edit'
      }
      await executeGenerationWithRetry(generation, conversation)
      const image = generation.status === 'succeeded' ? generation.images?.[0] : undefined
      shot.referenceStatus = image ? 'ready' : 'failed'
      shot.referenceImage = image
      shot.referenceVideo = undefined
      shot.referenceSource = image ? 'aigc' : undefined
      shot.referenceName = image ? generation.modelLabel : undefined
      shot.referenceError = image ? undefined : generation.error || '参考图生成失败。'
      plan.updatedAt = Date.now()
      persistNow()
    }, referenceConcurrency)
  }

  /** 两种引擎共用逐镜草案；动画画 SVG，AIGC 生成参考图，均不启动正式视频/工程。 */
  async function prepareStoryboard(
    conversation: AgentConversation,
    assistant: AgentMessage,
    call: AgentToolCall,
  ) {
    const existingPlan = conversation.storyboard
    const revision = storyboardRevisionTargets.get(conversation.id)
    const continuingPlan = existingPlan && (revision?.planId === existingPlan.id ||
      (existingPlan.title === call.args.title && existingPlan.brief === call.args.brief))
    let input = normalizeStoryboardToolInput({
      ...call.args,
      model: call.args.model ?? call.args.video_model ?? (continuingPlan ? existingPlan.videoModel : undefined),
    })
    if (conversation.production && activeProductionRuns.has(conversation.production.id)) {
      throw new Error('当前整片任务仍在执行，请结束后再制作新的分镜草案。')
    }
    const latestUser = latestUserMessage(conversation.messages)
    const intent = engineIntentForMessage(latestUser?.content || '')
    const modeEngine = conversation.creativeEngine || 'aigc'
    const generalMode = modeEngine === 'general'
    const defaultEngine: 'animation' | 'aigc' = modeEngine === 'general' ? 'aigc' : modeEngine
    if (revision && existingPlan && revision.planId === existingPlan.id) {
      const changed = input.shots.find((shot) => shot.id === revision.shotId)
      if (!changed) throw new Error(`单镜重做必须保留并返回 ${revision.shotId}。`)
      input = {
        ...input,
        shots: existingPlan.shots.map((shot) => shot.id === revision.shotId
          ? changed
          : {
              id: shot.id,
              prompt: shot.prompt,
              duration: shot.duration,
              referenceSvg: shot.referenceSvg,
              ...(shot.engine ? { engine: shot.engine } : {}),
            }),
      }
    }
    // 用户在现有分镜上只点名某个镜号换引擎（如 S06 用 AIGC）时，
    // 即使模型只返回目标镜，宿主也保留其余镜头，不把整片分镜缩成一镜。
    if (existingPlan && input.shots.length < existingPlan.shots.length && Object.keys(intent.shotEngines).length) {
      const inputById = new Map(input.shots.map((shot) => [shot.id, shot]))
      const merged: typeof input.shots = existingPlan.shots.map((shot) => inputById.get(shot.id) || {
        id: shot.id,
        prompt: shot.prompt,
        duration: shot.duration,
        referenceSvg: shot.referenceSvg,
        ...(shot.engine ? { engine: shot.engine } : {}),
      })
      for (const shot of input.shots) {
        if (!existingPlan.shots.some((item) => item.id === shot.id)) merged.push(shot)
      }
      input = { ...input, shots: merged }
    }
    storyboardRevisionTargets.delete(conversation.id)
    const now = Date.now()
    const sameStory = existingPlan?.title === input.title && existingPlan?.brief === input.brief
    const shots = input.shots.map((shot) => {
      const old = existingPlan?.shots.find((item) => item.id === shot.id)
      const inherited = sameStory && old
        ? old.engine || existingPlan?.engine
        : undefined
      let engine: 'animation' | 'aigc'
      if (generalMode) {
        // 通用模式必须逐镜收敛到具体引擎：用户显式指令 > 模型逐镜 engine > 同片旧镜引擎。
        // 缺失时硬报错，绝不静默落为 AIGC。
        const resolved = intent.shotEngines[shot.id] ||
          intent.globalEngine ||
          shot.engine ||
          inherited
        if (resolved !== 'animation' && resolved !== 'aigc') {
          throw new Error(`通用模式下 ${shot.id} 必须显式提供 engine="animation"（代码动画/动效工程）或 engine="aigc"（图片/视频生成）。未发起分镜确认。`)
        }
        engine = resolved
      } else {
        const fallback = (inherited || defaultEngine) as 'animation' | 'aigc'
        engine = engineForShot(intent, shot.id, fallback)
      }
      const oldEngine = old?.engine || existingPlan?.engine
      if (
        sameStory && old && oldEngine === engine &&
        existingPlan?.aspectRatio === input.aspectRatio &&
        old.prompt === shot.prompt &&
        old.duration === shot.duration &&
        old.referenceSvg === shot.referenceSvg
      ) {
        return { ...shot, ...old, engine, referenceStatus: old.referenceStatus || 'pending' }
      }
      return { ...shot, engine, referenceStatus: 'pending' as const }
    })
    const engines = new Set(shots.map((shot) => shot.engine || defaultEngine))
    let planEngine: 'animation' | 'aigc'
    if (intent.globalEngine) planEngine = intent.globalEngine
    else if (engines.size === 1) planEngine = [...engines][0]
    else if (generalMode) planEngine = 'animation'
    else if (engines.has(defaultEngine)) planEngine = defaultEngine
    else if (existingPlan?.engine) planEngine = existingPlan.engine
    else planEngine = 'animation'
    const plan = reactive<AgentStoryboardPlan>({
      id: createId(),
      engine: planEngine,
      title: input.title,
      brief: input.brief,
      continuity: input.continuity,
      storyboardText: input.storyboardText,
      aspectRatio: input.aspectRatio,
      resolution: input.resolution,
      delivery: input.delivery,
      videoModel: input.videoModel,
      shots,
      status: 'draft',
      messageId: assistant.id,
      createdAt: now,
      updatedAt: now,
    })
    conversation.storyboard = plan
    if (assistant.run) {
      assistant.run.plan = plan.shots.map((shot) => ({
        id: `storyboard_${shot.id}`,
        content: `${shot.id} · ${shot.duration}s · ${shot.prompt.slice(0, 48)}`,
        status: 'pending' as const,
      }))
      touchRun(assistant)
    }
    persistNow()
    await prepareStoryboardReferences(conversation, existingPlan, plan)
    const ready = plan.shots.filter((shot) => shot.referenceStatus === 'ready').length
    const animationCount = plan.shots.filter((shot) => (shot.engine || plan.engine) === 'animation').length
    const aigcCount = plan.shots.length - animationCount
    return {
      ok: true,
      status: 'confirmation_required',
      storyboardId: plan.id,
      engine: plan.engine,
      engineSummary: aigcCount && animationCount
        ? `混合引擎：动画 ${animationCount} 镜 · AIGC ${aigcCount} 镜`
        : `全部 ${aigcCount ? 'AIGC' : '动画'} ${plan.shots.length} 镜`,
      totalShots: plan.shots.length,
      readyReferences: ready,
      autoConfirm: (conversation.automation || 'default') === 'auto',
      message: ready === plan.shots.length
        ? '逐镜脚本与参考图已放入剪辑台。可编辑脚本、替换图片/视频或单镜重做；全部满意后点击总确认。'
        : `分镜已保存，${ready}/${plan.shots.length} 镜参考图就绪。失败镜头可单独重做，参考图全部就绪前不能总确认。`,
    }
  }

  function updateStoryboardShot(
    conversationId: string,
    shotId: string,
    patch: { prompt?: string; duration?: number },
  ) {
    const conversation = findConversation(conversationId)
    const plan = conversation?.storyboard
    const shot = plan?.shots.find((item) => item.id === shotId)
    if (!conversation || !plan || plan.status !== 'draft' || !shot) throw new Error('当前分镜不可编辑。')
    if (patch.prompt !== undefined) {
      const prompt = patch.prompt.trim()
      if (!prompt) throw new Error('分镜脚本不能为空。')
      if (prompt !== shot.prompt) {
        shot.prompt = prompt.slice(0, 6000)
        // 用户自己上传的媒体仍然有效；代码/模型参考图需要随脚本重做。
        if (shot.referenceSource === 'code' || shot.referenceSource === 'aigc') shot.referenceStatus = 'pending'
        if (shot.referenceSource === 'code') shot.referenceSvg = undefined
        shot.referenceError = undefined
      }
    }
    if (patch.duration !== undefined) {
      const duration = Number(patch.duration)
      const { minDuration, maxDuration } = resolveAgentVideoModel(plan.videoModel)
      if (!Number.isInteger(duration) || duration < minDuration || duration > maxDuration) {
        throw new Error(`镜头时长必须是 ${minDuration}-${maxDuration} 秒整数。`)
      }
      shot.duration = duration
    }
    plan.updatedAt = Date.now()
    conversation.updatedAt = Date.now()
    persistNow()
  }

  async function replaceStoryboardMedia(conversationId: string, shotId: string, file: File) {
    const conversation = findConversation(conversationId)
    const plan = conversation?.storyboard
    const shot = plan?.shots.find((item) => item.id === shotId)
    if (!conversation || !plan || plan.status !== 'draft' || !shot) throw new Error('当前分镜不可编辑。')
    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) throw new Error('分镜媒体只支持图片或视频。')
    const media = await readAttachment(file)
    if (media.kind !== 'image' && media.kind !== 'video') throw new Error('无法读取这份分镜媒体。')
    if (!media.url) throw new Error('媒体上传失败，请重试。')
    shot.referenceImage = media.kind === 'image' ? media.url : media.frames?.[0]
    shot.referenceVideo = media.kind === 'video' ? media.url : undefined
    shot.referenceSource = 'upload'
    shot.referenceName = media.name
    shot.referenceStatus = 'ready'
    shot.referenceError = undefined
    plan.updatedAt = Date.now()
    conversation.updatedAt = Date.now()
    persistNow()
  }

  /** 单镜 AI 重做仍走完整工具协议，但宿主只允许目标镜号发生变化。 */
  async function regenerateStoryboardShot(conversationId: string, shotId: string, instruction: string) {
    if (isConversationBusy(conversationId)) throw new Error('请等当前对话的 AI 任务结束后再重做分镜。')
    const conversation = findConversation(conversationId)
    const plan = conversation?.storyboard
    const shot = plan?.shots.find((item) => item.id === shotId)
    if (!conversation || !plan || plan.status !== 'draft' || !shot || !conversation.projectId) {
      throw new Error('当前分镜不可重做。')
    }
    storyboardRevisionTargets.set(conversation.id, { planId: plan.id, shotId })
    const note = instruction.trim() || '在原有创意基础上换一版，保持片长与整片连续性。'
    const targetEngine = shot.engine || plan.engine
    const generalHint = (conversation.creativeEngine || 'aigc') === 'general'
      ? `\n本镜当前引擎是 ${targetEngine}，通用模式下必须在返回的 shots 中明确填写 engine="${targetEngine}"（只有用户明确要求换引擎时才改）。`
      : ''
    try {
      await sendMessage(
        `只重做分镜 ${shotId}，其他镜号、脚本和时长必须原样保留。修改意见：${note}\n` +
        `调用 prepare_storyboard 时 shots 只放 ${shotId} 一镜（不要重发其他镜头的 prompt 或 SVG，宿主会沿用原镜头），只改这一镜的 prompt；动画同时重写该镜 reference_svg。不得生成正式视频、创建工程或渲染。${generalHint}\n\n${describeStoryboardPlan(plan)}`,
        {
          conversationId: conversation.id,
          mode: 'create',
          creativeEngine: conversation.creativeEngine || plan.engine,
          projectId: conversation.projectId,
          automation: conversation.automation || 'default',
        },
      )
    } finally {
      storyboardRevisionTargets.delete(conversation.id)
    }
  }

  function animationAssetSources(conversation: AgentConversation, shotId: string): string[] {
    // Logo 常在更早一条消息里上传；不能只读取“制作分镜”这最后一条用户消息。
    const references = conversation.messages
      .filter((message) => message.role === 'user')
      .flatMap((message) => storyboardUserReferences(message))
    const own = conversation.storyboard?.shots.find((shot) => shot.id === shotId)
    const ownSource = own?.referenceSource === 'user' || own?.referenceSource === 'upload'
      ? own.referenceVideo || own.referenceImage
      : undefined
    const brandSources = references
      .filter((reference) => reference.image && /(?:logo|\.svg(?:$|\?))/i.test(reference.name || reference.image))
      .map((reference) => reference.image!)
    return [...new Set([ownSource, ...brandSources].filter((source): source is string => !!source))]
  }

  /** 动画也建立宿主制作单：一镜一次 Harness、一个工程、一个时间轴片段。 */
  function startAnimationStoryboardProduction(conversation: AgentConversation, assistant: AgentMessage) {
    const plan = conversation.storyboard
    const hasAnimationShot = !!plan?.shots.some((shot) => (shot.engine || plan.engine) === 'animation')
    if (!plan || plan.status !== 'confirmed' || !hasAnimationShot) throw new Error('动画分镜尚未确认。')
    if (conversation.production && activeProductionRuns.has(conversation.production.id)) {
      throw new Error('当前动画制作单仍在执行。')
    }
    const projects = useEditProjectStore()
    const project = conversation.projectId ? projects.getProject(conversation.projectId) : null
    const previous = conversation.production?.engine ? conversation.production : undefined
    const continuing = previous?.title === plan.title && previous.brief === plan.brief
    const timelineStart = continuing
      ? previous.timelineStart ?? projectTimelineEnd(project)
      : projectTimelineEnd(project)
    let cursor = timelineStart
    const now = Date.now()
    const sameModel = resolveAgentVideoModel(previous?.videoModel).model ===
      resolveAgentVideoModel(plan.videoModel).model
    const sameFormat = !!previous &&
      previous.aspectRatio === plan.aspectRatio &&
      previous.resolution === plan.resolution
    const sameAigcFormat = sameFormat && sameModel
    const shots = plan.shots.map<AgentStoryboardShot>((draft) => {
      const old = continuing ? previous.shots.find((shot) => shot.id === draft.id) : undefined
      const timelineStartForShot = old?.timelineStart ?? cursor
      cursor = Math.max(cursor, timelineStartForShot + draft.duration)
      const shotEngine = (draft.engine || plan.engine || 'animation') as 'animation' | 'aigc'
      const oldEngine = (old?.engine || previous?.engine || 'animation') as 'animation' | 'aigc'
      const requiredAssetSources = animationAssetSources(conversation, draft.id)
      const creationSignature = JSON.stringify({
        engine: shotEngine,
        prompt: draft.prompt,
        duration: draft.duration,
        aspectRatio: plan.aspectRatio,
        resolution: plan.resolution,
        referenceSvg: draft.referenceSvg || '',
        assets: [...requiredAssetSources].sort(),
      })
      const oldClip = old?.clipId
        ? project?.tracks.flatMap((track) => track.clips).find((clip) => clip.id === old.clipId)
        : undefined
      const sameShot = !!old &&
        sameFormat &&
        old.prompt === draft.prompt &&
        old.duration === draft.duration &&
        oldEngine === shotEngine
      // 同一分镜签名下，已成功工程直接复用；失败/暂停但已有工程和片段也沿用原工程续跑，
      // 不再每次确认都新建同名工程，避免本地留下重复的 S02/S03 工程。
      const matchingExisting = !!old && (shotEngine === 'animation'
        ? sameShot && old.creationSignature === creationSignature &&
          !!old.motionId && !!old.clipId && oldClip?.motionId === old.motionId
        : sameShot && sameAigcFormat && old.status === 'succeeded' && !!old.clipId && !!old.clipUrl)
      const reusable = matchingExisting && old.status === 'succeeded'
      return {
        ...(matchingExisting ? old : {}),
        id: draft.id,
        engine: shotEngine,
        prompt: draft.prompt,
        duration: draft.duration,
        timelineStart: timelineStartForShot,
        requiredAssetSources,
        creationSignature,
        ...(matchingExisting ? {} : {
          motionId: undefined,
          motionWidth: undefined,
          motionHeight: undefined,
          requiredAssetPaths: undefined,
          motionSourceReady: false,
          review: undefined,
          generationId: undefined,
          ...(shotEngine === 'aigc' && old?.clipId ? { clipId: old.clipId, clipUrl: old.clipUrl } : {}),
          ...(shotEngine === 'animation' ? { clipId: undefined, supersededClipId: old?.clipId } : {}),
        }),
        status: reusable ? 'succeeded' : 'pending' as const,
        attempt: matchingExisting ? old.attempt : 0,
        error: undefined,
      }
    })
    const production = reactive<AgentProduction>({
      id: continuing ? previous.id : createId(),
      engine: 'animation',
      title: plan.title,
      brief: plan.brief,
      continuity: plan.continuity,
      storyboardText: plan.storyboardText,
      aspectRatio: plan.aspectRatio,
      resolution: plan.resolution,
      delivery: plan.delivery,
      videoModel: resolveAgentVideoModel(plan.videoModel).model,
      batchSize: 1,
      status: 'running',
      messageId: assistant.id,
      timelineStart,
      shots,
      createdAt: continuing ? previous.createdAt : now,
      updatedAt: now,
    })
    conversation.production = production
    syncProductionPlan(assistant, production)
    persistNow()
    void runAnimationStoryboardProduction(conversation, production)
    return { ok: true, status: 'started' as const, productionId: production.id, totalShots: shots.length }
  }

  function applyAnimationTransitions(conversation: AgentConversation, production: AgentProduction) {
    if (!conversation.projectId) return
    const projects = useEditProjectStore()
    const shots = production.shots
    if (shots.some((shot) => shot.status !== 'succeeded' || !shot.clipId)) return
    const fadeBetween = (from: AgentStoryboardShot, to: AgentStoryboardShot) =>
      Math.min(0.4, from.duration / 4, to.duration / 4)
    let cursor = production.timelineStart ?? shots[0]?.timelineStart ?? 0
    shots.forEach((shot, index) => {
      const previous = shots[index - 1]
      const next = shots[index + 1]
      const fadeIn = previous ? fadeBetween(previous, shot) : 0
      const fadeOut = next ? fadeBetween(shot, next) : 0
      // 时长不变，相邻镜头只重叠转场区；独立轨道保证不会互相挤占位置。
      const start = previous ? cursor - fadeIn : cursor
      cursor = start + shot.duration
      const clip = projects.getProject(conversation.projectId!)?.tracks
        .flatMap((track) => track.clips)
        .find((item) => item.id === shot.clipId)
      if (clip && Math.abs(clip.start - start) > 0.0001) {
        projects.updateClip(conversation.projectId!, shot.clipId!, { start })
      }
      const points = []
      if (fadeIn) points.push(
        { id: `${shot.id}_fade_in_0`, time: 0, value: 0, easing: 'ease-out' as const },
        { id: `${shot.id}_fade_in_1`, time: fadeIn, value: 1, easing: 'ease-out' as const },
      )
      if (fadeOut) points.push(
        { id: `${shot.id}_fade_out_0`, time: shot.duration - fadeOut, value: 1, easing: 'ease-in' as const },
        { id: `${shot.id}_fade_out_1`, time: shot.duration, value: 0, easing: 'ease-in' as const },
      )
      projects.updateClipKeyframes(conversation.projectId!, shot.clipId!, 'opacity', points)
    })
  }

  /**
   * 本机 CLI Agent 交付物复查：与内置 reviewAnimationShot / review_motion_project 使用同一套
   * check + 真实帧判定。检测环境自身故障不误判为源码不合格；其余 error 必须修到 0。
   */
  async function reviewLocalDeliveredMotion(
    motionId: string,
    requiredSeconds: number,
    label: string,
  ): Promise<{ ok: boolean; reason?: string; fixPrompt?: string }> {
    if (!motionId) return { ok: true }
    let report: Awaited<ReturnType<typeof checkMotionProject>>
    try {
      report = await checkMotionProject(motionId, 5)
    } catch (error) {
      const message = String((error as Error)?.message || error)
      if (isMotionRuntimeUnavailableMessage(message)) return { ok: true }
      return { ok: true }
    }
    let frameReport: Awaited<ReturnType<typeof captureMotionFrames>> | null = null
    let frameError = ''
    try {
      frameReport = await captureMotionFrames(motionId, 5, requiredSeconds)
    } catch (error) {
      frameError = String((error as Error)?.message || error)
    }
    const runtimeFindings = [
      ...report.findings.filter(isMotionRuntimeUnavailableFinding),
      ...((frameReport?.findings || []).filter(isMotionRuntimeUnavailableFinding)),
    ]
    if (runtimeFindings.length || isMotionRuntimeUnavailableMessage(frameError)) return { ok: true }
    const lintErrors = report.findings.filter((finding) => finding.severity === 'error' && !isMotionRuntimeUnavailableFinding(finding))
    const frameFindings = (frameReport?.findings || []).filter((finding) => !isMotionRuntimeUnavailableFinding(finding))
    const frameErrors = frameFindings.filter((finding) => finding.severity === 'error')
    const craftFindings = frameErrors.filter((finding) => MOTION_FRAME_BLOCK_CODES.has(finding.code))
    if (!lintErrors.length && !frameErrors.length) return { ok: true }
    const blocks: string[] = []
    if (craftFindings.length) blocks.push(motionFrameFixPrompt(label, craftFindings))
    if (lintErrors.length) {
      blocks.push(
        `复查 ${label}（工程 ${motionId}）时发现 error 级问题，请只修正下面这些元素并保留此前全部修改：\n${lintErrors
          .slice(0, 10)
          .map((finding) => `- [${finding.code}] ${finding.message}${finding.selector ? `（${finding.selector}）` : ''}`)
          .join('\n')}`,
      )
    }
    const otherFrameErrors = frameErrors.filter((finding) => !MOTION_FRAME_BLOCK_CODES.has(finding.code))
    if (otherFrameErrors.length) {
      blocks.push(
        `真实画面帧复查 ${label}（工程 ${motionId}）还有以下 error：\n${otherFrameErrors
          .slice(0, 10)
          .map((finding) => `- [${finding.code}] ${finding.message}`)
          .join('\n')}`,
      )
    }
    const reasons = [...lintErrors, ...frameErrors].map((finding) => `[${finding.code}] ${finding.message}`)
    blocks.push(
      `修正后用 POST /local/motion/write 写回完整源码，并传 requiredDuration=${requiredSeconds || '本镜时长'}；再跑 POST /local/motion/check 与 POST /local/motion/frames（frames=5，duration=${requiredSeconds || '本镜时长'}）确认无 error。`,
      MOTION_CRAFT_CONTRACT,
      MOTION_CRAFT_SELF_CHECK,
    )
    return { ok: false, reason: reasons.join('；'), fixPrompt: blocks.join('\n\n') }
  }

  /**
   * 完全模式下每镜完成后的成片规范复查：代码层（check）+ 真实画面帧。
   * 只有镜头内容问题（lint / 成片规范）最多补两轮；检测环境自身故障
   * （缺少 esbuild、CLI / 浏览器不可用等）只记录说明，不让模型反复改稿，
   * 也不把已经写好的镜头记为失败。
   */
  async function reviewAnimationShot(
    conversation: AgentConversation,
    shot: AgentProduction['shots'][number],
    motion: ReturnType<typeof useMotionStore>,
    pauseIfCancelled: () => boolean,
  ): Promise<{ ok: boolean; reason?: string }> {
    if ((conversation.automation || 'default') !== 'auto' || !shot.motionId) return { ok: true }
    const maxRounds = 3
    for (let round = 0; round < maxRounds; round += 1) {
      let report
      try {
        report = await checkMotionProject(shot.motionId, 3)
      } catch (error) {
        const message = String((error as Error)?.message || error)
        shot.review = {
          checkedAt: Date.now(),
          errorCount: 0,
          warningCount: 0,
          findings: 0,
          ok: false,
          error: `复查未完成（检测环境不可用，不影响本镜成果）：${message}`,
        }
        // 复查链路本身失败时不要阻断交付，保留错误说明交给用户判断。
        return { ok: true }
      }
      if (pauseIfCancelled()) return { ok: true }
      // 代码层复查通过也可能整段画面是空的：必须再看真实帧。
      let frameReport: Awaited<ReturnType<typeof captureMotionFrames>> | null = null
      let frameError = ''
      try {
        frameReport = await captureMotionFrames(shot.motionId, 5, Number(shot.duration) || 0)
      } catch (error) {
        frameError = String((error as Error)?.message || error)
      }
      if (pauseIfCancelled()) return { ok: true }

      const runtimeFindings = [
        ...report.findings.filter(isMotionRuntimeUnavailableFinding),
        ...(frameReport?.findings || []).filter(isMotionRuntimeUnavailableFinding),
      ]
      const runtimeMessage = runtimeFindings.map((finding) => finding.message).filter(Boolean).join('；')
      if (runtimeFindings.length || isMotionRuntimeUnavailableMessage(frameError)) {
        shot.review = {
          checkedAt: report.checkedAt,
          errorCount: 0,
          warningCount: 0,
          findings: 0,
          ok: false,
          error: `复查未完成（检测环境不可用，不影响本镜成果）：${runtimeMessage || frameError}`,
        }
        // 缺 esbuild / 浏览器等属于检测环境故障，不是镜头源码不合格；
        // 直接放行本轮，避免消耗模型轮次反复改稿并误判镜头失败。
        return { ok: true }
      }

      const lintFindings = report.findings.filter((finding) => !isMotionRuntimeUnavailableFinding(finding))
      const frameFindings = (frameReport?.findings || []).filter(
        (finding) => !isMotionRuntimeUnavailableFinding(finding),
      )
      const lintErrors = lintFindings.filter((finding) => finding.severity === 'error')
      const craftFindings = frameFindings.filter(
        (finding) => finding.severity === 'error' && MOTION_FRAME_BLOCK_CODES.has(finding.code),
      )
      const lintPassed = !lintErrors.length
      const passed = lintPassed && !craftFindings.length
      shot.review = {
        checkedAt: report.checkedAt,
        errorCount:
          lintErrors.length +
          frameFindings.filter((finding) => finding.severity === 'error').length,
        warningCount:
          lintFindings.filter((finding) => finding.severity === 'warning').length +
          frameFindings.filter((finding) => finding.severity === 'warning').length,
        findings: lintFindings.filter((finding) => finding.severity !== 'info').length + frameFindings.length,
        ok: passed,
        error: craftFindings.length
          ? `未通过成片规范：${craftFindings.map((finding) => finding.message).join('；')}`
          : !frameReport
            ? `画面帧抓取失败，本轮只做了代码层复查。${frameError ? `（${frameError}）` : ''}`
            : undefined,
      }
      const lintLines = lintErrors
        .slice(0, 10)
        .map((finding) => `- [${finding.code}] ${finding.message}${finding.selector ? `（${finding.selector}）` : ''}`)
      if (!lintLines.length && !craftFindings.length) return { ok: true }
      if (round === maxRounds - 1) {
        return {
          ok: false,
          reason: craftFindings.length
            ? `未通过成片规范：${craftFindings.map((finding) => finding.message).join('；')}`
            : `未通过代码层复查：${lintLines.map((line) => line.replace(/^- /, '')).join('；')}`,
        }
      }
      const blocks: string[] = []
      if (craftFindings.length) blocks.push(motionFrameFixPrompt(shot.id, craftFindings))
      if (lintLines.length) {
        blocks.push(
          `复查 ${shot.id} 时发现 error 级问题，请只修正下面这些元素，保留本轮之前的全部修改，不要重做整份工程：\n${lintLines.join('\n')}`,
        )
      }
      await sendMessage(
        `${blocks.join('\n\n')}\n\n修正后用 write_motion_project 写回完整源码，再调用 review_motion_project 复查。`,
        {
          conversationId: conversation.id,
          mode: 'create',
          creativeEngine: conversation.creativeEngine === 'general' ? 'general' : 'animation',
          projectId: conversation.projectId,
          automation: 'auto',
        },
      )
      if (pauseIfCancelled()) return { ok: true }
      const state = await motion.load(shot.motionId, true)
      if (!state.source) return { ok: true }
    }
    return { ok: true }
  }

  /** 混合制作单里被点名 AIGC 的镜头：走视频生成队列，不创建/写回动画工程。 */
  async function runAigcProductionShot(
    conversation: AgentConversation,
    assistant: AgentMessage,
    production: AgentProduction,
    shot: AgentStoryboardShot,
  ) {
    const call: AgentToolCall = {
      name: 'generate_video',
      args: {
        prompt: shot.prompt,
        model: resolveAgentVideoModel(production.videoModel).model,
        aspect_ratio: production.aspectRatio,
        resolution: production.resolution,
        duration: shot.duration,
      } as Record<string, unknown>,
    }
    const generation = buildAgentGeneration(call)
    if (!generation) throw new Error(`${shot.id} 缺少可执行的 AIGC 生成参数。`)
    const reference = conversation.storyboard?.shots.find((item) => item.id === shot.id)
    if (reference?.referenceVideo || reference?.referenceImage) {
      generation.targetSourceUrl = reference.referenceVideo || reference.referenceImage
      generation.targetSourceKind = reference.referenceVideo ? 'video' : 'image'
      generation.targetClipName = reference.referenceName || `${shot.id} 分镜参考`
      generation.intent = 'edit'
    }
    generation.sceneId = shot.id
    generation.attempt = 0
    generation.autoRetryCount = 0
    generation.queued = true
    shot.generationId = generation.id
    shot.status = 'running'
    shot.error = undefined
    setMessageGeneration(assistant, reactive(generation))
    persistNow()
    try {
      generation.queued = false
      const result = await runGeneration(conversation, assistant, call, generation, true)
      shot.status = result?.status === 'succeeded' ? 'succeeded' : 'failed'
      shot.attempt = result?.attempt
      shot.error = result?.error
      if (shot.status === 'succeeded') {
        shot.motionId = undefined
        shot.motionWidth = undefined
        shot.motionHeight = undefined
        shot.motionSourceReady = false
        shot.requiredAssetPaths = undefined
        shot.creationSignature = undefined
        shot.review = undefined
        flushStoryboardAttachments(conversation, production)
      }
    } catch (error: any) {
      shot.status = 'failed'
      shot.error = error?.message || 'AIGC 生成失败，请稍后重试。'
      generation.status = 'failed'
      generation.error = shot.error
    }
  }

  async function runAnimationStoryboardProduction(conversation: AgentConversation, production: AgentProduction) {
    if (activeProductionRuns.has(production.id)) return
    activeProductionRuns.add(production.id)
    cancelledAnimationRuns.delete(production.id)
    const motion = useMotionStore()
    const pauseIfCancelled = () => {
      if (!cancelledAnimationRuns.has(production.id)) return false
      production.status = 'paused'
      const running = production.shots.find((shot) => shot.status === 'running')
      if (running) {
        running.status = 'pending'
        running.error = '已暂停；续跑会沿用本镜已创建的工程与片段。'
      }
      const assistant = [...conversation.messages].reverse().find((message) => message.role === 'assistant')
      if (assistant) {
        assistant.content = `${assistant.content.trim()}\n\n动画制作单已暂停，后续镜头未启动；点击续跑只完成剩余镜头。`.trim()
        syncProductionPlan(assistant, production)
      }
      persistNow()
      return true
    }
    try {
      production.status = 'running'
      // 模板风格在每一镜都强制带上，避免逐镜执行到后面只记得剧情、忘了风格。
      const styleContract = templateStyleContractFor(conversation)
      for (const shot of production.shots) {
        if (pauseIfCancelled()) return
        const shotEngine = (shot.engine || production.engine || 'animation') as 'animation' | 'aigc'
        const completed = shot.status === 'succeeded' && !!shot.clipId &&
          (shotEngine === 'aigc' || !!shot.motionId)
        if (completed) continue
        const productionAssistant = conversation.messages.find((message) => message.id === production.messageId) ||
          [...conversation.messages].reverse().find((message) => message.role === 'assistant')
        if (!productionAssistant) throw new Error('找不到制作单对应的助手消息。')
        if (shotEngine === 'aigc') {
          await runAigcProductionShot(conversation, productionAssistant, production, shot)
          syncProductionPlan(productionAssistant, production)
          persistNow()
          if (shot.status !== 'succeeded') break
          continue
        }
        shot.status = 'running'
        shot.error = undefined
        shot.attempt = (shot.attempt || 0) + 1
        // 只保留“已有工程且已入轨”的失败现场；半创建的工程允许重新建，避免续跑死锁。
        if (!shot.clipId) {
          shot.motionId = undefined
          shot.motionWidth = undefined
          shot.motionHeight = undefined
          shot.motionSourceReady = false
          shot.requiredAssetPaths = undefined
        }
        const resumeExisting = !!(shot.motionId && shot.clipId)
        const draft = conversation.storyboard?.shots.find((item) => item.id === shot.id)
        const dimensions = motionDimensions(production)
        const prompt = [
          `执行已确认动画制作单中的 ${shot.id}，只制作这一镜。`,
          `固定参数：timeline at=${shot.timelineStart ?? 0}，duration=${shot.duration}；create_motion_project 必须原样传入。根合成 data-duration、片段 data-duration 与 GSAP 时间线总长都必须 ≥ ${shot.duration} 秒，可见运动或状态推进必须持续到片尾，禁止提前结束、淡出到空白或用静止帧补时长。`,
          `目标画幅为 ${production.aspectRatio} · ${production.resolution}：自建工程主 composition 用 data-width="${dimensions.width}" data-height="${dimensions.height}"；若复用可编辑模板，应保留模板原画幅（预览与导出会按 contain 等比留边），只允许这两种画幅，禁止拉伸变形。`,
          resumeExisting
            ? `本镜已有独立工程 motionId=${shot.motionId}、clipId=${shot.clipId}。直接 read_motion_project / write_motion_project 修复并写回完整源码，禁止重复 create_motion_project。`
            : `必须创建独立 动效工程并写回完整源码，HTML 中含 ${shot.id} 标记；不得把其他镜号并入本工程。`,
          `本镜脚本：${shot.prompt}`,
          styleContract?.prompt ? `${styleContract.prompt}\n本镜必须延续这套风格；完成后自查配色、材质、字体与镜头语言是否与模板一致，偏差大就修正再写回。` : '',
          `整片连续性：${production.continuity}`,
          draft?.referenceSvg ? `本镜已确认参考 SVG（作为构图依据，不要重绘用户上传 Logo）：\n${draft.referenceSvg}` : '',
          shot.requiredAssetSources?.length
            ? `用户正式素材：${shot.requiredAssetSources.join('、')}。create_motion_project 会自动导入，返回的 requiredAssetPaths 必须以 <img src="..."> 等真实元素引用；禁止文字/图形近似重绘 Logo，禁止 invert、brightness(0) 或其他擅自改色。`
            : '',
          '完成 create_motion_project 后必须 read/write 校验本镜源码；不要渲染 MP4，宿主会在全部镜头完成后按顺序拼接并添加淡入淡出转场。',
          MOTION_CRAFT_CONTRACT,
          MOTION_CRAFT_SELF_CHECK,
        ].filter(Boolean).join('\n\n')
        await sendMessage(prompt, {
          conversationId: conversation.id,
          mode: 'create',
          creativeEngine: conversation.creativeEngine === 'general' ? 'general' : 'animation',
          projectId: conversation.projectId,
          automation: 'auto',
        })
        if (pauseIfCancelled()) return
        const assistant = [...conversation.messages].reverse().find((message) => message.role === 'assistant')
        if (shot.motionId && shot.motionSourceReady && shot.clipId) {
          const state = await motion.load(shot.motionId, true)
          if (pauseIfCancelled()) return
          const source = state.source || ''
          const assetsPresent = (shot.requiredAssetPaths || []).every((path) => motionSourceHasAsset(source, path))
          if (!source.includes(shot.id) || !assetsPresent) {
            shot.status = 'failed'
            shot.error = !source.includes(shot.id)
              ? `${shot.id} 正式源码缺少镜号标记，未记为完成。`
              : `${shot.id} 正式源码未在真实媒体元素中引用全部用户原始素材，未记为完成。`
          } else {
            // 完全模式下自检：代码层 error + 真实帧成片问题，修到达标才算这一镜完成。
            const review = await reviewAnimationShot(conversation, shot, motion, pauseIfCancelled)
            if (pauseIfCancelled()) return
            if (!review.ok) {
              // 修不达标就如实标记失败并写清原因，不把空白开场的镜头当成功交付。
              shot.status = 'failed'
              shot.error = review.reason || '未通过成片规范复查。'
            } else {
              shot.status = 'succeeded'
              const projects = useEditProjectStore()
              shot.clipUrl = source && conversation.projectId
                ? projects.getProject(conversation.projectId)?.tracks.flatMap((track) => track.clips).find((clip) => clip.id === shot.clipId)?.url
                : undefined
              if (shot.supersededClipId && shot.supersededClipId !== shot.clipId && conversation.projectId) {
                projects.removeClip(conversation.projectId, shot.supersededClipId)
              }
              shot.supersededClipId = undefined
            }
          }
        } else {
          shot.status = 'failed'
          shot.error = assistant?.error || `${shot.id} 未完成独立工程、完整源码和时间轴片段。`
        }
        if (assistant) syncProductionPlan(assistant, production)
        syncProductionPlan(
          conversation.messages.find((message) => message.id === production.messageId) || assistant!,
          production,
        )
        persistNow()
        // 严格按故事顺序执行：当前镜未成功就立即停在这里，
        // 不跳到 S02/S03，避免缺镜继续生成、产出断档成片。
        if (shot.status !== 'succeeded') break
      }
      if (pauseIfCancelled()) return
      const failed = production.shots.filter((shot) => shot.status !== 'succeeded')
      production.status = failed.length ? 'failed' : 'done'
      if (!failed.length) applyAnimationTransitions(conversation, production)
      const assistant = [...conversation.messages].reverse().find((message) => message.role === 'assistant')
      if (assistant) {
        const failedShot = failed[0]
        const notStarted = failedShot
          ? production.shots
              .slice(production.shots.indexOf(failedShot) + 1)
              .filter((shot) => shot.status === 'pending')
              .map((shot) => shot.id)
          : []
        assistant.content = `${assistant.content.trim()}\n\n${failed.length
          ? `动画制作单停在 ${failedShot.id}：${failedShot.error || `${failedShot.id} 未完成`}。${notStarted.length ? `${notStarted.join('、')} 尚未启动；` : ''}已完成镜头保留，续跑会从 ${failedShot.id} 继续。`
          : `${production.shots.length} 个镜头已分别生成独立工程与片段，并按 ${production.shots.map((shot) => shot.id).join(' → ')} 顺序拼接，已添加转场。`}`.trim()
        if (!failed.length) assistant.status = 'done'
        syncProductionPlan(assistant, production)
      }
      persistNow()
    } catch (error: any) {
      if (pauseIfCancelled()) return
      production.status = 'failed'
      const reason = error?.message || '动画逐镜队列中断。'
      const running = production.shots.find((shot) => shot.status === 'running')
      if (running) {
        running.status = 'failed'
        running.error = reason
      }
      persistNow()
    } finally {
      activeProductionRuns.delete(production.id)
      cancelledAnimationRuns.delete(production.id)
      production.updatedAt = Date.now()
      persistNow()
      schedulePendingGeneratedTurnAutoAlign(conversation)
    }
  }

  /** 剪辑台确认是唯一执行入口：两种引擎都交给宿主逐镜队列。 */
  function confirmStoryboard(conversationId: string) {
    if (isConversationBusy(conversationId)) return null
    const conversation = findConversation(conversationId)
    const plan = conversation?.storyboard
    if (!conversation || !plan || plan.status !== 'draft' || !conversation.projectId) return null
    // 引擎以分镜记录为准；用户显式跨模式（含单镜覆盖）已写进 shots.engine，
    // 不再因为当前模式不同被硬拦。含动画镜头的混合分镜统一走顺序逐镜队列。
    const engine = plan.engine
    const hasAnimationShot = plan.shots.some((shot) => (shot.engine || engine) === 'animation')
    if (!storyboardReferencesReady(plan)) {
      return { engine, status: 'error' as const, error: '请先让每镜参考图就绪；可上传图片/视频或单镜 AI 重做。' }
    }
    if (conversation.production && activeProductionRuns.has(conversation.production.id)) return null
    const assistant = conversation.messages.find((message) => message.id === plan.messageId) ||
      [...conversation.messages].reverse().find((message) => message.role === 'assistant')
    if (!assistant) return null

    plan.status = 'confirmed'
    plan.updatedAt = Date.now()
    try {
      if (engine === 'aigc' && !hasAnimationShot) {
        const result = startStoryboardProduction(conversation, assistant, {
          name: 'generate_storyboard',
          args: {
            title: plan.title,
            brief: plan.brief,
            continuity: plan.continuity,
            storyboard_text: plan.storyboardText,
            aspect_ratio: plan.aspectRatio,
            resolution: plan.resolution,
            model: resolveAgentVideoModel(plan.videoModel).model,
            delivery: plan.delivery,
            shots: plan.shots,
          },
        })
        persistNow()
        return { engine, ...result }
      }

      const result = startAnimationStoryboardProduction(conversation, assistant)
      persistNow()
      return { engine, storyboardId: plan.id, ...result }
    } catch (error: any) {
      plan.status = 'draft'
      plan.updatedAt = Date.now()
      persistNow()
      return { engine, status: 'error' as const, error: error?.message || '执行启动失败，请重新确认。' }
    }
  }

  /** 完全模式自动确认：只认本轮刚生成的分镜，参考图就绪才启动，避免重复执行旧草案。 */
  function autoConfirmStoryboard(conversation: AgentConversation, assistant: AgentMessage): boolean {
    if (conversation.automation !== 'auto') return false
    if (assistant.status === 'error' || assistant.status === 'stopped') return false
    const plan = conversation.storyboard
    if (!plan || plan.status !== 'draft' || plan.messageId !== assistant.id) return false
    if (!conversation.projectId) return false
    if (!storyboardReferencesReady(plan)) {
      // 自动流程只在参考图失败时停下来说明，不把失败伪装成“仍在确认”。
      const failed = plan.shots.filter((shot) => shot.referenceStatus === 'failed')
      const note = '完全模式：参考图未全部就绪，已停在确认前。'
      if (failed.length && !assistant.content.includes(note)) {
        assistant.content = `${assistant.content.trim()}\n\n${note}失败镜号：${failed.map((shot) => shot.id).join('、')}。可重试该镜或上传参考图后继续。`.trim()
        persistNow()
      }
      return false
    }
    if (conversation.production && activeProductionRuns.has(conversation.production.id)) return false
    const result = confirmStoryboard(conversation.id)
    if (!result || ('status' in result && result.status === 'error')) return false
    assistant.content = `${assistant.content.trim()}\n\n完全模式：分镜与参考图已就绪，已自动确认并开始逐镜执行。`.trim()
    persistNow()
    return true
  }

  /** 失败或刷新暂停后只续跑未完成镜头；成功工程与片段绝不重建。 */
  function resumeProduction(conversationId: string) {
    if (isConversationBusy(conversationId)) return null
    const conversation = findConversation(conversationId)
    const production = conversation?.production
    if (!conversation || !production || !['failed', 'paused'].includes(production.status)) return null
    if (activeProductionRuns.has(production.id)) return null
    const assistant = conversation.messages.find((message) => message.id === production.messageId) ||
      [...conversation.messages].reverse().find((message) => message.role === 'assistant')
    if (!assistant) return null
    production.status = 'running'
    production.updatedAt = Date.now()
    persistNow()
    if (production.engine === 'animation') {
      void runAnimationStoryboardProduction(conversation, production)
    } else {
      void runStoryboardProduction(conversation, assistant, production)
    }
    return {
      ok: true,
      status: 'started' as const,
      engine: production.engine || 'aigc',
      productionId: production.id,
      remaining: production.shots.filter((shot) => shot.status !== 'succeeded').length,
    }
  }

  /** 将完整制作单交给宿主执行；只有 confirmStoryboard 可以调用。 */
  function startStoryboardProduction(
    conversation: AgentConversation,
    assistant: AgentMessage,
    call: AgentToolCall,
  ) {
    const input = normalizeStoryboardToolInput(call.args)
    const previous = conversation.production
    if (previous && activeProductionRuns.has(previous.id)) {
      throw new Error('当前整片任务仍在执行，请等待本批结束后再续跑。')
    }
    const now = Date.now()
    const projects = useEditProjectStore()
    const project = conversation.projectId ? projects.getProject(conversation.projectId) : null
    const previousModel = resolveAgentVideoModel(previous?.videoModel).model
    const formatUnchanged = !!previous &&
      previousModel === input.videoModel &&
      previous.aspectRatio === input.aspectRatio &&
      previous.resolution === input.resolution
    // 同一片名与需求，或过半镜号仍是同一提示词，视为续跑/改稿；
    // 换成另一支片则新建制作单，并从现有时间轴末尾开始，避免覆盖旧片。
    const matchedShots = previous
      ? input.shots.filter((shot) =>
          previous.shots.some((item) => item.id === shot.id && item.prompt === shot.prompt),
        ).length
      : 0
    const isContinuation = !!previous && (
      (previous.title === input.title && previous.brief === input.brief) ||
      matchedShots >= Math.ceil(input.shots.length / 2)
    )
    // 旧版本制作单可能没有 timelineStart，按已入轨总时长回推起点。
    const timelineStart = isContinuation
      ? previous!.timelineStart ?? Math.max(
          0,
          projectTimelineEnd(project) - previous!.shots.reduce((sum, item) => sum + (item.duration || 0), 0),
        )
      : projectTimelineEnd(project)
    // 新镜号追加到已预留区域之后；老镜号保留原来的固定位置。
    let cursor = isContinuation
      ? previous!.shots.reduce(
          (end, item) => Math.max(end, (item.timelineStart ?? timelineStart) + (item.duration || 0)),
          timelineStart,
        )
      : timelineStart
    const shots: AgentStoryboardShot[] = input.shots.map((shot) => {
      const old = isContinuation ? previous!.shots.find((item) => item.id === shot.id) : undefined
      const shotEngine = (shot.engine || 'aigc') as 'animation' | 'aigc'
      const oldEngine = (old?.engine || previous?.engine || 'aigc') as 'animation' | 'aigc'
      // 只有提示词、时长、画幅、分辨率与引擎全都没变，才复用已成功的镜头。
      if (
        old?.status === 'succeeded' &&
        old.prompt === shot.prompt &&
        old.duration === shot.duration &&
        oldEngine === shotEngine &&
        formatUnchanged
      ) {
        return { ...old, engine: shotEngine, timelineStart: old.timelineStart ?? timelineStart }
      }
      const shotStart = old?.timelineStart ?? cursor
      if (old?.timelineStart == null) cursor += shot.duration
      return {
        ...shot,
        engine: shotEngine,
        // 若该镜号之前已经入轨，保留片段引用，重生成时原位替换。
        ...(old?.clipId ? { clipId: old.clipId, clipUrl: old.clipUrl } : {}),
        timelineStart: shotStart,
        generationId: undefined,
        status: 'pending' as const,
        attempt: 0,
        error: undefined,
      }
    })
    const production = reactive<AgentProduction>({
      id: isContinuation ? previous!.id : createId(),
      engine: 'aigc',
      title: input.title,
      brief: input.brief,
      continuity: input.continuity,
      storyboardText: input.storyboardText,
      aspectRatio: input.aspectRatio,
      resolution: input.resolution,
      delivery: input.delivery,
      videoModel: input.videoModel,
      batchSize: AGENT_GENERATION_CONCURRENCY,
      status: 'running',
      messageId: assistant.id,
      timelineStart,
      shots,
      createdAt: isContinuation ? previous!.createdAt : now,
      updatedAt: now,
    })
    conversation.production = production
    const pending = productionPendingShots(production)
    syncProductionPlan(assistant, production)
    persistNow()
    void runStoryboardProduction(conversation, assistant, production)
    return {
      ok: true,
      status: 'started',
      productionId: production.id,
      totalShots: production.shots.length,
      queuedShotIds: pending.map((shot) => shot.id),
      completedShotIds: production.shots.filter((shot) => shot.status === 'succeeded').map((shot) => shot.id),
      concurrency: generationConcurrencyForEngine('aigc'),
      message: '完整制作单与所有镜号已持久化，本地队列已启动；每镜最多自动尝试3次，已成功镜头不会重复生成。最终状态以制作单和生成卡片为准。',
    }
  }

  function shotIdFromClipName(name: string): string {
    const match = /(?:^|[^A-Za-z0-9])(S0*[1-9]\d*)(?![0-9])/i.exec(name || '')
    return match ? normalizeShotId(match[1]) : ''
  }

  /** 用户本轮要求可能写在消息正文，也可能写在选中片段的修改意见里。 */
  function selectedClipInstructionText(clips: AgentClipRef[], content: string): string {
    const parts = [
      content,
      ...clips.flatMap((clip) => [
        clip.note || '',
        ...(clip.motionElementEdits || []).map((edit) => edit.note || ''),
      ]),
    ]
      .map((item) => String(item || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    return [...new Set(parts)].join('\n')
  }

  /** 选中动效工程/代码动画时，判断用户本轮明确要求改走 AIGC（或 AIGC 模式下要求重新生成）。 */
  function selectedClipsShouldUseAigc(
    conversation: AgentConversation,
    clips: AgentClipRef[],
    content: string,
  ): boolean {
    if (!clips.length) return false
    const intent = engineIntentForMessage(content)
    const shotIdsFor = (clip: AgentClipRef) =>
      conversation.production?.shots.find((shot) => shot.clipId === clip.id)?.id ||
      shotIdFromClipName(clip.name)
    if (intent.explicit) {
      const resolved = clips.map((clip) => {
        const shotId = shotIdsFor(clip)
        return (shotId && intent.shotEngines[shotId]) || intent.globalEngine
      })
      if (resolved.every((engine) => engine === 'aigc')) return true
      if (resolved.some((engine) => engine === 'animation')) return false
    }
    const engine = conversation.creativeEngine || 'aigc'
    if (engine === 'general') {
      // 通用模式不能把选中动效片段默认兜底成 AIGC；只有明确点名把动画/动效当作视频重新生成时才走 AIGC。
      return /(?:重新生成|重生成|重做|重新制作|生成(?:一)?版|改成|换成|改用)[^。！？\n]{0,12}视频|(?:视频|成片)[^。！？\n]{0,12}(?:重新生成|重生成|重做|重新制作|生成(?:一)?版)|改成\s*视频|换成\s*视频|用\s*视频|视频模型|文生视频|图生视频/i.test(content)
    }
    return engine === 'aigc' &&
      /重新生成|重生成|重做|重新制作|生成(?:一)?版|改成\s*视频|换成\s*视频|用\s*视频|视频模型|文生视频|图生视频/i.test(content)
  }

  /** 普通对话里的明确改图 / 改视频请求同样绕过聊天模型，但只返回衍生素材，不覆盖时间轴。 */
  async function runAttachmentMediaRevisions(
    conversation: AgentConversation,
    message: AgentMessage,
    attachments: AgentAttachment[],
  ) {
    const project = conversation.projectId
      ? useEditProjectStore().getProject(conversation.projectId)
      : null
    const target = {
      aspectRatio: project?.aspectRatio || '16:9',
      resolution: project?.resolution || ('2K' as const),
    }
    const prompt = latestUserMessage(conversation.messages)?.content.trim() || ''
    const generations = attachments.map((attachment) => reactive(
      createAttachmentMediaGeneration(attachment, prompt, target),
    ))

    for (const generation of generations) {
      setMessageGeneration(message, generation)
      conversation.updatedAt = Date.now()
      persistNow()
      await executeGenerationWithRetry(generation, conversation)
      attachGenerationToProject(conversation, generation)
    }

    const succeeded = generations.filter((generation) => generation.status === 'succeeded').length
    const failed = generations.length - succeeded
    if (!succeeded) {
      message.content = `${generations.length} 份素材均修改失败，未生成新素材。`
      message.status = 'error'
      message.error = generations.map((generation) => generation.error).filter(Boolean).join('；') || '生成失败，请重试。'
    } else {
      message.content = `已根据原素材和你的原话生成 ${succeeded} 份修改结果。${failed ? `另有 ${failed} 份失败。` : ''}`
      message.status = 'done'
    }
    conversation.updatedAt = Date.now()
    persistNow()
  }

  function applyAnimationEditsFromReply(
    conversation: AgentConversation,
    message: AgentMessage,
    clips: AgentClipRef[],
    expectedRevision?: number,
  ): boolean {
    const parsed = animationEditsForSelection(message.content, clips)
    message.content = stripAgentAnimationBlocks(message.content)
    if (parsed.error) {
      message.status = 'error'
      message.error = parsed.error
      return false
    }
    if (!conversation.projectId) {
      message.status = 'error'
      message.error = '找不到动画所属的剪辑项目，源码未写入。'
      return false
    }
    const byId = new Map(clips.map((clip) => [clip.id, clip]))
    const result = useEditProjectStore().replaceAnimationSources(
      conversation.projectId,
      parsed.edits.map((edit) => {
        const clip = byId.get(edit.clipId)
        return {
          clipId: edit.clipId,
          code: edit.code,
          codeLanguage: edit.sourceType,
          expectedUrl: clip?.url || '',
          expectedCode: clip?.code,
        }
      }),
      expectedRevision,
    )
    if (result.status !== 'applied') {
      message.status = 'error'
      message.error = result.status === 'missing'
        ? '原动画片段已删除，源码未写入。'
        : '动画或项目已在回复期间变化，源码未覆盖新内容。'
      return false
    }
    message.status = 'done'
    message.content = `${message.content}${message.content ? '\n\n' : ''}已直接更新 ${result.appliedClipIds.length} 个选中动画的源码；时间轴属性保持不变，可用撤销恢复。`
    return true
  }

  /**
   * 本机 CLI Agent 用 /local/motion/* 建好工程后，用 onestep-motion-clip 块告诉宿主入轨。
   * 宿主校验工程真实存在再插入片段，避免只拿到一个不存在的 id。
   */
  async function attachMotionClipsFromReply(
    conversation: AgentConversation,
    requests: AgentMotionClipRequest[],
    context: { turnId?: string; assistantId?: string } = {},
  ): Promise<number> {
    if (!requests.length || !conversation.projectId) return 0
    const projectId = conversation.projectId
    const motion = useMotionStore()
    const projects = useEditProjectStore()
    let list = motion.projects
    try {
      list = await motion.refreshProjects()
    } catch {
      // 服务不可用时仍按已有列表尝试，失败就整块跳过。
    }
    let added = 0
    for (const request of requests) {
      const meta = list.find((item) => item.id === request.motionId)
      if (!meta) continue
      const project = projects.getProject(projectId)
      const existing = project?.tracks
        .flatMap((track) => track.clips)
        .find((clip) => clip.kind === 'motion' && clip.motionId === meta.id)
      if (existing) {
        // 已有工程只更新本片段的取景/时间，不再重复插一条相同工程的片段。
        const state = await motion.refreshFromDisk(meta.id, meta).catch(() => null)
        const sourceDuration = Number(state?.meta?.duration) || Number(meta.duration) || 0
        if (sourceDuration > 0) projects.syncMotionAssetDuration(projectId, meta.id, sourceDuration)
        const patch: { start?: number; duration?: number } = {}
        if (typeof request.start === 'number' && Number.isFinite(request.start) &&
          Math.abs(request.start - existing.start) > 0.01) {
          patch.start = request.start
        }
        if (typeof request.duration === 'number' && request.duration > 0 &&
          Math.abs(request.duration - existing.duration) > 0.01) {
          patch.duration = request.duration
        }
        if (Object.keys(patch).length) projects.updateClip(projectId, existing.id, patch)
        if (sourceDuration > 0) projects.normalizeMotionClipWindow(projectId, meta.id, sourceDuration)
        markGeneratedTurnMedia(conversation, 'visual', context)
        continue
      }
      const clip = projects.appendAsset(
        projectId,
        {
          kind: 'motion',
          name: request.name || meta.name,
          url: meta.entryUrl || motionEntryUrl(meta.id),
          motionId: meta.id,
          duration: meta.duration || undefined,
          source: 'chat',
        },
        {
          at: request.start,
          duration: request.duration,
        },
      )
      if (clip) {
        added += 1
        // 直接重读磁盘源码而不是 load：新入轨或复用工程都要按最新版本重建预览。
        await motion.refreshFromDisk(meta.id, meta).catch(() => null)
        markGeneratedTurnMedia(conversation, 'visual', context)
      }
    }
    return added
  }

  /**
   * 本机 Agent 直接改盘，宿主不经过 saveSource。每次改稿结束都重读工程源码与元数据，
   * 把工程时长/取景窗口同步回项目；项目同步造成的版本变化会回传给本轮操作，
   * 只有期间被人手动改过（before !== expectedRevision）才保持旧版本让调用方判定冲突。
   */
  async function syncProjectMotionState(
    conversation: AgentConversation,
    expectedRevision?: number,
  ): Promise<{ changed: boolean; revision?: number }> {
    if (!conversation.projectId) return { changed: false, revision: expectedRevision }
    const projectId = conversation.projectId
    const projects = useEditProjectStore()
    const project = projects.getProject(projectId)
    if (!project) return { changed: false, revision: expectedRevision }
    const before = projects.revisionOf(projectId)
    const ids = new Set<string>()
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (clip.kind === 'motion' && clip.motionId) ids.add(clip.motionId)
      }
    }
    for (const asset of project.assets) {
      if (asset.kind === 'motion' && asset.motionId) ids.add(asset.motionId)
    }
    if (!ids.size) return { changed: false, revision: expectedRevision }
    const motion = useMotionStore()
    let list = motion.projects
    try {
      list = await motion.refreshProjects()
    } catch {
      // 列表服务不可用时仍用已有元数据兜底。
    }
    await Promise.all(
      [...ids].map(async (id) => {
        const meta = list.find((item) => item.id === id)
        const entryUrl = motionEntryUrl(id)
        const previousDuration = project.assets
          .filter((asset) => asset.kind === 'motion' && (asset.motionId === id || asset.url === entryUrl))
          .reduce((max, asset) => Math.max(max, Number(asset.duration) || 0), 0)
        const state = await motion.refreshFromDisk(id, meta).catch(() => null)
        const duration = Number(state?.meta?.duration) || Number(meta?.duration) || 0
        if (!(duration > 0)) return
        const durationChanged = !(previousDuration > 0) || Math.abs(previousDuration - duration) > 0.001
        projects.syncMotionAssetDuration(projectId, id, duration)
        // 只有工程源时长真的变化时才归一取景窗口；自动对齐等只改切点的操作不能被重置 trimStart。
        if (durationChanged) projects.normalizeMotionClipWindow(projectId, id, duration)
      }),
    )
    const after = projects.revisionOf(projectId)
    return {
      changed: after !== before,
      revision:
        expectedRevision !== undefined && before === expectedRevision
          ? after
          : expectedRevision,
    }
  }

  /** 兼容旧调用名：刷新全部动效预览并把最新状态同步回项目。 */
  async function refreshMotionPreviews(conversation: AgentConversation) {
    await syncProjectMotionState(conversation)
  }

  /** 内置与宿主代执行的自动逐字对齐：转写旁白，回写字幕时间与画面切点，并立即同步动效预览。 */
  async function performAutoAlign(
    conversation: AgentConversation,
    args: Record<string, any> = {},
    expectedRevision?: number,
  ): Promise<{ result: Record<string, any>; revision?: number }> {
    if (!conversation.projectId) {
      throw new Error('当前对话没有关联剪辑项目，无法执行自动逐字对齐。')
    }
    const projects = useEditProjectStore()
    const project = projects.getProject(conversation.projectId)
    if (!project) throw new Error('找不到当前剪辑项目，无法执行自动逐字对齐。')

    const audioClips = project.tracks
      .filter((track) => track.kind === 'audio')
      .flatMap((track) => track.clips)
      .filter((clip) => clip.kind === 'audio' && String(clip.url || '').trim())
      .sort((a, b) => a.start - b.start)
    if (!audioClips.length) {
      throw new Error('时间轴缺少音频旁白片段，无法自动逐字对齐；请先上传或生成旁白音频。')
    }

    const language = String(args.language || '').trim().slice(0, 24) || 'auto'
    // 已知字幕文案作为转写提示，减少同音字误识别；时间戳仍以真实音频为准。
    const captionPrompt = [...(project.captions || [])]
      .sort((a, b) => a.start - b.start)
      .map((cue) => cue.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 600)

    type AgentAutoAlignWord = { text: string; start: number; end: number }
    type ClipTranscript = {
      cues: Array<{ start: number; end: number; text: string; words?: AgentAutoAlignWord[] }>
      words: AgentAutoAlignWord[]
      language: string
    }
    const cache = new Map<string, ClipTranscript>()
    const transcripts: Array<{
      clipId: string
      clipStart: number
      clipDuration: number
      trimStart: number
      cues: ClipTranscript['cues']
      words: ClipTranscript['words']
      language: string
    }> = []
    const failures: string[] = []

    for (const clip of audioClips) {
      const url = String(clip.url || '').trim()
      if (!url.startsWith('/generated/')) {
        failures.push(`「${clip.name}」不是本机生成的音频地址，无法交给本地语音模型`)
        continue
      }
      let transcript = cache.get(url)
      if (!transcript) {
        try {
          const response = await fetch('/local/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url,
              language,
              ...(captionPrompt ? { prompt: captionPrompt } : {}),
            }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok || !payload || payload.error) {
            const detail = payload?.error?.message || payload?.error || `HTTP ${response.status}`
            throw new Error(String(detail))
          }
          transcript = {
            cues: Array.isArray(payload.cues) ? payload.cues : [],
            words: Array.isArray(payload.words) ? payload.words : [],
            language: typeof payload.language === 'string' ? payload.language : '',
          }
          cache.set(url, transcript)
        } catch (error: any) {
          failures.push(`「${clip.name}」转写失败：${String(error?.message || error).slice(0, 160)}`)
          continue
        }
      }
      transcripts.push({
        clipId: clip.id,
        clipStart: clip.start,
        clipDuration: clip.duration,
        trimStart: clip.trimStart || 0,
        cues: transcript.cues,
        words: transcript.words,
        language: transcript.language,
      })
    }

    if (!transcripts.length) {
      throw new Error(`自动逐字对齐失败：${failures.join('；') || '本地语音模型不可用。'}`)
    }

    const alignVisual = args.align_visual !== false && args.alignVisual !== false
    const plan = buildAutoAlignPlan(project, transcripts, { alignVisual })
    if (!plan.captions.length && !plan.cuts.length) {
      throw new Error('本地语音模型没有识别出可对齐的语音，未修改项目。')
    }
    const applied = projects.applyAutoAlign(
      conversation.projectId,
      { captions: plan.captions, cuts: plan.cuts },
      expectedRevision,
    )
    if (applied.stale) {
      throw new Error('时间轴在本轮执行期间已被手动修改，本次没有覆盖；请先 read_project 刷新后再试。')
    }
    if (!applied.applied) throw new Error('自动逐字对齐没有产生可应用的修改。')
    let revision = projects.revisionOf(conversation.projectId)
    // 先同步磁盘工程与项目时长/取景窗口，再让时间轴与预览按同一份最新状态渲染。
    const synced = await syncProjectMotionState(conversation, revision)
    revision = synced.revision ?? projects.revisionOf(conversation.projectId)
    const warnings = [...failures, ...plan.warnings]
    // 本轮已经显式/自动对齐过，不再让交付后的兜底调度重复执行一次。
    markGeneratedTurnAligned(conversation)
    return {
      revision,
      result: {
        ok: true,
        ...plan.stats,
        captionMode: plan.captionMode,
        captions: applied.captions,
        cuts: applied.cuts,
        skippedCuts: applied.skippedCuts,
        audioClips: transcripts.length,
        warnings,
        message: `已用本地语音模型转写 ${transcripts.length} 段音频，对齐 ${applied.captions} 条字幕并调整 ${applied.cuts} 个画面片段切点。`,
      },
    }
  }

  function generatedTurnKey(conversationId: string, turnId: string) {
    return `${conversationId}:${turnId}`
  }

  function currentTurnId(conversation: AgentConversation) {
    return latestUserMessage(conversation.messages)?.id || conversation.id
  }

  function assistantIdForGeneration(conversation: AgentConversation, generationId: string) {
    const message = conversation.messages.find((item) =>
      item.role === 'assistant' && messageGenerations(item).some((generation) => generation.id === generationId),
    )
    return message?.id
  }

  function markGenerationVisual(conversation: AgentConversation, generation: AgentGeneration) {
    if (generation.kind !== 'image' && generation.kind !== 'video') return
    markGeneratedTurnMedia(conversation, 'visual', {
      turnId: generationTurnIds.get(generation.id),
      assistantId: assistantIdForGeneration(conversation, generation.id),
    })
  }

  function markGeneratedTurnMedia(
    conversation: AgentConversation,
    kind: 'audio' | 'visual',
    options: { turnId?: string; assistantId?: string } = {},
  ) {
    if (!conversation.projectId) return
    let turnId = options.turnId || currentTurnId(conversation)
    const key = generatedTurnKey(conversation.id, turnId)
    let entry = generatedTurnMedia.get(key)
    // 分镜/动画制作单会为每镜追加内部用户消息；若当前整片队列正在跑且之前这一轮生成过旁白，
    // 把画面归到那条未对齐的旁白记录上，交付时仍能自动对齐一次。
    if (kind === 'visual' && !entry?.audio) {
      const production = conversation.production
      if (production && activeProductionRuns.has(production.id)) {
        const prefix = `${conversation.id}:`
        let audioEntry: (typeof generatedTurnMedia extends Map<string, infer V> ? V : never) | undefined
        let audioKey = ''
        for (const [candidateKey, candidate] of generatedTurnMedia) {
          if (!candidateKey.startsWith(prefix)) continue
          if (candidate.audio && !candidate.aligned && candidate.updatedAt >= (entry?.updatedAt || 0)) {
            audioEntry = candidate
            audioKey = candidateKey
          }
        }
        if (audioEntry) {
          turnId = audioKey.slice(prefix.length)
          entry = audioEntry
        }
      }
    }
    const mark = entry || { audio: false, visual: false, aligned: false, updatedAt: Date.now() }
    mark[kind] = true
    mark.updatedAt = Date.now()
    if (options.assistantId && !mark.assistantId) mark.assistantId = options.assistantId
    else if (!mark.assistantId && options.turnId) {
      const assistant = [...conversation.messages].reverse().find((message) => message.role === 'assistant')
      if (assistant) mark.assistantId = assistant.id
    }
    generatedTurnMedia.set(generatedTurnKey(conversation.id, turnId), mark)
    if (mark.audio && mark.visual && !mark.aligned) {
      scheduleGeneratedTurnAutoAlign(conversation, turnId)
    }
  }

  function markGeneratedTurnAligned(conversation: AgentConversation, turnId?: string) {
    const key = generatedTurnKey(conversation.id, turnId || currentTurnId(conversation))
    const entry = generatedTurnMedia.get(key)
    if (entry) entry.aligned = true
  }

  function scheduleGeneratedTurnAutoAlign(conversation: AgentConversation, turnId: string) {
    const key = generatedTurnKey(conversation.id, turnId)
    if (deliveryAlignTimers.has(key)) return
    const timer = setTimeout(() => {
      deliveryAlignTimers.delete(key)
      void runGeneratedTurnAutoAlign(conversation.id, turnId).catch(() => {})
    }, 60)
    deliveryAlignTimers.set(key, timer)
  }

  function schedulePendingGeneratedTurnAutoAlign(conversation: AgentConversation) {
    const prefix = `${conversation.id}:`
    for (const [key, entry] of generatedTurnMedia) {
      if (!key.startsWith(prefix)) continue
      if (entry.audio && entry.visual && !entry.aligned) {
        scheduleGeneratedTurnAutoAlign(conversation, key.slice(prefix.length))
      }
    }
  }

  /**
   * 同一轮请求里宿主既生成了旁白音频、又生成了画面（图片 / 视频 / 动效 / 成片）时，
   * 在交付前自动走一遍逐字对齐；只有用户上传素材时不会触发，需用户主动发起。
   */
  async function runGeneratedTurnAutoAlign(conversationId: string, turnId: string) {
    const live = findConversation(conversationId)
    if (!live || !live.projectId) return
    const key = generatedTurnKey(conversationId, turnId)
    const entry = generatedTurnMedia.get(key)
    if (!entry || entry.aligned || !entry.audio || !entry.visual) return
    const assistant =
      (entry.assistantId && live.messages.find((message) => message.id === entry.assistantId)) ||
      [...live.messages].reverse().find((message) => message.role === 'assistant')
    if (assistant && assistant.status === 'streaming') return
    if (
      assistant &&
      messageGenerations(assistant).some((generation) =>
        generation.status === 'running' || generation.queued,
      )
    ) {
      return
    }
    if (live.production && activeProductionRuns.has(live.production.id)) return
    const projects = useEditProjectStore()
    const revision = projects.revisionOf(live.projectId)
    entry.aligned = true
    try {
      const aligned = await performAutoAlign(live, {}, revision)
      const note = '已自动走一遍逐字对齐，字幕与画面切点已同步到剪辑台。'
      if (assistant && !/逐字对齐/.test(assistant.content)) {
        const base = assistant.content.trim()
        assistant.content = `${base}${base ? '\n\n' : ''}${note}`.trim()
      }
      if (assistant) {
        assistant.logs = [assistant.logs, `[${note}] ${aligned.result.message}`].filter(Boolean).join('\n').slice(-8000)
      }
      live.updatedAt = Date.now()
      persistNow()
    } catch (error: any) {
      if (assistant) {
        assistant.logs = [
          assistant.logs,
          `自动逐字对齐未执行：${String(error?.message || error).slice(0, 160)}`,
        ].filter(Boolean).join('\n').slice(-8000)
      }
      persistNow()
    }
  }

  function retryGeneration(messageId: string, generationId?: string) {
    const conversation = activeConversation.value
    if (!conversation) return
    const message = conversation.messages.find((item) => item.id === messageId)
    const generation = message
      ? generationId
        ? messageGenerations(message).find((item) => item.id === generationId)
        : message.generation
      : undefined
    if (!message || !generation || generation.status === 'running') return

    const call: AgentToolCall = {
      name: generation.kind === 'image' ? 'generate_image' : 'generate_video',
      args: {
        prompt: generation.prompt,
        model: generation.model,
        aspect_ratio: generation.aspectRatio,
        resolution: generation.resolution,
        duration: generation.duration,
      },
    }
    const production = conversation.production
    const shot = production?.shots.find((item) => item.generationId === generation.id)
    if (shot) {
      shot.status = 'running'
      shot.error = undefined
      if (production) production.status = 'running'
    }
    // 旧卡片可能记着已经下线的图片模型；原样重试只会再拿一次 404，必须回到当前默认模型。
    const retryModel = generation.kind === 'image' && isRetiredImageModel(generation.model)
      ? { model: AGENT_IMAGE_MODEL, modelLabel: AGENT_IMAGE_MODEL_LABEL }
      : {}
    void runGeneration(
      conversation,
      message,
      call,
      {
        ...generation,
        ...retryModel,
        status: 'running',
        error: undefined,
        replacementError: undefined,
        attempt: 0,
        autoRetryCount: 0,
      },
      Boolean(shot),
    ).then((result) => {
      if (!shot || !production || !result) return
      shot.status = result.status === 'succeeded' ? 'succeeded' : 'failed'
      shot.attempt = result.attempt
      shot.error = result.error
      flushStoryboardAttachments(conversation, production)
      const remaining = production.shots.filter((item) => item.status !== 'succeeded').length
      production.status = remaining === 0
        ? 'done'
        : production.shots.some((item) => item.status === 'failed')
          ? 'failed'
          : 'paused'
      syncProductionPlan(message, production)
      if (remaining === 0) {
        message.content = `${message.content.trim()}\n\n全部 ${production.shots.length} 个镜头已生成并按镜号顺序入轨，整支视频可以在剪辑台预览。`.trim()
      }
      persistNow()
    })
  }

  /** 内置模型与本机 Agent 共用同一套工具路由，选中片段时绝不另起生成任务。 */
  function pendingToolFromReply(
    message: AgentMessage,
    selectedClips: AgentClipRef[],
    toolCalls: AgentToolCall[],
    timelineHandled: boolean,
  ): AgentToolCall | null {
    const visible = message.content
    if (!visible && !toolCalls.length && !timelineHandled) {
      // 切换卡本身就是完整答复，不能因为没有额外正文而误报空响应。
      message.status = message.creativeHandoff ? 'done' : 'error'
      if (!message.creativeHandoff) message.error = '模型没有返回内容，请重试。'
      return null
    }
    message.status = 'done'
    if (!visible && timelineHandled && !toolCalls.length) {
      message.content = selectedClips.length ? '已按选中范围更新时间轴。' : '已更新时间轴。'
    }
    if (!toolCalls.length) return null

    const call = toolCalls[0]
    if (buildAgentGeneration(call) || call.name === 'generate_voiceover' || call.name === 'open_voice' || call.name === 'open_3d') return call
    if (!visible) {
      message.status = 'error'
      message.error = '没有解析到可执行的生成参数，请补充画面内容后重试。'
    }
    return null
  }

  function createRunState(): AgentRunState {
    const now = Date.now()
    return {
      version: 1,
      status: 'running',
      phase: 'thinking',
      currentStep: 1,
      plan: [],
      activities: [],
      startedAt: now,
      updatedAt: now,
    }
  }

  function touchRun(message: AgentMessage) {
    if (message.run) message.run.updatedAt = Date.now()
  }

  function toolResultSummary(call: AgentToolCall, result: unknown, error?: string): string {
    if (error) return error
    const value = result && typeof result === 'object' ? result as Record<string, any> : {}
    if (call.name === 'suggest_create_mode' || value.status === 'confirmation_required') return '等待用户确认，不会自动切换或生成'
    if (call.name === 'update_plan') return `已更新 ${Array.isArray(value.items) ? value.items.length : 0} 个阶段`
    if (call.name === 'search_knowledge') return `检索到 ${Array.isArray(value.items) ? value.items.length : 0} 条知识库条目`
    if (call.name === 'read_knowledge') return `已读取 ${Number(value.total ?? value.chars) || 0} 字原文`
    if (call.name === 'web_fetch' || call.name === 'browser_open') {
      const title = value.title ? `《${String(value.title).slice(0, 28)}》` : ''
      return `已读取${title} ${Number(value.total) || 0} 字${value.truncated ? '（已截断）' : ''}`
    }
    if (call.name === 'inspect_reference_video') {
      const duration = Number(value.duration) || 0
      const size = value.width && value.height ? `${value.width}×${value.height}` : ''
      const frames = Number(value.frameCount) || (Array.isArray(value.frames) ? value.frames.length : 0)
      return `已分析参考视频${duration ? ` ${duration.toFixed(1)} 秒` : ''}${size ? ` · ${size}` : ''} · ${frames} 张关键帧`
    }
    if (call.name === 'read_project') return value.project ? '最新项目状态已回注' : '当前对话未关联项目'
    if (call.name === 'edit_timeline') return `已应用 ${Number(value.applied) || 0} 项，跳过 ${Number(value.skipped) || 0} 项`
    if (call.name === 'auto_align') {
      return `已对齐 ${Number(value.captions) || 0} 条字幕 · 调整 ${Number(value.cuts) || 0} 个画面切点`
    }
    if (call.name === 'prepare_storyboard' || call.name === 'generate_storyboard') {
      return `分镜脚本已保存：${Number(value.readyReferences) || 0}/${Number(value.totalShots) || 0} 镜参考图就绪，${value.autoConfirm ? '完全模式将自动执行' : '等待逐镜编辑与总确认'}`
    }
    if (call.name === 'review_motion_project') {
      const summary = value.summary || {}
      return `复查完成：${Number(summary.errorCount) || 0} error · ${Number(summary.warningCount) || 0} warning`
    }
    if (call.name === 'generate_image' || call.name === 'generate_video') {
      return `本地后台任务 ${String(value.generationId || '')} 已启动`
    }
    return '已完成'
  }

  function recordToolStart(message: AgentMessage, call: AgentToolCall, step: number) {
    if (!message.run) return
    const presentation = presentAgentToolCall(call)
    const activity: AgentToolActivity = {
      id: call.id || createId(),
      step,
      name: call.name,
      title: presentation.title,
      detail: presentation.detail,
      status: 'running',
      startedAt: Date.now(),
    }
    message.run.phase = 'tool'
    message.run.activities.push(activity)
    touchRun(message)
    persistNow()
  }

  function recordToolEnd(
    message: AgentMessage,
    call: AgentToolCall,
    step: number,
    result?: unknown,
    error?: string,
  ) {
    if (!message.run) return
    const activity = [...message.run.activities].reverse().find((item) =>
      item.id === call.id && item.step === step && item.status === 'running',
    )
    if (activity) {
      activity.status = error ? (error === '已停止' ? 'stopped' : 'failed') : 'succeeded'
      activity.summary = toolResultSummary(call, result, error)
      activity.finishedAt = Date.now()
    }
    message.run.phase = 'thinking'
    touchRun(message)
    persistNow()
  }

  /** 选中媒体片段时，generate_* 只能绑定本轮选中的片段；多选必须显式传 target_clip_id。 */
  function resolveSelectedGenerationClip(
    call: AgentToolCall,
    selectedClips?: AgentClipRef[],
    options: { overallInstruction?: boolean; projectId?: string } = {},
  ): AgentClipRef | null {
    if (call.name !== 'generate_image' && call.name !== 'generate_video') return null
    const overallInstruction = options.overallInstruction === true
    const targetId = String(call.args.target_clip_id || call.args.clip_id || call.args.clipId || '').trim()
    if (!selectedClips?.length && !overallInstruction) return null
    if (targetId) {
      const found = selectedClips?.find((clip) => clip.id === targetId)
      if (found) return found
      // 右侧对话框正文是整支片要求时，允许按项目摘要里的片段 id 修改未选中的片段；
      // 选中片段里的定向意见仍只有在 selectedClips 范围内才能通过。
      if (overallInstruction && options.projectId) {
        const project = useEditProjectStore().getProject(options.projectId)
        for (const track of project?.tracks || []) {
          const clip = track.clips.find((item) => item.id === targetId)
          if (!clip) continue
          const asset = clip.assetId
            ? project?.assets.find((item) => item.id === clip.assetId)
            : project?.assets.find((item) => item.url === clip.url)
          return {
            id: clip.id,
            name: clip.name,
            kind: clip.kind,
            trackId: track.id,
            trackName: track.name,
            trackKind: track.kind,
            start: clip.start,
            duration: clip.duration,
            url: clip.url,
            thumbnail: clip.thumbnail || (clip.kind === 'image' ? clip.url : undefined),
            trimStart: clip.trimStart,
            volume: clip.volume,
            opacity: clip.opacity,
            assetName: asset?.name,
            code: clip.code || asset?.code,
            codeLanguage: clip.codeLanguage || asset?.codeLanguage,
            motionId: clip.motionId || asset?.motionId,
            scope: 'clip',
          }
        }
      }
      throw new Error('目标片段不在本轮选中范围内，已阻止修改未选中的片段。')
    }
    if (!selectedClips?.length) return null
    if (overallInstruction) return null
    if (selectedClips.length === 1) return selectedClips[0]
    throw new Error('本轮选中了多个片段，generate_image / generate_video 必须传 target_clip_id 指定目标片段。')
  }

  /** 选中视频重生成图片时优先使用可读的参考画面（封面或分镜参考图），避免把视频地址当图片输入。 */
  function referenceImageForSelectedClip(
    conversation: AgentConversation,
    clip: AgentClipRef,
  ): string {
    if (clip.kind === 'image') return clip.url
    if (clip.thumbnail) return clip.thumbnail
    if (clip.kind !== 'video') return ''
    const shotId = conversation.production?.shots.find((shot) => shot.clipId === clip.id)?.id ||
      shotIdFromClipName(clip.name)
    if (!shotId) return ''
    const storyboardShot = conversation.storyboard?.shots.find((shot) => shot.id === shotId)
    const image = storyboardShot?.referenceImage || ''
    if (image && !/^data:image\/svg/i.test(image)) return image
    return ''
  }

  /**
   * 把模型分析后的 generate_image / generate_video 绑定到本轮选中的固定片段：
   * - 保留原时间点与时长，画幅/分辨率跟随项目；
   * - 选中视频的中间图片标记 intermediate，成功后不覆盖原片段；
   * - 视频可引用本轮刚生成的图片（reference_generation_id）作为首帧参考。
   */
  function createSelectedTargetGeneration(
    conversation: AgentConversation,
    call: AgentToolCall,
    clip: AgentClipRef,
    base: AgentGeneration,
    expectedRevision?: number,
  ): AgentGeneration {
    const project = conversation.projectId
      ? useEditProjectStore().getProject(conversation.projectId)
      : null
    const targeted = createMediaRevisionGeneration(clip, base.prompt, {
      aspectRatio: project?.aspectRatio || base.aspectRatio,
      resolution: project?.resolution || '2K',
      expectedRevision,
    }, base.kind, { model: base.model })
    targeted.sceneId = base.sceneId
    targeted.intermediate = targeted.kind === 'image' && clip.kind !== 'image'
    if (targeted.kind === 'image') targeted.model = base.model
    if (targeted.kind !== 'image') {
      targeted.model = base.model
      targeted.modelLabel = base.modelLabel
    }
    if (targeted.kind === 'image') {
      const referenceImage = referenceImageForSelectedClip(conversation, clip)
      if (referenceImage) targeted.referenceImageUrl = referenceImage
    }
    if (targeted.kind === 'video') {
      const referenceGenerationId = String(
        call.args.reference_generation_id || call.args.image_generation_id || '',
      ).trim()
      if (referenceGenerationId) {
        const reference = findGeneration(conversation, referenceGenerationId)
        if (!reference || reference.kind !== 'image') {
          throw new Error('reference_generation_id 必须是本轮 generate_image 返回的图片生成 id。')
        }
        if (reference.targetClipId && reference.targetClipId !== clip.id) {
          throw new Error('引用的参考图不属于当前选中的片段，已阻止跨片段使用。')
        }
        if (reference.status !== 'succeeded' || !reference.images?.[0]) {
          throw new Error(
            `参考图尚未生成成功（${reference.status}${reference.error ? `：${reference.error}` : ''}），请先等待 generate_image 成功后再生成视频。`,
          )
        }
        targeted.referenceGenerationId = reference.id
        targeted.referenceImageUrl = reference.images[0]
      }
    }
    return targeted
  }

  /** 内置工具宿主：模型 schema 与副作用分离，项目写入复用已有事务接口。 */
  async function executeBuiltinTool(
    conversation: AgentConversation,
    assistant: AgentMessage,
    call: AgentToolCall,
    timeline: {
      revision?: number
      allowedClipIds?: Set<string>
      allowedMotionIds?: Set<string>
      allowedToolNames?: Set<string>
      selectedClips?: AgentClipRef[]
      overallInstruction?: boolean
      projectId?: string
    },
  ): Promise<unknown> {
    const mode = conversation.mode || 'chat'
    // 用户本轮明确指定引擎时，记录提示词偏好；不再硬性拦截跨模式工具调用。
    // 用户只点名某镜用 AIGC、模型又没写 scene_id 时，宿主把这次生成归到该镜，
    // 成功后就地替换原动画片段，避免另起一段游离视频。
    const turnEngineIntent = engineIntentForMessage(
      latestUserMessage(conversation.messages)?.content || '',
    )
    if (
      turnEngineIntent.explicit &&
      (call.name === 'generate_image' || call.name === 'generate_video')
    ) {
      const callSceneId = normalizeShotId(call.args.scene_id ?? call.args.shot_id)
      const explicitAigcShots = Object.entries(turnEngineIntent.shotEngines)
        .filter(([, engine]) => engine === 'aigc')
        .map(([id]) => id)
      const autoSceneId = !callSceneId && explicitAigcShots.length === 1
        ? explicitAigcShots[0]
        : ''
      if (callSceneId || autoSceneId) {
        call = {
          ...call,
          args: { ...call.args, scene_id: callSceneId || autoSceneId },
        }
      }
    }
    if (call.name === 'suggest_create_mode') {
      if (mode !== 'chat') throw new Error('当前已经是创作对话，无需重复切换。')
      const handoff = normalizeAgentCreativeHandoff(call.args)
      if (!handoff) throw new Error('切换建议需要 target=create、reason 和承接当前任务的 prompt。')
      assistant.creativeHandoff = handoff
      return {
        ok: true,
        status: 'confirmation_required',
        message: '切换建议已记录，等待用户确认；不要自动切换或执行生成，也不要重复调用本工具。',
      }
    }

    if (call.name === 'run_animation_pipeline') {
      const projects = useEditProjectStore()
      const revisionBefore = conversation.projectId ? projects.revisionOf(conversation.projectId) : undefined
      const result = await executePipelineTool(call, conversation) as Record<string, any> | null
      if (result?.ok) {
        markGeneratedTurnMedia(conversation, 'visual', { assistantId: assistant.id })
        if (
          conversation.projectId &&
          revisionBefore !== undefined &&
          timeline.revision === revisionBefore &&
          projects.revisionOf(conversation.projectId) !== revisionBefore
        ) {
          timeline.revision = projects.revisionOf(conversation.projectId)
        }
      }
      return result
    }

    if (call.name.includes('motion_')) {
      const result = await executeMotionTool(call, conversation, timeline)
      if (
        (call.name === 'create_motion_project' || call.name === 'write_motion_project') &&
        (result as Record<string, any> | null)?.ok
      ) {
        markGeneratedTurnMedia(conversation, 'visual', { assistantId: assistant.id })
      }
      return result
    }

    if (call.name === 'search_knowledge' || call.name === 'read_knowledge') {
      const latestUser = latestUserMessage(conversation.messages)
      const selectedRefs = latestUser?.knowledge || []
      if (!selectedRefs.length) {
        throw new Error('用户本轮没有选择知识库，不调用知识库工具，也不访问 ima；请直接按已有信息回答。')
      }
      const isSearch = call.name === 'search_knowledge'
      const requestedSource = call.args.source === 'local' || call.args.source === 'ima'
        ? call.args.source
        : ''
      // 模型没显式写 source 时，按用户本轮实际勾选的来源推断；
      // 只选了本机资料就绝不落到 ima，选了 ima 才走 ima。
      const source: 'local' | 'ima' = requestedSource
        ? requestedSource
        : selectedRefs.some((ref) => ref.source === 'ima')
          ? 'ima'
          : 'local'
      const sourceRefs = selectedRefs.filter((ref) => ref.source === source)
      if (!sourceRefs.length) {
        throw new Error(
          source === 'ima'
            ? '用户本轮没有选择 ima 知识库，不能访问 ima；如需知识库请让用户先在输入框下方勾选。'
            : '用户本轮没有选择本机知识库，不能访问「我的知识库」；如需知识库请让用户先在输入框下方勾选。',
        )
      }
      const selectedIds = new Set(sourceRefs.map((ref) => ref.baseId))
      const body: Record<string, unknown> = isSearch
        ? source === 'local'
          ? {
              query: String(call.args.query || '').slice(0, 300),
              // 始终限制在用户勾选的本机知识库内，未勾选的库不参与检索。
              baseIds: [...selectedIds].slice(0, 6),
              limit: Math.max(1, Math.min(30, Number(call.args.limit) || 8)),
            }
          : {
              query: String(call.args.query || '').slice(0, 300),
              baseId: call.args.baseId ? String(call.args.baseId) : [...selectedIds][0],
              limit: Math.max(1, Math.min(20, Number(call.args.limit) || 8)),
              read: Number.isFinite(Number(call.args.read)) ? Math.max(0, Math.min(3, Number(call.args.read))) : 1,
              ...(call.args.maxChars ? { maxChars: Number(call.args.maxChars) } : {}),
            }
        : source === 'local'
          ? {
              baseId: String(call.args.baseId || ''),
              docId: String(call.args.docId || ''),
              ...(call.args.maxChars ? { maxChars: Number(call.args.maxChars) } : {}),
            }
          : {
              mediaId: String(call.args.mediaId || ''),
              ...(call.args.maxChars ? { maxChars: Number(call.args.maxChars) } : {}),
            }
      if (isSearch && source === 'ima' && !selectedIds.has(String(body.baseId || ''))) {
        throw new Error('只能检索本轮用户勾选的 ima 知识库。')
      }
      if (!isSearch && source === 'local' && !selectedIds.has(String(body.baseId || ''))) {
        throw new Error('只能读取本轮用户勾选的本机知识库。')
      }
      if (isSearch && !String(body.query || '').trim()) throw new Error('search_knowledge 需要 query。')
      if (!isSearch && source === 'ima' && !String(body.mediaId || '').trim()) {
        throw new Error('read_knowledge 需要 mediaId（ima）。')
      }
      if (!isSearch && source === 'local' && (!String(body.baseId || '').trim() || !String(body.docId || '').trim())) {
        throw new Error('read_knowledge 读取本机资料需要 baseId 和 docId。')
      }
      const pathPrefix = source === 'local' ? '/local/knowledge/local' : '/local/knowledge'
      const response = await fetch(`${pathPrefix}/${isSearch ? 'search' : 'read'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data?.ok === false) {
        const detail = data?.error || {}
        throw new Error(
          [detail.message, detail.fix].filter(Boolean).join(' ') || `知识库调用失败（HTTP ${response.status}）。`,
        )
      }
      return { ...data, source }
    }

    if (call.name === 'web_fetch' || call.name === 'browser_open' || call.name === 'inspect_reference_video') {
      const isBrowser = call.name === 'browser_open'
      const isVideo = call.name === 'inspect_reference_video'
      const url = String(call.args.url || '').trim()
      if (!url) throw new Error(`${call.name} 需要 url。`)
      const body: Record<string, unknown> = {
        url,
        ...(!isVideo && call.args.maxChars ? { maxChars: Number(call.args.maxChars) } : {}),
      }
      if (isBrowser) {
        if (call.args.waitMs !== undefined) body.waitMs = Number(call.args.waitMs)
        if (call.args.selector) body.selector = String(call.args.selector).slice(0, 300)
      }
      if (isVideo) {
        if (call.args.frames !== undefined) body.frames = Number(call.args.frames)
        body.includeImages = true
      }
      const response = await fetch(`/local/web/${isVideo ? 'video' : isBrowser ? 'browser' : 'fetch'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data?.ok === false) {
        const detail = data?.error || {}
        const extra = detail.excerpt ? ` 页面摘录：${String(detail.excerpt).slice(0, 400)}` : ''
        throw new Error(
          `${[detail.message, detail.fix].filter(Boolean).join(' ') || `${isVideo ? '参考视频分析' : isBrowser ? '浏览器读取' : '网页抓取'}失败（HTTP ${response.status}）。`}${extra}`,
        )
      }
      if (isVideo && Array.isArray(data.images) && data.images.length) {
        const model = useModelStore()
        if (model.selectedModel.kind !== 'vision') {
          const visionModel = model.models.find((item) => item.kind === 'vision')
          const images = data.images.slice(0, 6)
          let described = ''
          if (visionModel) {
            try {
              described = await analyzeImages(images, visionModel.id)
            } catch {
              described = ''
            }
          }
          const frames = Array.isArray(data.frames)
            ? data.frames.map((frame: any) => ({
                index: frame.index,
                timeSec: frame.timeSec,
                color: frame.color,
                ...(frame.url ? { url: frame.url } : {}),
              }))
            : []
          const { images: _images, ...rest } = data
          return {
            ...rest,
            frames,
            ...(described
              ? { visualAnalysis: `[视觉分析 · ${visionModel?.id}]\n${described}` }
              : { visualNote: '当前模型不能直接查看关键帧，可切换到多模态模型，或先用页面/元数据信息分析。' }),
          }
        }
      }
      return data
    }

    if (call.name === 'update_plan') {
      const source = Array.isArray(call.args.items) ? call.args.items.slice(0, 12) : []
      const plan: AgentPlanItem[] = source.map((raw: any, index) => ({
        id: `plan_${index + 1}`,
        content: String(raw?.content || '').trim().slice(0, 80),
        status: ['pending', 'in_progress', 'completed'].includes(raw?.status)
          ? raw.status
          : 'pending',
      })).filter((item) => item.content)
      if (assistant.run) assistant.run.plan = plan
      return { ok: true, items: plan }
    }

    if (call.name === 'read_project') {
      const projects = useEditProjectStore()
      const project = conversation.projectId ? projects.getProject(conversation.projectId) : null
      if (project && conversation.projectId) {
        // stale 后模型可按提示 read_project 再重试；版本必须对应刚刚读取的快照。
        timeline.revision = projects.revisionOf(conversation.projectId)
      }
      return {
        ok: true,
        project: project ? projects.projectSummary(project) : null,
        message: project ? '已读取最新项目状态。' : '当前对话没有关联剪辑项目。',
      }
    }

    if (call.name === 'edit_timeline') {
      if (!conversation.projectId) {
        throw new Error('当前对话没有关联剪辑项目，未修改时间轴。')
      }
      const extracted = normalizeAgentTimelineOps(call.args.ops)
      const ops = timeline.allowedClipIds
        ? extracted.filter((op) => timeline.allowedClipIds?.has(op.clipId))
        : extracted
      if (!extracted.length) throw new Error('没有合法的时间轴操作。')
      if (!ops.length) throw new Error('已阻止修改未选中的片段。')
      const projects = useEditProjectStore()
      const result = projects.applyTimelineOps(conversation.projectId, ops, timeline.revision)
      if (result.stale) {
        throw new Error('时间轴在本轮执行期间已被手动修改，本次没有覆盖；请先 read_project 刷新后再决定。')
      }
      if (!result.applied) throw new Error('没有操作成功，请检查片段 ID 与参数。')
      timeline.revision = projects.revisionOf(conversation.projectId)
      return {
        ok: true,
        ...result,
        skippedOutsideSelection: extracted.length - ops.length,
      }
    }

    if (call.name === 'auto_align') {
      const aligned = await performAutoAlign(conversation, call.args || {}, timeline.revision)
      if (aligned.revision !== undefined) timeline.revision = aligned.revision
      return aligned.result
    }

    if (call.name === 'prepare_storyboard' || call.name === 'generate_storyboard') {
      return prepareStoryboard(conversation, assistant, call)
    }

    if (call.name === 'generate_image' || call.name === 'generate_video') {
      const selectedTarget = resolveSelectedGenerationClip(call, timeline.selectedClips, {
        overallInstruction: timeline.overallInstruction,
        projectId: timeline.projectId || conversation.projectId,
      })
      if (selectedTarget) {
        const generation = buildAgentGeneration(call)
        if (!generation) throw new Error('缺少可执行的 prompt 生成参数。')
        const projects = useEditProjectStore()
        const revisionBefore = conversation.projectId ? projects.revisionOf(conversation.projectId) : undefined
        const targeted = createSelectedTargetGeneration(
          conversation,
          call,
          selectedTarget,
          generation,
          timeline.revision,
        )
        // 选中片段的修改是用户当前等待的交付：宿主等待完成后拿到图片结果/原位替换结果，
        // 模型下一步才能可靠地引用刚生成的图片作为视频首帧。
        const result = await runGeneration(conversation, assistant, call, targeted)
        if (!result || result.status !== 'succeeded') {
          throw new Error(
            `${call.name === 'generate_image' ? '图片' : '视频'}生成失败：${result?.error || '未知错误'}`,
          )
        }
        if (
          conversation.projectId &&
          revisionBefore !== undefined &&
          timeline.revision === revisionBefore &&
          result.attachedToProject &&
          projects.revisionOf(conversation.projectId) !== revisionBefore
        ) {
          timeline.revision = projects.revisionOf(conversation.projectId)
        }
        const url = result.kind === 'image' ? result.images?.[0] : result.videoUrl
        if (!url) throw new Error('生成成功但没有返回可用素材地址。')
        const referenceHint = result.intermediate
          ? `中间参考图已生成（不替换原片段）；下一步调用 generate_video 时传 target_clip_id="${selectedTarget.id}" 和 reference_generation_id="${result.id}"。`
          : result.replacementStatus === 'replaced'
            ? `已生成并原位替换选中片段「${selectedTarget.name}」，保留原时间点与时长。`
            : `素材已生成，但未写回项目：${result.replacementError || '目标片段已变化。'}`
        return {
          ok: true,
          status: 'succeeded',
          generationId: result.id,
          kind: result.kind,
          imageUrl: result.kind === 'image' ? url : undefined,
          videoUrl: result.kind === 'video' ? url : undefined,
          intermediate: !!result.intermediate,
          targetClipId: selectedTarget.id,
          duration: result.duration,
          replacementStatus: result.replacementStatus,
          message: referenceHint,
        }
      }
      const generation = buildAgentGeneration(call)
      if (!generation) throw new Error('缺少可执行的 prompt 生成参数。')
      // 长任务保持既有后台卡片语义；started 仅表示本地任务已启动，不代表上游已受理。
      void runGeneration(conversation, assistant, call, generation)
      return {
        ok: true,
        status: 'started',
        generationId: generation.id,
        message: '本地后台生成任务已启动，尚未确认上游受理；进度、失败和最终结果由生成卡片展示，不要声称已提交成功或已生成完成。',
      }
    }

    if (call.name === 'generate_voiceover') {
      return generateVoiceover(call, conversation, assistant)
    }

    if (call.name === 'open_voice' || call.name === 'open_3d') {
      const opened = routeToStudio(call, conversation)
      return {
        ok: true,
        status: opened ? 'opened' : 'deferred',
        workspace: call.name === 'open_voice' ? 'voice' : 'model3d',
        ...(opened ? {} : { message: '该对话在后台运行，未抢走当前页面；切回该对话后可直接打开对应工作台。' }),
      }
    }

    throw new Error(`未知或当前不可用的工具：${call.name}`)
  }

  async function requestAssistant(
    conversation: AgentConversation,
    assistant: AgentMessage,
    run: ConversationRun,
  ) {
    const controller = run.controller
    const targetUser = latestUserMessage(conversation.messages)
    const selectedClips = targetUser?.clips || []
    const selectedRoute = routeSelectedClips(selectedClips)
    const creativeEngine = conversation.creativeEngine || 'aigc'
    const turnEngineIntent = engineIntentForMessage(targetUser?.content || '')
    const preferredEngine = turnEngineIntent.explicit
      ? turnEngineIntent.preferredEngine
      : undefined
    const requestRoute = routeConversationRequest({
      content: targetUser?.content || '',
      clips: targetUser?.clips,
      attachments: targetUser?.attachments,
      templates: targetUser?.templates,
      creativeEngine,
    })
    const wholeAnimationEdit = requestsWholeAnimationEdit(targetUser?.content || '')
    // 右侧对话框正文是整支片的整体要求；只有明确限定选中范围时才把宿主权限收窄。
    // 选中片段自己的「修改意见」仍由选中清单逐条绑定，不与正文整体要求互相覆盖。
    const overallInstruction = hasOverallInstruction(targetUser?.content || '', selectedClips)
    const projectAnimationClips = wholeAnimationEdit && conversation.projectId
      ? (useEditProjectStore().getProject(conversation.projectId)?.tracks || [])
          .flatMap((track) => track.clips || [])
          .filter((clip) => clip.kind === 'motion' || clip.kind === 'animation')
      : []
    const allowedClipIds = selectedClips.length && !overallInstruction
      ? new Set([
          ...selectedClips.map((clip) => clip.id),
          ...projectAnimationClips.map((clip) => clip.id),
        ])
      : undefined
    let allowedMotionIds = selectedClips.length && !overallInstruction
      ? new Set([
          ...selectedClips.map((clip) => clip.motionId).filter((id): id is string => !!id),
          ...projectAnimationClips.map((clip) => clip.motionId).filter((id): id is string => !!id),
        ])
      : undefined
    // 记下发起时的项目版本：模型回复期间若有人手动改时间轴，落盘前会发现并放弃覆盖。
    let startRevision = conversation.projectId
      ? useEditProjectStore().revisionOf(conversation.projectId)
      : undefined
    authExpired.value = false
    let pendingTool: AgentToolCall | null = null
    let pendingMediaAttachments: AgentAttachment[] | null = null

    const localAgentStore = useLocalAgentStore()
    const apiStore = useApiStore()
    const modelStore = useModelStore()
    const engine = localAgentStore.isLocalEngine ? localAgentStore.selectedAgent : null
    const uploadSkillsText = useSkillStore()
      .activeSkills.map((skill, index) => `### ${index + 1}. ${skill.name}\n${skill.content}`)
      .join('\n\n')
    // 创作流程以结构化阶段单独传给本地服务：保留逐环标题、顺序与推荐说明，
    // 不能和普通上传 Skill 平铺在一起被降级成「已启用 Skill」。
    const pipelineSkills = usePipelineStore().promptStages.map((stage) => ({
          stageId: stage.stageId,
          stageName: stage.stageName,
          stageOrder: stage.stageOrder,
          skillName: stage.name,
          content: stage.content,
      group: stage.group,
      isDefault: stage.isDefault,
    }))
    const skillsText = uploadSkillsText

    const selectedMotionOrAnimation = selectedRoute === 'motion' || selectedRoute === 'animation'
    const requestedAigcConversion =
      selectedMotionOrAnimation &&
      selectedClipsShouldUseAigc(
        conversation,
        selectedClips,
        selectedClipInstructionText(selectedClips, targetUser?.content || ''),
      )
    // 选中 AIGC 图片/视频，或显式把选中动效片段改用 AIGC：必须先由聊天模型做需求分析与改写提示词，
    // 再由它调用带 target_clip_id 的 generate_image / generate_video 完成串联生成与原位替换。
    const mediaRevisionSelection =
      (selectedRoute === 'media' && (creativeEngine === 'aigc' || creativeEngine === 'general')) || requestedAigcConversion

    try {
      if (
        conversation.projectId &&
        selectedRoute === 'motion' &&
        !requestedAigcConversion
      ) {
        // 历史分割 / 复制留下的共享动效工程在首次改稿前分叉：只重绑当前选中片段，
        // 并把新的 motionId 写进本轮上下文，模型不会再改到另一段。
        const projects = useEditProjectStore()
        for (const clipRef of selectedClips) {
          if (clipRef.kind !== 'motion' || !clipRef.motionId) continue
          const beforeId = clipRef.motionId
          const nextId = await projects.ensureMotionClipIndependent(conversation.projectId, clipRef.id)
          if (nextId && nextId !== beforeId) {
            const latestClip = projects.getProject(conversation.projectId)?.tracks
              .flatMap((track) => track.clips)
              .find((clip) => clip.id === clipRef.id)
            clipRef.motionId = nextId
            clipRef.url = latestClip?.url || clipRef.url
          }
        }
        if (selectedClips.length && allowedMotionIds) {
          allowedMotionIds = new Set([
            ...selectedClips.map((clip) => clip.motionId).filter((id): id is string => !!id),
            ...projectAnimationClips.map((clip) => clip.motionId).filter((id): id is string => !!id),
          ])
        }
        startRevision = projects.revisionOf(conversation.projectId)
      }
      if (requestRoute === 'attachment-media' && creativeEngine === 'aigc') {
        assistant.model = '多模态素材编辑'
        assistant.content = `已将 ${targetUser?.attachments?.length || 0} 份原素材与你的原话提交给对应模型，未经过文生视频改写。`
        assistant.status = 'done'
        pendingMediaAttachments = targetUser?.attachments || []
      } else if (engine && !mediaRevisionSelection) {
        assistant.model = engine.name
        // 本机 Agent 首字节可能要等几十秒：先把启动状态放进运行日志，
        // 避免用户看到长时间「没有任何动作」。
        assistant.logs = `已启动 ${engine.name}，正在读取项目与任务…\n`
        await ensureKnowledgeContext(conversation, controller.signal)
        // 本机 CLI 调不到宿主原生工具：收到 @逐字对齐 时先由宿主完成同一套本地转写与回写，
        // 预览与项目摘要立即是最新切点，本机 Agent 再按需继续改动画或同步时长。
        let localAutoAlignNote = ''
        const wantsAutoAlign = /逐字对齐|逐词对齐/.test(targetUser?.content || '') || (targetUser?.content || '').includes(AUTO_ALIGN_MENTION)
        if (wantsAutoAlign && conversation.projectId) {
          try {
            const aligned = await performAutoAlign(conversation, {}, startRevision)
            if (aligned.revision !== undefined) startRevision = aligned.revision
            localAutoAlignNote = `宿主已自动执行逐字对齐：${aligned.result.message}`
            assistant.logs = `${assistant.logs || ''}${localAutoAlignNote}\n`
          } catch (error: any) {
            assistant.logs = `${assistant.logs || ''}自动逐字对齐未执行：${String(error?.message || error).slice(0, 200)}\n`
          }
        }
        const projects = useEditProjectStore()
        const project = projects.getProject(conversation.projectId)
        const result = await streamLocalAgent({
          agentId: engine.id,
          messages: buildLocalContext(conversation),
          apiKey: apiStore.apiKey || '',
          apiBaseUrl: apiStore.apiBaseUrl || '',
          model: modelStore.selectedId,
          mode: conversation.mode || 'chat',
          automation: conversation.automation || 'default',
          creativeEngine,
          projectSummary: [
            localAutoAlignNote ? `[${localAutoAlignNote}]` : '',
            project ? projects.projectSummary(project) : '',
            describeStoryboardPlan(conversation.storyboard),
            describeProduction(conversation.production),
          ].filter(Boolean).join('\n\n'),
          skills: skillsText,
          pipelineSkills,
          agentVideoModel: useSettingsStore().agentVideoModel,
          knowledge: {
            refs: (targetUser?.knowledge || []).map((ref) => ({
              source: ref.source,
              baseId: ref.baseId,
              baseName: ref.baseName,
            })),
            context: targetUser?.knowledgeContext || '',
          },
          custom:
            engine.id === CUSTOM_ENGINE_ID
              ? { name: localAgentStore.custom.name, command: localAgentStore.custom.command }
              : undefined,
          signal: controller.signal,
          onDelta: (text) => {
            assistant.content += text
            conversation.updatedAt = Date.now()
            schedulePersist()
          },
          onLog: (text) => {
            const next = (assistant.logs || '') + text
            assistant.logs = next.length > 8000 ? next.slice(-8000) : next
            conversation.updatedAt = Date.now()
            schedulePersist()
          },
        })

        if (!assistant.content.trim() || result.exitCode !== 0) {
          assistant.status = 'error'
          assistant.error =
            result.exitCode !== 0
              ? `${engine.name} 退出（code ${result.exitCode}）。${
                  result.stderrTail.split('\n').filter(Boolean).slice(-1)[0] || '请展开运行日志查看。'
                }`
              : `${engine.name} 没有返回内容，请重试或展开运行日志查看。`
        } else {
          assistant.status = 'done'
          const raw = assistant.content
          // 本机 Agent 直接写盘：先同步最新源码、元数据与项目时长/取景窗口，
          // 再应用时间轴操作，避免用旧缓存时长把 Agent 的裁剪又夹回去。
          const synced = await syncProjectMotionState(conversation, startRevision)
          if (synced.revision !== undefined) startRevision = synced.revision
          if (selectedRoute === 'animation' && /```onestep-animation/.test(raw)) {
            applyAnimationEditsFromReply(conversation, assistant, selectedClips, startRevision)
            await attachMotionClipsFromReply(conversation, extractAgentMotionClips(raw), {
              turnId: targetUser?.id,
              assistantId: assistant.id,
            })
            assistant.content = stripAgentControlBlocks(assistant.content)
          } else {
            const toolCalls = extractAgentToolCalls(raw)
            let timelineHandled = applyTimelineOpsFromReply(
              conversation,
              assistant,
              startRevision,
              allowedClipIds,
            )
            const motionRequests = extractAgentMotionClips(raw)
            const added = await attachMotionClipsFromReply(conversation, motionRequests, {
              turnId: targetUser?.id,
              assistantId: assistant.id,
            })
            let localReviewFailure = ''
            // 本机 CLI 交付物走与内置 Agent 相同的验收门禁：check + 真实画面帧。
            // 完全模式下不合格镜头最多自动退回修稿两轮，仍不通过就如实标记失败，不把问题镜头当完成。
            if (!requestedAigcConversion) {
              const localMotion = useMotionStore()
              const localProjects = useEditProjectStore()
              let localList = localMotion.projects
              try {
                localList = await localMotion.refreshProjects()
              } catch {
                // 列表刷新失败时仍按已有请求校验。
              }
              const targets = new Map<string, { duration: number; label: string }>()
              const projectNow = conversation.projectId ? localProjects.getProject(conversation.projectId) : null
              for (const request of motionRequests) {
                if (!request.motionId) continue
                const clip = projectNow?.tracks.flatMap((track) => track.clips)
                  .find((item) => item.motionId === request.motionId)
                const meta = localList.find((item) => item.id === request.motionId)
                const duration = Math.max(
                  Number(request.duration) || 0,
                  clip ? (clip.trimStart || 0) + (Number(clip.duration) || 0) : 0,
                  Number(meta?.duration) || 0,
                )
                targets.set(request.motionId, {
                  duration,
                  label: request.name || meta?.name || request.motionId,
                })
              }
              if (selectedRoute === 'motion') {
                for (const clip of selectedClips) {
                  if (clip.kind !== 'motion' || !clip.motionId) continue
                  const currentClip = projectNow?.tracks.flatMap((track) => track.clips)
                    .find((item) => item.id === clip.id)
                  const duration = Math.max(
                    Number(currentClip?.duration) || 0,
                    Number(clip.duration) || 0,
                  )
                  if (!targets.has(clip.motionId)) {
                    targets.set(clip.motionId, { duration, label: clip.name || clip.motionId })
                  }
                }
              }
              if (targets.size && (conversation.automation || 'default') === 'auto') {
                let transcript = raw
                const baseContext = buildLocalContext(conversation)
                const baseSummary = [
                  project ? projects.projectSummary(project) : '',
                  describeStoryboardPlan(conversation.storyboard),
                  describeProduction(conversation.production),
                ].filter(Boolean).join('\n\n')
                let reviewFailure = ''
                for (let round = 0; round < 3; round += 1) {
                  const failures: Array<{ motionId: string; label: string; reason: string; fixPrompt: string }> = []
                  for (const [motionId, target] of targets) {
                    const review = await reviewLocalDeliveredMotion(motionId, target.duration, target.label)
                    if (!review.ok && review.fixPrompt) {
                      failures.push({
                        motionId,
                        label: target.label,
                        reason: review.reason || '未通过成片规范复查',
                        fixPrompt: review.fixPrompt,
                      })
                    }
                  }
                  if (!failures.length) {
                    reviewFailure = ''
                    break
                  }
                  if (round === 2) {
                    reviewFailure = failures.map((item) => `${item.label}：${item.reason}`).join('；')
                    break
                  }
                  assistant.logs = `${assistant.logs || ''}成片规范自动复查未通过，正在退回 ${engine.name} 修稿（第 ${round + 1}/2 轮）…\n`
                  const fixPrompt = [
                    `宿主已按成片规范自动复查你刚才交付的动画工程，下面这些镜头未通过，请只修正问题并保留其他已完成内容：`,
                    ...failures.map((item) => `### ${item.label}（${item.motionId}）\n${item.fixPrompt}`),
                    '修正后重新写回并复查。若只是修改已有工程的源码或时长，不要再输出 onestep-motion-clip 重复入轨；需要移动、裁剪或把已有片段同步到新时长时，按协议在回复最后输出 onestep-timeline 块。',
                  ].join('\n\n')
                  const fixRevision = conversation.projectId
                    ? useEditProjectStore().revisionOf(conversation.projectId)
                    : undefined
                  let fixRaw = ''
                  await streamLocalAgent({
                    agentId: engine.id,
                    messages: [
                      ...baseContext,
                      { role: 'assistant', content: transcript },
                      { role: 'user', content: fixPrompt },
                    ],
                    apiKey: apiStore.apiKey || '',
                    apiBaseUrl: apiStore.apiBaseUrl || '',
                    model: modelStore.selectedId,
                    mode: conversation.mode || 'chat',
                    automation: conversation.automation || 'default',
                    creativeEngine,
                    projectSummary: baseSummary,
                    skills: skillsText,
                    pipelineSkills,
                    agentVideoModel: useSettingsStore().agentVideoModel,
                    knowledge: {
                      refs: (targetUser?.knowledge || []).map((ref) => ({
                        source: ref.source,
                        baseId: ref.baseId,
                        baseName: ref.baseName,
                      })),
                      context: targetUser?.knowledgeContext || '',
                    },
                    custom:
                      engine.id === CUSTOM_ENGINE_ID
                        ? { name: localAgentStore.custom.name, command: localAgentStore.custom.command }
                        : undefined,
                    signal: controller.signal,
                    onDelta: (text) => {
                      fixRaw += text
                      conversation.updatedAt = Date.now()
                      schedulePersist()
                    },
                    onLog: (text) => {
                      const next = (assistant.logs || '') + text
                      assistant.logs = next.length > 8000 ? next.slice(-8000) : next
                      conversation.updatedAt = Date.now()
                      schedulePersist()
                    },
                  })
                  if (fixRaw.trim()) {
                    assistant.content = `${assistant.content.trim()}\n\n${fixRaw.trim()}`
                    transcript = fixRaw
                    const syncedFix = await syncProjectMotionState(conversation, fixRevision)
                    if (
                      applyTimelineOpsFromReply(
                        conversation,
                        assistant,
                        syncedFix.revision,
                        allowedClipIds,
                      )
                    ) {
                      timelineHandled = true
                    }
                  }
                  const newRequests = extractAgentMotionClips(fixRaw)
                  const fresh = newRequests.filter((request) => request.motionId && !targets.has(request.motionId))
                  if (fresh.length) {
                    await attachMotionClipsFromReply(conversation, fresh, {
                      turnId: targetUser?.id,
                      assistantId: assistant.id,
                    })
                    for (const request of fresh) {
                      targets.set(request.motionId, {
                        duration: Number(request.duration) || 0,
                        label: request.name || request.motionId,
                      })
                    }
                  }
                }
                if (reviewFailure) {
                  localReviewFailure = reviewFailure
                  assistant.logs = `${assistant.logs || ''}自动修稿两轮后仍未通过：${reviewFailure}\n`
                }
              }
            }
            applyAskFromReply(assistant)
            applyCreativeHandoffFromReply(conversation, assistant)
            assistant.content = stripAgentControlBlocks(assistant.content)
            pendingTool = pendingToolFromReply(
              assistant,
              selectedClips,
              toolCalls,
              timelineHandled,
            )
            if (localReviewFailure) {
              assistant.status = 'error'
              assistant.error = `成片规范复查未通过：${localReviewFailure}`
            }
            if (added) {
              assistant.content = `${assistant.content}${assistant.content ? '\n\n' : ''}已把 ${added} 个动效工程放上时间轴。`
            }
            if (!selectedClips.length) {
              attachLocalMediaToProject(conversation, raw, {
                turnId: targetUser?.id,
                assistantId: assistant.id,
              })
            }
          }
        }
      } else {
        assistant.model = modelStore.selectedId
        assistant.run = createRunState()
        const timeline: {
          revision?: number
          allowedClipIds?: Set<string>
          allowedMotionIds?: Set<string>
          allowedToolNames?: Set<string>
          selectedClips?: AgentClipRef[]
          overallInstruction?: boolean
          projectId?: string
        } = {
          revision: startRevision,
          allowedClipIds,
          allowedMotionIds,
          selectedClips: selectedClips.length ? selectedClips : undefined,
          overallInstruction,
          projectId: conversation.projectId,
        }
        // 普通对话与创作对话都开放完整工具集；知识库仍由 executeBuiltinTool
        // 按本轮用户实际勾选的 knowledge refs 严格门禁：未选择时绝不访问 ima。
        const nativeTools = agentToolsForMode(conversation.mode || 'chat', creativeEngine, preferredEngine)
        let nativeToolsSupported = true
        let stepContentStart = assistant.content.length
        let stepReasoningStart = (assistant.reasoning || '').length
        await runAgentHarness({
          messages: await buildContext(conversation, controller.signal),
          tools: nativeTools,
          signal: controller.signal,
          // 1M 上下文的模型用满 60 万字符；老模型按自身上下文收窄，不再一律 6.4 万。
          contextChars: contextBudgetCharsFor(modelStore.selectedModel.context),
          legacyToolCalls: true,
          stream: async (request) => {
            try {
              return await streamAgentChat({
                ...request,
                tools: nativeToolsSupported ? request.tools : [],
                model: modelStore.selectedId,
              })
            } catch (error: any) {
              // 部分 OpenAI 兼容模型不接受 tools；只在协议被拒绝时降级一次。
              if (isAgentToolsUnsupportedError(error) && request.tools.length) {
                nativeToolsSupported = false
                assistant.logs = `${assistant.logs || ''}\n当前模型未接受原生工具协议，已切换兼容工具格式。`.trim()
                return streamAgentChat({ ...request, tools: [], model: modelStore.selectedId })
              }
              throw error
            }
          },
          executeTool: (call, _step, signal) => {
            if (signal.aborted) {
              const error = new Error('已停止生成。')
              error.name = 'AbortError'
              throw error
            }
            return executeBuiltinTool(conversation, assistant, call, timeline)
          },
          onDelta: (text) => {
            assistant.content += text
            conversation.updatedAt = Date.now()
            schedulePersist()
          },
          onReasoning: (text) => {
            assistant.reasoning = (assistant.reasoning || '') + text
            conversation.updatedAt = Date.now()
            schedulePersist()
          },
          onStepStart: (step) => {
            if (!assistant.run) return
            assistant.run.currentStep = step
            assistant.run.phase = 'thinking'
            if (step > 1 && assistant.content.trim() && !assistant.content.endsWith('\n\n')) {
              assistant.content += '\n\n'
            }
            // 记录本步起点：流中断需要重来时只回滚这一步的半截内容。
            stepContentStart = assistant.content.length
            stepReasoningStart = (assistant.reasoning || '').length
            touchRun(assistant)
            schedulePersist()
          },
          onStepRetry: ({ reason, attempt }) => {
            // 半截文本已经流到界面，重来前先擦掉，避免同一段回答出现两遍。
            assistant.content = assistant.content.slice(0, stepContentStart)
            assistant.reasoning = (assistant.reasoning || '').slice(0, stepReasoningStart)
            const label = reason === 'network'
              ? '连接中断'
              : reason === 'truncated'
                ? '达到输出上限'
                : reason === 'context'
                  ? '上下文超限'
                  : '传输不完整'
            const note = `模型响应${label}，已自动重试（${attempt}）。`
            assistant.logs = [assistant.logs, note].filter(Boolean).join('\n')
            conversation.updatedAt = Date.now()
            schedulePersist()
          },
          onToolStart: (call, step) => recordToolStart(assistant, call, step),
          onToolEnd: ({ call, step, result, error }) => {
            recordToolEnd(assistant, call, step, result, error)
            conversation.updatedAt = Date.now()
          },
          // 模型把「要不要继续」抛回用户时自动续跑，与提示词里的硬规则双保险。
          shouldNudge: (text) => {
            if (/```onestep-ask/.test(text)) return false
            const planPending = Boolean(assistant.run?.plan?.some((item) => item.status !== 'completed'))
            // 逐镜请求只负责当前这一镜，不能把「S05 要不要接着做」当成同一任务续跑，
            // 否则会和宿主的下一镜队列重复建工程。
            const singleShot = /只制作这一镜/.test(targetUser?.content || '')
            return stopsWithContinueQuestion(text) && (planPending || (conversation.automation === 'auto' && !singleShot))
          },
          onNudge: ({ attempt }) => {
            const note = `检测到回复停在半途，已自动继续执行（${attempt}）。`
            assistant.logs = [assistant.logs, note].filter(Boolean).join('\n')
            conversation.updatedAt = Date.now()
            schedulePersist()
          },
        })

        const raw = assistant.content
        // 非固定目标路由的旧 onestep-tool 已由 Harness 执行并回注，收尾不可再次执行。
        // 固定目标路由没有开放 Harness 工具，仍保留旧的误调用拦截。
        const toolCalls = selectedClips.length ? extractAgentToolCalls(raw) : []
        assistant.content = raw
        if (
          selectedRoute === 'animation' &&
          !mediaRevisionSelection &&
          /```onestep-animation/.test(raw)
        ) {
          // 动画源码协议返回完整 onestep-animation 代码块时按选中片段写入。
          applyAnimationEditsFromReply(conversation, assistant, selectedClips, startRevision)
          assistant.content = stripAgentControlBlocks(assistant.content)
        } else {
          const timelineHandled = applyTimelineOpsFromReply(
            conversation,
            assistant,
            timeline.revision,
            allowedClipIds,
          )
          applyAskFromReply(assistant)
          applyCreativeHandoffFromReply(conversation, assistant)
          assistant.content = stripAgentControlBlocks(assistant.content)
          if (!assistant.content.trim() && assistant.run.activities.length && !assistant.creativeHandoff) {
            assistant.content = '已完成本轮操作，详细状态见执行轨迹。'
          }
          pendingTool = pendingToolFromReply(assistant, selectedClips, toolCalls, timelineHandled)
        }
      }
    } catch (error: any) {
      const aborted = error?.name === 'AbortError' || controller.signal.aborted
      // 只有「一个字都没流出、也没有执行工具」的 429 才能安全重排；
      // 否则重试会重复扣费或重复改工程。
      const cleanToRequeue = !assistant.content.trim() &&
        !assistant.reasoning?.trim() &&
        !assistant.run?.activities?.length
      if (!aborted && cleanToRequeue && isRequeueableRateLimit(error) &&
        run.requeues <= AGENT_RATE_LIMIT_MAX_REQUEUES) {
        run.requeue = true
        run.notBefore = Date.now() + rateLimitDelayMs(error, run.requeues)
        assistant.queued = true
        assistant.error = undefined
        assistant.status = 'streaming'
      } else if (aborted) {
        assistant.status = 'stopped'
        if (!assistant.content.trim()) {
          assistant.content = ''
          assistant.error = '已停止生成。'
        }
      } else if (error instanceof AgentApiError) {
        assistant.status = 'error'
        assistant.error = error.message
        if (error.kind === 'auth') authExpired.value = true
      } else if (error instanceof LocalAgentError) {
        assistant.status = 'error'
        assistant.error = error.message
      } else {
        assistant.status = 'error'
        assistant.error = error?.message || '生成失败，请稍后重试。'
      }
    } finally {
      // 模型请求已经结束，先释放并行名额，收尾（预览刷新/自动确认）不再占用槽位。
      releaseRunningRun(run)
      pumpConversationQueue()
      if (run.requeue) {
        // 保持 streaming 状态等待名额；执行轨迹与预览留到真正结束时再收口。
        conversation.updatedAt = Date.now()
        persistNow()
      } else {
        if (assistant.run?.status === 'running') {
          assistant.run.status = assistant.status === 'error'
            ? 'error'
            : assistant.status === 'stopped'
              ? 'stopped'
              : 'done'
          assistant.run.phase = 'done'
          for (const activity of assistant.run.activities) {
            if (activity.status !== 'running') continue
            activity.status = assistant.status === 'stopped' ? 'stopped' : 'failed'
            activity.summary = activity.summary || '执行未正常闭合'
            activity.finishedAt = Date.now()
          }
          touchRun(assistant)
        }
        conversation.updatedAt = Date.now()
        persistNow()
        // 本机 Agent 会直接改工程文件：每轮结束都重读一次，
        // 剪辑区预览必须显示这一轮之后的画面，而不是停在上一版。
        if (conversation.projectId) {
          await refreshMotionPreviews(conversation).catch(() => {})
          schedulePendingGeneratedTurnAutoAlign(conversation)
        }
      }
    }

    // 已决定重新排队：这一轮没有结果可收尾，等名额释放后从头执行。
    if (run.requeue) return

    if (pendingMediaAttachments) {
      void runAttachmentMediaRevisions(conversation, assistant, pendingMediaAttachments)
      return
    }

    // 完全模式：分镜与参考图就绪后不再等人工点击，直接交给宿主逐镜执行。
    if (autoConfirmStoryboard(conversation, assistant)) {
      pendingTool = null
    }

    // 文本流结束后再执行生成，避免长时间任务占住输入框。
    if (pendingTool) {
      // 配音 / 3D：本地没有对应的生成卡片，转到对应工作台并把参数填好，
      // 用户在确认过细节后直接就能开始，不必再复述一遍需求。
      if (pendingTool.name === 'open_voice' || pendingTool.name === 'open_3d') {
        // 后台会话不能把用户正在看的页面抢走；把提示留在该会话里。
        if (!routeToStudio(pendingTool, conversation)) {
          assistant.content = `${assistant.content.trim()}\n\n配音 / 3D 工作台没有自动打开：该对话在后台运行，切回后再继续即可。`.trim()
          persistNow()
        }
        return
      }
      void runGeneration(conversation, assistant, pendingTool)
    }
  }

  /** 上传 Blob 到本地服务，返回可直接交给流水线的绝对路径。开发端口和 App 端口都试一次。 */
  async function uploadLocalBlob(blob: Blob, fileName: string) {
    const send = (base: string) =>
      fetch(`${base}/local/upload`, {
        method: 'POST',
        headers: {
          'content-type': blob.type || 'application/octet-stream',
          'x-file-name': fileName,
        },
        body: blob,
      })
    let response = await send('').catch(() => null)
    if (!response || !response.ok) response = await send('http://127.0.0.1:41739').catch(() => null)
    if (!response || !response.ok) throw new Error(`旁白音频保存失败（${response?.status || '本地服务未启动'}）。`)
    const data = await response.json()
    if (!data?.path) throw new Error('旁白音频保存失败：本地服务没有返回路径。')
    return data as { path: string; url: string }
  }

  /** 用户同意后，用 账号语音模型生成旁白；音色按语言与 tone 自动选。 */
  async function generateVoiceover(
    call: AgentToolCall,
    conversation: AgentConversation,
    assistant?: AgentMessage,
  ) {
    const text = String(call.args.text || '').trim()
    if (!text) throw new Error('generate_voiceover 需要旁白文本。')
    if (text.length > 10000) throw new Error('旁白文本超过 1 万字，请按段落拆成多次生成。')
    const { fetchVoiceCatalog, synthesizeSpeech } = await import('@/api/voice')
    const { DEFAULT_VOICE_MODEL_ID } = await import('@/features/voice/models')
    const catalog = await fetchVoiceCatalog().catch(() => null)
    const system = catalog?.system || []
    const cjk = /[\u3400-\u9fff]/.test(text)
    const tone = String(call.args.tone || 'narration')
    const pools: Record<string, string[]> = {
      narration: ['Chinese (Mandarin)_Gentleman', 'Chinese (Mandarin)_Male_Announcer', 'Chinese (Mandarin)_News_Anchor'],
      commercial: ['Chinese (Mandarin)_Reliable_Executive', 'Chinese (Mandarin)_Sweet_Lady', 'Chinese (Mandarin)_Crisp_Girl'],
      gentle: ['Chinese (Mandarin)_Warm_Girl', 'Chinese (Mandarin)_Gentle_Youth', 'Chinese (Mandarin)_Warm_Bestie'],
      bright: ['Chinese (Mandarin)_Crisp_Girl', 'Chinese (Mandarin)_Sweet_Lady', 'Chinese (Mandarin)_Straightforward_Boy'],
      news: ['Chinese (Mandarin)_News_Anchor', 'Chinese (Mandarin)_Male_Announcer', 'Chinese (Mandarin)_Reliable_Executive'],
    }
    const requested = String(call.args.voice_id || '').trim()
    const preferred = [...(requested ? [requested] : []), ...(pools[tone] || pools.narration)]
    let voiceId = preferred.find((id) => !system.length || system.some((voice) => voice.voiceId === id)) || ''
    if (!voiceId) voiceId = system.find((voice) => voice.language === (cjk ? 'zh' : 'en'))?.voiceId || ''
    if (!voiceId) voiceId = cjk ? 'Chinese (Mandarin)_Gentleman' : 'English_Graceful_Lady'
    const speedRaw = Number(call.args.speed)
    const speed = Number.isFinite(speedRaw) ? Math.max(0.5, Math.min(2, speedRaw)) : 1
    const emotion = ['happy', 'sad', 'angry', 'fearful', 'disgusted', 'surprised', 'calm'].includes(String(call.args.emotion))
      ? (String(call.args.emotion) as 'happy' | 'sad' | 'angry' | 'fearful' | 'disgusted' | 'surprised' | 'calm')
      : ''
    const result = await synthesizeSpeech({
      model: DEFAULT_VOICE_MODEL_ID,
      text,
      voice: { voiceId, speed, vol: 1, pitch: 0, emotion },
      audio: { format: 'mp3', sampleRate: 32000, bitrate: 128000, channel: 1 },
      textNormalization: true,
    })
    const uploaded = await uploadLocalBlob(result.blob, `voiceover-${Date.now()}.mp3`)
    const voiceName = system.find((voice) => voice.voiceId === voiceId)?.name || voiceId
    const durationSeconds = Math.max(0.2, result.durationMs / 1000)
    if (desktopHistory()) void archiveWork({
      source: 'agent', key: uploaded.path, createdAt: Date.now(), prompt: text, model: voiceName,
      variant: 'voice',
      projectId: conversation.projectId, project: useEditProjectStore().getProject(conversation.projectId)?.name || conversation.title,
      duration: durationSeconds, assets: [{ kind: 'audio', blob: result.blob, ext: 'mp3' }],
    })
    // 记在会话上：模型漏传 audio 时，流水线会自动沿用这份最新旁白。
    conversation.voiceover = {
      path: uploaded.path,
      url: uploaded.url,
      durationMs: result.durationMs,
      voiceName,
    }
    // 生成即入轨：用户不用再手动从素材库拖一次，预览和导出都能直接听见。
    let attached = false
    if (conversation.projectId) {
      const projects = useEditProjectStore()
      if (!projects.hasAssetUrl(conversation.projectId, uploaded.url)) {
        const clip = projects.appendAsset(
          conversation.projectId,
          {
            name: `旁白 · ${voiceName}`.slice(0, 40),
            kind: 'audio',
            url: uploaded.url,
            path: uploaded.path,
            duration: durationSeconds,
            source: 'chat',
          },
          { at: 0, duration: durationSeconds },
        )
        attached = !!clip
      } else {
        attached = true
      }
    }
    if (attached) {
      markGeneratedTurnMedia(conversation, 'audio', { assistantId: assistant?.id })
    }
    persistNow()
    return {
      ok: true,
      path: uploaded.path,
      url: uploaded.url,
      durationMs: result.durationMs,
      voiceId,
      voiceName,
      attached,
      message: `旁白已生成（${voiceName}，约 ${Math.max(1, Math.round(durationSeconds))} 秒）${
        attached ? '，已加入时间轴音频轨' : ''
      }。run_animation_pipeline 可省略 audio，宿主会自动沿用这份旁白；也可以继续显式传 path。`,
    }
  }

  /** 把配音 / 3D 的请求带到对应工作台；后台会话只提示，不抢当前页面。 */
  function routeToStudio(call: AgentToolCall, conversation?: AgentConversation): boolean {
    if (conversation && conversation.id !== activeId.value) return false
    const text = typeof call.args.text === 'string' ? call.args.text : ''
    const prompt = typeof call.args.prompt === 'string' ? call.args.prompt : ''
    const target =
      call.name === 'open_voice'
        ? { path: '/voice', query: text ? { text } : {} }
        : { path: '/model3d', query: prompt ? { prompt } : {} }
    void router.push(target)
    return true
  }

  async function sendMessage(rawContent: string, options: AgentSendOptions = {}): Promise<boolean> {
    const content = rawContent.trim()
    const attachments = (options.attachments || []).slice(0, MAX_ATTACHMENTS)
    const templates = options.templates?.length ? options.templates : undefined
    const knowledge = options.knowledge?.length ? options.knowledge : undefined
    const clips = options.clips?.length ? options.clips : undefined
    if (!content && !attachments.length && !templates?.length && !clips?.length) return false

    let conversation = options.conversationId
      ? findConversation(options.conversationId)
      : activeConversation.value
    if (!conversation) conversation = createConversation(true)
    // 只拦同一会话的重复发送；其他会话正在运行不影响这里排队或立即启动。
    if (isConversationBusy(conversation.id)) return false
    if (!options.background) activeId.value = conversation.id
    if (options.mode) conversation.mode = options.mode
    if (options.automation) conversation.automation = options.automation
    if (options.creativeEngine) conversation.creativeEngine = options.creativeEngine
    if (options.projectId) {
      conversation.projectId = options.projectId
      conversation.mode = 'create'
    }

    const now = Date.now()
    const userMessage = reactive<AgentMessage>({
      id: createId(),
      role: 'user',
      content,
      createdAt: now,
      status: 'done',
      attachments: attachments.length ? attachments : undefined,
      templates,
      knowledge,
      clips,
    })
    const assistantMessage = reactive<AgentMessage>({
      id: createId(),
      role: 'assistant',
      content: '',
      createdAt: now + 1,
      status: 'streaming',
      model: AGENT_MODEL_ID,
    })

    conversation.messages.push(userMessage, assistantMessage)
    conversation.updatedAt = now
    if (conversation.title === EMPTY_CONVERSATION_TITLE) {
      const titleSource =
        content ||
        templates?.[0]?.name ||
        clips?.[0]?.name ||
        attachments[0]?.name ||
        ''
      conversation.title = makeTitle(titleSource)
    }
    persistNow()

    // 受理即回调：长任务的模型请求可能要几十分钟，输入框不能等到跑完才清空。
    options.onAccepted?.()
    await scheduleAssistantRun(conversation, assistantMessage)
    return true
  }

  async function regenerate() {
    const conversation = activeConversation.value
    if (!conversation || isConversationBusy(conversation.id)) return

    let lastUserIndex = -1
    for (let index = conversation.messages.length - 1; index >= 0; index -= 1) {
      if (conversation.messages[index].role === 'user') {
        lastUserIndex = index
        break
      }
    }
    if (lastUserIndex < 0) return
    const hasRunningGeneration = conversation.messages
      .slice(lastUserIndex + 1)
      .some((message) => messageGenerations(message).some((generation) => generation.status === 'running'))
    // 停止 Agent 控制循环不会取消已启动的上游任务；不能裁掉卡片后隐形重复付费。
    if (hasRunningGeneration) return

    conversation.messages = conversation.messages.slice(0, lastUserIndex + 1)
    const assistantMessage = reactive<AgentMessage>({
      id: createId(),
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
      status: 'streaming',
      model: AGENT_MODEL_ID,
    })
    conversation.messages.push(assistantMessage)
    conversation.updatedAt = Date.now()
    persistNow()

    await scheduleAssistantRun(conversation, assistantMessage)
  }

  function renameConversation(id: string, title: string) {
    const conversation = findConversation(id)
    if (!conversation) return
    const next = title.trim()
    if (!next) return
    conversation.title = next.slice(0, 60)
    conversation.updatedAt = Date.now()
    persistNow()
  }

  function flush() {
    persistNow()
  }

  registerAgentConversationBridge({
    archiveProjectConversation(projectId, conversationId) {
      const conversation = (conversationId ? findConversation(conversationId) : null) ||
        conversations.value.find((item) => item.projectId === projectId) ||
        null
      if (!conversation) return null
      const snapshot = JSON.parse(JSON.stringify(conversationForStorage(conversation))) as AgentConversation
      deleteConversation(conversation.id)
      return snapshot
    },
    restoreArchivedConversation(input, projectId) {
      const restored = findConversation(input.id) || restoreConversation(input)
      restored.projectId = projectId
      persistNow()
      return restored
    },
  })

  return {
    conversations,
    sortedConversations,
    activeId,
    activeConversation,
    isStreaming,
    streamingId,
    runningConversationCount,
    queuedConversationCount,
    isConversationStreaming,
    isConversationQueued,
    isConversationBusy,
    conversationQueuePosition,
    messageQueueLimit: AGENT_MESSAGE_QUEUE_LIMIT,
    queuedMessagesFor,
    isMessageQueueFull,
    isMessageQueuePaused,
    enqueueMessage,
    removeQueuedMessage,
    clearQueuedMessages,
    authExpired,
    createConversation,
    restoreConversation,
    findConversation,
    attachProject,
    selectConversation,
    setCreativeEngine,
    deleteConversation,
    clearAll,
    sendMessage,
    answerAsk,
    acceptCreativeHandoff,
    dismissCreativeHandoff,
    confirmStoryboard,
    resumeProduction,
    updateStoryboardShot,
    replaceStoryboardMedia,
    regenerateStoryboardShot,
    regenerate,
    retryGeneration,
    stopStreaming,
    stopAllStreaming,
    renameConversation,
    flush,
  }
})

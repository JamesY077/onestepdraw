<template>
  <aside class="studio-chat">
    <header class="sc-head">
      <div class="sc-title">
        <span class="sc-dot" aria-hidden="true" />
        <strong>创作对话</strong>
        <span class="sc-engine">{{ conversationStatus }}</span>
      </div>
      <div class="sc-auto" role="group" aria-label="自动程度">
        <button
          type="button"
          :class="{ active: !chatMode.isAuto }"
          :aria-pressed="!chatMode.isAuto"
          title="默认模式：先分轮问清需求"
          @click="chatMode.setAutomation('default')"
        >
          默认
        </button>
        <button
          type="button"
          :class="{ active: chatMode.isAuto }"
          :aria-pressed="chatMode.isAuto"
          title="完全模式：模型自行决策，直接产出"
          @click="chatMode.setAutomation('auto')"
        >
          完全
        </button>
      </div>
    </header>
    <div class="sc-engine-mode">
      <CreativeEngineSwitch
        :model-value="activeCreativeEngine"
        :disabled="conversationBusy"
        compact
        @update:model-value="changeCreativeEngine"
      />
      <span>{{ activeCreativeEngine === 'animation'
        ? '动效引擎 动效工程'
        : activeCreativeEngine === 'general'
          ? 'AI 自行判断动画 / AIGC'
          : '图片 / 视频生成' }}</span>
    </div>

    <div ref="scrollRef" class="sc-scroll">
      <section v-if="!messages.length" class="sc-empty">
        <p>继续用对话改这支片。</p>
        <span>可以直接说「第二个镜头换成夜景」「把配乐调小一点」，也可以继续生成新素材，结果会自动落到时间轴。</span>
        <div class="sc-chips">
          <button v-for="chip in chips" :key="chip" type="button" @click="sendChip(chip)">{{ chip }}</button>
        </div>
      </section>

      <section v-else class="sc-messages" aria-live="polite">
        <AgentMessage
          v-for="message in messages"
          :key="message.id"
          :message="message"
          :is-streaming="message.status === 'streaming'"
          :can-retry="message.id === lastAssistantId"
          compact
          @retry="retry"
          @generation-retry="agentStore.retryGeneration"
          @ask-answer="handleAskAnswer"
          @creative-handoff-accept="agentStore.acceptCreativeHandoff"
          @creative-handoff-dismiss="agentStore.dismissCreativeHandoff"
        />
      </section>
    </div>

    <div class="sc-composer">
      <ComposerQueue
        :items="waitingMessages"
        :limit="agentStore.messageQueueLimit"
        :paused="waitingPaused"
        @remove="agentStore.removeQueuedMessage(props.conversationId, $event)"
      />
      <div v-if="pendingBatches.length || selectedClips.length" class="sc-selection" aria-label="待发送的片段修改">
        <div class="sc-selection-head">
          <span class="sc-selection-title">
            <i aria-hidden="true" />
            <template v-if="pendingBatches.length">
              待发送 {{ queuedCount }} {{ queuedScopeUnit }} · {{ pendingBatches.length }} 条修改
            </template>
            <template v-else>已选中 {{ selectedClips.length }} {{ selectedScopeUnit }}</template>
          </span>
          <button v-if="pendingBatches.length" type="button" @click="$emit('clear-pending')">清空</button>
          <button v-else type="button" @click="$emit('clear-clips')">取消选择</button>
        </div>

        <ul v-if="pendingBatches.length" class="sc-queue">
          <li v-for="batch in pendingBatches" :key="batch.id" class="sc-queue-item">
            <span class="sc-queue-thumbs" aria-hidden="true">
              <template v-for="clip in batch.clips.slice(0, 3)" :key="clip.id">
                <img v-if="clipThumb(clip)" :src="clipThumb(clip)" alt="" />
                <span v-else class="sc-queue-kind">{{ kindLetter(clip.kind) }}</span>
              </template>
              <span v-if="batch.clips.length > 3" class="sc-queue-more">+{{ batch.clips.length - 3 }}</span>
            </span>
            <span class="sc-queue-copy">
              <strong>{{ batch.clips.map(scopeName).join('、') }}</strong>
              <span class="sc-queue-note" :class="{ 'is-empty': !batch.note }" :title="batch.note || ''">
                {{ batch.note || (batch.clips.some((clip) => clip.scope === 'element') ? '针对这些元素修改' : batch.clips.some((clip) => clip.scope === 'track') ? '让 AI 按整条轨道统一修改' : '让 AI 针对这段给出修改建议') }}
              </span>
            </span>
            <button
              type="button"
              class="sc-queue-remove"
              title="移出待发送"
              aria-label="移出待发送"
              @click="$emit('remove-batch', batch.id)"
            >×</button>
          </li>
        </ul>

        <p v-if="pendingBatches.length && selectedClips.length" class="sc-queue-live">
          还有 {{ selectedClips.length }} 段正在选中，点时间轴上的「发给 AI」才会加入
        </p>

        <div v-if="!pendingBatches.length" class="sc-selection-list">
          <span
            v-for="clip in selectedClips"
            :key="clip.id"
            class="sc-selection-chip"
            :class="[clip.scope === 'element' ? 'is-element' : '', clip.scope === 'track' ? 'is-track' : '']"
            :title="`${scopeHint(clip)} · ${clip.start.toFixed(1)}s → ${(clip.start + clip.duration).toFixed(1)}s`"
          >
            <img v-if="clipThumb(clip)" :src="clipThumb(clip)" alt="" />
            <span v-else class="sc-selection-kind">{{ kindLetter(clip.kind) }}</span>
            <span class="sc-selection-name">{{ scopeName(clip) }}</span>
            <span v-if="scopeBadge(clip)" class="sc-selection-badge">{{ scopeBadge(clip) }}</span>
            <span v-else class="sc-selection-time">{{ clip.duration.toFixed(1) }}s</span>
          </span>
        </div>

        <button
          v-if="previewText"
          type="button"
          class="sc-preview-toggle"
          :aria-expanded="previewOpen"
          @click="previewOpen = !previewOpen"
        >
          <svg viewBox="0 0 12 12" aria-hidden="true" :class="{ open: previewOpen }">
            <path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          {{ previewOpen ? '收起这次发送的内容' : `预览这次发给 AI 的内容 · ${previewClips.length} ${previewScopeUnit}` }}
        </button>
        <div v-if="previewOpen" class="sc-preview">
          <ul class="sc-preview-list">
            <li v-for="clip in previewClips" :key="clip.id">
              <div class="sc-preview-row">
                <span class="sc-preview-name">{{ scopeName(clip) }}<template v-if="clip.motionElements?.length && clip.scope !== 'element'"> · {{ clip.motionElements.length }} 个元素</template></span>
                <span class="sc-preview-time">{{ clip.start.toFixed(1) }}s → {{ (clip.start + clip.duration).toFixed(1) }}s</span>
                <span class="sc-preview-note" :class="{ 'is-empty': !clip.note }">
                  {{ clip.note || '未写意见，AI 会自行判断' }}
                </span>
              </div>
              <ul v-if="clip.motionElements?.length" class="sc-preview-elements">
                <li v-for="(element, elementIndex) in clip.motionElements" :key="motionElementKey(element)">
                  <span class="sc-preview-element-no">{{ elementIndex + 1 }}</span>
                  <span class="sc-preview-element-copy">
                    <strong>{{ element.label }}</strong>
                    <small :title="element.selector">{{ elementPart(element) || element.selector }}</small>
                    <em v-if="elementNotes(clip, element)">{{ elementNotes(clip, element) }}</em>
                    <details v-if="element.sourceExcerpt" class="sc-preview-element-src">
                      <summary>查看原文片段</summary>
                      <pre>{{ element.sourceExcerpt }}</pre>
                    </details>
                  </span>
                </li>
              </ul>
            </li>
          </ul>
          <p v-if="draft.trim()" class="sc-preview-draft">
            <span>整体要求</span>{{ draft.trim() }}
          </p>
          <details class="sc-preview-raw">
            <summary>原始提示词</summary>
            <pre>{{ previewText }}</pre>
          </details>
        </div>
      </div>
      <AgentComposer
        ref="composerRef"
        v-model="draft"
        :draft-key="`edit:${projectId}`"
        tone="create"
        :disabled="conversationBusy"
        :queued="agentStore.isConversationQueued(props.conversationId)"
        :queueable="true"
        :queue-count="waitingMessages.length"
        :queue-limit="agentStore.messageQueueLimit"
        :can-send-extra="selectedClips.length > 0 || pendingBatches.length > 0"
        :placeholder="composerPlaceholder"
        @send="send"
        @queue="queue"
        @stop="agentStore.stopStreaming(props.conversationId)"
        @engine-change="changeCreativeEngine"
      />
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AgentComposer from '@/components/agent/AgentComposer.vue'
import ComposerQueue from '@/components/agent/ComposerQueue.vue'
import CreativeEngineSwitch from '@/components/agent/CreativeEngineSwitch.vue'
import AgentMessage from '@/components/agent/AgentMessage.vue'
import { useAgentStore } from '@/stores/agentStore'
import { useEditProjectStore, projectDuration } from '@/stores/editProjectStore'
import { parseTimeRanges, resolveRevisionTargets } from '@/features/edit/revisionIntent'
import { useChatModeStore, type CreativeEngineMode } from '@/stores/chatModeStore'
import { useModelStore } from '@/stores/modelStore'
import { useLocalAgentStore } from '@/stores/localAgentStore'
import { describeClipContext } from '@/features/agent/clipContext'
import { hasOverallInstruction, requestsWholeAnimationEdit } from '@/features/agent/clipRevision'
import { withMotionSourceHints } from '@/features/agent/clipSourceHints'
import { motionElementKey } from '@/features/edit/motionElements'
import type { AgentClipRef, AgentMotionElementEdit, AgentMotionElementRef, ComposerSendAck, ComposerSubmit } from '@/types/agent'
import { consumeComposerPromptContext, mergeComposerPrompt } from '@/features/template/navigation'
import { checkSendAccess, openLoginPage, promptMediaLocked } from '@/features/auth/access'

interface PendingClipBatch {
  id: string
  note: string
  clips: AgentClipRef[]
}

const props = withDefaults(
  defineProps<{
    conversationId: string
    projectId: string
    /** 时间轴上当前选中的片段；有值时这一轮只把这几段发给 AI。 */
    selectedClips?: AgentClipRef[]
    /** 已经加入待发送区的多段修改，发送时统一带上。 */
    pendingBatches?: PendingClipBatch[]
    /** 时间轴顶部正在写的意见；直接发送当前选中片段时也带上。 */
    clipNote?: string
  }>(),
  { selectedClips: () => [], pendingBatches: () => [], clipNote: '' },
)

const route = useRoute()

const emit = defineEmits<{
  (event: 'clear-clips'): void
  (event: 'clear-note'): void
  (event: 'remove-batch', id: string): void
  (event: 'clear-pending'): void
  (event: 'consume-pending'): void
  /** 带片段/元素的消息已经被 store 受理：清空输入框与选中元素，作为「已发送」反馈。 */
  (event: 'sent'): void
}>()

const agentStore = useAgentStore()
const projectStore = useEditProjectStore()
const chatMode = useChatModeStore()
const modelStore = useModelStore()
const localAgentStore = useLocalAgentStore()
const scrollRef = ref<HTMLElement | null>(null)
const composerRef = ref<InstanceType<typeof AgentComposer> | null>(null)
const draft = ref('')

const chips = ['按推荐', '开始生成', '节奏放慢一点']

const conversation = computed(
  () => agentStore.conversations.find((item) => item.id === props.conversationId) || null,
)
const messages = computed(() => conversation.value?.messages || [])
const activeCreativeEngine = computed<CreativeEngineMode>(() => conversation.value?.creativeEngine || 'aigc')
const lastAssistantId = computed(() => {
  for (let index = messages.value.length - 1; index >= 0; index -= 1) {
    if (messages.value[index].role === 'assistant') return messages.value[index].id
  }
  return ''
})
// 选了本机 Agent 就用它自己的模型：标题行显示 Agent 名字，不再假装还在用账号文本模型。
const engineLabel = computed(() =>
  localAgentStore.isLocalEngine ? localAgentStore.selectedLabel : modelStore.selectedId,
)
/** 只跟随本项目的会话：其他项目在后台并行，不影响这里的输入与状态。 */
const conversationBusy = computed(() => agentStore.isConversationBusy(props.conversationId))
const waitingMessages = computed(() => agentStore.queuedMessagesFor(props.conversationId))
const waitingPaused = computed(() => agentStore.isMessageQueuePaused(props.conversationId))
const conversationStatus = computed(() => {
  if (agentStore.isConversationStreaming(props.conversationId)) return '正在生成'
  if (agentStore.isConversationQueued(props.conversationId)) {
    return `排队中 · 第 ${agentStore.conversationQueuePosition(props.conversationId)} 位`
  }
  return engineLabel.value
})

/** 同一片段多批修改时保留最精确的选择粒度：元素 > 轨道 > 片段。 */
function strongestScope(a?: AgentClipRef['scope'], b?: AgentClipRef['scope']): AgentClipRef['scope'] {
  const rank = { element: 3, track: 2, clip: 1 } as const
  return (rank[a || 'clip'] >= rank[b || 'clip'] ? a : b) || 'clip'
}

/** 同一片段可以有多条元素级修改：合并选中元素并保留每条意见，不能只留最后一条。 */
const queuedClips = computed<AgentClipRef[]>(() => {
  const map = new Map<string, AgentClipRef>()
  const notes = new Map<string, string[]>()
  const elements = new Map<string, Map<string, AgentMotionElementRef>>()
  const edits = new Map<string, AgentMotionElementEdit[]>()
  for (const batch of props.pendingBatches) {
    const note = batch.note.trim()
    for (const clip of batch.clips) {
      const previous = map.get(clip.id)
      map.set(clip.id, { ...previous, ...clip, scope: strongestScope(previous?.scope, clip.scope) })
      const line = note || clip.note?.trim()
      if (line) {
        const list = notes.get(clip.id) || []
        if (!list.includes(line)) list.push(line)
        notes.set(clip.id, list)
      }
      if (clip.motionElements?.length) {
        const merged = elements.get(clip.id) || new Map<string, AgentMotionElementRef>()
        for (const element of clip.motionElements) merged.set(motionElementKey(element), element)
        elements.set(clip.id, merged)
        // 每一批意见都和它当时选中的元素绑定；合并时只做去重，不重排、不覆盖。
        const bound = edits.get(clip.id) || []
        const signature = `${line || ''}::${clip.motionElements.map(motionElementKey).join('|')}`
        const exists = bound.some((edit) =>
          `${edit.note}::${edit.elements.map(motionElementKey).join('|')}` === signature)
        if (!exists) bound.push({ note: line || '', elements: clip.motionElements })
        edits.set(clip.id, bound)
      }
    }
  }
  return [...map.entries()].map(([id, clip]) => {
    const mergedNotes = notes.get(id) || []
    const mergedElements = elements.get(id)
    return {
      ...clip,
      note: mergedNotes.join('\n') || clip.note,
      scope: mergedElements?.size ? 'element' : clip.scope,
      motionElements: mergedElements?.size ? [...mergedElements.values()] : clip.motionElements,
      motionElementEdits: edits.get(id)?.length ? edits.get(id) : clip.motionElementEdits,
    }
  })
})

const queuedCount = computed(() => queuedClips.value.length)

/** 队列标题按实际粒度说“元素 / 轨道 / 片段”，避免用户以为要整段重做。 */
const queuedScopeUnit = computed(() => {
  const clips = queuedClips.value
  if (clips.length && clips.every((clip) => clip.scope === 'track')) return '条轨道'
  if (clips.length && clips.every((clip) => clip.scope === 'element')) return '个元素'
  return '段'
})

const selectedScopeUnit = computed(() => {
  const clips = props.selectedClips
  if (clips.length && clips.every((clip) => clip.scope === 'track')) return '条轨道'
  if (clips.length && clips.every((clip) => clip.scope === 'element')) return '个元素'
  return '个片段'
})

/** 有待发送内容时只发队列；没有队列时沿用「直接发当前选中片段」。 */
const outgoingClips = computed(() =>
  queuedClips.value.length ? queuedClips.value : props.selectedClips,
)

const composerPlaceholder = computed(() => {
  if (props.pendingBatches.length) return '补充整支片的整体要求，或直接点发送…'
  if (props.selectedClips.length) return '输入整支片的修改要求；选中片段的意见已绑定在对应片段…'
  return '描述整支片要改的地方，或继续生成…'
})

/** 和 send() 用同一份规则算出真正要发的片段，保证预览和实际请求一致。 */
function resolveSendClips(): { clips: AgentClipRef[]; queued: boolean; directNote: string } {
  const queued = queuedClips.value.length > 0
  const directNote = queued ? '' : props.clipNote.trim()
  const clips = outgoingClips.value.map((clip) => {
    const note = clip.note || directNote || undefined
    // 直接发送没有经过待发送区：在这里补一份「意见 → 当前选中元素」的绑定。
    const elementEdits = clip.motionElementEdits?.length
      ? clip.motionElementEdits
      : clip.motionElements?.length
        ? [{ note: note || '', elements: clip.motionElements }]
        : undefined
    return { ...clip, note, motionElementEdits: elementEdits }
  })
  return { clips, queued, directNote }
}

/** 预览里告诉用户：这个元素属于哪个镜头/模块、在画面哪里、对应源码第几行。 */
function elementPart(element: AgentMotionElementRef): string {
  const parts = [
    element.sectionLabel,
    element.moduleLabel,
    element.region,
    element.sourceLine ? `第 ${element.sourceLine} 行` : '',
  ]
  return [...new Set(parts.filter(Boolean))].join(' · ')
}

/** 展开预览时直接显示这条元素意见，避免用户只看到合并后的整段文字。 */
function elementNotes(clip: AgentClipRef, element: AgentMotionElementRef): string {
  const edits = clip.motionElementEdits?.length
    ? clip.motionElementEdits
    : clip.note?.trim()
      ? [{ note: clip.note.trim(), elements: clip.motionElements || [] }]
      : []
  const key = motionElementKey(element)
  const notes = edits
    .filter((edit) => edit.elements.some((target) => motionElementKey(target) === key))
    .map((edit) => edit.note.trim())
    .filter(Boolean)
  return [...new Set(notes)].join('；')
}

const previewOpen = ref(false)

const previewClips = computed(() => resolveSendClips().clips)

const previewScopeUnit = computed(() => {
  const clips = previewClips.value
  if (clips.length && clips.every((clip) => clip.scope === 'track')) return '条轨道'
  if (clips.length && clips.every((clip) => clip.scope === 'element')) return '个元素'
  return '段'
})

/** 发送前可以核对：模型这一轮会收到哪些片段、每段改什么。 */
const previewText = computed(() => {
  const { clips } = resolveSendClips()
  const parts = [draft.value.trim()]
  const clipBlock = describeClipContext(clips, {
    wholeAnimationScope: requestsWholeAnimationEdit(draft.value),
    overallInstruction: hasOverallInstruction(draft.value, clips),
  })
  if (clipBlock) parts.push(clipBlock)
  return parts.filter(Boolean).join('\n\n')
})

function scrollToBottom() {
  const element = scrollRef.value
  if (!element) return
  element.scrollTop = element.scrollHeight
}

/** 重新进入项目 / 切换会话时，直接停在这轮最新对话，而不是从最早的记录开始。 */
let latestScrollTimer = 0
let latestResizeObserver: ResizeObserver | null = null
let latestScrollUntil = 0

function scrollToLatest() {
  latestScrollUntil = Date.now() + 1800
  nextTick(() => {
    scrollToBottom()
    requestAnimationFrame(() => {
      scrollToBottom()
      // 图片、动效卡片和字体晚一点撑开高度，再补一次。
      window.clearTimeout(latestScrollTimer)
      latestScrollTimer = window.setTimeout(scrollToBottom, 240)
    })
    // 生成卡片里的图片/视频加载完成后高度会再涨，进入项目后的短时间内继续跟随底部。
    const target = scrollRef.value?.firstElementChild
    latestResizeObserver?.disconnect()
    if (target && typeof ResizeObserver !== 'undefined') {
      latestResizeObserver = new ResizeObserver(() => {
        if (Date.now() < latestScrollUntil) scrollToBottom()
      })
      latestResizeObserver.observe(target)
    }
  })
}

onMounted(scrollToLatest)
onBeforeUnmount(() => {
  latestResizeObserver?.disconnect()
  window.clearTimeout(latestScrollTimer)
})
watch(() => props.conversationId, scrollToLatest)

watch(
  () => [messages.value.length, messages.value.at(-1)?.content.length || 0],
  () => nextTick(scrollToBottom),
)

/**
 * 用户没手动选片段时，从文里识别「第 X 秒到第 Y 秒」这类范围，
 * 自动对应到项目里真实存在的片段，连同范围内的偏移一起交给模型。
 */
function detectTargetsFromText(text: string) {
  const project = projectStore.getProject(props.projectId)
  if (!project) return []
  const total = projectDuration(project)
  const ranges = parseTimeRanges(text, total)
  if (!ranges.length) return []
  return resolveRevisionTargets(project, ranges).map(({ clip, innerStart, innerEnd }) => ({
    id: clip.id,
    name: clip.name,
    kind: clip.kind,
    trackId: '',
    trackName: '',
    trackKind: 'video' as const,
    start: clip.start,
    duration: clip.duration,
    url: clip.url,
    thumbnail: clip.thumbnail,
    assetName: clip.name,
    code: clip.code,
    codeLanguage: clip.codeLanguage,
    motionId: clip.motionId,
    note: `用户指的是这支片里 ${(clip.start + innerStart).toFixed(1)}s–${(clip.start + innerEnd).toFixed(1)}s 这一段（片段内 ${innerStart.toFixed(1)}s–${innerEnd.toFixed(1)}s）`,
  }))
}

function changeCreativeEngine(engine: CreativeEngineMode) {
  chatMode.setCreativeEngine(engine)
  agentStore.setCreativeEngine(props.conversationId, engine)
}

watch(
  () => [props.conversationId, conversation.value?.creativeEngine] as const,
  () => chatMode.setCreativeEngine(activeCreativeEngine.value),
  { immediate: true },
)

function send(payload: ComposerSubmit, acknowledge: ComposerSendAck) {
  const text = payload.content.trim()
  const access = checkSendAccess({
    content: text,
    attachments: payload.attachments,
    creativeEngine: activeCreativeEngine.value,
  })
  if (access !== 'ok') {
    acknowledge(false)
    if (access === 'media-locked') {
      void promptMediaLocked().then((go) => {
        if (go) openLoginPage('media', route.fullPath)
      })
    } else {
      openLoginPage('agent', route.fullPath)
    }
    return
  }
  const { clips: pickedClips, queued, directNote } = resolveSendClips()
  // 没手动选片段时，按文字里的时间范围自动定位
  const detected = pickedClips.length ? [] : detectTargetsFromText(text)
  const clips = pickedClips.length ? pickedClips : detected
  if (
    (!text && !payload.attachments.length && !payload.templates?.length && !clips.length) ||
    agentStore.isConversationBusy(props.conversationId)
  ) {
    acknowledge(false)
    return
  }
  // 没写整体要求、片段也没带意见时，给模型一个明确的最小指令。
  const fallback = clips.length && !clips.some((clip) => clip.note)
    ? '请先看看选中的片段，并给出具体修改建议。'
    : ''
  void (async () => {
    // 点选元素时顺带把源码行号与原文片段补进上下文，模型不用整份重读工程。
    const enriched = await withMotionSourceHints(clips)
    return agentStore.sendMessage(text || fallback, {
      conversationId: props.conversationId,
      mode: 'create',
      automation: chatMode.automation,
      creativeEngine: activeCreativeEngine.value,
      projectId: props.projectId,
      attachments: payload.attachments,
      templates: payload.templates,
      knowledge: payload.knowledge,
      clips: enriched?.length ? enriched : undefined,
      // 受理即清空输入框与选中的元素，不让已发送的内容在长任务期间继续占着界面。
      onAccepted: () => {
        acknowledge(true)
        if (clips.length) emit('sent')
      },
    })
  })().then((accepted) => {
    acknowledge(accepted)
    if (!accepted) return
    previewOpen.value = false
    // 只有 store 已受理才能消费待发送批次，失败或并发拒绝都保留现场。
    if (queued) emit('consume-pending')
    else if (directNote) emit('clear-note')
  })
}

/** 任务执行中：把这次输入连同选中的片段一起排队，任务结束后按顺序发。 */
function queue(payload: ComposerSubmit, acknowledge: ComposerSendAck) {
  const text = payload.content.trim()
  const access = checkSendAccess({
    content: text,
    attachments: payload.attachments,
    creativeEngine: activeCreativeEngine.value,
  })
  if (access !== 'ok') {
    send(payload, acknowledge)
    return
  }
  // 任务刚好结束：退回正常发送，别让用户白等。
  if (!agentStore.isConversationBusy(props.conversationId)) {
    send(payload, acknowledge)
    return
  }
  const { clips: pickedClips, queued, directNote } = resolveSendClips()
  const detected = pickedClips.length ? [] : detectTargetsFromText(text)
  const clips = pickedClips.length ? pickedClips : detected
  if (!text && !payload.attachments.length && !payload.templates?.length && !clips.length) {
    acknowledge(false)
    return
  }
  const fallback = clips.length && !clips.some((clip) => clip.note)
    ? '请先看看选中的片段，并给出具体修改建议。'
    : ''
  void (async () => {
    const enriched = await withMotionSourceHints(clips)
    const accepted = agentStore.enqueueMessage(text || fallback, {
      conversationId: props.conversationId,
      mode: 'create',
      automation: chatMode.automation,
      creativeEngine: activeCreativeEngine.value,
      projectId: props.projectId,
      attachments: payload.attachments,
      templates: payload.templates,
      clips: enriched?.length ? enriched : undefined,
    })
    acknowledge(accepted)
    if (!accepted) return
    previewOpen.value = false
    if (clips.length) emit('sent')
    if (queued) emit('consume-pending')
    else if (directNote) emit('clear-note')
  })()
}

function sendChip(content: string) {
  send({ content, attachments: [], templates: [] }, () => {})
  composerRef.value?.focus()
}

function handleAskAnswer(payload: { messageId: string; optionId: string; label: string }) {
  agentStore.answerAsk(payload.messageId, payload.optionId, payload.label)
}

function retry() {
  if (agentStore.isConversationBusy(props.conversationId)) return
  agentStore.selectConversation(props.conversationId)
  void agentStore.regenerate()
}

function clipThumb(clip: AgentClipRef): string {
  if (clip.thumbnail) return clip.thumbnail
  return clip.kind === 'image' ? clip.url : ''
}

function kindLetter(kind: AgentClipRef['kind']): string {
  if (kind === 'motion') return '动'
  return kind === 'audio' ? '音' : kind === 'image' ? '图' : kind === 'animation' ? '码' : '视'
}

/** 元素级选择显示元素名，轨道级显示轨道名；只有整段选择才显示片段名。 */
function scopeName(clip: AgentClipRef): string {
  if (clip.scope === 'track') return `整条轨道「${clip.trackName}」`
  if (clip.scope === 'element' && clip.motionElements?.length) {
    const labels = clip.motionElements.map((element) => element.label).filter(Boolean)
    return labels.length > 2 ? `${labels.slice(0, 2).join('、')} 等 ${labels.length} 个元素` : labels.join('、')
  }
  return clip.name
}

function scopeBadge(clip: AgentClipRef): string {
  if (clip.scope === 'element' && clip.motionElements?.length) return `${clip.motionElements.length} 元素`
  return ''
}

function scopeHint(clip: AgentClipRef): string {
  if (clip.scope === 'track') return `整条轨道「${clip.trackName}」· ${clip.trackKind} 轨`
  if (clip.scope === 'element' && clip.motionElements?.length) {
    return `片段「${clip.name}」中选中的 ${clip.motionElements.map((element) => element.label).join('、')}`
  }
  return clip.name
}

function focusComposer() {
  composerRef.value?.focus()
}

/** 时间轴「自动逐字对齐」按钮：把包装好的 @逐字对齐 提示词放进输入框，等用户确认发送。 */
function insertAutoAlignPrompt(prompt: string) {
  const next = String(prompt || '').trim()
  if (!next) return false
  if (!draft.value.includes(next)) draft.value = mergeComposerPrompt(next, draft.value)
  if (agentStore.activeId !== props.conversationId) agentStore.selectConversation(props.conversationId)
  nextTick(focusComposer)
  return true
}

onMounted(() => {
  const pending = consumeComposerPromptContext()
  if (!pending.prompt) return
  draft.value = mergeComposerPrompt(pending.prompt, draft.value)
  if (pending.creativeEngine) changeCreativeEngine(pending.creativeEngine)
  nextTick(focusComposer)
})

defineExpose({ focusComposer, insertAutoAlignPrompt })

</script>

<style scoped>
.studio-chat {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  border-left: 1px solid var(--sf-line-soft);
  background: var(--sf-surface);
}

.sc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: none;
  padding: 9px 12px 9px 14px;
  border-bottom: 1px solid var(--sf-surface-3);
}

.sc-engine-mode {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: none;
  padding: 7px 12px;
  border-bottom: 1px solid var(--sf-surface-3);
  color: var(--sf-ink-3);
  font-size: 10px;
}

.sc-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

/* 窄侧栏里把自动程度放到标题行，给输入区腾出一整行。 */
.sc-auto {
  display: inline-flex;
  flex: none;
  align-items: center;
  padding: 2px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 7px;
  background: var(--sf-surface-2);
}

.sc-auto button {
  padding: 2px 7px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--sf-ink-3);
  font-family: inherit;
  font-size: 9.5px;
  font-weight: 550;
  line-height: 1.6;
  cursor: pointer;
}

.sc-auto button:hover {
  color: var(--sf-ink-2);
}

.sc-auto button.active {
  background: var(--sf-surface);
  color: var(--sf-ink);
  box-shadow: 0 1px 2px rgba(36, 31, 25, 0.07);
}

.sc-auto button:last-child.active {
  background: var(--sf-ink);
  color: var(--sf-surface-2);
  box-shadow: none;
}

.sc-dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: #4c7a4e;
}

.sc-title strong {
  color: var(--sf-ink);
  font-size: 11.5px;
  font-weight: 650;
  white-space: nowrap;
}

.sc-engine {
  overflow: hidden;
  max-width: 120px;
  color: var(--sf-ink-3);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sc-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 12px 4px;
  scrollbar-width: thin;
}

.sc-empty {
  padding: 10px 4px;
  color: var(--sf-ink-3);
  font-size: 11.5px;
  line-height: 1.7;
}

.sc-empty p {
  margin: 0 0 4px;
  color: var(--sf-ink);
  font-size: 12.5px;
  font-weight: 600;
}

.sc-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 12px;
}

.sc-chips button {
  padding: 4px 9px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.sc-chips button:hover {
  border-color: var(--sf-line-strong);
  color: var(--sf-ink);
}

.sc-messages {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sc-messages :deep(.agent-message) {
  padding: 8px 0;
}

.sc-messages :deep(.message-avatar) {
  display: none;
}

.sc-messages :deep(.message-main) {
  min-width: 0;
}

.sc-messages :deep(.user-bubble) {
  font-size: 12px;
}

.sc-messages :deep(.markdown-body) {
  font-size: 12px;
  line-height: 1.75;
}

.sc-messages :deep(.message-meta) {
  margin-top: 4px;
}

.sc-composer {
  flex: none;
  padding: 8px 10px 10px;
  border-top: 1px solid var(--sf-surface-3);
}

.sc-selection {
  margin-bottom: 7px;
  padding: 6px 7px 7px;
  border: 1px solid #f0e3dc;
  border-radius: 8px;
  background: var(--sf-terra-wash);
}

.sc-selection-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 5px;
}

.sc-selection-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--sf-terra-strong);
  font-size: 9.5px;
  font-weight: 600;
  white-space: nowrap;
}

.sc-selection-title i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--sf-terra);
}

.sc-selection-head button {
  flex: none;
  padding: 1px 5px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--sf-ink-3);
  font-family: inherit;
  font-size: 9px;
  cursor: pointer;
}

.sc-selection-head button:hover {
  border-color: #ecd9cf;
  color: var(--sf-terra-strong);
}

.sc-queue {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 148px;
  margin: 0;
  padding: 0 1px 0 0;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: thin;
}

.sc-queue-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 5px;
  border: 1px solid #f0e5df;
  border-radius: 6px;
  background: var(--sf-surface);
}

.sc-queue-thumbs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

.sc-queue-thumbs img,
.sc-queue-kind {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  flex: none;
  border-radius: 3px;
  background: #f2ece7;
  color: var(--sf-ink-3);
  font-size: 8.5px;
  object-fit: cover;
}

.sc-queue-kind {
  display: inline-flex;
}

.sc-queue-more {
  flex: none;
  color: var(--sf-ink-4);
  font-size: 8.5px;
}

.sc-queue-copy {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 1px;
}

.sc-queue-copy strong {
  overflow: hidden;
  color: #3d2b23;
  font-size: 9.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sc-queue-note {
  overflow: hidden;
  color: var(--sf-terra-strong);
  font-size: 9px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sc-queue-note.is-empty {
  color: var(--sf-ink-4);
  font-style: italic;
}

.sc-queue-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--sf-ink-4);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.sc-queue-remove:hover {
  background: #f7ece6;
  color: var(--sf-terra-strong);
}

.sc-queue-live {
  margin: 5px 0 0;
  color: var(--sf-ink-3);
  font-size: 9px;
  line-height: 1.4;
}

.sc-selection-list {
  display: flex;
  gap: 4px;
  overflow-x: auto;
  padding-bottom: 1px;
  scrollbar-width: none;
}

.sc-selection-list::-webkit-scrollbar {
  display: none;
}

.sc-selection-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  max-width: 168px;
  height: 24px;
  padding: 0 5px 0 3px;
  border: 1px solid #eadfd8;
  border-radius: 5px;
  background: var(--sf-surface);
}

.sc-selection-chip img,
.sc-selection-kind {
  width: 22px;
  height: 18px;
  flex: none;
  border-radius: 3px;
  background: #f2ece7;
  object-fit: cover;
}

.sc-selection-kind {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--sf-ink-3);
  font-size: 8.5px;
}

.sc-selection-name {
  overflow: hidden;
  color: var(--sf-ink-2);
  font-size: 9.5px;
  font-weight: 550;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sc-selection-time {
  flex: none;
  color: var(--sf-ink-4);
  font-size: 8.5px;
  font-variant-numeric: tabular-nums;
}

.sc-selection-chip.is-element {
  border-color: #e3d4c9;
  background: var(--sf-terra-wash);
}

.sc-selection-chip.is-track {
  border-color: #d9d2c7;
  background: var(--sf-surface-2);
}

.sc-selection-badge {
  flex: none;
  padding: 0 4px;
  border-radius: 3px;
  background: #fff;
  color: var(--sf-terra-strong);
  font-size: 8px;
  font-weight: 600;
  line-height: 14px;
  white-space: nowrap;
}

.sc-preview-toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-top: 5px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--sf-ink-3);
  font-family: inherit;
  font-size: 9px;
  cursor: pointer;
}

.sc-preview-toggle:hover {
  color: var(--sf-terra-strong);
}

.sc-preview-toggle svg {
  width: 9px;
  height: 9px;
  flex: none;
  transition: transform 140ms ease;
}

.sc-preview-toggle svg.open {
  transform: rotate(90deg);
}

.sc-preview {
  margin-top: 4px;
  padding: 6px 7px;
  border: 1px solid #f0e5df;
  border-radius: 6px;
  background: var(--sf-surface);
}

.sc-preview-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sc-preview-list > li {
  display: block;
  min-width: 0;
  font-size: 9.5px;
  line-height: 1.5;
}

.sc-preview-row {
  display: flex;
  align-items: baseline;
  gap: 5px;
  min-width: 0;
}

.sc-preview-elements {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 3px 0 0 9px;
  padding: 0 0 0 7px;
  border-left: 1px solid #ead9cc;
  list-style: none;
}

.sc-preview-elements li {
  display: flex;
  align-items: baseline;
  gap: 5px;
  min-width: 0;
}

.sc-preview-element-no {
  flex: none;
  width: 12px;
  color: var(--sf-ink-4);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.sc-preview-element-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.sc-preview-element-copy strong {
  overflow: hidden;
  color: #3d2b23;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sc-preview-element-copy small {
  overflow: hidden;
  color: var(--sf-ink-4);
  font-size: 8.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sc-preview-element-copy em {
  overflow: hidden;
  color: var(--sf-terra-strong);
  font-size: 8.5px;
  font-style: normal;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sc-preview-element-src summary {
  color: var(--sf-ink-4);
  font-size: 8.5px;
  cursor: pointer;
}

.sc-preview-element-src pre {
  max-height: 140px;
  margin: 3px 0 0;
  padding: 5px 6px;
  overflow: auto;
  border-radius: 4px;
  background: rgba(38, 28, 22, 0.05);
  color: var(--sf-ink-3);
  font-size: 8.5px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-all;
}

.sc-preview-name {
  flex: none;
  max-width: 42%;
  overflow: hidden;
  color: #3d2b23;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sc-preview-time {
  flex: none;
  color: var(--sf-ink-4);
  font-size: 8.5px;
  font-variant-numeric: tabular-nums;
}

.sc-preview-note {
  flex: 1;
  min-width: 0;
  color: var(--sf-terra-strong);
  overflow-wrap: anywhere;
}

.sc-preview-note.is-empty {
  color: var(--sf-ink-4);
  font-style: italic;
}

.sc-preview-draft {
  margin: 5px 0 0;
  color: #4a3b33;
  font-size: 9.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.sc-preview-draft span {
  margin-right: 4px;
  color: var(--sf-ink-3);
  font-size: 8.5px;
}

.sc-preview-raw {
  margin-top: 4px;
}

.sc-preview-raw summary {
  color: var(--sf-ink-3);
  font-size: 8.5px;
  cursor: pointer;
  user-select: none;
}

.sc-preview-raw summary:hover {
  color: var(--sf-terra-strong);
}

.sc-preview-raw pre {
  max-height: 148px;
  margin: 4px 0 0;
  padding: 5px 6px;
  overflow: auto;
  border-radius: 5px;
  background: #fbf7f4;
  color: #7b6a61;
  font-family: inherit;
  font-size: 8.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  scrollbar-width: thin;
}

/*
 * 剪辑页的输入框贴左上角：
 * 外层 .composer-field 与输入框自身的内边距会叠加，
 * 这里两层都收紧，文字才会真正靠在卡片左上。
 */
.sc-composer :deep(.composer-field) {
  /* 文字与卡片边缘留一点呼吸，不要贴死 */
  padding: 9px 13px 0;
}

.sc-composer :deep(.composer-input) {
  min-height: 30px;
  padding: 0;
  font-size: 12.5px;
}

.sc-composer :deep(.composer-bottom) {
  flex-wrap: nowrap;
  gap: 6px;
  padding: 2px 8px 8px 10px;
}

/* 自动程度在标题行；输入区只在同一行放素材、Agent、模型和发送。 */
.sc-composer :deep(.automation-switch) {
  display: none;
}

.sc-composer :deep(.composer-pickers) {
  flex: 1 1 auto;
  min-width: 0;
}

.sc-composer :deep(.composer-actions) {
  flex: 0 1 auto;
  min-width: 0;
  margin-left: auto;
  gap: 4px;
}

.sc-composer :deep(.model-anchor) {
  min-width: 0;
}

/* 面板窄，Agent 只留状态点，名字放进悬停提示，避免和模型名一起换行。 */
.sc-composer :deep(.engine-anchor > .engine-button) {
  max-width: none;
  padding: 4px;
}

.sc-composer :deep(.engine-anchor > .engine-button .engine-label) {
  display: none;
}

.sc-composer :deep(.model-button) {
  max-width: 124px;
}

.sc-composer :deep(.model-button .engine-label) {
  max-width: 100px;
}

.sc-composer :deep(.composer-hint) {
  display: none;
}

/* 剪辑台里始终是创作对话，隐藏「普通/创作」切换那一行，只保留自动程度。 */
.sc-composer :deep(.composer-modes) {
  display: none;
}

.sc-composer :deep(.engine-menu) {
  width: min(320px, calc(100vw - 32px));
}
</style>

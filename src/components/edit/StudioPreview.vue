<template>
  <div class="stage">
    <div ref="viewportRef" class="stage-viewport">
      <div
        class="stage-frame"
        :style="{ width: `${frameSize.width}px`, height: `${frameSize.height}px` }"
      >
        <div ref="stageCanvasRef" class="stage-canvas">
          <template v-for="item in mediaNodes" :key="item.key">
            <video
              v-if="item.clip.kind === 'video'"
              :ref="(el) => setVideoRef(item.clip.id, el)"
              class="stage-video"
              :class="{ 'is-idle': !visibleSet.has(item.clip.id) }"
              :src="item.clip.url"
              :poster="item.clip.thumbnail || undefined"
              playsinline
              preload="auto"
              @loadedmetadata="syncMedia"
              @seeked="syncMedia"
            />
            <img
              v-else-if="item.clip.kind === 'image'"
              class="stage-media"
              :class="{ 'is-idle': !visibleSet.has(item.clip.id) }"
              :ref="(el: unknown) => setVisualRef(item.clip.id, el)"
              :src="item.clip.url"
              alt=""
            />
            <hyperframes-player
              v-else-if="item.clip.kind === 'motion'"
              :ref="(el: unknown) => setMotionRef(item.clip.id, el)"
              class="stage-media stage-animation stage-motion"
              :class="{ 'is-idle': !visibleSet.has(item.clip.id) }"
              :src="item.src"
              :title="item.clip.name"
              disable-click-to-play
              low-power-idle
              @ready="onMotionReady(item.clip)"
              @timeupdate="syncMotion(item.clip)"
            />
            <iframe
              v-else-if="item.clip.kind === 'animation' && item.clip.codeLanguage !== 'jsx' && item.clip.codeLanguage !== 'tsx'"
              :ref="(el: unknown) => setVisualRef(item.clip.id, el)"
              class="stage-media stage-animation"
              :class="{ 'is-idle': !visibleSet.has(item.clip.id) }"
              :src="item.clip.url"
              :title="item.clip.name"
              sandbox="allow-scripts"
            />
            <div
              v-else-if="item.clip.kind === 'animation'"
              :ref="(el: unknown) => setVisualRef(item.clip.id, el)"
              class="stage-media animation-source-placeholder"
              :class="{ 'is-idle': !visibleSet.has(item.clip.id) }"
            >
              <strong>{{ item.clip.codeLanguage?.toUpperCase() }} 代码动画</strong>
              <span>选中片段发给 AI 可直接修改原源码</span>
            </div>
            <audio
              v-else
              :ref="(el) => setAudioRef(item.clip.id, el)"
              :src="item.clip.url"
              preload="auto"
              @loadedmetadata="syncMedia"
              @seeked="syncMedia"
            />
          </template>

          <div v-if="activeCaption" class="stage-caption" :key="activeCaption.id">
            {{ activeCaption.text }}
          </div>

          <div v-if="safeArea && visibleSet.size" class="safe-guides" aria-hidden="true">
            <div class="safe-guide safe-guide--action" />
            <div class="safe-guide safe-guide--title" />
            <span class="safe-guide-note">5% 动作安全区 · 10% 文字安全区</span>
          </div>

          <div
            v-if="selectionClip"
            class="motion-selection-layer"
            @pointerdown="startMotionSelection"
            @pointermove="moveMotionSelection"
            @pointerup="finishMotionSelection"
            @pointercancel="cancelMotionSelection"
          >
            <div
              v-for="box in selectionBoxes"
              :key="box.key"
              class="motion-selection-box"
              :class="{ 'is-moving': moveDrag?.key === box.key }"
              :style="selectionBoxStyle(box)"
            >
              <span>{{ box.label }}</span>
              <em v-if="box.sectionLabel || box.moduleLabel || box.region || box.sourceLine">
                {{ [box.sectionLabel, box.moduleLabel, box.region, box.sourceLine ? `第 ${box.sourceLine} 行` : ''].filter(Boolean).join(' · ') }}
              </em>
              <!-- 工具栏自己吞掉指针事件：否则 pointerup 会冒泡到选择层，
                   重新点选一次元素，把「确认删除」的待确认状态清掉，删除永远点不下去。 -->
              <div
                v-if="selectionBoxes.length === 1"
                class="motion-selection-tools"
                @pointerdown.stop
                @pointerup.stop
                @pointermove.stop
              >
                <button
                  v-if="box.textEditable"
                  type="button"
                  title="修改这段文字"
                  @click.stop="beginTextEdit(box)"
                >改字</button>
                <button
                  type="button"
                  class="is-danger"
                  :class="{ 'is-armed': deleteArmedKey === box.key }"
                  :title="deleteArmedKey === box.key ? '再点一次确认删除' : '删除这个元素'"
                  @click.stop="requestDelete(box)"
                >{{ deleteArmedKey === box.key ? '确认删除' : '删除' }}</button>
              </div>
            </div>
            <div v-if="textEdit" class="motion-text-edit" :style="textEditStyle" @pointerdown.stop @pointerup.stop @pointermove.stop>
              <input
                ref="textEditInputRef"
                v-model="textEdit.value"
                type="text"
                maxlength="200"
                @keydown.enter.prevent="applyTextEdit"
                @keydown.esc.prevent="cancelTextEdit"
              />
              <button type="button" @click="applyTextEdit">确定</button>
              <button type="button" class="is-ghost" @click="cancelTextEdit">取消</button>
            </div>
            <div v-if="marquee" class="motion-marquee" :style="marqueeStyle" />
            <div v-if="!selectedMotionElements.length && !marquee" class="motion-selection-hint">
              点击选择 · 拖动框选 · Shift 单击加选/取消
            </div>
          </div>

          <div v-if="!visibleSet.size" class="stage-empty">
            <template v-if="hasClips">
              <p>当前时间点没有画面</p>
              <span>拖动播放头，或双击轨道上的片段跳到它的开头。</span>
            </template>
            <template v-else>
              <p>时间轴还是空的</p>
              <span>把左侧素材拖到轨道，或描述你要的画面。</span>
            </template>
          </div>
        </div>
      </div>
    </div>

    <footer class="stage-bar">
      <div class="stage-transport">
        <button
          type="button"
          class="stage-play"
          :title="playing ? '暂停（空格）' : '播放（空格）'"
          @click="$emit('toggle-play')"
        >
          <svg v-if="!playing" viewBox="0 0 24 24" fill="currentColor"><path d="M9 6.2v11.6l9.8-5.8z" /></svg>
          <svg v-else viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="6" width="3.4" height="12" rx="1" /><rect x="13.6" y="6" width="3.4" height="12" rx="1" /></svg>
        </button>
        <button type="button" class="stage-skip" title="回到开头" @click="$emit('seek', 0)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M6 5v14M18 6l-8 6 8 6z" />
          </svg>
        </button>
        <span class="stage-time">{{ timeText }}</span>
      </div>
      <div class="stage-actions">
        <button
          type="button"
          class="stage-safe"
          :class="{ active: safeArea }"
          :aria-pressed="safeArea"
          title="显示动作与文字安全区"
          @click="safeArea = !safeArea"
        >
          安全区
        </button>
        <span class="stage-meta">{{ project.aspectRatio }} · {{ project.resolution }} · {{ project.fps }}fps</span>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  watch,
} from 'vue'
import '@hyperframes/player'
import type { HyperframesPlayer as HFPlayer } from '@hyperframes/player'
import type { CaptionCue, EditProject, TimelineClip } from '@/types/edit'
import type { AgentMotionElementRef } from '@/types/agent'
import { projectDuration } from '@/stores/editProjectStore'
import { useMotionStore } from '@/stores/motionStore'
import {
  collapseMotionAncestors,
  isSelectableMotionElement,
  motionElementKey,
  snapshotMotionElement,
} from '@/features/edit/motionElements'
import { playhead } from '@/features/edit/playhead'
import { clipOpacityAt, clipVolumeAt } from '@/features/edit/keyframes'
import { clipStretch } from '@/features/edit/clipTiming'

const props = withDefaults(defineProps<{
  project: EditProject
  playing: boolean
  selectedMotionElements?: AgentMotionElementRef[]
  motionSelectionClipId?: string
}>(), {
  selectedMotionElements: () => [],
  motionSelectionClipId: '',
})

const safeArea = ref(false)

const emit = defineEmits<{
  (event: 'toggle-play'): void
  (event: 'seek', time: number): void
  (event: 'pause'): void
  (event: 'select-motion-elements', payload: {
    clipId: string
    elements: AgentMotionElementRef[]
    mode: 'replace' | 'add' | 'toggle'
  }): void
  /** 预览框里的直接操作：删除 / 改文字 / 拖动，由宿主写回工程源码。 */
  (event: 'edit-motion-element', payload: {
    clipId: string
    element: AgentMotionElementRef
    action: 'delete' | 'text' | 'move'
    text?: string
    dx?: number
    dy?: number
  }): void
}>()

const motionStore = useMotionStore()
const videoRefs = new Map<string, HTMLVideoElement>()
const audioRefs = new Map<string, HTMLAudioElement>()
const motionRefs = new Map<string, HFPlayer>()
const visualRefs = new Map<string, HTMLElement>()
const motionReadyFrames = new Map<string, number>()

const duration = computed(() => projectDuration(props.project))

/** 预览框严格按项目比例缩放，避免容器被拉高后画面变形、留大黑边。 */
const viewportRef = ref<HTMLElement | null>(null)
const stageCanvasRef = ref<HTMLElement | null>(null)
const frameSize = reactive({ width: 0, height: 0 })
let frameObserver: ResizeObserver | null = null

function fitFrame() {
  const element = viewportRef.value
  if (!element) return
  const [rawW, rawH] = props.project.aspectRatio.split(':').map((value) => Number(value) || 1)
  const availableWidth = element.clientWidth
  const availableHeight = element.clientHeight
  if (!availableWidth || !availableHeight) return
  const scale = Math.min(availableWidth / rawW, availableHeight / rawH)
  frameSize.width = Math.max(1, Math.floor(rawW * scale))
  frameSize.height = Math.max(1, Math.floor(rawH * scale))
  queueSelectionRefresh()
}

onMounted(() => {
  fitFrame()
  if (typeof ResizeObserver !== 'undefined' && viewportRef.value) {
    frameObserver = new ResizeObserver(fitFrame)
    frameObserver.observe(viewportRef.value)
  }
  window.addEventListener('resize', fitFrame)
  refreshActive()
  paintTime()
  void nextTick(syncMedia)
})

onBeforeUnmount(() => {
  frameObserver?.disconnect()
  frameObserver = null
  window.removeEventListener('resize', fitFrame)
  if (selectionFrame) cancelAnimationFrame(selectionFrame)
  for (const frame of motionReadyFrames.values()) cancelAnimationFrame(frame)
  motionReadyFrames.clear()
})

watch(() => props.project.aspectRatio, () => nextTick(fitFrame))

const hasClips = computed(() => props.project.tracks.some((track) => track.clips.length > 0))

/** 动效源码更新后给预览地址带上版本参数：WebView 即使命中旧缓存也会重新加载最新工程。 */
function versionedMotionPreviewUrl(url: string, version: number) {
  if (!url || !(version > 0)) return url
  return `${url}${url.includes('?') ? '&' : '?'}v=${version}`
}

/** 只依赖 project 与源码版本：播放过程中不重建媒体节点。 */
const mediaNodes = computed(() => {
  const list: Array<{ key: string; clip: TimelineClip; src: string }> = []
  for (const track of props.project.tracks) {
    for (const clip of track.clips) {
      const sourceVersion = clip.kind === 'motion' && clip.motionId
        ? motionStore.stateOf(clip.motionId).sourceVersion
        : 0
      // assetId 会随源码替换变化：iframe / Player 必须重建，不能沿用旧文档继续显示上一版画面。
      const src = clip.kind === 'motion'
        ? versionedMotionPreviewUrl(clip.url, sourceVersion)
        : clip.url
      list.push({ key: `${track.id}-${clip.id}-${clip.assetId || ''}-v${sourceVersion}`, clip, src })
    }
  }
  return list
})

const clipIndex = computed(() => {
  const map = new Map<string, { track: EditProject['tracks'][number]; clip: TimelineClip }>()
  for (const track of props.project.tracks) {
    for (const clip of track.clips) map.set(clip.id, { track, clip })
  }
  return map
})

/** 当前时间点可见的片段集合：只有集合变化时才触发重渲染。 */
const visibleSet = shallowRef<Set<string>>(new Set())
const activeCaption = shallowRef<CaptionCue | null>(null)
const selectionClip = computed(() => {
  for (let index = mediaNodes.value.length - 1; index >= 0; index -= 1) {
    const clip = mediaNodes.value[index].clip
    if (clip.kind === 'motion' && visibleSet.value.has(clip.id)) return clip
  }
  return null
})
let lastSignature = ''

const timeText = ref('00:00.00 / 00:00.00')
let lastPaint = -1

function refreshActive() {
  const time = playhead.value
  const caption = (props.project.captions || []).find(
    (cue) => time >= cue.start && time < cue.start + cue.duration,
  ) || null
  if (caption?.id !== activeCaption.value?.id || caption?.text !== activeCaption.value?.text) {
    activeCaption.value = caption
  }
  const ids: string[] = []
  for (const track of props.project.tracks) {
    for (const clip of track.clips) {
      if (time >= clip.start - 0.001 && time < clip.start + clip.duration) ids.push(clip.id)
    }
  }
  // 播放头正好停在片段末尾时继续显示最后一帧，避免片尾（尤其是工程总长）变成黑屏。
  if (!ids.length && time > 0) {
    const epsilon = 1 / Math.max(1, props.project.fps || 30)
    for (const track of props.project.tracks) {
      for (const clip of track.clips) {
        if (Math.abs(time - (clip.start + clip.duration)) < epsilon) ids.push(clip.id)
      }
    }
  }
  const signature = ids.join('|')
  if (signature === lastSignature) return
  lastSignature = signature
  visibleSet.value = new Set(ids)
}

function paintTime() {
  const time = playhead.value
  if (Math.abs(time - lastPaint) < 0.09 && time !== 0 && time !== duration.value) return
  lastPaint = time
  timeText.value = `${formatTime(time)} / ${formatTime(duration.value)}`
}

function setVideoRef(id: string, el: unknown) {
  if (el instanceof HTMLVideoElement) {
    videoRefs.set(id, el)
    visualRefs.set(id, el)
  } else {
    videoRefs.delete(id)
    visualRefs.delete(id)
  }
}

function setVisualRef(id: string, el: unknown) {
  if (el instanceof HTMLElement) visualRefs.set(id, el)
  else visualRefs.delete(id)
}

function setAudioRef(id: string, el: unknown) {
  if (el instanceof HTMLAudioElement) audioRefs.set(id, el)
  else audioRefs.delete(id)
}

function setMotionRef(id: string, el: unknown) {
  if (el instanceof HTMLElement && el.tagName === 'HYPERFRAMES-PLAYER') {
    const player = el as HFPlayer
    motionRefs.set(id, player)
    visualRefs.set(id, player)
    const clip = clipIndex.value.get(id)?.clip
    if (clip) waitForMotionReady(clip)
  } else {
    motionRefs.delete(id)
    visualRefs.delete(id)
  }
}

/** 有些工程会在组件挂载前就完成 ready；轮询补上首次范围和首帧定位。 */
function waitForMotionReady(clip: TimelineClip) {
  const previous = motionReadyFrames.get(clip.id)
  if (previous) cancelAnimationFrame(previous)
  const player = motionRefs.get(clip.id)
  if (!player) return
  let attempts = 0
  const tick = () => {
    if (motionRefs.get(clip.id) !== player) {
      motionReadyFrames.delete(clip.id)
      return
    }
    if (player.ready) {
      motionReadyFrames.delete(clip.id)
      syncMotion(clip, true)
      return
    }
    if (attempts++ > 240) {
      motionReadyFrames.delete(clip.id)
      return
    }
    motionReadyFrames.set(clip.id, requestAnimationFrame(tick))
  }
  tick()
}

/** Player ready 后再下发范围与播放头，避免工程加载期间丢掉第一次 seek。 */
function onMotionReady(clip: TimelineClip) {
  syncMotion(clip, true)
  queueSelectionRefresh()
}

function syncMotion(clip: TimelineClip, force = false) {
  const player = motionRefs.get(clip.id)
  if (!player?.ready) return
  const item = clipIndex.value.get(clip.id)
  const active = visibleSet.value.has(clip.id)
  const trimStart = clip.trimStart || 0
  const source = sourceDurationOf(clip)
  const rangeEnd = source > 0
    ? Math.min(trimStart + clip.duration, source)
    : trimStart + clip.duration
  const rate = clipRate(clip)
  if (player.rangeStart !== trimStart) player.rangeStart = trimStart
  if (player.rangeEnd !== rangeEnd) player.rangeEnd = rangeEnd
  if (Math.abs((player.playbackRate || 1) - rate) > 0.001) player.playbackRate = rate
  player.volume = item?.track.muted ? 0 : clipVolumeAt(clip, playhead.value - clip.start)

  if (!active) {
    if (!player.paused) player.pause()
    return
  }
  const target = targetTime(clip)
  // seek() 会暂停 Player；只有拖动播放头或漂移明显时才调用，避免每帧重启动效。
  const drift = Math.abs(player.currentTime - target)
  if (force || (!props.playing && drift > 0.025) || (props.playing && drift > 0.3)) {
    player.seek(target)
  }
  if (props.playing && target < rangeEnd - 1 / 30 && player.paused) player.play()
  else if (!props.playing && !player.paused) player.pause()
}

/** 素材/动效工程的源时长（秒）；图片或旧数据缺失时返回 0。 */
function sourceDurationOf(clip: TimelineClip): number {
  if (clip.kind !== 'video' && clip.kind !== 'motion') return 0
  const source = props.project.assets?.find((asset) =>
    asset.id === clip.assetId ||
    (clip.kind === 'motion' && !!clip.motionId && asset.motionId === clip.motionId),
  )
  return Number(source?.duration || 0)
}

/** 片段超出素材可用长度时按比例慢放；预览和导出用同一套倍率。 */
function clipRate(clip: TimelineClip): number {
  if (clip.kind !== 'video' && clip.kind !== 'motion') return 1
  return 1 / clipStretch(clip, sourceDurationOf(clip))
}

function targetTime(clip: TimelineClip): number {
  // 片尾仍要显示最后一帧：Player 在精确 duration 处会渲染成空白，回退一帧。
  const frame = 1 / Math.max(1, props.project.fps || 30)
  const end = Math.max(0, clip.duration - frame)
  const offset = Math.min(end, Math.max(0, playhead.value - clip.start))
  const rate = clipRate(clip)
  const time = (clip.trimStart || 0) + offset * rate
  const source = sourceDurationOf(clip)
  if (clip.kind === 'motion' && source > 0) {
    return Math.min(Math.max(0, source - frame), time)
  }
  return time
}

let previousActive: string[] = []

function syncMedia() {
  const active = visibleSet.value
  for (const [id, element] of visualRefs) {
    const clip = clipIndex.value.get(id)?.clip
    if (!clip) continue
    element.style.opacity = active.has(id)
      ? String(clipOpacityAt(clip, playhead.value - clip.start))
      : '0'
  }
  for (const id of previousActive) {
    if (active.has(id)) continue
    const el = videoRefs.get(id) || audioRefs.get(id)
    if (el && !el.paused) el.pause()
    const motionPlayer = motionRefs.get(id)
    if (motionPlayer && !motionPlayer.paused) motionPlayer.pause()
  }
  for (const id of active) {
    const item = clipIndex.value.get(id)
    if (!item) continue
    const { track, clip } = item
    if (clip.kind === 'motion') {
      syncMotion(clip)
      continue
    }
    const el = clip.kind === 'video'
      ? videoRefs.get(clip.id)
      : clip.kind === 'audio'
        ? audioRefs.get(clip.id)
        : null
    if (!el) continue
    el.volume = track.muted ? 0 : clipVolumeAt(clip, playhead.value - clip.start)
    if (clip.kind === 'video') {
      const rate = clipRate(clip)
      if (Math.abs(el.playbackRate - rate) > 0.001) el.playbackRate = rate
    }
    const target = targetTime(clip)
    if (Math.abs(el.currentTime - target) > 0.24 && !el.seeking) {
      try {
        el.currentTime = target
      } catch {
        // 元数据还没就绪时忽略，loadedmetadata 会再同步一次。
      }
    }
    if (props.playing) {
      if (el.paused) void el.play().catch(() => {})
    } else if (!el.paused) {
      el.pause()
    }
  }
  previousActive = [...active]
  queueSelectionRefresh()
}

interface MarqueeBox { x: number; y: number; width: number; height: number }
const marquee = shallowRef<MarqueeBox | null>(null)
type MotionSelectionBox = AgentMotionElementRef & { key: string; textEditable: boolean }
const selectionBoxes = shallowRef<MotionSelectionBox[]>([])
let selectionStart: { x: number; y: number; pointerId: number; additive: boolean; toggle: boolean } | null = null
let selectionFrame = 0

/** 拖动已选元素：只在预览框内做视觉位移，松手后写回源码的 CSS translate。 */
const moveDrag = ref<{
  key: string
  pointerId: number
  startX: number
  startY: number
  dx: number
  dy: number
  element: MotionSelectionBox
} | null>(null)
const deleteArmedKey = ref('')
let deleteTimer = 0
const textEdit = ref<{
  key: string
  element: MotionSelectionBox
  value: string
} | null>(null)
const textEditInputRef = ref<HTMLInputElement | null>(null)

const textEditStyle = computed(() => {
  const draft = textEdit.value
  const box = draft ? selectionBoxes.value.find((item) => item.key === draft.key) : null
  if (!box) return {}
  const width = 260
  const left = Math.min(Math.max(6, box.boundingBox.x), Math.max(6, frameSize.width - width - 6))
  const below = box.boundingBox.y + box.boundingBox.height + 8
  const top = below + 42 < frameSize.height ? below : Math.max(6, box.boundingBox.y - 46)
  return { left: `${left}px`, top: `${top}px`, width: `${width}px` }
})

function requestDelete(box: MotionSelectionBox) {
  if (deleteArmedKey.value !== box.key) {
    deleteArmedKey.value = box.key
    window.clearTimeout(deleteTimer)
    deleteTimer = window.setTimeout(() => { deleteArmedKey.value = '' }, 2600)
    return
  }
  window.clearTimeout(deleteTimer)
  deleteArmedKey.value = ''
  const clip = selectionClip.value
  if (clip) emit('edit-motion-element', { clipId: clip.id, element: box, action: 'delete' })
}

function beginTextEdit(box: MotionSelectionBox) {
  textEdit.value = { key: box.key, element: box, value: (box.textContent || '').trim() }
  void nextTick(() => {
    textEditInputRef.value?.focus()
    textEditInputRef.value?.select()
  })
}

function cancelTextEdit() {
  textEdit.value = null
}

function applyTextEdit() {
  const draft = textEdit.value
  const clip = selectionClip.value
  const value = draft?.value.trim()
  if (!draft || !clip || !value) return cancelTextEdit()
  const previous = (draft.element.textContent || '').trim()
  textEdit.value = null
  if (value === previous) return
  emit('edit-motion-element', { clipId: clip.id, element: draft.element, action: 'text', text: value })
}

function motionDomContext(clip: TimelineClip) {
  const player = motionRefs.get(clip.id)
  const iframe = player?.iframeElement
  const stage = stageCanvasRef.value
  if (!iframe || !stage) return null
  try {
    const doc = iframe.contentDocument
    if (!doc?.body) return null
    const iframeRect = iframe.getBoundingClientRect()
    const viewport = { width: iframe.clientWidth || iframeRect.width, height: iframe.clientHeight || iframeRect.height }
    return { doc, iframe, iframeRect, stageRect: stage.getBoundingClientRect(), viewport }
  } catch {
    return null
  }
}

function pointInStage(event: PointerEvent): { x: number; y: number } {
  const rect = stageCanvasRef.value!.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

/** 元素自身有没有直接文字节点；有的话通常就是用户想选的那一层。 */
function hasDirectText(element: Element): boolean {
  return [...element.childNodes].some(
    (node) => node.nodeType === 3 && !!node.textContent?.trim(),
  )
}

/**
 * 单击取元素：按几何命中而不是 elementsFromPoint。
 * 动效工程里大量文字层是 pointer-events:none，用浏览器命中会永远选到上层容器；
 * 这里在命中点内优先取「有直接文字且面积最小」的元素，再退回最小面积元素。
 */
function pickMotionElementAtPoint(
  doc: Document,
  x: number,
  y: number,
  viewport: { width: number; height: number },
): Element | null {
  const candidates = [...doc.body.querySelectorAll('*')].filter((element) => {
    if (!isSelectableMotionElement(element, viewport)) return false
    const rect = element.getBoundingClientRect()
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
  })
  if (!candidates.length) return null
  const area = (element: Element) => {
    const rect = element.getBoundingClientRect()
    return rect.width * rect.height
  }
  const textCandidates = candidates.filter(hasDirectText)
  const pool = textCandidates.length
    ? textCandidates
    : candidates.filter((element) => {
        const rect = element.getBoundingClientRect()
        const fullBleed = rect.width >= viewport.width * 0.94 && rect.height >= viewport.height * 0.94
        return !fullBleed
      })
  return (pool.length ? pool : candidates).sort((a, b) => area(a) - area(b))[0]
}

function startMotionSelection(event: PointerEvent) {
  if (event.button !== 0 || !selectionClip.value) return
  event.preventDefault()
  emit('pause')
  // 点在已选元素框上 = 拖动移动，不重新框选。
  const boxEl = (event.target as Element | null)?.closest?.('.motion-selection-box')
  if (boxEl) {
    const boxes = [...((event.currentTarget as HTMLElement).querySelectorAll('.motion-selection-box'))]
    const box = selectionBoxes.value[boxes.indexOf(boxEl)]
    if (box) {
      const point = pointInStage(event)
      moveDrag.value = {
        key: box.key,
        pointerId: event.pointerId,
        startX: point.x,
        startY: point.y,
        dx: 0,
        dy: 0,
        element: box,
      }
      ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
      return
    }
  }
  const point = pointInStage(event)
  selectionStart = {
    ...point,
    pointerId: event.pointerId,
    additive: event.shiftKey,
    toggle: event.metaKey || event.ctrlKey,
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function moveMotionSelection(event: PointerEvent) {
  const drag = moveDrag.value
  if (drag && drag.pointerId === event.pointerId) {
    const point = pointInStage(event)
    moveDrag.value = { ...drag, dx: point.x - drag.startX, dy: point.y - drag.startY }
    return
  }
  if (!selectionStart || selectionStart.pointerId !== event.pointerId) return
  const point = pointInStage(event)
  const x = Math.min(selectionStart.x, point.x)
  const y = Math.min(selectionStart.y, point.y)
  const width = Math.abs(point.x - selectionStart.x)
  const height = Math.abs(point.y - selectionStart.y)
  marquee.value = width + height > 5 ? { x, y, width, height } : null
}

function cancelMotionSelection() {
  selectionStart = null
  marquee.value = null
  moveDrag.value = null
}

function finishMotionSelection(event: PointerEvent) {
  // 点在工具栏 / 改字输入框上的 pointerup 不是框选结束；放行给按钮自己处理。
  if ((event.target as Element | null)?.closest?.('.motion-selection-tools, .motion-text-edit')) {
    return cancelMotionSelection()
  }
  const drag = moveDrag.value
  if (drag && drag.pointerId === event.pointerId) {
    moveDrag.value = null
    const moved = Math.abs(drag.dx) > 3 || Math.abs(drag.dy) > 3
    if (moved) {
      const clip = selectionClip.value
      const context = clip ? motionDomContext(clip) : null
      if (clip && context) {
        const scaleX = context.iframeRect.width / Math.max(1, context.viewport.width)
        const scaleY = context.iframeRect.height / Math.max(1, context.viewport.height)
        emit('edit-motion-element', {
          clipId: clip.id,
          element: drag.element,
          action: 'move',
          dx: drag.dx / scaleX,
          dy: drag.dy / scaleY,
        })
      }
      return
    }
    // 没拖动 = 单击已选元素：继续按点选处理，用户才能从大容器里改选子元素。
  }
  const start = selectionStart
  const clip = selectionClip.value
  // 没有从选择层开始的 pointerdown 就不该在这里补一次点选：
  // 否则点击选中框、按钮、滚动条时的 pointerup 都会意外改选元素。
  if (!start || start.pointerId !== event.pointerId || !clip) return cancelMotionSelection()
  const context = motionDomContext(clip)
  if (!context) return cancelMotionSelection()
  const { doc, iframeRect, stageRect, viewport } = context
  const scaleX = iframeRect.width / Math.max(1, viewport.width)
  const scaleY = iframeRect.height / Math.max(1, viewport.height)
  const time = targetTime(clip)
  const box = marquee.value
  let picked: Element[] = []
  if (box) {
    const left = (stageRect.left + box.x - iframeRect.left) / scaleX
    const top = (stageRect.top + box.y - iframeRect.top) / scaleY
    const right = left + box.width / scaleX
    const bottom = top + box.height / scaleY
    picked = [...doc.body.querySelectorAll('*')].filter((element) => {
      if (!isSelectableMotionElement(element, viewport)) return false
      const rect = element.getBoundingClientRect()
      return rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom
    })
    picked = collapseMotionAncestors(picked).slice(0, 50)
  } else {
    const point = pointInStage(event)
    const x = (stageRect.left + point.x - iframeRect.left) / scaleX
    const y = (stageRect.top + point.y - iframeRect.top) / scaleY
    const candidate = pickMotionElementAtPoint(doc, x, y, viewport)
    if (candidate) picked = [candidate]
  }
  const elements = picked.map((element) => snapshotMotionElement(element, iframeRect, stageRect, time, viewport))
  emit('select-motion-elements', {
    clipId: clip.id,
    elements,
    // Shift / ⌘ / Ctrl 单击已选元素是取消；拖框仍然只做追加。
    mode: box
      ? (start.additive || start.toggle ? 'add' : 'replace')
      : (start.additive || start.toggle ? 'toggle' : 'replace'),
  })
  cancelMotionSelection()
}

const marqueeStyle = computed(() => marquee.value ? ({
  left: `${marquee.value.x}px`,
  top: `${marquee.value.y}px`,
  width: `${marquee.value.width}px`,
  height: `${marquee.value.height}px`,
}) : {})

function selectionBoxStyle(box: MotionSelectionBox) {
  const drag = moveDrag.value?.key === box.key ? moveDrag.value : null
  return {
    left: `${box.boundingBox.x}px`,
    top: `${box.boundingBox.y}px`,
    width: `${box.boundingBox.width}px`,
    height: `${box.boundingBox.height}px`,
    transform: drag ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined,
  }
}

function refreshSelectionBoxes() {
  const clip = selectionClip.value
  if (!clip || props.motionSelectionClipId !== clip.id || !props.selectedMotionElements.length) {
    selectionBoxes.value = []
    return
  }
  const context = motionDomContext(clip)
  if (!context) {
    selectionBoxes.value = []
    return
  }
  const boxes: Array<MotionSelectionBox> = []
  for (const selected of props.selectedMotionElements) {
    let element: Element | null = null
    try { element = context.doc.querySelector(selected.selector) } catch { /* 失效选择只隐藏高亮。 */ }
    if (!element || !isSelectableMotionElement(element, context.viewport)) continue
    const current = snapshotMotionElement(element, context.iframeRect, context.stageRect, targetTime(clip), context.viewport)
    boxes.push({
      ...current,
      label: selected.label,
      key: motionElementKey(selected),
      // 行号与原文是选中时异步补的，重新快照 DOM 拿不到，必须从选择快照带过来。
      sourceLine: selected.sourceLine,
      sourceExcerpt: selected.sourceExcerpt,
      // 有子元素时直接替换 textContent 会破坏内部结构，改字按钮只给纯文本元素。
      textEditable: element.childElementCount === 0 && !!current.textContent,
    })
  }
  selectionBoxes.value = boxes
}

function queueSelectionRefresh() {
  if (selectionFrame) cancelAnimationFrame(selectionFrame)
  selectionFrame = requestAnimationFrame(() => {
    selectionFrame = 0
    refreshSelectionBoxes()
  })
}

const selectionKeySignature = computed(() =>
  props.selectedMotionElements.map((element) => motionElementKey(element)).join('|'),
)

// 只有「选中的是哪些元素」真的变了才清掉待确认状态。
// 异步补全源码行号会替换元素对象，深层 watch 也会触发；那种刷新不能打断确认删除。
watch(selectionKeySignature, () => {
  deleteArmedKey.value = ''
  textEdit.value = null
})

watch(() => [props.selectedMotionElements, props.motionSelectionClipId, selectionClip.value?.id], () => {
  queueSelectionRefresh()
}, { deep: true })

watch(
  playhead,
  () => {
    refreshActive()
    paintTime()
    syncMedia()
  },
  { flush: 'post' },
)

watch(
  () => props.playing,
  () => syncMedia(),
)

watch(
  () => [props.project.tracks, props.project.captions, props.project.assets],
  () => {
    refreshActive()
    void nextTick(syncMedia)
  },
  { deep: true, flush: 'post' },
)

watch(
  () => props.project.id,
  () => {
    lastSignature = ''
    lastPaint = -1
    refreshActive()
    paintTime()
    void nextTick(syncMedia)
  },
)

function formatTime(seconds: number): string {
  const value = Math.max(0, seconds)
  const minutes = Math.floor(value / 60)
  const rest = value % 60
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`
}
</script>

<style scoped>
.stage {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  min-height: 0;
  height: 100%;
}

.stage-viewport {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.stage-frame {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 10px;
  background: #0f0f0e;
  box-shadow: 0 10px 30px rgba(36, 31, 25, 0.12);
}

.stage-canvas {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #0b0b0a;
}

.stage-video,
.stage-media {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #0b0b0a;
  transition: opacity 90ms linear;
}

.stage-animation {
  border: 0;
  pointer-events: none;
}

.animation-source-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 8px;
  color: #d8d0c8;
  font-family: var(--sf-font-mono, monospace);
  text-align: center;
}

.animation-source-placeholder strong {
  font-size: 15px;
  font-weight: 600;
}

.animation-source-placeholder span {
  color: #8f8780;
  font-family: var(--sf-font, sans-serif);
  font-size: 11px;
}

.stage-video.is-idle,
.stage-media.is-idle {
  opacity: 0;
  pointer-events: none;
}

.stage-canvas audio {
  display: none;
}

.motion-selection-layer {
  position: absolute;
  z-index: 30;
  inset: 0;
  cursor: crosshair;
  touch-action: none;
}

.motion-selection-box {
  position: absolute;
  min-width: 3px;
  min-height: 3px;
  border: 1.5px solid #67e8f9;
  border-radius: 2px;
  background: rgba(34, 211, 238, 0.08);
  box-shadow: 0 0 0 1px rgba(8, 47, 73, 0.35);
  pointer-events: auto;
  cursor: grab;
}

.motion-selection-box.is-moving {
  cursor: grabbing;
  background: rgba(34, 211, 238, 0.14);
}

.motion-selection-tools {
  position: absolute;
  right: 2px;
  top: 2px;
  z-index: 2;
  display: flex;
  gap: 3px;
  pointer-events: auto;
}

.motion-selection-tools button {
  padding: 2px 6px;
  border: 1px solid rgba(103, 232, 249, 0.5);
  border-radius: 4px;
  background: #0e7490;
  color: #ecfeff;
  font-size: 9px;
  line-height: 1.5;
  cursor: pointer;
}

.motion-selection-tools button:hover {
  background: #0891b2;
}

.motion-selection-tools button.is-danger {
  background: rgba(127, 29, 29, 0.92);
  border-color: rgba(252, 165, 165, 0.5);
}

.motion-selection-tools button.is-armed {
  background: #dc2626;
  border-color: #fecaca;
}

.motion-text-edit {
  position: absolute;
  z-index: 5;
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 4px;
  border-radius: 6px;
  background: rgba(8, 47, 73, 0.96);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.3);
}

.motion-text-edit input {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 6px;
  border: 1px solid rgba(103, 232, 249, 0.5);
  border-radius: 4px;
  background: #082f49;
  color: #ecfeff;
  font-size: 10px;
}

.motion-text-edit button {
  height: 24px;
  padding: 0 7px;
  border: 0;
  border-radius: 4px;
  background: #0891b2;
  color: #fff;
  font-size: 10px;
  cursor: pointer;
}

.motion-text-edit button.is-ghost {
  background: transparent;
  color: #a5f3fc;
}

.motion-selection-box span {
  position: absolute;
  left: -1px;
  bottom: calc(100% + 3px);
  max-width: 180px;
  overflow: hidden;
  padding: 2px 5px;
  border-radius: 3px;
  background: #155e75;
  color: #ecfeff;
  font-size: 9px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.motion-selection-box em {
  position: absolute;
  left: -1px;
  top: calc(100% + 3px);
  max-width: 200px;
  overflow: hidden;
  padding: 1px 4px;
  border-radius: 3px;
  background: rgba(8, 47, 73, 0.9);
  color: #a5f3fc;
  font-size: 8px;
  font-style: normal;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.motion-marquee {
  position: absolute;
  border: 1px dashed #22d3ee;
  background: rgba(34, 211, 238, 0.13);
  pointer-events: none;
}

.motion-selection-hint {
  position: absolute;
  right: 8px;
  bottom: 8px;
  padding: 3px 7px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 5px;
  background: rgba(12, 20, 24, 0.64);
  color: rgba(255, 255, 255, 0.72);
  font-size: 9px;
  pointer-events: none;
}

.stage-caption {
  position: absolute;
  z-index: 20;
  left: 8%;
  right: 8%;
  bottom: 7%;
  color: #fff;
  font-size: clamp(12px, 2.8vw, 30px);
  font-weight: 600;
  line-height: 1.45;
  text-align: center;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.9), 0 0 2px rgba(0, 0, 0, 0.9);
  pointer-events: none;
}

.stage-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 20px;
  color: #81817a;
  text-align: center;
}

.stage-empty p {
  margin: 0;
  color: var(--sf-line-strong);
  font-size: 13px;
  font-weight: 600;
}

.stage-empty span {
  max-width: 260px;
  font-size: 11px;
  line-height: 1.7;
}

.stage-bar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 4px 2px;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.stage-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.stage-safe {
  padding: 3px 8px;
  border: 1px solid #e5e3db;
  border-radius: 999px;
  background: transparent;
  color: var(--sf-ink-3);
  font-size: 10px;
  cursor: pointer;
}

.stage-safe.active {
  border-color: #b45f3c;
  background: #fdf1ea;
  color: #9c4f31;
}

.safe-guides {
  position: absolute;
  z-index: 12;
  inset: 0;
  pointer-events: none;
}

.safe-guide {
  position: absolute;
  border: 1px dashed rgba(255, 255, 255, 0.72);
  border-radius: 3px;
  box-shadow: 0 0 0 1px rgba(20, 16, 12, 0.22);
}

.safe-guide--action {
  inset: 5%;
}

.safe-guide--title {
  inset: 10%;
  border-color: rgba(255, 196, 120, 0.78);
}

.safe-guide-note {
  position: absolute;
  top: 6px;
  left: 50%;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(24, 20, 16, 0.62);
  color: #fff3e8;
  font-size: 9px;
  line-height: 1.5;
  white-space: nowrap;
  transform: translateX(-50%);
}

.stage-transport {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.stage-play {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid #e5e3db;
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink);
  cursor: pointer;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.stage-play svg {
  width: 13px;
  height: 13px;
}

.stage-play:hover {
  border-color: var(--sf-ink);
  box-shadow: 0 3px 10px -6px rgba(36, 31, 25, 0.5);
}

.stage-skip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--sf-ink-3);
  cursor: pointer;
}

.stage-skip svg {
  width: 14px;
  height: 14px;
}

.stage-skip:hover {
  border-color: var(--sf-line-soft);
  background: var(--sf-surface);
  color: var(--sf-ink);
}

.stage-time {
  color: #4d4d46;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.01em;
}
</style>

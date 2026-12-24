<template>
  <div class="sfx-zone">
    <div class="sfx-toolbar">
      <label class="sfx-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4.5 4.5" />
        </svg>
        <input v-model="query" type="search" placeholder="搜索音效名、动作或标签，例如 点击 / 转场 / 键盘" aria-label="搜索音效" />
      </label>
      <div class="sfx-filters" role="group" aria-label="音效分类">
        <button type="button" :class="{ active: category === 'all' }" @click="category = 'all'">
          全部 <span>{{ SFX_TEMPLATES.length }}</span>
        </button>
        <button
          v-for="item in SFX_CATEGORIES"
          :key="item.id"
          type="button"
          :class="{ active: category === item.id }"
          @click="category = item.id"
        >
          {{ item.label }} <span>{{ categoryCount(item.id) }}</span>
        </button>
      </div>
    </div>

    <div class="sfx-actions" role="group" aria-label="按动作筛选">
      <span class="sfx-actions-label">按动作选</span>
      <button
        type="button"
        :class="{ active: action === '' }"
        @click="action = ''"
      >
        全部动作
      </button>
      <button
        v-for="preset in SFX_ACTION_PRESETS"
        :key="preset.action"
        type="button"
        :class="{ active: action === preset.action }"
        :title="`${preset.label}：${preset.primary}`"
        @click="action = action === preset.action ? '' : preset.action"
      >
        {{ preset.label }}
      </button>
    </div>

    <p class="sfx-result">
      {{ category === 'all' ? '全部分类' : categoryLabel(category) }}
      <template v-if="action"> · {{ actionLabel(action) }}</template>
      · {{ filtered.length }} 条
      <span v-if="query.trim()">· 匹配「{{ query.trim() }}」</span>
      <span class="sfx-result-hint">点播放试听 · 点卡片查看对齐参数与接入方式</span>
    </p>

    <div v-if="filtered.length" class="sfx-grid">
      <article
        v-for="item in filtered"
        :key="item.id"
        class="sfx-card"
        :class="{ applied: templateStore.isApplied(item.id), playing: playingId === item.id }"
        tabindex="0"
        role="button"
        @click="openDetail(item)"
        @keydown.enter="openDetail(item)"
      >
        <div class="sfx-card-top">
          <span class="sfx-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
              <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4" />
            </svg>
          </span>
          <div class="sfx-wave" aria-hidden="true">
            <span
              v-for="(bar, index) in waveform(item.id, 30)"
              :key="index"
              :style="{ height: `${bar}%`, opacity: index / 30 <= progressRatio(item) + 0.08 ? 0.95 : 0.28 }"
            />
          </div>
          <button
            type="button"
            class="sfx-play"
            :aria-label="playingId === item.id ? `停止试听 ${item.name}` : `试听 ${item.name}`"
            @click.stop="togglePlay(item)"
          >
            <svg v-if="playingId === item.id" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5.5v13l11-6.5z" />
            </svg>
          </button>
        </div>
        <div class="sfx-card-body">
          <div class="sfx-card-title">
            <strong>{{ item.name }}</strong>
            <span v-if="templateStore.isApplied(item.id)" class="sfx-applied">已引用</span>
            <small>{{ item.nameEn }}</small>
          </div>
          <p>{{ item.description }}</p>
          <div class="sfx-card-meta">
            <span>{{ item.categoryLabel }}</span>
            <span>{{ formatSec(item.durationSec) }}</span>
            <span>峰值 {{ item.peakAtSec }}s</span>
            <span v-if="item.loop">可循环</span>
            <span class="sfx-cc0">{{ item.license }}</span>
          </div>
          <div class="sfx-tags">
            <span v-for="tag in item.actions" :key="`a-${tag}`" class="sfx-action-tag">#{{ tag }}</span>
            <span v-for="tag in item.tags" :key="tag">{{ tag }}</span>
          </div>
        </div>
      </article>
    </div>
    <p v-else class="sfx-empty">没有匹配「{{ query }}」的音效，换个关键词或清空筛选试试。</p>

    <div v-if="notice" class="sfx-toast" role="status">{{ notice }}</div>

    <div v-if="detail" class="sfx-modal" role="dialog" aria-modal="true" :aria-label="`音效 ${detail.name}`" @click.self="closeDetail">
      <div class="sfx-sheet">
        <header class="sfx-sheet-head">
          <div>
            <span class="sfx-kicker">{{ detail.categoryLabel }} · {{ detail.license }}</span>
            <h2>{{ detail.name }} <small>{{ detail.nameEn }}</small></h2>
            <p>{{ detail.description }}</p>
          </div>
          <button type="button" class="sfx-close" aria-label="关闭" @click="closeDetail">×</button>
        </header>

        <div class="sfx-sheet-body">
          <div class="sfx-stage">
            <div class="sfx-stage-wave" aria-hidden="true">
              <span
                v-for="(bar, index) in waveform(detail.id, 64)"
                :key="index"
                :style="{ height: `${bar}%` }"
              />
              <i class="sfx-peak-line" :style="{ left: `${peakPercent(detail)}%` }" title="峰值位置"></i>
            </div>
            <div class="sfx-stage-controls">
              <button type="button" class="sfx-primary" @click="togglePlay(detail)">
                {{ playingId === detail.id ? '停止试听' : '播放试听' }}
              </button>
              <span>{{ formatSec(detail.durationSec) }} · 峰值在 {{ detail.peakAtSec }}s（{{ Math.round(peakPercent(detail) * 10) / 10 }}%）</span>
            </div>
          </div>

          <dl class="sfx-info">
            <div>
              <dt>时长</dt>
              <dd>{{ detail.durationSec }}s</dd>
            </div>
            <div>
              <dt>峰值时间 peakAtSec</dt>
              <dd>{{ detail.peakAtSec }}s</dd>
            </div>
            <div>
              <dt>建议音量</dt>
              <dd>{{ detail.volume }}</dd>
            </div>
            <div>
              <dt>循环</dt>
              <dd>{{ detail.loop ? '可循环 / 氛围铺底' : '单次触发' }}</dd>
            </div>
            <div>
              <dt>音频文件</dt>
              <dd><code>{{ detail.path }}</code></dd>
            </div>
            <div>
              <dt>来源 / 许可证</dt>
              <dd>{{ detail.license }} · {{ detail.source }}</dd>
            </div>
          </dl>

          <div class="sfx-presets">
            <span class="sfx-presets-label">典型动作</span>
            <span v-for="preset in presetsFor(detail)" :key="preset.action" class="sfx-preset-chip">
              {{ preset.label }} <code>#{{ preset.action }}</code>
              <em v-if="preset.primary === detail.id">首选</em>
            </span>
          </div>

          <div class="sfx-align">
            <label>
              <span>动作锚点 anchorSec（秒）</span>
              <input v-model.number="anchorSec" type="number" min="0" step="0.05" />
            </label>
            <span class="sfx-align-copy">
              音频起点 = anchor − peakAtSec = <strong>{{ cueStart(detail).toFixed(3) }}s</strong>
            </span>
          </div>

          <pre class="sfx-code">{{ audioTag(detail) }}</pre>
          <pre class="sfx-code sfx-code--prompt">{{ buildSfxPrompt(detail) }}</pre>
        </div>

        <footer class="sfx-sheet-actions">
          <button type="button" class="sfx-secondary" @click="copyText(audioTag(detail), '已复制 <audio> 标签')">复制 audio 标签</button>
          <button type="button" class="sfx-secondary" @click="copyText(buildSfxPrompt(detail), '已复制音效接入提示词')">复制接入提示词</button>
          <button type="button" class="sfx-primary" @click="applySfx(detail)">引用到创作对话</button>
        </footer>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useTemplateStore } from '@/stores/templateStore'
import { useChatModeStore } from '@/stores/chatModeStore'
import {
  SFX_ACTION_PRESETS,
  SFX_CATEGORIES,
  SFX_TEMPLATES,
  buildSfxAudioTag,
  buildSfxPrompt,
  sfxCueStart,
  type SfxTemplate,
} from '@/features/template/sfxLibrary'
import {
  clearTemplatesReturn,
  flashTemplatesApplied,
  peekTemplatesReturn,
  sanitizeReturnPath,
} from '@/features/template/navigation'

const templateStore = useTemplateStore()
const chatMode = useChatModeStore()
const route = useRoute()
const router = useRouter()

const query = ref('')
const category = ref('all')
const action = ref('')
const detail = ref<SfxTemplate | null>(null)
const anchorSec = ref(0.5)
const playingId = ref('')
const notice = ref('')
let noticeTimer = 0
let audio: HTMLAudioElement | null = null

function categoryLabel(id: string) {
  return SFX_CATEGORIES.find((item) => item.id === id)?.label || id
}

function actionLabel(id: string) {
  return SFX_ACTION_PRESETS.find((item) => item.action === id)?.label || id
}

function categoryCount(id: string) {
  return SFX_TEMPLATES.filter((item) => item.category === id).length
}

function presetsFor(template: SfxTemplate) {
  return SFX_ACTION_PRESETS.filter(
    (preset) => preset.primary === template.id || preset.alternates.includes(template.id),
  )
}

const filtered = computed(() => {
  const text = query.value.trim().toLowerCase()
  return SFX_TEMPLATES.filter((item) => {
    if (category.value !== 'all' && item.category !== category.value) return false
    if (action.value) {
      const preset = SFX_ACTION_PRESETS.find((entry) => entry.action === action.value)
      const inPreset =
        !!preset && (preset.primary === item.id || preset.alternates.includes(item.id))
      if (!inPreset) return false
    }
    if (!text) return true
    return [
      item.id,
      item.name,
      item.nameEn,
      item.categoryLabel,
      item.description,
      item.license,
      ...item.actions,
      ...item.tags,
    ]
      .join(' ')
      .toLowerCase()
      .includes(text)
  })
})

/** 由 id 生成稳定的波形柱高，仅作视觉提示。 */
function waveform(id: string, bars = 32): number[] {
  let hash = 2166136261
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const result: number[] = []
  for (let i = 0; i < bars; i += 1) {
    hash = Math.imul(hash ^ (hash >>> 13), 1274126177)
    const base = 24 + ((hash >>> 8) % 60)
    const envelope = 0.55 + 0.45 * Math.sin((i / Math.max(1, bars - 1)) * Math.PI)
    result.push(Math.max(10, Math.min(100, Math.round(base * envelope + 20))))
  }
  return result
}

function peakPercent(template: SfxTemplate): number {
  return Math.max(2, Math.min(98, (template.peakAtSec / Math.max(0.001, template.durationSec)) * 100))
}

function progressRatio(template: SfxTemplate): number {
  return Math.min(1, template.peakAtSec / Math.max(0.001, template.durationSec))
}

function formatSec(value: number): string {
  return `${Number(value).toFixed(2)}s`
}

function stopAudio() {
  if (audio) {
    audio.onended = null
    audio.onerror = null
    audio.pause()
    audio = null
  }
  playingId.value = ''
}

function togglePlay(template: SfxTemplate) {
  if (playingId.value === template.id) {
    stopAudio()
    return
  }
  stopAudio()
  const next = new Audio(template.path)
  next.volume = Math.max(0.05, Math.min(1, template.volume))
  next.onended = () => {
    if (audio === next) stopAudio()
  }
  next.onerror = () => {
    if (audio === next) stopAudio()
    showNotice('音频加载失败，请检查 public/sfx 资源是否完整。')
  }
  audio = next
  playingId.value = template.id
  void next.play().catch(() => {
    stopAudio()
    showNotice('浏览器阻止了试听，请再点一次播放。')
  })
}

function showNotice(message: string) {
  notice.value = message
  if (noticeTimer) window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => {
    notice.value = ''
  }, 2400)
}

function openDetail(template: SfxTemplate) {
  detail.value = template
  anchorSec.value = 0.5
}

function closeDetail() {
  detail.value = null
}

function cueStart(template: SfxTemplate) {
  const anchor = Number.isFinite(anchorSec.value) ? Math.max(0, anchorSec.value) : 0
  return sfxCueStart(template, anchor)
}

function audioTag(template: SfxTemplate) {
  return buildSfxAudioTag(template, {
    anchorSec: Math.max(0, Number.isFinite(anchorSec.value) ? anchorSec.value : 0),
    srcPrefix: './assets/sfx/',
  })
}

async function copyText(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text)
    showNotice(message)
  } catch {
    showNotice('复制失败，请手动选择内容复制')
  }
}

function returnToComposer() {
  const target = sanitizeReturnPath(route.query.from) || peekTemplatesReturn() || '/chat'
  clearTemplatesReturn()
  void router.push(target)
}

function applySfx(template: SfxTemplate) {
  chatMode.setConversation('create')
  chatMode.setCreativeEngine('animation')
  templateStore.applySfx(template)
  flashTemplatesApplied({ count: 1, names: [template.name] })
  stopAudio()
  detail.value = null
  returnToComposer()
}

onBeforeUnmount(() => {
  stopAudio()
  if (noticeTimer) window.clearTimeout(noticeTimer)
})
</script>

<style scoped>
.sfx-zone {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 40px;
}

.sfx-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
}

.sfx-search {
  display: flex;
  width: min(320px, 34vw);
  flex: none;
  align-items: center;
  gap: 7px;
  padding: 0 10px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 9px;
  background: var(--sf-surface);
}

.sfx-search svg {
  width: 14px;
  height: 14px;
  flex: none;
  color: var(--sf-ink-4);
}

.sfx-search input {
  width: 100%;
  padding: 9px 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--sf-ink);
  font-family: inherit;
  font-size: 12px;
}

.sfx-filters {
  display: flex;
  min-width: 0;
  flex: 1;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: none;
}

.sfx-filters::-webkit-scrollbar {
  display: none;
}

.sfx-filters button,
.sfx-actions button {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  padding: 6px 11px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  background: var(--sf-surface);
  color: #7d7d75;
  font-family: inherit;
  font-size: 11.5px;
  white-space: nowrap;
  cursor: pointer;
}

.sfx-filters button span {
  color: var(--sf-ink-4);
  font-size: 9px;
}

.sfx-filters button.active {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.sfx-filters button.active span {
  color: rgba(255, 255, 255, 0.62);
}

.sfx-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: none;
}

.sfx-actions::-webkit-scrollbar {
  display: none;
}

.sfx-actions-label {
  flex: none;
  margin-right: 2px;
  color: var(--sf-ink-4);
  font-size: 10.5px;
}

.sfx-actions button {
  padding: 4px 9px;
  font-size: 10.5px;
}

.sfx-actions button.active {
  border-color: #2c7a67;
  background: rgba(44, 122, 103, 0.12);
  color: #225e50;
  font-weight: 600;
}

.sfx-result {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--sf-ink-3);
  font-size: 11px;
}

.sfx-result-hint {
  margin-left: auto;
  color: var(--sf-ink-4);
}

.sfx-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}

.sfx-card {
  display: flex;
  min-width: 0;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--sf-line-soft);
  border-radius: 12px;
  background: var(--sf-surface);
  cursor: pointer;
  transition: border-color 140ms ease, box-shadow 140ms ease, transform 140ms ease;
}

.sfx-card:hover,
.sfx-card:focus-visible {
  border-color: var(--sf-line-strong);
  box-shadow: 0 10px 22px rgba(36, 31, 25, 0.07);
  transform: translateY(-1px);
  outline: none;
}

.sfx-card.applied {
  border-color: #d9a695;
}

.sfx-card.playing {
  border-color: #2c7a67;
  box-shadow: 0 0 0 2px rgba(44, 122, 103, 0.12);
}

.sfx-card-top {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 12px 8px;
  background: linear-gradient(180deg, rgba(247, 245, 241, 0.9), rgba(255, 255, 255, 0));
}

.sfx-icon {
  display: inline-flex;
  width: 28px;
  height: 28px;
  flex: none;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: rgba(44, 122, 103, 0.12);
  color: #2c7a67;
}

.sfx-icon svg {
  width: 16px;
  height: 16px;
}

.sfx-wave {
  display: flex;
  height: 30px;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 2px;
  overflow: hidden;
}

.sfx-wave span {
  width: 2px;
  flex: 1;
  max-width: 4px;
  border-radius: 2px;
  background: #3b7f6e;
}

.sfx-play {
  display: inline-flex;
  width: 30px;
  height: 30px;
  flex: none;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--sf-line-soft);
  border-radius: 50%;
  background: var(--sf-surface);
  color: var(--sf-ink);
  cursor: pointer;
}

.sfx-play:hover {
  border-color: #2c7a67;
  color: #2c7a67;
}

.sfx-play svg {
  width: 14px;
  height: 14px;
}

.sfx-card-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 5px;
  padding: 2px 12px 12px;
}

.sfx-card-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
}

.sfx-card-title strong {
  color: var(--sf-ink);
  font-size: 13px;
  font-weight: 650;
}

.sfx-card-title small {
  color: var(--sf-ink-4);
  font-size: 10px;
}

.sfx-applied {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--sf-terra);
  color: #fff;
  font-size: 8.5px;
  font-weight: 600;
}

.sfx-card-body p {
  display: -webkit-box;
  overflow: hidden;
  min-height: 31px;
  margin: 0;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.sfx-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  color: var(--sf-ink-4);
  font-size: 9.5px;
}

.sfx-card-meta span {
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--sf-surface-3);
}

.sfx-card-meta .sfx-cc0 {
  background: rgba(44, 122, 103, 0.12);
  color: #225e50;
}

.sfx-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 2px;
}

.sfx-tags span {
  color: #7d7d75;
  font-size: 9.5px;
}

.sfx-tags .sfx-action-tag {
  color: #2c7a67;
}

.sfx-empty {
  margin: 30px 8px;
  color: var(--sf-ink-3);
  font-size: 12px;
  text-align: center;
}

.sfx-toast {
  position: fixed;
  left: 50%;
  bottom: 28px;
  z-index: 80;
  padding: 8px 14px;
  border-radius: 999px;
  background: var(--sf-ink);
  color: var(--sf-surface);
  font-size: 11.5px;
  transform: translateX(-50%);
}

.sfx-modal {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(22, 20, 18, 0.5);
  backdrop-filter: blur(6px);
}

.sfx-sheet {
  display: flex;
  width: min(840px, 100%);
  max-height: min(88vh, 880px);
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--sf-line-soft);
  border-radius: 18px;
  background: var(--sf-surface);
  box-shadow: 0 30px 80px rgba(20, 18, 15, 0.28);
}

.sfx-sheet-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 20px 12px;
  border-bottom: 1px solid var(--sf-line-soft);
}

.sfx-sheet-head h2 {
  margin: 4px 0 0;
  color: var(--sf-ink);
  font-size: 21px;
  font-weight: 650;
  letter-spacing: -0.02em;
}

.sfx-sheet-head h2 small {
  margin-left: 5px;
  color: var(--sf-ink-4);
  font-size: 12px;
  font-weight: 500;
}

.sfx-sheet-head p {
  margin: 4px 0 0;
  color: var(--sf-ink-3);
  font-size: 11.5px;
}

.sfx-close {
  display: inline-flex;
  width: 30px;
  height: 30px;
  flex: none;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--sf-line-soft);
  border-radius: 50%;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-size: 18px;
  cursor: pointer;
}

.sfx-sheet-body {
  min-height: 0;
  overflow-y: auto;
  padding: 16px 20px 8px;
}

.sfx-stage {
  padding: 14px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 12px;
  background: linear-gradient(180deg, #faf9f6, #f4f1ec);
}

.sfx-stage-wave {
  position: relative;
  display: flex;
  height: 96px;
  align-items: center;
  gap: 3px;
  padding: 0 4px;
}

.sfx-stage-wave span {
  flex: 1;
  min-height: 4px;
  border-radius: 3px;
  background: linear-gradient(180deg, #4b9a86, #2c7a67);
  opacity: 0.88;
}

.sfx-peak-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1.5px;
  background: var(--sf-terra);
  box-shadow: 0 0 0 2px rgba(210, 110, 72, 0.12);
}

.sfx-peak-line::after {
  content: '峰值';
  position: absolute;
  top: -4px;
  left: 4px;
  color: var(--sf-terra-strong);
  font-size: 9px;
  font-style: normal;
  white-space: nowrap;
}

.sfx-stage-controls {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
  color: var(--sf-ink-3);
  font-size: 11px;
}

.sfx-info {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px 18px;
  margin: 14px 0 0;
}

.sfx-info div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.sfx-info dt {
  color: var(--sf-ink-4);
  font-size: 9.5px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.sfx-info dd {
  margin: 0;
  color: var(--sf-ink-2);
  font-size: 11.5px;
  word-break: break-word;
}

.sfx-info code {
  font-size: 10.5px;
}

.sfx-presets {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 14px;
}

.sfx-presets-label {
  margin-right: 2px;
  color: var(--sf-ink-4);
  font-size: 10.5px;
}

.sfx-preset-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 999px;
  background: rgba(44, 122, 103, 0.1);
  color: #225e50;
  font-size: 10.5px;
}

.sfx-preset-chip code {
  font-size: 9.5px;
  opacity: 0.75;
}

.sfx-preset-chip em {
  padding: 0 4px;
  border-radius: 999px;
  background: #2c7a67;
  color: #fff;
  font-size: 8px;
  font-style: normal;
}

.sfx-align {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
  margin-top: 14px;
  padding: 11px 12px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 10px;
  background: var(--sf-surface-2);
}

.sfx-align label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--sf-ink-3);
  font-size: 10.5px;
}

.sfx-align input {
  width: 110px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 7px;
  background: var(--sf-surface);
  color: var(--sf-ink);
  font-family: inherit;
  font-size: 12px;
}

.sfx-align-copy {
  color: var(--sf-ink-3);
  font-size: 10.5px;
}

.sfx-align-copy strong {
  color: #225e50;
  font-family: var(--sf-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}

.sfx-code {
  margin: 10px 0 0;
  padding: 11px 13px;
  overflow-x: auto;
  border: 1px solid var(--sf-line-soft);
  border-radius: 10px;
  background: #f7f5f1;
  color: var(--sf-ink-2);
  font-family: var(--sf-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 10.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.sfx-code--prompt {
  background: var(--sf-surface-2);
  color: var(--sf-ink-3);
}

.sfx-sheet-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px 16px;
  border-top: 1px solid var(--sf-line-soft);
}

.sfx-primary,
.sfx-secondary {
  height: 34px;
  padding: 0 15px;
  border-radius: 999px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.sfx-primary {
  border: 1px solid #2c7a67;
  background: #2c7a67;
  color: #fff;
}

.sfx-secondary {
  border: 1px solid var(--sf-line-soft);
  background: var(--sf-surface);
  color: var(--sf-ink-2);
}

@media (max-width: 760px) {
  .sfx-toolbar {
    flex-direction: column;
    align-items: stretch;
  }
  .sfx-search {
    width: 100%;
  }
  .sfx-result-hint {
    margin-left: 0;
  }
}
</style>

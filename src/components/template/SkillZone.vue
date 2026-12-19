<template>
  <div class="sz-zone">
    <section v-if="!distillOpen" class="sz-intro">
      <div class="sz-intro-copy">
        <strong>把长内容变成能用的能力</strong>
        <p>书、长视频、播客都能蒸馏成可执行 Skill；本地的 .md Skill 也可以直接上传，上传后会出现在设置 · 创作流程的环节选择里。</p>
      </div>
      <div class="sz-intro-actions">
        <button type="button" class="sz-upload-open" @click="uploadInputRef?.click()">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 16V5m0 0 4 4m-4-4-4 4" />
            <path d="M5 15.5V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2.5" />
          </svg>
          上传 Skill
        </button>
        <button type="button" class="sz-distill-open" @click="openDistill">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
          蒸馏新 Skill
        </button>
      </div>
      <input
        ref="uploadInputRef"
        class="sz-upload-input"
        type="file"
        accept=".md,.markdown,.txt"
        multiple
        @change="handleSkillUpload"
      />
    </section>

    <section v-else class="sz-distill">
      <header class="sz-distill-head">
        <div>
          <strong>蒸馏一个新 Skill</strong>
          <p>粘贴书稿、视频转写或播客文字稿，产出 1–3 个可执行 Skill。</p>
        </div>
        <button type="button" class="sz-ghost" :disabled="distilling" @click="closeDistill">取消</button>
      </header>

      <div class="sz-field-row">
        <label class="sz-field">
          <span>来源标题</span>
          <input v-model="distillTitle" class="sz-input" type="text" placeholder="例如：《影响力》第 3 章 / 某期播客" />
        </label>
        <label class="sz-field sz-field--type">
          <span>类型</span>
          <select v-model="distillType" class="sz-input">
            <option v-for="option in DISTILL_SOURCE_OPTIONS" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </label>
      </div>

      <label class="sz-field">
        <span>重点服务（可选）</span>
        <input v-model="distillFocus" class="sz-input" type="text" placeholder="例如：短视频脚本、品牌文案、产品决策" />
      </label>

      <label class="sz-field">
        <span>原文</span>
        <textarea
          v-model="distillText"
          class="sz-input sz-textarea"
          rows="8"
          placeholder="粘贴书稿节选、视频字幕、播客文字稿或课程笔记。建议 2000–20000 字，太长会自动截取前 26000 字。"
        />
      </label>

      <div class="sz-distill-meta">
        <button type="button" class="sz-file-btn" :disabled="distilling" @click="fileInputRef?.click()">
          导入文本文件
        </button>
        <input
          ref="fileInputRef"
          class="sz-file"
          type="file"
          accept=".md,.markdown,.txt,.srt,.vtt,.json,.csv"
          @change="handleFile"
        />
        <span class="sz-count" :class="{ over: distillText.length > DISTILL_MAX_INPUT_CHARS }">
          {{ distillText.length.toLocaleString() }} 字
        </span>
      </div>

      <p v-if="distillError" class="sz-error">{{ distillError }}</p>
      <p v-if="distillNotice" class="sz-notice">{{ distillNotice }}</p>

      <div class="sz-distill-actions">
        <span class="sz-distill-hint">蒸馏方法：RIA-TV++</span>
        <button
          type="button"
          class="sz-primary"
          :disabled="distilling || !distillTitle.trim() || distillText.trim().length < 200"
          @click="runDistill"
        >
          {{ distilling ? '正在蒸馏…' : '开始蒸馏' }}
        </button>
      </div>
    </section>

    <template v-if="!distillOpen">
      <div class="sz-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 3.4 3.4" />
        </svg>
        <input v-model="query" type="search" placeholder="搜索 Skill、来源或领域" aria-label="搜索 Skill" />
      </div>

      <div class="sz-filters" role="group" aria-label="按场景筛选">
        <button
          v-for="item in filters"
          :key="item.value"
          type="button"
          :class="{ active: channel === item.value }"
          @click="channel = item.value"
        >
          {{ item.label }}
        </button>
      </div>

      <p v-if="notice" class="sz-notice">{{ notice }}</p>

      <div class="sz-list">
        <article
          v-for="skill in filteredSkills"
          :key="skill.id"
          class="sz-card"
          :class="{ 'is-user': skill.kind === 'user' }"
        >
          <header class="sz-card-head">
            <span class="sz-source">{{ SKILL_SOURCE_LABELS[skill.sourceType] }}</span>
            <span class="sz-source-title">{{ skill.sourceTitle }}</span>
            <span
              v-if="skill.thirdParty || skill.kind === 'user' || libraryStore.isActive(skill)"
              class="sz-card-badges"
            >
              <span
                v-if="skill.thirdParty"
                class="sz-third-party-tag"
                title="第三方来源：来自外部开源项目或工具，非步帧官方原创"
              >第三方</span>
              <span v-if="skill.kind === 'user'" class="sz-user-tag">{{ skill.sourceTitle === '我的上传' ? '我上传的' : '我的蒸馏' }}</span>
              <span v-else-if="libraryStore.isActive(skill)" class="sz-active-tag">已启用</span>
            </span>
          </header>

          <h3>{{ skill.name }}</h3>
          <p class="sz-summary">{{ skill.summary }}</p>

          <div class="sz-tags">
            <span v-for="domain in skill.domains" :key="domain" class="sz-tag">{{ domain }}</span>
          </div>

          <div class="sz-actions">
            <button type="button" class="sz-action sz-action--chat" @click="applySkill(skill, 'chat')">
              带入创作对话
            </button>
            <button type="button" class="sz-action" @click="applySkill(skill, 'image')">图片生成</button>
            <button type="button" class="sz-action" @click="applySkill(skill, 'video')">视频生成</button>
            <button
              v-if="skill.kind === 'user'"
              type="button"
              class="sz-action sz-action--danger"
              @click="removeSkill(skill)"
            >
              删除
            </button>
          </div>

          <details class="sz-detail">
            <summary>查看 Skill 正文</summary>
            <pre>{{ skill.content }}</pre>
          </details>
        </article>
      </div>

      <div v-if="!filteredSkills.length" class="sz-empty">
        {{ query.trim() ? '没有找到匹配的 Skill' : '这个场景下还没有 Skill，先蒸馏一个。' }}
      </div>

      <p class="sz-credit">
        标有「第三方」的 Skill 源自外部开源项目或工具，按各自许可使用，不自动调用未安装的依赖；
        其余内置 Skill 按步帧的平台事实重写：单镜 4–15 秒、多镜多次生成、先确认再付费生成、速度来自真实运动。
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSkillLibraryStore } from '@/stores/skillLibraryStore'
import { useChatModeStore } from '@/stores/chatModeStore'
import { parseSkillContent } from '@/features/skill/parse'
import {
  DISTILL_MAX_INPUT_CHARS,
  distillSkillPackage,
} from '@/features/skill/library/distill'
import {
  DISTILL_SOURCE_OPTIONS,
  SKILL_CHANNEL_LABELS,
  SKILL_SOURCE_LABELS,
  type DistilledSkill,
  type SkillChannel,
  type SkillSourceType,
} from '@/features/skill/library/types'
import { AppError, showErrorMessage } from '@/utils/errors'
import { sanitizeReturnPath } from '@/features/template/navigation'

const libraryStore = useSkillLibraryStore()
const chatMode = useChatModeStore()
const route = useRoute()
const router = useRouter()

const query = ref('')
const channel = ref<'all' | SkillChannel>('all')
const notice = ref('')

const filters: Array<{ value: 'all' | SkillChannel; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'video', label: SKILL_CHANNEL_LABELS.video },
  { value: 'image', label: SKILL_CHANNEL_LABELS.image },
  { value: 'copy', label: SKILL_CHANNEL_LABELS.copy },
  { value: 'chat', label: SKILL_CHANNEL_LABELS.chat },
]

const filteredSkills = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  return libraryStore.allSkills.filter((skill) => {
    if (channel.value !== 'all' && !skill.channels.includes(channel.value)) return false
    if (!keyword) return true
    return [skill.name, skill.summary, skill.sourceTitle, ...skill.domains, skill.thirdParty ? '第三方' : '']
      .join(' ')
      .toLowerCase()
      .includes(keyword)
  })
})

function applySkill(skill: DistilledSkill, target: 'chat' | 'image' | 'video') {
  const result = libraryStore.activate(skill)
  if (result === 'full') {
    showErrorMessage(
      new AppError('生成页最多同时使用 3 个 Skill，请先在图片/视频页移除一个，再从这里带入。'),
    )
    return
  }
  if (result === 'duplicate') {
    notice.value = `「${skill.name}」已在生成页启用，已直接为你带上。`
  } else {
    notice.value = `已启用「${skill.name}」。`
  }
  if (target === 'chat') {
    chatMode.setConversation('create')
    // 从哪来回哪去：回到原来的对话/剪辑台，输入框里的草稿继续保留。
    const back = sanitizeReturnPath(route.query.from)
    void router.push(back || '/chat')
    return
  }
  void router.push(target === 'image' ? '/image' : '/video')
}

/* ------------------------------ 上传本地 Skill ------------------------------ */

const uploadInputRef = ref<HTMLInputElement | null>(null)

/** 上传本地 .md Skill：解析名称/简介后存入 Skill 库，设置页即可按环节选用。 */
async function handleSkillUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (!files.length) return

  let added = 0
  let duplicated = 0
  let failed = 0
  for (const file of files.slice(0, 10)) {
    if (file.size > 1024 * 1024) {
      failed += 1
      continue
    }
    try {
      const text = await file.text()
      if (!text.trim()) {
        failed += 1
        continue
      }
      const parsed = parseSkillContent(text, file.name)
      const count = libraryStore.saveDrafts(
        [{ name: parsed.name, summary: parsed.description, content: text }],
        { sourceTitle: '我的上传', sourceType: 'article', domains: ['我的上传'] },
      )
      if (count) added += 1
      else duplicated += 1
    } catch {
      failed += 1
    }
  }

  const parts: string[] = []
  if (added) parts.push(`已加入 ${added} 个 Skill`)
  if (duplicated) parts.push(`${duplicated} 个同名已存在`)
  if (failed) parts.push(`${failed} 个读取失败`)
  notice.value = parts.length
    ? `${parts.join('，')}。可在设置 · 创作流程的环节选择里直接选用。`
    : '没有可上传的文件。'
}

/* ------------------------------ 蒸馏 ------------------------------ */

const distillOpen = ref(false)
const distillTitle = ref('')
const distillType = ref<SkillSourceType>('book')
const distillFocus = ref('')
const distillText = ref('')
const distilling = ref(false)
const distillError = ref('')
const distillNotice = ref('')
const fileInputRef = ref<HTMLInputElement | null>(null)

function openDistill() {
  distillOpen.value = true
  notice.value = ''
  distillError.value = ''
  distillNotice.value = ''
}

function closeDistill() {
  if (distilling.value) return
  distillOpen.value = false
}

async function handleFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > 8 * 1024 * 1024) {
    distillError.value = '文件超过 8MB，请换一个小一点的文本文件。'
    return
  }
  try {
    const text = await file.text()
    distillText.value = text.slice(0, DISTILL_MAX_INPUT_CHARS * 2)
    if (!distillTitle.value.trim()) {
      distillTitle.value = file.name.replace(/\.(md|markdown|txt|srt|vtt|json|csv)$/i, '')
    }
    distillError.value = ''
  } catch {
    distillError.value = '文件读取失败，请重试。'
  }
}

async function runDistill() {
  if (distilling.value) return
  const text = distillText.value.trim()
  if (!distillTitle.value.trim() || text.length < 200) return
  distilling.value = true
  distillError.value = ''
  distillNotice.value = ''
  try {
    const result = await distillSkillPackage({
      title: distillTitle.value,
      sourceType: distillType.value,
      text,
      focus: distillFocus.value,
    })
    const added = libraryStore.saveDrafts(result.drafts, {
      sourceTitle: distillTitle.value.trim(),
      sourceType: distillType.value,
    })
    if (!added) {
      distillNotice.value = '这批 Skill 已经存在（同名），没有重复保存。'
      return
    }
    notice.value = `已蒸馏 ${added} 个 Skill，并加入列表。`
    distillText.value = ''
    distillFocus.value = ''
    distillOpen.value = false
  } catch (error) {
    distillError.value = error instanceof Error ? error.message : '蒸馏失败，请稍后重试。'
  } finally {
    distilling.value = false
  }
}

function removeSkill(skill: DistilledSkill) {
  libraryStore.removeSkill(skill.id)
  notice.value = `已删除「${skill.name}」。`
}
</script>

<style scoped>
.sz-zone {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px 18px;
  scrollbar-width: thin;
}

.sz-intro {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 12px;
  border: 1px solid #efe8e2;
  border-radius: 11px;
  background: #fdf9f6;
}

.sz-intro-copy strong {
  color: #3b2a23;
  font-size: 11.5px;
  font-weight: 650;
}

.sz-intro-copy p {
  margin: 3px 0 0;
  color: #a08c81;
  font-size: 10px;
  line-height: 1.55;
}

.sz-intro-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
}

.sz-upload-open {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  padding: 6px 9px;
  border: 1px solid var(--sf-line-strong);
  border-radius: 8px;
  background: transparent;
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 150ms ease, color 150ms ease, background 150ms ease;
}

.sz-upload-open:hover {
  border-color: var(--sf-terra);
  background: var(--sf-surface);
  color: var(--sf-terra-strong);
}

.sz-upload-open svg {
  width: 12px;
  height: 12px;
}

.sz-upload-input {
  display: none;
}

.sz-distill-open {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  padding: 6px 9px;
  border: 1px solid var(--sf-terra);
  border-radius: 8px;
  background: var(--sf-terra);
  color: var(--sf-surface);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
}

.sz-distill-open:hover {
  border-color: var(--sf-terra-strong);
  background: var(--sf-terra-strong);
}

.sz-distill-open svg {
  width: 12px;
  height: 12px;
}

.sz-distill {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 12px;
  border: 1px solid var(--sf-line);
  border-radius: 11px;
  background: var(--sf-surface-2);
}

.sz-distill-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.sz-distill-head strong {
  color: var(--sf-ink);
  font-size: 12.5px;
  font-weight: 650;
}

.sz-distill-head p {
  margin: 3px 0 0;
  color: var(--sf-ink-3);
  font-size: 10px;
  line-height: 1.55;
}

.sz-distill-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sz-distill-hint {
  color: var(--sf-ink-4);
  font-size: 9px;
}

.sz-field-row {
  display: flex;
  gap: 7px;
}

.sz-field {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 4px;
}

.sz-field--type {
  flex: 0 0 112px;
}

.sz-field > span {
  color: var(--sf-ink-3);
  font-size: 9.5px;
  font-weight: 550;
}

.sz-input {
  width: 100%;
  padding: 7px 9px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 8px;
  outline: none;
  background: var(--sf-surface);
  color: var(--sf-ink);
  font-family: inherit;
  font-size: 11px;
}

.sz-input:focus {
  border-color: var(--sf-line-strong);
}

.sz-textarea {
  resize: vertical;
  line-height: 1.6;
}

.sz-distill-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sz-file-btn {
  padding: 4px 8px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 7px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 9.5px;
  cursor: pointer;
}

.sz-file-btn:hover:not(:disabled) {
  border-color: var(--sf-terra);
  color: var(--sf-terra);
}

.sz-file {
  display: none;
}

.sz-count {
  margin-left: auto;
  color: var(--sf-ink-3);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}

.sz-count.over {
  color: var(--sf-terra);
}

.sz-search {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 10px;
  padding: 0 10px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 9px;
  background: var(--sf-surface-2);
}

.sz-search svg {
  width: 14px;
  height: 14px;
  flex: none;
  color: var(--sf-ink-4);
}

.sz-search input {
  width: 100%;
  padding: 9px 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--sf-ink);
  font-family: inherit;
  font-size: 12px;
}

.sz-search input::placeholder {
  color: var(--sf-ink-4);
}

.sz-filters {
  display: flex;
  gap: 5px;
  margin: 9px 0 12px;
  overflow-x: auto;
  scrollbar-width: none;
}

.sz-filters::-webkit-scrollbar {
  display: none;
}

.sz-filters button {
  flex: none;
  padding: 4px 9px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  background: var(--sf-surface);
  color: #7d7d75;
  font-family: inherit;
  font-size: 10.5px;
  white-space: nowrap;
  cursor: pointer;
}

.sz-filters button:hover {
  border-color: var(--sf-line-strong);
}

.sz-filters button.active {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.sz-list {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.sz-card {
  padding: 10px 11px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 11px;
  background: var(--sf-surface);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

.sz-card:hover {
  border-color: #d9d9d1;
  box-shadow: 0 6px 18px rgba(36, 31, 25, 0.05);
}

.sz-card.is-user {
  border-color: #efdcd3;
  background: var(--sf-surface);
}

.sz-card-head {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  margin-bottom: 5px;
}

.sz-source {
  flex: none;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--sf-surface-3);
  color: var(--sf-ink-3);
  font-size: 8.5px;
  font-weight: 600;
}

.sz-source-title {
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
  color: var(--sf-ink-4);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sz-card-badges {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.sz-user-tag,
.sz-active-tag,
.sz-third-party-tag {
  flex: none;
  padding: 1px 5px;
  border-radius: 999px;
  font-size: 8px;
  font-weight: 600;
  white-space: nowrap;
}

.sz-third-party-tag {
  border: 1px solid #e9dcc5;
  background: #f8f1e4;
  color: #84612c;
}

.sz-user-tag {
  background: #fdf1ec;
  color: var(--sf-terra);
}

.sz-active-tag {
  background: #eef5ee;
  color: #3f6b45;
}

.sz-card h3 {
  margin: 0;
  color: #262622;
  font-size: 12.5px;
  font-weight: 650;
  letter-spacing: -0.01em;
}

.sz-summary {
  margin: 4px 0 0;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  line-height: 1.6;
}

.sz-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

.sz-tag {
  padding: 1px 5px;
  border: 1px solid var(--sf-surface-3);
  border-radius: 5px;
  background: #fcfbf8;
  color: var(--sf-ink-3);
  font-size: 8.5px;
}

.sz-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 8px;
}

.sz-action {
  padding: 5px 9px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 7px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 10px;
  font-weight: 550;
  cursor: pointer;
}

.sz-action:hover {
  border-color: var(--sf-line-strong);
  color: var(--sf-ink);
}

.sz-action--chat {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.sz-action--chat:hover {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.sz-action--danger {
  border-color: transparent;
  background: transparent;
  color: var(--sf-ink-4);
}

.sz-action--danger:hover {
  border-color: #f0d8d0;
  background: #fdf4f1;
  color: var(--sf-terra);
}

.sz-detail {
  margin-top: 7px;
  border-top: 1px dashed var(--sf-surface-3);
  padding-top: 6px;
}

.sz-detail summary {
  color: var(--sf-ink-3);
  font-size: 9.5px;
  cursor: pointer;
}

.sz-detail pre {
  max-height: 220px;
  margin: 6px 0 0;
  overflow: auto;
  padding: 8px;
  border-radius: 8px;
  background: #f8f8f4;
  color: #5c5c55;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.sz-empty {
  margin: 24px 4px;
  color: var(--sf-ink-3);
  font-size: 11px;
  line-height: 1.7;
  text-align: center;
}

.sz-notice {
  margin: 0 0 9px;
  padding: 6px 8px;
  border-radius: 7px;
  background: #f4f8f3;
  color: #4d6b4f;
  font-size: 10px;
  line-height: 1.55;
}

.sz-error {
  margin: 0;
  color: var(--sf-terra);
  font-size: 10.5px;
  line-height: 1.55;
}

.sz-credit {
  margin: 16px 2px 0;
  color: var(--sf-ink-4);
  font-size: 9px;
  line-height: 1.7;
}

.sz-credit a {
  color: var(--sf-ink-3);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.sz-credit a:hover {
  color: var(--sf-terra);
}

.sz-ghost {
  flex: none;
  padding: 5px 8px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 7px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 10px;
  cursor: pointer;
}

.sz-primary {
  padding: 6px 12px;
  border: 1px solid var(--sf-terra);
  border-radius: 8px;
  background: var(--sf-terra);
  color: var(--sf-surface);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
}

.sz-primary:hover:not(:disabled) {
  border-color: var(--sf-terra-strong);
  background: var(--sf-terra-strong);
}

.sz-primary:disabled {
  border-color: var(--sf-terra-soft);
  background: var(--sf-terra-soft);
  cursor: default;
}

@media (max-width: 560px) {
  .sz-intro {
    flex-direction: column;
  }
  .sz-distill-open {
    align-self: flex-start;
  }
  .sz-field-row {
    flex-wrap: wrap;
  }
  .sz-field--type {
    flex: 1 1 100%;
  }
}
</style>

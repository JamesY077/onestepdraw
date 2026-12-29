<template>
  <div class="studio-page tpl-page">
    <AppTopNav />

    <header class="tpl-head">
      <div class="tpl-head-row">
        <button type="button" class="tpl-back" aria-label="返回上一页" @click="goBack">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14.5 5 7.5 12l7 7" />
          </svg>
          <span>返回</span>
        </button>
        <div class="tpl-heading">
          <span class="tpl-kicker">Template Library</span>
          <TextReveal
            class="tpl-title"
            tag="h2"
            text="模板库"
            :delay="20"
            :duration="0.38"
            effect="rise"
            trigger="load"
          />
        </div>
        <label v-if="templateStore.tab === 'builtin'" class="tpl-search tpl-search--head">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4.5 4.5" />
          </svg>
          <input
            v-model="query"
            type="search"
            placeholder="搜索风格、编号或分类，例如 水墨 / B3…"
            autocomplete="off"
            spellcheck="false"
          />
        </label>
      </div>

  <div class="tpl-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          :aria-selected="templateStore.tab === 'builtin'"
          :class="{ active: templateStore.tab === 'builtin' }"
          @click="switchTab('builtin')"
        >
          精选模板
          <span class="tpl-count">{{ accessibleTemplates.length }}</span>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="templateStore.tab === 'motion'"
          :class="{ active: templateStore.tab === 'motion', locked: motionLocked }"
          :disabled="motionLocked"
          :title="motionLocked ? '登录后可用' : undefined"
          @click="switchTab('motion')"
        >
          动效模板库
          <span class="tpl-count">{{ motionCount }}</span>
          <svg
            v-if="motionLocked"
            class="tpl-tab-lock"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <rect x="5" y="10.5" width="14" height="9.5" rx="2.4" />
            <path d="M8.4 10.5V7.8a3.6 3.6 0 0 1 7.2 0v2.7" />
          </svg>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="templateStore.tab === 'sfx'"
          :class="{ active: templateStore.tab === 'sfx' }"
          @click="switchTab('sfx')"
        >
          音效库
          <span class="tpl-count">{{ sfxCount }}</span>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="templateStore.tab === 'custom'"
          :class="{ active: templateStore.tab === 'custom' }"
          @click="switchTab('custom')"
        >
          我的模板
          <span class="tpl-count">{{ templateStore.groups.length }}</span>
        </button>
      </div>
      <div class="tpl-sync">
        <span class="tpl-sync-auto"><span class="tpl-sync-dot fresh"></span>自动更新</span>
        <span v-if="libraryNotice" class="tpl-sync-note" :title="libraryNotice">{{ libraryNotice }}</span>
        <button type="button" class="tpl-sync-btn" :disabled="libraryChecking" @click="runLibraryCheck">
          {{ libraryChecking ? '更新中…' : '手动更新' }}
        </button>
      </div>
    </header>

    <div v-if="templateStore.tab === 'builtin'" class="tpl-body">
      <div class="tpl-filters">
        <div class="tpl-categories" role="group" aria-label="模板分类">
          <button
            type="button"
            :class="{ active: category === 'all' }"
            @click="category = 'all'"
          >
            全部
            <span class="tpl-count">{{ accessibleTemplates.length }}</span>
          </button>
          <button
            v-for="item in TEMPLATE_CATEGORIES"
            :key="item.id"
            type="button"
            :class="{ active: category === item.label, locked: isCategoryLocked(item.label) }"
            :disabled="isCategoryLocked(item.label)"
            :title="isCategoryLocked(item.label) ? '登录后可用' : undefined"
            @click="category = item.label"
          >
            {{ item.label }}
            <span class="tpl-count">{{ categoryCounts[item.label] || 0 }}</span>
          </button>
        </div>
      </div>

      <p class="tpl-result">
        {{ category === 'all' ? '全部风格' : category }} · {{ filteredTemplates.length }} 个
        <span v-if="query.trim()">· 匹配「{{ query.trim() }}」</span>
      </p>

      <div class="tpl-grid">
        <button
          v-for="item in filteredTemplates"
          :key="item.id"
          type="button"
          class="tpl-card"
          :class="{
            selected: isSelected(item.id),
            applied: templateStore.isApplied(item.id),
          }"
          @click="toggleSelected(item.id)"
        >
          <span class="tpl-poster">
            <img
              v-if="!brokenPosters.has(item.id)"
              :src="templatePosterUrl(item.animatedPreview || item.poster)"
              :alt="`${item.name}${item.animatedPreview ? '动态预览' : '参考图'}`"
              loading="lazy"
              decoding="async"
              @error="markPosterBroken(item.id)"
            />
            <span v-else class="tpl-poster-fallback" aria-hidden="true">
              <em>{{ item.code }}</em>
              <span>{{ item.name }}</span>
            </span>
            <span class="tpl-poster-tag">{{ item.category }}</span>
            <span v-if="item.generated" class="tpl-poster-still">AI 示例</span>
            <span v-else-if="!item.still" class="tpl-poster-still">文字参考</span>
            <span v-else-if="item.previewKind === 'schematic'" class="tpl-poster-still">方法示意</span>
            <span v-else-if="item.animatedPreview" class="tpl-poster-still">动态预览</span>
            <span v-if="templateStore.isApplied(item.id)" class="tpl-poster-state">已应用</span>
            <span v-if="isSelected(item.id)" class="tpl-poster-pick" aria-hidden="true">✓</span>
          </span>
          <span class="tpl-card-copy">
            <strong>{{ item.name }}</strong>
            <small :title="item.demo || item.nameEn">{{ item.nameEn }}<template v-if="item.demo"> · {{ item.demo }}</template></small>
          </span>
        </button>
      </div>

      <p v-if="!filteredTemplates.length" class="tpl-empty">
        没有匹配「{{ query }}」的模板，换个关键词试试。
      </p>

      <div v-if="guestLimited" class="tpl-locked">
        <span class="tpl-locked-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <rect x="5" y="10.5" width="14" height="9.5" rx="2.4" />
            <path d="M8.4 10.5V7.8a3.6 3.6 0 0 1 7.2 0v2.7" />
          </svg>
        </span>
        <span class="tpl-locked-copy">
          <strong>登录后解锁全部 {{ BUILTIN_TEMPLATES.length }} 个精选模板</strong>
          <small>未登录可先试用前 {{ GUEST_TEMPLATE_LIMIT }} 个，动效模板库登录后开放。</small>
        </span>
        <button type="button" class="tpl-locked-action" @click="goLogin">登录继续</button>
      </div>

    </div>

      <div v-else-if="templateStore.tab === 'motion'" class="tpl-body tpl-skill-wrap">
        <MotionTemplateZone />
      </div>

      <div v-else-if="templateStore.tab === 'sfx'" class="tpl-body tpl-skill-wrap tpl-lib-wrap">
        <SfxLibraryZone />
      </div>

      <div v-else class="tpl-body tpl-custom">
        <div v-if="editorOpen" class="tpl-editor">
          <div class="tpl-editor-head">
            <strong>{{ editorMode === 'new' ? '新建模板分组' : '编辑模板分组' }}</strong>
            <button type="button" class="tpl-text-btn" @click="closeEditor">取消</button>
          </div>
          <input v-model="draftName" class="tpl-field" type="text" placeholder="分组名称，例如「雨夜霓虹参考」" maxlength="40" />
          <textarea
            v-model="draftNote"
            class="tpl-field tpl-textarea"
            rows="3"
            placeholder="写一句这组参考的用法，例如：低饱和蓝绿、湿地面反光、手持跟拍。"
            maxlength="600"
          />

          <div class="tpl-drop">
            <div v-if="draftAssets.length" class="tpl-draft-assets">
              <div v-for="asset in draftAssets" :key="asset.id" class="tpl-draft-asset">
                <img
                  v-if="asset.kind === 'image' && asset.url"
                  :src="asset.url"
                  alt=""
                />
                <img
                  v-else-if="asset.kind === 'video' && asset.frames?.length"
                  :src="asset.frames[0]"
                  alt=""
                />
                <span v-else class="tpl-draft-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                    <path d="M6 3.8h7.5L18.5 9v11.2H6z" />
                    <path d="M13.2 4v5.2h5.2" />
                  </svg>
                </span>
                <span class="tpl-draft-name">{{ asset.name }}</span>
                <button
                  type="button"
                  class="tpl-draft-remove"
                  aria-label="移除素材"
                  @click="removeDraftAsset(asset.id)"
                >
                  ×
                </button>
              </div>
            </div>
            <button type="button" class="tpl-add" :disabled="draftAssets.length >= MAX_ATTACHMENTS || draftPending > 0" @click="draftInputRef?.click()">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
              {{ draftPending > 0 ? '读取中…' : `添加参考素材（${draftAssets.length}/${MAX_ATTACHMENTS}）` }}
            </button>
            <input
              ref="draftInputRef"
              class="tpl-file"
              type="file"
              multiple
              accept="image/*,video/*,audio/*,.txt,.md,.json,.csv,.srt,.pdf"
              @change="handleDraftInput"
            />
            <p class="tpl-editor-hint">图片、视频、音频、文本都可以，最多 8 个，单个体积只受磁盘空间限制。</p>
          </div>

          <p v-if="draftError" class="tpl-error">{{ draftError }}</p>

          <div class="tpl-editor-actions">
            <button type="button" class="tpl-secondary" @click="closeEditor">取消</button>
            <button type="button" class="tpl-primary" :disabled="!draftName.trim() || draftPending > 0" @click="saveGroup">
              保存分组
            </button>
          </div>
        </div>

        <template v-else>
          <button type="button" class="tpl-create" @click="openNew">
            <span class="tpl-create-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </span>
            <span>
              <strong>新建一组参考素材</strong>
              <small>把同一支片用到的参考图、视频、音频放在一起</small>
            </span>
          </button>

          <div v-if="templateStore.groups.length" class="tpl-groups">
            <div
              v-for="group in templateStore.sortedGroups"
              :key="group.id"
              class="tpl-group"
              :class="{
                selected: isSelected(group.id),
                applied: templateStore.isApplied(group.id),
              }"
              role="button"
              tabindex="0"
              @click="toggleSelected(group.id)"
              @keydown.enter.prevent="toggleSelected(group.id)"
            >
              <span class="tpl-group-cover">
                <img v-if="groupCover(group)" :src="groupCover(group)" alt="" />
                <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                  <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
                  <path d="M3.8 15.5 8.6 11l3.4 3 2.8-2.4 5.4 4.1" />
                </svg>
              </span>
              <span class="tpl-group-copy">
                <strong>{{ group.name }}</strong>
                <small>{{ group.assets.length }} 个参考素材 · {{ group.note || '还没有说明' }}</small>
              </span>
              <span class="tpl-group-actions">
                <button type="button" class="tpl-text-btn" @click.stop="openEdit(group)">编辑</button>
                <button type="button" class="tpl-text-btn danger" @click.stop="removeGroup(group)">删除</button>
              </span>
              <span v-if="templateStore.isApplied(group.id)" class="tpl-group-state">已应用</span>
            </div>
          </div>

          <div v-else class="tpl-empty custom-empty">
            <strong>还没有自己的模板</strong>
            <p>把常用的参考图、视频关键帧或音频放在一组里，下次一键带到创作对话。</p>
          </div>
            </template>
          </div>

      <footer v-if="templateStore.tab === 'builtin' || templateStore.tab === 'custom'" class="tpl-foot">
        <div class="tpl-selection">
          <template v-if="selectedCount">
            <span class="tpl-selection-label">已选 {{ selectedCount }} 个</span>
            <strong>{{ selectedNames.join('、') }}</strong>
            <small>可继续点选，数量不限；应用后一起引用到创作对话</small>
          </template>
          <template v-else-if="templateStore.applied.length">
            <span class="tpl-selection-label">当前引用 {{ templateStore.applied.length }} 个</span>
            <strong>{{ appliedNames }}</strong>
            <small>输入框里会以 @模板N / @音效N 挂成引用</small>
          </template>
          <span v-else class="tpl-selection-empty">点选模板，可多选，数量不限</span>
        </div>
        <div class="tpl-foot-actions">
          <button
            v-if="templateStore.applied.length"
            type="button"
            class="tpl-secondary"
            @click="templateStore.clearApplied()"
          >
            清空已引用
          </button>
          <button type="button" class="tpl-primary" :disabled="!selectedCount" @click="applySelection">
            引用选中模板
          </button>
        </div>
      </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppTopNav from '@/components/AppTopNav.vue'
import TextReveal from '@/components/ui/TextReveal.vue'
import { useTemplateStore } from '@/stores/templateStore'
import { useChatModeStore } from '@/stores/chatModeStore'
import MotionTemplateZone from '@/components/template/MotionTemplateZone.vue'
import SfxLibraryZone from '@/components/template/SfxLibraryZone.vue'
import { motionTemplates, refreshMotionTemplateCatalog } from '@/features/template/motionTemplateRuntime'
import { publishMotionTemplateCatalog } from '@/api/motion'
import { SFX_TEMPLATES } from '@/features/template/sfxLibrary'
import { checkTemplateLibrary } from '@/api/templateLibrary'
import { confirmDialog } from '@/features/ui/dialog'
import { useApiStore } from '@/stores/apiStore'
import { openLoginPage } from '@/features/auth/access'
import {
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_LABEL,
  readAttachment,
} from '@/features/agent/attachments'
import { BUILTIN_TEMPLATES, TEMPLATE_CATEGORIES } from '@/features/template/builtin'
import { templatePosterUrl } from '@/features/template/poster'
import {
  clearTemplatesReturn,
  flashTemplatesApplied,
  peekTemplatesReturn,
  rememberTemplatesReturn,
  sanitizeReturnPath,
} from '@/features/template/navigation'
import type { AgentAttachment } from '@/types/agent'
import type { BuiltinTemplate, UserTemplateGroup } from '@/features/template/types'

const templateStore = useTemplateStore()
const apiStore = useApiStore()
const chatMode = useChatModeStore()
const router = useRouter()
const route = useRoute()

/** 未登录只开放前 20 个精选模板，动效模板库整体锁定。 */
const GUEST_TEMPLATE_LIMIT = 20
const guestLimited = computed(
  () => !apiStore.isConnected && BUILTIN_TEMPLATES.length > GUEST_TEMPLATE_LIMIT,
)
const accessibleTemplates = computed(() =>
  apiStore.isConnected ? BUILTIN_TEMPLATES : BUILTIN_TEMPLATES.slice(0, GUEST_TEMPLATE_LIMIT),
)
const motionLocked = computed(() => !apiStore.isConnected)

const query = ref('')
const category = ref('all')
/** 可以一次选多个模板，没有数量上限。 */
const selectedIds = ref<string[]>([])
/** 海报加载失败的条目，退回带编号的占位卡，避免出现空白框。 */
const brokenPosters = ref<Set<string>>(new Set())

function markPosterBroken(id: string) {
  const next = new Set(brokenPosters.value)
  next.add(id)
  brokenPosters.value = next
}

const categoryCounts = computed(() => {
  const counts: Record<string, number> = {}
  for (const item of accessibleTemplates.value) {
    counts[item.category] = (counts[item.category] || 0) + 1
  }
  return counts
})

const filteredTemplates = computed(() => {
  const text = query.value.trim().toLowerCase()
  return accessibleTemplates.value.filter((item) => {
    if (category.value !== 'all' && item.category !== category.value) return false
    if (!text) return true
    return [item.name, item.code, item.category, item.categoryEn, item.demo, item.id]
      .join(' ')
      .toLowerCase()
      .includes(text)
  })
})

const selectedBuiltinList = computed(() =>
  selectedIds.value
    .map((id) => BUILTIN_TEMPLATES.find((item) => item.id === id))
    .filter((item): item is BuiltinTemplate => !!item),
)
const selectedGroupList = computed(() =>
  selectedIds.value
    .map((id) => templateStore.groups.find((group) => group.id === id))
    .filter((group): group is UserTemplateGroup => !!group),
)
const selectedCount = computed(() => selectedBuiltinList.value.length + selectedGroupList.value.length)
const selectedNames = computed(() => [
  ...selectedBuiltinList.value.map((item) => item.name),
  ...selectedGroupList.value.map((item) => item.name),
])
const appliedNames = computed(() => templateStore.applied.map((item) => item.name).join('、'))

function isSelected(id: string): boolean {
  return selectedIds.value.includes(id)
}

/** 未登录时，超出前 20 个模板的分类没有可试用内容，整类灰掉。 */
function isCategoryLocked(label: string): boolean {
  return !apiStore.isConnected && !(categoryCounts.value[label] > 0)
}

function toggleSelected(id: string) {
  selectedIds.value = isSelected(id)
    ? selectedIds.value.filter((item) => item !== id)
    : [...selectedIds.value, id]
}

function switchTab(tab: 'builtin' | 'custom' | 'motion' | 'sfx') {
  if (tab === 'motion' && motionLocked.value) return
  templateStore.tab = tab
  selectedIds.value = []
}

function goLogin() {
  openLoginPage('locked', route.fullPath)
}

const motionCount = computed(() => motionTemplates.value.length)
const sfxCount = SFX_TEMPLATES.length

/* ------------------------------ 模板库定期更新 ------------------------------ */

const libraryChecking = ref(false)
const libraryNotice = ref('')

async function refreshLibraryCatalog(force = false) {
  const templates = await refreshMotionTemplateCatalog({ force })
  await publishMotionTemplateCatalog()
  return templates
}

async function runLibraryCheck() {
  if (libraryChecking.value) return
  libraryChecking.value = true
  libraryNotice.value = '正在检查官网最新模板…'
  try {
    const result = await checkTemplateLibrary(true)
    const templates = await refreshLibraryCatalog(true)
    const editable = templates.filter((item) => item.editable).length
    const summary = result?.state?.lastResult?.summary || ''
    const officialError = result?.state?.lastResult?.official?.error
    libraryNotice.value = officialError
      ? `官网检查失败：${officialError}`
      : `${summary || `模板库已是最新`} · 可编辑 ${editable} 条`
  } catch (error) {
    libraryNotice.value = `更新失败：${String((error as Error)?.message || error)}`
  } finally {
    libraryChecking.value = false
  }
}

/** 打开模板库时带的返回地址（例如从剪辑台进来）。 */
function fromPath(): string {
  const from = sanitizeReturnPath(route.query.from)
  return from || peekTemplatesReturn()
}

/** 引用完 / 点返回时，带着选择回到原来的对话或剪辑台。 */
function navigateBack(fallback: 'history' | 'chat') {
  const back = fromPath()
  clearTemplatesReturn()
  if (back && (fallback === 'history' || hasComposer(back))) {
    router.replace(back)
    return
  }
  // 直接打开模板库时没有来源页：引用完一律回到创作对话，别退到浏览器上一页。
  if (fallback === 'chat') {
    router.replace('/chat')
    return
  }
  if (window.history.length > 1) router.back()
  else router.replace('/chat')
}

/** 只有带输入框的页面才值得把模板带回去。 */
function hasComposer(path: string): boolean {
  return /^\/(chat|edit|video|image|voice)(\/|$|\?)/.test(path)
}

function goBack() {
  closeEditor()
  navigateBack('history')
}

function applySelection() {
  if (!selectedCount.value) return
  const names = [...selectedNames.value]
  for (const template of selectedBuiltinList.value) templateStore.applyBuiltin(template)
  for (const group of selectedGroupList.value) templateStore.applyGroup(group)
  chatMode.setConversation('create')
  selectedIds.value = []
  // 目标页面读到这条提示后会聚焦输入框，并把模板挂在输入框上方。
  flashTemplatesApplied({ count: names.length, names })
  navigateBack('chat')
}

/* ------------------------------ 我的模板编辑 ------------------------------ */

const editorOpen = computed(() => !!templateStore.draftGroupId)
const editorMode = computed(() => (templateStore.draftGroupId === 'new' ? 'new' : 'edit'))
const draftName = ref('')
const draftNote = ref('')
const draftAssets = ref<AgentAttachment[]>([])
const draftPending = ref(0)
const draftError = ref('')
const draftInputRef = ref<HTMLInputElement | null>(null)

function resetDraft() {
  draftName.value = ''
  draftNote.value = ''
  draftAssets.value = []
  draftPending.value = 0
  draftError.value = ''
}

function openNew() {
  resetDraft()
  templateStore.startDraftGroup()
}

function openEdit(group: UserTemplateGroup) {
  resetDraft()
  draftName.value = group.name
  draftNote.value = group.note
  draftAssets.value = [...group.assets]
  templateStore.startDraftGroup(group.id)
}

function closeEditor() {
  templateStore.stopDraftGroup()
  resetDraft()
}

function removeDraftAsset(id: string) {
  draftAssets.value = draftAssets.value.filter((item) => item.id !== id)
}

async function handleDraftInput(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (!files.length) return
  const room = MAX_ATTACHMENTS - draftAssets.value.length
  if (room <= 0) {
    draftError.value = `最多 ${MAX_ATTACHMENTS} 个参考素材。`
    return
  }
  const accepted = files.slice(0, room).filter((file) => file.size <= MAX_ATTACHMENT_BYTES)
  if (!accepted.length) {
    draftError.value = `文件超过 ${MAX_ATTACHMENT_LABEL}，换一个小一点的再试。`
    return
  }
  draftError.value = ''
  draftPending.value += accepted.length
  for (const file of accepted) {
    try {
      const item = await readAttachment(file)
      draftAssets.value.push(item)
    } catch {
      draftError.value = '有一个文件读取失败，已跳过。'
    } finally {
      draftPending.value = Math.max(0, draftPending.value - 1)
    }
  }
}

function saveGroup() {
  if (!draftName.value.trim() || draftPending.value > 0) return
  const payload = { name: draftName.value, note: draftNote.value, assets: draftAssets.value }
  const group =
    editorMode.value === 'new'
      ? templateStore.createGroup(payload)
      : templateStore.updateGroup(templateStore.draftGroupId || '', payload)
  if (!group) {
    draftError.value = '分组名不能为空。'
    return
  }
  if (!isSelected(group.id)) selectedIds.value = [...selectedIds.value, group.id]
  closeEditor()
}

async function removeGroup(group: UserTemplateGroup) {
  const ok = await confirmDialog({
    title: '删除模板分组',
    message: `删除「${group.name}」？组里的 ${group.assets.length} 个参考素材会一起移除，已上传到本机的文件不受影响。`,
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return
  templateStore.deleteGroup(group.id)
  selectedIds.value = selectedIds.value.filter((id) => id !== group.id)
}

function groupCover(group: UserTemplateGroup): string {
  const image = group.assets.find((item) => item.kind === 'image' && item.url)
  if (image) return image.url
  const video = group.assets.find((item) => item.kind === 'video' && item.frames?.length)
  return video?.frames?.[0] || ''
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (editorOpen.value) {
    event.preventDefault()
    closeEditor()
    return
  }
  if (selectedIds.value.length) {
    event.preventDefault()
    selectedIds.value = []
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  void refreshLibraryCatalog()
  const tab = String(route.query.tab || '')
  // Skill 专区已搬到 /skill；旧链接与收藏直接跳过去。
  if (tab === 'skill') {
    void router.replace({ path: '/skill', query: route.query.from ? { from: String(route.query.from) } : {} })
    return
  }
  if (tab === 'custom' || tab === 'builtin' || tab === 'sfx' || tab === 'motion') {
    templateStore.tab = tab
  }
  // 未登录时不开放动效模板库：停留在该页签时回到精选模板。
  if (templateStore.tab === 'motion' && motionLocked.value) templateStore.tab = 'builtin'
  // 记住入口，哪怕之后刷新 / 直接重开模板库也能原路返回。
  rememberTemplatesReturn(String(route.query.from || ''))
})
onBeforeUnmount(() => window.removeEventListener('keydown', handleKeydown))

/** 登录态变化时收起越权的页签与选择，避免留下不可用的模板。 */
watch(
  () => apiStore.isConnected,
  (connected) => {
    if (!connected && templateStore.tab === 'motion') templateStore.tab = 'builtin'
    if (!connected && category.value !== 'all' && isCategoryLocked(category.value)) {
      category.value = 'all'
    }
    if (!connected && selectedIds.value.length) selectedIds.value = []
  },
)
</script>

<style scoped>
.tpl-page {
  display: flex;
  height: 100dvh;
  flex-direction: column;
  overflow: hidden;
  background: var(--sf-surface-2);
}

/* 卡片区自己滚动，页面不产生滚动条 */
.tpl-body,
.tpl-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.tpl-head {
  position: sticky;
  top: 0;
  z-index: 30;
  flex: none;
  /* 顶部留出与窗口边界的呼吸空间，不再贴着标题栏 */
  padding-top: 22px;
  border-bottom: 1px solid var(--sf-line-soft);
  background: rgba(251, 251, 248, 0.94);
  backdrop-filter: blur(12px);
}

.tpl-head-row {
  display: flex;
  max-width: 1480px;
  align-items: flex-start;
  gap: 16px;
  margin: 0 auto;
  padding: 20px 28px 12px;
}

.tpl-back {
  display: inline-flex;
  height: 30px;
  flex: none;
  align-items: center;
  gap: 2px;
  margin-top: 2px;
  padding: 0 10px 0 6px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.tpl-back svg {
  width: 15px;
  height: 15px;
}

.tpl-back:hover {
  border-color: var(--sf-line-strong);
  color: var(--sf-ink);
}

.tpl-kicker {
  display: block;
  color: var(--sf-terra);
  font-size: 9.5px;
  font-weight: 650;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.tpl-heading {
  min-width: 0;
  flex: 1;
}

.tpl-heading h2 {
  margin: 4px 0 0;
  color: var(--sf-ink);
  font-size: 26px;
  font-weight: 650;
  letter-spacing: -0.03em;
}

.tpl-heading p {
  margin: 5px 0 0;
  color: var(--sf-ink-3);
  font-size: 11.5px;
  line-height: 1.6;
}


.tpl-tabs {
  display: flex;
  max-width: 1480px;
  gap: 4px;
  margin: 0 auto;
  padding: 0 28px;
  overflow-x: auto;
  scrollbar-width: none;
}

.tpl-tabs::-webkit-scrollbar {
  display: none;
}

.tpl-tabs button {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  padding: 10px 12px;
  white-space: nowrap;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--sf-ink-3);
  font-family: inherit;
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
}

.tpl-tabs button.active {
  border-bottom-color: var(--sf-ink);
  color: var(--sf-ink);
}

.tpl-count {
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--sf-surface-3);
  color: #9b9b93;
  font-size: 9px;
  font-weight: 600;
}

/* 未登录时不开放动效模板库：页签灰掉、不可点。 */
.tpl-tabs button.locked,
.tpl-tabs button:disabled {
  color: var(--sf-ink-4);
  opacity: 0.55;
  cursor: not-allowed;
}

.tpl-tabs button.locked.active,
.tpl-tabs button:disabled.active {
  border-bottom-color: transparent;
  color: var(--sf-ink-4);
}

.tpl-tab-lock {
  width: 11px;
  height: 11px;
  flex: none;
  opacity: 0.8;
}

.tpl-locked {
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 720px;
  margin: 18px auto 0;
  padding: 14px 16px;
  border: 1px dashed var(--sf-line-strong);
  border-radius: 13px;
  background: var(--sf-surface);
  text-align: left;
}

.tpl-locked-icon {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--sf-surface-2);
  color: var(--sf-ink-3);
}

.tpl-locked-icon svg {
  width: 16px;
  height: 16px;
}

.tpl-locked-copy {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 3px;
}

.tpl-locked-copy strong {
  color: var(--sf-ink);
  font-size: 13px;
  font-weight: 650;
}

.tpl-locked-copy small {
  color: var(--sf-ink-3);
  font-size: 11.5px;
  line-height: 1.55;
}

.tpl-locked-action {
  flex: none;
  height: 32px;
  padding: 0 14px;
  border: 1px solid color-mix(in srgb, var(--sf-terra) 34%, var(--sf-line));
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-terra-strong);
  font-family: inherit;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
  transition: border-color 150ms ease, background 150ms ease;
}

.tpl-locked-action:hover {
  border-color: var(--sf-terra);
  background: var(--sf-terra-wash, #fbf1ed);
}

.tpl-skill-wrap {
  width: 100%;
  max-width: 1180px;
  margin: 0 auto;
  padding-bottom: 96px;
}

.tpl-lib-wrap {
  max-width: 1480px;
}

.tpl-sync {
  display: flex;
  max-width: 1480px;
  align-items: center;
  gap: 8px;
  margin: 0 auto;
  padding: 4px 28px 10px;
  color: var(--sf-ink-4);
  font-size: 10px;
}

.tpl-sync-auto {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.tpl-sync-dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--sf-ink-4);
  opacity: 0.5;
}

.tpl-sync-dot.fresh {
  background: #3b8a72;
  opacity: 1;
}

.tpl-sync-note {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tpl-sync-btn {
  flex: none;
  height: 24px;
  margin-left: auto;
  padding: 0 9px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 10px;
  cursor: pointer;
}

.tpl-sync-btn:hover:not(:disabled) {
  border-color: var(--sf-line-strong);
  color: var(--sf-ink);
}

.tpl-sync-btn:disabled {
  opacity: 0.55;
  cursor: wait;
}

.tpl-skill-wrap :deep(.sz-zone) {
  overflow: visible;
  padding: 0;
}

.tpl-skill-wrap :deep(.sz-list) {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(430px, 1fr));
  gap: 12px;
}

.tpl-body {
  width: 100%;
  max-width: 1480px;
  flex: 1;
  margin: 0 auto;
  padding: 18px 28px 96px;
  scrollbar-width: thin;
}

.tpl-search {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 10px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 9px;
  background: var(--sf-surface-2);
}

.tpl-search--head {
  width: min(340px, 32vw);
  flex: none;
  margin-top: 8px;
  background: var(--sf-surface);
}

.tpl-search svg {
  width: 14px;
  height: 14px;
  flex: none;
  color: var(--sf-ink-4);
}

.tpl-search input {
  width: 100%;
  padding: 9px 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--sf-ink);
  font-family: inherit;
  font-size: 12px;
}

.tpl-search input::placeholder {
  color: var(--sf-ink-4);
}

.tpl-filters {
  display: flex;
  align-items: center;
  margin-bottom: 10px;
}

.tpl-categories {
  display: flex;
  min-width: 0;
  flex: 1;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: none;
  mask-image: linear-gradient(90deg, var(--sf-ink) 0, var(--sf-ink) calc(100% - 18px), transparent 100%);
}

.tpl-result {
  margin: 0 0 12px;
  color: var(--sf-ink-3);
  font-size: 11px;
}

.tpl-categories::-webkit-scrollbar {
  display: none;
}

.tpl-categories button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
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

.tpl-categories button:hover {
  border-color: var(--sf-line-strong);
}

/* 未登录时，前 20 个之外没有可试用的分类，灰掉且不可点。 */
.tpl-categories button.locked,
.tpl-categories button:disabled {
  border-color: var(--sf-line-soft);
  color: var(--sf-ink-4);
  opacity: 0.5;
  cursor: not-allowed;
}

.tpl-categories button.locked:hover,
.tpl-categories button:disabled:hover {
  border-color: var(--sf-line-soft);
}

.tpl-categories button.active {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.tpl-categories .tpl-count {
  background: transparent;
  padding: 0;
  font-size: 9px;
  color: var(--sf-ink-4);
}

.tpl-categories button.active .tpl-count {
  color: rgba(255, 255, 255, 0.62);
}

.tpl-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(228px, 1fr));
  gap: 16px;
}

.tpl-card {
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--sf-line-soft);
  border-radius: 11px;
  background: var(--sf-surface);
  text-align: left;
  cursor: pointer;
  transition: border-color 140ms ease, box-shadow 140ms ease, transform 140ms ease;
}

.tpl-card:hover {
  border-color: var(--sf-line-strong);
  box-shadow: 0 8px 20px rgba(36, 31, 25, 0.06);
  transform: translateY(-1px);
}

.tpl-card.selected {
  border-color: var(--sf-ink);
  box-shadow: 0 0 0 2px rgba(36, 31, 25, 0.08);
}

.tpl-card.applied {
  border-color: #d9a695;
}

.tpl-poster {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--sf-surface-3);
}

.tpl-poster img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 260ms ease;
}

.tpl-card:hover .tpl-poster img {
  transform: scale(1.025);
}

/* 海报加载失败时的兜底：至少还能看到编号与风格名。 */
.tpl-poster-fallback {
  display: flex;
  width: 100%;
  height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  background:
    radial-gradient(circle at 22% 18%, rgba(180, 85, 58, 0.12), transparent 58%),
    linear-gradient(135deg, #f7f4ef, #efeae3);
  color: #8d8179;
}

.tpl-poster-fallback em {
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.72);
  color: #8f5340;
  font-size: 10px;
  font-style: normal;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.tpl-poster-fallback span {
  font-size: 9.5px;
  font-weight: 550;
}

.tpl-poster-tag {
  position: absolute;
  left: 6px;
  bottom: 6px;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(36, 31, 25, 0.62);
  color: var(--sf-surface);
  font-size: 8.5px;
  font-weight: 550;
  backdrop-filter: blur(4px);
}

.tpl-poster-state {
  position: absolute;
  right: 6px;
  top: 6px;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--sf-terra);
  color: var(--sf-surface);
  font-size: 8.5px;
  font-weight: 600;
}

.tpl-poster-pick {
  position: absolute;
  right: 6px;
  bottom: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 17px;
  height: 17px;
  border-radius: 999px;
  background: var(--sf-ink);
  color: var(--sf-surface);
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
}

/* 没有参考静帧时明确标出来，避免把占位图当成真实截图。 */
.tpl-poster-still {
  position: absolute;
  left: 6px;
  top: 6px;
  padding: 2px 6px;
  border: 1px solid rgba(36, 31, 25, 0.08);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.88);
  color: var(--sf-ink-2);
  font-size: 8.5px;
  font-weight: 550;
  backdrop-filter: blur(4px);
}

.tpl-card-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
  padding: 9px 11px 10px;
}

.tpl-card-copy strong {
  overflow: hidden;
  color: var(--sf-ink);
  font-size: 12.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tpl-card-copy small {
  overflow: hidden;
  color: var(--sf-ink-3);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tpl-empty {
  margin: 26px 8px;
  color: var(--sf-ink-3);
  font-size: 11.5px;
  line-height: 1.7;
  text-align: center;
}

.tpl-custom {
  padding-top: 14px;
}

.tpl-create {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border: 1px dashed var(--sf-line);
  border-radius: 11px;
  background: var(--sf-surface-2);
  text-align: left;
  cursor: pointer;
}

.tpl-create:hover {
  border-color: var(--sf-terra);
  background: #fdf9f7;
}

.tpl-create-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  flex: none;
  border-radius: 8px;
  background: var(--sf-surface);
  color: var(--sf-terra);
  box-shadow: inset 0 0 0 1px var(--sf-terra-soft);
}

.tpl-create-icon svg {
  width: 15px;
  height: 15px;
}

.tpl-create strong {
  display: block;
  color: var(--sf-ink);
  font-size: 11.5px;
  font-weight: 600;
}

.tpl-create small {
  display: block;
  margin-top: 1px;
  color: var(--sf-ink-3);
  font-size: 9.5px;
}

.tpl-groups {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 12px;
}

.tpl-group {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 10px;
  background: var(--sf-surface);
  cursor: pointer;
}

.tpl-group:hover {
  border-color: var(--sf-line-strong);
}

.tpl-group.selected {
  border-color: var(--sf-ink);
  box-shadow: 0 0 0 2px rgba(36, 31, 25, 0.06);
}

.tpl-group.applied {
  border-color: #d9a695;
}

.tpl-group-cover {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 42px;
  flex: none;
  overflow: hidden;
  border-radius: 8px;
  background: var(--sf-surface-3);
  color: var(--sf-terra);
}

.tpl-group-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.tpl-group-cover svg {
  width: 18px;
  height: 18px;
}

.tpl-group-copy {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 1px;
}

.tpl-group-copy strong {
  overflow: hidden;
  color: var(--sf-ink);
  font-size: 11.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tpl-group-copy small {
  overflow: hidden;
  color: var(--sf-ink-3);
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tpl-group-actions {
  display: flex;
  flex: none;
  gap: 2px;
}

.tpl-group-state {
  position: absolute;
  right: 6px;
  top: -7px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--sf-terra);
  color: var(--sf-surface);
  font-size: 8px;
  font-weight: 600;
}

.tpl-text-btn {
  padding: 3px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--sf-ink-3);
  font-family: inherit;
  font-size: 10px;
  cursor: pointer;
}

.tpl-text-btn:hover {
  background: var(--sf-surface-3);
  color: var(--sf-ink);
}

.tpl-text-btn.danger:hover {
  background: #fdf2ef;
  color: var(--sf-terra);
}

.tpl-empty.custom-empty {
  margin-top: 34px;
}

.tpl-empty.custom-empty strong {
  display: block;
  margin-bottom: 4px;
  color: var(--sf-ink-2);
  font-size: 12px;
}

.tpl-empty.custom-empty p {
  margin: 0;
}

.tpl-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tpl-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 2px;
}

.tpl-editor-head strong {
  color: var(--sf-ink);
  font-size: 12.5px;
  font-weight: 600;
}

.tpl-field {
  width: 100%;
  padding: 9px 10px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 9px;
  outline: none;
  background: var(--sf-surface);
  color: var(--sf-ink);
  font-family: inherit;
  font-size: 12px;
}

.tpl-field:focus {
  border-color: var(--sf-line-strong);
}

.tpl-textarea {
  resize: vertical;
  line-height: 1.6;
}

.tpl-drop {
  padding: 9px;
  border: 1px dashed var(--sf-line);
  border-radius: 10px;
  background: var(--sf-surface-2);
}

.tpl-draft-assets {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 8px;
}

.tpl-draft-asset {
  position: relative;
  display: flex;
  max-width: 100%;
  align-items: center;
  gap: 5px;
  padding: 3px 20px 3px 3px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 7px;
  background: var(--sf-surface);
}

.tpl-draft-asset img,
.tpl-draft-icon {
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 5px;
  object-fit: cover;
  background: var(--sf-surface-3);
}

.tpl-draft-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--sf-ink-3);
}

.tpl-draft-icon svg {
  width: 12px;
  height: 12px;
}

.tpl-draft-name {
  overflow: hidden;
  max-width: 110px;
  color: var(--sf-ink-2);
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tpl-draft-remove {
  position: absolute;
  right: 2px;
  top: 50%;
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: var(--sf-ink-4);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  transform: translateY(-50%);
}

.tpl-draft-remove:hover {
  color: var(--sf-terra);
}

.tpl-add {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 7px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.tpl-add svg {
  width: 12px;
  height: 12px;
}

.tpl-add:hover:not(:disabled) {
  border-color: var(--sf-terra);
  color: var(--sf-terra);
}

.tpl-add:disabled {
  opacity: 0.5;
  cursor: default;
}

.tpl-file {
  display: none;
}

.tpl-editor-hint {
  margin: 6px 0 0;
  color: var(--sf-ink-3);
  font-size: 9.5px;
  line-height: 1.5;
}

.tpl-error {
  margin: 0;
  color: var(--sf-terra);
  font-size: 10.5px;
}

.tpl-editor-actions {
  display: flex;
  justify-content: flex-end;
  gap: 7px;
  margin-top: 2px;
}

.tpl-foot {
  position: sticky;
  bottom: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex: none;
  margin-top: auto;
  padding: 12px max(28px, calc((100vw - 1480px) / 2 + 28px));
  border-top: 1px solid var(--sf-line-soft);
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(10px);
}

.tpl-selection {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 1px;
}

.tpl-selection-label {
  color: var(--sf-terra);
  font-size: 8.5px;
  font-weight: 650;
  letter-spacing: 0.06em;
}

.tpl-selection strong {
  overflow: hidden;
  color: var(--sf-ink);
  font-size: 11.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tpl-selection small {
  color: var(--sf-ink-3);
  font-size: 9.5px;
}

.tpl-selection-empty {
  color: var(--sf-ink-4);
  font-size: 10.5px;
}

.tpl-foot-actions {
  display: flex;
  flex: none;
  gap: 7px;
}

.tpl-primary,
.tpl-secondary {
  padding: 8px 16px;
  border-radius: 8px;
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}

.tpl-primary {
  border: 1px solid var(--sf-terra);
  background: var(--sf-terra);
  color: var(--sf-surface);
}

.tpl-primary:hover:not(:disabled) {
  border-color: var(--sf-terra-strong);
  background: var(--sf-terra-strong);
}

.tpl-primary:disabled {
  border-color: var(--sf-terra-soft);
  background: var(--sf-terra-soft);
  cursor: default;
}

.tpl-secondary {
  border: 1px solid var(--sf-line-soft);
  background: var(--sf-surface);
  color: var(--sf-ink-2);
}

.tpl-secondary:hover {
  border-color: var(--sf-line-strong);
  color: var(--sf-ink);
}

@media (max-width: 900px) {
  .tpl-head-row {
    flex-wrap: wrap;
    padding: 16px 18px 10px;
  }
  .tpl-search--head {
    order: 3;
    width: 100%;
    margin-top: 4px;
  }
  .tpl-tabs {
    padding: 0 18px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tpl-tabs::-webkit-scrollbar {
    display: none;
  }
  .tpl-body {
    padding: 16px 18px 88px;
  }
  .tpl-skill-wrap :deep(.sz-list) {
    grid-template-columns: minmax(0, 1fr);
  }
  .tpl-filters {
    align-items: flex-start;
  }
  .tpl-categories {
    width: 100%;
    max-width: 100%;
  }
  .tpl-result {
    padding-left: 2px;
  }
  .tpl-grid {
    grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
    gap: 10px;
  }
  .tpl-foot {
    flex-wrap: wrap;
    row-gap: 8px;
    padding: 10px 18px;
  }
  .tpl-foot-actions {
    margin-left: auto;
  }
}
</style>

<template>
  <div ref="rootRef" class="kb-anchor">
    <button
      type="button"
      class="kb-trigger"
      :class="{ active: store.refs.length > 0, open }"
      :title="store.refs.length ? `已引用 ${store.refs.length} 个知识库` : '知识库：写作前引用自有资料'"
      aria-label="选择知识库"
      :aria-expanded="open"
      @click.stop="toggle"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4.5 5.2A2 2 0 0 1 6.5 4H11v15H6.5a2 2 0 0 0-2 1.2z" />
        <path d="M19.5 5.2A2 2 0 0 0 17.5 4H13v15h4.5a2 2 0 0 1 2 1.2z" />
      </svg>
      <span v-if="store.refs.length" class="kb-badge">{{ store.refs.length }}</span>
    </button>

    <div v-if="open" ref="panelRef" class="kb-panel" :style="panelStyle" role="dialog" aria-label="知识库">
      <div class="kb-head">
        <span class="kb-title">知识库</span>
        <div class="kb-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            :class="{ active: tab === 'local' }"
            :aria-selected="tab === 'local'"
            @click="tab = 'local'"
          >
            我的知识库
          </button>
          <button
            type="button"
            role="tab"
            :class="{ active: tab === 'ima' }"
            :aria-selected="tab === 'ima'"
            @click="tab = 'ima'"
          >
            ima 知识库
          </button>
        </div>
      </div>

      <p v-if="store.error" class="kb-error">{{ store.error }}</p>

      <!-- 我的知识库 -->
      <div v-if="tab === 'local'" class="kb-body">
        <div class="kb-create">
          <input
            v-model="newBaseName"
            class="kb-input"
            type="text"
            placeholder="新建知识库，例如「品牌资料」"
            maxlength="60"
            @keydown.enter.prevent="createBase"
            @keydown.stop
          />
          <button type="button" class="kb-primary" :disabled="!newBaseName.trim() || busy" @click="createBase">
            创建
          </button>
        </div>

        <p v-if="!store.localBases.length && !store.loading" class="kb-empty">
          还没有自建知识库。上传 PDF、Word、PPT、Markdown 或 TXT，AI 写作时会先查这里的原文。
        </p>

        <ul v-else class="kb-list">
          <li v-for="base in store.localBases" :key="base.id" class="kb-item" :class="{ selected: store.isSelected('local', base.id) }">
            <button type="button" class="kb-item-main" @click="toggleRef('local', base.id, base.name, base.description)">
              <span class="kb-check" :class="{ on: store.isSelected('local', base.id) }">
                <svg v-if="store.isSelected('local', base.id)" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4 4 10-10" /></svg>
              </span>
              <span class="kb-item-copy">
                <strong>{{ base.name }}</strong>
                <small>{{ base.docCount }} 份资料 · {{ formatChars(base.chars) }}</small>
              </span>
            </button>
            <span class="kb-item-actions">
              <button type="button" class="kb-mini" title="上传资料到该库" :disabled="busy" @click="pickUpload(base.id)">上传</button>
              <button type="button" class="kb-mini danger" title="删除这个知识库" :disabled="busy" @click="removeBase(base)">删除</button>
            </span>
          </li>
        </ul>

        <p v-if="uploading" class="kb-hint">{{ uploading }}</p>
        <p v-else-if="notice" class="kb-hint">{{ notice }}</p>

        <input
          ref="uploadInputRef"
          class="kb-file"
          type="file"
          multiple
          accept=".txt,.md,.markdown,.csv,.tsv,.json,.jsonl,.xml,.html,.htm,.pdf,.docx,.pptx,.xlsx,.doc,.ppt,.xls,.srt,.vtt,.log,.yaml,.yml"
          @change="handleUpload"
        />
      </div>

      <!-- ima 知识库 -->
      <div v-else class="kb-body">
        <template v-if="!store.imaConfigured">
          <p class="kb-empty">
            ima 官方没有第三方网页授权，需要在本机 ima 客户端里取一次 API Key。连接后只在本机保存，不会上传到项目。
          </p>
          <input v-model="imaClientId" class="kb-input" type="text" placeholder="Client ID" autocomplete="off" spellcheck="false" @keydown.stop />
          <input v-model="imaApiKey" class="kb-input" type="password" placeholder="API Key" autocomplete="off" spellcheck="false" @keydown.stop />
          <a
            class="kb-link"
            href="https://ima.qq.com/agent-interface"
            target="_blank"
            rel="noopener noreferrer"
          >打开 ima 获取 Client ID 与 API Key ↗</a>
          <button
            type="button"
            class="kb-primary kb-full"
            :disabled="!imaClientId.trim() || !imaApiKey.trim() || busy"
            @click="connectIma"
          >
            {{ busy ? '连接中…' : '连接 ima' }}
          </button>
          <p v-if="imaNotice" class="kb-hint">{{ imaNotice }}</p>
        </template>

        <template v-else>
          <p v-if="!store.imaBases.length && !store.loading" class="kb-empty">已连接 ima，但账号里还没有知识库。</p>
          <ul v-else class="kb-list">
            <li v-for="base in store.imaBases" :key="base.id" class="kb-item" :class="{ selected: store.isSelected('ima', base.id) }">
              <button type="button" class="kb-item-main" @click="toggleRef('ima', base.id, base.name, '')">
                <span class="kb-check" :class="{ on: store.isSelected('ima', base.id) }">
                  <svg v-if="store.isSelected('ima', base.id)" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4 4 10-10" /></svg>
                </span>
                <span class="kb-item-copy">
                  <strong>{{ base.name }}</strong>
                  <small>{{ base.contentCount ? `${base.contentCount} 条内容` : 'ima 知识库' }}</small>
                </span>
              </button>
            </li>
          </ul>
          <div class="kb-foot">
            <span class="kb-state">已连接 ima</span>
            <button type="button" class="kb-link" :disabled="busy" @click="disconnectIma">断开</button>
          </div>
          <p v-if="imaNotice" class="kb-hint">{{ imaNotice }}</p>
        </template>
      </div>

      <div class="kb-footer">
        <span>{{ store.refs.length ? `已引用 ${store.refs.length} 个库，最多 6 个` : '选中后写作时自动查原文，不改出片流程' }}</span>
        <button v-if="store.refs.length" type="button" class="kb-link" @click="store.clearRefs()">清空</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useKnowledgeStore } from '@/stores/knowledgeStore'
import { placePopover } from '@/features/ui/popoverPlacement'

const store = useKnowledgeStore()
const route = useRoute()
const rootRef = ref<HTMLElement | null>(null)
const panelRef = ref<HTMLElement | null>(null)
const open = ref(false)
const tab = ref<'local' | 'ima'>('local')
const panelStyle = ref<Record<string, string>>({})
const newBaseName = ref('')
const uploading = ref('')
const notice = ref('')
const imaNotice = ref('')
const imaClientId = ref('')
const imaApiKey = ref('')
const busy = ref(false)
const uploadInputRef = ref<HTMLInputElement | null>(null)
let uploadTarget = ''
let noticeTimer: number | null = null

function flash(message: string) {
  notice.value = message
  if (noticeTimer) window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => {
    notice.value = ''
  }, 4000)
}

function formatChars(chars: number) {
  const value = Number(chars) || 0
  if (value >= 10000) return `${(value / 10000).toFixed(1)} 万字`
  return `${value} 字`
}

function positionPanel() {
  const button = rootRef.value?.getBoundingClientRect()
  const panel = panelRef.value
  if (!button || !panel) return
  panelStyle.value = (placePopover({
    button,
    anchorLeft: button.left,
    menuWidth: panel.offsetWidth || 330,
    menuHeight: panel.offsetHeight || 360,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    align: 'left',
  }) || {}) as Record<string, string>
}

async function toggle() {
  open.value = !open.value
  if (!open.value) return
  await nextTick()
  positionPanel()
  void store.refresh({ ima: tab.value === 'ima' })
}

function close() {
  open.value = false
  uploading.value = ''
}

function onDocumentClick(event: MouseEvent) {
  if (!open.value) return
  const target = event.target as Node | null
  if (target && rootRef.value?.contains(target)) return
  close()
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) {
    event.stopPropagation()
    close()
  }
}

function onResize() {
  if (open.value) positionPanel()
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick)
  document.addEventListener('keydown', onKeydown, true)
  window.addEventListener('resize', onResize)
  // 启动只加载本机资料；未主动打开 ima 页签时不访问 ima。
  void store.refresh()
})

watch(tab, (value) => {
  if (value === 'ima') void store.refresh({ ima: true })
})

// 同一路由组件内切换会话（/chat/a → /chat/b）不会卸载本组件，必须主动收起面板。
watch(
  () => route.fullPath,
  () => {
    if (open.value) close()
  },
)

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
  document.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', onResize)
  if (noticeTimer) window.clearTimeout(noticeTimer)
})

function toggleRef(source: 'local' | 'ima', baseId: string, baseName: string, description: string) {
  if (store.isSelected(source, baseId)) {
    store.removeRef(source, baseId)
    return
  }
  try {
    store.addRef({ source, baseId, baseName, description })
  } catch (error) {
    flash(String((error as Error)?.message || error))
  }
}

async function createBase() {
  const name = newBaseName.value.trim()
  if (!name || busy.value) return
  busy.value = true
  try {
    await store.createLocalBase(name)
    newBaseName.value = ''
    flash('已在「我的知识库」里建好，上传资料后即可引用。')
  } catch (error) {
    flash(String((error as Error)?.message || error))
  } finally {
    busy.value = false
  }
}

function pickUpload(baseId: string) {
  uploadTarget = baseId
  uploadInputRef.value?.click()
}

async function handleUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (!files.length || !uploadTarget) return
  notice.value = ''
  busy.value = true
  let ok = 0
  for (const file of files) {
    uploading.value = `正在解析「${file.name}」…`
    try {
      const uploaded = await store.uploadFile(file)
      await store.importFile(uploadTarget, uploaded)
      ok += 1
    } catch (error) {
      flash(`「${file.name}」导入失败：${String((error as Error)?.message || error)}`)
    }
  }
  uploading.value = ''
  busy.value = false
  if (ok) flash(`已入库 ${ok} 份资料，下次写作会自动检索。`)
}

async function removeBase(base: { id: string; name: string }) {
  busy.value = true
  try {
    await store.removeLocalBase(base.id)
    flash(`已删除知识库「${base.name}」及其资料。`)
  } catch (error) {
    flash(String((error as Error)?.message || error))
  } finally {
    busy.value = false
  }
}

async function connectIma() {
  if (busy.value) return
  busy.value = true
  imaNotice.value = ''
  try {
    await store.connectIma(imaClientId.value.trim(), imaApiKey.value.trim())
    imaApiKey.value = ''
    imaNotice.value = '已连接，勾选要引用的 ima 知识库即可。'
  } catch (error) {
    imaNotice.value = String((error as Error)?.message || error)
  } finally {
    busy.value = false
  }
}

async function disconnectIma() {
  busy.value = true
  imaNotice.value = ''
  try {
    const data = await store.disconnectIma()
    imaNotice.value = data.note || (data.stillConfigured ? '仍有其他来源的凭证在使用。' : '已断开 ima。')
  } catch (error) {
    imaNotice.value = String((error as Error)?.message || error)
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.kb-anchor {
  position: relative;
  display: inline-flex;
  flex: none;
}

.kb-trigger {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: none;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--sf-ink-3);
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}

.kb-trigger svg {
  width: 16px;
  height: 16px;
}

.kb-trigger:hover {
  border-color: var(--sf-line-soft);
  background: var(--sf-surface-2);
  color: var(--sf-ink-2);
}

.kb-trigger.active,
.kb-trigger.open {
  border-color: var(--sf-terra-soft);
  background: var(--sf-terra-wash);
  color: var(--sf-terra);
}

.kb-badge {
  position: absolute;
  top: -3px;
  right: -3px;
  min-width: 13px;
  height: 13px;
  padding: 0 3px;
  border-radius: 999px;
  background: var(--sf-terra);
  color: #fff;
  font-size: 8.5px;
  font-weight: 700;
  line-height: 13px;
  text-align: center;
}

.kb-panel {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  z-index: 45;
  width: 330px;
  max-width: min(86vw, 360px);
  overflow-y: auto;
  padding: 8px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 12px;
  background: var(--sf-surface);
  box-shadow:
    0 1px 2px rgba(36, 31, 25, 0.04),
    0 14px 40px rgba(36, 31, 25, 0.14);
}

.kb-head {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 4px 6px 6px;
}

.kb-title {
  color: var(--sf-ink-2);
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 0.04em;
}

.kb-tabs {
  display: flex;
  gap: 4px;
  padding: 2px;
  border-radius: 8px;
  background: var(--sf-surface-2);
}

.kb-tabs button {
  flex: 1;
  padding: 5px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--sf-ink-3);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 550;
  cursor: pointer;
}

.kb-tabs button.active {
  background: var(--sf-surface);
  color: var(--sf-ink);
  box-shadow: 0 1px 2px rgba(36, 31, 25, 0.08);
}

.kb-body {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 2px 4px 4px;
}

.kb-create {
  display: flex;
  gap: 6px;
}

.kb-input {
  width: 100%;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 7px;
  background: var(--sf-surface);
  color: var(--sf-ink);
  font-family: inherit;
  font-size: 11px;
}

.kb-input:focus {
  border-color: var(--sf-terra-soft);
  outline: none;
}

.kb-primary {
  flex: none;
  padding: 6px 11px;
  border: 0;
  border-radius: 7px;
  background: var(--sf-terra);
  color: #fff;
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.kb-primary:disabled {
  opacity: 0.45;
  cursor: default;
}

.kb-full {
  width: 100%;
}

.kb-empty {
  margin: 2px 2px 4px;
  padding: 10px 9px;
  border-radius: 8px;
  background: var(--sf-surface-2);
  color: var(--sf-ink-3);
  font-size: 10.5px;
  line-height: 1.65;
}

.kb-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.kb-item {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px;
  border-radius: 8px;
}

.kb-item:hover {
  background: #f7f7f3;
}

.kb-item.selected {
  background: var(--sf-terra-wash);
}

.kb-item-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
  padding: 6px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.kb-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  flex: none;
  border: 1px solid var(--sf-line-strong);
  border-radius: 4px;
  color: #fff;
}

.kb-check.on {
  border-color: var(--sf-terra);
  background: var(--sf-terra);
}

.kb-check svg {
  width: 11px;
  height: 11px;
}

.kb-item-copy {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 1px;
}

.kb-item-copy strong {
  overflow: hidden;
  color: var(--sf-ink);
  font-size: 11.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kb-item-copy small {
  overflow: hidden;
  color: var(--sf-ink-3);
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kb-item-actions {
  display: flex;
  flex: none;
  gap: 2px;
}

.kb-mini {
  padding: 3px 6px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 6px;
  background: var(--sf-surface);
  color: var(--sf-ink-3);
  font-family: inherit;
  font-size: 9.5px;
  cursor: pointer;
}

.kb-mini:hover:not(:disabled) {
  border-color: var(--sf-line-strong);
  color: var(--sf-ink-2);
}

.kb-mini.danger:hover:not(:disabled) {
  border-color: #f3c9bd;
  color: var(--sf-terra);
}

.kb-mini:disabled {
  opacity: 0.45;
  cursor: default;
}

.kb-link {
  align-self: flex-start;
  padding: 3px 5px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #7f7f77;
  font-family: inherit;
  font-size: 10px;
  text-decoration: none;
  cursor: pointer;
}

.kb-link:hover:not(:disabled) {
  background: var(--sf-surface-3);
  color: #33332e;
}

.kb-hint {
  margin: 0 2px;
  color: var(--sf-ink-3);
  font-size: 10px;
  line-height: 1.5;
}

.kb-error {
  margin: 2px 6px 4px;
  padding: 6px 8px;
  border-radius: 7px;
  background: #fdf2ef;
  color: #a4442c;
  font-size: 10px;
  line-height: 1.5;
}

.kb-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--sf-surface-3);
}

.kb-state {
  color: var(--sf-ink-4);
  font-size: 9.5px;
}

.kb-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
  padding: 7px 6px 2px;
  border-top: 1px solid var(--sf-surface-3);
  color: var(--sf-ink-4);
  font-size: 9.5px;
}

.kb-file {
  display: none;
}
</style>

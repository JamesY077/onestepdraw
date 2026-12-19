<template>
  <!-- 右下角浮层：有新版本时出现，不打断当前操作 -->
  <transition name="sf-update-pop">
    <aside v-if="store.canNotify && !store.promptOpen && !store.installPromptOpen && !store.announcementOpen" class="update-pop" aria-live="polite">
      <span class="update-pop__dot" :class="{ busy: downloadStatus === 'downloading' }" aria-hidden="true" />
      <div class="update-pop__copy">
        <strong>{{ popTitle }}</strong>
        <small>{{ popSummary }}</small>
        <span v-if="downloadStatus === 'downloading'" class="update-progress update-progress--mini" aria-hidden="true">
          <span :style="{ width: `${downloadProgress}%` }" />
        </span>
      </div>
      <button class="update-btn tiny solid" type="button" @click="openFromPop">{{ popAction }}</button>
      <button class="update-pop__close" type="button" aria-label="稍后再说" @click="store.dismiss()">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
          <path d="m5.5 5.5 9 9m0-9-9 9" />
        </svg>
      </button>
    </aside>
  </transition>

  <!-- 更新详情 / 下载进度弹窗 -->
  <div v-if="store.promptOpen && store.latest" class="update-overlay" @click.self="closeDetails">
    <div class="update-dialog" role="dialog" aria-modal="true" aria-labelledby="update-title">
      <header class="update-dialog__head">
        <span class="update-dialog__badge">新版本</span>
        <h2 id="update-title">步帧 v{{ store.latest.version }}</h2>
        <p>
          当前 v{{ store.current }}
          <template v-if="store.latest.publishedAt"> · {{ publishedText }}</template>
          <template v-if="sizeText"> · {{ sizeText }}</template>
        </p>
      </header>

      <div v-if="downloadStatus" class="update-download">
        <div class="update-download__row">
          <span>{{ downloadLabel }}</span>
          <span v-if="downloadStatus === 'downloading'">{{ downloadProgress }}%</span>
        </div>
        <span v-if="downloadStatus === 'downloading'" class="update-progress" aria-hidden="true">
          <span :style="{ width: `${downloadProgress}%` }" />
        </span>
        <p v-if="downloadStatus === 'error'" class="update-download__error">{{ store.download?.error || '下载失败' }}</p>
      </div>

      <p class="update-dialog__section">本次更新内容</p>
      <ul v-if="notes.length" class="update-notes">
        <li v-for="(note, index) in notes" :key="index">{{ note }}</li>
      </ul>
      <p v-else class="update-dialog__empty">这个版本主要是稳定性与细节改进。</p>

      <p v-if="store.blocked" class="notice error">
        该版本需要 macOS {{ store.latest.minSystemVersion }} 或更高；这台电脑是 macOS
        {{ store.state?.systemVersion }}，暂时无法安装。
      </p>
      <p v-if="store.installError" class="notice error">{{ store.installError }}</p>

      <footer class="update-dialog__actions">
        <button v-if="store.available" class="update-btn ghost" type="button" @click="store.skip()">跳过此版本</button>
        <button v-if="store.available" class="update-btn ghost" type="button" @click="store.dismiss()">稍后</button>
        <button class="update-btn ghost" type="button" @click="closeDetails">关闭</button>
        <button
          v-if="store.available"
          class="update-btn solid"
          type="button"
          :disabled="primaryDisabled"
          :title="primaryTitle"
          @click="primaryAction"
        >
          {{ primaryLabel }}
        </button>
      </footer>
    </div>
  </div>

  <!-- 下载完成后的安装确认：先展示更新内容，再由用户决定是否安装 -->
  <div v-if="showInstallPrompt" class="update-overlay" role="presentation">
    <div class="update-dialog" role="dialog" aria-modal="true" aria-labelledby="update-install-title">
      <header class="update-dialog__head">
        <span class="update-dialog__badge">安装更新</span>
        <h2 id="update-install-title">有新版本更新，是否安装？</h2>
        <p>
          步帧 v{{ store.latest?.version }} 安装包已下载并校验完成
          <template v-if="sizeText"> · {{ sizeText }}</template>
        </p>
      </header>

      <p class="update-dialog__section">v{{ store.latest?.version }} 更新公告</p>
      <ul v-if="notes.length" class="update-notes">
        <li v-for="(note, index) in notes" :key="index">{{ note }}</li>
      </ul>
      <p v-else class="update-dialog__empty">这个版本主要是稳定性与细节改进。</p>

      <p v-if="store.installError" class="notice error">{{ store.installError }}</p>

      <footer class="update-dialog__actions">
        <button class="update-btn ghost" type="button" :disabled="store.installing" @click="store.laterInstall()">
          稍后
        </button>
        <button class="update-btn solid" type="button" :disabled="store.installing" @click="store.install()">
          {{ store.installing ? '正在安装并重启…' : '立即安装' }}
        </button>
      </footer>
    </div>
  </div>

  <!-- 安装新版后首次启动的更新公告 -->
  <div v-if="showAnnouncement" class="update-overlay" role="presentation">
    <div class="update-dialog" role="dialog" aria-modal="true" aria-labelledby="update-announcement-title">
      <header class="update-dialog__head">
        <span class="update-dialog__badge">更新公告</span>
        <h2 id="update-announcement-title">步帧 v{{ store.announcement?.version }} 已更新</h2>
        <p>
          感谢更新
          <template v-if="announcementDate"> · {{ announcementDate }}</template>
        </p>
      </header>

      <p class="update-dialog__section">这个版本带来的变化</p>
      <ul v-if="announcementNotes.length" class="update-notes">
        <li v-for="(note, index) in announcementNotes" :key="index">{{ note }}</li>
      </ul>
      <p v-else class="update-dialog__empty">这个版本主要是稳定性与细节改进。</p>

      <footer class="update-dialog__actions">
        <button class="update-btn solid" type="button" @click="store.acknowledgeAnnouncement()">
          知道了
        </button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { useUpdateStore } from '@/stores/updateStore'

const store = useUpdateStore()

const downloadStatus = computed(() => store.download?.status || '')
const downloadProgress = computed(() => {
  if (!store.download) return 0
  if (store.download.status === 'ready') return 100
  const value = Number(store.download.progress) || 0
  return Math.max(0, Math.min(99, value))
})
const notes = computed(() => store.latest?.notes || [])
const announcementNotes = computed(() => store.announcement?.notes || [])
const showInstallPrompt = computed(
  () => store.installPromptOpen &&
    !!store.latest &&
    store.download?.status === 'ready' &&
    store.download.version === store.latest.version,
)
const showAnnouncement = computed(
  () => store.announcementOpen &&
    !!store.announcement &&
    store.announcement.version === store.current,
)

const popTitle = computed(() => {
  if (downloadStatus.value === 'downloading') return `正在下载新版本 v${store.latest?.version}`
  if (downloadStatus.value === 'ready') return `新版本 v${store.latest?.version} 已下载`
  if (downloadStatus.value === 'error') return `新版本 v${store.latest?.version} 下载失败`
  return `新版本 v${store.latest?.version} 已发布`
})

const popSummary = computed(() => {
  const system = store.latest?.minSystemVersion
  if (store.blocked && system) return `需要 macOS ${system}`
  if (downloadStatus.value === 'downloading') {
    return `${downloadProgress.value}% · ${byteText(store.download?.downloadedBytes || 0)} / ${byteText(store.download?.totalBytes || store.latest?.downloadSize || 0)}`
  }
  if (downloadStatus.value === 'ready') return '安装包已校验，可立即安装'
  if (downloadStatus.value === 'error') return store.download?.error || '可在更新详情中重试下载'
  return store.latest?.channel === 'beta' ? '测试版通道' : '包含最新修复与改进'
})

const popAction = computed(() => {
  if (downloadStatus.value === 'ready') return '去安装'
  if (downloadStatus.value === 'error') return '重试'
  if (downloadStatus.value === 'downloading') return '查看'
  return '查看'
})

const downloadLabel = computed(() => {
  if (downloadStatus.value === 'downloading') return '正在后台下载安装包'
  if (downloadStatus.value === 'ready') return '安装包已下载并校验完成'
  if (downloadStatus.value === 'error') return '安装包下载失败'
  return ''
})

const primaryLabel = computed(() => {
  if (store.installing) return '正在安装并重启…'
  if (store.blocked) return '无法安装'
  if (downloadStatus.value === 'downloading') return `下载中 ${downloadProgress.value}%`
  if (downloadStatus.value === 'ready') return '立即安装'
  if (downloadStatus.value === 'error') return '重试下载'
  return '下载更新'
})

const primaryDisabled = computed(() => {
  if (store.blocked || store.installing) return true
  if (downloadStatus.value === 'downloading') return true
  if (downloadStatus.value === 'ready') return !store.available
  return !store.available || !store.latest?.downloadUrl
})

const primaryTitle = computed(() => {
  if (store.blocked) return '当前系统版本不满足要求'
  if (downloadStatus.value === 'downloading') return '安装包正在后台下载'
  return ''
})

const publishedText = computed(() => formatDate(store.latest?.publishedAt || ''))
const announcementDate = computed(() => formatDate(store.announcement?.publishedAt || ''))

const sizeText = computed(() => {
  const size = store.latest?.downloadSize || store.download?.totalBytes || 0
  if (!size) return ''
  if (size >= 1024 * 1024 * 1024) return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`
  return `${Math.round(size / 1024 / 1024)} MB`
})

function formatDate(value: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function byteText(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function openFromPop() {
  if (downloadStatus.value === 'ready') {
    store.installPromptOpen = true
    return
  }
  store.promptOpen = true
}

function closeDetails() {
  store.promptOpen = false
}

function primaryAction() {
  if (primaryDisabled.value) return
  if (downloadStatus.value === 'ready') {
    void store.install()
  } else if (downloadStatus.value === 'error') {
    void store.downloadNow(true)
  } else if (!downloadStatus.value) {
    void store.downloadNow(false)
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (showAnnouncement.value) {
    void store.acknowledgeAnnouncement()
  } else if (showInstallPrompt.value) {
    void store.laterInstall()
  } else if (store.promptOpen) {
    closeDetails()
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<style scoped>
.update-pop {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: min(440px, calc(100vw - 48px));
  padding: 12px 14px;
  border: 1px solid var(--sf-line);
  border-radius: var(--sf-r-md);
  background: var(--sf-surface);
  box-shadow: var(--sf-shadow-md);
}

.update-pop__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
  background: var(--sf-terra);
  box-shadow: 0 0 0 4px var(--sf-terra-soft);
}

.update-pop__dot.busy {
  animation: update-pulse 1.2s ease-in-out infinite;
}

.update-pop__copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.update-pop__copy strong {
  font-size: var(--sf-text-sm);
  color: var(--sf-ink);
}

.update-pop__copy small {
  font-size: var(--sf-text-xs);
  color: var(--sf-ink-3);
}

.update-pop__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--sf-ink-4);
  cursor: pointer;
}

.update-pop__close:hover {
  background: var(--sf-paper-3);
  color: var(--sf-ink-2);
}

.update-pop__close svg {
  width: 14px;
  height: 14px;
}

.update-overlay {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(36, 31, 25, 0.28);
  backdrop-filter: blur(6px);
}

.update-dialog {
  width: min(560px, 100%);
  max-height: min(72vh, 640px);
  overflow: auto;
  padding: 26px 28px 22px;
  border-radius: var(--sf-r-lg);
  border: 1px solid var(--sf-line);
  background: var(--sf-surface);
  box-shadow: var(--sf-shadow-lg);
}

.update-dialog__head {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 18px;
}

.update-dialog__badge {
  align-self: flex-start;
  padding: 2px 8px;
  border-radius: var(--sf-r-pill);
  background: var(--sf-terra-wash);
  color: var(--sf-terra-strong);
  font-size: 11px;
  letter-spacing: 0.08em;
}

.update-dialog__head h2 {
  margin: 0;
  font-family: var(--sf-font-brand);
  font-size: 26px;
  font-weight: 500;
  color: var(--sf-ink);
}

.update-dialog__head p {
  margin: 0;
  font-size: var(--sf-text-xs);
  color: var(--sf-ink-3);
}

.update-dialog__section {
  margin: 0 0 10px;
  font-size: var(--sf-text-xs);
  font-weight: 600;
  color: var(--sf-ink-3);
  letter-spacing: 0.04em;
}

.update-download {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 18px;
  padding: 12px 14px;
  border: 1px solid var(--sf-line-soft);
  border-radius: var(--sf-r-md);
  background: var(--sf-surface-2);
}

.update-download__row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: var(--sf-text-xs);
  color: var(--sf-ink-2);
}

.update-download__error {
  margin: 0;
  font-size: var(--sf-text-xs);
  color: var(--sf-terra-strong);
}

.update-progress {
  display: block;
  width: 100%;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--sf-paper-3);
}

.update-progress--mini {
  height: 4px;
  margin-top: 4px;
}

.update-progress > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--sf-terra);
  transition: width 0.3s ease;
}

.update-notes {
  margin: 0 0 18px;
  padding: 0 0 0 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--sf-ink-2);
  font-size: var(--sf-text-sm);
  line-height: 1.65;
}

.update-dialog__empty {
  margin: 0 0 18px;
  color: var(--sf-ink-3);
  font-size: var(--sf-text-sm);
}

.update-dialog__actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

/* 弹窗自带按钮样式：Setting 页的 .btn 是局部 scoped 的，这里不能复用。 */
.update-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  padding: 0 16px;
  border-radius: 9px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background 150ms ease, border-color 150ms ease, color 150ms ease;
}

.update-btn.ghost {
  border: 1px solid var(--sf-line-soft);
  background: var(--sf-surface);
  color: #3d3d38;
}

.update-btn.ghost:hover:not(:disabled) {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
}

.update-btn.solid {
  border: 1px solid var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.update-btn.solid:disabled,
.update-btn.ghost:disabled {
  opacity: 0.5;
  cursor: default;
}

.update-btn.tiny {
  min-height: 28px;
  padding: 0 12px;
  font-size: 11.5px;
}

@keyframes update-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}

.sf-update-pop-enter-active,
.sf-update-pop-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.sf-update-pop-enter-from,
.sf-update-pop-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

@media (prefers-reduced-motion: reduce) {
  .sf-update-pop-enter-active,
  .sf-update-pop-leave-active {
    transition: none;
  }
  .update-pop__dot.busy {
    animation: none;
  }
}
</style>

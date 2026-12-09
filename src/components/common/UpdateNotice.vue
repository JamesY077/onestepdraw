<template>
  <!-- 右下角浮层：有新版本时出现，不打断当前操作 -->
  <transition name="sf-update-pop">
    <aside v-if="store.canNotify && !store.promptOpen" class="update-pop" aria-live="polite">
      <span class="update-pop__dot" aria-hidden="true" />
      <div class="update-pop__copy">
        <strong>新版本 v{{ store.latest?.version }} 已发布</strong>
        <small>{{ summary }}</small>
      </div>
      <button class="update-btn tiny solid" type="button" @click="store.promptOpen = true">查看</button>
      <button class="update-pop__close" type="button" aria-label="稍后再说" @click="store.dismiss()">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
          <path d="m5.5 5.5 9 9m0-9-9 9" />
        </svg>
      </button>
    </aside>
  </transition>

  <!-- 更新说明弹窗 -->
  <div v-if="store.promptOpen && store.latest" class="update-overlay" @click.self="close">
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

      <ul v-if="store.latest.notes.length" class="update-notes">
        <li v-for="(note, index) in store.latest.notes" :key="index">{{ note }}</li>
      </ul>
      <p v-else class="update-dialog__empty">这个版本主要是稳定性与细节改进。</p>

      <p v-if="store.blocked" class="notice error">
        该版本需要 macOS {{ store.latest.minSystemVersion }} 或更高；这台电脑是 macOS
        {{ store.state?.systemVersion }}，暂时无法安装。
      </p>

      <footer class="update-dialog__actions">
        <button class="update-btn ghost" type="button" @click="store.skip()">跳过此版本</button>
        <button class="update-btn ghost" type="button" @click="store.dismiss()">稍后</button>
        <button
          class="update-btn solid"
          type="button"
          :disabled="!canDownload"
          :title="canDownload ? '' : '当前系统版本不满足要求'"
          @click="download"
        >
          去下载
        </button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { useUpdateStore } from '@/stores/updateStore'

const store = useUpdateStore()

const canDownload = computed(() => !!store.downloadUrl && !store.blocked)

const summary = computed(() => {
  const system = store.latest?.minSystemVersion
  if (store.blocked && system) return `需要 macOS ${system}`
  return store.latest?.channel === 'beta' ? '测试版通道' : '包含最新修复与改进'
})

const publishedText = computed(() => {
  const value = store.latest?.publishedAt
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
})

const sizeText = computed(() => {
  const size = store.latest?.downloadSize || 0
  if (!size) return ''
  if (size >= 1024 * 1024 * 1024) return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`
  return `${Math.round(size / 1024 / 1024)} MB`
})

function download() {
  store.openDownload()
}

function close() {
  void store.dismiss()
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && store.promptOpen) close()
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
  max-width: min(420px, calc(100vw - 48px));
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

.update-btn.ghost:hover {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
}

.update-btn.solid {
  border: 1px solid var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.update-btn.solid:disabled {
  opacity: 0.5;
  cursor: default;
}

.update-btn.tiny {
  min-height: 28px;
  padding: 0 12px;
  font-size: 11.5px;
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
}
</style>

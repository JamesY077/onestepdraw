<template>
  <div class="studio-page pl-page">
    <AppTopNav />

    <main class="pl-main">
      <header class="pl-head">
        <div class="pl-title">
          <p class="sf-kicker">Edit Studio</p>
          <h1>剪辑项目</h1>
          <p class="pl-sub">选一个项目进入剪辑台。项目之间互不打扰，想换片先回到这一页。</p>
        </div>
        <div class="pl-actions">
          <button
            type="button"
            class="pl-btn is-ghost"
            :class="{ 'is-active': showTrash }"
            @click="showTrash = !showTrash"
          >
            <svg v-if="showTrash" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M15 6 9 12l6 6" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 7h16M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M6.5 7l.8 11.1A2 2 0 0 0 9.3 20h5.4a2 2 0 0 0 2-1.9L17.5 7M10 11v5M14 11v5" />
            </svg>
            {{ showTrash ? '返回项目列表' : '回收站' }}
            <span v-if="!showTrash && trashCount" class="pl-btn-count">{{ trashCount }}</span>
          </button>
          <button type="button" class="pl-btn is-primary" @click="handleNew">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            新建项目
          </button>
        </div>
      </header>

      <template v-if="showTrash">
        <div v-if="!trashEntries.length" class="pl-empty">
          <span class="pl-empty-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 7h16M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M6.5 7l.8 11.1A2 2 0 0 0 9.3 20h5.4a2 2 0 0 0 2-1.9L17.5 7" />
            </svg>
          </span>
          <h2>回收站是空的。</h2>
          <p>删除的项目会连同关联对话在这里保留 14 天，期间可以还原。</p>
          <button type="button" class="pl-btn" @click="showTrash = false">返回项目列表</button>
        </div>
        <div v-else class="pl-trash">
          <div class="pl-trash-bar">
            <span class="pl-trash-bar-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 7h16M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M6.5 7l.8 11.1A2 2 0 0 0 9.3 20h5.4a2 2 0 0 0 2-1.9L17.5 7" />
              </svg>
            </span>
            <div class="pl-trash-bar-text">
              <strong>回收站</strong>
              <p>删除的项目与关联对话会保留 14 天，到期自动永久清理。</p>
            </div>
            <span class="pl-trash-bar-count">{{ trashCount }} 个项目</span>
          </div>
          <div class="pl-grid">
            <article v-for="entry in trashEntries" :key="entry.id" class="pl-card is-trash">
              <div class="pl-card-head">
                <span class="pl-ratio is-trash">已删除</span>
                <span class="pl-res pl-trash-expire">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="8.2" />
                    <path d="M12 7.8V12l2.6 1.6" />
                  </svg>
                  {{ trashDaysLeft(entry) }} 天后清理
                </span>
              </div>
              <h2>{{ entry.project.name }}</h2>
              <p class="pl-workspace">{{ workspaceName(entry.project) }}</p>
              <p class="pl-meta">
                <span>删除于 {{ formatTime(entry.deletedAt) }}</span>
                <span v-if="entry.conversation">含关联对话</span>
              </p>
              <div class="pl-card-actions is-trash-actions">
                <button type="button" class="pl-link is-restore" @click="handleRestore(entry)">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M4.5 9.5A8 8 0 1 1 5 16M4.5 9.5V4.8m0 4.7h4.7" />
                  </svg>
                  还原
                </button>
                <button type="button" class="pl-link is-danger" @click="handlePermanentDelete(entry)">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M5 7h14M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7M7.2 7l.7 10.6A2 2 0 0 0 9.9 19.5h4.2a2 2 0 0 0 2-1.9L16.8 7" />
                  </svg>
                  永久删除
                </button>
              </div>
            </article>
          </div>
        </div>
      </template>

      <template v-else>
      <div v-if="!projects.length" class="pl-empty">
        <span class="pl-empty-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round">
            <rect x="3.2" y="5" width="17.6" height="14" rx="3" />
            <path d="M3.6 9.2h16.8M8 5.2v4M14.2 5.2v4" />
          </svg>
        </span>
        <h2>还没有项目。</h2>
        <p>新建一个项目开始剪辑，或者在创作对话里描述需求，让生成的素材自动进入项目。</p>
        <button type="button" class="pl-btn is-primary" @click="handleNew">新建第一个项目</button>
      </div>

      <template v-else>
        <div class="pl-grid">
          <article
            v-for="item in pagedProjects"
            :key="item.id"
            class="pl-card"
            tabindex="0"
            role="link"
            :aria-label="`进入项目 ${item.name}`"
            @click="openProject(item.id)"
            @keydown.enter="openProject(item.id)"
            @keydown.space.prevent="openProject(item.id)"
          >
            <div class="pl-card-head">
              <span class="pl-ratio">{{ item.aspectRatio || '16:9' }}</span>
              <span class="pl-res">{{ item.resolution }} · {{ item.fps }}fps</span>
            </div>
            <h2>{{ item.name }}</h2>
            <p class="pl-workspace">{{ workspaceName(item) }}</p>
            <p class="pl-meta">
              <span>时长 {{ formatDuration(projectDuration(item)) }}</span>
              <span>{{ clipCount(item) }} 个片段</span>
              <span>{{ formatTime(item.updatedAt) }}</span>
            </p>
            <div class="pl-card-actions">
              <button type="button" class="pl-link" @click.stop="openProject(item.id)">进入剪辑台 →</button>
              <button type="button" class="pl-link is-danger" @click.stop="handleDelete(item)">删除</button>
            </div>
          </article>
        </div>

        <nav v-if="pageCount > 1" class="pl-pager" aria-label="剪辑项目分页">
          <button
            type="button"
            class="pl-page-btn"
            :disabled="page === 1"
            @click="goToPage(page - 1)"
          >
            上一页
          </button>
          <template v-for="(item, index) in pageItems" :key="`${item}-${index}`">
            <span v-if="item === 'gap'" class="pl-page-gap" aria-hidden="true">…</span>
            <button
              v-else
              type="button"
              class="pl-page-btn is-number"
              :class="{ active: item === page }"
              :aria-current="item === page ? 'page' : undefined"
              @click="goToPage(item)"
            >
              {{ item }}
            </button>
          </template>
          <button
            type="button"
            class="pl-page-btn"
            :disabled="page === pageCount"
            @click="goToPage(page + 1)"
          >
            下一页
          </button>
          <span class="pl-page-info">{{ page }} / {{ pageCount }}</span>
        </nav>
      </template>
      </template>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppTopNav from '@/components/AppTopNav.vue'
import { confirmDialog } from '@/features/ui/dialog'
import { projectDuration, useEditProjectStore, type TrashProjectEntry } from '@/stores/editProjectStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import type { EditProject } from '@/types/edit'

/** 每页固定 12 个项目，3 列 × 4 行。 */
const PAGE_SIZE = 12

const router = useRouter()
const projectStore = useEditProjectStore()
const workspaceStore = useWorkspaceStore()

const projects = computed(() => projectStore.sortedProjects)
const trashEntries = computed(() => projectStore.sortedTrash)
const trashCount = computed(() => trashEntries.value.length)
const showTrash = ref(false)
const page = ref(1)
const pageCount = computed(() => Math.max(1, Math.ceil(projects.value.length / PAGE_SIZE)))
const pagedProjects = computed(() =>
  projects.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE),
)

/** 页数多时只展示首尾和当前页附近，避免按钮排太长。 */
const pageItems = computed<Array<number | 'gap'>>(() => {
  const total = pageCount.value
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1)
  const items: Array<number | 'gap'> = [1]
  const start = Math.max(2, page.value - 1)
  const end = Math.min(total - 1, page.value + 1)
  if (start > 2) items.push('gap')
  for (let current = start; current <= end; current += 1) items.push(current)
  if (end < total - 1) items.push('gap')
  items.push(total)
  return items
})

watch(pageCount, (count) => {
  if (page.value > count) page.value = count
})

let trashTimer: number | undefined

onMounted(() => {
  projectStore.purgeExpiredTrash()
  // 页面长时间停留时也要按时清理超过 14 天的回收站项目。
  trashTimer = window.setInterval(() => projectStore.purgeExpiredTrash(), 60 * 60 * 1000)
})

onBeforeUnmount(() => {
  if (trashTimer !== undefined) window.clearInterval(trashTimer)
})

function trashDaysLeft(entry: TrashProjectEntry): number {
  return Math.max(0, Math.ceil((entry.expiresAt - Date.now()) / (24 * 60 * 60 * 1000)))
}

function workspaceName(item: EditProject): string {
  if (!item.workspaceId) return '未分类'
  return (
    workspaceStore.sortedWorkspaces.find((workspace) => workspace.id === item.workspaceId)?.title ||
    '未分类'
  )
}

function clipCount(item: EditProject): number {
  return item.tracks.reduce((count, track) => count + track.clips.length, 0)
}

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  return `${minutes}:${String(total % 60).padStart(2, '0')}`
}

function formatTime(value: number): string {
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function goToPage(next: number) {
  const clamped = Math.max(1, Math.min(pageCount.value, next))
  if (clamped === page.value) return
  page.value = clamped
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function openProject(id: string) {
  void router.push(`/edit/${id}`)
}

function handleNew() {
  const project = projectStore.createProject()
  openProject(project.id)
}

async function handleDelete(item: EditProject) {
  const ok = await confirmDialog({
    title: '删除项目',
    message: `确定要删除「${item.name}」吗？项目和关联对话会一起移入回收站，14 天内可以还原；已生成的原始素材文件不受影响。`,
    confirmText: '移入回收站',
    danger: true,
  })
  if (!ok) return
  projectStore.deleteProject(item.id)
}

function handleRestore(entry: TrashProjectEntry) {
  const restored = projectStore.restoreTrashProject(entry.id)
  if (restored) showTrash.value = false
}

async function handlePermanentDelete(entry: TrashProjectEntry) {
  const first = await confirmDialog({
    title: '永久删除项目',
    message: `确定要永久删除「${entry.project.name}」吗？项目和归档对话将从回收站彻底移除。`,
    confirmText: '继续',
    danger: true,
  })
  if (!first) return
  const second = await confirmDialog({
    title: '再次确认永久删除',
    message: `永久删除后无法恢复：「${entry.project.name}」及其关联对话将不再保留。`,
    confirmText: '确认永久删除',
    danger: true,
  })
  if (!second) return
  projectStore.permanentlyDeleteTrash(entry.id)
}
</script>

<style scoped>
.pl-page {
  color: var(--sf-ink);
}

.pl-main {
  padding: 30px clamp(20px, 4vw, 48px) 60px;
}

.pl-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  max-width: 1180px;
  margin: 0 auto 26px;
}

.pl-title h1 {
  margin: 6px 0 6px;
  font-size: clamp(26px, 3vw, 34px);
  font-weight: 680;
  letter-spacing: -0.03em;
}

.pl-sub {
  max-width: 52ch;
  margin: 0;
  color: var(--sf-ink-2);
  font-size: 13px;
  line-height: 1.7;
}

.pl-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.pl-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 38px;
  padding: 0 16px;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background var(--sf-dur-2) var(--sf-ease-out),
    border-color var(--sf-dur-2) var(--sf-ease-out),
    color var(--sf-dur-2) var(--sf-ease-out),
    box-shadow var(--sf-dur-2) var(--sf-ease-out);
}

.pl-btn svg {
  width: 15px;
  height: 15px;
  flex: none;
}

.pl-btn:hover {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
}

.pl-btn:focus-visible {
  outline: 2px solid var(--sf-terra);
  outline-offset: 2px;
}

.pl-btn.is-ghost {
  border-color: transparent;
  background: transparent;
  color: var(--sf-ink-2);
}

.pl-btn.is-ghost:hover,
.pl-btn.is-ghost.is-active {
  border-color: var(--sf-line);
  background: var(--sf-surface-2);
  color: var(--sf-ink);
}

.pl-btn.is-primary {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
  box-shadow: 0 1px 2px rgba(36, 31, 25, 0.12);
}

.pl-btn.is-primary:hover {
  border-color: var(--sf-ink);
  background: var(--sf-ink-2, #3a332a);
}

.pl-btn-count {
  display: inline-flex;
  min-width: 18px;
  height: 18px;
  align-items: center;
  justify-content: center;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--sf-surface-3, var(--sf-surface-2));
  color: var(--sf-ink-2);
  font-family: var(--sf-font-mono);
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
}

.pl-btn.is-ghost.is-active .pl-btn-count {
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.pl-empty {
  max-width: 520px;
  margin: 60px auto;
  text-align: center;
}

.pl-empty-mark {
  display: inline-flex;
  width: 56px;
  height: 56px;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--sf-line);
  border-radius: 16px;
  background: var(--sf-surface-2);
  color: var(--sf-ink-2);
}

.pl-empty-mark svg {
  width: 26px;
  height: 26px;
}

.pl-empty h2 {
  margin: 16px 0 8px;
  font-size: 20px;
}

.pl-empty p {
  margin: 0 0 20px;
  color: var(--sf-ink-2);
  font-size: 13px;
  line-height: 1.7;
}

.pl-btn.is-active {
  border-color: var(--sf-ink);
  color: var(--sf-ink);
}

.pl-trash {
  max-width: 1180px;
  margin: 0 auto;
}

.pl-trash-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 14px;
  padding: 12px 16px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 14px;
  background: var(--sf-surface-2);
}

.pl-trash-bar-icon {
  display: inline-flex;
  width: 34px;
  height: 34px;
  flex: none;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
}

.pl-trash-bar-icon svg {
  width: 17px;
  height: 17px;
}

.pl-trash-bar-text {
  min-width: 0;
  flex: 1;
}

.pl-trash-bar-text strong {
  display: block;
  font-size: 13px;
  font-weight: 650;
}

.pl-trash-bar-text p {
  margin: 2px 0 0;
  color: var(--sf-ink-3);
  font-size: 11.5px;
  line-height: 1.55;
}

.pl-trash-bar-count {
  flex: none;
  padding: 3px 9px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-family: var(--sf-font-mono);
  font-size: 10.5px;
  white-space: nowrap;
}

.pl-grid {
  display: grid;
  max-width: 1180px;
  margin: 0 auto;
  gap: 14px;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.pl-card {
  display: flex;
  min-height: 186px;
  flex-direction: column;
  padding: 16px 18px 14px;
  border: 1px solid var(--sf-line);
  border-radius: 14px;
  background: var(--sf-surface);
  cursor: pointer;
  transition:
    transform var(--sf-dur-2) var(--sf-ease-out),
    box-shadow var(--sf-dur-2) var(--sf-ease-out),
    border-color var(--sf-dur-2) var(--sf-ease-out);
}

.pl-card:hover,
.pl-card:focus-visible {
  border-color: var(--sf-line-strong);
  box-shadow: var(--sf-shadow-md);
  transform: translateY(-2px);
}

.pl-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.pl-ratio {
  padding: 2px 8px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  color: var(--sf-ink-2);
  font-family: var(--sf-font-mono);
  font-size: 10.5px;
  letter-spacing: 0.02em;
}

.pl-res {
  color: var(--sf-ink-3);
  font-family: var(--sf-font-mono);
  font-size: 10.5px;
  letter-spacing: 0.02em;
}

.pl-card h2 {
  display: -webkit-box;
  overflow: hidden;
  margin: 14px 0 6px;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  font-size: 17px;
  font-weight: 650;
  letter-spacing: -0.015em;
  line-height: 1.35;
}

.pl-workspace {
  overflow: hidden;
  margin: 0;
  color: var(--sf-ink-3);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pl-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin: auto 0 0;
  padding-top: 16px;
  color: var(--sf-ink-3);
  font-family: var(--sf-font-mono);
  font-size: 10.5px;
}

.pl-card-actions {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--sf-line-soft);
}

.pl-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 8px;
  margin: -5px -8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sf-terra);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background var(--sf-dur-2) var(--sf-ease-out), color var(--sf-dur-2) var(--sf-ease-out);
}

.pl-link svg {
  width: 13px;
  height: 13px;
  flex: none;
}

.pl-link:hover {
  background: color-mix(in srgb, var(--sf-terra) 9%, transparent);
}

.pl-link.is-danger {
  color: var(--sf-danger);
}

.pl-link.is-danger:hover {
  background: color-mix(in srgb, var(--sf-danger) 9%, transparent);
}

.pl-card.is-trash {
  border-color: var(--sf-line-soft);
  background: var(--sf-surface);
  cursor: default;
}

.pl-card.is-trash:hover,
.pl-card.is-trash:focus-visible {
  border-color: var(--sf-line);
  box-shadow: none;
  transform: none;
}

.pl-card.is-trash h2 {
  color: var(--sf-ink-2);
}

.pl-ratio.is-trash {
  border-color: color-mix(in srgb, var(--sf-danger) 28%, var(--sf-line-soft));
  background: color-mix(in srgb, var(--sf-danger) 7%, transparent);
  color: var(--sf-danger);
  font-family: var(--sf-font-display, inherit);
  letter-spacing: 0;
}

.pl-trash-expire {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.pl-trash-expire svg {
  width: 12px;
  height: 12px;
  flex: none;
}

.pl-card-actions.is-trash-actions {
  align-items: center;
  justify-content: flex-end;
  gap: 14px;
}

.pl-link.is-restore {
  margin: 0 auto 0 0;
  padding: 6px 12px;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink);
}

.pl-link.is-restore:hover {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
}

.pl-card-actions.is-trash-actions .pl-link.is-danger {
  margin: 0;
  padding: 6px 10px;
}

.pl-pager {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px;
  max-width: 1180px;
  margin: 26px auto 0;
}

.pl-page-btn {
  min-width: 32px;
  height: 32px;
  padding: 0 11px;
  border: 1px solid var(--sf-line);
  border-radius: 8px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background var(--sf-dur-2) var(--sf-ease-out), border-color var(--sf-dur-2) var(--sf-ease-out);
}

.pl-page-btn.is-number {
  padding: 0 8px;
  font-family: var(--sf-font-mono);
}

.pl-page-btn:hover:not(:disabled) {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
}

.pl-page-btn.active {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.pl-page-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.pl-page-gap {
  padding: 0 2px;
  color: var(--sf-ink-4);
  font-family: var(--sf-font-mono);
  font-size: 12px;
}

.pl-page-info {
  margin-left: 8px;
  color: var(--sf-ink-3);
  font-family: var(--sf-font-mono);
  font-size: 11px;
}

@media (max-width: 980px) {
  .pl-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 900px) {
  .pl-main {
    padding: 22px 16px 48px;
  }

  .pl-head {
    align-items: flex-start;
    margin-bottom: 20px;
  }
}

@media (max-width: 640px) {
  .pl-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .pl-actions {
    width: 100%;
  }

  .pl-btn {
    flex: 1;
    padding: 0 12px;
  }

  .pl-trash-bar {
    align-items: flex-start;
    padding: 12px;
  }

  .pl-trash-bar-count {
    display: none;
  }
}
</style>

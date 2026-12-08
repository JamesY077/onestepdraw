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
          <button type="button" class="pl-btn" @click="handleNew">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            新建项目
          </button>
        </div>
      </header>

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
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppTopNav from '@/components/AppTopNav.vue'
import { confirmDialog } from '@/features/ui/dialog'
import { projectDuration, useEditProjectStore } from '@/stores/editProjectStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import type { EditProject } from '@/types/edit'

/** 每页固定 12 个项目，3 列 × 4 行。 */
const PAGE_SIZE = 12

const router = useRouter()
const projectStore = useEditProjectStore()
const workspaceStore = useWorkspaceStore()

const projects = computed(() => projectStore.sortedProjects)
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
    message: `确定要删除「${item.name}」吗？该项目里的剪辑与素材引用会一起移除，已生成的素材文件不受影响。`,
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return
  projectStore.deleteProject(item.id)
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

.pl-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 40px;
  padding: 0 18px;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background var(--sf-dur-2) var(--sf-ease-out), border-color var(--sf-dur-2) var(--sf-ease-out);
}

.pl-btn svg {
  width: 15px;
  height: 15px;
}

.pl-btn:hover {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
}

.pl-btn.is-primary {
  border-color: var(--sf-ink);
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
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--sf-terra);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.pl-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.pl-link.is-danger {
  color: var(--sf-danger);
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

@media (max-width: 640px) {
  .pl-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 900px) {
  .pl-main {
    padding: 22px 16px 48px;
  }
}
</style>

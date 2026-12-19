<template>
  <div class="studio-page works-page">
    <AppTopNav />
    <StudioHeader
      kicker="Local Library"
      title="生成历史"
      subtitle="图片、视频、配音与 3D 作品按类型和日期保存在这台电脑上，离线也能回看。"
    >
      <template #actions>
        <button v-if="desktop" class="works-head-btn" type="button" :disabled="loading" @click="refresh">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M20 11a8 8 0 1 0-2.3 5.7" />
            <path d="M20 5.5V11h-5.5" />
          </svg>
          {{ loading ? '读取中…' : '刷新' }}
        </button>
        <button v-if="desktop" class="works-head-btn works-head-btn--primary" type="button" @click="openFolder()">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3.5 7.5a2 2 0 0 1 2-2h4l1.8 2h7.2a2 2 0 0 1 2 2v7.2a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
          </svg>
          打开储存目录
        </button>
      </template>
    </StudioHeader>

    <main class="works-main studio-scroll">
      <section v-if="!desktop" class="works-desktop-empty">
        <span class="works-empty-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3.4" y="5.2" width="17.2" height="13.6" rx="2.8" />
            <path d="M8 10.4h8M8 13.8h5" />
          </svg>
        </span>
        <h2>本机作品库仅在桌面版可用</h2>
        <p>请在桌面版「步帧」中打开生成历史，作品会自动按类型与日期保存到本机磁盘。</p>
      </section>

      <div v-else class="works-layout">
        <aside class="works-side studio-scroll">
          <section class="works-panel works-nav">
            <header class="works-panel-head">
              <span class="works-kicker">Collections</span>
              <h2>作品分类</h2>
            </header>
            <div class="works-cats">
              <button
                v-for="item in categories"
                :key="item.key || 'all'"
                class="works-cat"
                :class="{ active: source === item.key }"
                type="button"
                :aria-pressed="source === item.key"
                @click="selectSource(item.key)"
              >
                <span class="works-cat-icon" :style="{ color: item.color }" v-html="item.icon" />
                <span class="works-cat-copy">
                  <strong>{{ item.label }}</strong>
                  <small>{{ item.hint }}</small>
                </span>
                <span class="works-cat-count">{{ item.count }}</span>
              </button>
            </div>
          </section>

          <section class="works-panel works-storage">
            <header class="works-panel-head">
              <span class="works-kicker">Storage</span>
              <h2>本机储存位置</h2>
            </header>
            <p class="works-path" :title="rootPath || '本机作品目录'">{{ displayRoot }}</p>
            <p class="works-storage-hint">
              目录按「媒体类型 / 年 / 月 / 日」分级，每条作品独立文件夹，内含 <code>record.json</code> 与媒体文件。
            </p>
            <div class="works-storage-actions">
              <button type="button" class="works-mini-btn" @click="openFolder()">打开总目录</button>
              <button v-if="source" type="button" class="works-mini-btn" @click="openFolder({ source })">
                打开{{ sourceLabels[source] }}目录
              </button>
            </div>
          </section>

          <section class="works-panel works-overview">
            <header class="works-panel-head">
              <span class="works-kicker">Overview</span>
              <h2>本地概览</h2>
            </header>
            <div class="works-stats">
              <div>
                <span>作品</span>
                <strong>{{ records.length }}</strong>
              </div>
              <div>
                <span>占用空间</span>
                <strong>{{ formatBytes(totalSize) }}</strong>
              </div>
              <div>
                <span>使用分类</span>
                <strong>{{ usedSourceCount }} / {{ SOURCES.length }}</strong>
              </div>
              <div>
                <span>待补素材</span>
                <strong :class="{ 'is-warn': missingCount > 0 }">{{ missingCount }}</strong>
              </div>
            </div>
          </section>
        </aside>

        <section class="works-content">
          <div class="works-toolbar">
            <label class="works-search">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="10.8" cy="10.8" r="6.4" />
                <path d="m15.6 15.6 4.2 4.2" />
              </svg>
              <input v-model="query" type="search" aria-label="搜索作品" placeholder="搜索提示词、模型、项目或文件名" />
              <button v-if="query" type="button" aria-label="清空搜索" @click="query = ''">✕</button>
            </label>
            <div class="works-result-meta">
              <strong>{{ filtered.length }}</strong>
              <span>件{{ source ? ` · ${sourceLabels[source]}` : '作品' }}</span>
              <span v-if="query" class="works-result-query">匹配「{{ query }}」</span>
            </div>
          </div>

          <div v-if="savingWorks" class="works-banner works-banner--info" role="status">
            <span class="works-banner-dot" aria-hidden="true" />
            正在保存 {{ savingWorks }} 条作品到本机…
          </div>
          <div v-if="failedWorks.length" class="works-banner works-banner--warn" role="alert">
            <span>有 {{ failedWorks.length }} 条作品保存失败，请检查磁盘空间和网络。</span>
            <button type="button" class="works-banner-btn" :disabled="!!savingWorks" @click="retryHistory">重试保存</button>
          </div>
          <div v-if="error || actionError" class="works-banner works-banner--danger" role="alert">
            <span>{{ actionError || error }}</span>
            <button v-if="error" type="button" class="works-banner-btn" @click="refresh">重新读取</button>
          </div>

          <div v-if="loading && !records.length" class="works-skeleton" aria-hidden="true">
            <div v-for="n in 6" :key="n" class="works-skeleton-card">
              <span class="works-skeleton-thumb" />
              <span class="works-skeleton-line" />
              <span class="works-skeleton-line is-short" />
            </div>
          </div>

          <div v-else-if="!filtered.length && !error" class="works-empty">
            <span class="works-empty-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 7.4a2 2 0 0 1 2-2h4l1.8 2H18a2 2 0 0 1 2 2v7.2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
                <path d="M9 13.2h6M9 16h4" />
              </svg>
            </span>
            <h2>{{ records.length ? '没有匹配的作品' : '还没有本机作品' }}</h2>
            <p v-if="records.length">试试换一个关键词，或切回「全部作品」。</p>
            <p v-else>在图片、视频、配音或 3D 页面完成一次生成后，作品会自动按类型和日期保存到这里。</p>
            <div class="works-empty-actions">
              <button v-if="records.length && (query || source)" type="button" class="works-mini-btn" @click="resetFilters">清除筛选</button>
              <button type="button" class="works-mini-btn" @click="openFolder()">打开储存目录</button>
            </div>
          </div>

          <div v-else class="works-timeline">
            <section v-for="group in dayGroups" :key="group.key" class="works-day">
              <header class="works-day-head">
                <div class="works-day-title">
                  <h2>{{ group.label }}</h2>
                  <span>{{ group.weekday }} · {{ group.items.length }} 件</span>
                </div>
                <button
                  v-if="group.folder"
                  type="button"
                  class="works-day-open"
                  @click="openFolder(group.folder)"
                >
                  打开当日目录
                </button>
              </header>

              <div class="works-grid">
                <article
                  v-for="work in group.items"
                  :key="work.id"
                  class="work-card"
                  :style="{ '--source-color': sourceColor(work.source) }"
                  tabindex="0"
                  role="button"
                  :aria-label="`查看${sourceLabels[work.source]}作品：${work.prompt || work.title || work.id}`"
                  @click="openWork(work)"
                  @keydown.enter.prevent="openWork(work)"
                  @keydown.space.prevent="openWork(work)"
                >
                  <div class="work-thumb" :class="`is-${previewKind(work)}`">
                    <template v-if="previewFile(work)">
                      <img
                        v-if="previewKind(work) === 'image'"
                        :src="previewFile(work)?.url"
                        :alt="work.prompt || work.title || '生成作品'"
                        loading="lazy"
                        decoding="async"
                      />
                      <video
                        v-else-if="previewKind(work) === 'video'"
                        :src="previewFile(work)?.url"
                        muted
                        playsinline
                        preload="metadata"
                        aria-hidden="true"
                      />
                      <div v-else-if="previewKind(work) === 'audio'" class="work-audio-wave" aria-hidden="true">
                        <span v-for="n in 20" :key="n" :style="{ height: `${12 + ((n * 7 + 9) % 28)}px` }" />
                      </div>
                      <div v-else class="work-file-glyph" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
                          <path d="M12 3.6 20 8v8l-8 4.4L4 16V8z" />
                          <path d="M4 8l8 4.4L20 8M12 12.4v8" />
                        </svg>
                        <span>{{ previewExt(work) }}</span>
                      </div>
                    </template>
                    <div v-else class="work-file-glyph" aria-hidden="true">
                      <span>无文件</span>
                    </div>

                    <span class="work-kind">{{ sourceLabels[work.source] }}</span>
                    <span v-if="previewKind(work) === 'video'" class="work-play" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 6.4v11.2l9.2-5.6z" /></svg>
                    </span>
                    <span v-if="work.files.length > 1" class="work-count">{{ work.files.length }} 个文件</span>
                    <span v-if="work.missing" class="work-missing">缺 {{ work.missing }} 项</span>
                    <span v-if="work.source === 'voice' || previewKind(work) === 'audio'" class="work-audio-badge">AUDIO</span>
                    <span v-if="work.source === 'model3d' && previewKind(work) === 'file'" class="work-3d-badge">3D</span>
                  </div>

                  <div class="work-body">
                    <h3 class="work-prompt">{{ work.title || work.prompt || defaultTitle(work) }}</h3>
                    <div class="work-chips">
                      <span v-for="chip in workMeta(work).slice(0, 4)" :key="chip" class="work-chip">{{ chip }}</span>
                    </div>
                    <footer class="work-foot">
                      <time>{{ timeLabel(work.createdAt) }}</time>
                      <div class="work-actions">
                        <button
                          type="button"
                          class="work-icon-btn"
                          title="打开所在文件夹"
                          aria-label="打开所在文件夹"
                          @click.stop="openFolder({ id: work.id })"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path d="M3.8 7.6a1.8 1.8 0 0 1 1.8-1.8h3.8l1.7 1.9h7.3a1.8 1.8 0 0 1 1.8 1.8v6.9a1.8 1.8 0 0 1-1.8 1.8H5.6a1.8 1.8 0 0 1-1.8-1.8z" />
                          </svg>
                        </button>
                        <span class="work-view-hint">查看 →</span>
                      </div>
                    </footer>
                  </div>
                </article>
              </div>
            </section>

            <button v-if="visibleCount < filtered.length" type="button" class="works-more" @click="limit += PAGE_SIZE">
              加载更多
              <span>还有 {{ filtered.length - visibleCount }} 件</span>
            </button>
          </div>
        </section>
      </div>
    </main>

    <Teleport to="body">
      <div v-if="activeWork" class="work-modal-mask" @click.self="closeWork">
        <div class="work-modal" role="dialog" aria-modal="true" :aria-label="`作品详情：${activeWork.prompt || activeWork.title || activeWork.id}`">
          <header class="work-modal-head">
            <div class="work-modal-headings">
              <span class="work-modal-kicker" :style="{ color: sourceColor(activeWork.source) }">{{ sourceLabels[activeWork.source] }} · 本机作品</span>
              <h2>{{ activeWork.title || activeWork.prompt || defaultTitle(activeWork) }}</h2>
            </div>
            <button type="button" class="work-modal-close" aria-label="关闭详情" @click="closeWork">✕</button>
          </header>

          <div class="work-modal-body" :class="{ 'has-files': activeWork.files.length > 1 }">
            <div class="work-preview-main">
              <template v-if="activeFile">
                <img
                  v-if="activeFile.kind === 'image'"
                  :src="activeFile.url"
                  :alt="activeWork.prompt || activeWork.title || '生成图片'"
                />
                <video
                  v-else-if="activeFile.kind === 'video'"
                  :src="activeFile.url"
                  controls
                  autoplay
                  playsinline
                />
                <div v-else-if="activeFile.kind === 'audio'" class="work-audio-stage">
                  <span class="works-empty-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
                      <rect x="9" y="3.2" width="6" height="11" rx="3" />
                      <path d="M5.6 11.4a6.4 6.4 0 0 0 12.8 0M12 17.8v3" />
                    </svg>
                  </span>
                  <audio :src="activeFile.url" controls autoplay />
                </div>
                <div v-else class="work-file-stage">
                  <span class="works-empty-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M12 3.6 20 8v8l-8 4.4L4 16V8z" />
                      <path d="M4 8l8 4.4L20 8M12 12.4v8" />
                    </svg>
                  </span>
                  <strong>{{ fileExt(activeFile) }} 文件</strong>
                  <span>{{ activeFile.name }} · {{ formatBytes(activeFile.size) }}</span>
                </div>
              </template>
              <div v-else class="work-file-stage">
                <strong>这条作品没有可用文件</strong>
              </div>
            </div>

            <aside class="work-modal-side studio-scroll">
              <div v-if="activeWork.files.length > 1" class="work-file-tabs" aria-label="作品文件">
                <button
                  v-for="(file, index) in activeWork.files"
                  :key="file.name"
                  type="button"
                  class="work-file-tab"
                  :class="{ active: index === activeFileIndex }"
                  @click="activeFileIndex = index"
                >
                  <span>{{ fileKindLabel(file) }}</span>
                  <small>{{ fileExt(file) }}</small>
                </button>
              </div>

              <div class="work-modal-actions">
                <button type="button" class="works-mini-btn works-mini-btn--primary" @click="openFolder({ id: activeWork.id })">
                  打开所在文件夹
                </button>
                <a
                  v-if="activeFile"
                  class="works-mini-btn"
                  :href="activeFile.url"
                  :download="activeFile.name"
                >
                  下载当前文件
                </a>
                <button
                  v-if="activeFile && activeFile.kind !== 'file'"
                  type="button"
                  class="works-mini-btn"
                  @click="addToProject(activeWork, activeFile)"
                >
                  加入剪辑项目
                </button>
              </div>

              <section v-if="activeWork.prompt" class="work-modal-section">
                <span class="work-modal-label">提示词 / 文案</span>
                <p class="work-modal-prompt">{{ activeWork.prompt }}</p>
              </section>

              <section class="work-modal-section">
                <span class="work-modal-label">作品信息</span>
                <dl class="work-modal-dl">
                  <div><dt>创建时间</dt><dd>{{ fullTime(activeWork.createdAt) }}</dd></div>
                  <div v-if="activeWork.model"><dt>模型 / 音色</dt><dd>{{ activeWork.model }}</dd></div>
                  <div v-if="activeWork.variant"><dt>类型</dt><dd>{{ variantLabel(activeWork.variant) }}</dd></div>
                  <div v-if="activeWork.aspectRatio"><dt>画幅</dt><dd>{{ activeWork.aspectRatio }}</dd></div>
                  <div v-if="activeWork.resolution"><dt>清晰度</dt><dd>{{ activeWork.resolution }}</dd></div>
                  <div v-if="activeWork.duration && activeWork.duration > 0"><dt>时长</dt><dd>{{ formatDuration(activeWork.duration) }}</dd></div>
                  <div v-if="activeWork.project"><dt>所属项目</dt><dd>{{ activeWork.project }}</dd></div>
                  <div><dt>目录</dt><dd class="work-modal-dir">{{ activeWork.dir }}</dd></div>
                  <div v-if="activeWork.missing"><dt>待补素材</dt><dd class="is-warn">{{ activeWork.missing }} 项</dd></div>
                </dl>
              </section>

              <section v-if="activeWork.files.length" class="work-modal-section">
                <span class="work-modal-label">文件（{{ activeWork.files.length }}）</span>
                <ul class="work-modal-files">
                  <li v-for="(file, index) in activeWork.files" :key="file.name">
                    <button
                      type="button"
                      class="work-modal-file"
                      :class="{ active: index === activeFileIndex }"
                      @click="activeFileIndex = index"
                    >
                      <span class="work-modal-file-kind">{{ fileKindLabel(file) }}</span>
                      <span class="work-modal-file-name">{{ file.name }}</span>
                      <span class="work-modal-file-size">{{ formatBytes(file.size) }}</span>
                    </button>
                  </li>
                </ul>
              </section>
            </aside>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppTopNav from '@/components/AppTopNav.vue'
import StudioHeader from '@/components/StudioHeader.vue'
import { useAssetInboxStore } from '@/stores/assetInboxStore'
import {
  desktopHistory,
  failedWorks,
  getHistoryRoot,
  historyRevision,
  openHistoryFolder,
  retryHistory,
  savingWorks,
  sourceLabels,
  type HistoryFolderRequest,
  type StoredFile,
  type StoredWork,
  type WorkSource,
} from '@/features/history/works'

const SOURCES = Object.keys(sourceLabels) as WorkSource[]
const SOURCE_META: Record<WorkSource, { hint: string; color: string; icon: string }> = {
  image: {
    hint: '文生图、图生图与扩图',
    color: '#5c6247',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.4" y="4.6" width="17.2" height="14.8" rx="2.8"/><path d="M3.8 15.6 8.6 11l3.4 3 2.8-2.4 5.4 4.1"/><circle cx="8.6" cy="8.6" r="1.5"/></svg>',
  },
  video: {
    hint: '文生视频与参考生视频',
    color: '#7a4a6b',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.2" y="5.4" width="13" height="13.2" rx="2.6"/><path d="M16.4 10.4 21 7.6v8.8l-4.6-2.8z"/></svg>',
  },
  voice: {
    hint: '配音与语音合成',
    color: '#3f6b5a',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3.2" width="6" height="11" rx="3"/><path d="M5.6 11.4a6.4 6.4 0 0 0 12.8 0M12 17.8v3"/></svg>',
  },
  model3d: {
    hint: '3D 建模与动作捕捉',
    color: '#4a5670',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.6 20 8v8l-8 4.4L4 16V8z"/><path d="M4 8l8 4.4L20 8M12 12.4v8"/></svg>',
  },
  agent: {
    hint: '对话创作生成的图片、视频与旁白',
    color: '#b4553a',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4.2 6.4a2 2 0 0 1 2-2h11.6a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2H9.6l-4 3.4v-3.4h-.4a1 1 0 0 1-1-1z"/><path d="M8.6 9.2h6.8M8.6 12.2h4.4"/></svg>',
  },
}
const ALL_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.6" y="4" width="7.2" height="7.2" rx="2"/><rect x="13.2" y="4" width="7.2" height="7.2" rx="2"/><rect x="3.6" y="13.2" width="7.2" height="7.2" rx="2"/><rect x="13.2" y="13.2" width="7.2" height="7.2" rx="2"/></svg>'
const PAGE_SIZE = 18

const desktop = desktopHistory()
const route = useRoute()
const router = useRouter()
const inbox = useAssetInboxStore()

const records = ref<StoredWork[]>([])
const rootPath = ref('')
const loading = ref(true)
const error = ref('')
const actionError = ref('')
const query = ref('')
const limit = ref(PAGE_SIZE)
const activeWork = ref<StoredWork | null>(null)
const activeFileIndex = ref(0)
const source = ref<'' | WorkSource>(readQuerySource())

function readQuerySource(): '' | WorkSource {
  const value = String(route.query.source || '')
  return (SOURCES as string[]).includes(value) ? value as WorkSource : ''
}

const categories = computed(() => [
  {
    key: '' as const,
    label: '全部作品',
    hint: '按时间查看所有本机作品',
    color: 'var(--sf-ink)',
    icon: ALL_ICON,
    count: records.value.length,
  },
  ...SOURCES.map((key) => ({
    key,
    label: sourceLabels[key],
    hint: SOURCE_META[key].hint,
    color: SOURCE_META[key].color,
    icon: SOURCE_META[key].icon,
    count: records.value.filter((item) => item.source === key).length,
  })),
])

const keyword = computed(() => query.value.trim().toLowerCase())
const filtered = computed(() => records.value.filter((item) => {
  if (source.value && item.source !== source.value) return false
  if (!keyword.value) return true
  const text = [
    item.prompt,
    item.title,
    item.model,
    item.project,
    item.variant,
    ...item.files.map((file) => file.name),
  ].filter(Boolean).join(' ').toLowerCase()
  return text.includes(keyword.value)
}))

const visible = computed(() => filtered.value.slice(0, limit.value))
const visibleCount = computed(() => visible.value.length)

interface DayGroup {
  key: string
  label: string
  weekday: string
  items: StoredWork[]
  folder?: HistoryFolderRequest
}
const dayGroups = computed<DayGroup[]>(() => {
  const groups = new Map<string, StoredWork[]>()
  for (const work of visible.value) {
    const key = localDateKey(work.createdAt)
    const list = groups.get(key)
    if (list) list.push(work)
    else groups.set(key, [work])
  }
  return [...groups.entries()].map(([key, items]) => {
    const date = new Date(items[0].createdAt)
    const [year, month, day] = key.split('-')
    let folder: HistoryFolderRequest | undefined
    const firstSource = items[0].source
    if (items.every((item) => item.source === firstSource && item.dir === `${firstSource}/${year}/${month}/${day}/${item.id}`)) {
      folder = { source: firstSource, date: key }
    }
    return {
      key,
      label: dayLabel(date, key),
      weekday: date.toLocaleDateString('zh-CN', { weekday: 'long' }),
      items,
      folder,
    }
  })
})

const totalSize = computed(() => records.value.reduce((sum, work) => sum + work.files.reduce((total, file) => total + file.size, 0), 0))
const usedSourceCount = computed(() => new Set(records.value.map((item) => item.source)).size)
const missingCount = computed(() => records.value.reduce((sum, item) => sum + (item.missing || 0), 0))
const displayRoot = computed(() => {
  if (!rootPath.value) return '本机作品目录'
  return rootPath.value.replace(/^\/Users\/[^/]+/, '~')
})

const activeFile = computed<StoredFile | null>(() => activeWork.value?.files[activeFileIndex.value] || null)

let request = 0
async function refresh() {
  if (!desktop) {
    loading.value = false
    return
  }
  const current = ++request
  loading.value = true
  try {
    const list = await desktop.listHistory()
    if (current !== request) return
    records.value = list
    error.value = ''
  } catch {
    if (current === request) error.value = '读取本机作品目录失败。'
  } finally {
    if (current === request) loading.value = false
  }
}

async function loadRoot() {
  rootPath.value = await getHistoryRoot()
}

async function openFolder(target?: string | HistoryFolderRequest) {
  actionError.value = ''
  try {
    await openHistoryFolder(target)
  } catch {
    actionError.value = '无法打开作品目录，请检查本机目录权限。'
  }
}

function selectSource(next: '' | WorkSource) {
  if (source.value === next) return
  source.value = next
  const nextQuery = { ...route.query }
  if (next) nextQuery.source = next
  else delete nextQuery.source
  void router.replace({ path: '/history', query: nextQuery })
}

function resetFilters() {
  query.value = ''
  if (source.value) selectSource('')
}

function openWork(work: StoredWork) {
  activeWork.value = work
  const pick = (kind: StoredFile['kind']) => work.files.findIndex((file) => file.kind === kind)
  const preferred =
    work.source === 'video' ? pick('video')
      : work.source === 'image' ? pick('image')
        : work.source === 'voice' ? pick('audio')
          : -1
  const fallback = [pick('image'), pick('video'), pick('audio')].find((index) => index >= 0) ?? 0
  activeFileIndex.value = preferred >= 0 ? preferred : fallback
}

function closeWork() {
  activeWork.value = null
  activeFileIndex.value = 0
}

function addToProject(work: StoredWork, file: StoredFile) {
  if (file.kind === 'file') return
  const base = (work.title || work.prompt || work.project || sourceLabels[work.source])
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32)
  inbox.open({
    name: base || file.name,
    kind: file.kind,
    url: file.url,
    duration: work.duration && work.duration > 0 ? work.duration : undefined,
    source: 'library',
  })
  closeWork()
}

function previewFile(work: StoredWork): StoredFile | null {
  if (!work.files.length) return null
  if (work.source === 'voice') return work.files[0]
  return work.files.find((file) => file.kind === 'image')
    || work.files.find((file) => file.kind === 'video')
    || work.files.find((file) => file.kind === 'audio')
    || work.files[0]
}

function previewKind(work: StoredWork) {
  return previewFile(work)?.kind || 'empty'
}

function sourceColor(value: WorkSource) {
  return SOURCE_META[value]?.color || 'var(--sf-ink)'
}

function defaultTitle(work: StoredWork) {
  return `${sourceLabels[work.source]}作品`
}

function workMeta(work: StoredWork) {
  return [
    work.model,
    work.aspectRatio,
    work.resolution,
    work.duration && work.duration > 0 ? formatDuration(work.duration) : '',
    work.project,
  ].filter((value): value is string => Boolean(value && String(value).trim()))
}

function formatDuration(seconds: number) {
  if (seconds < 60) return `${Number(seconds.toFixed(seconds < 10 ? 1 : 0))} 秒`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds % 60)
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`
}

function pad(value: number) {
  return String(value).padStart(2, '0')
}

function localDateKey(timestamp: number) {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function dayLabel(date: Date, key: string) {
  const today = localDateKey(Date.now())
  const yesterday = localDateKey(Date.now() - 86_400_000)
  if (key === today) return '今天'
  if (key === yesterday) return '昨天'
  const now = new Date()
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1} 月 ${date.getDate()} 日`
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`
}

function timeLabel(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function fullTime(timestamp: number) {
  return new Date(timestamp).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}

function formatBytes(size: number) {
  if (!Number.isFinite(size) || size <= 0) return '0 B'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function fileExt(file: StoredFile) {
  return (file.name.split('.').pop() || 'FILE').toUpperCase()
}

function previewExt(work: StoredWork) {
  const file = previewFile(work)
  return file ? fileExt(file) : 'FILE'
}

function fileKindLabel(file: StoredFile) {
  if (file.kind === 'image') return '图片'
  if (file.kind === 'video') return '视频'
  if (file.kind === 'audio') return '音频'
  return '3D / 文件'
}

function variantLabel(variant: string) {
  const labels: Record<string, string> = {
    text2image: '文生图',
    image2image: '图生图',
    expand: '扩图',
    text2video: '文生视频',
    image2video: '图生视频',
    mesh: '3D 建模',
    motion: '动作捕捉',
    image: '图片',
    video: '视频',
    voice: '配音',
  }
  return labels[variant] || variant
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && activeWork.value) closeWork()
}

watch(historyRevision, () => { void refresh() }, { immediate: true })
watch([source, query], () => { limit.value = PAGE_SIZE })
watch(() => route.query.source, () => { source.value = readQuerySource() })

onMounted(() => {
  if (desktop) {
    void loadRoot()
    window.addEventListener('keydown', handleKeydown)
  }
})

onBeforeUnmount(() => {
  request++
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<style scoped>
.works-page {
  --works-side-width: 256px;
}

.works-main {
  padding: 8px 28px 56px 28px;
}

.works-layout {
  display: grid;
  grid-template-columns: var(--works-side-width) minmax(0, 1fr);
  gap: 22px;
  width: min(100%, var(--sf-max-page));
  margin: 0 auto;
  align-items: start;
}

.works-head-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font: inherit;
  font-size: 12.5px;
  font-weight: 620;
  cursor: pointer;
  transition: background var(--transition-base), border-color var(--transition-base), color var(--transition-base);
}

.works-head-btn svg {
  width: 15px;
  height: 15px;
}

.works-head-btn:hover:not(:disabled) {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
  color: var(--sf-ink);
}

.works-head-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.works-head-btn--primary {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
  box-shadow: var(--sf-shadow-xs);
}

.works-head-btn--primary:hover:not(:disabled) {
  border-color: #35302a;
  background: #35302a;
  color: var(--sf-surface);
}

/* ---------- 侧栏 ---------- */

.works-side {
  position: sticky;
  top: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: calc(100dvh - 224px);
  padding-right: 2px;
  overflow-y: auto;
}

.works-panel {
  padding: 15px;
  border: 1px solid var(--sf-line);
  border-radius: 18px;
  background: var(--sf-surface);
  box-shadow: var(--sf-shadow-sm), var(--sf-shadow-inset);
}

.works-panel-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 10px;
}

.works-kicker {
  color: var(--sf-terra);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}

.works-panel-head h2 {
  margin: 0;
  color: var(--sf-ink);
  font-size: 14px;
  font-weight: 680;
  letter-spacing: -0.015em;
}

.works-cats {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.works-cat {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 8px 9px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: transparent;
  color: var(--sf-ink-2);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background var(--transition-base), border-color var(--transition-base);
}

.works-cat:hover {
  background: var(--sf-surface-3);
}

.works-cat.active {
  border-color: var(--sf-line);
  background: var(--sf-surface-2);
  box-shadow: var(--sf-shadow-xs);
  color: var(--sf-ink);
}

.works-cat-icon {
  display: inline-grid;
  flex: 0 0 auto;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 10px;
  background: var(--sf-surface-3);
}

.works-cat.active .works-cat-icon {
  background: var(--sf-paper-3);
}

.works-cat-icon :deep(svg) {
  width: 16px;
  height: 16px;
}

.works-cat-copy {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 1px;
}

.works-cat-copy strong {
  font-size: 12.5px;
  font-weight: 650;
}

.works-cat-copy small {
  overflow: hidden;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.works-cat-count {
  flex: 0 0 auto;
  min-width: 24px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--sf-surface-3);
  color: var(--sf-ink-2);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  font-weight: 620;
  text-align: center;
}

.works-cat.active .works-cat-count {
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.works-path {
  margin: 0 0 8px;
  padding: 8px 10px;
  overflow: hidden;
  border: 1px solid var(--sf-line-soft);
  border-radius: 10px;
  background: var(--sf-surface-2);
  color: var(--sf-ink-2);
  font-family: var(--sf-font-mono);
  font-size: 10.5px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.works-storage-hint {
  margin: 0 0 10px;
  color: var(--sf-ink-3);
  font-size: 11.5px;
  line-height: 1.65;
}

.works-storage-hint code {
  padding: 1px 4px;
  border-radius: 5px;
  background: var(--sf-surface-3);
  color: var(--sf-ink-2);
  font-family: var(--sf-font-mono);
  font-size: 10.5px;
}

.works-storage-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.works-mini-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 30px;
  padding: 0 11px;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font: inherit;
  font-size: 11.5px;
  font-weight: 620;
  text-decoration: none;
  cursor: pointer;
  transition: background var(--transition-base), border-color var(--transition-base), color var(--transition-base);
}

.works-mini-btn:hover {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
  color: var(--sf-ink);
}

.works-mini-btn--primary {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.works-mini-btn--primary:hover {
  border-color: #35302a;
  background: #35302a;
  color: var(--sf-surface);
}

.works-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.works-stats > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 10px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 11px;
  background: var(--sf-surface-2);
}

.works-stats span {
  color: var(--sf-ink-3);
  font-size: 10.5px;
}

.works-stats strong {
  overflow: hidden;
  color: var(--sf-ink);
  font-size: 15px;
  font-variant-numeric: tabular-nums;
  font-weight: 680;
  letter-spacing: -0.02em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.works-stats strong.is-warn {
  color: var(--sf-amber);
}

/* ---------- 主内容工具栏 ---------- */

.works-content {
  min-width: 0;
}

.works-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.works-search {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 12px;
  border: 1px solid var(--sf-line);
  border-radius: 14px;
  background: var(--sf-surface);
  box-shadow: var(--sf-shadow-xs);
  transition: border-color var(--transition-base), box-shadow var(--transition-base);
}

.works-search:focus-within {
  border-color: rgba(180, 85, 58, 0.52);
  box-shadow: var(--sf-focus-ring);
}

.works-search > svg {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  color: var(--sf-ink-3);
}

.works-search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--sf-ink);
  font: inherit;
  font-size: 13px;
}

.works-search input::placeholder {
  color: var(--sf-ink-4);
}

.works-search input::-webkit-search-cancel-button {
  display: none;
}

.works-search > button {
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 50%;
  background: var(--sf-surface-3);
  color: var(--sf-ink-2);
  font-size: 10px;
  cursor: pointer;
}

.works-result-meta {
  display: flex;
  flex: 0 0 auto;
  align-items: baseline;
  gap: 4px;
  color: var(--sf-ink-3);
  font-size: 12px;
  white-space: nowrap;
}

.works-result-meta strong {
  color: var(--sf-ink);
  font-size: 16px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}

.works-result-query {
  max-width: 160px;
  overflow: hidden;
  color: var(--sf-terra);
  text-overflow: ellipsis;
}

/* ---------- 提示条 ---------- */

.works-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
  padding: 10px 13px;
  border: 1px solid var(--sf-line);
  border-radius: 12px;
  font-size: 12px;
  line-height: 1.5;
}

.works-banner--info {
  border-color: var(--sf-line);
  background: var(--sf-surface-2);
  color: var(--sf-ink-2);
}

.works-banner--warn {
  border-color: #eed7b5;
  background: var(--sf-amber-soft);
  color: #7b5720;
}

.works-banner--danger {
  border-color: #efd9d6;
  background: var(--sf-danger-soft);
  color: var(--sf-danger);
}

.works-banner-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-right: 6px;
  border-radius: 50%;
  background: var(--sf-terra);
  animation: works-pulse 1.2s ease-in-out infinite;
}

@keyframes works-pulse {
  50% { opacity: 0.35; }
}

.works-banner-btn {
  flex: 0 0 auto;
  padding: 5px 11px;
  border: 1px solid currentColor;
  border-radius: 999px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11.5px;
  font-weight: 640;
  cursor: pointer;
}

.works-banner-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

/* ---------- 空态 / 骨架 ---------- */

.works-desktop-empty,
.works-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: min(100%, 760px);
  margin: 48px auto;
  padding: 48px 24px;
  border: 1px dashed var(--sf-line-strong);
  border-radius: 22px;
  background: var(--sf-surface);
  text-align: center;
}

.works-desktop-empty h2,
.works-empty h2 {
  margin: 2px 0 0;
  color: var(--sf-ink);
  font-size: 19px;
  font-weight: 680;
  letter-spacing: -0.02em;
}

.works-desktop-empty p,
.works-empty p {
  max-width: 440px;
  margin: 0;
  color: var(--sf-ink-3);
  font-size: 12.5px;
  line-height: 1.75;
}

.works-empty-icon {
  display: inline-grid;
  place-items: center;
  width: 54px;
  height: 54px;
  border: 1px solid var(--sf-line);
  border-radius: 18px;
  background: var(--sf-surface-2);
  color: var(--sf-ink-2);
}

.works-empty-icon svg {
  width: 26px;
  height: 26px;
}

.works-empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 6px;
}

.works-skeleton {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(248px, 1fr));
  gap: 14px;
}

.works-skeleton-card {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 10px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 18px;
  background: var(--sf-surface);
}

.works-skeleton-thumb,
.works-skeleton-line {
  display: block;
  border-radius: 10px;
  background: linear-gradient(100deg, var(--sf-surface-3) 20%, var(--sf-surface-2) 40%, var(--sf-surface-3) 60%);
  background-size: 200% 100%;
  animation: works-shimmer 1.4s linear infinite;
}

.works-skeleton-thumb {
  aspect-ratio: 4 / 3;
}

.works-skeleton-line {
  height: 12px;
  border-radius: 6px;
}

.works-skeleton-line.is-short {
  width: 55%;
}

@keyframes works-shimmer {
  to { background-position: -200% 0; }
}

/* ---------- 时间线 / 卡片 ---------- */

.works-timeline {
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.works-day {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.works-day-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 2px;
}

.works-day-title {
  display: flex;
  align-items: baseline;
  gap: 9px;
}

.works-day-title h2 {
  margin: 0;
  color: var(--sf-ink);
  font-size: 16px;
  font-weight: 690;
  letter-spacing: -0.02em;
}

.works-day-title span {
  color: var(--sf-ink-3);
  font-size: 11.5px;
}

.works-day-open {
  padding: 5px 10px;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font: inherit;
  font-size: 11px;
  font-weight: 620;
  cursor: pointer;
  transition: background var(--transition-base), border-color var(--transition-base);
}

.works-day-open:hover {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
  color: var(--sf-ink);
}

.works-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(248px, 1fr));
  gap: 14px;
}

.work-card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--sf-line);
  border-radius: 18px;
  background: var(--sf-surface);
  box-shadow: var(--sf-shadow-xs);
  cursor: pointer;
  outline: none;
  transition:
    transform var(--sf-dur-2) var(--sf-ease-out),
    border-color var(--sf-dur-2) var(--sf-ease-out),
    box-shadow var(--sf-dur-2) var(--sf-ease-out);
}

.work-card:hover {
  transform: translateY(-2px);
  border-color: var(--sf-line-strong);
  box-shadow: var(--sf-shadow-md);
}

.work-card:focus-visible {
  border-color: var(--sf-terra);
  box-shadow: var(--sf-focus-ring);
}

.work-thumb {
  position: relative;
  display: grid;
  place-items: center;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  background:
    radial-gradient(circle at 20% 15%, rgba(255, 255, 255, 0.55), transparent 45%),
    var(--sf-paper-3);
}

.work-thumb img,
.work-thumb video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
  transition: transform var(--sf-dur-3) var(--sf-ease-out);
}

.work-card:hover .work-thumb img,
.work-card:hover .work-thumb video {
  transform: scale(1.025);
}

.work-thumb video {
  background: #1c1916;
}

.work-thumb.is-audio {
  background:
    radial-gradient(circle at 50% 48%, rgba(63, 107, 90, 0.16), transparent 58%),
    var(--sf-paper-3);
}

.work-audio-wave {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 100%;
  height: 100%;
  padding: 0 22px;
}

.work-audio-wave span {
  width: 3px;
  border-radius: 999px;
  background: rgba(63, 107, 90, 0.66);
}

.work-file-glyph {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  color: var(--source-color);
}

.work-file-glyph svg {
  width: 38px;
  height: 38px;
  opacity: 0.72;
}

.work-file-glyph span {
  font-family: var(--sf-font-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  opacity: 0.75;
}

.work-kind {
  position: absolute;
  top: 9px;
  left: 9px;
  display: inline-flex;
  align-items: center;
  padding: 3px 8px;
  border: 1px solid rgba(255, 255, 255, 0.36);
  border-radius: 999px;
  background: rgba(33, 29, 24, 0.72);
  color: #fbf7ef;
  font-size: 10px;
  font-weight: 680;
  letter-spacing: 0.02em;
  backdrop-filter: blur(6px);
}

.work-play {
  position: absolute;
  top: 50%;
  left: 50%;
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border: 1px solid rgba(255, 255, 255, 0.4);
  border-radius: 50%;
  background: rgba(33, 29, 24, 0.5);
  color: #fffdf8;
  transform: translate(-50%, -50%);
  backdrop-filter: blur(6px);
  transition: transform var(--sf-dur-2) var(--sf-ease-out), background var(--sf-dur-2) var(--sf-ease-out);
}

.work-play svg {
  width: 20px;
  height: 20px;
  margin-left: 2px;
}

.work-card:hover .work-play {
  background: rgba(33, 29, 24, 0.72);
  transform: translate(-50%, -50%) scale(1.06);
}

.work-count,
.work-missing,
.work-audio-badge,
.work-3d-badge {
  position: absolute;
  padding: 3px 7px;
  border-radius: 999px;
  font-size: 9.5px;
  font-weight: 680;
  letter-spacing: 0.02em;
  backdrop-filter: blur(6px);
}

.work-count {
  right: 9px;
  bottom: 9px;
  border: 1px solid rgba(255, 255, 255, 0.34);
  background: rgba(33, 29, 24, 0.62);
  color: #fbf7ef;
}

.work-missing {
  top: 9px;
  right: 9px;
  border: 1px solid #eed7b5;
  background: rgba(255, 249, 239, 0.92);
  color: #8a5c1c;
}

.work-audio-badge {
  right: 9px;
  bottom: 9px;
  border: 1px solid rgba(63, 107, 90, 0.24);
  background: rgba(237, 245, 238, 0.9);
  color: #3f6b5a;
  font-family: var(--sf-font-mono);
  font-size: 8.5px;
}

.work-3d-badge {
  right: 9px;
  bottom: 9px;
  border: 1px solid rgba(74, 86, 112, 0.24);
  background: rgba(240, 243, 250, 0.9);
  color: #4a5670;
  font-family: var(--sf-font-mono);
  font-size: 8.5px;
}

.work-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 9px;
  padding: 11px 12px 10px;
}

.work-prompt {
  display: -webkit-box;
  overflow: hidden;
  min-height: 2.9em;
  margin: 0;
  color: var(--sf-ink);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.45;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.work-chips {
  display: flex;
  flex: 1 1 auto;
  align-content: flex-start;
  flex-wrap: wrap;
  gap: 4px;
  min-height: 20px;
}

.work-chip {
  max-width: 100%;
  padding: 2px 7px;
  overflow: hidden;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  background: var(--sf-surface-2);
  color: var(--sf-ink-3);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.work-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--sf-line-soft);
  color: var(--sf-ink-3);
  font-size: 11px;
}

.work-actions {
  display: flex;
  align-items: center;
  gap: 5px;
}

.work-icon-btn {
  display: inline-grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border: 1px solid var(--sf-line);
  border-radius: 8px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  cursor: pointer;
  transition: background var(--transition-base), border-color var(--transition-base), color var(--transition-base);
}

.work-icon-btn svg {
  width: 14px;
  height: 14px;
}

.work-icon-btn:hover {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-3);
  color: var(--sf-ink);
}

.work-view-hint {
  color: var(--sf-terra);
  font-size: 11px;
  font-weight: 640;
}

.works-more {
  display: inline-flex;
  align-self: center;
  align-items: baseline;
  gap: 8px;
  margin: 4px auto 0;
  padding: 8px 16px;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font: inherit;
  font-size: 12px;
  font-weight: 620;
  cursor: pointer;
  transition: background var(--transition-base), border-color var(--transition-base);
}

.works-more:hover {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
  color: var(--sf-ink);
}

.works-more span {
  color: var(--sf-ink-3);
  font-size: 11px;
  font-weight: 500;
}

/* ---------- 详情弹层 ---------- */

.work-modal-mask {
  position: fixed;
  inset: 0;
  z-index: 130;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(33, 29, 24, 0.34);
  backdrop-filter: blur(10px);
}

.work-modal {
  display: flex;
  flex-direction: column;
  width: min(100%, 980px);
  max-height: min(88vh, 780px);
  overflow: hidden;
  border: 1px solid var(--sf-line);
  border-radius: 24px;
  background: var(--sf-surface);
  box-shadow: var(--sf-shadow-lg);
}

.work-modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 20px 14px;
  border-bottom: 1px solid var(--sf-line-soft);
}

.work-modal-headings {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}

.work-modal-kicker {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.work-modal-headings h2 {
  display: -webkit-box;
  overflow: hidden;
  margin: 0;
  color: var(--sf-ink);
  font-size: 18px;
  font-weight: 680;
  letter-spacing: -0.02em;
  line-height: 1.35;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.work-modal-close {
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
  border: 1px solid var(--sf-line);
  border-radius: 50%;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-size: 11px;
  cursor: pointer;
}

.work-modal-close:hover {
  background: var(--sf-surface-2);
  color: var(--sf-ink);
}

.work-modal-body {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(280px, 0.85fr);
  min-height: 0;
  overflow: hidden;
}

.work-preview-main {
  display: grid;
  place-items: center;
  min-height: 320px;
  padding: 18px;
  overflow: auto;
  background:
    radial-gradient(circle at 30% 20%, rgba(255, 255, 255, 0.5), transparent 50%),
    var(--sf-paper-2);
}

.work-preview-main img,
.work-preview-main video {
  display: block;
  max-width: 100%;
  max-height: 62vh;
  border-radius: 12px;
  background: var(--sf-paper-3);
  box-shadow: var(--sf-shadow-sm);
  object-fit: contain;
}

.work-preview-main video {
  background: #1c1916;
}

.work-audio-stage,
.work-file-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 28px 18px;
  border: 1px dashed var(--sf-line-strong);
  border-radius: 16px;
  background: rgba(255, 253, 248, 0.6);
  color: var(--sf-ink-2);
  text-align: center;
}

.work-audio-stage audio {
  width: min(100%, 360px);
}

.work-file-stage strong {
  color: var(--sf-ink);
  font-size: 14px;
}

.work-file-stage span {
  color: var(--sf-ink-3);
  font-size: 11.5px;
  overflow-wrap: anywhere;
}

.work-modal-side {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
  padding: 16px 18px 18px;
  overflow-y: auto;
  border-left: 1px solid var(--sf-line-soft);
  background: var(--sf-surface);
}

.work-file-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.work-file-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.work-file-tab small {
  color: var(--sf-ink-3);
  font-family: var(--sf-font-mono);
  font-size: 9px;
}

.work-file-tab.active {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.work-file-tab.active small {
  color: rgba(255, 253, 248, 0.72);
}

.work-modal-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.work-modal-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.work-modal-label {
  color: var(--sf-ink-3);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.work-modal-prompt {
  margin: 0;
  padding: 10px 11px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 12px;
  background: var(--sf-surface-2);
  color: var(--sf-ink);
  font-size: 12.5px;
  line-height: 1.7;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.work-modal-dl {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 0;
}

.work-modal-dl > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
}

.work-modal-dl dt {
  flex: 0 0 auto;
  color: var(--sf-ink-3);
}

.work-modal-dl dd {
  margin: 0;
  color: var(--sf-ink);
  text-align: right;
  overflow-wrap: anywhere;
}

.work-modal-dl dd.is-warn {
  color: var(--sf-amber);
}

.work-modal-dir {
  font-family: var(--sf-font-mono);
  font-size: 10.5px;
}

.work-modal-files {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.work-modal-file {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 10px;
  background: var(--sf-surface-2);
  color: var(--sf-ink-2);
  font: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}

.work-modal-file.active {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface);
  box-shadow: var(--sf-shadow-xs);
  color: var(--sf-ink);
}

.work-modal-file-kind {
  flex: 0 0 auto;
  font-weight: 650;
}

.work-modal-file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-family: var(--sf-font-mono);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.work-modal-file-size {
  flex: 0 0 auto;
  color: var(--sf-ink-3);
  font-size: 10px;
}

/* ---------- 响应式 ---------- */

@media (max-width: 1020px) {
  .works-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .works-side {
    position: static;
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
    align-items: start;
    max-height: none;
    padding-right: 0;
    overflow: visible;
  }

  .works-nav {
    grid-row: span 2;
  }

  .works-cats {
    flex-direction: row;
    flex-wrap: wrap;
  }

  .works-cat {
    flex: 1 1 150px;
    width: auto;
  }

  .work-modal-body {
    grid-template-columns: minmax(0, 1fr);
    overflow-y: auto;
  }

  .work-modal-side {
    overflow: visible;
    border-left: 0;
    border-top: 1px solid var(--sf-line-soft);
  }
}

@media (max-width: 760px) {
  .works-main {
    padding: 8px 16px 44px;
  }

  .works-side {
    grid-template-columns: minmax(0, 1fr);
  }

  .works-nav {
    grid-row: auto;
  }

  .works-toolbar {
    flex-wrap: wrap;
  }

  .works-result-meta {
    width: 100%;
  }

  .works-grid,
  .works-skeleton {
    grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  }
}

@media (max-width: 520px) {
  .works-grid,
  .works-skeleton {
    grid-template-columns: minmax(0, 1fr);
  }

  .work-modal-mask {
    padding: 10px;
  }

  .work-modal {
    max-height: 94vh;
    border-radius: 18px;
  }
}
</style>

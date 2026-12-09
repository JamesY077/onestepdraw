import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  checkForUpdates,
  dismissUpdate,
  getUpdateState,
  saveUpdateSettings,
  skipUpdateVersion,
  unskipUpdateVersion,
  type UpdateState,
} from '@/api/updates'

/**
 * 更新提示。
 *
 * 服务端负责抓清单、验签和版本比较；这里只保存当前状态。
 * 启动时检查一次，之后每 30 分钟问一次服务端（服务端自己按 6 小时节流），
 * 这样长时间开着的 App 也能及时看到新版本。
 */
const POLL_INTERVAL_MS = 30 * 60 * 1000

export const useUpdateStore = defineStore('updates', () => {
  const state = ref<UpdateState | null>(null)
  const checking = ref(false)
  /** 本次启动里点过「稍后」的版本，不再弹浮层。 */
  const dismissedThisSession = ref('')
  const error = ref('')
  const promptOpen = ref(false)
  let timer: number | null = null

  const current = computed(() => state.value?.current || '')
  const latest = computed(() => state.value?.latest || null)
  const available = computed(() => !!state.value?.available)
  const feedConfigured = computed(() => !!state.value?.feedConfigured)
  /** 是否显示右下角的更新浮层。 */
  const blocked = computed(() => !!state.value?.blocked)
  const systemVersion = computed(() => state.value?.systemVersion || '')
  const canNotify = computed(
    () => !!state.value?.notify &&
      !promptOpen.value &&
      dismissedThisSession.value !== latest.value?.version,
  )
  /** 「去下载」的地址：优先下载页，其次当前架构的安装包。 */
  const downloadUrl = computed(() => latest.value?.pageUrl || latest.value?.downloadUrl || '')

  function apply(next: UpdateState) {
    state.value = next
    if (next.ok === false) error.value = next.error || '检查更新失败'
    else error.value = ''
  }

  async function load() {
    try {
      apply(await getUpdateState())
    } catch {
      // 纯静态托管（没有本地服务）时静默降级，不打扰用户。
      state.value = null
    }
  }

  async function check(manual = false) {
    if (checking.value) return
    checking.value = true
    try {
      const next = await checkForUpdates(manual)
      apply(next)
      if (manual && next.code === 'no-feed') {
        error.value = next.error || '还没有配置更新地址'
      }
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : '检查更新失败'
    } finally {
      checking.value = false
    }
  }

  /** App 启动时调用：加载状态，必要时自动检查，并开启轮询。 */
  async function start() {
    await load()
    if (state.value?.shouldCheck) void check(false)
    if (timer === null && typeof window !== 'undefined') {
      timer = window.setInterval(() => void check(false), POLL_INTERVAL_MS)
    }
  }

  function stop() {
    if (timer !== null) {
      window.clearInterval(timer)
      timer = null
    }
  }

  async function saveSettings(input: {
    feedUrl?: string
    channel?: 'stable' | 'beta'
    autoCheck?: boolean
  }) {
    apply(await saveUpdateSettings(input))
  }

  async function dismiss() {
    const version = latest.value?.version
    if (!version) return
    dismissedThisSession.value = version
    promptOpen.value = false
    try {
      apply(await dismissUpdate(version))
    } catch {
      // 本地状态已经隐藏，写盘失败不影响本次使用。
    }
  }

  async function skip() {
    const version = latest.value?.version
    if (!version) return
    dismissedThisSession.value = version
    promptOpen.value = false
    apply(await skipUpdateVersion(version))
  }

  async function unskip(version: string) {
    apply(await unskipUpdateVersion(version))
  }

  function openDownload() {
    const url = downloadUrl.value
    if (!url) return false
    window.open(url, '_blank', 'noopener,noreferrer')
    return true
  }

  return {
    state,
    checking,
    error,
    promptOpen,
    current,
    latest,
    available,
    blocked,
    systemVersion,
    feedConfigured,
    canNotify,
    downloadUrl,
    load,
    check,
    start,
    stop,
    saveSettings,
    dismiss,
    skip,
    unskip,
    openDownload,
  }
})

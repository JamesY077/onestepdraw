import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  ackUpdateAnnouncement,
  checkForUpdates,
  dismissUpdate,
  downloadUpdate,
  getUpdateState,
  saveUpdateSettings,
  skipUpdateVersion,
  unskipUpdateVersion,
  type UpdateState,
} from '@/api/updates'

/**
 * 更新提示与公告。
 *
 * 服务端负责抓清单、验签、自动下载与大小/SHA-256 校验；这里保存展示状态：
 * - 有新版本但还在下载：右下角提示进度；
 * - 下载完成：弹出「有新版本更新，是否安装」，同时展示新版本更新内容；
 * - 安装新版后首次启动：根据清单 notes 弹出一次更新公告，确认后写盘不再重复。
 */
const POLL_INTERVAL_MS = 30 * 60 * 1000
const DOWNLOAD_POLL_MS = 800
const DOWNLOAD_POLL_LIMIT_MS = 30 * 60 * 1000

export const useUpdateStore = defineStore('updates', () => {
  const state = ref<UpdateState | null>(null)
  const checking = ref(false)
  /** 本次启动里点过「稍后」的版本，不再弹浮层。 */
  const dismissedThisSession = ref('')
  const error = ref('')
  const promptOpen = ref(false)
  /** 下载完成后自动弹出的安装确认框。 */
  const installPromptOpen = ref(false)
  /** 新版本首次启动自动弹出的更新公告。 */
  const announcementOpen = ref(false)
  const installing = ref(false)
  const installError = ref('')
  const deferredInstallVersion = ref('')
  const promptedInstallVersions = new Set<string>()
  const acknowledgedAnnouncement = ref('')
  let timer: number | null = null
  let downloadTimer: number | null = null
  let downloadPollStartedAt = 0
  let ensuringDownload = false

  const current = computed(() => state.value?.current || '')
  const latest = computed(() => state.value?.latest || null)
  const available = computed(() => !!state.value?.available)
  const feedConfigured = computed(() => !!state.value?.feedConfigured)
  const blocked = computed(() => !!state.value?.blocked)
  const systemVersion = computed(() => state.value?.systemVersion || '')
  const download = computed(() => state.value?.download || null)
  const announcement = computed(() => state.value?.announcement || null)
  const canNotify = computed(
    () => !!state.value?.notify &&
      !promptOpen.value &&
      !installPromptOpen.value &&
      !announcementOpen.value &&
      !installing.value &&
      dismissedThisSession.value !== latest.value?.version,
  )
  /** 浏览器版 / 无 IPC 时的兜底下载页。 */
  const downloadUrl = computed(() => latest.value?.pageUrl || latest.value?.downloadUrl || '')

  function clearDownloadPoll() {
    if (downloadTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(downloadTimer)
    }
    downloadTimer = null
    downloadPollStartedAt = 0
  }

  function scheduleDownloadPoll() {
    if (typeof window === 'undefined') return
    if (state.value?.download?.status !== 'downloading') {
      clearDownloadPoll()
      return
    }
    if (downloadPollStartedAt === 0) downloadPollStartedAt = Date.now()
    if (downloadTimer !== null) return
    downloadTimer = window.setInterval(() => {
      if (downloadPollStartedAt && Date.now() - downloadPollStartedAt > DOWNLOAD_POLL_LIMIT_MS) {
        clearDownloadPoll()
        return
      }
      void refresh()
    }, DOWNLOAD_POLL_MS)
  }

  function apply(next: UpdateState) {
    const previous = state.value
    state.value = next
    if (next.ok === false) {
      error.value = next.error || '检查更新失败'
    } else {
      error.value = ''
    }

    // 安装新版后的首次启动公告：同一版本确认后写盘，后续不再自动弹出。
    if (
      next.announcement &&
      next.announcement.version === next.current &&
      acknowledgedAnnouncement.value !== next.announcement.version
    ) {
      announcementOpen.value = true
    }

    // 安装包下载完成后自动弹出一次「是否安装」；「稍后」在本次运行内不再自动弹出。
    const readyVersion = next.download?.status === 'ready' && next.latest?.version === next.download.version
      ? next.download.version
      : ''
    if (
      readyVersion &&
      !installing.value &&
      deferredInstallVersion.value !== readyVersion &&
      dismissedThisSession.value !== readyVersion
    ) {
      const wasReady = previous?.download?.status === 'ready' &&
        previous.latest?.version === readyVersion
      const freshCompletion = previous !== null && !wasReady
      if (!promptedInstallVersions.has(readyVersion) && (freshCompletion || next.notify)) {
        promptedInstallVersions.add(readyVersion)
        installPromptOpen.value = true
      }
    }

    scheduleDownloadPoll()
  }

  /** 后台下载没有启动（例如中途退出应用）时补触发一次；不覆盖已失败/已完成状态。 */
  async function ensureDownload() {
    const entry = state.value
    if (!entry?.available || entry.blocked || entry.download) return
    if (ensuringDownload) return
    ensuringDownload = true
    try {
      apply(await downloadUpdate(false))
    } catch {
      // 启动时静默失败，用户可在设置页或更新弹窗里手动重试。
    } finally {
      ensuringDownload = false
    }
  }

  async function refresh() {
    try {
      const next = await getUpdateState()
      apply(next)
      if (next.download?.status !== 'downloading') void ensureDownload()
    } catch {
      // 暂时连不上本地服务时保持现有状态，下一轮再试。
    }
  }

  async function load() {
    try {
      const next = await getUpdateState()
      apply(next)
      if (next.download?.status !== 'downloading') void ensureDownload()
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
      if (next.available && !next.blocked && !next.download) void ensureDownload()
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : '检查更新失败'
    } finally {
      checking.value = false
    }
  }

  /** App 启动时调用：加载状态，必要时自动检查，并开启轮询。 */
  async function start() {
    await load()
    if (state.value?.shouldCheck) await check(false)
    else await ensureDownload()
    if (timer === null && typeof window !== 'undefined') {
      timer = window.setInterval(() => void check(false), POLL_INTERVAL_MS)
    }
  }

  function stop() {
    if (timer !== null) {
      window.clearInterval(timer)
      timer = null
    }
    clearDownloadPoll()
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
    if (download.value?.status === 'ready') deferredInstallVersion.value = version
    promptOpen.value = false
    installPromptOpen.value = false
    try {
      apply(await dismissUpdate(version))
    } catch {
      // 本地状态已经隐藏，写盘失败不影响本次使用。
    }
  }

  /**
   * 安装确认框里点「稍后」：本次运行内不再自动弹出安装确认，右下角也不再打扰；
   * 不写盘成永久「稍后」，这样下次启动仍会再次提示安装（设置页也随时可以安装）。
   */
  async function laterInstall() {
    const version = latest.value?.version
    if (version) {
      deferredInstallVersion.value = version
      dismissedThisSession.value = version
    }
    installPromptOpen.value = false
    promptOpen.value = false
  }

  async function skip() {
    const version = latest.value?.version
    if (!version) return
    dismissedThisSession.value = version
    if (version) deferredInstallVersion.value = version
    promptOpen.value = false
    installPromptOpen.value = false
    clearDownloadPoll()
    apply(await skipUpdateVersion(version))
  }

  async function unskip(version: string) {
    apply(await unskipUpdateVersion(version))
    await ensureDownload()
  }

  async function downloadNow(force = false) {
    try {
      const next = await downloadUpdate(force)
      apply(next)
      if (next.ok === false && next.error) error.value = next.error
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : '下载更新失败'
    }
  }

  /** 确认安装：桌面端通过 IPC 交给主进程安装并重开新版；浏览器版退回官网下载。 */
  async function install() {
    if (installing.value) return
    installError.value = ''
    const bridge = typeof window !== 'undefined' ? window.stepframeDesktop : undefined
    if (!bridge?.installUpdate) {
      error.value = '当前不在桌面应用中，无法自动安装；请在桌面版里使用或前往官网下载。'
      openDownload()
      return
    }
    installing.value = true
    try {
      const result = await bridge.installUpdate()
      if (!result?.ok) throw new Error(result?.error || '安装更新失败')
      installPromptOpen.value = false
      promptOpen.value = false
    } catch (reason) {
      installing.value = false
      installError.value = reason instanceof Error ? reason.message : '安装更新失败'
    }
  }

  async function acknowledgeAnnouncement() {
    const version = announcement.value?.version || current.value
    if (!version) {
      announcementOpen.value = false
      return
    }
    acknowledgedAnnouncement.value = version
    announcementOpen.value = false
    try {
      apply(await ackUpdateAnnouncement(version))
    } catch {
      // 写盘失败时本次启动仍然视为已读，避免弹窗关不掉。
    }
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
    installPromptOpen,
    announcementOpen,
    installing,
    installError,
    current,
    latest,
    available,
    blocked,
    systemVersion,
    feedConfigured,
    download,
    announcement,
    canNotify,
    downloadUrl,
    load,
    refresh,
    check,
    start,
    stop,
    saveSettings,
    dismiss,
    laterInstall,
    skip,
    unskip,
    downloadNow,
    install,
    acknowledgeAnnouncement,
    openDownload,
  }
})

/**
 * 版本更新（/local/updates）客户端。
 *
 * 检查、下载、校验与公告状态都在本地服务里完成；桌面端确认安装时再通过
 * preload 暴露的 IPC 交给主进程执行安装并重启。浏览器版没有 IPC 时退回官网下载。
 */

export interface UpdateLatest {
  version: string
  channel: string
  publishedAt: string
  minSystemVersion: string
  notes: string[]
  pageUrl: string
  downloadUrl: string
  downloadSize: number
  downloadSha256: string
}

export interface UpdateDownload {
  version: string
  status: 'downloading' | 'ready' | 'error'
  /** 0-100；下载中最多 99，完成后 100。 */
  progress: number
  downloadedBytes: number
  totalBytes: number
  error: string
  completedAt: number
}

export interface UpdateAnnouncement {
  version: string
  publishedAt: string
  notes: string[]
}

export interface UpdateState {
  ok: boolean
  /** 当前运行的版本。 */
  current: string
  arch: string
  platform: string
  packaged: boolean
  systemVersion: string
  feedConfigured: boolean
  feedUrl: string
  feedError: string
  channel: 'stable' | 'beta' | string
  autoCheck: boolean
  /** 有比当前更新的版本（且没有被跳过）。 */
  available: boolean
  /** 还需要主动提示用户（没点过「稍后」、系统也满足要求）。 */
  notify: boolean
  blocked: boolean
  /** 更新目录里是否真的拉到过清单；开发阶段通常为 false。 */
  published: boolean
  skipped: string[]
  checkedAt: number
  error: string
  shouldCheck: boolean
  latest: UpdateLatest | null
  download: UpdateDownload | null
  /** 当前版本首次启动时待展示的更新公告。 */
  announcement: UpdateAnnouncement | null
  code?: string
}

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(payload?.error || `更新服务请求失败（${response.status}）`)
  return payload as T
}

export function getUpdateState(): Promise<UpdateState> {
  return request<UpdateState>('/local/updates/state')
}

/** force=true 用于手动点「检查更新」，跳过服务端的间隔限制。 */
export function checkForUpdates(force = false): Promise<UpdateState> {
  return request<UpdateState>('/local/updates/check', { force })
}

export function saveUpdateSettings(input: {
  feedUrl?: string
  channel?: 'stable' | 'beta'
  autoCheck?: boolean
}): Promise<UpdateState> {
  return request<UpdateState>('/local/updates/settings', input)
}

export function skipUpdateVersion(version: string): Promise<UpdateState> {
  return request<UpdateState>('/local/updates/skip', { version })
}

export function unskipUpdateVersion(version: string): Promise<UpdateState> {
  return request<UpdateState>('/local/updates/unskip', { version })
}

export function dismissUpdate(version: string): Promise<UpdateState> {
  return request<UpdateState>('/local/updates/dismiss', { version })
}

/** force=true 用于下载失败后重试；普通下载只是确保后台下载已经启动。 */
export function downloadUpdate(force = false): Promise<UpdateState> {
  return request<UpdateState>('/local/updates/download', { force })
}

export function ackUpdateAnnouncement(version: string): Promise<UpdateState> {
  return request<UpdateState>('/local/updates/announcement', { version })
}

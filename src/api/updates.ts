/**
 * 版本更新（/local/updates）客户端。
 *
 * 只有「检查 + 提示 + 打开下载页」三步：真正下载和安装交给系统浏览器，
 * 所以这里不需要处理进度、签名安装包之类的逻辑。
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

export interface UpdateState {
  ok: boolean
  /** 当前运行的版本。 */
  current: string
  arch: string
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

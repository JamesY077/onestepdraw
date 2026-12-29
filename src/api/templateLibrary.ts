/**
 * 模板库定期更新机制（/local/templates）：读取当前内置清单与检查状态。
 */
import type { MotionTemplate } from '@/features/template/motionTemplateTypes'

export interface TemplateLibraryCounts {
  builtin: number
  motion: number
  sfx: number
  categories: number
  sfxCategories: number
  sfxActionPresets: number
}

export interface TemplateLibrarySource {
  id: string
  name: string
  url: string
  license: string
  revision?: string
  updatedAt?: string
}

export interface TemplateLibraryChangelog {
  version: string
  at: string
  appVersion?: string
  summary: string
  counts?: Partial<TemplateLibraryCounts>
}

export interface TemplateLibraryManifest {
  schema: number
  libraryVersion: string
  updatedAt: string
  appVersion: string
  contentHash: string
  counts: TemplateLibraryCounts
  sources: TemplateLibrarySource[]
  changelog: TemplateLibraryChangelog[]
  scan?: {
    scannedAt: string
    note?: string
  }
}

export interface TemplateLibraryCheckResult {
  status: 'up_to_date' | 'updated' | 'error'
  summary: string
  checkedAt: number
  trigger: string
  previousVersion?: string
  remote?: {
    configured: boolean
    feedUrl?: string
    available?: boolean
    version?: string
    notes?: string[]
    error?: string
  }
  official?: {
    configured: boolean
    sourceUrl?: string
    checked?: boolean
    changed?: boolean
    count?: number
    editableCount?: number
    hash?: string
    error?: string
  }
  catalog?: {
    hash?: string
    count?: number
    editableCount?: number
  }
}

export interface TemplateLibraryState {
  installedVersion: string
  lastCheckedAt: number
  lastUpdatedAt: number
  catalogHash?: string
  catalogUpdatedAt?: number
  catalogCount?: number
  catalogEditableCount?: number
  lastResult: TemplateLibraryCheckResult | null
  history: Array<{
    version: string
    previousVersion?: string
    checkedAt: number
    trigger: string
    summary: string
    catalogHash?: string
  }>
}

export interface TemplateLibraryCatalogSummary {
  source?: string
  sourceUrl?: string
  officialHash?: string
  updatedAt?: string
  count: number
  editableCount: number
}

export interface TemplateLibraryStatus {
  ok: boolean
  manifest: TemplateLibraryManifest | null
  manifestError?: string
  state: TemplateLibraryState
  intervalMs: number
  updateAvailable: boolean
  catalog?: TemplateLibraryCatalogSummary
}

export interface TemplateLibraryCatalogResponse extends TemplateLibraryCatalogSummary {
  ok: boolean
  templates: MotionTemplate[]
}

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload?.ok === false) {
    throw new Error(payload?.error?.message || payload?.error || `模板库服务请求失败（${response.status}）`)
  }
  return payload as T
}

export function getTemplateLibraryStatus(): Promise<TemplateLibraryStatus> {
  return request<TemplateLibraryStatus>('/local/templates/status')
}

/** 手动检查更新：force=true 跳过服务端 24 小时间隔限制。 */
export function checkTemplateLibrary(force = true): Promise<TemplateLibraryStatus> {
  return request<TemplateLibraryStatus>('/local/templates/check', { force })
}

/** 读取运行时模板目录：优先用户数据目录里在线同步的最新版本，其次安装包基线。 */
export function getTemplateLibraryCatalog(): Promise<TemplateLibraryCatalogResponse> {
  return request<TemplateLibraryCatalogResponse>('/local/templates/catalog')
}

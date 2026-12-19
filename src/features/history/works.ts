import { ref, shallowRef } from 'vue'

export const sourceLabels = { image: '图片', video: '视频', voice: '配音', model3d: '3D', agent: '对话创作' } as const
export type WorkSource = keyof typeof sourceLabels
export type MediaKind = 'image' | 'video' | 'audio' | 'file'
export interface WorkAsset {
  kind: MediaKind
  url?: string
  blob?: Blob
  ext?: string
}
export interface Work {
  key: string
  source: WorkSource
  createdAt: number
  prompt?: string
  model?: string
  title?: string
  variant?: string
  projectId?: string
  project?: string
  aspectRatio?: string
  resolution?: string
  duration?: number
  assets: WorkAsset[]
}
export interface StoredFile {
  name: string
  url: string
  kind: MediaKind
  size: number
}
export interface StoredWork extends Omit<Work, 'assets' | 'key'> {
  id: string
  /** 相对历史根目录的作品目录，例如 image/2026/12/19/2026-12-19-xxx */
  dir: string
  key?: string
  missing?: number
  files: StoredFile[]
}
export interface HistoryFolderRequest {
  id?: string
  source?: WorkSource
  /** YYYY、YYYY-MM 或 YYYY-MM-DD；必须同时提供 source。 */
  date?: string
}
export interface HistoryBridge {
  saveHistory(record: Omit<Work, 'assets'> & { assets: { kind: MediaKind; ext?: string; url?: string; bytes?: Uint8Array; mime?: string }[] }): Promise<StoredWork>
  listHistory(): Promise<StoredWork[]>
  openHistoryFolder(target?: string | HistoryFolderRequest): Promise<void>
  historyRoot?: () => Promise<string>
  chooseDirectory?: (options?: Record<string, unknown>) => Promise<string | null>
}

export function desktopHistory() {
  return typeof window !== 'undefined' && window.stepframeDesktop?.saveHistory ? window.stepframeDesktop as HistoryBridge : undefined
}

export const historyRevision = ref(0)
export const savingWorks = ref(0)
export const failedWorks = shallowRef<Work[]>([])

export async function listHistory(source?: WorkSource): Promise<StoredWork[]> {
  const desktop = desktopHistory()
  if (!desktop) return []
  const list = await desktop.listHistory()
  return source ? list.filter((item) => item.source === source) : list
}

export async function openHistoryFolder(target?: string | HistoryFolderRequest) {
  const desktop = desktopHistory()
  if (!desktop) return
  await desktop.openHistoryFolder(target)
}

export async function getHistoryRoot(): Promise<string> {
  const desktop = desktopHistory()
  if (!desktop?.historyRoot) return ''
  try { return await desktop.historyRoot() } catch { return '' }
}

export async function archiveWork(work: Work) {
  const desktop = desktopHistory()
  if (!desktop || !work.assets.length) return
  savingWorks.value++
  try {
    const assets = []
    for (const asset of work.assets) {
      let blob = asset.blob
      if (!blob && asset.url && /^(data:|blob:)/i.test(asset.url)) {
        try {
          const response = await fetch(asset.url)
          if (response.ok) blob = await response.blob()
        } catch { /* 主进程会记录这一项未保存，并继续处理本批其他素材。 */ }
      }
      if (blob) assets.push({ kind: asset.kind, ext: asset.ext, mime: blob.type, bytes: new Uint8Array(await blob.arrayBuffer()) })
      else assets.push({ kind: asset.kind, ext: asset.ext, url: asset.url })
    }
    const record = await desktop.saveHistory({ ...work, assets })
    historyRevision.value++
    if (record.missing) throw new Error('部分素材未保存')
    failedWorks.value = failedWorks.value.filter((item) => item.key !== work.key || item.source !== work.source)
    return record
  } catch {
    if (!failedWorks.value.some((item) => item.key === work.key && item.source === work.source)) {
      failedWorks.value = [...failedWorks.value, work]
    }
  } finally {
    savingWorks.value--
  }
}

export async function retryHistory() {
  for (const item of [...failedWorks.value]) await archiveWork(item)
}

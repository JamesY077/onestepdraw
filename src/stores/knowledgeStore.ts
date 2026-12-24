import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { AgentKnowledgeRef } from '@/types/agent'

/**
 * 知识库状态：本机「我的知识库」+ ima 账号知识库。
 *
 * 选择是「长期引用」：选中后一直挂在下一次发送的上下文里，直到用户手动移除。
 * 这样写多轮文案、反复改旁白时不用每次都重新挑一遍。
 */

const REFS_STORAGE_KEY = 'onestep_knowledge_refs_v1'

export interface LocalKnowledgeBase {
  id: string
  name: string
  description: string
  createdAt: string
  updatedAt: string
  docCount: number
  chars: number
}

export interface KnowledgeDocument {
  id: string
  title: string
  ext: string
  kind: string
  size: number
  chars: number
  chunkCount: number
  folderId: string
  importedAt: string
}

export interface KnowledgeFolder {
  id: string
  name: string
  parentId: string
  createdAt: string
  docCount: number
}

export interface ImaKnowledgeBase {
  id: string
  name: string
  contentCount: number
}

export interface KnowledgeStatus {
  configured: boolean
  reachable?: boolean
  source?: string
  baseUrl?: string
  fix?: string
  bases?: number
  latencyMs?: number
  error?: { code?: string; message?: string; fix?: string }
  local?: { bases: number; documents: number; chars: number }
}

function readRefs(): AgentKnowledgeRef[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(REFS_STORAGE_KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item) => item && (item.source === 'local' || item.source === 'ima') && item.baseId)
      .map((item) => ({
        source: item.source,
        baseId: String(item.baseId),
        baseName: String(item.baseName || item.baseId),
        ...(item.description ? { description: String(item.description) } : {}),
      }))
      .slice(0, 6)
  } catch {
    return []
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body instanceof Blob || init?.body instanceof ArrayBuffer ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers || {}),
    },
  })
  const text = await response.text()
  let data: any = {}
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { ok: false, error: { message: `服务返回了非 JSON 响应（HTTP ${response.status}）。` } }
  }
  if (!response.ok || data?.ok === false) {
    const detail = data?.error || {}
    const message = [detail.message, detail.fix].filter(Boolean).join(' ') || `请求失败（HTTP ${response.status}）。`
    const error = new Error(message) as Error & { code?: string; status?: number }
    error.code = detail.code || ''
    error.status = response.status
    throw error
  }
  return data as T
}

export const useKnowledgeStore = defineStore('knowledge', () => {
  const refs = ref<AgentKnowledgeRef[]>(readRefs())
  const status = ref<KnowledgeStatus | null>(null)
  const localBases = ref<LocalKnowledgeBase[]>([])
  const imaBases = ref<ImaKnowledgeBase[]>([])
  const loading = ref(false)
  const error = ref('')
  const connectedAt = ref(0)

  const enabled = computed(() => refs.value.length > 0)
  const localRefs = computed(() => refs.value.filter((ref) => ref.source === 'local'))
  const imaRefs = computed(() => refs.value.filter((ref) => ref.source === 'ima'))
  const imaConfigured = computed(() => Boolean(status.value?.configured))

  function persist() {
    try {
      localStorage.setItem(REFS_STORAGE_KEY, JSON.stringify(refs.value))
    } catch {
      // 存不下只影响下次打开时的记忆，不影响本次引用。
    }
  }

  function isSelected(source: 'local' | 'ima', baseId: string) {
    return refs.value.some((ref) => ref.source === source && ref.baseId === baseId)
  }

  function addRef(ref: AgentKnowledgeRef) {
    if (isSelected(ref.source, ref.baseId)) return
    if (refs.value.length >= 6) {
      throw new Error('最多同时引用 6 个知识库，先移除一个再添加。')
    }
    refs.value = [...refs.value, { ...ref, baseName: ref.baseName || ref.baseId }]
    persist()
  }

  function removeRef(source: 'local' | 'ima', baseId: string) {
    refs.value = refs.value.filter((ref) => !(ref.source === source && ref.baseId === baseId))
    persist()
  }

  function clearRefs() {
    refs.value = []
    persist()
  }

  /**
   * 刷新知识库列表。
   * 默认只读取本机「我的知识库」与本地凭证状态（probe=0），不访问 ima；
   * 只有用户主动打开 ima 页签时才 probe 并拉取 ima 知识库列表。
   */
  async function refresh(options: { ima?: boolean } = {}) {
    const probeIma = Boolean(options.ima)
    loading.value = true
    error.value = ''
    try {
      const [statusData, localData] = await Promise.all([
        request<KnowledgeStatus & { ok: boolean }>(
          `/local/knowledge/status?probe=${probeIma ? '1' : '0'}`,
        ),
        request<{ ok: boolean; items: LocalKnowledgeBase[] }>('/local/knowledge/local/bases'),
      ])
      status.value = statusData
      localBases.value = localData.items || []
      // 选中的库被删掉时，顺手清掉失效引用。
      refs.value = refs.value.filter(
        (ref) =>
          ref.source === 'ima' ||
          localBases.value.some((base) => base.id === ref.baseId),
      )
      persist()
      if (probeIma && statusData.configured) {
        try {
          const bases = await request<{ ok: boolean; items: ImaKnowledgeBase[] }>(
            '/local/knowledge/bases?limit=20',
          )
          imaBases.value = bases.items || []
        } catch (imaError) {
          imaBases.value = []
          error.value = String((imaError as Error)?.message || imaError)
        }
      } else if (!probeIma) {
        // 未主动打开 ima 页签时保留已有列表，不发任何 ima 请求。
      } else {
        imaBases.value = []
      }
    } catch (refreshError) {
      error.value = String((refreshError as Error)?.message || refreshError)
    } finally {
      loading.value = false
    }
  }

  async function createLocalBase(name: string, description = '') {
    const data = await request<{ ok: boolean; base: LocalKnowledgeBase }>('/local/knowledge/local/bases', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    })
    localBases.value = [data.base, ...localBases.value]
    return data.base
  }

  async function updateLocalBase(baseId: string, patch: { name?: string; description?: string }) {
    const data = await request<{ ok: boolean; base: LocalKnowledgeBase }>('/local/knowledge/local/bases/update', {
      method: 'POST',
      body: JSON.stringify({ baseId, ...patch }),
    })
    localBases.value = localBases.value.map((base) => (base.id === baseId ? { ...base, ...data.base } : base))
    refs.value = refs.value.map((ref) =>
      ref.source === 'local' && ref.baseId === baseId ? { ...ref, baseName: data.base.name } : ref,
    )
    persist()
    return data.base
  }

  async function removeLocalBase(baseId: string) {
    await request('/local/knowledge/local/bases/delete', {
      method: 'POST',
      body: JSON.stringify({ baseId }),
    })
    localBases.value = localBases.value.filter((base) => base.id !== baseId)
    removeRef('local', baseId)
  }

  async function listItems(baseId: string) {
    return request<{ ok: boolean; folders: KnowledgeFolder[]; documents: KnowledgeDocument[] }>(
      `/local/knowledge/local/items?baseId=${encodeURIComponent(baseId)}`,
    )
  }

  async function createFolder(baseId: string, name: string, parentId = '') {
    const data = await request<{ ok: boolean; folder: KnowledgeFolder }>('/local/knowledge/local/folders', {
      method: 'POST',
      body: JSON.stringify({ action: 'create', baseId, name, parentId }),
    })
    return data.folder
  }

  async function removeFolder(baseId: string, folderId: string) {
    await request('/local/knowledge/local/folders', {
      method: 'POST',
      body: JSON.stringify({ action: 'delete', baseId, folderId }),
    })
  }

  async function moveDocument(baseId: string, docId: string, folderId = '') {
    await request('/local/knowledge/local/documents', {
      method: 'POST',
      body: JSON.stringify({ action: 'move', baseId, docId, folderId }),
    })
  }

  async function removeDocument(baseId: string, docId: string) {
    await request('/local/knowledge/local/documents', {
      method: 'POST',
      body: JSON.stringify({ action: 'delete', baseId, docId }),
    })
  }

  /** 上传原件到本机临时目录，再让服务端解析入库；两步分开，失败时不会留下半份资料。 */
  async function uploadFile(file: File) {
    const response = await fetch('/local/upload', {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name),
      },
      body: file,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || !data?.path) {
      throw new Error(data?.error?.message || `上传「${file.name}」失败（HTTP ${response.status}）。`)
    }
    return { path: String(data.path), name: String(data.name || file.name) }
  }

  async function importFile(baseId: string, uploaded: { path: string; name: string }, folderId = '') {
    const data = await request<{ ok: boolean; document: KnowledgeDocument; base: LocalKnowledgeBase }>(
      '/local/knowledge/local/import',
      {
        method: 'POST',
        body: JSON.stringify({ baseId, folderId, filePath: uploaded.path, name: uploaded.name }),
      },
    )
    localBases.value = localBases.value.map((base) => (base.id === baseId ? { ...base, ...data.base } : base))
    return data.document
  }

  async function connectIma(clientId: string, apiKey: string) {
    const data = await request<{ ok: boolean; connected: boolean; bases: ImaKnowledgeBase[] }>(
      '/local/knowledge/ima/connect',
      { method: 'POST', body: JSON.stringify({ clientId, apiKey }) },
    )
    connectedAt.value = Date.now()
    status.value = { ...(status.value || {}), configured: true, reachable: true, fix: '' }
    imaBases.value = data.bases || []
    return data
  }

  async function disconnectIma() {
    const data = await request<{ ok: boolean; stillConfigured?: boolean; note?: string }>(
      '/local/knowledge/ima/disconnect',
      { method: 'POST', body: '{}' },
    )
    status.value = { ...(status.value || {}), configured: Boolean(data.stillConfigured) }
    imaBases.value = []
    refs.value = refs.value.filter((ref) => ref.source !== 'ima')
    persist()
    return data
  }

  async function browseIma(baseId: string, folderId = '') {
    return request<{
      ok: boolean
      items: Array<{ mediaId: string; title: string; isFolder: boolean }>
      path: Array<{ id: string; name: string }>
    }>('/local/knowledge/ima/browse', {
      method: 'POST',
      body: JSON.stringify({ baseId, folderId }),
    })
  }

  return {
    refs,
    status,
    localBases,
    imaBases,
    loading,
    error,
    enabled,
    localRefs,
    imaRefs,
    imaConfigured,
    isSelected,
    addRef,
    removeRef,
    clearRefs,
    refresh,
    createLocalBase,
    updateLocalBase,
    removeLocalBase,
    listItems,
    createFolder,
    removeFolder,
    moveDocument,
    removeDocument,
    uploadFile,
    importFile,
    connectIma,
    disconnectIma,
    browseIma,
  }
})

/**
 * ima 知识库只读接入（/local/knowledge）。
 *
 * 定位：写旁白 / 文案之前先取证，减少事实错误和跑偏。
 * 它只是「写作前置参考」，不参与成片流水线，也不能让外部内容绕开
 * 「文案 → 配音 → 动画 → 审查」这条硬规则。
 *
 * 官方协议（2026-12 核对）：
 *   POST https://ima.qq.com/openapi/wiki/v1/search_knowledge_base   {query,cursor,limit}
 *   POST https://ima.qq.com/openapi/wiki/v1/get_knowledge_base      {ids[]}
 *   POST https://ima.qq.com/openapi/wiki/v1/search_knowledge        {knowledge_base_id,query,cursor}
 *   POST https://ima.qq.com/openapi/wiki/v1/get_media_info          {media_id}
 *   POST https://ima.qq.com/openapi/note/v1/get_doc_content         {note_id,target_content_format}
 * 鉴权：请求头 ima-openapi-clientid / ima-openapi-apikey（https://ima.qq.com/agent-interface 获取）
 * 响应统一为 {code, msg, data, request_id}，code !== 0 即失败。
 *
 * 凭证只落在本机（环境变量或 600 配置文件），不写进项目目录，也不回传给前端。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

import { createLocalKnowledgeStore } from './knowledgeStore.mjs'

const execFileAsync = promisify(execFile)

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DEFAULT_BASE_URL = 'https://ima.qq.com'
const API_TIMEOUT_MS = 15000
const DOWNLOAD_TIMEOUT_MS = 20000
const DOWNLOAD_LIMIT_BYTES = 12 * 1024 * 1024
const BODY_LIMIT_BYTES = 256 * 1024
const DEFAULT_TEXT_CHARS = 6000
const MAX_TEXT_CHARS = 20000
const MAX_SEARCH_PAGES = 2
const MAX_BASES_PER_SEARCH = 5
const CACHE_TTL_MS = 5 * 60 * 1000

/** ima 的媒体类型里 11 是「笔记」，正文要另走笔记接口。 */
const NOTE_MEDIA_TYPE = 11

export class KnowledgeError extends Error {
  constructor(code, message, fix, details = {}) {
    super(message)
    this.name = 'KnowledgeError'
    this.code = code
    this.fix = fix
    this.details = details
  }
}

export const KNOWLEDGE_FIX_UNCONFIGURED =
  '在 ima 客户端「设置 → API Key」（https://ima.qq.com/agent-interface）获取 Client ID 与 API Key，' +
  '写入 ~/.config/ima/client_id 与 ~/.config/ima/api_key，或设置 IMA_OPENAPI_CLIENTID / IMA_OPENAPI_APIKEY 后重启步帧。'

function readTextFile(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim()
  } catch {
    return ''
  }
}

function readJsonFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** 凭证候选文件；只读，不在请求里落盘。 */
export function knowledgeConfigFiles(dataDir, homeDir = os.homedir()) {
  const files = []
  if (dataDir) files.push(path.join(dataDir, 'generated', 'knowledge', 'ima.json'))
  files.push(path.join(MODULE_ROOT, 'generated', 'knowledge', 'ima.json'))
  files.push(path.join(homeDir, 'Library', 'Application Support', 'Stepframe', 'data', 'generated', 'knowledge', 'ima.json'))
  files.push(path.join(homeDir, '.stepframe', 'knowledge', 'ima.json'))
  return files
}

/** 解析凭证：环境变量 → 步帧数据目录 → 社区通用的 ~/.config/ima。 */
export function resolveKnowledgeCredentials({ dataDir, env = process.env, homeDir = os.homedir() } = {}) {
  const envClient = String(env.IMA_OPENAPI_CLIENTID || env.IMA_CLIENT_ID || '').trim()
  const envKey = String(env.IMA_OPENAPI_APIKEY || env.IMA_API_KEY || '').trim()
  if (envClient && envKey) return { clientId: envClient, apiKey: envKey, source: 'env' }

  for (const file of knowledgeConfigFiles(dataDir, homeDir)) {
    const parsed = readJsonFile(file)
    const clientId = String(parsed?.clientId || parsed?.client_id || '').trim()
    const apiKey = String(parsed?.apiKey || parsed?.api_key || '').trim()
    if (clientId && apiKey) return { clientId, apiKey, source: file }
  }

  const clientId = readTextFile(path.join(homeDir, '.config', 'ima', 'client_id'))
  const apiKey = readTextFile(path.join(homeDir, '.config', 'ima', 'api_key'))
  if (clientId && apiKey) return { clientId, apiKey, source: '~/.config/ima' }

  return null
}

export function knowledgeBaseUrl(env = process.env) {
  return String(env.IMA_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '')
}

/** 给提示词用的轻量描述：只说明有没有配好，不暴露密钥。 */
export function describeKnowledge({ dataDir, env = process.env, homeDir = os.homedir() } = {}) {
  const credentials = resolveKnowledgeCredentials({ dataDir, env, homeDir })
  return {
    configured: !!credentials,
    source: credentials?.source || '',
    baseUrl: knowledgeBaseUrl(),
  }
}

async function imaPost(credentials, apiPath, body) {
  const base = knowledgeBaseUrl()
  let response
  try {
    response = await fetch(`${base}/${apiPath}`, {
      method: 'POST',
      headers: {
        'ima-openapi-clientid': credentials.clientId,
        'ima-openapi-apikey': credentials.apiKey,
        'ima-openapi-ctx': 'stepframe=1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    })
  } catch (error) {
    throw new KnowledgeError(
      'E_KNOWLEDGE_UNREACHABLE',
      `连不上 ima（${base}）：${error?.message || error}`,
      '检查网络与代理；离线时可以继续写，但不能声称引用过知识库。',
    )
  }

  const text = await response.text()
  let parsed = null
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    throw new KnowledgeError(
      'E_KNOWLEDGE_RESPONSE',
      `ima 返回了非 JSON 响应（HTTP ${response.status}）。`,
      '稍后重试；持续出现时检查 IMA_BASE_URL 是否指向了错误的服务。',
      { status: response.status, body: text.slice(0, 200) },
    )
  }

  if (response.status === 401 || response.status === 403) {
    throw new KnowledgeError('E_KNOWLEDGE_AUTH', 'ima 拒绝了当前凭证。', KNOWLEDGE_FIX_UNCONFIGURED)
  }
  if (!response.ok) {
    throw new KnowledgeError(
      'E_KNOWLEDGE_HTTP',
      parsed?.msg || `ima 请求失败：HTTP ${response.status}`,
      '稍后重试；如果是参数问题，换更短的关键词再搜。',
      { status: response.status },
    )
  }
  if (typeof parsed?.code === 'number' && parsed.code !== 0) {
    const message = String(parsed?.msg || `ima 错误码 ${parsed.code}`)
    const authLike = /auth|token|credential|permission|鉴权|登录|无权限/i.test(message) || [1, 2, 3].includes(parsed.code)
    throw new KnowledgeError(
      authLike ? 'E_KNOWLEDGE_AUTH' : 'E_KNOWLEDGE_API',
      message,
      authLike ? KNOWLEDGE_FIX_UNCONFIGURED : '按提示调整参数；搜不到时换一个更具体的关键词。',
      { imaCode: parsed.code },
    )
  }
  return parsed?.data || {}
}

function normalizeBase(item = {}) {
  const id = String(item.kb_id || item.knowledge_base_id || item.id || '').trim()
  const name = String(item.kb_name || item.name || '').trim()
  if (!id) return null
  return {
    id,
    name: name || id,
    description: String(item.description || item.desc || '').trim(),
    contentCount: Number(item.content_count ?? item.contentCount ?? 0) || 0,
    roleType: item.role_type ?? item.roleType ?? null,
  }
}

function normalizeItem(item = {}, base = null) {
  const mediaId = String(item.media_id || item.mediaId || item.id || '').trim()
  const title = String(item.title || item.name || '').trim()
  if (!mediaId) return null
  return {
    mediaId,
    title: title || mediaId,
    mediaType: item.media_type ?? item.mediaType ?? null,
    baseId: base?.id || String(item.knowledge_base_id || ''),
    baseName: base?.name || '',
    folderId: String(item.parent_folder_id || item.folder_id || ''),
    snippet: String(item.highlight_content || item.highlight || item.summary || '').trim(),
  }
}

function asList(data) {
  if (Array.isArray(data?.info_list)) return data.info_list
  if (Array.isArray(data?.knowledge_list)) return data.knowledge_list
  if (Array.isArray(data?.list)) return data.list
  return []
}

function decodeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    return named[entity.toLowerCase()] ?? match
  })
}

export function htmlToText(html) {
  return decodeEntities(
    String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<\/(p|div|section|article|li|tr|h[1-6]|blockquote|pre)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function looksBinary(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 2048))
  for (const byte of sample) {
    if (byte === 0) return true
  }
  return false
}

async function unzipText(file, entryPattern) {
  let names = []
  try {
    const { stdout } = await execFileAsync('unzip', ['-Z1', file], { maxBuffer: 8 * 1024 * 1024 })
    names = String(stdout).split('\n').map((line) => line.trim()).filter(Boolean)
  } catch {
    return ''
  }
  const targets = names.filter((name) => entryPattern.test(name)).slice(0, 80)
  const chunks = []
  for (const entry of targets) {
    try {
      const { stdout } = await execFileAsync('unzip', ['-p', file, entry], { maxBuffer: 16 * 1024 * 1024 })
      chunks.push(htmlToText(stdout))
    } catch {
      // 单个条目坏了不影响其余内容。
    }
  }
  return chunks.join('\n').trim()
}

async function extractPdfText(buffer) {
  let pdfjs
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  } catch {
    throw new KnowledgeError(
      'E_KNOWLEDGE_UNSUPPORTED',
      '这个 PDF 暂时读不出正文：当前环境缺少 PDF 解析器。',
      '先读同一知识库里的笔记或网页条目；或在 ima 里把该 PDF 转成笔记后再检索。',
    )
  }
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
  })
  const document = await loadingTask.promise
  const totalPages = document.numPages
  const pages = Math.min(totalPages, 40)
  const lines = []
  for (let index = 1; index <= pages; index += 1) {
    const page = await document.getPage(index)
    const content = await page.getTextContent()
    let line = ''
    for (const item of content.items) {
      if (typeof item?.str !== 'string') continue
      line += item.str
      if (item.hasEOL) {
        lines.push(line.trim())
        line = ''
      }
    }
    if (line.trim()) lines.push(line.trim())
    if (lines.join('\n').length > MAX_TEXT_CHARS * 2) break
  }
  await loadingTask.destroy().catch(() => {})
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), pages: totalPages }
}

export async function extractDocumentText(buffer, { title = '', url = '', file = '' } = {}) {
  const lower = String(title || url || '').toLowerCase()
  const ext = (lower.match(/\.([a-z0-9]{1,8})(?:$|[?#])/) || [])[1] || ''
  if (ext === 'pdf' || buffer.subarray(0, 5).toString('latin1') === '%PDF-') {
    return { kind: 'pdf', ...(await extractPdfText(buffer)) }
  }
  if (['docx', 'pptx', 'xlsx', 'doc', 'ppt', 'xls'].includes(ext)) {
    const target =
      ext.startsWith('doc')
        ? /^word\/document\.xml$/
        : ext.startsWith('ppt')
          ? /^ppt\/slides\/slide\d+\.xml$/
          : /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/
    const text = await unzipText(file, target)
    if (!text) {
      throw new KnowledgeError(
        'E_KNOWLEDGE_UNSUPPORTED',
        '这个 Office 文件读不出正文（可能是旧版二进制格式）。',
        '换同一知识库里的笔记或网页条目，或在 ima 里另存为 PDF / 笔记后再试。',
      )
    }
    return { kind: ext.startsWith('doc') ? 'docx' : ext.startsWith('ppt') ? 'pptx' : 'xlsx', text }
  }
  if (['html', 'htm', 'xhtml'].includes(ext)) {
    return { kind: 'html', text: htmlToText(buffer.toString('utf8')) }
  }
  if (['txt', 'md', 'markdown', 'csv', 'json', 'srt', 'xml'].includes(ext) || !looksBinary(buffer)) {
    return { kind: 'text', text: buffer.toString('utf8').trim() }
  }
  throw new KnowledgeError(
    'E_KNOWLEDGE_UNSUPPORTED',
    '这个条目的正文格式暂时读不出来。',
    '换同一知识库里的笔记、网页或文本条目。',
  )
}

function clipText(text, maxChars) {
  const limit = Math.max(200, Math.min(MAX_TEXT_CHARS, Number(maxChars) || DEFAULT_TEXT_CHARS))
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim()
  if (normalized.length <= limit) return { text: normalized, truncated: false, total: normalized.length }
  return {
    text: `${normalized.slice(0, limit)}\n…（已截断，全文 ${normalized.length} 字）`,
    truncated: true,
    total: normalized.length,
  }
}

export function createKnowledgeService({ dataDir, sendJson }) {
  const statusCache = { at: 0, value: null }
  const searchCache = new Map()

  function credentialsOrThrow() {
    const credentials = resolveKnowledgeCredentials({ dataDir })
    if (!credentials) {
      throw new KnowledgeError('E_KNOWLEDGE_UNCONFIGURED', '还没有配置 ima 知识库凭证。', KNOWLEDGE_FIX_UNCONFIGURED)
    }
    return credentials
  }

  async function status({ probe = true } = {}) {
    const credentials = resolveKnowledgeCredentials({ dataDir })
    const local = localStore.stats()
    if (!credentials) {
      return {
        ok: true,
        configured: false,
        baseUrl: knowledgeBaseUrl(),
        fix: KNOWLEDGE_FIX_UNCONFIGURED,
        local,
      }
    }
    if (!probe) {
      return { ok: true, configured: true, source: credentials.source, baseUrl: knowledgeBaseUrl(), local }
    }
    if (Date.now() - statusCache.at < CACHE_TTL_MS && statusCache.value) return statusCache.value
    const startedAt = Date.now()
    try {
      const data = await imaPost(credentials, 'openapi/wiki/v1/search_knowledge_base', { query: '', cursor: '', limit: 20 })
      const items = asList(data).map(normalizeBase).filter(Boolean)
      const value = {
        ok: true,
        configured: true,
        source: credentials.source,
        baseUrl: knowledgeBaseUrl(),
        reachable: true,
        bases: items.length,
        end: data?.is_end !== false,
        latencyMs: Date.now() - startedAt,
        sample: items.slice(0, 5).map((item) => ({ id: item.id, name: item.name })),
        local,
      }
      statusCache.at = Date.now()
      statusCache.value = value
      return value
    } catch (error) {
      return {
        ok: true,
        configured: true,
        source: credentials.source,
        baseUrl: knowledgeBaseUrl(),
        reachable: false,
        latencyMs: Date.now() - startedAt,
        error: { code: error?.code || 'E_KNOWLEDGE', message: String(error?.message || error), fix: error?.fix || '' },
        local,
      }
    }
  }

  async function listBases({ query = '', limit = 20, cursor = '' } = {}) {
    const credentials = credentialsOrThrow()
    const data = await imaPost(credentials, 'openapi/wiki/v1/search_knowledge_base', {
      query: String(query || ''),
      cursor: String(cursor || ''),
      limit: Math.max(1, Math.min(20, Number(limit) || 20)),
    })
    return {
      ok: true,
      query: String(query || ''),
      items: asList(data).map(normalizeBase).filter(Boolean),
      nextCursor: data?.is_end === false ? String(data?.next_cursor || '') : '',
      isEnd: data?.is_end !== false,
    }
  }

  async function searchOneBase(credentials, base, query, limit) {
    const documents = []
    let cursor = ''
    for (let page = 0; page < MAX_SEARCH_PAGES; page += 1) {
      const data = await imaPost(credentials, 'openapi/wiki/v1/search_knowledge', {
        knowledge_base_id: base.id,
        query,
        cursor,
      })
      for (const raw of asList(data)) {
        const item = normalizeItem(raw, base)
        if (item) documents.push(item)
      }
      if (data?.is_end !== false || !data?.next_cursor) break
      cursor = String(data.next_cursor)
      if (documents.length >= limit) break
    }
    return documents
  }

  async function search({ query, baseId = '', limit = 8, read = 0, maxChars } = {}) {
    const text = String(query || '').trim()
    if (!text) {
      throw new KnowledgeError('E_KNOWLEDGE_QUERY', '检索需要 query。', '用一句话描述要查的事实，比如「产品发布时间」。')
    }
    const credentials = credentialsOrThrow()
    const cappedLimit = Math.max(1, Math.min(20, Number(limit) || 8))
    const wantsRead = Math.max(0, Math.min(3, Number(read) || 0))
    const cappedChars = Math.max(200, Math.min(MAX_TEXT_CHARS, Number(maxChars) || 4000))
    // 读原文条数与字数必须进 key：同一 query 用 read=0 过，再用 read=2 不能拿到没正文的缓存。
    const cacheKey = `${baseId}\u0000${text}\u0000${cappedLimit}\u0000${wantsRead}\u0000${wantsRead ? cappedChars : 0}`
    const cached = searchCache.get(cacheKey)
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return { ...cached.value, cached: true }

    let bases = []
    if (baseId) {
      bases = [{ id: String(baseId), name: '' }]
    } else {
      const listed = await listBases({ query: '', limit: 20 })
      bases = listed.items
      if (!bases.length) {
        return { ok: true, query: text, items: [], bases: [], note: '这个账号下还没有可读的知识库。' }
      }
      // 关键词能命中库名时优先，再按返回顺序补足，避免每次都搜完全部库。
      const scored = bases.map((base, index) => ({
        base,
        index,
        hit: text && base.name && (base.name.includes(text) || text.includes(base.name)) ? 0 : 1,
      }))
      scored.sort((a, b) => a.hit - b.hit || a.index - b.index)
      bases = scored.slice(0, MAX_BASES_PER_SEARCH).map((entry) => entry.base)
    }

    const items = []
    const seen = new Set()
    const failures = []
    for (const base of bases) {
      try {
        const found = await searchOneBase(credentials, base, text, cappedLimit)
        for (const item of found) {
          if (seen.has(item.mediaId)) continue
          seen.add(item.mediaId)
          items.push(item)
        }
      } catch (error) {
        failures.push({ baseId: base.id, baseName: base.name, message: String(error?.message || error) })
      }
      if (items.length >= cappedLimit) break
    }

    const selected = items.slice(0, cappedLimit)
    const wantedReads = Math.min(wantsRead, selected.length)
    for (let index = 0; index < wantedReads; index += 1) {
      try {
        const detail = await readMedia(credentials, { mediaId: selected[index].mediaId, maxChars: cappedChars })
        selected[index].kind = detail.kind
        selected[index].text = detail.text
        selected[index].truncated = detail.truncated
      } catch (error) {
        selected[index].readError = String(error?.message || error)
      }
    }

    const value = {
      ok: true,
      query: text,
      items: selected,
      bases: bases.map((base) => ({ id: base.id, name: base.name })),
      searched: bases.length,
      failures,
      note: selected.length
        ? '引用时写明条目标题；没有读到的部分不要补写。'
        : '知识库里没有命中内容，按已有信息写，并在回复里说明没找到依据。',
    }
    searchCache.set(cacheKey, { at: Date.now(), value })
    if (searchCache.size > 50) {
      const oldest = [...searchCache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
      if (oldest) searchCache.delete(oldest[0])
    }
    return value
  }

  async function downloadToTemp(url, headers = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-kb-'))
    const file = path.join(dir, 'source')
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
      if (!response.ok) {
        throw new KnowledgeError(
          'E_KNOWLEDGE_DOWNLOAD',
          `下载原文失败：HTTP ${response.status}。`,
          '直链有时效性；重新检索一次再读。',
        )
      }
      const declared = Number(response.headers.get('content-length') || 0)
      if (declared > DOWNLOAD_LIMIT_BYTES) {
        throw new KnowledgeError(
          'E_KNOWLEDGE_TOO_LARGE',
          `原文有 ${Math.round(declared / 1024 / 1024)}MB，超过 12MB 上限。`,
          '在 ima 里把这份资料整理成笔记后再检索。',
        )
      }
      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.length > DOWNLOAD_LIMIT_BYTES) {
        throw new KnowledgeError('E_KNOWLEDGE_TOO_LARGE', '原文超过 12MB 上限。', '在 ima 里整理成笔记后再检索。')
      }
      fs.writeFileSync(file, buffer)
      return { buffer, dir, file }
    } catch (error) {
      fs.rmSync(dir, { recursive: true, force: true })
      if (error instanceof KnowledgeError) throw error
      throw new KnowledgeError(
        'E_KNOWLEDGE_DOWNLOAD',
        `下载原文失败：${error?.message || error}`,
        '检查网络后重试；离线时按已有信息写。',
      )
    }
  }

  async function readMedia(credentials, { mediaId, maxChars } = {}) {
    const id = String(mediaId || '').trim()
    if (!id) {
      throw new KnowledgeError('E_KNOWLEDGE_MEDIA', 'read 需要 mediaId。', '先用 knowledge search 拿到 mediaId。')
    }
    const info = await imaPost(credentials, 'openapi/wiki/v1/get_media_info', { media_id: id })

    const inline = typeof info?.note_content === 'string' ? info.note_content : ''
    if (inline.trim()) {
      const clipped = clipText(inline, maxChars)
      return { ok: true, mediaId: id, kind: 'note', ...clipped, truncated: clipped.truncated }
    }

    const noteId = String(info?.notebook_ext_info?.notebook_id || '').trim()
    const looksLikeNote = Boolean(noteId) || String(info?.media_type ?? '') === String(NOTE_MEDIA_TYPE) || /^note[_-]/i.test(id)
    if (looksLikeNote) {
      for (const candidate of [noteId, id].filter(Boolean)) {
        try {
          const note = await imaPost(credentials, 'openapi/note/v1/get_doc_content', {
            note_id: candidate,
            target_content_format: 0,
          })
          const text = String(note?.content || note?.text || note?.doc_content || '').trim()
          if (text) {
            const clipped = clipText(text, maxChars)
            return { ok: true, mediaId: id, kind: 'note', ...clipped }
          }
        } catch {
          // 试下一个候选 ID。
        }
      }
    }

    const url = String(info?.url_info?.url || info?.url || '').trim()
    if (!url) {
      throw new KnowledgeError(
        'E_KNOWLEDGE_NO_CONTENT',
        '这个条目取不到正文（可能是文件夹，或仍在解析中）。',
        '换同一知识库里的其它条目；刚导入的资料需要等解析完成。',
      )
    }
    const headers = info?.url_info?.headers && typeof info.url_info.headers === 'object' ? info.url_info.headers : {}
    const downloaded = await downloadToTemp(url, headers)
    try {
      const extracted = await extractDocumentText(downloaded.buffer, {
        title: String(info?.title || info?.file_name || ''),
        url,
        file: downloaded.file,
      })
      const clipped = clipText(extracted.text, maxChars)
      if (!clipped.text) {
        throw new KnowledgeError('E_KNOWLEDGE_EMPTY', '原文没有可读文本。', '换同一知识库里的其它条目。')
      }
      return {
        ok: true,
        mediaId: id,
        kind: extracted.kind,
        ...clipped,
        ...(extracted.pages ? { pages: extracted.pages } : {}),
      }
    } finally {
      fs.rmSync(downloaded.dir, { recursive: true, force: true })
    }
  }

  async function read(payload = {}) {
    const credentials = credentialsOrThrow()
    return readMedia(credentials, { mediaId: payload.mediaId || payload.media_id, maxChars: payload.maxChars })
  }

  /** 本机「我的知识库」：独立存储，不需要凭证，断网也能用。 */
  const localStore = createLocalKnowledgeStore({ dataDir })

  function imaConfigPath() {
    return path.join(dataDir, 'generated', 'knowledge', 'ima.json')
  }

  /**
   * 保存 ima 授权：先真调一次接口验证，通了才落盘（600），失败不覆盖旧凭证。
   * 这就是 ima 官方的授权方式，没有第三方 OAuth 回调。
   */
  async function connectIma({ clientId, apiKey } = {}) {
    const id = String(clientId || '').trim()
    const key = String(apiKey || '').trim()
    if (!id || !key) {
      throw new KnowledgeError(
        'E_KNOWLEDGE_CREDENTIALS',
        '需要 Client ID 和 API Key。',
        '在 ima.qq.com/agent-interface 登录后点「获取 API Key」，两个值都要。',
      )
    }
    const credentials = { clientId: id, apiKey: key, source: 'connect' }
    const data = await imaPost(credentials, 'openapi/wiki/v1/search_knowledge_base', { query: '', cursor: '', limit: 20 })
    const bases = asList(data).map(normalizeBase).filter(Boolean)
    const file = imaConfigPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ clientId: id, apiKey: key, savedAt: new Date().toISOString() }, null, 2), {
      mode: 0o600,
    })
    try {
      fs.chmodSync(file, 0o600)
    } catch {
      // 个别文件系统不支持改权限，不影响功能。
    }
    statusCache.at = 0
    statusCache.value = null
    searchCache.clear()
    return {
      ok: true,
      connected: true,
      source: file,
      bases: bases.map((base) => ({ id: base.id, name: base.name, contentCount: base.contentCount })),
    }
  }

  function disconnectIma() {
    const file = imaConfigPath()
    let removed = false
    try {
      fs.rmSync(file, { force: true })
      removed = true
    } catch {
      removed = false
    }
    statusCache.at = 0
    statusCache.value = null
    searchCache.clear()
    const stillConfigured = Boolean(resolveKnowledgeCredentials({ dataDir }))
    return {
      ok: true,
      disconnected: removed,
      stillConfigured,
      note: stillConfigured
        ? '本地配置文件已删除，但环境变量或 ~/.config/ima 里还有凭证，仍然会用它。'
        : '',
    }
  }

  /** ima 知识库目录浏览：给选择器用，列出文件夹与条目。 */
  async function browseIma({ baseId, folderId = '', cursor = '', limit = 20 } = {}) {
    const credentials = credentialsOrThrow()
    if (!baseId) {
      throw new KnowledgeError('E_KNOWLEDGE_BASE', '浏览需要 baseId。', '先列库并选择一个知识库。')
    }
    const data = await imaPost(credentials, 'openapi/wiki/v1/get_knowledge_list', {
      knowledge_base_id: String(baseId),
      ...(folderId ? { folder_id: String(folderId) } : {}),
      cursor: String(cursor || ''),
      limit: Math.max(1, Math.min(50, Number(limit) || 20)),
    })
    const items = asList(data)
      .map((item) => {
        const normalized = normalizeItem(item, null)
        if (!normalized) return null
        return {
          ...normalized,
          isFolder: item?.media_type === 0 || item?.is_folder === true || String(item?.media_id || '').startsWith('folder'),
        }
      })
      .filter(Boolean)
    return {
      ok: true,
      baseId,
      folderId,
      items,
      path: Array.isArray(data?.current_path) ? data.current_path : [],
      isEnd: data?.is_end !== false,
      nextCursor: data?.is_end === false ? String(data?.next_cursor || '') : '',
    }
  }

  /**
   * 选择知识库后的自动取证：把最相关的原文拼成一段提示词。
   * 本机知识库同步返回；ima 每条 ref 并发搜一次，失败就只给标题不阻塞写作。
   */
  async function buildContext({ query, refs = [], maxChars = 3000, perRef = 3 } = {}) {
    const text = String(query || '').trim()
    const list = Array.isArray(refs) ? refs : []
    if (!text || !list.length) return { ok: true, text: '', items: [], notes: [] }

    const blocks = []
    const items = []
    const notes = []
    let budget = Math.max(500, Math.min(8000, Number(maxChars) || 3000))

    const local = localStore.buildContext({ query: text, refs: list, maxChars: budget, perRef })
    if (local.text) {
      blocks.push(local.text)
      budget = Math.max(400, budget - local.text.length)
    }
    for (const note of local.notes) notes.push(note)
    items.push(...local.items)

    const imaRefs = list.filter((ref) => ref?.source === 'ima' && ref.baseId)
    if (imaRefs.length) {
      const credentials = resolveKnowledgeCredentials({ dataDir })
      if (!credentials) {
        notes.push('ima 未连接，本次只参考了本机知识库')
      } else {
        const results = await Promise.allSettled(
          imaRefs.map(async (ref) => {
            const found = await search({ query: text, baseId: ref.baseId, limit: Math.max(1, perRef), read: 1, maxChars: 1600 })
            return { ref, found }
          }),
        )
        for (const result of results) {
          if (result.status !== 'fulfilled') {
            notes.push(`ima 检索失败：${String(result.reason?.message || result.reason).slice(0, 120)}`)
            continue
          }
          const { ref, found } = result.value
          const baseName = ref.baseName || found.bases?.[0]?.name || 'ima 知识库'
          for (const item of found.items || []) {
            const body = String(item.text || item.snippet || '').trim()
            if (!body) continue
            const block = `### ${baseName} · ${item.title}\n${body}`
            if (blocks.join('\n\n').length + block.length > budget && items.length) break
            blocks.push(block)
            items.push({
              source: 'ima',
              baseId: ref.baseId,
              baseName,
              docId: item.mediaId,
              title: item.title,
            })
          }
          if (!(found.items || []).length) notes.push(`${baseName} 没有命中相关内容`)
        }
      }
    }

    return { ok: true, text: blocks.join('\n\n'), items, notes }
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0
      const chunks = []
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > BODY_LIMIT_BYTES) {
          reject(new KnowledgeError('E_BODY_TOO_LARGE', '检索请求体过大。', '只传 query / baseId / limit 等短参数。'))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        if (!raw.trim()) return resolve({})
        try {
          resolve(JSON.parse(raw))
        } catch {
          reject(new KnowledgeError('E_JSON', '请求体不是合法 JSON。', '检查 Content-Type 与括号。'))
        }
      })
      req.on('error', reject)
    })
  }

  function originAllowed(req) {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : ''
    if (!origin) return true
    try {
      const host = new URL(origin).hostname
      return host === '127.0.0.1' || host === 'localhost' || host === '::1'
    } catch {
      return false
    }
  }

  function fail(res, status, error) {
    sendJson(res, status, {
      ok: false,
      error: {
        code: error?.code || 'E_KNOWLEDGE',
        message: String(error?.message || error),
        fix: error?.fix || '',
        ...(error?.details || {}),
      },
    })
  }

  function statusFor(error) {
    if (!(error instanceof KnowledgeError)) return 500
    if (error.code === 'E_KNOWLEDGE_UNCONFIGURED') return 409
    if (error.code === 'E_KNOWLEDGE_AUTH') return 401
    if (error.code === 'E_BODY_TOO_LARGE' || error.code === 'E_KB_TOO_LARGE') return 413
    if (error.code === 'E_KB_NOT_FOUND') return 404
    if (error.code === 'E_KB_DUPLICATE') return 409
    if (error.code.startsWith('E_KB_')) {
      return ['E_KB_FULL', 'E_KB_NO_TEXT', 'E_KB_UNSUPPORTED', 'E_KB_EMPTY'].includes(error.code) ? 422 : 400
    }
    if (error.code === 'E_JSON' || error.code.startsWith('E_KNOWLEDGE_QUERY')) return 400
    if (['E_KNOWLEDGE_NO_CONTENT', 'E_KNOWLEDGE_UNSUPPORTED', 'E_KNOWLEDGE_TOO_LARGE', 'E_KNOWLEDGE_CREDENTIALS'].includes(error.code)) return 422
    return 502
  }

  async function handle(req, res) {
    if (!originAllowed(req)) {
      sendJson(res, 403, { ok: false, error: { code: 'E_ORIGIN_REJECTED', message: '拒绝来自其他站点的知识库调用。' } })
      return
    }
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = url.pathname

    try {
      if (pathname === '/local/knowledge/status' && req.method === 'GET') {
        // 宿主仅在用户主动打开 ima 页签时传 probe=1；默认不探测 ima，
        // 避免用户没选知识库时也触发 ima 凭证/网络请求。
        const probeParam = url.searchParams.get('probe')
        const probe = !(probeParam === '0' || probeParam === 'false')
        sendJson(res, 200, await status({ probe }))
        return
      }
      if (pathname === '/local/knowledge/bases' && (req.method === 'GET' || req.method === 'POST')) {
        const source =
          req.method === 'GET'
            ? { query: url.searchParams.get('query') || '', limit: url.searchParams.get('limit') || 20 }
            : await readBody(req)
        sendJson(res, 200, await listBases(source))
        return
      }
      if (pathname === '/local/knowledge/search' && req.method === 'POST') {
        sendJson(res, 200, await search(await readBody(req)))
        return
      }
      if (pathname === '/local/knowledge/read' && req.method === 'POST') {
        sendJson(res, 200, await read(await readBody(req)))
        return
      }

      // ---- 我的知识库（本机文件） ----
      if (pathname === '/local/knowledge/local/bases' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, items: localStore.listBases() })
        return
      }
      if (pathname === '/local/knowledge/local/bases' && req.method === 'POST') {
        sendJson(res, 200, { ok: true, base: localStore.createBase(await readBody(req)) })
        return
      }
      if (pathname === '/local/knowledge/local/bases/update' && req.method === 'POST') {
        const body = await readBody(req)
        sendJson(res, 200, { ok: true, base: localStore.updateBase({ ...body, baseId: body.baseId || body.id }) })
        return
      }
      if (pathname === '/local/knowledge/local/bases/delete' && req.method === 'POST') {
        const body = await readBody(req)
        sendJson(res, 200, localStore.removeBase({ baseId: body.baseId || body.id }))
        return
      }
      if (pathname === '/local/knowledge/local/items' && req.method === 'GET') {
        const baseId = url.searchParams.get('baseId') || ''
        sendJson(res, 200, { ok: true, baseId, ...localStore.listFolders({ baseId }) })
        return
      }
      if (pathname === '/local/knowledge/local/folders' && req.method === 'POST') {
        const body = await readBody(req)
        const action = String(body.action || 'create')
        if (action === 'rename') {
          sendJson(res, 200, { ok: true, folder: localStore.renameFolder(body) })
          return
        }
        if (action === 'delete') {
          sendJson(res, 200, localStore.removeFolder(body))
          return
        }
        sendJson(res, 200, { ok: true, folder: localStore.createFolder(body) })
        return
      }
      if (pathname === '/local/knowledge/local/import' && req.method === 'POST') {
        const body = await readBody(req)
        const uploadsRoot = path.resolve(dataDir, 'generated', 'uploads')
        const file = path.resolve(String(body.filePath || body.path || ''))
        if (!file.startsWith(`${uploadsRoot}${path.sep}`) || !fs.existsSync(file)) {
          throw new KnowledgeError(
            'E_KB_PATH',
            '只能导入刚刚上传到本机的文件。',
            '先用 POST /local/upload 上传，再把返回的 path 传给 import。',
          )
        }
        const stat = fs.statSync(file)
        const buffer = fs.readFileSync(file)
        sendJson(
          res,
          200,
          await localStore.saveDocument({
            baseId: body.baseId,
            folderId: body.folderId || '',
            filePath: file,
            name: body.name || path.basename(file),
            buffer,
            size: stat.size,
          }),
        )
        return
      }
      if (pathname === '/local/knowledge/local/documents' && req.method === 'POST') {
        const body = await readBody(req)
        const action = String(body.action || 'move')
        if (action === 'delete') {
          sendJson(res, 200, localStore.removeDocument(body))
          return
        }
        sendJson(res, 200, localStore.moveDocument(body))
        return
      }
      if (pathname === '/local/knowledge/local/search' && req.method === 'POST') {
        sendJson(res, 200, localStore.search(await readBody(req)))
        return
      }
      if (pathname === '/local/knowledge/local/read' && req.method === 'POST') {
        sendJson(res, 200, localStore.readDocument(await readBody(req)))
        return
      }

      // ---- ima 授权与浏览 ----
      if (pathname === '/local/knowledge/ima/connect' && req.method === 'POST') {
        const body = await readBody(req)
        sendJson(res, 200, await connectIma({ clientId: body.clientId, apiKey: body.apiKey }))
        return
      }
      if (pathname === '/local/knowledge/ima/disconnect' && req.method === 'POST') {
        sendJson(res, 200, disconnectIma())
        return
      }
      if (pathname === '/local/knowledge/ima/browse' && req.method === 'POST') {
        sendJson(res, 200, await browseIma(await readBody(req)))
        return
      }

      // ---- 选择知识库后的自动取证 ----
      if (pathname === '/local/knowledge/context' && req.method === 'POST') {
        sendJson(res, 200, await buildContext(await readBody(req)))
        return
      }

      sendJson(res, 404, {
        ok: false,
        error: {
          code: 'E_NOT_FOUND',
          message: '未知的知识库接口。',
          fix: '可用：status / bases / search / read / local/* / ima/* / context。',
        },
      })
    } catch (error) {
      fail(res, statusFor(error), error)
    }
  }

  return {
    handle,
    status,
    listBases,
    search,
    read,
    local: localStore,
    browseIma,
    buildContext,
    connectIma,
    disconnectIma,
    describe: () => describeKnowledge({ dataDir }),
    clearCache: () => {
      statusCache.at = 0
      statusCache.value = null
      searchCache.clear()
    },
  }
}

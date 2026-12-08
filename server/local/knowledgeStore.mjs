/**
 * 「我的知识库」：本机文件知识库的存储与检索。
 *
 * 设计目标与常见知识库产品对齐，但全部离线、零模型依赖：
 *
 *   generated/knowledge/local/
 *     index.json                    知识库清单（名称/描述/时间）
 *     <baseId>/folders.json         文件夹树（parentId 构成层级）
 *     <baseId>/docs/<docId>.json    解析后的正文 + 分块
 *     <baseId>/files/<docId>/原文件  原件留档，可重新下载
 *
 * 检索用 BM25 + 中文二元切分，不需要向量库、不调用任何外部接口；
 * 分块按段落/句号切，保留少量重叠，片段能直接放进提示词并标注来源。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { KnowledgeError, extractDocumentText } from './knowledge.mjs'

const INDEX_VERSION = 1
const MAX_DOC_BYTES = 40 * 1024 * 1024
const MAX_DOC_CHARS = 2_000_000
const MAX_DOCS_PER_BASE = 500
const CHUNK_SIZE = 700
const CHUNK_OVERLAP = 120
const DEFAULT_READ_CHARS = 8000
const MAX_READ_CHARS = 40000
const DEFAULT_LIMIT = 8

const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'xml', 'html', 'htm',
  'pdf', 'docx', 'pptx', 'xlsx', 'doc', 'ppt', 'xls', 'srt', 'vtt', 'log', 'yaml', 'yml',
])

function nowIso() {
  return new Date().toISOString()
}

function id(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`
}

function safeName(name, fallback = '未命名') {
  const base = path.basename(String(name || '').replace(/\\/g, '/')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
  return base.trim() || fallback
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify(value, null, 2))
  fs.renameSync(temp, file)
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

/** 把正文切成可检索、可引用的片段：优先段落，其次句子，最后硬切。 */
export function chunkText(text, { size = CHUNK_SIZE, overlap = CHUNK_OVERLAP } = {}) {
  const clean = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!clean) return []
  const units = clean
    .split(/(?<=[。！？!?；;])|\n{2,}|\n/)
    .map((item) => item.trim())
    .filter(Boolean)
  const chunks = []
  let buffer = ''
  for (const unit of units) {
    if (unit.length >= size) {
      if (buffer) {
        chunks.push(buffer)
        buffer = ''
      }
      for (let index = 0; index < unit.length; index += size - overlap) {
        chunks.push(unit.slice(index, index + size))
        if (index + size >= unit.length) break
      }
      continue
    }
    if (buffer.length + unit.length + 1 > size) {
      chunks.push(buffer)
      // 重叠：把上一块的尾巴带上，避免答案被切断在边界。
      const tail = buffer.slice(-overlap)
      buffer = `${tail}${tail ? ' ' : ''}${unit}`
    } else {
      buffer = buffer ? `${buffer}\n${unit}` : unit
    }
  }
  if (buffer.trim()) chunks.push(buffer.trim())
  return chunks.filter((chunk) => chunk.trim())
}

/** 中文按二元组、拉丁按词切分；查询与正文共用同一套切分。 */
export function tokenize(input) {
  const text = String(input || '').toLowerCase()
  const tokens = []
  for (const match of text.matchAll(/[a-z0-9][a-z0-9_+\-.]*/g)) tokens.push(match[0])
  for (const match of text.matchAll(/[\u3400-\u9fff]+/g)) {
    const run = match[0]
    if (run.length === 1) tokens.push(run)
    else for (let index = 0; index < run.length - 1; index += 1) tokens.push(run.slice(index, index + 2))
  }
  return tokens
}

export function createLocalKnowledgeStore({ dataDir }) {
  const root = path.join(dataDir, 'generated', 'knowledge', 'local')
  const indexPath = path.join(root, 'index.json')
  /** 分块缓存：baseId/docId -> {mtimeMs, chunks, tokens, doc} */
  const chunkCache = new Map()

  function baseDir(baseId) {
    if (!/^kb_[a-z0-9]+$/.test(String(baseId || ''))) {
      throw new KnowledgeError('E_KB_BASE', '知识库 ID 不合法。', '从 GET /local/knowledge/local/bases 里取 id。')
    }
    return path.join(root, baseId)
  }

  function readIndex() {
    const parsed = readJson(indexPath, null)
    if (parsed && Array.isArray(parsed.bases)) return parsed
    return { version: INDEX_VERSION, bases: [] }
  }

  function writeIndex(value) {
    writeJson(indexPath, value)
  }

  function baseOrThrow(baseId) {
    const base = readIndex().bases.find((item) => item.id === baseId)
    if (!base) {
      throw new KnowledgeError('E_KB_NOT_FOUND', '这个知识库不存在或已删除。', '刷新知识库列表后重试。')
    }
    return base
  }

  function docDir(baseId) {
    return path.join(baseDir(baseId), 'docs')
  }

  function filesDir(baseId) {
    return path.join(baseDir(baseId), 'files')
  }

  function foldersPath(baseId) {
    return path.join(baseDir(baseId), 'folders.json')
  }

  function readFolders(baseId) {
    const parsed = readJson(foldersPath(baseId), null)
    return Array.isArray(parsed?.folders) ? parsed.folders : []
  }

  function writeFolders(baseId, folders) {
    writeJson(foldersPath(baseId), { folders })
  }

  function listDocFiles(baseId) {
    try {
      return fs
        .readdirSync(docDir(baseId))
        .filter((name) => name.endsWith('.json'))
        .map((name) => path.join(docDir(baseId), name))
    } catch {
      return []
    }
  }

  function listDocMetas(baseId) {
    return listDocFiles(baseId)
      .map((file) => {
        const parsed = readJson(file, null)
        if (!parsed?.id) return null
        return {
          id: parsed.id,
          title: parsed.title || parsed.id,
          ext: parsed.ext || '',
          kind: parsed.kind || '',
          size: Number(parsed.size) || 0,
          chars: Number(parsed.chars) || 0,
          chunkCount: Array.isArray(parsed.chunks) ? parsed.chunks.length : 0,
          folderId: parsed.folderId || '',
          importedAt: parsed.importedAt || '',
        }
      })
      .filter(Boolean)
      .sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt)))
  }

  function baseSummary(base) {
    const docs = listDocMetas(base.id)
    return {
      ...base,
      docCount: docs.length,
      chars: docs.reduce((sum, doc) => sum + doc.chars, 0),
    }
  }

  function listBases() {
    return readIndex().bases.map(baseSummary)
  }

  function createBase({ name, description = '' } = {}) {
    const clean = String(name || '').replace(/\s+/g, ' ').trim()
    if (!clean) {
      throw new KnowledgeError('E_KB_NAME', '知识库需要一个名字。', '比如「品牌资料」「客户案例」。')
    }
    const index = readIndex()
    if (index.bases.some((item) => item.name.toLowerCase() === clean.toLowerCase())) {
      throw new KnowledgeError('E_KB_DUPLICATE', `已经有一个叫「${clean}」的知识库了。`, '换一个名字，或直接用它。')
    }
    const base = {
      id: id('kb'),
      name: clean.slice(0, 60),
      description: String(description || '').trim().slice(0, 300),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }
    index.bases.push(base)
    writeIndex(index)
    fs.mkdirSync(docDir(base.id), { recursive: true })
    fs.mkdirSync(filesDir(base.id), { recursive: true })
    writeFolders(base.id, [])
    return baseSummary(base)
  }

  function updateBase({ baseId, name, description } = {}) {
    const index = readIndex()
    const base = index.bases.find((item) => item.id === baseId)
    if (!base) throw new KnowledgeError('E_KB_NOT_FOUND', '这个知识库不存在。', '刷新后重试。')
    if (typeof name === 'string' && name.trim()) {
      const clean = name.replace(/\s+/g, ' ').trim().slice(0, 60)
      if (index.bases.some((item) => item.id !== base.id && item.name.toLowerCase() === clean.toLowerCase())) {
        throw new KnowledgeError('E_KB_DUPLICATE', `已经有一个叫「${clean}」的知识库了。`, '换一个名字。')
      }
      base.name = clean
    }
    if (typeof description === 'string') base.description = description.trim().slice(0, 300)
    base.updatedAt = nowIso()
    writeIndex(index)
    return baseSummary(base)
  }

  function removeBase({ baseId } = {}) {
    const index = readIndex()
    const before = index.bases.length
    index.bases = index.bases.filter((item) => item.id !== baseId)
    if (index.bases.length === before) throw new KnowledgeError('E_KB_NOT_FOUND', '这个知识库不存在。', '刷新后重试。')
    writeIndex(index)
    fs.rmSync(baseDir(baseId), { recursive: true, force: true })
    for (const key of [...chunkCache.keys()]) if (key.startsWith(`${baseId}:`)) chunkCache.delete(key)
    return { ok: true, removed: baseId }
  }

  function listFolders({ baseId } = {}) {
    baseOrThrow(baseId)
    const folders = readFolders(baseId)
    const docs = listDocMetas(baseId)
    return {
      folders: folders
        .map((folder) => ({ ...folder, docCount: docs.filter((doc) => doc.folderId === folder.id).length }))
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN')),
      documents: docs.filter((doc) => !doc.folderId || !folders.some((folder) => folder.id === doc.folderId)),
    }
  }

  function createFolder({ baseId, name, parentId = '' } = {}) {
    baseOrThrow(baseId)
    const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!clean) throw new KnowledgeError('E_KB_FOLDER', '文件夹需要一个名字。', '比如「产品资料」「2026 合同」。')
    const folders = readFolders(baseId)
    if (parentId && !folders.some((folder) => folder.id === parentId)) {
      throw new KnowledgeError('E_KB_FOLDER', '上级文件夹不存在。', '刷新目录后重试。')
    }
    if (folders.some((folder) => folder.parentId === parentId && folder.name === clean)) {
      throw new KnowledgeError('E_KB_DUPLICATE', '同一层已经有这个文件夹了。', '换个名字。')
    }
    const folder = { id: id('folder'), name: clean, parentId, createdAt: nowIso() }
    folders.push(folder)
    writeFolders(baseId, folders)
    return folder
  }

  function renameFolder({ baseId, folderId, name } = {}) {
    const folders = readFolders(baseId)
    const folder = folders.find((item) => item.id === folderId)
    if (!folder) throw new KnowledgeError('E_KB_FOLDER', '文件夹不存在。', '刷新目录后重试。')
    const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!clean) throw new KnowledgeError('E_KB_FOLDER', '文件夹需要一个名字。', '换个名字。')
    folder.name = clean
    writeFolders(baseId, folders)
    return folder
  }

  /** 删除文件夹时把里面的文档与子文件夹提到上一层，避免连带删掉资料。 */
  function removeFolder({ baseId, folderId } = {}) {
    const folders = readFolders(baseId)
    const folder = folders.find((item) => item.id === folderId)
    if (!folder) throw new KnowledgeError('E_KB_FOLDER', '文件夹不存在。', '刷新目录后重试。')
    const parentId = folder.parentId || ''
    for (const child of folders) if (child.parentId === folderId) child.parentId = parentId
    writeFolders(baseId, folders.filter((item) => item.id !== folderId))
    for (const file of listDocFiles(baseId)) {
      const doc = readJson(file, null)
      if (!doc || doc.folderId !== folderId) continue
      doc.folderId = parentId
      writeJson(file, doc)
    }
    return { ok: true, removed: folderId, movedTo: parentId }
  }

  function saveDocument({ baseId, folderId = '', filePath, name, buffer, size } = {}) {
    const base = baseOrThrow(baseId)
    const folders = readFolders(baseId)
    if (folderId && !folders.some((folder) => folder.id === folderId)) {
      throw new KnowledgeError('E_KB_FOLDER', '目标文件夹不存在。', '刷新目录后重试。')
    }
    const existing = listDocMetas(baseId)
    if (existing.length >= MAX_DOCS_PER_BASE) {
      throw new KnowledgeError(
        'E_KB_FULL',
        `这个知识库已经有 ${MAX_DOCS_PER_BASE} 份资料了。`,
        '新建一个知识库，或先删掉过期的资料。',
      )
    }
    const title = safeName(name || (filePath ? path.basename(filePath) : '未命名'))
    const ext = (title.match(/\.([a-z0-9]{1,8})$/i) || [])[1]?.toLowerCase() || ''
    const bytes = buffer || (filePath ? fs.readFileSync(filePath) : Buffer.alloc(0))
    if (!bytes.length) throw new KnowledgeError('E_KB_EMPTY', '这个文件是空的。', '换一个有内容的文件。')
    if (bytes.length > MAX_DOC_BYTES) {
      throw new KnowledgeError(
        'E_KB_TOO_LARGE',
        `文件有 ${Math.round(bytes.length / 1024 / 1024)}MB，超过 40MB 上限。`,
        '拆成几份，或先导出成 PDF/TXT 再上传。',
      )
    }
    if (ext && !TEXT_EXTS.has(ext)) {
      throw new KnowledgeError(
        'E_KB_UNSUPPORTED',
        `暂不支持 .${ext} 的正文解析。`,
        '支持 PDF、Word、PPT、Excel、Markdown、TXT、CSV、JSON、HTML、字幕文件。',
      )
    }

    const docId = id('doc')
    const docFolder = path.join(filesDir(baseId), docId)
    fs.mkdirSync(docFolder, { recursive: true })
    const stored = path.join(docFolder, title)
    fs.writeFileSync(stored, bytes)

    return extractDocumentText(bytes, { title, file: stored }).then((extracted) => {
      const text = String(extracted.text || '').slice(0, MAX_DOC_CHARS).trim()
      if (!text) {
        fs.rmSync(docFolder, { recursive: true, force: true })
        throw new KnowledgeError(
          'E_KB_NO_TEXT',
          '这份资料没有可提取的正文（可能是扫描件或纯图片）。',
          '换成带文字层的 PDF，或先把内容整理成 TXT / Markdown。',
        )
      }
      const chunks = chunkText(text)
      const doc = {
        id: docId,
        baseId,
        title,
        ext,
        kind: extracted.kind || ext || 'text',
        size: bytes.length,
        chars: text.length,
        folderId: folderId || '',
        importedAt: nowIso(),
        pages: extracted.pages || 0,
        text,
        chunks,
      }
      writeJson(path.join(docDir(baseId), `${docId}.json`), doc)
      base.updatedAt = nowIso()
      const index = readIndex()
      const target = index.bases.find((item) => item.id === baseId)
      if (target) target.updatedAt = base.updatedAt
      writeIndex(index)
      return {
        ok: true,
        document: {
          id: docId,
          title,
          ext,
          kind: doc.kind,
          size: bytes.length,
          chars: text.length,
          chunkCount: chunks.length,
          folderId: doc.folderId,
          importedAt: doc.importedAt,
          pages: doc.pages,
        },
        base: baseSummary(base),
      }
    })
  }

  function moveDocument({ baseId, docId, folderId = '' } = {}) {
    baseOrThrow(baseId)
    const folders = readFolders(baseId)
    if (folderId && !folders.some((folder) => folder.id === folderId)) {
      throw new KnowledgeError('E_KB_FOLDER', '目标文件夹不存在。', '刷新目录后重试。')
    }
    const file = path.join(docDir(baseId), `${docId}.json`)
    const doc = readJson(file, null)
    if (!doc) throw new KnowledgeError('E_KB_NOT_FOUND', '这份资料不存在。', '刷新目录后重试。')
    doc.folderId = folderId
    writeJson(file, doc)
    chunkCache.delete(`${baseId}:${docId}`)
    return { ok: true, id: docId, folderId }
  }

  function removeDocument({ baseId, docId } = {}) {
    baseOrThrow(baseId)
    const file = path.join(docDir(baseId), `${docId}.json`)
    if (!fs.existsSync(file)) throw new KnowledgeError('E_KB_NOT_FOUND', '这份资料不存在。', '刷新目录后重试。')
    fs.rmSync(file, { force: true })
    fs.rmSync(path.join(filesDir(baseId), docId), { recursive: true, force: true })
    chunkCache.delete(`${baseId}:${docId}`)
    const index = readIndex()
    const target = index.bases.find((item) => item.id === baseId)
    if (target) {
      target.updatedAt = nowIso()
      writeIndex(index)
    }
    return { ok: true, removed: docId }
  }

  function loadChunks(baseId, doc) {
    const key = `${baseId}:${doc.id}`
    const cached = chunkCache.get(key)
    // 文档内容不可变（导入后只改 folderId），命中即可直接复用。
    if (cached) return cached
    const chunks = Array.isArray(doc.chunks) ? doc.chunks : chunkText(doc.text || '')
    const tokens = chunks.map((chunk) => tokenize(chunk))
    const value = { chunks, tokens, title: doc.title || doc.id, docId: doc.id }
    chunkCache.set(key, value)
    return value
  }

  function search({ query, baseIds = [], limit = DEFAULT_LIMIT } = {}) {
    const text = String(query || '').trim()
    if (!text) {
      throw new KnowledgeError('E_KB_QUERY', '检索需要 query。', '用一句话描述要查的事实。')
    }
    const index = readIndex()
    const selected = index.bases.filter((base) => !baseIds.length || baseIds.includes(base.id))
    if (!selected.length) {
      return { ok: true, query: text, items: [], searchedBases: [], note: '没有可检索的知识库，先新建并上传资料。' }
    }
    const queryTokens = [...new Set(tokenize(text))]
    if (!queryTokens.length) return { ok: true, query: text, items: [], searchedBases: [] }

    const docs = []
    for (const base of selected) {
      for (const meta of listDocMetas(base.id)) {
        const doc = readJson(path.join(docDir(base.id), `${meta.id}.json`), null)
        if (doc) docs.push({ base, doc, ...loadChunks(base.id, doc) })
      }
    }
    if (!docs.length) {
      return { ok: true, query: text, items: [], searchedBases: selected.map((base) => base.name) }
    }

    // 全局统计：chunk 数、平均长度、df
    let totalChunks = 0
    let totalLength = 0
    const df = new Map()
    for (const entry of docs) {
      entry.chunks.forEach((_chunk, index) => {
        totalChunks += 1
        totalLength += entry.tokens[index].length
        for (const token of new Set(entry.tokens[index])) df.set(token, (df.get(token) || 0) + 1)
      })
    }
    const avgdl = totalLength / Math.max(1, totalChunks)
    const k1 = 1.2
    const b = 0.75

    const scored = []
    for (const entry of docs) {
      const titleTokens = new Set(tokenize(entry.title))
      const titleHit = queryTokens.filter((token) => titleTokens.has(token)).length / queryTokens.length
      entry.chunks.forEach((chunk, index) => {
        const tokens = entry.tokens[index]
        if (!tokens.length) return
        const tf = new Map()
        for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1)
        let score = 0
        for (const token of queryTokens) {
          const count = tf.get(token)
          if (!count) continue
          const documentFrequency = df.get(token) || 0
          const idf = Math.log(1 + (totalChunks - documentFrequency + 0.5) / (documentFrequency + 0.5))
          score += idf * ((count * (k1 + 1)) / (count + k1 * (1 - b + (b * tokens.length) / avgdl)))
        }
        if (!score) return
        score += titleHit * 6
        scored.push({
          source: 'local',
          baseId: entry.base.id,
          baseName: entry.base.name,
          docId: entry.docId,
          title: entry.title,
          chunkIndex: index,
          score,
          text: chunk,
        })
      })
    }

    scored.sort((left, right) => right.score - left.score)
    const capped = Math.max(1, Math.min(30, Number(limit) || DEFAULT_LIMIT))
    // 同一份资料最多贡献 3 段，避免一本书把结果占满。
    const perDoc = new Map()
    const items = []
    for (const item of scored) {
      const key = `${item.baseId}:${item.docId}`
      const used = perDoc.get(key) || 0
      if (used >= 3) continue
      perDoc.set(key, used + 1)
      items.push({ ...item, score: Number(item.score.toFixed(3)) })
      if (items.length >= capped) break
    }
    return {
      ok: true,
      query: text,
      items,
      searchedBases: selected.map((base) => base.name),
      note: items.length ? '引用时写资料标题；不要补写原文里没有的内容。' : '没有命中，按已有信息写并说明没有找到依据。',
    }
  }

  function readDocument({ baseId, docId, maxChars = DEFAULT_READ_CHARS } = {}) {
    baseOrThrow(baseId)
    const doc = readJson(path.join(docDir(baseId), `${docId}.json`), null)
    if (!doc) throw new KnowledgeError('E_KB_NOT_FOUND', '这份资料不存在。', '刷新目录后重试。')
    const limit = Math.max(200, Math.min(MAX_READ_CHARS, Number(maxChars) || DEFAULT_READ_CHARS))
    const text = String(doc.text || '')
    return {
      ok: true,
      baseId,
      docId,
      title: doc.title,
      kind: doc.kind || doc.ext,
      chars: text.length,
      truncated: text.length > limit,
      text: text.length > limit ? `${text.slice(0, limit)}\n…（已截断，全文 ${text.length} 字）` : text,
    }
  }

  /** 用户选中的知识库 → 一段可直接放进提示词的参考原文。 */
  function buildContext({ query, refs = [], maxChars = 3000, perRef = 3 } = {}) {
    const localRefs = (refs || []).filter((ref) => ref?.source === 'local')
    if (!localRefs.length) return { text: '', items: [], notes: [] }
    const baseIds = [...new Set(localRefs.map((ref) => String(ref.baseId || '').trim()).filter(Boolean))]
    if (!baseIds.length) return { text: '', items: [], notes: [] }
    let result
    try {
      result = search({ query, baseIds, limit: Math.max(3, baseIds.length * perRef) })
    } catch (error) {
      if (error instanceof KnowledgeError) return { text: '', items: [], notes: [error.message] }
      throw error
    }
    const budget = Math.max(500, Math.min(8000, Number(maxChars) || 3000))
    const lines = []
    let used = 0
    const items = []
    for (const item of result.items) {
      const block = `### ${item.baseName} · ${item.title}\n${item.text}`
      if (used + block.length > budget && items.length) break
      lines.push(block)
      used += block.length
      items.push({ source: 'local', baseId: item.baseId, baseName: item.baseName, docId: item.docId, title: item.title, score: item.score })
    }
    return { text: lines.join('\n\n'), items, notes: result.items.length ? [] : ['知识库里没有命中相关内容'] }
  }

  function stats() {
    const bases = listBases()
    return {
      bases: bases.length,
      documents: bases.reduce((sum, base) => sum + base.docCount, 0),
      chars: bases.reduce((sum, base) => sum + base.chars, 0),
      root,
    }
  }

  return {
    root,
    listBases,
    createBase,
    updateBase,
    removeBase,
    listFolders,
    createFolder,
    renameFolder,
    removeFolder,
    saveDocument,
    moveDocument,
    removeDocument,
    search,
    readDocument,
    buildContext,
    stats,
  }
}

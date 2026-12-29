/**
 * 模板库定期更新机制（/local/templates）。
 *
 * 模板资源随安装包发布（public/templates、public/sfx），
 * 清单在 public/template-library.json，动效模板基线在 public/motion-template-catalog.json。
 * 本服务负责：
 * 1) 启动后与每隔 24 小时检查本地清单版本，并抓取 open-design.ai 官网模板列表，
 *    把最新卡片/详情（motion 文档与可编辑工程 ZIP 地址）合并后落盘到用户数据目录，
 *    不需要重新安装客户端即可获得官网新模板（state/catalog 都存在用户数据目录）；
 * 2) 允许模板库页面手动「检查更新」，force=true 跳过 24 小时间隔；
 * 3) 如配置了远程清单地址（STEPFRAME_TEMPLATE_FEED_URL），只读取并校验 JSON 清单，
 *    提示上游是否有更新，不下载或执行任何远程代码。
 *
 * 每个版本发版前的扫描/入库由 scripts/update-template-library.mjs 与
 * scripts/release.mjs 的发版门禁负责。
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  fetchPublicText,
  mergeOfficialCatalog,
  officialCatalogHash,
  parseOfficialDetail,
  parseOfficialTemplateCards,
} from './openDesignCatalog.mjs'

const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000
const FEED_LIMIT_BYTES = 256 * 1024
const FEED_TIMEOUT_MS = 8_000
const HISTORY_LIMIT = 30
const DEFAULT_TEMPLATE_SOURCE_URL = 'https://open-design.ai/zh/templates/'
const OFFICIAL_LIMIT_BYTES = 4 * 1024 * 1024
const OFFICIAL_TIMEOUT_MS = 20_000
const DETAIL_TIMEOUT_MS = 12_000
const DETAIL_CONCURRENCY = 6

function json(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求内容过大。'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw ? JSON.parse(raw) : {})
      } catch {
        reject(new Error('请求内容不是合法 JSON。'))
      }
    })
    req.on('error', reject)
  })
}

function compareLibraryVersions(left, right) {
  const a = String(left || '').trim()
  const b = String(right || '').trim()
  if (a === b) return 0
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

export function countsSummary(counts = {}) {
  return [
    `精选 ${Number(counts.builtin) || 0}`,
    `动效 ${Number(counts.motion) || 0}`,
    `音效 ${Number(counts.sfx) || 0}`,
  ].join(' · ')
}

export function validateTemplateLibraryManifest(value) {
  if (!value || typeof value !== 'object') throw new Error('模板库清单格式不正确。')
  if (value.schema !== 1) throw new Error(`不支持的模板库清单版本：${value.schema}`)
  if (!/^\d{4}\.\d{2}\.\d{2}(?:\.\d+)?$/.test(String(value.libraryVersion || ''))) {
    throw new Error('模板库清单缺少合法的 libraryVersion。')
  }
  if (!value.counts || typeof value.counts !== 'object') throw new Error('模板库清单缺少 counts。')
  return value
}

export function createTemplateLibraryService({ rootDir, dataDir, fetchImpl = fetch, sourceUrl = '' } = {}) {
  const stateFile = path.join(dataDir, 'template-library-state.json')
  const catalogFile = path.join(dataDir, 'motion-template-catalog.json')
  const intervalRaw = Number(process.env.STEPFRAME_TEMPLATE_CHECK_INTERVAL_MS || DEFAULT_INTERVAL_MS)
  const intervalMs = Number.isFinite(intervalRaw) && intervalRaw >= 50 ? intervalRaw : DEFAULT_INTERVAL_MS
  let timer = null
  let inflight = null

  function manifestCandidates() {
    return [
      path.join(rootDir, 'public', 'template-library.json'),
      path.join(rootDir, 'dist', 'template-library.json'),
    ]
  }

  function baselineCatalogCandidates() {
    return [
      path.join(rootDir, 'public', 'motion-template-catalog.json'),
      path.join(rootDir, 'dist', 'motion-template-catalog.json'),
    ]
  }

  function normalizeCatalogPayload(value, fallbackSource = '') {
    if (!value || typeof value !== 'object') return null
    const templates = Array.isArray(value) ? value : value.templates
    if (!Array.isArray(templates) || !templates.length) return null
    return {
      schema: 1,
      source: value.source || (Array.isArray(value) ? 'baseline' : fallbackSource || 'baseline'),
      sourceUrl: String(value.sourceUrl || ''),
      officialHash: String(value.officialHash || ''),
      updatedAt: String(value.updatedAt || ''),
      templates,
    }
  }

  function readFileCatalog(file, source) {
    try {
      if (!fs.existsSync(file)) return null
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      return normalizeCatalogPayload(parsed, source)
    } catch {
      return null
    }
  }

  function readBaselineCatalog() {
    for (const file of baselineCatalogCandidates()) {
      const catalog = readFileCatalog(file, 'baseline')
      if (catalog) return catalog
    }
    return { schema: 1, source: 'empty', sourceUrl: '', officialHash: '', updatedAt: '', templates: [] }
  }

  /** 用户数据目录里的在线同步副本优先于安装包基线，保证无需重新安装即可获得新模板。 */
  function readLocalCatalog() {
    const overlay = readFileCatalog(catalogFile, 'online')
    if (overlay) return overlay
    return readBaselineCatalog()
  }

  function writeCatalogOverlay(catalog) {
    fs.mkdirSync(dataDir, { recursive: true })
    const temp = `${catalogFile}.tmp`
    fs.writeFileSync(temp, JSON.stringify({
      schema: 1,
      sourceUrl: catalog.sourceUrl || '',
      officialHash: catalog.officialHash || '',
      updatedAt: catalog.updatedAt || new Date().toISOString(),
      count: catalog.templates.length,
      editableCount: catalog.templates.filter((item) => item?.editable).length,
      templates: catalog.templates,
    }, null, 2))
    fs.renameSync(temp, catalogFile)
  }

  function officialSourceUrl() {
    return String(
      process.env.STEPFRAME_TEMPLATE_SOURCE_URL || sourceUrl || DEFAULT_TEMPLATE_SOURCE_URL,
    ).trim()
  }

  async function fetchDetailPages(cards, localCatalog, url) {
    const baselineById = new Map((localCatalog.templates || []).map((item) => [item.id, item]))
    const needDetail = cards.filter((card) => {
      const base = baselineById.get(card.id)
      if (!base) return true
      if (card.resourceKind === 'editable_project') {
        if (!base.projectZipUrl && !(Array.isArray(base.files) && base.files.length)) return true
      }
      if (!base.motionDoc) return true
      return false
    })
    const details = new Map()
    let cursor = 0
    async function worker() {
      while (cursor < needDetail.length) {
        const card = needDetail[cursor]
        cursor += 1
        try {
          const detailUrl = new URL(card.detailHref || `/zh/templates/${card.id}/`, url).href
          const html = await fetchPublicText(detailUrl, {
            fetchImpl,
            timeoutMs: DETAIL_TIMEOUT_MS,
          })
          details.set(card.id, parseOfficialDetail(html))
        } catch {
          // 单条详情失败不阻断整次同步；卡片元数据仍会写入。
        }
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(DETAIL_CONCURRENCY, Math.max(1, needDetail.length)) }, () => worker()),
    )
    return details
  }

  function catalogCoversCards(templates, cards) {
    const byId = new Map((templates || []).map((item) => [item.id, item]))
    return cards.every((card) => {
      const template = byId.get(card.id)
      if (!template) return false
      if (!template.motionDoc) return false
      if (card.resourceKind === 'editable_project') {
        return Boolean(template.editable && template.projectZipUrl)
      }
      return template.editable !== true
    })
  }

  async function fetchOfficialCatalog(localCatalog) {
    const url = officialSourceUrl()
    if (!/^https?:\/\//i.test(url)) {
      return { configured: true, sourceUrl: url, error: '官网模板地址只支持 http(s)。' }
    }
    try {
      const html = await fetchPublicText(url, {
        fetchImpl,
        timeoutMs: OFFICIAL_TIMEOUT_MS,
        maxBytes: OFFICIAL_LIMIT_BYTES,
      })
      const cards = parseOfficialTemplateCards(html)
      if (!cards.length) {
        return { configured: true, sourceUrl: url, error: '官网模板列表没有解析到任何模板卡片，页面结构可能已变化。' }
      }
      const hash = officialCatalogHash(cards)
      const currentTemplates = Array.isArray(localCatalog.templates) ? localCatalog.templates : []
      const unchanged =
        localCatalog.officialHash === hash &&
        currentTemplates.length === cards.length &&
        catalogCoversCards(currentTemplates, cards)
      if (unchanged) {
        return {
          configured: true,
          sourceUrl: url,
          checked: true,
          changed: false,
          hash,
          count: cards.length,
          editableCount: cards.filter((card) => card.resourceKind === 'editable_project').length,
        }
      }
      const details = await fetchDetailPages(cards, localCatalog, url)
      const templates = mergeOfficialCatalog(cards, currentTemplates, details)
      return {
        configured: true,
        sourceUrl: url,
        checked: true,
        changed: true,
        hash,
        count: templates.length,
        editableCount: templates.filter((item) => item.editable).length,
        templates,
        detailsFetched: details.size,
      }
    } catch (error) {
      const message = error?.name === 'TimeoutError' || error?.name === 'AbortError'
        ? '官网模板列表请求超时。'
        : `官网模板列表读取失败：${error?.message || error}`
      return { configured: true, sourceUrl: url, error: message }
    }
  }

  function readManifest() {
    for (const file of manifestCandidates()) {
      if (!fs.existsSync(file)) continue
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      return validateTemplateLibraryManifest(parsed)
    }
    throw new Error('找不到模板库清单 public/template-library.json，请先运行 npm run templates:update。')
  }

  function defaultState() {
    return {
      installedVersion: '',
      lastCheckedAt: 0,
      lastUpdatedAt: 0,
      catalogHash: '',
      catalogUpdatedAt: 0,
      catalogCount: 0,
      catalogEditableCount: 0,
      lastResult: null,
      history: [],
    }
  }

  function readState() {
    try {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
      if (!parsed || typeof parsed !== 'object') return defaultState()
      return {
        ...defaultState(),
        ...parsed,
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, HISTORY_LIMIT) : [],
      }
    } catch {
      return defaultState()
    }
  }

  function writeState(state) {
    fs.mkdirSync(dataDir, { recursive: true })
    const temp = `${stateFile}.tmp`
    fs.writeFileSync(temp, JSON.stringify(state, null, 2))
    fs.renameSync(temp, stateFile)
  }

  async function fetchRemoteManifest(feedUrl, localVersion) {
    if (!feedUrl) return { configured: false }
    if (!/^https?:\/\//i.test(feedUrl)) {
      return { configured: true, error: '远程模板清单地址只支持 http(s)。' }
    }
    try {
      const response = await fetchImpl(feedUrl, {
        signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) return { configured: true, feedUrl, error: `远程清单返回 ${response.status}` }
      const text = await response.text()
      if (text.length > FEED_LIMIT_BYTES) {
        return { configured: true, feedUrl, error: '远程清单超过 256KB，已拒绝读取。' }
      }
      const parsed = validateTemplateLibraryManifest(JSON.parse(text))
      const available = compareLibraryVersions(parsed.libraryVersion, localVersion) > 0
      return {
        configured: true,
        feedUrl,
        version: parsed.libraryVersion,
        available,
        notes: Array.isArray(parsed.changelog)
          ? parsed.changelog.slice(0, 3).map((item) => String(item?.summary || '').slice(0, 200)).filter(Boolean)
          : [],
      }
    } catch (error) {
      return { configured: true, feedUrl, error: String(error?.message || error) }
    }
  }

  function manifestWithRuntimeCounts(manifest, catalog) {
    const templates = Array.isArray(catalog?.templates) ? catalog.templates : []
    if (!manifest || !templates.length) return manifest
    return {
      ...manifest,
      counts: {
        ...manifest.counts,
        motion: templates.length,
      },
    }
  }

  async function runCheck({ trigger = 'auto' } = {}) {
    const now = Date.now()
    const state = readState()
    let manifest
    try {
      manifest = readManifest()
    } catch (error) {
      const result = {
        status: 'error',
        summary: String(error?.message || error),
        checkedAt: now,
        trigger,
      }
      state.lastCheckedAt = now
      state.lastResult = result
      writeState(state)
      return { ok: true, manifest: null, state, intervalMs, updateAvailable: false }
    }
    let localCatalog = readLocalCatalog()
    const previousVersion = state.installedVersion || ''
    const official = await fetchOfficialCatalog(localCatalog)
    const catalogChanged = official.changed === true
    if (catalogChanged) {
      const nextCatalog = {
        schema: 1,
        sourceUrl: official.sourceUrl,
        officialHash: official.hash,
        updatedAt: new Date(now).toISOString(),
        templates: official.templates,
      }
      writeCatalogOverlay(nextCatalog)
      localCatalog = { ...nextCatalog, source: 'online' }
      state.catalogHash = official.hash
      state.catalogUpdatedAt = now
      state.catalogCount = nextCatalog.templates.length
      state.catalogEditableCount = nextCatalog.templates.filter((item) => item?.editable).length
    } else if (localCatalog.officialHash && state.catalogHash !== localCatalog.officialHash) {
      state.catalogHash = localCatalog.officialHash
      state.catalogCount = localCatalog.templates.length
      state.catalogEditableCount = localCatalog.templates.filter((item) => item?.editable).length
    }
    // 不把 templates 数组塞进 state / lastResult；接口只返回摘要。
    const officialSummary = {
      configured: official.configured,
      sourceUrl: official.sourceUrl,
      ...(official.checked ? { checked: true, changed: catalogChanged } : {}),
      ...(official.count ? { count: official.count } : {}),
      ...(official.editableCount !== undefined ? { editableCount: official.editableCount } : {}),
      ...(official.hash ? { hash: official.hash } : {}),
      ...(official.error ? { error: official.error } : {}),
    }
    const counts = manifestWithRuntimeCounts(manifest, localCatalog).counts
    const versionChanged = previousVersion !== manifest.libraryVersion
    let status = 'up_to_date'
    let summary = `模板库已是最新 v${manifest.libraryVersion}（${countsSummary(counts)}）`
    if (versionChanged || catalogChanged) {
      status = 'updated'
      if (versionChanged) {
        summary = previousVersion
          ? `模板库已更新：v${previousVersion} → v${manifest.libraryVersion}（${countsSummary(counts)}）`
          : `模板库已初始化：v${manifest.libraryVersion}（${countsSummary(counts)}）`
        state.installedVersion = manifest.libraryVersion
      } else {
        summary = `模板库已更新：官网同步 ${localCatalog.templates.length} 条动效模板（可编辑 ${official.editableCount || 0} 条）`
      }
      if (versionChanged && catalogChanged && previousVersion) {
        summary += `；官网同步 ${localCatalog.templates.length} 条动效模板（可编辑 ${official.editableCount || 0} 条）`
      }
      state.lastUpdatedAt = now
      state.history = [
        {
          version: manifest.libraryVersion,
          previousVersion: previousVersion || undefined,
          checkedAt: now,
          trigger,
          summary,
          ...(catalogChanged && official.hash ? { catalogHash: official.hash } : {}),
        },
        ...state.history,
      ].slice(0, HISTORY_LIMIT)
    }
    const remote = await fetchRemoteManifest(
      String(process.env.STEPFRAME_TEMPLATE_FEED_URL || '').trim(),
      manifest.libraryVersion,
    )
    const outputManifest = manifestWithRuntimeCounts(manifest, localCatalog)
    const result = {
      status,
      summary,
      checkedAt: now,
      trigger,
      previousVersion: previousVersion || undefined,
      official: officialSummary,
      ...(catalogChanged ? { catalog: { hash: official.hash, count: localCatalog.templates.length, editableCount: official.editableCount || 0 } } : {}),
      remote,
    }
    state.lastCheckedAt = now
    state.lastResult = result
    writeState(state)
    return {
      ok: true,
      manifest: outputManifest,
      state,
      intervalMs,
      updateAvailable: !!remote.available,
      official: officialSummary,
      ...(catalogChanged ? { catalog: { hash: official.hash, count: localCatalog.templates.length, editableCount: official.editableCount || 0 } } : {}),
    }
  }

  function check({ force = false, trigger = 'manual' } = {}) {
    if (inflight) return inflight
    if (!force) {
      const state = readState()
      if (state.lastCheckedAt && Date.now() - state.lastCheckedAt < intervalMs) {
        return Promise.resolve(status())
      }
    }
    inflight = runCheck({ trigger }).finally(() => {
      inflight = null
    })
    return inflight
  }

  function catalogResponse() {
    const catalog = readLocalCatalog()
    return {
      ok: true,
      source: catalog.source,
      sourceUrl: catalog.sourceUrl,
      officialHash: catalog.officialHash,
      updatedAt: catalog.updatedAt,
      count: catalog.templates.length,
      editableCount: catalog.templates.filter((item) => item?.editable).length,
      templates: catalog.templates,
    }
  }

  function status() {
    let manifest = null
    let manifestError = ''
    try {
      manifest = readManifest()
    } catch (error) {
      manifestError = String(error?.message || error)
    }
    const catalog = readLocalCatalog()
    manifest = manifestWithRuntimeCounts(manifest, catalog)
    const state = readState()
    return {
      ok: true,
      manifest,
      manifestError: manifestError || undefined,
      state,
      intervalMs,
      updateAvailable: !!state.lastResult?.remote?.available,
      catalog: {
        source: catalog.source,
        officialHash: catalog.officialHash,
        updatedAt: catalog.updatedAt,
        count: catalog.templates.length,
        editableCount: catalog.templates.filter((item) => item?.editable).length,
      },
    }
  }

  function startScheduler() {
    if (timer) return
    const state = readState()
    if (!state.lastCheckedAt || Date.now() - state.lastCheckedAt >= intervalMs) {
      void check({ force: true, trigger: 'startup' }).catch(() => {})
    }
    timer = setInterval(() => {
      void check({ force: false, trigger: 'scheduled' }).catch(() => {})
    }, intervalMs)
    timer.unref?.()
  }

  function stopScheduler() {
    if (timer) clearInterval(timer)
    timer = null
  }

  async function handle(req, res) {
    let pathname = ''
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname
    } catch {
      json(res, 400, { ok: false, error: 'Bad Request' })
      return
    }
    if (pathname === '/local/templates/status') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }
      json(res, 200, status())
      return
    }
    if (pathname === '/local/templates/catalog') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }
      json(res, 200, catalogResponse())
      return
    }
    if (pathname === '/local/templates/history') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }
      json(res, 200, { ok: true, history: readState().history })
      return
    }
    if (pathname === '/local/templates/check') {
      if (req.method !== 'POST') {
        json(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : ''
      if (origin) {
        try {
          const hostname = new URL(origin).hostname
          if (!['127.0.0.1', 'localhost', '::1'].includes(hostname)) {
            json(res, 403, { ok: false, error: '拒绝来自其他站点的模板库检查请求。' })
            return
          }
        } catch {
          json(res, 403, { ok: false, error: 'Origin 不合法。' })
          return
        }
      }
      let body = {}
      try {
        body = await readBody(req)
      } catch (error) {
        json(res, 400, { ok: false, error: String(error?.message || error) })
        return
      }
      const result = await check({ force: body.force !== false, trigger: 'manual' })
      json(res, 200, result)
      return
    }
    json(res, 404, { ok: false, error: 'Not Found' })
  }

  return {
    handle,
    status,
    check,
    readManifest,
    readCatalog: readLocalCatalog,
    startScheduler,
    stopScheduler,
    stateFile,
    intervalMs,
  }
}

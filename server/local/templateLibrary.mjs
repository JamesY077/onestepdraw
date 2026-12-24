/**
 * 模板库定期更新机制（/local/templates）。
 *
 * 模板资源随安装包发布（public/templates、public/sfx），
 * 清单在 public/template-library.json。本服务负责：
 * 1) 启动后与每隔 24 小时对比「当前内置清单版本」与本机已记录版本，
 *    发现新版本时写入同步记录与更新历史（state 存在用户数据目录）；
 * 2) 允许模板库页面手动「检查更新」；
 * 3) 如配置了远程清单地址（STEPFRAME_TEMPLATE_FEED_URL），只读取并校验 JSON 清单，
 *    提示上游是否有更新，不下载或执行任何远程代码。
 *
 * 每个版本发版前的扫描/入库由 scripts/update-template-library.mjs 与
 * scripts/release.mjs 的发版门禁负责。
 */

import fs from 'node:fs'
import path from 'node:path'

const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000
const FEED_LIMIT_BYTES = 256 * 1024
const FEED_TIMEOUT_MS = 8_000
const HISTORY_LIMIT = 30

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

export function createTemplateLibraryService({ rootDir, dataDir, fetchImpl = fetch } = {}) {
  const stateFile = path.join(dataDir, 'template-library-state.json')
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
    const previousVersion = state.installedVersion || ''
    let status = 'up_to_date'
    let summary = `模板库已是最新 v${manifest.libraryVersion}（${countsSummary(manifest.counts)}）`
    if (previousVersion !== manifest.libraryVersion) {
      status = 'updated'
      summary = previousVersion
        ? `模板库已更新：v${previousVersion} → v${manifest.libraryVersion}（${countsSummary(manifest.counts)}）`
        : `模板库已初始化：v${manifest.libraryVersion}（${countsSummary(manifest.counts)}）`
      state.installedVersion = manifest.libraryVersion
      state.lastUpdatedAt = now
      state.history = [
        {
          version: manifest.libraryVersion,
          previousVersion: previousVersion || undefined,
          checkedAt: now,
          trigger,
          summary,
        },
        ...state.history,
      ].slice(0, HISTORY_LIMIT)
    }
    const remote = await fetchRemoteManifest(
      String(process.env.STEPFRAME_TEMPLATE_FEED_URL || '').trim(),
      manifest.libraryVersion,
    )
    const result = {
      status,
      summary,
      checkedAt: now,
      trigger,
      previousVersion: previousVersion || undefined,
      remote,
    }
    state.lastCheckedAt = now
    state.lastResult = result
    writeState(state)
    return {
      ok: true,
      manifest,
      state,
      intervalMs,
      updateAvailable: !!remote.available,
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

  function status() {
    let manifest = null
    let manifestError = ''
    try {
      manifest = readManifest()
    } catch (error) {
      manifestError = String(error?.message || error)
    }
    const state = readState()
    return {
      ok: true,
      manifest,
      manifestError: manifestError || undefined,
      state,
      intervalMs,
      updateAvailable: !!state.lastResult?.remote?.available,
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
    startScheduler,
    stopScheduler,
    stateFile,
    intervalMs,
  }
}

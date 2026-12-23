/**
 * 版本更新检查（/local/updates）。
 *
 * 流程：检查清单 → 自动下载当前架构安装包（校验大小与 SHA-256）→
 * 下载完成后提示「有新版本更新，是否安装」→ 用户确认后由桌面端拉起安装程序。
 * 安装包只从清单里的下载地址获取，落盘前必须通过签名清单里的校验值校验。
 *
 * 清单放在自有静态托管上，文件名由通道决定（latest.json / beta.json），
 * 旁边放同名 `.sig`（ed25519 签名，base64）。公钥内置在 App 里，
 * 这样即使托管被换掉，也无法把用户指到一个伪造的安装包。
 *
 * 清单格式（latest.json）：
 * {
 *   "version": "1.4.0",
 *   "channel": "stable",
 *   "publishedAt": "2026-12-20T10:00:00Z",
 *   "minSystemVersion": "13.0",
 *   "notes": ["新增…", "修复…"],
 *   "pageUrl": "https://example.com/download",
 *   "downloads": {
 *     "arm64": { "url": "https://…/Stepframe-1.4.0-arm64.dmg", "size": 450000000, "sha256": "…" },
 *     "x64":   { "url": "https://…/Stepframe-1.4.0-x64.dmg",   "size": 455000000, "sha256": "…" }
 *   }
 * }
 */

import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import {
  DEFAULT_UPDATE_FEED,
  UPDATE_CHANNELS,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_PUBLIC_KEY,
} from './updateConfig.mjs'

const FETCH_TIMEOUT_MS = 12_000
const MANIFEST_LIMIT_BYTES = 512 * 1024
const MAX_NOTES = 20
const MAX_NOTE_CHARS = 600
const ERROR_RETRY_MS = 15 * 60 * 1000
const VERSION_PATTERN = /^\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?$/

/** 1.10.0 > 1.9.9；预发布 1.4.0-beta.1 < 1.4.0。 */
export function compareVersions(left, right) {
  const parse = (value) => {
    const [core, ...rest] = String(value).trim().split('+')[0].split('-')
    const numbers = core.split('.').map((part) => Number.parseInt(part, 10) || 0)
    return { numbers, pre: rest.join('-') }
  }
  const a = parse(left)
  const b = parse(right)
  const length = Math.max(a.numbers.length, b.numbers.length)
  for (let index = 0; index < length; index += 1) {
    const x = a.numbers[index] || 0
    const y = b.numbers[index] || 0
    if (x !== y) return x > y ? 1 : -1
  }
  if (a.pre === b.pre) return 0
  if (!a.pre) return 1
  if (!b.pre) return -1
  return a.pre > b.pre ? 1 : -1
}

/** 没有 Electron 的 process.getSystemVersion 时，用 sw_vers 读真实系统版本。 */
export function detectSystemVersion() {
  if (typeof process.getSystemVersion === 'function') return process.getSystemVersion()
  if (process.platform === 'darwin') {
    try {
      const value = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()
      if (/^\d+(\.\d+)*$/.test(value)) return value
    } catch {
      // 读不到就退回内核版本换算。
    }
    const major = Number(os.release().split('.')[0])
    // Darwin 20 → macOS 11，21 → 12，依此类推。
    if (Number.isFinite(major) && major >= 20) return String(major - 9)
  }
  return os.release()
}

export function normalizeFeed(raw) {
  const value = String(raw || '').trim().replace(/\/+$/, '')
  if (!value) return ''
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('更新地址不是合法链接，需要 http(s):// 开头。')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('更新地址只支持 http(s)。')
  }
  return url.toString().replace(/\/+$/, '')
}

export function verifyManifestSignature(body, signatureBase64, publicKeyBase64 = UPDATE_PUBLIC_KEY) {
  if (!publicKeyBase64) return false
  const signature = String(signatureBase64 || '').trim()
  if (!signature) return false
  try {
    const key = crypto.createPublicKey({
      key: Buffer.from(publicKeyBase64, 'base64'),
      format: 'der',
      type: 'spki',
    })
    return crypto.verify(null, body, key, Buffer.from(signature, 'base64'))
  } catch {
    return false
  }
}

function normalizeNotes(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/\r?\n/)
  return list
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, MAX_NOTES)
    .map((item) => item.slice(0, MAX_NOTE_CHARS))
}

function normalizeDownload(entry, label) {
  if (!entry || typeof entry !== 'object') return null
  const url = String(entry.url || '').trim()
  if (!/^https?:\/\//i.test(url)) {
    throw new Error(`清单里 ${label} 的下载地址不是 http(s) 链接。`)
  }
  const size = Number(entry.size) || 0
  return {
    url,
    size: Number.isFinite(size) && size > 0 ? size : 0,
    sha256: String(entry.sha256 || '').trim().toLowerCase(),
  }
}

/** 严格校验清单：只接受可展示、可跳转的字段，避免把任意内容塞给界面。 */
export function parseManifest(raw) {
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error('更新清单不是合法 JSON。')
  }
  if (!data || typeof data !== 'object') throw new Error('更新清单格式不对。')
  const version = String(data.version || '').trim()
  if (!VERSION_PATTERN.test(version)) throw new Error(`更新清单里的版本号不合法：${version || '空'}`)

  const downloads = {}
  for (const arch of ['arm64', 'x64', 'win32-x64', 'any']) {
    const entry = normalizeDownload(data.downloads?.[arch], arch)
    if (entry) downloads[arch] = entry
  }

  const pageUrl = String(data.pageUrl || '').trim()
  if (pageUrl && !/^https?:\/\//i.test(pageUrl)) throw new Error('下载页地址不是 http(s) 链接。')
  if (!pageUrl && !Object.keys(downloads).length) throw new Error('清单既没有下载页，也没有安装包地址。')

  return {
    version,
    channel: UPDATE_CHANNELS[data.channel] ? data.channel : 'stable',
    publishedAt: String(data.publishedAt || '').trim(),
    minSystemVersion: /^\d+(\.\d+)*$/.test(String(data.minSystemVersion || '').trim())
      ? String(data.minSystemVersion).trim()
      : '',
    notes: normalizeNotes(data.notes),
    pageUrl,
    downloads,
  }
}

/**
 * @param {object} options
 * @param {string} options.appVersion 当前 App 版本（package.json version）
 * @param {string} options.dataDir    本机数据目录
 */
export function createUpdateService({
  appVersion,
  dataDir,
  arch = process.arch,
  platform = process.platform,
  packaged = false,
  systemVersion = detectSystemVersion(),
  publicKey = process.env.ONESTEP_UPDATE_PUBLIC_KEY ?? UPDATE_PUBLIC_KEY,
  defaultFeed = process.env.ONESTEP_UPDATE_URL || DEFAULT_UPDATE_FEED,
  allowUnsigned = process.env.ONESTEP_UPDATE_ALLOW_UNSIGNED === '1',
  intervalMs = UPDATE_CHECK_INTERVAL_MS,
  fetchImpl = (...args) => fetch(...args),
  autoDownload = true,
  now = () => Date.now(),
} = {}) {
  if (!appVersion) throw new Error('createUpdateService 需要 appVersion')
  const stateFile = path.join(dataDir, 'generated', 'updates', 'state.json')
  const downloadRoot = path.join(dataDir, 'generated', 'updates', 'downloads')
  // 运行期间由下载流程自己替换的旧版本，不参与启动清理，避免把正在准备安装的 1.x 提前删掉。
  let retiredVersion = ''

  const emptyState = () => ({
    settings: { feedUrl: '', channel: 'stable', autoCheck: true },
    skipped: [],
    dismissedVersion: '',
    announcedVersion: '',
    lastAttemptAt: 0,
    lastCheckAt: 0,
    lastError: '',
    latest: null,
    download: null,
  })

  function readState() {
    let saved = null
    try {
      saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    } catch {
      saved = null
    }
    const state = emptyState()
    if (!saved || typeof saved !== 'object') return state
    const settings = saved.settings || {}
    if (typeof settings.feedUrl === 'string') state.settings.feedUrl = settings.feedUrl
    if (UPDATE_CHANNELS[settings.channel]) state.settings.channel = settings.channel
    if (typeof settings.autoCheck === 'boolean') state.settings.autoCheck = settings.autoCheck
    if (Array.isArray(saved.skipped)) {
      state.skipped = saved.skipped.filter((item) => typeof item === 'string').slice(0, 50)
    }
    if (typeof saved.dismissedVersion === 'string') state.dismissedVersion = saved.dismissedVersion
    if (typeof saved.announcedVersion === 'string') state.announcedVersion = saved.announcedVersion
    state.lastAttemptAt = Number(saved.lastAttemptAt) || 0
    state.lastCheckAt = Number(saved.lastCheckAt) || 0
    state.lastError = typeof saved.lastError === 'string' ? saved.lastError : ''
    state.latest = saved.latest && typeof saved.latest === 'object' ? saved.latest : null
    // 旧版本已经升级完却还留着「待安装」记录：安装包已被清掉，记录一并视为失效。
    if (
      state.download &&
      state.download.status === 'ready' &&
      state.latest?.version &&
      compareVersions(state.latest.version, appVersion) <= 0
    ) {
      state.download = null
    }
    if (saved.download && typeof saved.download === 'object') {
      const item = saved.download
      const version = String(item.version || '').trim()
      const fileName = String(item.fileName || '').trim()
      const status = item.status === 'ready' || item.status === 'error' ? item.status : ''
      const safeName = /^[A-Za-z0-9._-]+$/.test(fileName) && !fileName.startsWith('.')
      if (version && status && (status === 'error' || (fileName && safeName))) {
        state.download = {
          version,
          status,
          fileName,
          size: Number(item.size) || 0,
          sha256: String(item.sha256 || '').trim().toLowerCase(),
          completedAt: Number(item.completedAt) || 0,
          error: typeof item.error === 'string' ? item.error : '',
        }
      }
    }
    return state
  }

  function writeState(state) {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true })
    const temp = `${stateFile}.tmp`
    fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`)
    fs.renameSync(temp, stateFile)
  }

  function feedFor(state) {
    return normalizeFeed(state.settings.feedUrl || defaultFeed)
  }

  function resolveDownload(latest) {
    const key = platform === 'win32' ? `win32-${arch}` : arch
    const entry = latest?.downloads?.[key] || latest?.downloads?.any || null
    return entry ? { ...entry } : null
  }

  function availableFor(latest, state) {
    return !!latest && compareVersions(latest.version, appVersion) > 0 &&
      !state.skipped.includes(latest.version)
  }

  function blockedFor(latest) {
    // minSystemVersion 目前只约束 macOS；Windows 的具体系统要求写进清单备注即可。
    return !!(platform === 'darwin' && latest && latest.minSystemVersion &&
      compareVersions(systemVersion, latest.minSystemVersion) < 0)
  }

  let activeDownload = null
  let downloadTask = null

  /**
   * 是否需要在常规检查间隔之外主动拉一次清单来展示更新公告：
   * 当前版本还没公告过，且本机缓存里没有当前版本的清单（没缓存，或缓存的还是更旧的版本）。
   * 若缓存里已有更新版本（正在等待升级），不需要提前拉；若缓存正是当前版本，直接就能展示公告。
   */
  function needsAnnouncementFetch(state) {
    if (state.announcedVersion === appVersion) return false
    const latest = state.latest
    if (latest && compareVersions(latest.version, appVersion) >= 0) return false
    return true
  }

  function view(state) {
    let feedUrl = ''
    let feedError = ''
    try {
      feedUrl = feedFor(state)
    } catch (error) {
      feedError = error.message
    }
    const latest = state.latest
    const available = availableFor(latest, state)
    const blocked = blockedFor(latest)
    const downloadEntry = latest ? resolveDownload(latest) : null
    const since = state.lastCheckAt || 0
    const sinceAttempt = state.lastAttemptAt || 0
    // 成功过就按常规间隔；失败后 15 分钟内不再打扰。
    const gap = now() - (state.lastError ? sinceAttempt : since)
    const wait = state.lastError ? ERROR_RETRY_MS : intervalMs
    // 刚升级到新版本但还没展示过更新公告时，即使没到常规检查间隔或关了自动检查也要拉一次清单拿公告内容。
    const shouldCheck = !!feedUrl && ((state.settings.autoCheck && gap > wait) || needsAnnouncementFetch(state))

    let downloadState = null
    const newerThanCurrent = !!latest && compareVersions(latest.version, appVersion) > 0
    if (latest && newerThanCurrent && activeDownload && activeDownload.version === latest.version) {
      const total = activeDownload.totalBytes || 0
      downloadState = {
        version: latest.version,
        status: 'downloading',
        progress: total > 0
          ? Math.min(99, Math.floor((activeDownload.downloadedBytes / total) * 100))
          : 0,
        downloadedBytes: activeDownload.downloadedBytes || 0,
        totalBytes: total,
        error: '',
        completedAt: 0,
      }
    } else if (latest && newerThanCurrent && state.download && state.download.version === latest.version) {
      const saved = state.download
      if (saved.status === 'ready') {
        const filePath = path.join(downloadRoot, saved.version, saved.fileName)
        try {
          const stat = fs.statSync(filePath)
          if (stat.isFile() && (!saved.size || stat.size === saved.size)) {
            downloadState = {
              version: saved.version,
              status: 'ready',
              progress: 100,
              downloadedBytes: stat.size,
              totalBytes: stat.size,
              error: '',
              completedAt: saved.completedAt,
            }
          }
        } catch {
          // 文件已不在磁盘上：不展示 ready，下次检查会重新下载。
        }
      } else if (saved.status === 'error') {
        const total = Number(downloadEntry?.size) || saved.size || 0
        downloadState = {
          version: saved.version,
          status: 'error',
          progress: 0,
          downloadedBytes: 0,
          totalBytes: total,
          error: saved.error || '下载失败',
          completedAt: 0,
        }
      }
    }

    const announcement = latest && latest.version === appVersion && latest.notes.length &&
      state.announcedVersion !== latest.version
      ? {
          version: latest.version,
          publishedAt: latest.publishedAt,
          notes: [...latest.notes],
        }
      : null

    return {
      ok: true,
      current: appVersion,
      arch,
      platform,
      packaged,
      systemVersion,
      feedConfigured: !!feedUrl,
      feedUrl,
      feedError,
      channel: state.settings.channel,
      autoCheck: state.settings.autoCheck,
      available,
      // 用户点了「稍后」就不再打扰，但不影响设置页里继续显示。
      notify: available && !blocked && state.dismissedVersion !== latest.version,
      blocked,
      skipped: [...state.skipped],
      checkedAt: state.lastCheckAt,
      error: state.lastError,
      shouldCheck,
      // 更新目录里是否真的有清单；开发阶段没发布过就是 false。
      published: !!latest,
      latest: latest
        ? {
            version: latest.version,
            channel: latest.channel,
            publishedAt: latest.publishedAt,
            minSystemVersion: latest.minSystemVersion,
            notes: latest.notes,
            pageUrl: latest.pageUrl,
            downloadUrl: downloadEntry?.url || '',
            downloadSize: downloadEntry?.size || 0,
            downloadSha256: downloadEntry?.sha256 || '',
          }
        : null,
      download: downloadState,
      announcement,
    }
  }

  function safeDownloadName(entry, manifest) {
    let name = ''
    try {
      name = decodeURIComponent(path.basename(new URL(entry.url).pathname))
    } catch {
      name = ''
    }
    name = name.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '')
    if (!name) {
      const extension = platform === 'win32' ? 'exe' : 'dmg'
      const targetArch = platform === 'win32' ? 'x64' : arch
      name = `Stepframe-${manifest.version}-${targetArch}.${extension}`
    }
    return name
  }

  function pruneOldDownloads(keepVersion) {
    // 下载目录只保留当前要安装的这个版本，旧版本的目录和半截文件都清掉，
    // 避免 update 下载缓存随版本升级一直累积。
    const keep = String(keepVersion || '').trim()
    try {
      for (const entry of fs.readdirSync(downloadRoot, { withFileTypes: true })) {
        if (keep && entry.name === keep) continue
        fs.rmSync(path.join(downloadRoot, entry.name), { recursive: true, force: true })
      }
    } catch {
      // 目录还不存在或清理失败都不影响当前下载。
    }
  }

  /** 只保留一个待安装版本；运行期间被替换掉的旧版本不再参与启动清理。 */
  function cleanupDownloadCache(keepVersion) {
    const keep = String(keepVersion || '').trim()
    if (keepVersion) retiredVersion = ''
    pruneOldDownloads(keep)
  }

  function clearDownloads() {
    cleanupDownloadCache('')
  }

  function hasReadyFile(record) {
    if (!record || record.status !== 'ready') return false
    try {
      const filePath = path.join(downloadRoot, record.version, record.fileName)
      const stat = fs.statSync(filePath)
      return stat.isFile() && (!record.size || stat.size === record.size)
    } catch {
      return false
    }
  }

  function canStartDownload(state) {
    const latest = state.latest
    if (!latest || !availableFor(latest, state) || blockedFor(latest)) return false
    const entry = resolveDownload(latest)
    if (!entry?.sha256 || !entry?.size) return false
    if (activeDownload?.version === latest.version) return false
    if (hasReadyFile(state.download) && state.download.version === latest.version) return false
    if (state.download?.version === latest.version && state.download.status === 'error') return false
    return true
  }

  function shouldAutoDownload(state) {
    return autoDownload && canStartDownload(state)
  }

  function startDownload(manifest, { retry = false } = {}) {
    const latest = manifest || readState().latest
    if (!latest) return null
    if (compareVersions(latest.version, appVersion) <= 0) return null
    const entry = resolveDownload(latest)
    if (!entry) throw new Error('更新清单里没有适合这台电脑的安装包。')
    if (!entry.sha256 || !/^[a-f0-9]{64}$/i.test(entry.sha256)) {
      throw new Error('更新清单缺少有效的安装包校验值，已停止下载。')
    }
    if (!entry.size) throw new Error('更新清单缺少安装包大小，已停止下载。')
    if (activeDownload?.version === latest.version) return activeDownload
    if (activeDownload) {
      activeDownload.controller.abort()
      activeDownload = null
    }
    if (!retry) {
      const current = readState()
      if (current.download?.version === latest.version && hasReadyFile(current.download)) return null
      if (current.download?.version === latest.version && current.download.status === 'error') return null
    }
    cleanupDownloadCache(latest.version)
    const dir = path.join(downloadRoot, latest.version)
    fs.mkdirSync(dir, { recursive: true })
    const fileName = safeDownloadName(entry, latest)
    const targetPath = path.join(dir, fileName)
    const tempPath = `${targetPath}.part`
    try { fs.rmSync(tempPath, { force: true }) } catch { /* 忽略清理失败 */ }

    const controller = new AbortController()
    const task = {
      version: latest.version,
      fileName,
      targetPath,
      tempPath,
      url: entry.url,
      expectedSize: Number(entry.size) || 0,
      expectedSha256: entry.sha256.toLowerCase(),
      totalBytes: Number(entry.size) || 0,
      downloadedBytes: 0,
      controller,
    }
    activeDownload = task

    const savedBefore = readState()
    if (savedBefore.download?.version === latest.version) {
      savedBefore.download = null
      writeState(savedBefore)
    }

    const promise = (async () => {
      try {
        const response = await fetchImpl(entry.url, {
          redirect: 'follow',
          signal: controller.signal,
          headers: { Accept: 'application/octet-stream, */*' },
        })
        if (!response.ok) {
          const error = new Error(`下载安装包失败（HTTP ${response.status}）`)
          error.status = response.status
          throw error
        }
        if (!response.body) throw new Error('下载安装包失败：没有响应内容。')
        const headerLength = Number(response.headers?.get?.('content-length')) || 0
        if (!task.totalBytes) task.totalBytes = headerLength
        const hash = crypto.createHash('sha256')
        const meter = new Transform({
          transform(chunk, _encoding, callback) {
            if (controller.signal.aborted) {
              callback(new Error('已取消下载'))
              return
            }
            const buffer = Buffer.from(chunk)
            task.downloadedBytes += buffer.length
            if (task.expectedSize && task.downloadedBytes > task.expectedSize) {
              callback(new Error('安装包大小与清单不一致。'))
              return
            }
            hash.update(buffer)
            callback(null, buffer)
          },
        })
        await pipeline(Readable.fromWeb(response.body), meter, fs.createWriteStream(tempPath))
        if (controller.signal.aborted) throw new Error('已取消下载')
        const digest = hash.digest('hex')
        if (task.expectedSize && task.downloadedBytes !== task.expectedSize) {
          throw new Error(`安装包大小与清单不一致（期望 ${task.expectedSize}，实际 ${task.downloadedBytes}）。`)
        }
        if (digest !== task.expectedSha256) {
          throw new Error('安装包校验失败（SHA-256 不一致），请重试。')
        }
        try { fs.rmSync(targetPath, { force: true }) } catch { /* 忽略清理失败 */ }
        await fs.promises.rename(tempPath, targetPath)
        const current = readState()
        if (current.latest?.version === latest.version && !current.skipped.includes(latest.version)) {
          current.download = {
            version: latest.version,
            status: 'ready',
            fileName,
            size: task.downloadedBytes,
            sha256: digest,
            completedAt: now(),
            error: '',
          }
          writeState(current)
        }
        if (activeDownload === task) activeDownload = null
      } catch (error) {
        try { fs.rmSync(tempPath, { force: true }) } catch { /* 忽略清理失败 */ }
        if (activeDownload === task) activeDownload = null
        if (!controller.signal.aborted) {
          const current = readState()
          if (current.latest?.version === latest.version && !current.skipped.includes(latest.version)) {
            current.download = {
              version: latest.version,
              status: 'error',
              fileName,
              size: task.expectedSize,
              sha256: task.expectedSha256,
              completedAt: 0,
              error: String(error?.message || error || '下载失败'),
            }
            writeState(current)
          }
        }
      } finally {
        if (downloadTask === promise) downloadTask = null
      }
    })()
    downloadTask = promise
    return task
  }

  async function fetchText(url) {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: 'follow',
      headers: { 'Cache-Control': 'no-cache', Accept: 'application/json, text/plain, */*' },
    })
    if (!response.ok) {
      const error = new Error(`拉取 ${url} 失败（HTTP ${response.status}）`)
      error.status = response.status
      throw error
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > MANIFEST_LIMIT_BYTES) throw new Error('更新清单体积异常，已忽略。')
    return buffer
  }

  let inFlight = null

  async function check({ force = false } = {}) {
    if (inFlight) return inFlight
    inFlight = (async () => {
      const state = readState()
      let feed = ''
      try {
        feed = feedFor(state)
      } catch (error) {
        state.lastError = error.message
        state.lastAttemptAt = now()
        writeState(state)
        return { ...view(state), ok: false, error: error.message, code: 'bad-feed' }
      }
      if (!feed) {
        state.lastError = ''
        return {
          ...view(state),
          ok: false,
          code: 'no-feed',
          error: '还没有配置更新地址。发布前把地址填进设置里的「更新地址」即可。',
        }
      }
      if (!force && state.lastAttemptAt && now() - state.lastAttemptAt < 60_000 && !needsAnnouncementFetch(state)) {
        return view(state)
      }

      const selectedChannel = UPDATE_CHANNELS[state.settings.channel]
        ? state.settings.channel
        : 'stable'
      const selectedFile = UPDATE_CHANNELS[selectedChannel]
      // beta 通道尚未发布清单时回退到稳定版，避免旧版本里选过 beta 的用户卡在「没有发布版本」。
      const files = selectedFile === UPDATE_CHANNELS.stable
        ? [selectedFile]
        : [selectedFile, UPDATE_CHANNELS.stable]
      state.lastAttemptAt = now()
      try {
        let manifestBody = null
        let signatureBody = null
        let usedFile = selectedFile
        let lastError = null
        for (const fileName of files) {
          const manifestUrl = `${feed}/${fileName}`
          try {
            const result = await Promise.all([
              fetchText(manifestUrl),
              fetchText(`${manifestUrl}.sig`).catch(() => null),
            ])
            ;[manifestBody, signatureBody] = result
            usedFile = fileName
            break
          } catch (error) {
            lastError = error
            if (error?.status === 404 && fileName !== files[files.length - 1]) continue
            throw error
          }
        }
        if (!manifestBody) throw lastError || new Error('更新目录里还没有发布版本。')
        if (usedFile === UPDATE_CHANNELS.stable && selectedChannel !== 'stable') {
          state.settings.channel = 'stable'
        }
        if (publicKey) {
          const signature = signatureBody ? signatureBody.toString('utf8') : ''
          if (!verifyManifestSignature(manifestBody, signature, publicKey)) {
            const error = new Error('更新清单签名校验失败，已停止更新检查。')
            error.code = 'bad-signature'
            throw error
          }
        } else if (!allowUnsigned) {
          const error = new Error('更新清单没有可用的公钥，无法校验来源。')
          error.code = 'bad-signature'
          throw error
        }
        const manifest = parseManifest(manifestBody.toString('utf8'))
        state.latest = manifest
        state.lastError = ''
        state.lastCheckAt = now()
        // 新版本出现时，上一次的「稍后」不再沿用。
        if (state.dismissedVersion && state.dismissedVersion !== manifest.version) {
          state.dismissedVersion = ''
        }
        // 已经升级到清单里的版本：旧安装包缓存不再需要，顺手清掉释放空间。
        if (compareVersions(manifest.version, appVersion) <= 0) {
          cancelActiveDownload()
          state.download = null
          clearDownloads()
        } else if (!activeDownload?.version || activeDownload.version !== manifest.version) {
          // 有了更新的目标版本后，上一版下载的安装包/残留文件也一起清掉，只保留待安装版本。
          if (state.download?.version !== manifest.version) {
            retiredVersion = state.download?.version || ''
            state.download = null
          }
          cleanupDownloadCache(activeDownload?.version || manifest.version)
        }
        writeState(state)
        if (shouldAutoDownload(state)) {
          try {
            startDownload(manifest)
          } catch (error) {
            state.download = {
              version: manifest.version,
              status: 'error',
              fileName: '',
              size: resolveDownload(manifest)?.size || 0,
              sha256: resolveDownload(manifest)?.sha256 || '',
              completedAt: 0,
              error: String(error?.message || error || '下载失败'),
            }
            writeState(state)
          }
        }
        return view(state)
      } catch (error) {
        // 目录里还没有清单（开发阶段很常见）：不当成故障，安静地等一下次。
        if (error?.status === 404) {
          state.latest = null
          state.lastError = ''
          state.lastCheckAt = now()
          writeState(state)
          return { ...view(state), code: 'no-manifest' }
        }
        // 签名/公钥不对时把旧清单也清掉，避免继续展示来源不可信的结果。
        if (error?.code === 'bad-signature') state.latest = null
        state.lastError = error.message || '检查更新失败'
        writeState(state)
        return { ...view(state), ok: false, error: state.lastError, code: 'check-failed' }
      }
    })().finally(() => {
      inFlight = null
    })
    return inFlight
  }

  function cancelActiveDownload(version = '') {
    if (!activeDownload) return
    if (version && activeDownload.version !== version) return
    activeDownload.controller.abort()
    activeDownload = null
  }

  function updateSettings(payload = {}) {
    const state = readState()
    const prevFeed = state.settings.feedUrl
    const prevChannel = state.settings.channel
    if (typeof payload.feedUrl === 'string') {
      const value = payload.feedUrl.trim()
      state.settings.feedUrl = value ? normalizeFeed(value) : ''
    }
    if (UPDATE_CHANNELS[payload.channel]) state.settings.channel = payload.channel
    if (typeof payload.autoCheck === 'boolean') state.settings.autoCheck = payload.autoCheck
    const sourceChanged = state.settings.feedUrl !== prevFeed || state.settings.channel !== prevChannel
    if (sourceChanged) {
      // 地址或通道变了，旧的检查结果与下载都不再可信。
      cancelActiveDownload()
      state.latest = null
      state.lastError = ''
      state.lastCheckAt = 0
      state.lastAttemptAt = 0
      state.dismissedVersion = ''
      state.download = null
    }
    writeState(state)
    return view(state)
  }

  function skip(version) {
    const state = readState()
    const value = String(version || '').trim()
    if (value && !state.skipped.includes(value)) {
      state.skipped = [...state.skipped, value].slice(-50)
      if (state.download?.version === value) state.download = null
      cancelActiveDownload(value)
      try { fs.rmSync(path.join(downloadRoot, value), { recursive: true, force: true }) } catch { /* 忽略清理失败 */ }
      writeState(state)
    }
    return view(state)
  }

  function unskip(version) {
    const state = readState()
    const value = String(version || '').trim()
    state.skipped = state.skipped.filter((item) => item !== value)
    if (state.dismissedVersion === value) state.dismissedVersion = ''
    writeState(state)
    return view(state)
  }

  function dismiss(version) {
    const state = readState()
    state.dismissedVersion = String(version || '').trim()
    writeState(state)
    return view(state)
  }

  function ackAnnouncement(version) {
    const state = readState()
    const value = String(version || '').trim()
    if (value && (value === appVersion || state.latest?.version === value)) {
      state.announcedVersion = value
      writeState(state)
    }
    return view(state)
  }

  function download({ force = false } = {}) {
    const state = readState()
    const latest = state.latest
    if (!latest) {
      return { ...view(state), ok: false, error: '还没有可用的更新清单。', code: 'no-manifest' }
    }
    if (compareVersions(latest.version, appVersion) <= 0) {
      return { ...view(state), ok: false, error: '当前已经是最新版本。', code: 'not-available' }
    }
    if (state.skipped.includes(latest.version)) {
      return { ...view(state), ok: false, error: '这个版本已被跳过。', code: 'skipped' }
    }
    if (blockedFor(latest)) {
      return { ...view(state), ok: false, error: '当前系统版本不满足更新要求。', code: 'blocked' }
    }
    try {
      if (force) {
        const alreadyReady = hasReadyFile(state.download) && state.download.version === latest.version
        if (!alreadyReady && activeDownload?.version !== latest.version) {
          startDownload(latest, { retry: true })
        }
      } else if (canStartDownload(state)) {
        // 手动点「下载更新」不受 autoDownload 开关限制。
        startDownload(latest)
      }
    } catch (error) {
      const message = String(error?.message || error || '下载失败')
      const current = readState()
      current.download = {
        version: latest.version,
        status: 'error',
        fileName: '',
        size: resolveDownload(latest)?.size || 0,
        sha256: resolveDownload(latest)?.sha256 || '',
        completedAt: 0,
        error: message,
      }
      writeState(current)
      return { ...view(current), ok: false, error: message, code: 'download-failed' }
    }
    return view(readState())
  }

  /** 返回已校验、可交给桌面端安装的安装包；只允许当前清单版本。 */
  function downloadArtifact() {
    const state = readState()
    const latest = state.latest
    const saved = state.download
    if (!latest || !saved || saved.status !== 'ready' || saved.version !== latest.version) {
      throw new Error('更新安装包还没有下载完成。')
    }
    if (compareVersions(latest.version, appVersion) <= 0) {
      throw new Error('当前已经是最新版本。')
    }
    if (state.skipped.includes(latest.version)) {
      throw new Error('这个版本已被跳过。')
    }
    const entry = resolveDownload(latest)
    if (!entry) throw new Error('更新清单里没有适合这台电脑的安装包。')
    if (!saved.fileName || !hasReadyFile(saved)) {
      throw new Error('更新安装包不存在或已损坏，请重新下载。')
    }
    const dir = path.resolve(downloadRoot, latest.version)
    const filePath = path.resolve(dir, saved.fileName)
    if (!filePath.startsWith(dir + path.sep)) throw new Error('更新安装包路径不合法。')
    if (entry.size && fs.statSync(filePath).size !== entry.size) {
      throw new Error('更新安装包大小与清单不一致，请重新下载。')
    }
    if (entry.sha256 && saved.sha256 !== entry.sha256) {
      throw new Error('更新安装包校验信息与清单不一致，请重新下载。')
    }
    return {
      version: latest.version,
      filePath,
      fileName: saved.fileName,
      size: entry.size || saved.size,
      sha256: entry.sha256 || saved.sha256,
    }
  }

  // 清理上次运行中断留下的 .part / 旧版本目录等残留；启动时只保留当前待安装版本。
  function cleanupStaleDownloads() {
    const state = readState()
    const latest = state.latest
    let keep = ''
    const stateReady =
      state.download && compareVersions(state.download.version, appVersion) > 0 ? state.download.version : ''
    if (retiredVersion && stateReady === retiredVersion) {
      keep = stateReady
    } else if (latest && compareVersions(latest.version, appVersion) > 0) {
      keep = latest.version
    } else if (stateReady) {
      keep = stateReady
    } else if (state.download && compareVersions(state.download.version, appVersion) === 0) {
      // 已经在本机升级到这个版本：上一次运行中断留下的旧安装包也不需要了。
      keep = state.download.version
    }
    pruneOldDownloads(keep)
  }
  cleanupStaleDownloads()

  return {
    state: () => view(readState()),
    check,
    updateSettings,
    skip,
    unskip,
    dismiss,
    ackAnnouncement,
    download,
    downloadArtifact,
    waitForDownload: () => downloadTask || Promise.resolve(),
    systemVersion,
  }
}

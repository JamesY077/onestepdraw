/**
 * 版本更新检查（/local/updates）。
 *
 * 只做「检查 → 提示 → 打开下载页」，不在应用内替换安装包：
 * 用户点「去下载」时交给系统浏览器，安装仍是拖进「应用程序」这一套，
 * 和现在的分发方式一致，也不需要 Developer ID 才能生效。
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
  now = () => Date.now(),
} = {}) {
  if (!appVersion) throw new Error('createUpdateService 需要 appVersion')
  const stateFile = path.join(dataDir, 'generated', 'updates', 'state.json')

  const emptyState = () => ({
    settings: { feedUrl: '', channel: 'stable', autoCheck: true },
    skipped: [],
    dismissedVersion: '',
    lastAttemptAt: 0,
    lastCheckAt: 0,
    lastError: '',
    latest: null,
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
    state.lastAttemptAt = Number(saved.lastAttemptAt) || 0
    state.lastCheckAt = Number(saved.lastCheckAt) || 0
    state.lastError = typeof saved.lastError === 'string' ? saved.lastError : ''
    state.latest = saved.latest && typeof saved.latest === 'object' ? saved.latest : null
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

  function view(state) {
    let feedUrl = ''
    let feedError = ''
    try {
      feedUrl = feedFor(state)
    } catch (error) {
      feedError = error.message
    }
    const latest = state.latest
    const available = !!latest && compareVersions(latest.version, appVersion) > 0 &&
      !state.skipped.includes(latest.version)
    // minSystemVersion 目前只约束 macOS；Windows 的具体系统要求写进清单备注即可。
    const blocked = !!(platform === 'darwin' && latest && latest.minSystemVersion &&
      compareVersions(systemVersion, latest.minSystemVersion) < 0)
    const download = latest ? resolveDownload(latest) : null
    const since = state.lastCheckAt || 0
    const sinceAttempt = state.lastAttemptAt || 0
    // 成功过就按常规间隔；失败后 15 分钟内不再打扰。
    const gap = now() - (state.lastError ? sinceAttempt : since)
    const wait = state.lastError ? ERROR_RETRY_MS : intervalMs
    const shouldCheck = state.settings.autoCheck && !!feedUrl && gap > wait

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
            downloadUrl: download?.url || '',
            downloadSize: download?.size || 0,
            downloadSha256: download?.sha256 || '',
          }
        : null,
    }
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
      if (!force && state.lastAttemptAt && now() - state.lastAttemptAt < 60_000) {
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
        writeState(state)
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

  function updateSettings(payload = {}) {
    const state = readState()
    if (typeof payload.feedUrl === 'string') {
      const value = payload.feedUrl.trim()
      state.settings.feedUrl = value ? normalizeFeed(value) : ''
    }
    if (UPDATE_CHANNELS[payload.channel]) state.settings.channel = payload.channel
    if (typeof payload.autoCheck === 'boolean') state.settings.autoCheck = payload.autoCheck
    // 地址或通道变了，旧的检查结果不再可信。
    state.latest = null
    state.lastError = ''
    state.lastCheckAt = 0
    state.lastAttemptAt = 0
    state.dismissedVersion = ''
    writeState(state)
    return view(state)
  }

  function skip(version) {
    const state = readState()
    const value = String(version || '').trim()
    if (value && !state.skipped.includes(value)) {
      state.skipped = [...state.skipped, value].slice(-50)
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

  return {
    state: () => view(readState()),
    check,
    updateSettings,
    skip,
    unskip,
    dismiss,
    systemVersion,
  }
}

/**
 * 网页读取本地服务（/local/web）。
 *
 * 内置对话 Agent 需要能直接分析用户给出的网址：
 *   - web_fetch：服务端 HTTP 抓取，提取标题、描述、正文与链接（静态页面，快）
 *   - browser_open：内置无头 Chromium 打开页面，等 JS 渲染后再提取（动态页面）
 *
 * 只读、不落盘、不花钱；只允许访问公网 http/https，默认拦截本机与内网地址，
 * 避免把本地服务变成访问内网的代理。测试可用 STEPFRAME_WEB_ALLOW_PRIVATE=1
 * 放开本地 mock 地址。
 */
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import dns from 'node:dns/promises'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { bundledBrowserPath, bundledToolPath, motionRenderEnvironment } from './motion.mjs'

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 20000
const MAX_REDIRECTS = 5
const BODY_LIMIT_BYTES = 64 * 1024
const DEFAULT_MAX_CHARS = 8000
const MAX_CHARS = 20000
const MIN_MAX_CHARS = 200
const BROWSER_NAV_TIMEOUT_MS = 25000
const BROWSER_MAX_WAIT_MS = 8000
const MAX_LINKS = 60
const VIDEO_MAX_BYTES = 160 * 1024 * 1024
const VIDEO_DOWNLOAD_TIMEOUT_MS = 120_000
const VIDEO_DEFAULT_FRAMES = 6
const VIDEO_MAX_FRAMES = 12
const VIDEO_FRAME_MAX_SIDE = 960
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export class WebError extends Error {
  constructor(code, message, fix = '', details = {}) {
    super(message)
    this.name = 'WebError'
    this.code = code
    this.fix = fix
    this.details = details
  }
}

function allowPrivateNetwork() {
  return process.env.STEPFRAME_WEB_ALLOW_PRIVATE === '1'
}

function stripBrackets(hostname) {
  return String(hostname || '').replace(/^\[|\]$/g, '').trim().toLowerCase().replace(/\.$/, '')
}

function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true
  const [a, b, c] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 0 && c === 0) return true
  if (a === 192 && b === 0 && c === 2) return true
  if (a === 192 && b === 168) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a === 198 && b === 51 && c === 100) return true
  if (a === 203 && b === 0 && c === 113) return true
  if (a >= 224) return true
  return false
}

function isPrivateIPv6(ip) {
  const value = stripBrackets(ip)
  if (value === '::' || value === '::1') return true
  if (/^f[cd][0-9a-f]{0,2}:/i.test(value)) return true
  if (/^fe[89ab][0-9a-f]?:/i.test(value)) return true
  if (/^ff[0-9a-f]{0,2}:/i.test(value)) return true
  const mapped = value.match(/^::ffff:(.+)$/i)
  if (mapped) {
    const tail = mapped[1]
    if (net.isIPv4(tail)) return isPrivateIPv4(tail)
    const hex = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i)
    if (hex) {
      const high = parseInt(hex[1], 16)
      const low = parseInt(hex[2], 16)
      const ipv4 = [high >> 8, high & 255, low >> 8, low & 255].join('.')
      return isPrivateIPv4(ipv4)
    }
  }
  return false
}

export function isPrivateIp(address) {
  const value = stripBrackets(address)
  const version = net.isIP(value)
  if (version === 4) return isPrivateIPv4(value)
  if (version === 6) return isPrivateIPv6(value)
  return false
}

function isPrivateHostname(hostname) {
  const host = stripBrackets(hostname)
  if (!host) return true
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa')) return true
  if (host === 'metadata.google.internal') return true
  if (net.isIP(host)) return isPrivateIp(host)
  return false
}

/** 校验并规范化用户/模型给的网址；默认拒绝本机、内网与非 http(s) 协议。 */
export function validateUrl(raw, { allowPrivate = allowPrivateNetwork() } = {}) {
  let input = String(raw || '').trim()
  if (!input) {
    throw new WebError('E_WEB_URL', '缺少网址。', '请传入完整的 http/https 网址，例如 https://example.com。')
  }
  if (input.length > 4096) {
    throw new WebError('E_WEB_URL', '网址过长。', '只传需要分析的页面地址，不要附带整段文本。')
  }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(input)) input = `https://${input}`
  let url
  try {
    url = new URL(input)
  } catch {
    throw new WebError('E_WEB_URL', `网址格式不正确：${input.slice(0, 120)}`, '请传入完整的 http/https 网址。')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new WebError('E_WEB_URL', `只支持 http/https 网址，收到 ${url.protocol}`, '请改传公开网页地址。')
  }
  if (url.username || url.password) {
    throw new WebError('E_WEB_URL', '不支持带账号密码的网址。', '请去掉网址里的用户名和密码后重试。')
  }
  if (!url.hostname) {
    throw new WebError('E_WEB_URL', '网址缺少域名。', '请传入完整的 http/https 网址。')
  }
  if (!allowPrivate && isPrivateHostname(url.hostname)) {
    throw new WebError(
      'E_WEB_BLOCKED',
      `已拒绝访问本机或内网地址：${stripBrackets(url.hostname)}`,
      '只允许抓取公网 http/https 页面。',
    )
  }
  return url
}

async function ensurePublicHost(url, cache) {
  if (allowPrivateNetwork()) return
  const host = stripBrackets(url.hostname)
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new WebError('E_WEB_BLOCKED', `已拒绝访问本机或内网地址：${host}`, '只允许抓取公网 http/https 页面。')
    }
    return
  }
  if (cache?.has(host)) {
    const cached = cache.get(host)
    if (cached) throw cached
    return
  }
  let records
  try {
    records = await dns.lookup(host, { all: true, verbatim: true })
  } catch {
    const error = new WebError(
      'E_WEB_DNS',
      `无法解析域名：${host}`,
      '检查网址拼写和网络连接；或换一个可访问的公开页面。',
    )
    cache?.set(host, error)
    throw error
  }
  if (!records.length) {
    const error = new WebError('E_WEB_DNS', `无法解析域名：${host}`, '检查网址拼写后重试。')
    cache?.set(host, error)
    throw error
  }
  if (records.some((record) => isPrivateIp(record.address))) {
    const error = new WebError(
      'E_WEB_BLOCKED',
      `域名 ${host} 解析到本机或内网地址，已拒绝访问。`,
      '只允许抓取公网 http/https 页面。',
    )
    cache?.set(host, error)
    throw error
  }
  cache?.set(host, null)
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  laquo: '«', raquo: '»', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™',
  times: '×', divide: '÷', deg: '°', euro: '€', pound: '£', yen: '¥', cent: '¢',
  sect: '§', para: '¶', plusmn: '±', frac12: '½', frac14: '¼', frac34: '¾',
}

export function decodeHtmlEntities(text) {
  return String(text || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, entity) => {
    const lower = entity.toLowerCase()
    if (lower.startsWith('#x')) {
      const code = parseInt(lower.slice(2), 16)
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code) } catch { return match }
      }
      return match
    }
    if (lower.startsWith('#')) {
      const code = parseInt(lower.slice(1), 10)
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code) } catch { return match }
      }
      return match
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, lower) ? ENTITIES[lower] : match
  })
}

function collapseText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function parseAttributes(tag) {
  const attrs = {}
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
  let match
  while ((match = attrRegex.exec(tag))) {
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? ''
  }
  return attrs
}

/** HTML 转纯文本：保留标题/段落层级线索，去掉脚本、样式、注释等噪音。 */
export function htmlToText(html) {
  let text = String(html || '')
  text = text
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|canvas|iframe|object|embed|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_match, level, inner) => {
      const heading = collapseText(decodeHtmlEntities(inner.replace(/<[^>]+>/g, ' ')))
      return heading ? `\n\n${'#'.repeat(Number(level))} ${heading}\n\n` : '\n\n'
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|main|header|footer|aside|nav|li|tr|td|th|blockquote|pre|table|ul|ol|dl|dt|dd|figure|figcaption)\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(p|div|section|article|main|header|footer|tr|blockquote|pre|table|ul|ol)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  return collapseText(decodeHtmlEntities(text))
}

function decodeBody(buffer, contentType) {
  const sniff = buffer.subarray(0, 4096).toString('latin1')
  const headerCharset = String(contentType || '').match(/charset\s*=\s*["']?([^;"'\s]+)/i)?.[1] || ''
  const metaCharset =
    sniff.match(/<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_-]+)/i)?.[1] ||
    sniff.match(/<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([a-z0-9_-]+)/i)?.[1] ||
    ''
  const rawCharset = (headerCharset || metaCharset || 'utf-8').toLowerCase()
  const charset = /^(gb2312|gbk|gb_2312-80)$/.test(rawCharset) ? 'gb18030' : rawCharset
  try {
    return new TextDecoder(charset).decode(buffer)
  } catch {
    return new TextDecoder('utf-8').decode(buffer)
  }
}

function extractLinks(html, baseUrl) {
  const links = []
  const seen = new Set()
  const regex = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi
  let match
  while ((match = regex.exec(html)) && links.length < MAX_LINKS) {
    const attrs = parseAttributes(match[1])
    const href = String(attrs.href || '').trim()
    if (!href || href.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(href)) continue
    let resolved
    try {
      resolved = new URL(href, baseUrl)
    } catch {
      continue
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue
    resolved.hash = ''
    const url = resolved.href
    if (seen.has(url)) continue
    seen.add(url)
    const label = collapseText(decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' '))).slice(0, 140)
    links.push({ text: label || url, url })
  }
  return links
}

export function extractReadablePage(html, finalUrl = '') {
  const titleMatch = String(html || '').match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)
  let title = collapseText(decodeHtmlEntities(titleMatch?.[1] || ''))
  let description = ''
  const metaRegex = /<meta\b[^>]*>/gi
  let metaMatch
  while ((metaMatch = metaRegex.exec(String(html || '')))) {
    const attrs = parseAttributes(metaMatch[0])
    const key = String(attrs.name || attrs.property || '').toLowerCase()
    if (!description && ['description', 'og:description', 'twitter:description'].includes(key)) {
      description = collapseText(decodeHtmlEntities(attrs.content || ''))
    }
    if (!title && ['og:title', 'twitter:title'].includes(key)) {
      title = collapseText(decodeHtmlEntities(attrs.content || ''))
    }
  }
  const bodyMatch = String(html || '').match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i)
  const text = htmlToText(bodyMatch?.[1] || html || '')
  const links = finalUrl ? extractLinks(html, finalUrl) : []
  return { title, description, text, links }
}

function clampMaxChars(value) {
  return Math.max(MIN_MAX_CHARS, Math.min(MAX_CHARS, Number(value) || DEFAULT_MAX_CHARS))
}

function clipText(text, maxChars) {
  const normalized = collapseText(text)
  if (normalized.length <= maxChars) {
    return { text: normalized, truncated: false, total: normalized.length }
  }
  return {
    text: `${normalized.slice(0, maxChars)}\n\n…（内容已截断，全文共 ${normalized.length} 字；可提高 maxChars、用 selector 只取目标区域，或继续读取相关子页面）`,
    truncated: true,
    total: normalized.length,
  }
}

async function readLimitedBody(response, limit) {
  if (!response.body) return Buffer.from(await response.arrayBuffer())
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > limit) {
        await reader.cancel().catch(() => {})
        throw new WebError(
          'E_WEB_TOO_LARGE',
          `网页内容超过 ${Math.round(limit / 1024 / 1024 * 10) / 10}MB 上限。`,
          '换内容较短的公开页面，或在浏览器工具里用 selector 只读取需要的区域。',
        )
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock?.()
  }
  return Buffer.concat(chunks)
}

function isSupportedContentType(mime) {
  if (!mime) return true
  if (mime.startsWith('text/')) return true
  return [
    'application/xhtml+xml',
    'application/xml',
    'application/json',
    'application/ld+json',
    'application/rss+xml',
    'application/atom+xml',
  ].includes(mime)
}

export async function fetchPage(rawUrl, { maxChars } = {}) {
  const limit = clampMaxChars(maxChars)
  let current = validateUrl(rawUrl)
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  let response = null
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await ensurePublicHost(current)
    try {
      response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.5',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      })
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new WebError('E_WEB_TIMEOUT', `抓取超时（${Math.round(REQUEST_TIMEOUT_MS / 1000)} 秒）。`, '稍后重试，或换一个更轻量的页面。')
      }
      throw new WebError('E_WEB_NETWORK', `网页抓取失败：${error?.message || error}`, '检查网络连接与网址后重试。')
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      if (!location) break
      if (hop === MAX_REDIRECTS) {
        throw new WebError('E_WEB_REDIRECT', '网页重定向次数过多。', '请直接传入最终页面网址。')
      }
      current = validateUrl(new URL(location, current).href)
      continue
    }
    break
  }
  if (!response) {
    throw new WebError('E_WEB_NETWORK', '网页没有响应。', '检查网址与网络连接后重试。')
  }
  if (response.status >= 400) {
    throw new WebError(
      'E_WEB_HTTP',
      `网页返回 HTTP ${response.status}。`,
      response.status === 403 || response.status === 401
        ? '页面可能需要登录或拒绝自动访问；可改用 browser_open 再试，或换公开页面。'
        : '确认网址是否正确；404 页面不存在，5xx 可稍后重试。',
    )
  }
  const contentType = response.headers.get('content-type') || ''
  const mime = contentType.split(';')[0].trim().toLowerCase()
  if (!isSupportedContentType(mime)) {
    throw new WebError(
      'E_WEB_UNSUPPORTED',
      `暂不支持直接解析该网页类型：${mime}`,
      '目前只支持 HTML/文本/JSON 页面；PDF、图片、音视频请换公开文字页面。',
    )
  }
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > MAX_RESPONSE_BYTES) {
    throw new WebError(
      'E_WEB_TOO_LARGE',
      `网页内容超过 ${Math.round(MAX_RESPONSE_BYTES / 1024 / 1024 * 10) / 10}MB 上限。`,
      '换内容较短的公开页面。',
    )
  }
  const buffer = await readLimitedBody(response, MAX_RESPONSE_BYTES)
  if (buffer.includes(0)) {
    throw new WebError('E_WEB_UNSUPPORTED', '网页返回了二进制内容，无法按文本读取。', '请换公开文字页面。')
  }
  const decoded = decodeBody(buffer, contentType)
  const isHtml = mime === 'text/html' || mime === 'application/xhtml+xml' || /^\s*<(!doctype|html|head|body)\b/i.test(decoded)
  const page = isHtml
    ? extractReadablePage(decoded, current.href)
    : {
        title: '',
        description: '',
        text: collapseText(decoded),
        links: [],
      }
  const clipped = clipText(page.text, limit)
  return {
    ok: true,
    source: 'web_fetch',
    url: String(rawUrl || '').trim(),
    finalUrl: current.href,
    status: response.status,
    contentType: mime || 'text/plain',
    title: page.title,
    description: page.description,
    ...clipped,
    links: page.links,
    fetchedAt: new Date().toISOString(),
  }
}


/** 从页面 HTML 里找可直接下载的视频地址（og:video / video / source / JSON-LD）。 */
export function extractVideoCandidates(html, baseUrl = '') {
  const source = String(html || '')
  const found = []
  const add = (raw) => {
    const value = decodeHtmlEntities(String(raw || '').trim())
    if (!value || /^(data|blob|javascript):/i.test(value)) return
    let resolved
    try {
      resolved = new URL(value, baseUrl)
    } catch {
      return
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return
    resolved.hash = ''
    if (!found.includes(resolved.href)) found.push(resolved.href)
  }
  const metaRegex = /<meta\b[^>]*>/gi
  let metaMatch
  while ((metaMatch = metaRegex.exec(source))) {
    const attrs = parseAttributes(metaMatch[0])
    const key = String(attrs.property || attrs.name || '').toLowerCase()
    if (['og:video', 'og:video:url', 'og:video:secure_url', 'twitter:player:stream'].includes(key)) {
      add(attrs.content)
    }
  }
  const tagRegex = /<(video|source)\b([^>]*)>/gi
  let tagMatch
  while ((tagMatch = tagRegex.exec(source))) {
    const attrs = parseAttributes(tagMatch[2] || '')
    add(attrs.src)
    add(attrs['data-src'])
  }
  const jsonRegex = /"contentUrl"\s*:\s*"((?:[^"\\]|\\.)+)"/gi
  let jsonMatch
  while ((jsonMatch = jsonRegex.exec(source))) {
    try { add(JSON.parse(`"${jsonMatch[1]}"`)) } catch { /* 忽略坏转义 */ }
  }
  return found
}

function ffprobeBinary() {
  const env = motionRenderEnvironment()
  if (env?.HYPERFRAMES_FFPROBE_PATH) return env.HYPERFRAMES_FFPROBE_PATH
  const bundled = bundledToolPath('ffprobe')
  if (bundled) return bundled
  return ['/opt/homebrew/bin/ffprobe', '/usr/local/bin/ffprobe'].find((file) => fs.existsSync(file)) || 'ffprobe'
}

function ffmpegBinary() {
  const env = motionRenderEnvironment()
  if (env?.HYPERFRAMES_FFMPEG_PATH) return env.HYPERFRAMES_FFMPEG_PATH
  const bundled = bundledToolPath('ffmpeg')
  if (bundled) return bundled
  return ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find((file) => fs.existsSync(file)) || 'ffmpeg'
}

function probeVideoSync(file) {
  const result = spawnSync(
    ffprobeBinary(),
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { encoding: 'utf8', timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
  )
  if (result.error) throw new WebError('E_VIDEO_RUNTIME', `无法执行 ffprobe：${result.error.message}`, '确认本机 ffmpeg 运行时完整后重试。')
  let data
  try { data = JSON.parse(result.stdout || '{}') } catch { data = {} }
  const video = (data.streams || []).find((stream) => stream.codec_type === 'video')
  if (!video) throw new WebError('E_VIDEO_UNSUPPORTED', '下载的文件没有视频画面，无法作为参考视频分析。', '请改传 mp4 / webm / mov 等视频链接。')
  const duration = Number(data.format?.duration) || Number(video.duration) || 0
  const [num, den] = String(video.avg_frame_rate || video.r_frame_rate || '').split('/')
  const fps = Number(num) / (Number(den) || 1)
  return {
    width: Number(video.width) || 0,
    height: Number(video.height) || 0,
    codec: String(video.codec_name || ''),
    duration: Math.round(duration * 1000) / 1000,
    fps: Number.isFinite(fps) ? Math.round(fps * 100) / 100 : 0,
    hasAudio: (data.streams || []).some((stream) => stream.codec_type === 'audio'),
  }
}

function extractVideoFrame(file, timeSec) {
  const result = spawnSync(
    ffmpegBinary(),
    [
      '-v', 'error',
      '-ss', String(Math.max(0, timeSec)),
      '-i', file,
      '-frames:v', '1',
      '-vf', `scale='min(${VIDEO_FRAME_MAX_SIDE},iw)':-2`,
      '-q:v', '4',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      'pipe:1',
    ],
    { maxBuffer: 6 * 1024 * 1024, timeout: 25_000 },
  )
  if (result.status !== 0 || !result.stdout?.length) return null
  return Buffer.from(result.stdout)
}

function sampleVideoColor(file, timeSec) {
  const result = spawnSync(
    ffmpegBinary(),
    [
      '-v', 'error',
      '-ss', String(Math.max(0, timeSec)),
      '-i', file,
      '-frames:v', '1',
      '-vf', 'scale=1:1:flags=area',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      '-',
    ],
    { maxBuffer: 1024, timeout: 15_000 },
  )
  if (result.status !== 0 || result.stdout?.length < 3) return ''
  const rgb = result.stdout
  return `#${[rgb[0], rgb[1], rgb[2]].map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

async function readBufferLimited(response, limit, label = '内容') {
  if (!response.body) return Buffer.from(await response.arrayBuffer())
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > limit) {
        await reader.cancel().catch(() => {})
        throw new WebError(
          'E_WEB_TOO_LARGE',
          `${label}超过 ${Math.round(limit / 1024 / 1024)}MB 上限。`,
          '换一个更短/更小的参考视频，或截取关键片段后再粘贴链接。',
        )
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock?.()
  }
  return Buffer.concat(chunks)
}

async function fetchFollow(rawUrl, { accept, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  let current = validateUrl(rawUrl)
  const signal = AbortSignal.timeout(timeoutMs)
  let response = null
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await ensurePublicHost(current)
    try {
      response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: accept || '*/*',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      })
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new WebError('E_WEB_TIMEOUT', `请求超时（${Math.round(timeoutMs / 1000)} 秒）。`, '稍后重试，或换一个更轻量的链接。')
      }
      throw new WebError('E_WEB_NETWORK', `连接失败：${error?.message || error}`, '检查网络连接与网址后重试。')
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      if (!location) break
      if (hop === MAX_REDIRECTS) {
        throw new WebError('E_WEB_REDIRECT', '链接重定向次数过多。', '请直接传入最终页面或视频地址。')
      }
      current = validateUrl(new URL(location, current).href)
      response.body?.cancel?.().catch(() => {})
      continue
    }
    break
  }
  if (!response) throw new WebError('E_WEB_NETWORK', '链接没有响应。', '检查网址与网络连接后重试。')
  if (response.status >= 400) {
    throw new WebError(
      'E_WEB_HTTP',
      `链接返回 HTTP ${response.status}。`,
      response.status === 403 || response.status === 401
        ? '该资源可能需要登录或拒绝自动访问；可换公开可下载的视频链接，或改用浏览器工具查看页面信息。'
        : '确认网址是否正确；404 可检查链接是否过期，5xx 可稍后重试。',
    )
  }
  return { response, finalUrl: current.href }
}

/**
 * 参考视频链接分析：直接视频地址，或含 og:video / <video> 的公开页面。
 * 下载到临时文件后用 ffprobe 读时长/画幅，再用 ffmpeg 抽帧并输出可查看的图片。
 * includeImages=true 时额外返回 frames[].dataUrl 与 images（data URL），供内置多模态模型直接看图。
 */
export async function inspectVideo(rawUrl, {
  frames,
  includeImages = false,
  generatedDir = '',
} = {}) {
  const originalUrl = String(rawUrl || '').trim()
  let { response, finalUrl } = await fetchFollow(originalUrl, {
    accept: 'video/*,text/html,application/xhtml+xml,*/*;q=0.8',
    timeoutMs: REQUEST_TIMEOUT_MS,
  })
  let contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  let pageTitle = ''
  let pageDescription = ''

  const isHtml = contentType === 'text/html' || contentType === 'application/xhtml+xml'
  const isText = contentType.startsWith('text/') || ['application/json', 'application/xml'].includes(contentType)
  if (isHtml || isText) {
    const buffer = await readBufferLimited(response, MAX_RESPONSE_BYTES, '页面内容')
    const html = decodeBody(buffer, contentType)
    const page = isHtml
      ? extractReadablePage(html, finalUrl)
      : { title: '', description: '', text: collapseText(html) }
    const candidates = isHtml ? extractVideoCandidates(html, finalUrl) : []
    if (!candidates.length) {
      throw new WebError(
        'E_WEB_NO_VIDEO',
        '这个页面里没有可直接下载的视频地址（可能需要登录、动态加载或平台保护）。',
        '可改用 web_fetch / browser_open 读取页面信息与标题；若能拿到直接视频地址（mp4/webm/mov 或页面里的 og:video 链接），再粘贴视频链接分析。',
        {
          pageUrl: finalUrl,
          title: page.title,
          description: page.description,
          excerpt: clipText(page.text, 1200).text,
        },
      )
    }
    pageTitle = page.title || ''
    pageDescription = page.description || ''
    const next = await fetchFollow(candidates[0], {
      accept: 'video/*,*/*;q=0.8',
      timeoutMs: REQUEST_TIMEOUT_MS,
    })
    response = next.response
    finalUrl = next.finalUrl
    contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (contentType.startsWith('text/')) {
      throw new WebError(
        'E_WEB_NO_VIDEO',
        '页面里的视频地址返回的不是视频文件。',
        '该平台视频可能需要登录或分片加载；请换公开可直接播放的 mp4/webm 视频链接。',
      )
    }
  }

  const looksLikeVideo = contentType.startsWith('video/') ||
    ['application/octet-stream', 'binary/octet-stream', 'application/mp4'].includes(contentType) ||
    /\.(?:mp4|webm|mov|m4v|mkv)(?:$|\?)/i.test(new URL(finalUrl).pathname)
  if (contentType && !looksLikeVideo) {
    throw new WebError(
      'E_VIDEO_UNSUPPORTED',
      `链接返回的不是可分析的视频或网页：${contentType}`,
      '请粘贴直接视频地址（mp4/webm/mov）或包含视频的公开页面链接。',
    )
  }

  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > VIDEO_MAX_BYTES) {
    throw new WebError(
      'E_WEB_TOO_LARGE',
      `参考视频超过 ${Math.round(VIDEO_MAX_BYTES / 1024 / 1024)}MB 上限。`,
      '截取关键片段或换更小的视频链接后再试。',
    )
  }
  const buffer = await readBufferLimited(response, VIDEO_MAX_BYTES, '参考视频')
  if (!buffer.length) {
    throw new WebError('E_VIDEO_EMPTY', '视频文件为空。', '确认链接可公开访问且不是占位页。')
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-video-'))
  const ext = /\.(webm|mov|m4v|mkv)\b/i.exec(new URL(finalUrl).pathname)?.[0]?.toLowerCase() || '.mp4'
  const file = path.join(tempDir, `source${ext}`)
  try {
    fs.writeFileSync(file, buffer)
    const meta = probeVideoSync(file)
    const requested = Math.max(1, Math.min(VIDEO_MAX_FRAMES, Number(frames) || VIDEO_DEFAULT_FRAMES))
    const count = meta.duration > 0 ? requested : 1
    const times = count <= 1
      ? [0]
      : Array.from({ length: count }, (_, index) => {
          const ratio = index === 0 ? 0.02 : (index / (count - 1)) * 0.96
          return Math.round(Math.max(0, Math.min(Math.max(0, meta.duration - 0.05), meta.duration * ratio)) * 100) / 100
        })
    const hash = crypto.createHash('sha256').update(finalUrl).digest('hex').slice(0, 24)
    const outDir = generatedDir ? path.join(generatedDir, 'reference-videos', hash) : ''
    if (outDir) fs.mkdirSync(outDir, { recursive: true })
    const outFrames = []
    const images = []
    for (let index = 0; index < times.length; index += 1) {
      const timeSec = times[index]
      const jpeg = extractVideoFrame(file, timeSec)
      if (!jpeg?.length) continue
      let url = ''
      let filePath = ''
      if (outDir) {
        filePath = path.join(outDir, `frame-${String(index + 1).padStart(2, '0')}.jpg`)
        fs.writeFileSync(filePath, jpeg)
        url = `/generated/reference-videos/${hash}/frame-${String(index + 1).padStart(2, '0')}.jpg`
      }
      const dataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`
      if (includeImages) images.push(dataUrl)
      outFrames.push({
        index: index + 1,
        timeSec,
        color: sampleVideoColor(file, timeSec),
        ...(url ? { url, path: filePath } : {}),
        ...(includeImages ? { dataUrl } : {}),
      })
    }
    if (!outFrames.length) {
      throw new WebError('E_VIDEO_RUNTIME', '视频画面帧提取失败。', '确认本机 ffmpeg 运行时完整，或换一个常见编码的 mp4/webm 链接。')
    }
    return {
      ok: true,
      source: 'reference_video',
      url: originalUrl,
      finalUrl,
      contentType: contentType || 'video/mp4',
      bytes: buffer.length,
      ...meta,
      frameCount: outFrames.length,
      frames: outFrames,
      ...(images.length ? { images } : {}),
      ...(pageTitle ? { title: pageTitle } : {}),
      ...(pageDescription ? { description: pageDescription } : {}),
      analyzedAt: new Date().toISOString(),
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

async function loadPuppeteer() {
  try {
    return await import('puppeteer-core')
  } catch (error) {
    throw new WebError(
      'E_BROWSER_UNAVAILABLE',
      `内置浏览器组件加载失败：${error?.message || error}`,
      '改用 web_fetch 抓取静态页面；若需要浏览器渲染，请重新安装完整应用。',
    )
  }
}

export async function browserOpen(rawUrl, { waitMs, selector, maxChars } = {}) {
  const limit = clampMaxChars(maxChars)
  const url = validateUrl(rawUrl)
  await ensurePublicHost(url)
  const executablePath = bundledBrowserPath()
  if (!executablePath || !fs.existsSync(executablePath)) {
    throw new WebError(
      'E_BROWSER_UNAVAILABLE',
      '当前环境没有可用的内置浏览器内核。',
      '改用 web_fetch 抓取静态页面；或检查安装是否完整。',
    )
  }
  const puppeteer = await loadPuppeteer()
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-web-browser-'))
  let browser = null
  const hostCache = new Map()
  try {
    browser = await puppeteer.launch({
      executablePath,
      headless: true,
      userDataDir: tempDir,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-extensions',
        '--disable-sync',
        '--mute-audio',
        `--window-size=1280,800`,
      ],
    })
    const page = await browser.newPage()
    await page.setViewport({ width: 1280, height: 800 })
    await page.setUserAgent(USER_AGENT)
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      void (async () => {
        try {
          const requestUrl = request.url()
          if (/^(data|blob|about):/i.test(requestUrl)) {
            await request.continue()
            return
          }
          if (!/^https?:/i.test(requestUrl)) {
            await request.abort()
            return
          }
          const type = request.resourceType()
          if (['image', 'media', 'font'].includes(type)) {
            await request.abort()
            return
          }
          const target = validateUrl(requestUrl)
          await ensurePublicHost(target, hostCache)
          await request.continue()
        } catch {
          try { await request.abort() } catch { /* 页面关闭时请求可能已结束。 */ }
        }
      })()
    })
    let response
    try {
      response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: BROWSER_NAV_TIMEOUT_MS })
    } catch (error) {
      if (error?.name === 'TimeoutError') {
        throw new WebError(
          'E_WEB_TIMEOUT',
          `浏览器打开页面超时（${Math.round(BROWSER_NAV_TIMEOUT_MS / 1000)} 秒）。`,
          '稍后重试，或先用 web_fetch 尝试抓取静态内容。',
        )
      }
      throw new WebError('E_WEB_NETWORK', `浏览器打开网页失败：${error?.message || error}`, '检查网址与网络连接后重试。')
    }
    if (response && response.status() >= 400) {
      throw new WebError(
        'E_WEB_HTTP',
        `网页返回 HTTP ${response.status()}。`,
        response.status() === 403 || response.status() === 401
          ? '页面可能需要登录或拒绝自动访问；请换公开页面。'
          : '确认网址是否正确；404 页面不存在，5xx 可稍后重试。',
      )
    }
    try {
      await page.waitForNetworkIdle({ idleTime: 500, timeout: 5000 })
    } catch {
      // 有些页面常驻轮询或长连接，不等空闲也没关系，继续提取已经渲染的内容。
    }
    const delay = Math.max(0, Math.min(BROWSER_MAX_WAIT_MS, Number(waitMs) || 800))
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))

    const selectorText = String(selector || '').trim().slice(0, 300)
    const extracted = await page.evaluate(({ selectorText: rawSelector }) => {
      const clean = (value) => String(value || '')
        .replace(/\u00a0/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
      let text = ''
      let selectorMatched = 0
      if (rawSelector) {
        const nodes = Array.from(document.querySelectorAll(rawSelector)).slice(0, 5)
        selectorMatched = nodes.length
        text = nodes.map((node) => node.innerText || node.textContent || '').join('\n\n')
      }
      if (!text.trim()) {
        text = document.body?.innerText || document.documentElement?.innerText || ''
      }
      const meta = document.querySelector('meta[name="description"], meta[property="og:description"]')
      const links = Array.from(document.querySelectorAll('a[href]'))
        .slice(0, 120)
        .map((anchor) => ({
          text: clean(anchor.innerText || anchor.textContent || '').slice(0, 140),
          url: anchor.href,
        }))
        .filter((item) => /^https?:/i.test(item.url))
      return {
        title: document.title || '',
        description: meta?.getAttribute('content') || '',
        text: clean(text),
        links,
        selectorMatched,
        finalUrl: location.href,
      }
    }, { selectorText })

    const seen = new Set()
    const links = []
    for (const item of extracted.links || []) {
      if (seen.has(item.url)) continue
      seen.add(item.url)
      links.push({ text: item.text || item.url, url: item.url })
      if (links.length >= MAX_LINKS) break
    }
    const clipped = clipText(extracted.text, limit)
    return {
      ok: true,
      source: 'browser_open',
      url: String(rawUrl || '').trim(),
      finalUrl: extracted.finalUrl || page.url() || url.href,
      status: response?.status() || 200,
      contentType: 'text/html',
      title: collapseText(extracted.title),
      description: collapseText(extracted.description),
      ...clipped,
      links,
      ...(selectorText ? { selector: selectorText, selectorMatched: extracted.selectorMatched } : {}),
      fetchedAt: new Date().toISOString(),
    }
  } catch (error) {
    if (error instanceof WebError) throw error
    throw new WebError('E_BROWSER', `浏览器读取失败：${error?.message || error}`, '可改用 web_fetch 抓取静态内容，或稍后重试。')
  } finally {
    if (browser) await browser.close().catch(() => {})
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

export function createWebService({ sendJson, generatedDir = '' } = {}) {
  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0
      const chunks = []
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > BODY_LIMIT_BYTES) {
          reject(new WebError('E_BODY_TOO_LARGE', '网页读取请求体过大。', '只传 url / maxChars / selector 等短参数。'))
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
          reject(new WebError('E_JSON', '请求体不是合法 JSON。', '检查 Content-Type 与括号。'))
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
        code: error?.code || 'E_WEB',
        message: String(error?.message || error),
        fix: error?.fix || '',
        ...(error?.details || {}),
      },
    })
  }

  function statusFor(error) {
    if (!(error instanceof WebError)) return 500
    if (error.code === 'E_WEB_URL' || error.code === 'E_JSON') return 400
    if (error.code === 'E_WEB_BLOCKED') return 403
    if (error.code === 'E_BODY_TOO_LARGE' || error.code === 'E_WEB_TOO_LARGE') return 413
    if (['E_WEB_UNSUPPORTED', 'E_WEB_DNS', 'E_WEB_NO_VIDEO', 'E_VIDEO_UNSUPPORTED', 'E_VIDEO_EMPTY'].includes(error.code)) return 422
    if (['E_WEB_TIMEOUT', 'E_VIDEO_RUNTIME'].includes(error.code)) return error.code === 'E_VIDEO_RUNTIME' ? 503 : 504
    if (error.code === 'E_BROWSER_UNAVAILABLE') return 503
    return 502
  }

  async function handle(req, res) {
    if (!originAllowed(req)) {
      sendJson(res, 403, { ok: false, error: { code: 'E_ORIGIN_REJECTED', message: '拒绝来自其他站点的网页读取调用。' } })
      return
    }
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname
    try {
      if (pathname === '/local/web/status' && req.method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          browserAvailable: Boolean(bundledBrowserPath()),
          ffmpegAvailable: Boolean(bundledToolPath('ffmpeg')) || fs.existsSync('/opt/homebrew/bin/ffmpeg') || fs.existsSync('/usr/local/bin/ffmpeg'),
          allowPrivate: allowPrivateNetwork(),
        })
        return
      }
      if (pathname === '/local/web/fetch' && req.method === 'POST') {
        const body = await readBody(req)
        sendJson(res, 200, await fetchPage(body.url, { maxChars: body.maxChars }))
        return
      }
      if (pathname === '/local/web/browser' && req.method === 'POST') {
        const body = await readBody(req)
        sendJson(res, 200, await browserOpen(body.url, {
          maxChars: body.maxChars,
          waitMs: body.waitMs,
          selector: body.selector,
        }))
        return
      }
      if (pathname === '/local/web/video' && req.method === 'POST') {
        const body = await readBody(req)
        sendJson(res, 200, await inspectVideo(body.url, {
          frames: body.frames,
          includeImages: body.includeImages === true,
          generatedDir,
        }))
        return
      }
      sendJson(res, 404, {
        ok: false,
        error: { code: 'E_NOT_FOUND', message: '未知的网页读取接口。', fix: '可用：status / fetch / browser / video。' },
      })
    } catch (error) {
      fail(res, statusFor(error), error)
    }
  }

  return { handle, fetchPage, browserOpen, inspectVideo }
}

/**
 * open-design.ai 动效模板目录解析与合并。
 *
 * 官网模板列表是 SSR 静态 HTML：每张卡片是 <article data-template-card>，
 * 带 data-template-id / data-resource-kind / data-name / data-summary /
 * data-facets 与封面、预览视频地址；详情页提供 motion.md 与可编辑工程 ZIP 下载地址。
 * 解析逻辑同时给离线同步脚本（scripts/sync-open-design-templates.mjs）与
 * 运行时更新服务（server/local/templateLibrary.mjs）使用，避免两套口径。
 */
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'

const PUBLIC_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const PUBLIC_ACCEPT_HEADERS = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  'User-Agent': PUBLIC_USER_AGENT,
}

function fetchTextWithCurl(url, { timeoutMs = 20_000, maxBytes = 4 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.platform === 'win32' ? 'curl.exe' : 'curl',
      [
        '-fsSL',
        '--compressed',
        '--max-time',
        String(Math.max(1, Math.ceil(timeoutMs / 1000))),
        '-A',
        PUBLIC_USER_AGENT,
        '-H',
        'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        '-H',
        'Accept-Language: zh-CN,zh;q=0.9,en;q=0.8',
        url,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const chunks = []
    let size = 0
    let stderr = ''
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      child.kill('SIGKILL')
      reject(error)
    }
    const timer = setTimeout(() => fail(new Error(`请求超时（${Math.round(timeoutMs / 1000)} 秒）`)), timeoutMs)
    timer.unref?.()
    child.stdout.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        fail(new Error(`响应超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`))
        return
      }
      chunks.push(Buffer.from(chunk))
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 4000) stderr = stderr.slice(-4000)
    })
    child.on('error', (error) => fail(new Error(`curl 不可用：${error.message}`)))
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code !== 0) {
        reject(new Error(`curl 请求失败（退出码 ${code}）：${stderr.trim().slice(-240) || '无输出'}`))
        return
      }
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
  })
}

/**
 * 读取官网公开模板页文本。
 *
 * 官网在 Cloudflare 后，Node/Electron 内置 fetch 的 TLS 指纹会收到 403 挑战页，
 * 而系统 curl 能正常拿到 SSR HTML。真实运行用默认 fetch 遇到 403/5xx/网络错误时
 * 自动回退到 curl；测试传入自定义 fetchImpl 时绝不绕过 mock 去访问真实网络。
 */
let defaultFetchNeedsCurl = false

export async function fetchPublicText(url, {
  fetchImpl = fetch,
  timeoutMs = 20_000,
  maxBytes = 4 * 1024 * 1024,
} = {}) {
  const useDefaultFetch = fetchImpl === globalThis.fetch
  let initialError = null
  if (!useDefaultFetch || !defaultFetchNeedsCurl) {
    try {
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: PUBLIC_ACCEPT_HEADERS,
      })
      if (response.ok) {
        const text = await response.text()
        if (text.length > maxBytes) throw new Error(`响应超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`)
        return text
      }
      initialError = new Error(`请求返回 HTTP ${response.status}`)
      if (!useDefaultFetch || ![403, 429, 500, 502, 503, 504].includes(response.status)) {
        throw initialError
      }
      defaultFetchNeedsCurl = true
      response.body?.cancel?.().catch(() => {})
    } catch (error) {
      if (!useDefaultFetch) throw error
      defaultFetchNeedsCurl = true
      initialError = error
    }
  }
  try {
    return await fetchTextWithCurl(url, { timeoutMs, maxBytes })
  } catch (curlError) {
    throw new Error(`${initialError?.message || 'fetch 失败'}；${curlError?.message || curlError}`)
  }
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', times: '×',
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

export function parseTagAttributes(tag) {
  const attrs = {}
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
  let match
  while ((match = attrRegex.exec(String(tag || '')))) {
    attrs[match[1].toLowerCase()] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '')
  }
  return attrs
}

function cleanText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

function parseFacets(raw) {
  try {
    const parsed = JSON.parse(raw || '{}')
    if (!parsed || typeof parsed !== 'object') return {}
    const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim()) : [])
    return {
      uses: list(parsed.uses),
      styles: list(parsed.styles),
      brands: list(parsed.brands),
      industries: list(parsed.industries),
      models: list(parsed.models),
      colors: list(parsed.colors),
      ratio: list(parsed.ratio),
      duration: list(parsed.duration),
      availability: list(parsed.availability),
    }
  } catch {
    return {}
  }
}

/** 解析官网模板列表页的卡片。返回按官网 data-order 排序的数组。 */
export function parseOfficialTemplateCards(html) {
  const source = String(html || '')
  const regex = /<article\b[^>]*data-template-card[^>]*>[\s\S]*?<\/article>/gi
  const cards = []
  const seen = new Set()
  let match
  while ((match = regex.exec(source))) {
    const article = match[0]
    const openEnd = article.indexOf('>')
    const openTag = openEnd >= 0 ? article.slice(0, openEnd + 1) : article
    const attrs = parseTagAttributes(openTag)
    const id = cleanText(attrs['data-template-id'] || '')
    if (!id || seen.has(id)) continue
    seen.add(id)
    const inner = article.slice(openEnd + 1)
    const linkMatch = inner.match(/<a\b[^>]*href="([^"]+)"[^>]*>/i)
    const imgMatch = inner.match(/<img\b[^>]*>/i)
    const videoMatch = inner.match(/<video\b[^>]*>/i)
    const imgAttrs = imgMatch ? parseTagAttributes(imgMatch[0]) : {}
    const videoAttrs = videoMatch ? parseTagAttributes(videoMatch[0]) : {}
    const order = Number(attrs['data-order'])
    cards.push({
      id,
      name: cleanText(attrs['data-name'] || ''),
      summary: cleanText(attrs['data-summary'] || ''),
      resourceKind: cleanText(attrs['data-resource-kind'] || ''),
      action: cleanText(attrs['data-template-action'] || ''),
      facets: parseFacets(attrs['data-facets'] || '{}'),
      order: Number.isFinite(order) ? order : cards.length,
      detailHref: cleanText(linkMatch?.[1] || ''),
      cover: cleanText(imgAttrs.src || ''),
      video: cleanText(videoAttrs['data-src'] || videoAttrs.src || ''),
    })
  }
  cards.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  return cards
}

/** 与内容相关、与卡片顺序无关的稳定摘要，用于判断官网模板目录是否变化。 */
export function officialCatalogHash(cards = []) {
  const normalized = [...cards]
    .map((card) => ({
      id: card.id,
      name: card.name || '',
      summary: card.summary || '',
      resourceKind: card.resourceKind || '',
      action: card.action || '',
      cover: card.cover || '',
      video: card.video || '',
      facets: card.facets || {},
      detailHref: card.detailHref || '',
    }))
    .sort((a, b) => a.id.localeCompare(b.id))
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex').slice(0, 16)
}

/** 解析详情页：motion.md（zip/md）与可编辑工程 zip 下载地址。 */
export function parseOfficialDetail(html) {
  const source = String(html || '')
  const motionMatch = source.match(/<[^>]*\bdata-motion-download\b[^>]*>/i)
  const projectMatch = source.match(/<[^>]*\bdata-project-download\b[^>]*>/i)
  const detailMatch = source.match(/<[^>]*\bdata-detail-content\b[^>]*>/i)
  const motionAttrs = motionMatch ? parseTagAttributes(motionMatch[0]) : {}
  const projectAttrs = projectMatch ? parseTagAttributes(projectMatch[0]) : {}
  const detailAttrs = detailMatch ? parseTagAttributes(detailMatch[0]) : {}
  return {
    motionDocUrl: cleanText(motionAttrs['data-url'] || ''),
    projectZipUrl: cleanText(projectAttrs.href || ''),
    resourceKind: cleanText(detailAttrs['data-resource-kind'] || ''),
    name: cleanText(detailAttrs['data-name'] || ''),
    summary: cleanText(detailAttrs['data-summary'] || ''),
    prompt: String(detailAttrs['data-prompt'] || '').trim(),
    cover: cleanText(detailAttrs['data-cover'] || ''),
  }
}

const DURATION_SECONDS = {
  under10: 5,
  '10to15': 12,
  '15to30': 22,
  '30to60': 45,
  '60plus': 60,
}

function durationFromFacets(facets) {
  for (const bucket of facets.duration || []) {
    if (DURATION_SECONDS[bucket]) return DURATION_SECONDS[bucket]
  }
  return 10
}

function sizeFromFacets(facets) {
  const ratio = (facets.ratio || [])[0] || ''
  const text = String(ratio).toLowerCase()
  if (text === 'portrait' || text === 'vertical') return { width: 720, height: 1280 }
  if (text === 'square') return { width: 1080, height: 1080 }
  return { width: 1280, height: 720 }
}

function officialStyles(card) {
  const styles = Array.isArray(card.facets?.styles) ? card.facets.styles : []
  return styles.join('、')
}

function officialUses(card) {
  const uses = Array.isArray(card.facets?.uses) ? card.facets.uses : []
  return uses.join('、')
}

function officialBrand(card) {
  const brands = Array.isArray(card.facets?.brands) ? card.facets.brands : []
  return brands.join('、')
}

/**
 * 把官网卡片与本地既有条目（或详情页）合并成 MotionTemplate。
 * 官网卡片代表「最新事实」：名称/摘要/资源类型/封面/预览/分类标签以官网为准；
 * 本地已有的富文本风格说明、原作署名等保留，避免覆盖后丢信息。
 */
export function mergeOfficialTemplate(card, baseline = null, detail = null) {
  const base = baseline && typeof baseline === 'object' ? baseline : null
  const facets = card.facets || {}
  const styleLabel = officialStyles(card)
  const useLabel = officialUses(card)
  const brandLabel = officialBrand(card)
  const colors = facets.colors?.length ? facets.colors : (Array.isArray(base?.colors) ? base.colors : [])
  const size = sizeFromFacets(facets)
  const editable = card.resourceKind === 'editable_project'
  const projectZipUrl = editable
    ? cleanText(detail?.projectZipUrl || base?.projectZipUrl || '')
    : ''
  const motionDoc = cleanText(detail?.motionDocUrl || base?.motionDoc || '')
  const style = cleanText(base?.style) || [
    styleLabel ? `${styleLabel}风格` : '',
    brandLabel ? `品牌：${brandLabel}` : '',
    useLabel ? `用途：${useLabel}` : '',
    colors.length ? `主色：${colors.join(' / ')}` : '',
  ].filter(Boolean).join('；') || card.summary || '动效参考'
  const merged = {
    ...(base || {}),
    id: card.id,
    name: card.name || base?.name || card.id,
    summary: card.summary || base?.summary || '',
    style,
    reviewFocus: cleanText(base?.reviewFocus) || card.summary || '',
    useCase: useLabel || base?.useCase || '',
    presentation: styleLabel || base?.presentation || '',
    brand: brandLabel || base?.brand || '',
    duration: Number(base?.duration) > 0 ? Number(base.duration) : durationFromFacets(facets),
    width: size.width,
    height: size.height,
    colors,
    cover: card.cover || detail?.cover || base?.cover || '',
    video: card.video || base?.video || '',
    motionDoc,
    motionGuide: cleanText(base?.motionGuide) || '',
    sourceUrl: cleanText(base?.sourceUrl) || '',
    editable,
    indexUrl: editable ? (cleanText(base?.indexUrl) || '') : '',
    files: editable && Array.isArray(base?.files) ? base.files : [],
  }
  if (projectZipUrl) merged.projectZipUrl = projectZipUrl
  else delete merged.projectZipUrl
  return merged
}

export function mergeOfficialCatalog(cards, baselineTemplates = [], details = new Map()) {
  const baselineById = new Map((baselineTemplates || []).map((item) => [item.id, item]))
  return cards.map((card) => mergeOfficialTemplate(card, baselineById.get(card.id) || null, details.get(card.id) || null))
}

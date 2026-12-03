/**
 * 通用审美体检（aesthetic check）。
 *
 * 和「模板风格」无关：只检查排得对不对、动得稳不稳、字读不读得清。
 * 规范只有一份（aesthetic-spec.json），提示词与收尾体检读同一份，避免两套阈值。
 *
 * 能确定性判断的才做，判断不了的交回给 HyperFrames 官方 check：
 * - 这里：字体族/字号档位/字号下限、配色数量、强调色面积、缓动数量、远程资源；
 * - 官方 check：字体是否存在、安全区、元素重叠、对比度、运行时错误。
 *
 * 所有结论都是 warning 起步（远程资源例外）：审美规则用来收口，不用来把成片判死。
 */

import fs from 'node:fs'

const SPEC_URL = new URL('./aesthetic-spec.json', import.meta.url)

function loadSpec() {
  try {
    return JSON.parse(fs.readFileSync(SPEC_URL, 'utf8'))
  } catch (error) {
    throw new Error(`审美规范读取失败：${String(error?.message || error)}`)
  }
}

export const AESTHETIC_SPEC = loadSpec()

/** 压成一段可拼进提示词的小规范；与体检用的是同一份数据。 */
export function aestheticBrief(spec = AESTHETIC_SPEC) {
  const { limits, motion } = spec
  return [
    `【${spec.name} · ${spec.id}】`,
    '以下规则只提高完成度，不改变模板自身的画风、配色与字体；模板已经指定的，以模板为准。',
    ...spec.rules.map((item) => `- ${item.name}：${item.rule}`),
    `- 机器检查：字体族 ≤ ${limits.fontFamilies}、字号档位 ≤ ${limits.typeSizes}、正文 ≥ 画面高度 ${(limits.minTextRatio * 100).toFixed(1)}%、画面色簇 ≤ ${limits.paletteColors}、强调色面积 ≤ ${(limits.accentCoverage * 100).toFixed(0)}%、缓动 ≤ ${limits.easings} 条。`,
    `- 节奏：入场 ${motion.entrance[0]}–${motion.entrance[1]}s，退场 ${motion.exit[0]}–${motion.exit[1]}s，错峰 ${motion.stagger[0]}–${motion.stagger[1]}ms。`,
  ].join('\n')
}

const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'emoji',
  'math',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
])

function normalizeFamilyName(value) {
  const name = String(value || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/\s+/g, ' ')
  if (!name) return ''
  if (GENERIC_FAMILIES.has(name.toLowerCase())) return ''
  if (/^[\d.]/.test(name)) return ''
  if (name.startsWith('var(') || name.includes('${')) return ''
  return name
}

/** 取一个 font-family 栈的第一个「真实」字体名，后面都是兜底。 */
function primaryFamily(stack) {
  for (const part of String(stack).split(',')) {
    const name = normalizeFamilyName(part)
    if (name) return name
  }
  return ''
}

function parseSize(value) {
  const match = String(value || '')
    .trim()
    .match(/^([\d.]+)\s*(px|rem|vw|vh|pt|em)/i)
  if (!match) return null
  const amount = Number(match[1])
  if (!Number.isFinite(amount) || amount <= 0) return null
  const unit = match[2].toLowerCase()
  if (unit === 'px') return amount
  if (unit === 'pt') return (amount * 4) / 3
  if (unit === 'rem') return amount * 16
  if (unit === 'em') return amount * 16
  return null
}

function parseColor(value) {
  const text = String(value || '').trim().toLowerCase()
  const hex = text.match(/^#([0-9a-f]{3,8})$/)
  if (hex) {
    let digits = hex[1]
    if (digits.length === 3 || digits.length === 4) {
      digits = digits
        .slice(0, 3)
        .split('')
        .map((char) => char + char)
        .join('')
    } else {
      digits = digits.slice(0, 6)
    }
    return [
      parseInt(digits.slice(0, 2), 16),
      parseInt(digits.slice(2, 4), 16),
      parseInt(digits.slice(4, 6), 16),
    ]
  }
  const rgb = text.match(/^rgba?\(([^)]+)\)$/)
  if (rgb) {
    const parts = rgb[1].split(/[,\s/]+/).filter(Boolean).map(Number)
    if (parts.length >= 3 && parts.slice(0, 3).every((item) => Number.isFinite(item))) {
      return parts.slice(0, 3).map((item) => Math.max(0, Math.min(255, item)))
    }
  }
  const hsl = text.match(/^hsla?\(([^)]+)\)$/)
  if (hsl) {
    const parts = hsl[1].split(/[,\s/]+/).filter(Boolean)
    const h = Number(parts[0])
    const s = Number(String(parts[1] || '').replace('%', '')) / 100
    const l = Number(String(parts[2] || '').replace('%', '')) / 100
    if ([h, s, l].every((item) => Number.isFinite(item))) return hslToRgb(h, s, l)
  }
  return null
}

function hslToRgb(h, s, l) {
  const hue = ((h % 360) + 360) % 360
  const chroma = (1 - Math.abs(2 * l - 1)) * s
  const section = hue / 60
  const x = chroma * (1 - Math.abs((section % 2) - 1))
  let [r, g, b] = [0, 0, 0]
  if (section < 1) [r, g, b] = [chroma, x, 0]
  else if (section < 2) [r, g, b] = [x, chroma, 0]
  else if (section < 3) [r, g, b] = [0, chroma, x]
  else if (section < 4) [r, g, b] = [0, x, chroma]
  else if (section < 5) [r, g, b] = [x, 0, chroma]
  else [r, g, b] = [chroma, 0, x]
  const m = l - chroma / 2
  return [r + m, g + m, b + m].map((item) => Math.round(item * 255))
}

/**
 * 颜色角色：同一色相 + 相邻明度算一个角色。
 * 直接数色值会把「金色的 5 档透明度」当成 5 种颜色，几乎每个模板都会被误报。
 */
function colorRole(value) {
  const rgb = parseColor(value)
  if (!rgb) return ''
  const [r, g, b] = rgb.map((item) => item / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const lightness = (max + min) / 2
  if (max === min || lightness < 0.06 || lightness > 0.94) return 'neutral'
  const delta = max - min
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min)
  if (saturation < 0.12) return 'neutral'
  let hue = 0
  if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) * 60
  else if (max === g) hue = ((b - r) / delta + 2) * 60
  else hue = ((r - g) / delta + 4) * 60
  const hueBucket = Math.floor(hue / 30)
  const lightBucket = Math.min(3, Math.floor(lightness * 4))
  return `${hueBucket}-${lightBucket}`
}

function stripComments(text) {
  return String(text || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '')
}

function collectMatches(text, regex) {
  const out = []
  const source = String(text || '')
  regex.lastIndex = 0
  let match = regex.exec(source)
  while (match) {
    out.push(match)
    if (match.index === regex.lastIndex) regex.lastIndex += 1
    match = regex.exec(source)
  }
  return out
}

function isStyleFile(filePath) {
  return /\.(css|html?|jsx?|mjs|vue|svelte)$/i.test(String(filePath || ''))
}

/** 压缩后的第三方库会把 ease / 颜色写成海量字符串，统计进去只会得出假问题。 */
function isVendoredOrMinified(filePath, content) {
  const base = String(filePath || '').split('/').pop() || ''
  if (/\.min\.(?:js|css)$/i.test(base)) return true
  if (/^(?:gsap|three|lottie|anime|chart|d3|pixi|matter|alpine|react|vue)[.\-_]/i.test(base)) return true
  const text = String(content || '')
  if (text.length > 40_000) {
    const lines = text.split('\n')
    const longest = lines.reduce((max, line) => Math.max(max, line.length), 0)
    if (lines.length < 80 && longest > 1_500) return true
  }
  return false
}

function percent(value) {
  return `${(Number(value) * 100).toFixed(1)}%`
}

/**
 * 源码层体检：字体、字号、配色、缓动、远程资源。
 * files: [{ path, content }]；宽高用于把 rem/vw 换算成画面像素。
 */
export function analyzeCompositionAesthetic(files = [], { width = 1920, height = 1080, spec = AESTHETIC_SPEC } = {}) {
  const limits = spec.limits
  const findings = []
  const families = new Map()
  const sizes = new Map()
  const colors = new Map()
  const colorRoles = new Set()
  const easings = new Map()
  const remotes = new Map()
  // SVG 组同时用 CSS transform-box: fill-box 和 GSAP 缩放/旋转时，原点会被叠加两次，
  // 离画布原点越远偏得越多：贴右边缘的卡片整块被裁、居中的问号顶到气泡上沿。
  const originHazards = new Map()
  const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  const note = (map, key, file) => {
    if (!key) return
    if (!map.has(key)) map.set(key, file)
  }

  for (const file of files) {
    const filePath = String(file?.path || 'index.html')
    if (!isStyleFile(filePath)) continue
    const content = stripComments(file?.content)
    if (!content || isVendoredOrMinified(filePath, content)) continue

    for (const match of collectMatches(content, /font-family\s*:\s*([^;}]+)/gi)) {
      const primary = primaryFamily(match[1])
      note(families, primary, filePath)
    }
    for (const match of collectMatches(content, /fontFamily\s*[:=]\s*['"`]([^'"`]+)['"`]/g)) {
      const primary = primaryFamily(match[1])
      note(families, primary, filePath)
    }
    for (const match of collectMatches(content, /--[\w-]*font[\w-]*\s*:\s*([^;}]+)/gi)) {
      const primary = primaryFamily(match[1])
      note(families, primary, filePath)
    }
    for (const match of collectMatches(content, /font-size\s*:\s*([^;}]+)/gi)) {
      const size = parseSize(match[1])
      if (size) note(sizes, String(Math.round(size * 10) / 10), filePath)
    }
    // Canvas / GSAP 常用 font 简写：font: 700 36px/1.2 "PingFang SC", sans-serif
    for (const match of collectMatches(content, /(?:^|[;{\s])font\s*:\s*([^;}]+)/gi)) {
      const value = match[1].trim()
      const sizeMatch = value.match(/([\d.]+)(px|rem|pt|em)\b/i)
      const size = sizeMatch ? parseSize(sizeMatch[0]) : null
      if (size) note(sizes, String(Math.round(size * 10) / 10), filePath)
      if (sizeMatch) {
        const tail = value.slice(value.indexOf(sizeMatch[0]) + sizeMatch[0].length)
        const primary = primaryFamily(tail.replace(/^\s*\/[^\s]+\s*/, ''))
        note(families, primary, filePath)
      }
    }
    for (const match of collectMatches(content, /#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})\b|rgba?\([^)]*\)|hsla?\([^)]*\)/gi)) {
      note(colors, match[0].toLowerCase().replace(/\s+/g, ''), filePath)
      const role = colorRole(match[0])
      if (role) colorRoles.add(role)
    }
    for (const match of collectMatches(
      content,
      /(?:animation-timing-function|transition-timing-function|ease)\s*[:=]\s*([^;}"'\n]+)/gi,
    )) {
      note(easings, match[1].trim().toLowerCase(), filePath)
    }
    for (const match of collectMatches(content, /(?:cubic-bezier|steps)\([^)]*\)/gi)) {
      note(easings, match[0].toLowerCase(), filePath)
    }
    for (const match of collectMatches(content, /url\(\s*['"]?https?:\/\/[^)]+\)/gi)) {
      note(remotes, match[0].slice(0, 120), filePath)
    }
    for (const match of collectMatches(content, /<(?:script|link)\b[^>]*(?:src|href)\s*=\s*['"]https?:\/\/[^'"]+['"][^>]*>/gi)) {
      note(remotes, match[0].slice(0, 120), filePath)
    }
    for (const match of collectMatches(content, /@import\s+(?:url\()?\s*['"]?https?:\/\/[^;'")\s]+/gi)) {
      note(remotes, match[0].slice(0, 120), filePath)
    }

    for (const match of collectMatches(content, /([#.\w][^{}<>;]*)\{[^{}]*transform-box\s*:\s*fill-box[^{}]*\}/gi)) {
      for (const raw of String(match[1] || '').split(',')) {
        const selector = raw.trim()
        if (!selector || selector.startsWith('@') || !/[#.\w\[]/.test(selector)) continue
        const usage = new RegExp(`['"\`]${escapeRegExp(selector)}['"\`]`, 'g')
        let hit
        while ((hit = usage.exec(content))) {
          // 同一个选择器出现在 GSAP 补间里，且补间参数带缩放/旋转。
          const around = content.slice(hit.index, hit.index + 280)
          if (/(?:^|[^\w])(?:scale|rotate|scaleX|scaleY|rotation)(?:[^\w]|$)/.test(around)) {
            if (!originHazards.has(selector)) originHazards.set(selector, filePath)
            break
          }
        }
      }
    }
  }

  if (originHazards.size) {
    findings.push({
      stage: 'aesthetic',
      severity: 'error',
      code: 'svg_transform_origin_double',
      message: `${originHazards.size} 个 SVG 组同时用 CSS transform-box: fill-box 和 GSAP 缩放/旋转（${[...originHazards.keys()].slice(0, 3).join('、')}）：原点会被叠加两次，元素按坐标比例飞出画幅。删掉 CSS 的 transform-box/transform-origin，原点交给 GSAP，或改用 svgOrigin。`,
      selector: [...originHazards.keys()][0],
      sourceFile: [...originHazards.values()][0],
      time: 0,
    })
  }

  if (remotes.size) {
    findings.push({
      stage: 'aesthetic',
      severity: 'error',
      code: 'remote_asset',
      message: `工程引用了 ${remotes.size} 个远程资源（${[...remotes.keys()].slice(0, 3).join('、')}）：离线环境下会静默失败，字体/动效库必须先本地化。`,
      selector: '',
      sourceFile: [...remotes.values()][0],
      time: 0,
    })
  }

  if (families.size > limits.fontFamilies) {
    findings.push({
      stage: 'aesthetic',
      severity: 'warning',
      code: 'font_families',
      message: `用了 ${families.size} 个字体族（${[...families.keys()].slice(0, 4).join(' / ')}），规范最多 ${limits.fontFamilies} 个；正文与标题各留一个即可。`,
      selector: '',
      sourceFile: [...families.values()][0],
      time: 0,
    })
  }

  if (sizes.size > limits.typeSizes) {
    findings.push({
      stage: 'aesthetic',
      severity: 'warning',
      code: 'type_scale',
      message: `字号有 ${sizes.size} 档（${[...sizes.keys()].slice(0, 6).join('、')}），规范最多 ${limits.typeSizes} 档；把相近字号合并成阶梯。`,
      selector: '',
      sourceFile: [...sizes.values()][0],
      time: 0,
    })
  }

  const minSize = limits.minTextRatio * height
  const tiny = [...sizes.entries()]
    .map(([value, file]) => ({ size: Number(value), file }))
    .filter((item) => Number.isFinite(item.size) && item.size > 0 && item.size < minSize)
  if (tiny.length) {
    findings.push({
      stage: 'aesthetic',
      severity: 'warning',
      code: 'text_too_small',
      message: `有 ${tiny.length} 档字号小于 ${minSize.toFixed(0)}px（${tiny
        .slice(0, 4)
        .map((item) => `${item.size}px`)
        .join('、')}）：在 1080P 上观众读不清，正文至少占画面高度 ${(limits.minTextRatio * 100).toFixed(1)}%。`,
      selector: '',
      sourceFile: tiny[0].file,
      time: 0,
    })
  }

  if (colorRoles.size > limits.paletteRoles) {
    findings.push({
      stage: 'aesthetic',
      severity: 'warning',
      code: 'color_drift',
      message: `源码里有 ${colorRoles.size} 个颜色角色（规范 ${limits.paletteRoles}，共 ${colors.size} 个色值）；同色相的明度变化算一个角色，先把无关色相收掉。`,
      selector: '',
      sourceFile: [...colors.values()][0],
      time: 0,
    })
  }

  if (easings.size > limits.easings) {
    findings.push({
      stage: 'aesthetic',
      severity: 'warning',
      code: 'easing_drift',
      message: `用了 ${easings.size} 条缓动（${[...easings.keys()].slice(0, 4).join('、')}），规范最多 ${limits.easings} 条；同一支片保持一致的动感。`,
      selector: '',
      sourceFile: [...easings.values()][0],
      time: 0,
    })
  }

  return {
    spec: { id: spec.id, name: spec.name, version: spec.version },
    findings,
    metrics: {
      fontFamilies: [...families.keys()],
      typeSizes: [...sizes.keys()].map(Number).sort((a, b) => a - b),
      colors: colors.size,
      colorRoles: colorRoles.size,
      easings: [...easings.keys()],
      remoteAssets: [...remotes.keys()],
    },
    checks: [
      {
        id: 'fonts',
        name: '字体与字号',
        status: families.size > limits.fontFamilies || sizes.size > limits.typeSizes || tiny.length ? 'warn' : 'pass',
        detail: `${
          families.size ? `${families.size} 个字体族` : '仅系统字体'
        } · ${sizes.size} 档字号${sizes.size ? `（最小 ${Math.min(...[...sizes.keys()].map(Number))}px）` : ''}`,
      },
      {
        id: 'palette',
        name: '配色收敛',
        status: colorRoles.size > limits.paletteRoles ? 'warn' : 'pass',
        detail: `${colorRoles.size} 个颜色角色 · ${colors.size} 个色值`,
      },
      {
        id: 'easing',
        name: '缓动一致',
        status: easings.size > limits.easings ? 'warn' : 'pass',
        detail: `${easings.size} 条缓动`,
      },
      {
        id: 'offline',
        name: '离线资源',
        status: remotes.size ? 'fail' : 'pass',
        detail: remotes.size ? `${remotes.size} 个远程资源` : '无远程字体 / 脚本',
      },
    ],
  }
}

/** 单帧颜色统计：色簇数量与强调色（高饱和）面积。 */
export function analyzeFrameAesthetic(frames = [], { spec = AESTHETIC_SPEC } = {}) {
  const limits = spec.limits
  const findings = []
  const paletteCounts = []
  const accentRatios = []

  for (const frame of frames) {
    const rgb = frame?.rgb
    if (!rgb?.length) continue
    const pixels = Math.floor(rgb.length / 3)
    if (!pixels) continue
    const buckets = new Map()
    let accent = 0
    for (let index = 0; index < pixels; index += 1) {
      const r = rgb[index * 3]
      const g = rgb[index * 3 + 1]
      const b = rgb[index * 3 + 2]
      const key = ((r >> 5) << 10) | ((g >> 5) << 5) | (b >> 5)
      buckets.set(key, (buckets.get(key) || 0) + 1)
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      const saturation = max ? (max - min) / max : 0
      if (saturation >= 0.55 && max >= 64) accent += 1
    }
    let significant = 0
    for (const count of buckets.values()) {
      if (count / pixels >= 0.01) significant += 1
    }
    paletteCounts.push(significant)
    accentRatios.push(accent / pixels)
  }

  const maxPalette = paletteCounts.length ? Math.max(...paletteCounts) : 0
  const meanAccent = accentRatios.length ? accentRatios.reduce((sum, value) => sum + value, 0) / accentRatios.length : 0
  if (maxPalette > limits.paletteColors) {
    findings.push({
      stage: 'aesthetic',
      severity: 'warning',
      code: 'busy_palette',
      message: `画面最多出现 ${maxPalette} 个色簇（规范 ${limits.paletteColors}）：颜色太多会显得脏，先减到一套主色 + 一个强调色。`,
      selector: '[data-composition-id]',
      sourceFile: 'index.html',
      time: 0,
    })
  }
  if (meanAccent > limits.accentCoverage) {
    findings.push({
      stage: 'aesthetic',
      severity: 'warning',
      code: 'accent_flood',
      message: `高饱和像素平均占 ${percent(meanAccent)}（规范 ≤ ${percent(limits.accentCoverage)}）：强调色铺得太满，把饱和留给焦点。`,
      selector: '[data-composition-id]',
      sourceFile: 'index.html',
      time: 0,
    })
  }

  return {
    spec: { id: spec.id, name: spec.name, version: spec.version },
    findings,
    metrics: { paletteColors: maxPalette, accentCoverage: Number(meanAccent.toFixed(4)) },
    checks: [
      {
        id: 'frame-palette',
        name: '画面配色',
        status: maxPalette > limits.paletteColors ? 'warn' : 'pass',
        detail: `最多 ${maxPalette} 个色簇`,
      },
      {
        id: 'accent',
        name: '强调色面积',
        status: meanAccent > limits.accentCoverage ? 'warn' : 'pass',
        detail: `${percent(meanAccent)} 高饱和像素`,
      },
    ],
  }
}

/** 合并源码与画面两层结论，给出可直接写进复查报告的分数。 */
export function reviewAesthetic({ files = [], frames = [], width = 1920, height = 1080, spec = AESTHETIC_SPEC } = {}) {
  const source = analyzeCompositionAesthetic(files, { width, height, spec })
  const frame = frames.length ? analyzeFrameAesthetic(frames, { spec }) : { findings: [], checks: [], metrics: {} }
  const findings = [...source.findings, ...frame.findings]
  const errors = findings.filter((item) => item.severity === 'error').length
  const warnings = findings.filter((item) => item.severity === 'warning').length
  return {
    spec: source.spec,
    score: Math.max(0, Math.min(100, 100 - errors * 18 - warnings * 6)),
    status: errors ? 'fail' : warnings ? 'warn' : 'pass',
    findings,
    checks: [...source.checks, ...frame.checks],
    metrics: { ...source.metrics, ...frame.metrics },
  }
}

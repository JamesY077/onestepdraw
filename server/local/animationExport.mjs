/**
 * 代码动画导出：把时间轴里的 HTML / JSX / TSX 动画源码规范成可渲染的合成工程。
 *
 * - 普通 HTML 单页动画没有动效工程的合成根标记：注入到 <body> 上，
 *   保留原有 DOM、样式与脚本布局，再交给同一套本机渲染链路出 MP4。
 * - 已经带 data-composition-id 的工程只补齐画幅、时长与片段轨道标记。
 * - JSX / TSX 预览阶段本来就是占位卡片，导出时也生成同款静态卡片，
 *   至少保证整片可导出、不会黑场，也不会被一概拒绝。
 */

const escapeAttr = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

export const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

function findCompositionRoot(html) {
  const re = /<([a-z][\w:-]*)\b[^>]*\bdata-composition-id\s*=\s*["']([^"']+)["'][^>]*>/gi
  const candidates = []
  for (const match of html.matchAll(re)) {
    const tag = match[0]
    const attr = (name) => {
      const found = tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'))
      return found ? found[1] : ''
    }
    candidates.push({
      tag,
      index: match.index || 0,
      id: match[2],
      width: Number(attr('data-width')) || 0,
      height: Number(attr('data-height')) || 0,
    })
  }
  if (!candidates.length) return null
  return (
    candidates.find((item) => item.id.toLowerCase() === 'main') ||
    candidates.find((item) => item.width && item.height) ||
    candidates[0]
  )
}

/** 在开始标签上补齐或覆盖属性，不动标签里的其他内容。 */
function setTagAttributes(tag, attributes) {
  let next = tag
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === '') continue
    const existing = new RegExp(
      `\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`,
      'i',
    )
    const piece = `${name}="${escapeAttr(value)}"`
    if (existing.test(next)) {
      next = next.replace(existing, () => ` ${piece}`)
    } else {
      next = next.replace(/(\/?>)$/, (end) => ` ${piece}${end}`)
    }
  }
  return next
}

function patchCompositionRoot(html, attributes) {
  const root = findCompositionRoot(html)
  if (root) {
    const patched = setTagAttributes(root.tag, attributes)
    return html.slice(0, root.index) + patched + html.slice(root.index + root.tag.length)
  }
  const bodyMatch = html.match(/<body\b[^>]*>/i)
  if (bodyMatch && bodyMatch.index !== undefined) {
    const patched = setTagAttributes(bodyMatch[0], attributes)
    return html.slice(0, bodyMatch.index) + patched + html.slice(bodyMatch.index + bodyMatch[0].length)
  }
  const bodyOpen = `<body ${Object.entries(attributes)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([name, value]) => `${name}="${escapeAttr(value)}"`)
    .join(' ')}>`
  if (/<html\b/i.test(html)) {
    if (/<\/head\s*>/i.test(html)) {
      let next = html.replace(/<\/head\s*>/i, (end) => `${end}\n${bodyOpen}`)
      if (/<\/html\s*>/i.test(next)) {
        next = next.replace(/<\/html\s*>/i, (end) => `</body>\n${end}`)
      } else {
        next += '\n</body>'
      }
      return next
    }
    if (/<\/html\s*>/i.test(html)) {
      return html.replace(/<\/html\s*>/i, (end) => `${bodyOpen}\n</body>\n${end}`)
    }
    return `${html}\n${bodyOpen}\n</body>`
  }
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
${bodyOpen}
${html}
</body>
</html>`
}

function ensureClipAttributes(html, duration) {
  let track = 0
  return html.replace(
    /<[a-z][\w:-]*\b[^>]*\bclass\s*=\s*["'][^"']*\bclip\b[^"']*["'][^>]*>/gi,
    (tag) => {
      track += 1
      const attributes = {}
      if (!/\bdata-start\s*=/i.test(tag)) attributes['data-start'] = '0'
      if (!/\bdata-duration\s*=/i.test(tag)) attributes['data-duration'] = String(duration)
      if (!/\bdata-track-index\s*=/i.test(tag)) attributes['data-track-index'] = String(track)
      return Object.keys(attributes).length ? setTagAttributes(tag, attributes) : tag
    },
  )
}

/** JSX / TSX 在剪辑台里只显示占位卡片；导出保持同一视觉，不假装渲染了源码。 */
export function animationPlaceholderHtml({
  language = 'jsx',
  name = '代码动画',
  width = 1280,
  height = 720,
  duration = 5,
} = {}) {
  const label = String(language || 'jsx').toUpperCase()
  const safeName = escapeHtml(name || '代码动画')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #f6f1e8; }
  body { display: flex; align-items: center; justify-content: center; color: #2b241f; font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; }
  .sf-placeholder { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 32px 44px; border: 1px solid rgba(180, 85, 58, 0.22); border-radius: 20px; background: rgba(255, 253, 248, 0.86); text-align: center; }
  .sf-placeholder strong { color: #b4553a; font-size: ${Math.max(28, Math.round(height * 0.055))}px; letter-spacing: -0.01em; }
  .sf-placeholder span { font-size: ${Math.max(18, Math.round(height * 0.032))}px; font-weight: 600; }
  .sf-placeholder small { color: #8b7c6f; font-size: ${Math.max(14, Math.round(height * 0.022))}px; }
</style>
</head>
<body data-composition-id="main" data-start="0" data-duration="${escapeAttr(duration)}" data-width="${escapeAttr(width)}" data-height="${escapeAttr(height)}">
  <main class="sf-placeholder">
    <strong>${escapeHtml(label)} 代码动画</strong>
    <span>${safeName}</span>
    <small>选中片段发给 AI 可直接修改原源码</small>
  </main>
</body>
</html>`
}

/**
 * 把代码动画源码转成带单一合成根的 HTML。
 * @param {string} source 原始 HTML 源码
 * @param {{ language?: string, width?: number, height?: number, duration?: number, name?: string }} options
 */
export function prepareAnimationCompositionSource(source, options = {}) {
  const language = String(options.language || 'html').toLowerCase()
  const width = Math.max(2, Math.round(Number(options.width) || 1280))
  const height = Math.max(2, Math.round(Number(options.height) || 720))
  const duration = Math.max(0.1, Math.round((Number(options.duration) || 5) * 1000) / 1000)
  const name = String(options.name || '代码动画')
  if (language === 'jsx' || language === 'tsx') {
    return animationPlaceholderHtml({ language, name, width, height, duration })
  }
  const html = String(source || '').trim()
  if (!html) throw new Error(`代码动画「${name}」缺少源码，无法导出`)

  const root = findCompositionRoot(html)
  const attributes = {
    'data-composition-id': root?.id || 'main',
    'data-start': '0',
    'data-duration': String(duration),
    'data-width': String(width),
    'data-height': String(height),
  }
  let next = patchCompositionRoot(html, attributes)
  next = ensureClipAttributes(next, duration)
  return next
}

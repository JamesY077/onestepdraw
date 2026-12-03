/**
 * 版面边界审查：找出「文字/元素超出画幅」和「文字超出自己的底色卡片」。
 *
 * 成片视觉审查看的是像素，能发现黑边、空帧、拉伸，但看不出「一行字被卡片下沿裁掉」
 * 这种局部越界——它只占画面很小一块，整体指标完全正常。这类问题的根因在源码：
 * SVG 里 text 的坐标是写死的，卡片高度一改就可能越界。所以这里直接量源码。
 *
 * 只做确定性的几何估算，不联网、不依赖浏览器：
 * - 用字宽系数估算文字盒子（中文 1em，拉丁 0.56em，空格 0.3em）；
 * - 取「包含文字中心点的最小 rect」当它的底色卡片；
 * - 文字盒子超出卡片超过容差 → warning；超出画幅 → error。
 */

const CJK = /[\u2e80-\u9fff\uff00-\uffef\u3000-\u303f]/
const LATIN = /[A-Za-z0-9]/

/** 单字宽度（em）。跟视觉审查里的 charUnits 保持同一套系数。 */
export function charEm(char) {
  if (!char) return 0
  if (char === ' ' || char === '\t') return 0.3
  if (CJK.test(char)) return 1
  if (LATIN.test(char)) return 0.56
  return 0.6
}

export function measureText(text, fontSize) {
  let em = 0
  for (const char of String(text || '')) em += charEm(char)
  return {
    width: em * fontSize,
    height: fontSize * 1.2,
    // 视觉中心大约在基线往上 0.32em 的位置。
    centerOffset: fontSize * 0.32,
  }
}

function parseAttrs(source) {
  const attrs = {}
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)')/g
  let match
  while ((match = re.exec(source))) {
    attrs[match[1]] = match[3] !== undefined ? match[3] : match[4]
  }
  return attrs
}

function num(value, fallback = 0) {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/** 把 `<rect ...>` / `<text ...>内容</text>` 按文档顺序抽出来。 */
export function collectShapes(source) {
  const shapes = []
  const text = String(source || '')
  // <defs> 里的 rect 是 clipPath / pattern / mask 的几何，不是画面上的卡片。
  // 拿它当底色卡片会把「刚好落在遮罩矩形范围内」的正文误判成越界。
  const defsRanges = []
  const defsRe = /<defs\b[^>]*>([\s\S]*?)<\/defs>/g
  let defsMatch
  while ((defsMatch = defsRe.exec(text))) {
    defsRanges.push([defsMatch.index, defsMatch.index + defsMatch[0].length])
  }
  const inDefs = (index) => defsRanges.some(([start, end]) => index >= start && index < end)
  const re = /<rect\b([^>]*?)\/?>|<text\b([^>]*)>([\s\S]*?)<\/text>/g
  let match
  while ((match = re.exec(text))) {
    if (inDefs(match.index)) continue
    if (match[1] !== undefined) {
      const attrs = parseAttrs(match[1])
      if (!attrs.width || !attrs.height) continue
      shapes.push({
        kind: 'rect',
        x: num(attrs.x),
        y: num(attrs.y),
        width: num(attrs.width),
        height: num(attrs.height),
        rx: num(attrs.rx),
        stroke: num(attrs['stroke-width'], 0),
        index: match.index,
      })
      continue
    }
    const attrs = parseAttrs(match[2])
    const text = match[3].replace(/<[^>]+>/g, '').trim()
    if (!text) continue
    const fontSize = num(attrs['font-size'], 40)
    shapes.push({
      kind: 'text',
      text,
      fontSize,
      x: num(attrs.x),
      y: num(attrs.y),
      anchor: attrs['text-anchor'] || 'start',
      stroke: num(attrs['stroke-width'], 0),
      index: match.index,
      ...measureText(text, fontSize),
    })
  }
  return shapes
}

/** 画幅：优先 data-width/data-height，其次 viewBox。 */
export function canvasSize(source) {
  const root = /data-width="(\d+(?:\.\d+)?)"[^>]*data-height="(\d+(?:\.\d+)?)"/.exec(source)
  if (root) return { width: Number(root[1]), height: Number(root[2]) }
  const viewBox = /viewBox="(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)"/.exec(source)
  if (viewBox) {
    return { width: Number(viewBox[3]), height: Number(viewBox[4]) }
  }
  return { width: 1920, height: 1080 }
}

function textBox(shape) {
  const left = shape.anchor === 'middle' ? shape.x - shape.width / 2 : shape.anchor === 'end' ? shape.x - shape.width : shape.x
  const top = shape.y - shape.fontSize * 0.88
  return {
    left: left - shape.stroke / 2,
    right: left + shape.width + shape.stroke / 2,
    top: top - shape.stroke / 2,
    bottom: top + shape.height + shape.stroke / 2,
    centerX: left + shape.width / 2,
    centerY: shape.y - shape.centerOffset,
  }
}

function contains(rect, x, y) {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
}

function overflowAmount(inner, outer) {
  return Math.max(
    outer.left - inner.left,
    inner.right - outer.right,
    outer.top - inner.top,
    inner.bottom - outer.bottom,
    0,
  )
}

/**
 * 审查一份组合源码里的越界问题。
 * 返回 [{ code, severity, message, selector, time }]，可直接并进 motion check 的 findings。
 */
export function reviewSourceBounds(source, { shotId = '', width, height } = {}) {
  const canvas = width && height ? { width, height } : canvasSize(source)
  const shapes = collectShapes(source)
  const rects = shapes.filter((shape) => shape.kind === 'rect')
  const findings = []
  const tolerance = Math.max(2, canvas.width * 0.002)
  const seen = new Set()

  for (const shape of shapes) {
    if (shape.kind !== 'text') continue
    const box = textBox(shape)
    const label = shape.text.slice(0, 18)
    const push = (severity, code, message) => {
      const key = `${code}:${label}`
      if (seen.has(key)) return
      seen.add(key)
      findings.push({
        stage: 'layout',
        severity,
        code,
        message,
        selector: `text:${label}`,
        sourceFile: 'index.html',
        time: 0,
      })
    }

    // 1. 超出画幅：画布外的东西永远看不到，属于硬错误。
    const outside = Math.max(
      -box.left,
      box.right - canvas.width,
      -box.top,
      box.bottom - canvas.height,
    )
    if (outside > tolerance) {
      push(
        'error',
        'text-outside-canvas',
        `${shotId ? `${shotId} ` : ''}「${label}」超出画幅 ${Math.round(outside)}px，渲染后会被直接裁掉`,
      )
      continue
    }

    // 2. 找到包住文字中心的最小卡片（跳过全画幅底色），量它在卡片里是否越界。
    const card = rects
      .filter((rect) => rect.index < shape.index && contains(rect, box.centerX, box.centerY))
      .filter((rect) => rect.width < canvas.width * 0.98 || rect.height < canvas.height * 0.98)
      .sort((a, b) => a.width * a.height - b.width * b.height)[0]
    if (!card) continue
    const cardBox = {
      left: card.x,
      right: card.x + card.width,
      top: card.y,
      bottom: card.y + card.height,
    }
    const overflow = overflowAmount(box, cardBox)
    if (overflow > tolerance) {
      push(
        'warning',
        'text-outside-card',
        `${shotId ? `${shotId} ` : ''}「${label}」超出底色卡片 ${Math.round(overflow)}px（卡片 ${Math.round(
          card.width,
        )}×${Math.round(card.height)}），渲染后会被卡片边缘切断`,
      )
    }
  }
  return findings
}

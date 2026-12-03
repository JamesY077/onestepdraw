/**
 * 模板目录：前端启动时把 OpenMotion 与内置风格模板登记到本地服务，
 * 本机 CLI Agent（Codex / Claude Code 等）没有宿主工具，也能通过 HTTP 检索模板库，
 * 不会在用户换风格时回答“没有模板检索工具”。
 *
 * 目录只保存元数据与工程文件清单，实际资源仍由 /local/motion/create 按需缓存。
 */

const MAX_QUERY = 80

function text(value) {
  return typeof value === 'string' ? value : ''
}

function lower(value) {
  return text(value).toLowerCase()
}

/** 允许前端重复登记：同一 id 后写覆盖先写，保持顺序稳定。 */
export function normalizeTemplateCatalog(input) {
  const openmotion = new Map()
  for (const item of Array.isArray(input?.openmotion) ? input.openmotion : []) {
    const id = text(item?.id).trim()
    if (!id) continue
    openmotion.set(id, {
      ...item,
      id,
      files: Array.isArray(item.files) ? item.files : [],
      colors: Array.isArray(item.colors) ? item.colors : [],
    })
  }
  const builtin = new Map()
  for (const item of Array.isArray(input?.builtin) ? input.builtin : []) {
    const id = text(item?.id).trim()
    if (!id) continue
    builtin.set(id, { ...item, id })
  }
  return {
    updatedAt: Number(input?.updatedAt) || Date.now(),
    openmotion: [...openmotion.values()],
    builtin: [...builtin.values()],
  }
}

export function templateTags(template) {
  return [template?.style, template?.useCase, template?.presentation, template?.brand, ...(template?.colors || [])]
    .map((item) => text(item).trim())
    .filter(Boolean)
}

export function summarizeOpenMotion(template) {
  return {
    id: template.id,
    source: 'openmotion',
    name: template.name,
    summary: template.summary,
    tags: templateTags(template),
    duration: template.duration,
    width: template.width,
    height: template.height,
    editable: Boolean(template.editable),
    brand: template.brand,
  }
}

export function summarizeBuiltin(template) {
  return {
    id: `builtin:${template.id}`,
    source: 'builtin',
    code: template.code,
    name: template.name,
    category: template.category,
    poster: template.poster,
    guide: text(template.guide).replace(/\s+/g, ' ').slice(0, 320),
  }
}

function matches(haystack, query) {
  return !query || lower(haystack).includes(query)
}

/** 关键词检索：OpenMotion 看名称/简介/风格/品牌，内置模板看名称/代号/分类/提示词。 */
export function filterMotionTemplates(catalog, options = {}) {
  const query = lower(options.query).slice(0, MAX_QUERY)
  const tag = text(options.tag).trim().toLowerCase()
  const limit = Math.min(50, Math.max(1, Number(options.limit) || 8))
  const openmotion = (catalog?.openmotion || []).filter((template) => {
    if (tag && !templateTags(template).some((item) => lower(item).includes(tag))) return false
    return matches(
      [template.name, template.summary, template.style, template.reviewFocus, template.useCase, template.presentation, template.brand]
        .map(text)
        .join(' '),
      query,
    )
  })
  const builtin = (catalog?.builtin || []).filter((template) => {
    if (tag && !lower(template.category).includes(tag)) return false
    return matches([template.name, template.code, template.category, template.guide].map(text).join(' '), query)
  })
  return {
    openmotion: openmotion.slice(0, limit).map(summarizeOpenMotion),
    builtin: builtin.slice(0, limit).map(summarizeBuiltin),
    totals: { openmotion: openmotion.length, builtin: builtin.length },
  }
}

/** 按 id 取完整条目：OpenMotion 带 files/indexUrl，内置模板带完整 guide。 */
export function findMotionTemplate(catalog, rawId) {
  const id = text(rawId).trim()
  if (!id) return null
  const builtinKey = id.replace(/^builtin:/, '')
  const builtin = (catalog?.builtin || []).find(
    (item) => item.id === builtinKey || lower(item.code) === lower(builtinKey),
  )
  if (builtin) return { source: 'builtin', template: builtin }
  const openmotion = (catalog?.openmotion || []).find((item) => item.id === id)
  if (openmotion) return { source: 'openmotion', template: openmotion }
  return null
}

#!/usr/bin/env node
/**
 * 模板库体检：只保留有参考图、有风格说明、资源真实存在的模板。
 * 任何一项不通过都会以非零退出码结束，方便提交前跑一次。
 */
import assert from 'node:assert/strict'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'

const server = await createServer({ root: process.cwd(), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })

try {
  const { BUILTIN_TEMPLATES, TEMPLATE_CATEGORIES } = await server.ssrLoadModule('/src/features/template/builtin.ts')
  const { OPENMOTION_TEMPLATES } = await server.ssrLoadModule('/src/features/template/openmotionCatalog.ts')

  const problems = []
  const ids = new Set()
  const names = new Map()
  for (const template of BUILTIN_TEMPLATES) {
    if (ids.has(template.id)) problems.push(`重复模板 ID：${template.id}`)
    ids.add(template.id)
    const nameKey = `${template.category}::${template.name}`
    if (names.has(nameKey)) problems.push(`同分类重复模板名：${template.name}（${names.get(nameKey)} / ${template.id}）`)
    names.set(nameKey, template.id)
    if (!TEMPLATE_CATEGORIES.some((category) => category.label === template.category)) {
      problems.push(`未知分类：${template.id} → ${template.category}`)
    }
    if (!template.guide?.trim() || template.guide.trim().length < 40) problems.push(`缺少风格说明：${template.id}`)
    if (/<skill>|docs\/styles\//.test(template.guide || '')) problems.push(`说明里引用了不存在的参考路径：${template.id}`)
    if (!template.still && !template.generated) problems.push(`没有可用参考图：${template.id}`)
    if (!template.poster) {
      problems.push(`缺少封面：${template.id}`)
    } else {
      const file = join('public', template.poster.split('?')[0])
      if (!existsSync(file)) problems.push(`封面文件不存在：${template.id} → ${template.poster}`)
      else if (statSync(file).size < 2_000) problems.push(`封面疑似空占位：${template.id} → ${template.poster}`)
    }
    for (const reference of template.references || []) {
      if (!existsSync(join('public', reference.split('?')[0]))) problems.push(`参考图不存在：${template.id} → ${reference}`)
    }
  }

  const openMotionIds = new Set()
  for (const template of OPENMOTION_TEMPLATES) {
    if (openMotionIds.has(template.id)) problems.push(`重复 OpenMotion ID：${template.id}`)
    openMotionIds.add(template.id)
    if (!template.cover && !template.video && !template.editable) problems.push(`缺少视觉依据：${template.id}`)
    if (!template.style?.trim() && !template.motionDoc?.trim() && !template.summary?.trim()) {
      problems.push(`缺少动效说明：${template.id}`)
    }
  }

  assert.equal(problems.length, 0, `\n模板体检未通过：\n- ${problems.join('\n- ')}\n`)
  console.log(`✓ 模板体检通过：内置 ${BUILTIN_TEMPLATES.length} 条（${TEMPLATE_CATEGORIES.length} 个分类），OpenMotion ${OPENMOTION_TEMPLATES.length} 条；封面、参考图、说明全部可用。`)
} finally {
  await server.close()
}

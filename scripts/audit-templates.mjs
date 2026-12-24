#!/usr/bin/env node
/**
 * 模板库体检：只保留有参考图、有风格说明、资源真实存在的模板。
 * 任何一项不通过都会以非零退出码结束，方便提交前跑一次。
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'

const server = await createServer({ root: process.cwd(), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })

try {
  const { BUILTIN_TEMPLATES, TEMPLATE_CATEGORIES } = await server.ssrLoadModule('/src/features/template/builtin.ts')
  const { MOTION_TEMPLATES } = await server.ssrLoadModule('/src/features/template/motionTemplateCatalog.ts')
  const { SFX_TEMPLATES, SFX_CATEGORIES, SFX_ACTION_PRESETS, SFX_LIBRARY_META } =
    await server.ssrLoadModule('/src/features/template/sfxLibrary.ts')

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

  const motionTemplateIds = new Set()
  for (const template of MOTION_TEMPLATES) {
    if (motionTemplateIds.has(template.id)) problems.push(`重复 动效模板库 ID：${template.id}`)
    motionTemplateIds.add(template.id)
    if (!template.cover && !template.video && !template.editable) problems.push(`缺少视觉依据：${template.id}`)
    if (!template.style?.trim() && !template.motionDoc?.trim() && !template.summary?.trim()) {
      problems.push(`缺少动效说明：${template.id}`)
    }
  }

  /* ------------------------------ 音效库 ------------------------------ */
  const sfxIds = new Set()
  for (const template of SFX_TEMPLATES) {
    if (!template.id || sfxIds.has(template.id)) problems.push(`重复 音效库 ID：${template.id}`)
    sfxIds.add(template.id)
    if (!SFX_CATEGORIES.some((category) => category.id === template.category)) {
      problems.push(`音效分类未知：${template.id} → ${template.category}`)
    }
    if (template.license !== 'CC0-1.0') problems.push(`音效许可证异常：${template.id} → ${template.license}`)
    if (!template.name?.trim() || !template.description?.trim()) problems.push(`音效缺少名称或说明：${template.id}`)
    if (!Array.isArray(template.actions) || !template.actions.length) problems.push(`音效缺少动作标签：${template.id}`)
    if (!(template.durationSec > 0) || !(template.peakAtSec >= 0) || template.peakAtSec > template.durationSec) {
      problems.push(`音效时长 / 峰值时间不合法：${template.id}`)
    }
    if (!(template.volume > 0 && template.volume <= 1)) problems.push(`音效音量不合法：${template.id}`)
    if (!template.source?.includes('Stepframe')) problems.push(`音效缺少原创来源标注：${template.id}`)
    if (!template.path || !existsSync(join('public', template.path.split('?')[0]))) {
      problems.push(`音效文件不存在：${template.id} → ${template.path}`)
    } else {
      const file = join('public', template.path.split('?')[0])
      const buffer = readFileSync(file)
      if (buffer.length < 500) problems.push(`音效疑似空文件：${template.id}`)
      if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
        problems.push(`音效不是合法 WAV：${template.id}`)
      } else {
        const sampleRate = buffer.readUInt32LE(24)
        const channels = buffer.readUInt16LE(22)
        const bits = buffer.readUInt16LE(34)
        if (sampleRate !== 44100 || channels !== 1 || bits !== 16) {
          problems.push(`音效格式不符合 44.1kHz/16-bit/mono 约定：${template.id}`)
        }
        let dataSize = 0
        let offset = 12
        while (offset + 8 <= buffer.length) {
          const id = buffer.toString('ascii', offset, offset + 4)
          const size = buffer.readUInt32LE(offset + 4)
          if (id === 'data') {
            dataSize = size
            break
          }
          offset += 8 + size + (size % 2)
        }
        const actualSec = dataSize / (sampleRate * channels * (bits / 8))
        if (!(actualSec > 0.01)) problems.push(`音效没有有效采样数据：${template.id}`)
        else if (Math.abs(actualSec - template.durationSec) > 0.08) {
          problems.push(`音效时长与元数据不一致：${template.id}（文件 ${actualSec.toFixed(3)}s / 元数据 ${template.durationSec}s）`)
        }
      }
    }
  }
  const presetActions = new Set()
  for (const preset of SFX_ACTION_PRESETS) {
    if (!preset.action || presetActions.has(preset.action)) problems.push(`重复音效动作预设：${preset.action}`)
    presetActions.add(preset.action)
    if (!sfxIds.has(preset.primary)) problems.push(`动作预设 ${preset.action} 的首选音效不存在：${preset.primary}`)
    if (preset.alternates !== undefined && !Array.isArray(preset.alternates)) {
      problems.push(`动作预设 alternates 格式异常：${preset.action}`)
    }
    for (const id of preset.alternates || []) {
      if (!sfxIds.has(id)) problems.push(`动作预设 ${preset.action} 指向不存在的备选音效：${id}`)
    }
  }
  for (const file of ['public/sfx/manifest.json']) {
    if (!existsSync(file)) problems.push(`音效清单缺失：${file}`)
  }
  if (!SFX_LIBRARY_META?.version) problems.push('音效库缺少版本号')

  /* ------------------------------ 模板库清单 ------------------------------ */
  const manifestFile = join('public', 'template-library.json')
  if (!existsSync(manifestFile)) {
    problems.push('缺少模板库清单 public/template-library.json（运行 npm run templates:update）')
  } else {
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
    if (manifest.schema !== 1) problems.push(`模板库清单 schema 异常：${manifest.schema}`)
    if (!/^\d{4}\.\d{2}\.\d{2}(?:\.\d+)?$/.test(String(manifest.libraryVersion || ''))) {
      problems.push(`模板库清单版本号异常：${manifest.libraryVersion}`)
    }
    if (!manifest.updatedAt || Number.isNaN(Date.parse(manifest.updatedAt))) problems.push('模板库清单缺少合法 updatedAt')
    if (!manifest.appVersion) problems.push('模板库清单缺少 appVersion')
    const expected = {
      builtin: BUILTIN_TEMPLATES.length,
      motion: MOTION_TEMPLATES.length,
      sfx: SFX_TEMPLATES.length,
      categories: TEMPLATE_CATEGORIES.length,
      sfxCategories: SFX_CATEGORIES.length,
      sfxActionPresets: SFX_ACTION_PRESETS.length,
    }
    for (const [key, value] of Object.entries(expected)) {
      if (manifest.counts?.[key] !== value) {
        problems.push(`模板库清单数量过期：${key} 应为 ${value}，实际 ${manifest.counts?.[key]}（运行 npm run templates:update）`)
      }
    }
    if (!Array.isArray(manifest.changelog) || !manifest.changelog.length) problems.push('模板库清单缺少 changelog')
    const sourceIds = new Set((manifest.sources || []).map((item) => item.id))
    for (const id of ['builtin', 'motion', 'sfx']) {
      if (!sourceIds.has(id)) problems.push(`模板库清单缺少来源：${id}`)
    }
  }

  assert.equal(problems.length, 0, `\n模板体检未通过：\n- ${problems.join('\n- ')}\n`)
  console.log(
    `✓ 模板体检通过：内置 ${BUILTIN_TEMPLATES.length} 条（${TEMPLATE_CATEGORIES.length} 个分类），动效模板库 ${MOTION_TEMPLATES.length} 条，` +
      `音效库 ${SFX_TEMPLATES.length} 条（${SFX_CATEGORIES.length} 个分类 / ${SFX_ACTION_PRESETS.length} 组动作预设）；` +
      '封面、WAV、许可证、清单全部可用。',
  )
} finally {
  await server.close()
}

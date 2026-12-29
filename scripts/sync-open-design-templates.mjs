#!/usr/bin/env node
/**
 * 从 open-design.ai 官网同步最新动效模板目录。
 *
 *   node scripts/sync-open-design-templates.mjs
 *   node scripts/sync-open-design-templates.mjs --offline   # 仅用本地已有 JSON 重建 TS
 *
 * 产出：
 *   - src/features/template/motionTemplateCatalog.ts（前端静态目录，随安装包发布）
 *   - public/motion-template-catalog.json（运行时更新服务的基线目录与摘要）
 *
 * 流程：抓取 /zh/templates/ 列表页 → 解析 345 张 SSR 卡片 → 对需要新版
 * motion.md / 可编辑工程 ZIP 的条目抓详情页 → 与本地已有条目合并保留富文本字段。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  fetchPublicText,
  mergeOfficialCatalog,
  officialCatalogHash,
  parseOfficialDetail,
  parseOfficialTemplateCards,
} from '../server/local/openDesignCatalog.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE_URL = process.env.STEPFRAME_TEMPLATE_SOURCE_URL || 'https://open-design.ai/zh/templates/'
const args = process.argv.slice(2)
const offline = args.includes('--offline')
const catalogJsonPath = path.join(root, 'public', 'motion-template-catalog.json')
const tsPath = path.join(root, 'src', 'features', 'template', 'motionTemplateCatalog.ts')

function readExistingTemplates() {
  if (fs.existsSync(catalogJsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(catalogJsonPath, 'utf8'))
      if (Array.isArray(parsed?.templates)) return parsed.templates
      if (Array.isArray(parsed)) return parsed
    } catch {
      // 继续从 TS 目录兜底读取。
    }
  }
  if (!fs.existsSync(tsPath)) return []
  const source = fs.readFileSync(tsPath, 'utf8')
  const match = source.match(/MOTION_TEMPLATES_RAW: MotionTemplate\[\] = (\[[\s\S]*?\n\])\n/)
  if (!match) return []
  try {
    return JSON.parse(match[1])
  } catch {
    return []
  }
}

function writeCatalogJson(templates, hash, sourceUrl) {
  const payload = {
    schema: 1,
    sourceUrl,
    officialHash: hash,
    updatedAt: new Date().toISOString(),
    count: templates.length,
    editableCount: templates.filter((item) => item.editable).length,
    templates,
  }
  fs.writeFileSync(catalogJsonPath, `${JSON.stringify(payload, null, 2)}\n`)
}

function writeTs(templates) {
  const header = `/**
 * 动效模板目录快照。
 *
 * 由 scripts/sync-open-design-templates.mjs 从 https://open-design.ai/zh/templates/ 同步生成，请勿手改。
 * 参考视频、品牌、截图与字体的原始权利归各自作者，导出目录不代表重新授权；
 * 每条模板保留 sourceUrl 署名，复刻产物属于独立的再创作。
 * 生成时间：${new Date().toISOString().slice(0, 10)}，共 ${templates.length} 条。
 */
import type { MotionTemplate } from './motionTemplateTypes'

export const MOTION_TEMPLATES_RAW: MotionTemplate[] = `
  const footer = `

/** 模板库只保留「有视觉依据」的条目：封面、参考视频或可编辑工程至少有一个，并且有风格/动效说明。 */
export const MOTION_TEMPLATES = MOTION_TEMPLATES_RAW.filter(
  (template) =>
    Boolean(template.cover || template.video || template.editable) &&
    Boolean(template.style?.trim() || template.motionDoc?.trim() || template.summary?.trim()),
)
`
  fs.writeFileSync(tsPath, `${header}${JSON.stringify(templates, null, 2)}\n${footer}`)
}

async function fetchText(url, timeoutMs = 20_000) {
  return fetchPublicText(url, { timeoutMs })
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

const baseline = readExistingTemplates()
let templates
let hash
let sourceUrl = SOURCE_URL

if (offline) {
  if (!baseline.length) throw new Error('本地没有可读取的模板目录，不能 --offline。')
  templates = baseline
  hash = officialCatalogHash([])
  sourceUrl = 'offline'
  const cached = fs.existsSync(catalogJsonPath) ? JSON.parse(fs.readFileSync(catalogJsonPath, 'utf8')) : null
  if (cached?.officialHash) hash = cached.officialHash
} else {
  console.log(`抓取官网模板列表：${SOURCE_URL}`)
  const html = await fetchText(SOURCE_URL)
  const cards = parseOfficialTemplateCards(html)
  if (!cards.length) throw new Error('官网模板列表没有解析到任何卡片，页面结构可能已变化。')
  hash = officialCatalogHash(cards)
  const baselineById = new Map(baseline.map((item) => [item.id, item]))
  const needDetail = cards.filter((card) => {
    const base = baselineById.get(card.id)
    if (!base) return true
    if (card.resourceKind === 'editable_project') {
      if (!base.projectZipUrl) return true
      if (base.name !== card.name || base.summary !== card.summary) return true
    } else if (base.editable) {
      return true
    }
    if (!base.motionDoc) return true
    return false
  })
  console.log(`列表卡片 ${cards.length} 条（可编辑 ${cards.filter((c) => c.resourceKind === 'editable_project').length}），需补抓详情 ${needDetail.length} 条…`)
  let done = 0
  const details = new Map()
  await mapLimit(needDetail, 12, async (card) => {
    try {
      const detailUrl = new URL(card.detailHref || `/zh/templates/${card.id}/`, SOURCE_URL).href
      const detailHtml = await fetchText(detailUrl)
      details.set(card.id, parseOfficialDetail(detailHtml))
    } catch (error) {
      console.warn(`  详情页抓取失败 ${card.id}：${error.message}`)
    } finally {
      done += 1
      if (done % 40 === 0 || done === needDetail.length) console.log(`  详情进度 ${done}/${needDetail.length}`)
    }
  })
  templates = mergeOfficialCatalog(cards, baseline, details)
}

writeCatalogJson(templates, hash, sourceUrl)
writeTs(templates)

const editable = templates.filter((item) => item.editable).length
const withZip = templates.filter((item) => item.projectZipUrl).length
console.log(`✓ 已同步 ${templates.length} 条动效模板（可编辑 ${editable} 条，工程 ZIP ${withZip} 条，hash ${hash}）`)
console.log(`  ${path.relative(root, tsPath)}`)
console.log(`  ${path.relative(root, catalogJsonPath)}`)

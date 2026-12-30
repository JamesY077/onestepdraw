#!/usr/bin/env node
/**
 * 模板库扫描与清单更新。
 *
 *   node scripts/update-template-library.mjs
 *   node scripts/update-template-library.mjs --scan
 *   node scripts/update-template-library.mjs --release=1.2.5 --scan --notes="新增…"
 *
 * 作用：
 * 1) 汇总精选模板 / 动效模板库 / 音效库的数量、来源、许可证与版本；
 * 2) 体检本地模板与音效资源（文件、许可证、WAV 头等）；
 * 3) 写入 public/template-library.json，并在版本变化时追加 changelog；
 * 4) 发版流程（scripts/release.mjs）在打包前默认带 --release=<版本> --scan 执行本脚本，
 *    保证每个版本上线前都重新扫描并把新模板纳入清单。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name) => {
  const hit = args.find((item) => item === `--${name}` || item.startsWith(`--${name}=`))
  if (!hit) return ''
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : args[args.indexOf(hit) + 1] || ''
}
const scanEnabled = args.includes('--scan')
const releaseVersion = flag('release')
const notes = flag('notes')

function readJson(file, label) {
  if (!fs.existsSync(file)) {
    throw new Error(`${label}不存在：${path.relative(root, file)}（先运行对应生成脚本）`)
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function fileExistsInPublic(url) {
  if (!url || !url.startsWith('/')) return false
  return fs.existsSync(path.join(root, 'public', url.slice(1).split('?')[0]))
}

const sfxManifest = readJson(path.join(root, 'public', 'sfx', 'manifest.json'), '音效清单')

const problems = []
const sfxIds = new Set()
for (const item of sfxManifest.items || []) {
  if (sfxIds.has(item.id)) problems.push(`音效 ID 重复：${item.id}`)
  sfxIds.add(item.id)
  if (item.license !== 'CC0-1.0') problems.push(`音效许可证异常：${item.id} → ${item.license}`)
  if (!fileExistsInPublic(item.path)) problems.push(`音效文件缺失：${item.id} → ${item.path}`)
  else {
    const file = path.join(root, 'public', item.path.slice(1))
    const header = Buffer.alloc(12)
    const fd = fs.openSync(file, 'r')
    fs.readSync(fd, header, 0, 12, 0)
    fs.closeSync(fd)
    if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE') {
      problems.push(`音效不是合法 WAV：${item.id} → ${item.path}`)
    }
    if (fs.statSync(file).size < 500) problems.push(`音效疑似空文件：${item.id}`)
  }
}
for (const preset of sfxManifest.actionPresets || []) {
  const all = [preset.primary, ...(preset.alternates || [])]
  for (const id of all) {
    if (!sfxIds.has(id)) problems.push(`动作预设 ${preset.action} 指向不存在的音效：${id}`)
  }
}

if (problems.length) {
  console.error(`模板库扫描失败：\n- ${problems.join('\n- ')}`)
  process.exit(1)
}

const server = await createServer({
  root,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
})
let builtinCount = 0
let motionCount = 0
let templateCategoryCount = 0
try {
  const builtin = await server.ssrLoadModule('/src/features/template/builtin.ts')
  const motion = await server.ssrLoadModule('/src/features/template/motionTemplateCatalog.ts')
  builtinCount = builtin.BUILTIN_TEMPLATES?.length || 0
  templateCategoryCount = builtin.TEMPLATE_CATEGORIES?.length || 0
  motionCount = motion.MOTION_TEMPLATES?.length || 0
} finally {
  await server.close()
}

const counts = {
  builtin: builtinCount,
  motion: motionCount,
  sfx: (sfxManifest.items || []).length,
  categories: templateCategoryCount,
  sfxCategories: (sfxManifest.categories || []).length,
  sfxActionPresets: (sfxManifest.actionPresets || []).length,
}

const scanNote = scanEnabled ? '已校验本地精选模板、动效模板库与音效库资源' : ''

const motionCatalogPath = path.join(root, 'public', 'motion-template-catalog.json')
let motionCatalogMeta = { officialHash: '', editableCount: 0, count: 0 }
try {
  const motionCatalog = JSON.parse(fs.readFileSync(motionCatalogPath, 'utf8'))
  motionCatalogMeta = {
    officialHash: String(motionCatalog.officialHash || ''),
    editableCount: Number(motionCatalog.editableCount) || 0,
    count: Number(motionCatalog.count) || 0,
  }
} catch {
  // 旧版本没有运行时目录快照时仍按数量计算。
}

const contentSeed = JSON.stringify({
  counts,
  sfxVersion: sfxManifest.version || '',
  sfxIds: (sfxManifest.items || []).map((item) => item.id),
  motionCatalog: motionCatalogMeta,
})
const contentHash = crypto.createHash('sha256').update(contentSeed).digest('hex').slice(0, 16)

const manifestPath = path.join(root, 'public', 'template-library.json')
let previous = null
try {
  previous = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
} catch {
  previous = null
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const now = new Date()
const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '.')
const appVersion = releaseVersion || pkg.version || '0.0.0'

let nextVersion = previous?.libraryVersion || `${dateStamp}.1`
const changed = !previous || previous.contentHash !== contentHash || previous.appVersion !== appVersion
if (previous) {
  if (changed) {
    const prefix = `${dateStamp}.`
    if (String(previous.libraryVersion).startsWith(prefix)) {
      const seq = Number(String(previous.libraryVersion).slice(prefix.length)) || 0
      nextVersion = `${prefix}${seq + 1}`
    } else {
      nextVersion = `${dateStamp}.1`
    }
  }
} else {
  nextVersion = `${dateStamp}.1`
}

const changedNote = !previous
  ? `初始化模板库：精选 ${counts.builtin} · 动效 ${counts.motion} · 音效 ${counts.sfx}`
  : changed
    ? `${releaseVersion ? `Stepframe ${releaseVersion} 上线扫描：` : '模板库内容更新：'}精选 ${counts.builtin} · 动效 ${counts.motion} · 音效 ${counts.sfx}`
    : '内容无变化，仅刷新扫描记录'
const summary = notes || changedNote

const makeChangelog = () => {
  const list = Array.isArray(previous?.changelog) ? [...previous.changelog] : []
  if (changed) {
    list.unshift({
      version: nextVersion,
      at: now.toISOString(),
      appVersion,
      summary,
      counts,
    })
  } else if (list.length && list[0].version === nextVersion) {
    // 内容相同但描述了本次扫描结果时，保留首条并更新其摘要。
    if (notes) {
      list[0] = { ...list[0], at: now.toISOString(), summary }
    }
  }
  return list.slice(0, 20)
}

const manifest = {
  schema: 1,
  libraryVersion: nextVersion,
  updatedAt: changed ? now.toISOString() : previous?.updatedAt || now.toISOString(),
  appVersion,
  contentHash,
  counts,
  sources: [
    {
      id: 'builtin',
      name: '精选模板（code-animation-prompts）',
      url: 'https://github.com/XiaoyeCodes/code-animation-prompts',
      license: '按上游说明免费分享，禁止包装成付费课程 / 付费 skill 销售',
    },
    {
      id: 'motion',
      name: '动效模板库（open-design.ai）',
      url: 'https://open-design.ai/zh/templates/',
      license: '模板资源随动效模板库提供，仅用于本地可编辑工程复刻',
      updatedAt: now.toISOString(),
    },
    {
      id: 'sfx',
      name: '音效库（Stepframe 原创程序化合成）',
      url: 'local://stepframe-sfx',
      license: 'CC0-1.0',
      revision: sfxManifest.version || '',
      updatedAt: sfxManifest.generatedAt,
    },
  ],
  motionCatalog: motionCatalogMeta,
  changelog: makeChangelog(),
  scan: {
    scannedAt: now.toISOString(),
    note: scanNote || undefined,
  },
}

fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
console.log(
  `${changed ? '✓ 已更新模板库清单' : '✓ 模板库清单无内容变化'}：v${nextVersion}（${counts.builtin} 精选 / ${counts.motion} 动效 / ${counts.sfx} 音效）` +
    (scanNote ? `；${scanNote}` : ''),
)

/**
 * 创作流程（设置页「创作流程」9 环 Skill）的服务端权威配置。
 *
 * 设置页的逐环选择原本只存在于渲染进程 localStorage。外部 Agent 只知道
 * `/local/v1`、CLI 与 MCP，因此这里把设置页解析后的 9 环 Skill 持久化到
 * 应用数据目录，并让所有 Agent 入口读取同一份配置：
 * - 内置 Agent：前端系统提示词；
 * - 本机 CLI Agent：buildRunPrompt 注入逐环标题、顺序与禁止跳步；
 * - 外部网关 / CLI / MCP：manifest / creation-flow 接口与 brief.flow 校验。
 *
 * 这里只读写应用自己的 JSON 文件，不碰 LevelDB 或第三方配置。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const CREATION_FLOW_VERSION = 'stepframe-pipeline/v1'
export const CREATION_FLOW_STORAGE_FILE = path.join('generated', 'creation-flow.json')
const MAX_STAGE_CONTENT_CHARS = 12000

/** 与前端 src/features/pipeline/stages.ts 一一对应；顺序就是不可跳过的执行顺序。 */
export const CREATION_FLOW_STAGE_DEFINITIONS = [
  { id: 'intake', order: 1, name: '需求澄清', shortName: '问清', deliverable: '创作简报', defaultSkillId: '01-intake' },
  { id: 'director', order: 2, name: '导演构思', shortName: '定调', deliverable: '导演阐述', defaultSkillId: '02-director' },
  { id: 'script', order: 3, name: '剧本与分镜', shortName: '拆镜', deliverable: '分镜脚本', defaultSkillId: '03-script' },
  { id: 'lookbook', order: 4, name: '视觉设定', shortName: '锁设定', deliverable: '视觉设定 / 连戏锁', defaultSkillId: '04-lookbook' },
  { id: 'keyframes', order: 5, name: '关键帧预演', shortName: '先静', deliverable: '关键帧 / 首帧', defaultSkillId: '05-keyframes' },
  { id: 'video', order: 6, name: '视频生成', shortName: '出镜', deliverable: '单镜视频', defaultSkillId: '06-video' },
  { id: 'audio', order: 7, name: '声音与旁白', shortName: '配音', deliverable: '旁白 / 声音设计', defaultSkillId: '07-audio' },
  { id: 'edit', order: 8, name: '剪辑与字幕', shortName: '成片', deliverable: '时间轴 / 字幕', defaultSkillId: '08-edit' },
  { id: 'review', order: 9, name: '成片审查', shortName: '验收', deliverable: '审查报告 / 交付清单', defaultSkillId: '09-review' },
]

/** 推荐的外部 Agent 前置参考环节；仅作为 guidance，不是硬性要求。 */
export const CREATION_FLOW_PREPRODUCTION_IDS = CREATION_FLOW_STAGE_DEFINITIONS
  .filter((stage) => stage.order <= 5)
  .map((stage) => stage.id)

/** 第 6–9 环由步帧渲染流程执行；外部也可以直接提交 brief，不会被流程检查拒绝。 */
export const CREATION_FLOW_PLATFORM_IDS = CREATION_FLOW_STAGE_DEFINITIONS
  .filter((stage) => stage.order >= 6)
  .map((stage) => stage.id)

const STAGE_MAP = new Map(CREATION_FLOW_STAGE_DEFINITIONS.map((stage) => [stage.id, stage]))

function stripFrontmatter(text) {
  return String(text || '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim()
}

function readFrontmatterValue(text, key) {
  const match = String(text || '').match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))
  return match ? match[1].trim().replace(/^['"]|['"]$/g, '') : ''
}

function readDefaultSkill(rootDir, defaultSkillId) {
  const base = rootDir || process.cwd()
  const file = path.join(base, 'skills', 'pipeline', `${defaultSkillId}.md`)
  try {
    const raw = fs.readFileSync(file, 'utf8')
    return {
      name: readFrontmatterValue(raw, 'name') || defaultSkillId,
      summary: readFrontmatterValue(raw, 'description') || '',
      content: stripFrontmatter(raw).slice(0, MAX_STAGE_CONTENT_CHARS),
    }
  } catch {
    return { name: defaultSkillId, summary: '', content: '' }
  }
}

function clipContent(value) {
  const trimmed = String(value || '').trim()
  if (trimmed.length <= MAX_STAGE_CONTENT_CHARS) return trimmed
  return `${trimmed.slice(0, MAX_STAGE_CONTENT_CHARS)}\n\n（本段 Skill 已按长度截断）`
}

function fingerprintStages(stages) {
  const hash = crypto.createHash('sha256')
  for (const stage of stages) {
    hash.update(`${stage.stageId}\u0000${stage.name}\u0000${stage.skillName}\u0000${stage.content}\u0000`)
  }
  return hash.digest('hex').slice(0, 16)
}

function withMetadata(stages, meta = {}) {
  const fingerprint = fingerprintStages(stages)
  return {
    policy: CREATION_FLOW_VERSION,
    version: CREATION_FLOW_VERSION,
    fingerprint,
    updatedAt: Number(meta.updatedAt) || 0,
    source: meta.source || 'default',
    customizedCount: stages.filter((stage) => !stage.isDefault).length,
    stages,
    rules: [
      '设置页 9 环创作流程是推荐的创作指导，所有 Agent 入口（内置 Agent、本机 CLI Agent、外部网关、CLI、MCP）共享同一份配置，但不作为硬门禁；可按需跳过、合并或调整环节。',
      '用户逐环替换的 Skill 以当前配置为准；参考流程时，每一环只交付该环产物，前一轮输出作为下一轮输入。',
      '外部 Agent 可在 flow.stages 提交第 1–5 环的完成状态与产出用于记录；缺少、乱序、标记 skipped 或携带跳过参数都不会被网关拒绝。',
      '第 6–9 环（视频生成、声音与旁白、剪辑与字幕、成片审查）仍由步帧渲染流程执行并写入任务阶段与 verdict，外部可以自由控制提交方式。',
    ],
  }
}

/** 读取默认 9 环流程（平台官方 Skill）。 */
export function defaultCreationFlow(rootDir) {
  const stages = CREATION_FLOW_STAGE_DEFINITIONS.map((stage) => {
    const skill = readDefaultSkill(rootDir, stage.defaultSkillId)
    return {
      stageId: stage.id,
      order: stage.order,
      name: stage.name,
      shortName: stage.shortName,
      deliverable: stage.deliverable,
      value: `platform:${stage.defaultSkillId}`,
      skillName: skill.name,
      summary: skill.summary,
      content: skill.content,
      group: '平台官方',
      isDefault: true,
    }
  })
  return withMetadata(stages, { updatedAt: 0, source: 'default' })
}

/**
 * 把设置页/配置文件里的阶段规范化为完整的 9 环。
 * 缺项回落官方默认；若传入内容不完整且缺少可用默认时，返回 null。
 */
export function normalizeCreationFlowStages(input, rootDir) {
  const defaultFlow = defaultCreationFlow(rootDir)
  const defaultMap = new Map(defaultFlow.stages.map((stage) => [stage.stageId, stage]))
  const sourceList = Array.isArray(input)
    ? input
    : Array.isArray(input?.stages)
      ? input.stages
      : null
  if (!sourceList) return null
  const byId = new Map()
  for (const raw of sourceList) {
    if (!raw || typeof raw !== 'object') continue
    const stageId = String(raw.stageId || raw.id || '').trim()
    if (!STAGE_MAP.has(stageId)) continue
    byId.set(stageId, raw)
  }
  const stages = []
  for (const definition of CREATION_FLOW_STAGE_DEFINITIONS) {
    const fallback = defaultMap.get(definition.id)
    const raw = byId.get(definition.id)
    if (!raw) {
      stages.push({ ...fallback })
      continue
    }
    const skillName = String(raw.skillName || raw.name || fallback?.skillName || definition.name).trim()
    const rawContent = raw.content
    const content = clipContent(rawContent)
    stages.push({
      stageId: definition.id,
      order: definition.order,
      name: definition.name,
      shortName: definition.shortName,
      deliverable: definition.deliverable,
      value: String(raw.value || fallback?.value || '').trim(),
      skillName: skillName || fallback?.skillName || definition.name,
      summary: String(raw.summary || fallback?.summary || '').trim(),
      content: content || fallback?.content || '',
      group: String(raw.group || fallback?.group || '平台官方').trim(),
      isDefault: raw.isDefault === undefined ? Boolean(fallback?.isDefault) : Boolean(raw.isDefault),
    })
  }
  return stages
}

function flowFile(dataDir) {
  return path.join(dataDir, CREATION_FLOW_STORAGE_FILE)
}

/** 读取当前生效配置；文件不存在或损坏时回落到官方 9 环。 */
export function readCreationFlow({ rootDir, dataDir } = {}) {
  const fallback = defaultCreationFlow(rootDir)
  if (!dataDir) return fallback
  const file = flowFile(dataDir)
  if (!fs.existsSync(file)) return fallback
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    const stages = normalizeCreationFlowStages(raw?.stages ?? raw, rootDir)
    if (!stages) return fallback
    return withMetadata(stages, {
      updatedAt: Number(raw?.updatedAt) || 0,
      source: 'settings',
    })
  } catch {
    return fallback
  }
}

/** 保存设置页发布的 9 环流程；必须完整包含 9 个阶段，不能只提交一部分。 */
export function writeCreationFlow({ rootDir, dataDir, payload } = {}) {
  const list = Array.isArray(payload) ? payload : payload?.stages
  if (!Array.isArray(list)) {
    const error = new Error('创作流程必须包含 stages 数组（9 个环节）。')
    error.code = 'E_CREATION_FLOW_INVALID'
    throw error
  }
  const seen = new Set()
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const id = String(raw.stageId || raw.id || '').trim()
    if (STAGE_MAP.has(id)) seen.add(id)
  }
  const missing = CREATION_FLOW_STAGE_DEFINITIONS.filter((stage) => !seen.has(stage.id)).map((stage) => stage.name)
  if (missing.length) {
    const error = new Error(`创作流程缺少环节：${missing.join('、')}；必须发布完整 9 环配置。`)
    error.code = 'E_CREATION_FLOW_INVALID'
    throw error
  }
  const stages = normalizeCreationFlowStages(list, rootDir)
  for (const stage of stages) {
    if (!stage.content) {
      const error = new Error(`第 ${stage.order} 环「${stage.name}」缺少 Skill 正文。`)
      error.code = 'E_CREATION_FLOW_INVALID'
      throw error
    }
  }
  const flow = withMetadata(stages, { updatedAt: Date.now(), source: 'settings' })
  if (dataDir) {
    fs.mkdirSync(path.dirname(flowFile(dataDir)), { recursive: true })
    fs.writeFileSync(flowFile(dataDir), `${JSON.stringify(flow, null, 2)}\n`, 'utf8')
  }
  return flow
}

/** 精简后的流程元数据（不含长篇 Skill 正文）；用于 job 快照与响应摘要。 */
export function creationFlowMeta(flow) {
  return {
    policy: flow.policy,
    version: flow.version,
    fingerprint: flow.fingerprint,
    updatedAt: flow.updatedAt,
    source: flow.source,
    customizedCount: flow.customizedCount,
    stages: flow.stages.map((stage) => ({
      stageId: stage.stageId,
      order: stage.order,
      name: stage.name,
      shortName: stage.shortName,
      deliverable: stage.deliverable,
      skillName: stage.skillName,
      group: stage.group,
      isDefault: stage.isDefault,
    })),
  }
}

/**
 * 生成与本机/内置 Agent 统一的创作流程提示词。
 * 外部 Agent 从 manifest / creation-flow 接口读到的也是同一套阶段、Skill 与顺序。
 */
export function creationFlowPrompt(flow, { includeHeading = true } = {}) {
  const stages = flow?.stages || []
  if (!stages.length) return ''
  const list = [...stages]
    .sort((a, b) => a.order - b.order)
    .map(
      (stage) =>
        `### ${stage.order}. ${stage.name} · ${stage.skillName}${stage.isDefault ? '' : '（用户替换）'}\n${String(stage.content || '').trim()}`,
    )
    .join('\n\n')
  const rules = [
    `推荐按 ${stages.map((stage) => stage.order).join('→')} 的顺序参考推进，也可以按用户需求跳过、合并或调整环节（创作流程不是硬门禁）。`,
    '参考前置环节时：需求澄清与导演构思完成后更容易写出完整分镜，分镜确认后可以启动生成。',
    '参考每一环时只交付该环的产物（创作简报 / 导演阐述 / 分镜脚本 / 视觉设定 / 关键帧 / 单镜视频 / 声音方案 / 时间轴 / 审查报告），不要把后一环节的工作塞进前一环。',
    '用户说「直接做 / 按推荐 / 别问了」时，用推荐值补齐信息后直接继续，可直接进入生成或渲染。',
    '以上规范来自「设置 · 创作流程」当前配置，作为内置 Agent、本机 CLI Agent、外部网关、CLI 与 MCP 的推荐指导。',
  ].join('\n')
  const ruleList = rules.split('\n').map((line) => `- ${line}`).join('\n')
  if (!includeHeading) return `${ruleList}\n\n${list}`
  return `\n\n## 本次创作流程 Skill（设置页逐环选定，推荐按 1→${stages.length} 参考）
下面每一环对应用户在「设置 · 创作流程」里确认的 Skill。可按环节顺序参考推进；前一轮的输出可以作为下一轮的输入。用户替换过的环节以替换后的规范为准；与用户当轮明确要求冲突时以用户为准，也可以直接跳过不需要的环节。
${ruleList}

${list}`
}

export { STAGE_MAP as CREATION_FLOW_STAGE_MAP }

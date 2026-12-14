/**
 * 创作流程（一句话 → 成片）的 9 个环节。
 *
 * 每个环节都有一份平台内置 Skill，正文来自 skills/pipeline/*.md。
 * 设置页的「创作流程」时间轴读取这里渲染；用户可逐环换成 Skill 库或上传的 Skill，
 * 选择结果由 pipelineStore 持久化，并在创作对话的系统提示词里按阶段注入。
 */

const pipelineModules = import.meta.glob('../../../skills/pipeline/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

export interface PlatformPipelineSkill {
  id: string
  name: string
  description: string
  content: string
  order: number
  source?: string
  license?: string
}

export interface PipelineStageDefinition {
  id: string
  order: number
  name: string
  shortName: string
  deliverable: string
  /** 默认使用的平台 Skill id。 */
  defaultSkillId: string
}

function stripFrontmatter(text: string): string {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim()
}

function readFrontmatterValue(text: string, key: string): string {
  const match = text.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))
  return match ? match[1].trim().replace(/^['"]|['"]$/g, '') : ''
}

function buildPlatformSkills(): PlatformPipelineSkill[] {
  return Object.entries(pipelineModules)
    .map(([path, raw]): PlatformPipelineSkill | null => {
      const file = path.split('/').pop() || ''
      const id = file.replace(/\.md$/, '')
      // 只收 01-xxx 这类环节文件，README 与草稿不注册成可选 Skill。
      if (!/^\d{2}-/.test(id)) return null
      const order = Number(id.split('-')[0]) || 99
      const name = readFrontmatterValue(raw, 'name') || id
      const description = readFrontmatterValue(raw, 'description')
      return {
        id,
        name,
        description,
        content: stripFrontmatter(raw),
        order,
        source: readFrontmatterValue(raw, 'source') || undefined,
        license: readFrontmatterValue(raw, 'license') || undefined,
      }
    })
    .filter((skill): skill is PlatformPipelineSkill => Boolean(skill && skill.content))
    .sort((a, b) => a.order - b.order)
}

export const PLATFORM_PIPELINE_SKILLS: PlatformPipelineSkill[] = buildPlatformSkills()

const PLATFORM_SKILL_MAP = new Map(PLATFORM_PIPELINE_SKILLS.map((skill) => [skill.id, skill]))

export function getPlatformPipelineSkill(id: string): PlatformPipelineSkill | undefined {
  return PLATFORM_SKILL_MAP.get(id)
}

/** 与 skills/pipeline 目录一一对应；顺序就是用户看到的时间轴顺序。 */
export const PIPELINE_STAGES: PipelineStageDefinition[] = [
  {
    id: 'intake',
    order: 1,
    name: '需求澄清',
    shortName: '问清',
    deliverable: '创作简报',
    defaultSkillId: '01-intake',
  },
  {
    id: 'director',
    order: 2,
    name: '导演构思',
    shortName: '定调',
    deliverable: '导演阐述',
    defaultSkillId: '02-director',
  },
  {
    id: 'script',
    order: 3,
    name: '剧本与分镜',
    shortName: '拆镜',
    deliverable: '分镜脚本',
    defaultSkillId: '03-script',
  },
  {
    id: 'lookbook',
    order: 4,
    name: '视觉设定',
    shortName: '锁设定',
    deliverable: '视觉设定 / 连戏锁',
    defaultSkillId: '04-lookbook',
  },
  {
    id: 'keyframes',
    order: 5,
    name: '关键帧预演',
    shortName: '先静',
    deliverable: '关键帧 / 首帧',
    defaultSkillId: '05-keyframes',
  },
  {
    id: 'video',
    order: 6,
    name: '视频生成',
    shortName: '出镜',
    deliverable: '单镜视频',
    defaultSkillId: '06-video',
  },
  {
    id: 'audio',
    order: 7,
    name: '声音与旁白',
    shortName: '配音',
    deliverable: '旁白 / 声音设计',
    defaultSkillId: '07-audio',
  },
  {
    id: 'edit',
    order: 8,
    name: '剪辑与字幕',
    shortName: '成片',
    deliverable: '时间轴 / 字幕',
    defaultSkillId: '08-edit',
  },
  {
    id: 'review',
    order: 9,
    name: '成片审查',
    shortName: '验收',
    deliverable: '审查报告 / 交付清单',
    defaultSkillId: '09-review',
  },
]

const STAGE_MAP = new Map(PIPELINE_STAGES.map((stage) => [stage.id, stage]))

export function getPipelineStage(id: string): PipelineStageDefinition | undefined {
  return STAGE_MAP.get(id)
}

export function getDefaultPipelineSkill(stageId: string): PlatformPipelineSkill | undefined {
  const stage = getPipelineStage(stageId)
  return stage ? getPlatformPipelineSkill(stage.defaultSkillId) : undefined
}

/** 供设置页下拉框使用：平台内置 Skill，默认项排在最前。 */
export function platformSkillOptionsForStage(stageId: string): PlatformPipelineSkill[] {
  const stage = getPipelineStage(stageId)
  if (!stage) return PLATFORM_PIPELINE_SKILLS
  const defaultSkill = getPlatformPipelineSkill(stage.defaultSkillId)
  return [
    ...(defaultSkill ? [defaultSkill] : []),
    ...PLATFORM_PIPELINE_SKILLS.filter((skill) => skill.id !== stage.defaultSkillId),
  ]
}

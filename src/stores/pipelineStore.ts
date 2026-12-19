import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  PIPELINE_STAGES,
  getDefaultPipelineSkill,
  getPlatformPipelineSkill,
  getPipelineStage,
} from '@/features/pipeline/stages'
import { useSkillLibraryStore } from '@/stores/skillLibraryStore'
import { useSkillStore } from '@/stores/skillStore'

const PIPELINE_STORAGE_KEY = 'stepframe_pipeline_skills_v1'

/** 每环最多注入多少字，避免 9 份 Skill 把系统提示词撑爆。 */
const MAX_STAGE_SKILL_CHARS = 3200

export interface PipelineSkillChoice {
  /** 持久化用的值：platform:<id> / library:<id> / upload:<index>。 */
  value: string
  name: string
  summary: string
  group: '平台官方' | 'Skill 专区' | '已启用 Skill'
  /** 是否第三方来源 Skill（外部开源项目或工具）。 */
  thirdParty?: boolean
  content: string
  isDefault: boolean
}

export interface ResolvedStageSkill {
  stageId: string
  stageName: string
  stageOrder: number
  value: string
  name: string
  summary: string
  content: string
  group: string
  thirdParty?: boolean
  isDefault: boolean
}

function defaultSelection(stageId: string): string {
  const skill = getDefaultPipelineSkill(stageId)
  return skill ? `platform:${skill.id}` : ''
}

function truncateContent(content: string): string {
  const trimmed = content.trim()
  if (trimmed.length <= MAX_STAGE_SKILL_CHARS) return trimmed
  return `${trimmed.slice(0, MAX_STAGE_SKILL_CHARS)}\n\n（本段 Skill 已按长度截断）`
}

/** 过滤掉旧缓存里无效的环节或选择，回落到该环节的默认 Skill。 */
function normalizeAssignments(input: unknown): Record<string, string> {
  const result: Record<string, string> = {}
  if (!input || typeof input !== 'object') return result
  for (const stage of PIPELINE_STAGES) {
    const value = (input as Record<string, unknown>)[stage.id]
    if (typeof value === 'string' && value.includes(':')) {
      result[stage.id] = value
    }
  }
  return result
}

export const usePipelineStore = defineStore('pipeline', () => {
  const assignments = ref<Record<string, string>>({})

  const libraryStore = useSkillLibraryStore()
  const skillStore = useSkillStore()

  function loadFromStorage() {
    if (typeof localStorage === 'undefined') return
    try {
      const raw = localStorage.getItem(PIPELINE_STORAGE_KEY)
      assignments.value = raw ? normalizeAssignments(JSON.parse(raw)) : {}
    } catch {
      assignments.value = {}
    }
  }

  function saveToStorage() {
    try {
      localStorage.setItem(PIPELINE_STORAGE_KEY, JSON.stringify(assignments.value))
    } catch {
      // 只存选择值，正常不会超配额；失败时保持当前会话可用。
    }
  }

  /** 每次手动刷新自增，配合响应式值让下拉框立即重建。 */
  const refreshToken = ref(0)

  /**
   * 手动刷新 Skill 来源：
   * 用户在 Skill 专区上传或删掉 Skill 后，不必退出设置就能重新读到最新列表。
   */
  function refresh() {
    skillStore.loadFromStorage()
    libraryStore.reload()
    refreshToken.value += 1
    void syncToServer()
  }

  function selectionFor(stageId: string): string {
    const wanted = assignments.value[stageId]
    if (!wanted) return defaultSelection(stageId)
    // 用户删掉上传的 Skill 后，旧选择会失效；下拉框与提示词都回落到该环节默认。
    return choicesForStage(stageId).some((choice) => choice.value === wanted)
      ? wanted
      : defaultSelection(stageId)
  }

  function isStageDefault(stageId: string): boolean {
    return selectionFor(stageId) === defaultSelection(stageId)
  }

  /** 每个环节可选的全部 Skill，含平台官方、Skill 专区与已启用 Skill。 */
  function choicesForStage(stageId: string): PipelineSkillChoice[] {
    const stage = getPipelineStage(stageId)
    const defaultSkillId = stage?.defaultSkillId || ''
    const platformChoices: PipelineSkillChoice[] = PIPELINE_STAGES.flatMap((item) => {
      const skill = getPlatformPipelineSkill(item.defaultSkillId)
      if (!skill) return []
      return [{
        value: `platform:${skill.id}`,
        name: skill.name,
        summary: skill.description,
        group: '平台官方' as const,
        content: skill.content,
        isDefault: skill.id === defaultSkillId,
      }]
    }).sort((a, b) => Number(b.isDefault) - Number(a.isDefault))

    const libraryChoices: PipelineSkillChoice[] = libraryStore.allSkills.map((skill) => ({
      value: `library:${skill.id}`,
      name: skill.name,
      summary: skill.summary,
      group: 'Skill 专区' as const,
      thirdParty: Boolean(skill.thirdParty),
      content: skill.content,
      isDefault: false,
    }))

    const uploadChoices: PipelineSkillChoice[] = skillStore.activeSkills.map((skill, index) => ({
      value: `upload:${index}`,
      name: skill.name,
      summary: '已加入生成、正在生效的 Skill',
      group: '已启用 Skill' as const,
      thirdParty: Boolean(skill.thirdParty),
      content: skill.content,
      isDefault: false,
    }))

    const all = [...platformChoices, ...libraryChoices, ...uploadChoices]
    const seen = new Set<string>()
    return all.filter((choice) => {
      if (!choice.name || !choice.content.trim() || seen.has(choice.value)) return false
      seen.add(choice.value)
      return true
    })
  }

  /** 把持久化的选择值解析成可注入提示词的正文；失效时回落到默认。 */
  function resolveSelection(stageId: string, value?: string): ResolvedStageSkill | null {
    const stage = getPipelineStage(stageId)
    if (!stage) return null
    const wanted = value || selectionFor(stageId)
    const choices = choicesForStage(stageId)
    const matched = choices.find((choice) => choice.value === wanted)
      || choices.find((choice) => `platform:${stage.defaultSkillId}` === choice.value)
    if (!matched) return null
    return {
      stageId: stage.id,
      stageName: stage.name,
      stageOrder: stage.order,
      value: matched.value,
      name: matched.name,
      summary: matched.summary,
      content: truncateContent(matched.content),
      group: matched.group,
      thirdParty: matched.thirdParty,
      isDefault: matched.isDefault,
    }
  }

  function stageSkill(stageId: string): ResolvedStageSkill | null {
    return resolveSelection(stageId)
  }

  /** 创作对话系统提示词里按环节顺序注入的 Skill。 */
  const promptStages = computed<ResolvedStageSkill[]>(() =>
    PIPELINE_STAGES
      .map((stage) => resolveSelection(stage.id))
      .filter((item): item is ResolvedStageSkill => Boolean(item && item.content)),
  )

  /** 设置页当前解析后的 9 环流程，发布给本地服务供外部 Agent / CLI / MCP 读取。 */
  function creationFlowPayload() {
    return {
      version: 'stepframe-pipeline/v1',
      assignments: { ...assignments.value },
      stages: promptStages.value.map((stage) => ({
        stageId: stage.stageId,
        stageName: stage.stageName,
        name: stage.stageName,
        order: stage.stageOrder,
        skillName: stage.name,
        summary: stage.summary,
        content: stage.content,
        value: stage.value,
        group: stage.group,
        isDefault: stage.isDefault,
      })),
    }
  }

  /**
   * 把设置页创作流程同步到本地服务。
   * 浏览器里变更后立即发布；SSR/单测可通过 force 显式调用。
   */
  async function syncToServer(options: { force?: boolean } = {}): Promise<boolean> {
    if (typeof fetch !== 'function') return false
    if (!options.force && typeof window === 'undefined') return false
    try {
      const response = await fetch('/local/creation-flow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creationFlowPayload()),
      })
      return response.ok
    } catch {
      // 静态托管或本地服务暂时不可用时保持当前会话可用，稍后启动/变更会再同步。
      return false
    }
  }

  function setStageSkill(stageId: string, value: string) {
    if (!getPipelineStage(stageId)) return
    if (!value || value === defaultSelection(stageId)) {
      const next = { ...assignments.value }
      delete next[stageId]
      assignments.value = next
    } else {
      assignments.value = { ...assignments.value, [stageId]: value }
    }
    saveToStorage()
    void syncToServer()
  }

  function resetStage(stageId: string) {
    if (!(stageId in assignments.value)) return
    const next = { ...assignments.value }
    delete next[stageId]
    assignments.value = next
    saveToStorage()
    void syncToServer()
  }

  function resetAll() {
    assignments.value = {}
    saveToStorage()
    void syncToServer()
  }

  /** 当前有多少环被换成了非默认 Skill。 */
  const customizedCount = computed(() =>
    PIPELINE_STAGES.filter((stage) => !isStageDefault(stage.id)).length,
  )

  return {
    assignments,
    promptStages,
    customizedCount,
    refreshToken,
    loadFromStorage,
    saveToStorage,
    refresh,
    selectionFor,
    isStageDefault,
    choicesForStage,
    resolveSelection,
    stageSkill,
    creationFlowPayload,
    syncToServer,
    setStageSkill,
    resetStage,
    resetAll,
  }
})

import videoScriptSkill from '../../../skills/video-script/SKILL.md?raw'
import type { ConversationMode, CreativeEngineMode } from '@/stores/chatModeStore'
import { buildAgentSystemPrompt, type AgentPipelineSkill } from './prompt'

/**
 * 对话的兜底指导 Skill。
 * 正常情况下由设置页「创作流程」的 9 环 Skill 接管；
 * 只有没有加载到逐环选择时，才退回这份「短视频脚本导演」。
 */
export const CREATE_FLOW_SKILL_ID = 'short-video-script'
export const CREATE_FLOW_SKILL_NAME = '短视频脚本导演 · grill-me + video-director'
export const CREATE_FLOW_SKILL_CONTENT = videoScriptSkill

/** 把默认 Skill 拼进系统提示词；普通对话与创作对话共享完整能力。 */
export function createFlowSystemPrompt(base: {
  mode?: ConversationMode
  automation: 'default' | 'auto'
  creativeEngine?: CreativeEngineMode
  projectSummary?: string
  productionSummary?: string
  storyboardSummary?: string
  extraSkills?: Array<{ name: string; content: string }>
  /** 设置页「创作流程」逐环选定的 Skill；传入时不再重复挂默认脚本 Skill。 */
  pipelineSkills?: AgentPipelineSkill[]
}): string {
  const pipelineSkills = (base.pipelineSkills || []).filter((item) => item?.content?.trim())
  const skills = [
    ...(pipelineSkills.length ||
      base.creativeEngine === 'animation' ||
      base.creativeEngine === 'general'
      ? []
      : [{ name: CREATE_FLOW_SKILL_NAME, content: CREATE_FLOW_SKILL_CONTENT }]),
    ...(base.extraSkills || []),
  ]
  return buildAgentSystemPrompt({
    mode: base.mode || 'create',
    automation: base.automation,
    creativeEngine: base.creativeEngine || 'aigc',
    projectSummary: base.projectSummary,
    productionSummary: base.productionSummary,
    storyboardSummary: base.storyboardSummary,
    skills,
    pipelineSkills,
  })
}

export interface AgentVideoModelCapability {
  model: string
  label: string
  provider: 'minimax-h3' | 'happywan'
  requestMode: 'minimax-h3' | 'happywan'
  aspectRatios: readonly string[]
  defaultAspect: string
  resolutions: readonly string[]
  defaultResolution: string
  minDuration: number
  maxDuration: number
  defaultDuration: number
  /** 支持智能时长 duration=-1：模型按提示词决定时长（HappyWan 系列，上限 45 秒）。 */
  supportsSmartVideoDuration: boolean
  supportsEdit: boolean
  supportsExtend: boolean
}

export const DEFAULT_AGENT_VIDEO_MODEL: string
export const AGENT_VIDEO_MODEL_DEFINITIONS: Record<string, AgentVideoModelCapability>
export const AGENT_VIDEO_MODEL_IDS: string[]
export function canonicalAgentVideoModelId(value: unknown): string
export function normalizeAgentVideoModelId(value: unknown, fallback?: string): string
export function agentVideoModelCapability(value: unknown): AgentVideoModelCapability

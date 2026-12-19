import {
  AGENT_VIDEO_MODEL_DEFINITIONS as AGENT_VIDEO_MODEL_CAPABILITIES,
  AGENT_VIDEO_MODEL_IDS,
  DEFAULT_AGENT_VIDEO_MODEL as AGENT_VIDEO_MODEL,
  normalizeAgentVideoModelId,
  type AgentVideoModelCapability,
} from '../../../server/shared/videoModels.mjs'

export {
  AGENT_VIDEO_MODEL_CAPABILITIES,
  AGENT_VIDEO_MODEL_IDS,
  AGENT_VIDEO_MODEL,
  normalizeAgentVideoModelId,
  type AgentVideoModelCapability,
}

const minimax = AGENT_VIDEO_MODEL_CAPABILITIES['MiniMax-H3']
const happyWan = AGENT_VIDEO_MODEL_CAPABILITIES.HappyWan
export const AGENT_HAPPYWAN_MODEL = happyWan.model
export const AGENT_HAPPYWAN_PRIME_MODEL = AGENT_VIDEO_MODEL_CAPABILITIES['HappyWan-Prime'].model
export const AGENT_MINIMAX_H3_MODEL = minimax.model
export const AGENT_MINIMAX_H3_MODEL_LABEL = minimax.label
export const AGENT_VIDEO_MODEL_LABEL = AGENT_VIDEO_MODEL_CAPABILITIES[AGENT_VIDEO_MODEL].label
export const AGENT_VIDEO_ASPECT_RATIOS = minimax.aspectRatios
export const AGENT_HAPPYWAN_ASPECT_RATIOS = happyWan.aspectRatios
export const AGENT_VIDEO_DEFAULT_ASPECT = minimax.defaultAspect
export const AGENT_HAPPYWAN_DEFAULT_ASPECT = happyWan.defaultAspect
export const AGENT_VIDEO_DEFAULT_RESOLUTION = minimax.defaultResolution
export const AGENT_VIDEO_DEFAULT_DURATION = minimax.defaultDuration
export const AGENT_VIDEO_MIN_DURATION = minimax.minDuration
export const AGENT_VIDEO_MAX_DURATION = minimax.maxDuration
export const AGENT_VIDEO_MODEL_OPTIONS = AGENT_VIDEO_MODEL_IDS

let preferredAgentVideoModelId = AGENT_VIDEO_MODEL

/** 当前设置页选择的对话默认视频模型 ID。 */
export function getPreferredAgentVideoModelId(): string {
  return preferredAgentVideoModelId
}

/** 设置页加载/切换默认视频模型时同步到所有内置 Agent 入口。 */
export function setPreferredAgentVideoModel(value: unknown): string {
  preferredAgentVideoModelId = normalizeAgentVideoModelId(value, AGENT_VIDEO_MODEL)
  return preferredAgentVideoModelId
}

/** 兼容大小写、空格、下划线与常见别名；未知模型回落到当前设置的默认视频模型。 */
export function resolveAgentVideoModel(value: unknown): AgentVideoModelCapability {
  const model = normalizeAgentVideoModelId(value, preferredAgentVideoModelId)
  return AGENT_VIDEO_MODEL_CAPABILITIES[model]
}

/** 给工具说明与系统提示词引用的一句话能力描述。 */
export function describeAgentVideoModelCapability(
  capability: AgentVideoModelCapability = resolveAgentVideoModel(undefined),
): string {
  const smartDuration = capability.supportsSmartVideoDuration
    ? '；支持智能时长 duration=-1（模型按提示词自动决定时长，最长 45 秒，按 45 秒预授权、完成后按实际时长多退少补）'
    : ''
  return `${capability.model} 支持 ${capability.resolutions.join(' / ')}、${capability.minDuration}-${capability.maxDuration} 秒，画幅 ${capability.aspectRatios.join(' / ')}，默认 ${capability.defaultResolution} / ${capability.defaultDuration} 秒${smartDuration}`
}

export function normalizeAgentVideoResolution(
  value: unknown,
  capability: AgentVideoModelCapability = resolveAgentVideoModel(undefined),
): string {
  const raw = String(value ?? '').trim().toUpperCase()
  if (!raw) return capability.defaultResolution
  // 生成模型最高档：MiniMax-H3 为 2K，HappyWan 为 1080P；4K 只用于成片导出。
  if (raw === '4K' || raw === '2K') {
    if (capability.provider === 'happywan') return '1080P'
    return '2K'
  }
  if (capability.resolutions.includes(raw)) return raw
  // 兼容 480 / 720 / 1080 这类省略 P 的写法。
  const withP = `${raw}P`
  if (capability.resolutions.includes(withP)) return withP
  return capability.defaultResolution
}

export function normalizeAgentVideoDuration(
  value: unknown,
  capability: AgentVideoModelCapability = resolveAgentVideoModel(undefined),
): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return capability.defaultDuration
  // 智能时长由上游按提示词决定，只有声明支持该能力的模型保留 -1；
  // 其他模型继续夹到自身时长范围内（例如 MiniMax-H3 的 -1 会落到最短 4 秒）。
  if (capability.supportsSmartVideoDuration && Math.round(number) === -1) return -1
  return Math.min(capability.maxDuration, Math.max(capability.minDuration, Math.round(number)))
}

export function normalizeAgentVideoAspectRatio(
  value: unknown,
  capability: AgentVideoModelCapability = resolveAgentVideoModel(undefined),
): string {
  const raw = String(value ?? '').trim().replace(/\s+/g, '').replace('：', ':').replace(/×/g, ':')
  if (!raw) return capability.defaultAspect
  if (capability.aspectRatios.includes(raw)) return raw
  if (raw === '横屏') return '16:9'
  if (raw === '竖屏') return '9:16'
  if (raw === '方图' || raw === '正方形') return '1:1'
  return capability.defaultAspect
}

/**
 * 把项目分辨率映射到指定模型可用的生成档位。
 * 项目 2K/4K 在 HappyWan 上降到 1080P，在 MiniMax-H3 上降到 2K。
 */
export function projectResolutionForAgentVideoModel(
  value: unknown,
  capability: AgentVideoModelCapability = resolveAgentVideoModel(undefined),
): string {
  const raw = String(value ?? '').trim().toUpperCase()
  if (capability.provider === 'happywan') {
    if (raw === '480P' || raw === '720P') return raw
    return '1080P'
  }
  if (raw === '4K' || raw === '2K') return '2K'
  if (raw === '1080P') return '1080P'
  return capability.defaultResolution
}

/**
 * 把片段原始时长夹到指定模型允许的范围；这里表示时间轴上的实际秒数，
 * 不使用 -1 智能时长（视频编辑仍由上游固定 duration=-1 跟随原视频）。
 */
export function agentVideoDurationForClip(
  value: unknown,
  capability: AgentVideoModelCapability = resolveAgentVideoModel(undefined),
): number {
  const number = Number(value)
  const duration = Number.isFinite(number) && number > 0 ? number : capability.defaultDuration
  return Math.min(capability.maxDuration, Math.max(capability.minDuration, Math.round(duration)))
}

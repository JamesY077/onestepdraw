/**
 * 对话 Agent 可选视频模型的能力表。
 * 宿主所有生成入口都通过这里解析模型、分辨率、时长与画幅，
 * 避免在工具参数、生成执行、片段改稿和分镜制作里各自写死 MiniMax-H3。
 */

export const AGENT_VIDEO_MODEL = 'MiniMax-H3'
export const AGENT_VIDEO_MODEL_LABEL = 'MiniMax H3'
export const AGENT_HAPPYWAN_MODEL = 'HappyWan'
export const AGENT_HAPPYWAN_PRIME_MODEL = 'HappyWan-Prime'

export const AGENT_VIDEO_ASPECT_RATIOS = ['16:9', '9:16', '1:1'] as const
export const AGENT_HAPPYWAN_ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'] as const
export const AGENT_VIDEO_DEFAULT_ASPECT = '16:9'
export const AGENT_VIDEO_DEFAULT_RESOLUTION = '768P'
export const AGENT_VIDEO_DEFAULT_DURATION = 5
export const AGENT_VIDEO_MIN_DURATION = 4
export const AGENT_VIDEO_MAX_DURATION = 15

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
}

export const AGENT_VIDEO_MODEL_CAPABILITIES: Record<string, AgentVideoModelCapability> = {
  [AGENT_VIDEO_MODEL]: {
    model: AGENT_VIDEO_MODEL,
    label: AGENT_VIDEO_MODEL_LABEL,
    provider: 'minimax-h3',
    requestMode: 'minimax-h3',
    aspectRatios: AGENT_VIDEO_ASPECT_RATIOS,
    defaultAspect: AGENT_VIDEO_DEFAULT_ASPECT,
    resolutions: ['768P', '1080P', '2K'],
    defaultResolution: AGENT_VIDEO_DEFAULT_RESOLUTION,
    minDuration: AGENT_VIDEO_MIN_DURATION,
    maxDuration: AGENT_VIDEO_MAX_DURATION,
    defaultDuration: AGENT_VIDEO_DEFAULT_DURATION,
  },
  [AGENT_HAPPYWAN_MODEL]: {
    model: AGENT_HAPPYWAN_MODEL,
    label: 'HappyWan',
    provider: 'happywan',
    requestMode: 'happywan',
    aspectRatios: AGENT_HAPPYWAN_ASPECT_RATIOS,
    defaultAspect: AGENT_VIDEO_DEFAULT_ASPECT,
    resolutions: ['1080P', '720P', '480P'],
    defaultResolution: '1080P',
    minDuration: 2,
    maxDuration: 45,
    defaultDuration: AGENT_VIDEO_DEFAULT_DURATION,
  },
  [AGENT_HAPPYWAN_PRIME_MODEL]: {
    model: AGENT_HAPPYWAN_PRIME_MODEL,
    label: 'HappyWan Prime',
    provider: 'happywan',
    requestMode: 'happywan',
    aspectRatios: AGENT_HAPPYWAN_ASPECT_RATIOS,
    defaultAspect: AGENT_VIDEO_DEFAULT_ASPECT,
    resolutions: ['1080P', '720P', '480P'],
    defaultResolution: '1080P',
    minDuration: 2,
    maxDuration: 45,
    defaultDuration: AGENT_VIDEO_DEFAULT_DURATION,
  },
}

export const AGENT_VIDEO_MODEL_IDS = Object.keys(AGENT_VIDEO_MODEL_CAPABILITIES)

/** 兼容大小写、空格、下划线与常见别名；未知模型回落到默认 MiniMax-H3。 */
export function resolveAgentVideoModel(value: unknown): AgentVideoModelCapability {
  const raw = String(value ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-')
  if (!raw) return AGENT_VIDEO_MODEL_CAPABILITIES[AGENT_VIDEO_MODEL]
  if (raw === 'happywan') return AGENT_VIDEO_MODEL_CAPABILITIES[AGENT_HAPPYWAN_MODEL]
  if (raw === 'happywan-prime' || raw === 'happywanprime' || raw === 'happywan-pro') {
    return AGENT_VIDEO_MODEL_CAPABILITIES[AGENT_HAPPYWAN_PRIME_MODEL]
  }
  if (raw === 'minimax-h3' || raw === 'minimaxh3' || raw === 'h3' || raw === 'minimax') {
    return AGENT_VIDEO_MODEL_CAPABILITIES[AGENT_VIDEO_MODEL]
  }
  return AGENT_VIDEO_MODEL_CAPABILITIES[AGENT_VIDEO_MODEL]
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
    return raw === '4K' ? '2K' : '2K'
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
  return AGENT_VIDEO_DEFAULT_RESOLUTION
}

/** 把片段原始时长夹到指定模型允许的范围；视频生成不使用 -1 跟随原片。 */
export function agentVideoDurationForClip(
  value: unknown,
  capability: AgentVideoModelCapability = resolveAgentVideoModel(undefined),
): number {
  const number = Number(value)
  const duration = Number.isFinite(number) && number > 0 ? number : capability.defaultDuration
  return Math.min(capability.maxDuration, Math.max(capability.minDuration, Math.round(duration)))
}

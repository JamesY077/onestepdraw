/**
 * 对话 Agent 可选视频模型的能力表。
 * 宿主所有生成入口都通过这里解析模型、分辨率、时长与画幅，
 * 默认模型由「设置 · 对话视频模型」决定（初始为 HappyWan），
 * 避免在工具参数、生成执行、片段改稿和分镜制作里各自写死。
 */

export const AGENT_HAPPYWAN_MODEL = 'HappyWan'
export const AGENT_HAPPYWAN_PRIME_MODEL = 'HappyWan-Prime'
export const AGENT_MINIMAX_H3_MODEL = 'MiniMax-H3'
export const AGENT_MINIMAX_H3_MODEL_LABEL = 'MiniMax H3'

/** 对话模式默认视频模型（HappyWan）；用户可在设置页改成 MiniMax-H3 或 HappyWan-Prime。 */
export const AGENT_VIDEO_MODEL = AGENT_HAPPYWAN_MODEL
export const AGENT_VIDEO_MODEL_LABEL = 'HappyWan'

export const AGENT_VIDEO_ASPECT_RATIOS = ['16:9', '9:16', '1:1'] as const
export const AGENT_HAPPYWAN_ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'] as const
export const AGENT_VIDEO_DEFAULT_ASPECT = '16:9'
export const AGENT_HAPPYWAN_DEFAULT_ASPECT = 'adaptive'
/** MiniMax-H3 的默认档位；HappyWan 系列默认 1080P，见能力表。 */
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
  /** 支持智能时长 duration=-1：模型按提示词决定时长（HappyWan 系列，上限 45 秒）。 */
  supportsSmartVideoDuration?: boolean
}

export const AGENT_VIDEO_MODEL_CAPABILITIES: Record<string, AgentVideoModelCapability> = {
  [AGENT_HAPPYWAN_MODEL]: {
    model: AGENT_HAPPYWAN_MODEL,
    label: 'HappyWan',
    provider: 'happywan',
    requestMode: 'happywan',
    aspectRatios: AGENT_HAPPYWAN_ASPECT_RATIOS,
    defaultAspect: AGENT_HAPPYWAN_DEFAULT_ASPECT,
    resolutions: ['1080P', '720P', '480P'],
    defaultResolution: '1080P',
    minDuration: 2,
    maxDuration: 45,
    defaultDuration: AGENT_VIDEO_DEFAULT_DURATION,
    supportsSmartVideoDuration: true,
  },
  [AGENT_HAPPYWAN_PRIME_MODEL]: {
    model: AGENT_HAPPYWAN_PRIME_MODEL,
    label: 'HappyWan Prime',
    provider: 'happywan',
    requestMode: 'happywan',
    aspectRatios: AGENT_HAPPYWAN_ASPECT_RATIOS,
    defaultAspect: AGENT_HAPPYWAN_DEFAULT_ASPECT,
    resolutions: ['1080P', '720P', '480P'],
    defaultResolution: '1080P',
    minDuration: 2,
    maxDuration: 45,
    defaultDuration: AGENT_VIDEO_DEFAULT_DURATION,
    supportsSmartVideoDuration: true,
  },
  [AGENT_MINIMAX_H3_MODEL]: {
    model: AGENT_MINIMAX_H3_MODEL,
    label: AGENT_MINIMAX_H3_MODEL_LABEL,
    provider: 'minimax-h3',
    requestMode: 'minimax-h3',
    aspectRatios: AGENT_VIDEO_ASPECT_RATIOS,
    defaultAspect: AGENT_VIDEO_DEFAULT_ASPECT,
    resolutions: ['768P', '1080P', '2K'],
    defaultResolution: AGENT_VIDEO_DEFAULT_RESOLUTION,
    minDuration: AGENT_VIDEO_MIN_DURATION,
    maxDuration: AGENT_VIDEO_MAX_DURATION,
    defaultDuration: AGENT_VIDEO_DEFAULT_DURATION,
    supportsSmartVideoDuration: false,
  },
}

export const AGENT_VIDEO_MODEL_IDS = Object.keys(AGENT_VIDEO_MODEL_CAPABILITIES)
/** 设置页里可选的全部对话默认视频模型（与能力表顺序一致）。 */
export const AGENT_VIDEO_MODEL_OPTIONS = AGENT_VIDEO_MODEL_IDS

let preferredAgentVideoModelId = AGENT_VIDEO_MODEL

/** 兼容大小写、空格、下划线与常见别名，返回规范模型 ID；无法识别时返回 fallback。 */
export function normalizeAgentVideoModelId(
  value: unknown,
  fallback: string = AGENT_VIDEO_MODEL,
): string {
  const raw = String(value ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-')
  const safeFallback = AGENT_VIDEO_MODEL_CAPABILITIES[fallback] ? fallback : AGENT_VIDEO_MODEL
  if (!raw) return safeFallback
  if (raw === 'happywan') return AGENT_HAPPYWAN_MODEL
  if (raw === 'happywan-prime' || raw === 'happywanprime' || raw === 'happywan-pro') {
    return AGENT_HAPPYWAN_PRIME_MODEL
  }
  if (raw === 'minimax-h3' || raw === 'minimaxh3' || raw === 'h3' || raw === 'minimax') {
    return AGENT_MINIMAX_H3_MODEL
  }
  return safeFallback
}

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
  const raw = String(value ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-')
  if (!raw) {
    return AGENT_VIDEO_MODEL_CAPABILITIES[preferredAgentVideoModelId] ||
      AGENT_VIDEO_MODEL_CAPABILITIES[AGENT_VIDEO_MODEL]
  }
  if (raw === 'happywan') return AGENT_VIDEO_MODEL_CAPABILITIES[AGENT_HAPPYWAN_MODEL]
  if (raw === 'happywan-prime' || raw === 'happywanprime' || raw === 'happywan-pro') {
    return AGENT_VIDEO_MODEL_CAPABILITIES[AGENT_HAPPYWAN_PRIME_MODEL]
  }
  if (raw === 'minimax-h3' || raw === 'minimaxh3' || raw === 'h3' || raw === 'minimax') {
    return AGENT_VIDEO_MODEL_CAPABILITIES[AGENT_MINIMAX_H3_MODEL]
  }
  return AGENT_VIDEO_MODEL_CAPABILITIES[preferredAgentVideoModelId] ||
    AGENT_VIDEO_MODEL_CAPABILITIES[AGENT_VIDEO_MODEL]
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

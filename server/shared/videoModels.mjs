// 浏览器、服务端和生成脚本共享的模型定义，不依赖运行环境或用户存储。
import { HAPPYWAN_RESOLUTIONS } from './happyWan.mjs'

export const DEFAULT_AGENT_VIDEO_MODEL = 'HappyWan'

const happyWan = {
  provider: 'happywan',
  requestMode: 'happywan',
  aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'],
  defaultAspect: 'adaptive',
  resolutions: HAPPYWAN_RESOLUTIONS,
  defaultResolution: '1080P',
  minDuration: 2,
  maxDuration: 45,
  defaultDuration: 5,
  supportsSmartVideoDuration: true,
  supportsEdit: true,
  supportsExtend: true,
}

export const AGENT_VIDEO_MODEL_DEFINITIONS = {
  HappyWan: { model: 'HappyWan', label: 'HappyWan', ...happyWan },
  'HappyWan-Prime': { model: 'HappyWan-Prime', label: 'HappyWan Prime', ...happyWan },
  'MiniMax-H3': {
    model: 'MiniMax-H3',
    label: 'MiniMax H3',
    provider: 'minimax-h3',
    requestMode: 'minimax-h3',
    aspectRatios: ['16:9', '9:16', '1:1'],
    defaultAspect: '16:9',
    resolutions: ['768P', '1080P', '2K'],
    defaultResolution: '768P',
    minDuration: 4,
    maxDuration: 15,
    defaultDuration: 5,
    supportsSmartVideoDuration: false,
    supportsEdit: false,
    supportsExtend: false,
  },
}

export const AGENT_VIDEO_MODEL_IDS = Object.keys(AGENT_VIDEO_MODEL_DEFINITIONS)

/** 返回规范模型 ID；无法识别时返回空字符串（用于校验请求体，不静默回落）。 */
export function canonicalAgentVideoModelId(value) {
  const raw = String(value ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-')
  if (!raw) return ''
  if (raw === 'happywan') return 'HappyWan'
  if (raw === 'happywan-prime' || raw === 'happywanprime' || raw === 'happywan-pro') return 'HappyWan-Prime'
  if (raw === 'minimax-h3' || raw === 'minimaxh3' || raw === 'h3' || raw === 'minimax') return 'MiniMax-H3'
  return ''
}

/** 合法模型 ID 归一化；缺失或非法时回落到 fallback（默认 HappyWan）。 */
export function normalizeAgentVideoModelId(value, fallback = DEFAULT_AGENT_VIDEO_MODEL) {
  const canonical = canonicalAgentVideoModelId(value)
  if (canonical) return canonical
  const safeFallback = Object.hasOwn(AGENT_VIDEO_MODEL_DEFINITIONS, fallback)
    ? fallback
    : DEFAULT_AGENT_VIDEO_MODEL
  return safeFallback
}

export function agentVideoModelCapability(value) {
  const id = normalizeAgentVideoModelId(value)
  return AGENT_VIDEO_MODEL_DEFINITIONS[id]
}

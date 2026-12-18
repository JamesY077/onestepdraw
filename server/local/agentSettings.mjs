/**
 * 对话 AIGC 默认视频模型的服务端权威配置。
 *
 * 设置页「视频模型」原本只存在于渲染进程 localStorage；本机 CLI Agent、
 * 外部网关 / CLI / MCP 也需要遵循同一选择。这里把设置持久化到应用数据目录，
 * 并供所有服务端入口读取，不碰 LevelDB 或第三方配置。
 *
 * 默认 HappyWan；用户可在设置页切换为 HappyWan-Prime 或 MiniMax-H3。
 * 每次生成仍允许显式指定其他模型，缺省时才使用这里的默认值。
 */

import fs from 'node:fs'
import path from 'node:path'

export const AGENT_SETTINGS_VERSION = 'stepframe-agent-settings/v1'
export const AGENT_SETTINGS_STORAGE_FILE = path.join('generated', 'agent-settings.json')
export const DEFAULT_AGENT_VIDEO_MODEL = 'HappyWan'

export const AGENT_VIDEO_MODEL_DEFINITIONS = {
  HappyWan: {
    model: 'HappyWan',
    label: 'HappyWan',
    provider: 'happywan',
    requestMode: 'happywan',
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'],
    defaultAspect: 'adaptive',
    resolutions: ['1080P', '720P', '480P'],
    defaultResolution: '1080P',
    minDuration: 2,
    maxDuration: 45,
    defaultDuration: 5,
    supportsSmartVideoDuration: true,
    supportsEdit: true,
    supportsExtend: true,
  },
  'HappyWan-Prime': {
    model: 'HappyWan-Prime',
    label: 'HappyWan Prime',
    provider: 'happywan',
    requestMode: 'happywan',
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'],
    defaultAspect: 'adaptive',
    resolutions: ['1080P', '720P', '480P'],
    defaultResolution: '1080P',
    minDuration: 2,
    maxDuration: 45,
    defaultDuration: 5,
    supportsSmartVideoDuration: true,
    supportsEdit: true,
    supportsExtend: true,
  },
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
  const safeFallback = AGENT_VIDEO_MODEL_DEFINITIONS[fallback]
    ? fallback
    : DEFAULT_AGENT_VIDEO_MODEL
  return safeFallback
}

export function agentVideoModelCapability(value) {
  const id = normalizeAgentVideoModelId(value)
  return AGENT_VIDEO_MODEL_DEFINITIONS[id] || AGENT_VIDEO_MODEL_DEFINITIONS[DEFAULT_AGENT_VIDEO_MODEL]
}

function settingsFile(dataDir) {
  return path.join(dataDir, AGENT_SETTINGS_STORAGE_FILE)
}

/** 读取当前生效的对话默认视频模型；文件不存在或损坏时回落 HappyWan。 */
export function readAgentSettings({ dataDir } = {}) {
  const fallback = {
    policy: AGENT_SETTINGS_VERSION,
    version: AGENT_SETTINGS_VERSION,
    agentVideoModel: DEFAULT_AGENT_VIDEO_MODEL,
    updatedAt: 0,
    source: 'default',
  }
  if (!dataDir) return fallback
  const file = settingsFile(dataDir)
  if (!fs.existsSync(file)) return fallback
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    const canonical = canonicalAgentVideoModelId(raw?.agentVideoModel ?? raw?.videoModel ?? raw?.model)
    if (!canonical) return fallback
    return {
      ...fallback,
      agentVideoModel: canonical,
      updatedAt: Number(raw?.updatedAt) || 0,
      source: 'settings',
    }
  } catch {
    return fallback
  }
}

/** 保存设置页选择的对话默认视频模型；未知模型直接拒绝，避免悄悄写成错误配置。 */
export function writeAgentSettings({ dataDir, payload } = {}) {
  const raw = payload?.agentVideoModel ?? payload?.videoModel ?? payload?.model
  const canonical = canonicalAgentVideoModelId(raw)
  if (!canonical) {
    const error = new Error(
      `未知的视频模型：${String(raw ?? '')}；可选 ${AGENT_VIDEO_MODEL_IDS.join(' / ')}。`,
    )
    error.code = 'E_AGENT_SETTINGS_INVALID'
    throw error
  }
  const settings = {
    policy: AGENT_SETTINGS_VERSION,
    version: AGENT_SETTINGS_VERSION,
    agentVideoModel: canonical,
    updatedAt: Date.now(),
    source: 'settings',
  }
  if (dataDir) {
    const file = settingsFile(dataDir)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
  }
  return settings
}

/** 对外暴露的完整配置：当前选择 + 全部可选模型能力，供 manifest / 设置同步接口使用。 */
export function agentSettingsMeta({ dataDir } = {}) {
  const settings = readAgentSettings({ dataDir })
  const capability = agentVideoModelCapability(settings.agentVideoModel)
  return {
    ...settings,
    options: AGENT_VIDEO_MODEL_IDS.map((id) => ({ ...AGENT_VIDEO_MODEL_DEFINITIONS[id] })),
    capability: { ...capability },
    rules: [
      '所有对话入口（内置 Agent、本机 CLI Agent、外部网关、CLI、MCP）缺省使用这里选择的视频模型；用户明确指定其他模型时以用户为准。',
      `可选模型：${AGENT_VIDEO_MODEL_IDS.join(' / ')}；默认 ${DEFAULT_AGENT_VIDEO_MODEL}。`,
      'HappyWan / HappyWan-Prime：2–45 秒或 -1 智能时长（模型按提示词自动决定，最长 45 秒，按 45 秒预授权扣费、完成后按实际输出时长多退少补）、1080P/720P/480P、16:9/9:16/1:1/4:3/3:4/21:9/adaptive，支持视频编辑（固定 -1）与延长（也支持 -1）。',
      'MiniMax-H3：4–15 秒（不支持 -1 智能时长）、768P/1080P/2K、16:9/9:16/1:1。',
      '本机 CLI 脚本通过 ONESTEP_VIDEO_MODEL 环境变量继承当前默认值，也可用 --model 显式覆盖。',
    ],
  }
}

/** 生成给内置/外部 Agent 阅读的当前视频模型能力说明。 */
export function describeAgentVideoModel(value) {
  const cap = agentVideoModelCapability(value)
  return `${cap.model}：${cap.resolutions.join(' / ')}，${cap.minDuration}–${cap.maxDuration} 秒${cap.supportsSmartVideoDuration ? '或 -1 智能时长（模型按提示词自动决定，最长 45 秒，按 45 秒预授权扣费、完成后按实际时长多退少补）' : ''}，默认 ${cap.defaultResolution} / ${cap.defaultDuration} 秒，画幅 ${cap.aspectRatios.join(' / ')}${cap.provider === 'happywan' ? '；支持首尾帧、多模态参考与视频编辑/延长（edit 固定 adaptive、-1；extend 仅 reference_video）' : ''}`
}

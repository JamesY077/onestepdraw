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
import {
  AGENT_VIDEO_MODEL_DEFINITIONS,
  AGENT_VIDEO_MODEL_IDS,
  DEFAULT_AGENT_VIDEO_MODEL,
  agentVideoModelCapability,
  canonicalAgentVideoModelId,
} from '../shared/videoModels.mjs'

export * from '../shared/videoModels.mjs'

export const AGENT_SETTINGS_VERSION = 'stepframe-agent-settings/v1'
export const AGENT_SETTINGS_STORAGE_FILE = path.join('generated', 'agent-settings.json')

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

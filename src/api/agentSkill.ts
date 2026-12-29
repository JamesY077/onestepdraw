/** 设置 · Skill 安装：从本机服务读取给其他 Agent 使用的 SKILL.md、安装指令与 MCP 配置。 */

export interface AgentSkillTarget {
  id: string
  label: string
  path: string
}

export interface AgentSkillPaths {
  rootDir: string
  cliScript: string
  mcpScript: string
  tokenFile: string
}

export interface AgentSkillInfo {
  id: string
  name: string
  title: string
  filename: string
  directory: string
  version: string
  description: string
  baseUrl: string
  tokenFile: string
  hasToken: boolean
  skillUrl: string
  downloadUrl: string
  paths: AgentSkillPaths
  mcpConfig: Record<string, unknown>
  mcpConfigText: string
  markdown: string
  installPrompt: string
  targets: AgentSkillTarget[]
}

export interface AgentSkillResponse {
  ok: boolean
  skill: AgentSkillInfo
}

export async function fetchAgentSkill(): Promise<AgentSkillInfo> {
  let response: Response
  try {
    response = await fetch('/local/agent-skill', { cache: 'no-store' })
  } catch {
    throw new Error('无法连接本地服务，请先启动 Stepframe 后再安装 Skill。')
  }
  let payload: AgentSkillResponse | null = null
  try {
    payload = (await response.json()) as AgentSkillResponse
  } catch {
    payload = null
  }
  if (!response.ok || !payload?.ok || !payload.skill?.markdown) {
    const message = (payload as unknown as { error?: string } | null)?.error
    throw new Error(message || `读取 Skill 失败（${response.status}）`)
  }
  return payload.skill
}

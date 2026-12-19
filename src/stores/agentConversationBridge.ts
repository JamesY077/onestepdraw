import type { AgentConversation } from '@/types/agent'

/**
 * 项目回收站与对话存储之间的桥：
 * editProjectStore 需要同步归档/还原关联对话，但不能静态依赖 agentStore（否则会互相导入并带出 router 副作用）。
 * agentStore 初始化时注册内存实现；未注册时退回读写对话 localStorage，保证项目页冷启动删除也能同步处理对话。
 */
export interface AgentConversationBridge {
  archiveProjectConversation(projectId: string, conversationId?: string): AgentConversation | null
  restoreArchivedConversation(conversation: AgentConversation, projectId: string): AgentConversation
}

export const CONVERSATIONS_STORAGE_KEY = 'onestep_agent_conversations_v1'

let bridge: AgentConversationBridge | null = null

export function registerAgentConversationBridge(next: AgentConversationBridge) {
  bridge = next
}

function readStoredConversations(): AgentConversation[] {
  try {
    const raw = localStorage.getItem(CONVERSATIONS_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item?.id === 'string') : []
  } catch {
    return []
  }
}

function writeStoredConversations(conversations: AgentConversation[]) {
  try {
    localStorage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(conversations))
  } catch {
    // 写失败交给后续正常保存重试；至少内存流程继续。
  }
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function archiveProjectConversation(projectId: string, conversationId?: string): AgentConversation | null {
  if (bridge) return bridge.archiveProjectConversation(projectId, conversationId)
  const conversations = readStoredConversations()
  const target = (conversationId && conversations.find((item) => item.id === conversationId)) ||
    conversations.find((item) => item.projectId === projectId) ||
    null
  if (!target) return null
  writeStoredConversations(conversations.filter((item) => item.id !== target.id))
  return cloneJson(target)
}

export function restoreArchivedConversation(input: AgentConversation, projectId: string): AgentConversation {
  if (bridge) return bridge.restoreArchivedConversation(input, projectId)
  const conversations = readStoredConversations()
  const existing = conversations.find((item) => item.id === input.id)
  if (existing) {
    existing.projectId = projectId
    writeStoredConversations(conversations)
    return cloneJson(existing)
  }
  const restored = cloneJson(input)
  restored.projectId = projectId
  writeStoredConversations([restored, ...conversations])
  return cloneJson(restored)
}

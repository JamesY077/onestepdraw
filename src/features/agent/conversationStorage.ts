import type { AgentConversation, AgentMessage, AgentTemplateRef } from '@/types/agent'
import { CONVERSATIONS_STORAGE_KEY } from '@/stores/agentConversationBridge'
import { persistableAttachment } from './attachments'
import { persistableClip } from './clipContext'
import { messageGenerations, recoverInterruptedMessage } from './recovery'

const MAX_CONVERSATIONS = 50
const MAX_MESSAGES_PER_CONVERSATION = 200

function isConversation(value: Partial<AgentConversation> | null): value is AgentConversation {
  return (
    !!value &&
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    Array.isArray(value.messages) &&
    typeof value.createdAt === 'number' &&
    typeof value.updatedAt === 'number'
  )
}

function recoverMessage({ template, ...message }: AgentMessage & { template?: AgentTemplateRef }) {
  // 旧版本一条消息只存一个模板。
  const templates = Array.isArray(message.templates) ? message.templates : template ? [template] : undefined
  return recoverInterruptedMessage({
    ...message,
    templates: templates?.filter(Boolean).map((item) => ({
      ...item,
      assets: Array.isArray(item.assets) ? item.assets.filter((asset) => typeof asset?.url === 'string') : undefined,
    })),
    attachments: Array.isArray(message.attachments)
      ? message.attachments.filter((item) => typeof item?.url === 'string')
      : undefined,
    clips: Array.isArray(message.clips) ? message.clips.filter(Boolean) : undefined,
  })
}

function recoverConversation(conversation: AgentConversation): AgentConversation {
  const messages = conversation.messages
    .filter((message) => typeof message?.content === 'string' && typeof message.role === 'string')
    .map(recoverMessage)
  const { production } = conversation
  if (!production || typeof production !== 'object') return { ...conversation, messages, production: undefined }

  const shots = Array.isArray(production.shots) ? production.shots.filter(Boolean) : []
  if (shots.some((shot) => shot.status === 'running')) {
    const generations = new Map(messages.flatMap(messageGenerations).map((item) => [item.id, item]))
    for (const shot of shots) {
      if (shot.status !== 'running') continue
      const generation = shot.generationId ? generations.get(shot.generationId) : undefined
      if (generation?.status === 'succeeded') {
        shot.status = 'succeeded'
        shot.error = undefined
      } else {
        shot.status = 'failed'
        shot.error = generation?.error || '页面刷新中断了本地等待，请继续生成。'
      }
    }
  }
  production.shots = shots
  if (production.status === 'running') production.status = 'paused'
  return { ...conversation, messages }
}

export function loadConversations(): AgentConversation[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(localStorage.getItem(CONVERSATIONS_STORAGE_KEY) || '[]')
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed.filter(isConversation).map(recoverConversation).sort((a, b) => b.updatedAt - a.updatedAt)
}

/** 落盘/回收站归档前的对话快照：截断消息并把附件与片段引用转成可持久化形式，避免占满 localStorage。 */
export function conversationForStorage(conversation: AgentConversation): AgentConversation {
  return {
    ...conversation,
    messages: conversation.messages.slice(-MAX_MESSAGES_PER_CONVERSATION).map((message) => ({
      ...message,
      attachments: message.attachments?.map(persistableAttachment),
      templates: message.templates?.length
        ? message.templates.map((template) => ({
            ...template,
            assets: template.assets?.map(persistableAttachment),
          }))
        : undefined,
      clips: message.clips?.length
        ? message.clips.map(persistableClip)
        : undefined,
    })),
  }
}

export function saveConversations(sorted: AgentConversation[]) {
  const payload = sorted
    .filter((conversation) => conversation.messages.length > 0 || !!conversation.projectId)
    .slice(0, MAX_CONVERSATIONS)
    .map(conversationForStorage)
  localStorage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(payload))
}

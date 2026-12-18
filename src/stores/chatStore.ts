import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Message } from '@/types/chat'

export const useChatStore = defineStore('chat', () => {
  const messages = ref<Message[]>([])
  /** 正在生成中的 assistant 消息 id：支持图片/视频多轮并发，不再使用单个布尔值互斥。 */
  const generatingMessageIds = ref<string[]>([])

  const isGenerating = computed(() => generatingMessageIds.value.length > 0)
  const activeGenerationCount = computed(() => generatingMessageIds.value.length)

  let _idCounter = 0
  function addMessage(message: Omit<Message, 'id' | 'timestamp'>): string {
    const id = `${Date.now()}_${++_idCounter}`
    messages.value.push({
      ...message,
      id,
      timestamp: Date.now(),
    })
    return id
  }

  function updateMessage(id: string, updates: Partial<Message>) {
    const index = messages.value.findIndex((m) => m.id === id)
    if (index !== -1) {
      messages.value.splice(index, 1, { ...messages.value[index], ...updates })
    }
  }

  function startGenerating(messageId: string) {
    if (!messageId || generatingMessageIds.value.includes(messageId)) return
    generatingMessageIds.value.push(messageId)
  }

  function finishGenerating(messageId: string) {
    if (!generatingMessageIds.value.includes(messageId)) return
    generatingMessageIds.value = generatingMessageIds.value.filter((id) => id !== messageId)
  }

  function isMessageGenerating(messageId: string) {
    return generatingMessageIds.value.includes(messageId)
  }

  function clearMessages() {
    messages.value = []
    generatingMessageIds.value = []
  }

  return {
    messages,
    isGenerating,
    generatingMessageIds,
    activeGenerationCount,
    addMessage,
    updateMessage,
    startGenerating,
    finishGenerating,
    isMessageGenerating,
    clearMessages,
  }
})

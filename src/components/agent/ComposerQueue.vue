<template>
  <div v-if="items.length" class="composer-queue" aria-label="等待队列">
    <div class="composer-queue-head">
      <span class="composer-queue-title">
        <i class="note-dot" aria-hidden="true" />
        等待队列
      </span>
      <span class="composer-queue-note">
        {{
          paused
            ? '先处理上方待回答 / 待确认的内容，处理完会自动继续'
            : `当前任务结束后按顺序发送 · ${items.length}/${limit}`
        }}
      </span>
    </div>
    <ol class="composer-queue-list">
      <li v-for="(item, index) in items" :key="item.id">
        <span class="queue-order" aria-hidden="true">{{ index + 1 }}</span>
        <span class="queue-copy">
          <span class="queue-text">{{ item.content || itemFallback(item) }}</span>
          <span v-if="item.templates?.length || item.attachments.length" class="queue-meta">
            <span v-if="item.templates?.length">@模板 {{ item.templates.length }}</span>
            <span v-if="item.attachments.length">{{ item.attachments.length }} 个素材</span>
          </span>
        </span>
        <button
          type="button"
          class="queue-remove"
          :aria-label="`移出等待队列：${item.content || itemFallback(item)}`"
          title="移出等待队列"
          @click="$emit('remove', item.id)"
        >
          ×
        </button>
      </li>
    </ol>
  </div>
</template>

<script setup lang="ts">
import type { AgentQueuedMessage } from '@/stores/agentStore'

/**
 * 等待队列展示：任务执行中追加的消息按顺序列出。
 * 具体什么时候发送由 agentStore 管，这里只负责让人看清楚排了什么、能移除。
 */
withDefaults(
  defineProps<{
    items: AgentQueuedMessage[]
    limit?: number
    paused?: boolean
  }>(),
  { limit: 3, paused: false },
)

defineEmits<{ (event: 'remove', id: string): void }>()

function itemFallback(item: AgentQueuedMessage): string {
  return item.templates?.[0]?.name || item.attachments[0]?.name || '（仅附件）'
}
</script>

<style scoped>
.composer-queue {
  margin: 0 0 8px;
  padding: 9px 12px 10px;
  border: 1px solid #ece0d4;
  border-radius: 13px;
  background: #fdf9f4;
}

.composer-queue-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.composer-queue-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #7a6a5c;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.composer-queue-title .note-dot {
  width: 5px;
  height: 5px;
  flex: none;
  border-radius: 50%;
  background: var(--sf-terra);
}

.composer-queue-note {
  color: #a3948a;
  font-size: 10.5px;
  text-align: right;
}

.composer-queue-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 128px;
  margin: 7px 0 0;
  padding: 0;
  overflow: auto;
  list-style: none;
}

.composer-queue-list li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 5px 6px 5px 8px;
  border: 1px solid #f0e6dd;
  border-radius: 9px;
  background: var(--sf-surface);
}

.queue-order {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  margin-top: 1px;
  border-radius: 50%;
  background: #f6ece3;
  color: #a9775a;
  font-size: 9.5px;
  line-height: 1;
}

.queue-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.queue-text {
  display: -webkit-box;
  overflow: hidden;
  color: #5c5249;
  font-size: 11.5px;
  line-height: 1.45;
  word-break: break-word;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.queue-meta {
  display: flex;
  gap: 8px;
  color: #b1a294;
  font-size: 10px;
}

.queue-remove {
  flex: none;
  margin-left: auto;
  padding: 0 2px;
  border: none;
  background: transparent;
  color: #b9a99a;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}

.queue-remove:hover {
  color: var(--sf-terra-strong);
}
</style>

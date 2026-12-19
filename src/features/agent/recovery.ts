import type { AgentGeneration, AgentMessage } from '@/types/agent'

export function messageGenerations(message: AgentMessage): AgentGeneration[] {
  if (message.generations?.length) return message.generations
  return message.generation ? [message.generation] : []
}

/** 页面刷新不会复活旧 Promise；把未闭合运行诚实标记为可重试的中断。 */
export function recoverInterruptedMessage(message: AgentMessage): AgentMessage {
  const interrupted = message.status === 'streaming' || message.run?.status === 'running'
  /** 排队中的任务没有发起上游请求，刷新后不能装作仍在排队。 */
  const wasQueued = !!message.queued
  const recoverGeneration = (generation: AgentGeneration): AgentGeneration =>
    generation.status === 'running'
      ? {
          ...generation,
          status: 'failed',
          error: '页面刷新中断了本地等待，远端任务状态未知；请确认后重试。',
        }
      : generation
  return {
    ...message,
    queued: undefined,
    status: message.status === 'streaming' ? 'stopped' : message.status,
    error: wasQueued && !message.content.trim()
      ? '排队任务在页面刷新后没有开始，请重新发送。'
      : message.error,
    generation: message.generation ? recoverGeneration(message.generation) : undefined,
    generations: Array.isArray(message.generations) ? message.generations.filter(Boolean).map(recoverGeneration) : undefined,
    run: message.run
      ? {
          ...message.run,
          status: interrupted ? 'stopped' : message.run.status,
          phase: interrupted ? 'done' : message.run.phase,
          updatedAt: interrupted ? Date.now() : message.run.updatedAt,
          activities: (Array.isArray(message.run.activities) ? message.run.activities : []).filter(Boolean).map((activity) =>
            activity.status === 'running'
              ? {
                  ...activity,
                  status: 'stopped',
                  summary: '页面刷新，执行状态已中断',
                  finishedAt: Date.now(),
                }
              : activity,
          ),
        }
      : undefined,
  }
}

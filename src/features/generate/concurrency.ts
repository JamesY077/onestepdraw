/**
 * 账号级统一生成并发池：图片工作室、视频工作室与对话 Agent 的素材生成共用同一个额度。
 *
 * 上游多模态并发实测上限为 5，所有入口都从这里排队，避免各自放开把账号打满触发 429。
 * 槽位覆盖一次完整的上游生成生命周期：图片请求，或视频“建单 + 轮询直到终态”。
 */
export const ACCOUNT_GENERATION_CONCURRENCY = 5

let activeAccountGenerations = 0
const accountGenerationWaiters: Array<() => void> = []
/** 当前账号级并发上限；正常为 5，测试或显式配置时可在 1-5 内调整。 */
let accountGenerationLimit = ACCOUNT_GENERATION_CONCURRENCY

export function accountGenerationConcurrency(): number {
  return accountGenerationLimit
}

/** 当前真正占用上游槽位的任务数。 */
export function accountGenerationActiveCount(): number {
  return activeAccountGenerations
}

/** 当前在 FIFO 队列里等待槽位的任务数。 */
export function accountGenerationQueuedCount(): number {
  return accountGenerationWaiters.length
}

function drainAccountGenerationWaiters() {
  while (accountGenerationWaiters.length && activeAccountGenerations < accountGenerationLimit) {
    const resolve = accountGenerationWaiters.shift()
    if (!resolve) break
    // 在唤醒前先占住槽位，确保排队者不会被后到的新任务插队。
    activeAccountGenerations += 1
    resolve()
  }
}

export function setAccountGenerationLimit(limit: number): number {
  const next = Math.max(1, Math.min(ACCOUNT_GENERATION_CONCURRENCY, Math.floor(limit) || 1))
  accountGenerationLimit = next
  // 上限调高时叫醒排队中的任务；调低不需要额外处理，新任务会自然排队。
  drainAccountGenerationWaiters()
  return next
}

/**
 * 所有生成入口共享账号级并发槽位，不局限于某个页面或单个制作单。
 * onQueue 只在真正需要等待时触发一次，调用方可以用它把卡片切到「排队中」。
 */
export async function withAccountGenerationSlot<T>(
  worker: () => Promise<T>,
  onQueue?: () => void,
): Promise<T> {
  if (activeAccountGenerations < accountGenerationLimit) {
    activeAccountGenerations += 1
  } else {
    onQueue?.()
    await new Promise<void>((resolve) => accountGenerationWaiters.push(resolve))
  }
  try {
    return await worker()
  } finally {
    activeAccountGenerations = Math.max(0, activeAccountGenerations - 1)
    drainAccountGenerationWaiters()
  }
}

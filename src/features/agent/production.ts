import type {
  AgentProduction,
  AgentStoryboardPlan,
  AgentStoryboardDelivery,
  AgentStoryboardShot,
} from '@/types/agent'
import { resolveAgentVideoModel } from '@/features/agent/videoModel'
import {
  ACCOUNT_GENERATION_CONCURRENCY,
  accountGenerationActiveCount,
  accountGenerationConcurrency,
  accountGenerationQueuedCount,
  setAccountGenerationLimit,
  withAccountGenerationSlot,
} from '@/features/generate/concurrency'

export {
  ACCOUNT_GENERATION_CONCURRENCY,
  accountGenerationActiveCount,
  accountGenerationConcurrency,
  accountGenerationQueuedCount,
  setAccountGenerationLimit,
  withAccountGenerationSlot,
}

/** AIGC 模式（整片由上游生成）允许的最高并发：全片可以有很多镜，但同时执行的上游生成最多 5 个。 */
export const AGENT_GENERATION_CONCURRENCY = ACCOUNT_GENERATION_CONCURRENCY
/**
 * 动画模式默认并发：画面由本地动效工程实时渲染，上游生成只用于少量 AIGC 插图，
 * 不应该为整片开 5 路付费并发。需要更多时由用户显式提高。
 */
export const AGENT_ANIMATION_GENERATION_CONCURRENCY = 2
/** 未指定引擎时的保守默认值（旧会话或不带引擎的普通对话）。 */
export const AGENT_GENERATION_CONCURRENCY_FALLBACK = 2

/** 按创作引擎取并发上限：AIGC 模式可放行到账号级上限 5 路，动画模式最多 2 路；通用模式未决定逐镜引擎时保守按 2 路。 */
export function generationConcurrencyForEngine(engine?: 'animation' | 'aigc' | 'general' | null): number {
  if (engine === 'aigc') return AGENT_GENERATION_CONCURRENCY
  if (engine === 'animation' || engine === 'general') return AGENT_ANIMATION_GENERATION_CONCURRENCY
  return AGENT_GENERATION_CONCURRENCY_FALLBACK
}
/** 首次失败后再自动重试 2 次；不会无限扣费，最终失败仍保留手动续跑入口。 */
export const AGENT_GENERATION_MAX_ATTEMPTS = 3
const MAX_STORYBOARD_SHOTS = 32

export interface StoryboardToolInput {
  title: string
  brief: string
  continuity: string
  storyboardText?: string
  aspectRatio: string
  resolution: string
  delivery: AgentStoryboardDelivery
  /** 整片 AIGC 视频模型；缺省跟随设置页「视频模型」（初始 HappyWan），可选 MiniMax-H3 / HappyWan-Prime。 */
  videoModel: string
  shots: Array<Pick<AgentStoryboardShot, 'id' | 'prompt' | 'duration' | 'engine'> & { referenceSvg?: string }>
}

function requiredText(value: unknown, label: string, maxLength: number): string {
  const text = String(value || '').trim()
  if (!text) throw new Error(`${label}不能为空。`)
  return text.slice(0, maxLength)
}

function normalizeSceneId(value: unknown): string {
  const match = /^S0*([1-9]\d*)$/i.exec(String(value || '').trim())
  if (!match) throw new Error('镜号必须使用 S1、S01 这类格式。')
  return `S${String(Number(match[1])).padStart(2, '0')}`
}

/** 严格校验完整分镜，拒绝悄悄丢掉镜号、时长或连续性要求。 */
export function normalizeStoryboardToolInput(value: unknown): StoryboardToolInput {
  if (!value || typeof value !== 'object') throw new Error('完整分镜参数无效。')
  const raw = value as Record<string, any>
  const videoModel = resolveAgentVideoModel(raw.model ?? raw.video_model)
  const source = Array.isArray(raw.shots) ? raw.shots : []
  if (source.length < 1) throw new Error('分镜至少需要一个镜头。')
  if (source.length > MAX_STORYBOARD_SHOTS) throw new Error(`一支片最多记录 ${MAX_STORYBOARD_SHOTS} 个镜头。`)
  const ids = new Set<string>()
  const shots = source.map((item: any) => {
    const id = normalizeSceneId(item?.id)
    if (ids.has(id)) throw new Error(`镜号 ${id} 重复，请保留唯一且连续的分镜。`)
    ids.add(id)
    const duration = Number(item?.duration)
    const { minDuration, maxDuration } = videoModel
    if (!Number.isInteger(duration) || duration < minDuration || duration > maxDuration) {
      throw new Error(`${id} 的时长必须是 ${minDuration}-${maxDuration} 秒整数。`)
    }
    const engine = item?.engine === 'animation' || item?.engine === 'aigc'
      ? item.engine as 'animation' | 'aigc'
      : undefined
    return {
      id,
      prompt: requiredText(item?.prompt, `${id} 提示词`, 6000),
      referenceSvg: String(item?.reference_svg || '').trim().slice(0, 24000) || undefined,
      duration,
      ...(engine ? { engine } : {}),
    }
  })
  const delivery = ['full', 'preview', 'batch'].includes(raw.delivery)
    ? raw.delivery as AgentStoryboardDelivery
    : 'full'
  const aspectRatio = videoModel.aspectRatios.includes(raw.aspect_ratio)
    ? raw.aspect_ratio
    : videoModel.defaultAspect
  const resolution = [...videoModel.resolutions, '768P', '2K', '4K'].includes(raw.resolution)
    ? raw.resolution
    : videoModel.defaultResolution
  return {
    title: requiredText(raw.title, '片名', 80),
    brief: requiredText(raw.brief, '完整创作需求', 12000),
    continuity: requiredText(raw.continuity, '连续性要求', 6000),
    storyboardText: String(raw.storyboard_text || '').trim().slice(0, 24000) || undefined,
    aspectRatio,
    resolution,
    delivery,
    videoModel: videoModel.model,
    shots,
  }
}

/** 同一批任务按当前并发上限执行；任务自己在内部处理失败与重试，不让一个失败中断整片。 */
export async function runGenerationQueue<T>(
  items: T[],
  worker: (item: T, index: number) => Promise<void>,
  concurrency = accountGenerationConcurrency(),
): Promise<void> {
  const limit = Math.max(1, Math.min(ACCOUNT_GENERATION_CONCURRENCY, Math.floor(concurrency) || 1))
  let cursor = 0
  async function next() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      await worker(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => next()))
}

export function productionPendingShots(production: AgentProduction): AgentStoryboardShot[] {
  const pending = production.shots.filter((shot) => shot.status !== 'succeeded')
  if (production.delivery === 'preview') return pending.slice(0, 1)
  if (production.delivery === 'batch') return pending.slice(0, production.batchSize || AGENT_GENERATION_CONCURRENCY)
  return pending
}

function storyboardEngineLabel(engine?: 'animation' | 'aigc' | 'general' | null): string {
  if (engine === 'animation') return '代码动画/动效工程'
  if (engine === 'general') return '通用模式（逐镜由 AI 判断）'
  return 'AIGC'
}

export function describeStoryboardPlan(plan?: AgentStoryboardPlan): string {
  if (!plan) return ''
  const shots = plan.shots.map((shot) => `${shot.id}${shot.engine && shot.engine !== plan.engine ? ` [${shot.engine === 'animation' ? '动画' : 'AIGC'}]` : ''} ${shot.duration}s · 参考${shot.referenceStatus === 'ready' ? '已就绪' : shot.referenceStatus === 'running' ? '生成中' : shot.referenceStatus === 'failed' ? '失败' : '待重做'}${shot.referenceName ? ` · ${shot.referenceName}` : ''}\n${shot.prompt}`).join('\n')
  const mixed = plan.shots.some((shot) => (shot.engine || plan.engine) !== plan.shots[0]?.engine)
  return `片名：${plan.title}\n默认引擎：${storyboardEngineLabel(plan.engine)}${mixed ? '（混合分镜：逐镜引擎见下方标记）' : ''}\nAIGC 视频模型：${resolveAgentVideoModel(plan.videoModel).label}\n状态：${plan.status === 'draft' ? '等待用户确认，禁止生成正式视频或创建动效工程' : '用户已确认'}\n完整需求：${plan.brief}\n连续性锚点：${plan.continuity}\n原始分镜：${plan.storyboardText || '见下方逐镜内容'}\n逐镜草案：\n${shots}`
}

/** 每轮系统提示词都带完整制作单，即使历史消息被窗口截断也不会只剩 S1。 */
export function describeProduction(production?: AgentProduction): string {
  if (!production) return ''
  const shots = production.shots.map((shot) =>
    `${shot.id} [${shot.status}]${shot.engine ? ` · ${shot.engine === 'animation' ? '动画' : 'AIGC'}` : ''} ${shot.duration}s${shot.attempt ? ` · 第${shot.attempt}次尝试` : ''}${shot.error ? ` · ${shot.error}` : ''}${shot.narration ? `\n旁白：${shot.narration}` : ''}\n${shot.prompt}`,
  ).join('\n')
  const mixed = production.shots.some((shot) => shot.engine && shot.engine !== production.shots[0]?.engine)
  return `片名：${production.title}
执行引擎：${storyboardEngineLabel(production.engine)}${mixed ? '（混合分镜：逐镜引擎见下方）' : ''}
AIGC 视频模型：${resolveAgentVideoModel(production.videoModel).label}
状态：${production.status}；生成方式：${production.delivery}；并发上限：${generationConcurrencyForEngine(production.engine)}；批次大小：${production.batchSize}
入轨顺序：${production.shots.map((shot) => shot.id).join(' → ')}（按故事顺序，不按完成先后）
完整需求：${production.brief}
连续性锚点：${production.continuity}
原始分镜：${production.storyboardText || '见下方逐镜提示词'}
逐镜进度：
${shots}`
}

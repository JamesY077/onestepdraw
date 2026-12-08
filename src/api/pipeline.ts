/**
 * 动画成片流水线（分镜 → 转写 → 粗剪 → Remotion → 动效）的本地服务客户端。
 * 产物都在 generated/pipeline/<id>/ 下，通过 /local/pipeline/file 读取。
 */

export type PipelineStageId = 'storyboard' | 'transcribe' | 'sources' | 'rough' | 'remotion' | 'polish' | 'review'
export type PipelineStageStatus = 'pending' | 'running' | 'done' | 'degraded' | 'skipped' | 'failed'

export interface PipelineStage {
  id: PipelineStageId
  name: string
  status: PipelineStageStatus
  detail: string
  startedAt?: number
  finishedAt?: number
}

export interface PipelineReport {
  file: string
  duration: number
  width: number
  height: number
  fps: number
  hasAudio: boolean
  /** 整轨实测音量；用于区分「有音轨」与「有声音」。 */
  audioLevel?: { mean: number; max: number } | null
  cueCount: number
  wordCount: number
  motion: { samples: number; maxDelta: number; static: boolean }
  grade: Record<string, { filter: string }>
  recipes: string[]
  /** 渲染前为排版收紧过的字幕（只记录被调整的条目）。 */
  layoutAdjustments?: Array<{ text: string; from: number; to: number; lines: number; topRatio: number }>
  /** 第 6 步成片视觉审查的结论。 */
  visual?: PipelineVisualReview | null
  /** 审查发现问题后自动执行的修正。 */
  autoFix?: string
  issues: string[]
  /** 可后补项（如暂无音轨/旁白），不影响交付。 */
  notes?: string[]
}

export interface PipelineVisualCheck {
  id: string
  name: string
  status: 'pass' | 'warn' | 'fail'
  detail: string
}

export interface PipelineVisualReview {
  status: 'pass' | 'warn' | 'fail'
  score: number
  checkedAt: string
  frames: number
  sampleTimes: number[]
  bars: { top: number; bottom: number; left: number; right: number }
  checks: PipelineVisualCheck[]
  issues: string[]
  notes: string[]
  subtitleLayout: {
    count: number
    maxLines: number
    minTopRatio: number
    widest: { units: number; text: string; lines: number; topRatio: number }
  }
  frameStats: Array<{
    time: number
    mean: number
    std: number
    anisotropy: number
    bars: { top: number; bottom: number; left: number; right: number }
  }>
}

export interface PipelineJob {
  id: string
  title: string
  status: 'queued' | 'running' | 'done' | 'failed'
  stage: PipelineStageId | ''
  stages: PipelineStage[]
  warnings: string[]
  outputs: Record<string, string>
  report?: PipelineReport
  error?: string
  createdAt: number
  updatedAt: number
}

export interface PipelineRuntime {
  ok: boolean
  /** 运行时诊断：打包版用来确认架构与最低系统是否匹配。 */
  platform?: string
  arch?: string
  systemVersion?: string
  ffmpeg: string
  ffprobe: string
  asr: { binary: string; model: string; ready: boolean }
  remotion: { cli: string; browser: string; compositor?: string; installed: boolean; ready: boolean }
  stages: { id: PipelineStageId; name: string }[]
}

export interface AnimationPipelineShot {
  id: string
  duration: number
  source?: string
  sourceStart?: number
  sourceKind?: 'video' | 'image' | 'motion'
  caption?: string
  label?: string
  transition?: 'flash' | 'wipe' | 'none'
  prompt?: string
  /** 动效工程 id：传了就按当前源码实时渲染这一镜，避免引用旧成片。 */
  motionId?: string
  /** 这一镜的旁白；与 shotNarration 等价，二选一。 */
  narration?: string
  /** 逐句配音的真实开口时间（秒），优先于 ASR 对齐。 */
  voiceStart?: number
}

export interface AnimationPipelineInput {
  title: string
  subtitle?: string
  shots: AnimationPipelineShot[]
  audio?: string
  /** 已知旁白文本：作为本地转写的初始提示，减少同音字错误；不参与音频合成。 */
  narration?: string
  /**
   * 逐镜旁白（shotId → 文本）。全部镜头都有值时才启用「配音优先」：
   * 镜头时长按旁白句读重排，而不是让配音去迁就分镜时长。
   */
  shotNarration?: Record<string, string>
  language?: string
  grade?: 'auto' | 'subtle' | 'neutral_punch' | 'warm_cinematic' | 'none'
  aspect_ratio?: '16:9' | '9:16' | '1:1'
  resolution?: '768P' | '1080P' | '2K' | '4K'
  fps?: number
  asr?: boolean
  /** 成片是否渲染逐字字幕；false 时保留时间轴但不画字幕。 */
  captions?: boolean
  /** 成片是否加片头标题带；false 时直接从第一镜开始。 */
  intro?: boolean
  /** 成片视觉审查：autoFix 默认开启，发现问题时自动裁黑边或收紧字号重渲一次。 */
  review?: {
    autoFix?: boolean
    samples?: number
  }
  polish?: {
    recipes?: string[]
    grain?: number
    vignette?: number
    camera?: number
    lightSweep?: boolean
    flashCuts?: boolean
  }
}

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload?.ok === false) {
    throw new Error(payload?.error || `流水线服务请求失败（${response.status}）`)
  }
  return payload as T
}

export async function getPipelineRuntime(): Promise<PipelineRuntime> {
  return request<PipelineRuntime>('/local/pipeline/runtime')
}

export async function startAnimationPipeline(
  input: AnimationPipelineInput,
): Promise<{ id: string; job: PipelineJob }> {
  return request<{ id: string; job: PipelineJob }>('/local/pipeline/start', input)
}

export async function getPipelineJob(id: string): Promise<PipelineJob> {
  const payload = await request<{ job: PipelineJob }>(`/local/pipeline/status?id=${encodeURIComponent(id)}`)
  return payload.job
}

export function pipelineFileUrl(id: string, file = 'final.mp4'): string {
  return `/local/pipeline/file?id=${encodeURIComponent(id)}&path=${encodeURIComponent(file)}`
}

/** 对已有成片重新跑一次视觉审查（不重渲），用于改稿后复核。 */
export async function reviewPipelineVisual(
  id: string,
  options: { samples?: number } = {},
): Promise<{ visual: PipelineVisualReview; job: PipelineJob }> {
  return request<{ visual: PipelineVisualReview; job: PipelineJob }>('/local/pipeline/review', {
    id,
    ...options,
  })
}

/** 点到成片某一秒，回溯到原素材与源时间。 */
export async function tracePipelineTime(
  id: string,
  time: number,
): Promise<{ shotId: string; source: string; sourceTime: number } | null> {
  const payload = await request<{ trace: { shotId: string; source: string; sourceTime: number } | null }>(
    `/local/pipeline/trace?id=${encodeURIComponent(id)}&time=${encodeURIComponent(time)}`,
  )
  return payload.trace
}

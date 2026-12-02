/**
 * 动画成片流水线（分镜 → 转写 → 粗剪 → Remotion → 动效）的本地服务客户端。
 * 产物都在 generated/pipeline/<id>/ 下，通过 /local/pipeline/file 读取。
 */

export type PipelineStageId = 'storyboard' | 'transcribe' | 'rough' | 'remotion' | 'polish'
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
  issues: string[]
  /** 可后补项（如暂无音轨/旁白），不影响交付。 */
  notes?: string[]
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
  ffmpeg: string
  ffprobe: string
  asr: { binary: string; model: string; ready: boolean }
  remotion: { cli: string; browser: string; installed: boolean; ready: boolean }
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
}

export interface AnimationPipelineInput {
  title: string
  subtitle?: string
  shots: AnimationPipelineShot[]
  audio?: string
  /** 已知旁白文本：作为本地转写的初始提示，减少同音字错误；不参与音频合成。 */
  narration?: string
  language?: string
  grade?: 'auto' | 'subtle' | 'neutral_punch' | 'warm_cinematic' | 'none'
  aspect_ratio?: '16:9' | '9:16' | '1:1'
  resolution?: '768P' | '1080P' | '2K'
  fps?: number
  asr?: boolean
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
